// Centra Projects: Scoped directory & department management (with per-department workflow stages).
import {
  DEFAULT_PM_WORKFLOW_STAGES,
  PmDepartmentInput,
  PmDepartmentMemberInput,
  PmDepartmentUpdateInput,
  PmDepartmentWorkflowInput,
  type PmDepartment,
  type PmDepartmentList,
  type PmPerson,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { syncProjectDepartments } from "../departments";
import {
  assertScopedUsers,
  canManageDepartments,
  enrichDirectoryPeople,
  getReportingAuthority,
  listScopedDirectory,
  parseWorkflowStatuses,
  pmScope,
  requireManageDepartments,
  resolvePeopleMap,
  sameUser,
} from "./helpers";

export const departmentsApi = new Hono<AppEnv>();

export interface DepartmentRow {
  id: string;
  entity_id: string;
  name: string;
  head_user_id: string | null;
  workflow_statuses: string;
  created_at: string;
}

/** Hydrate `pm_departments` rows with headName, members, memberIds, memberCount, and openTaskCount. */
export async function hydrateDepartments(env: Env, rows: DepartmentRow[]): Promise<PmDepartment[]> {
  if (!rows.length) return [];
  const deptIds = rows.map((r) => r.id);
  const marks = deptIds.map(() => "?").join(",");

  const [memberRes, openTaskRes] = await Promise.all([
    env.DB.prepare(
      `SELECT department_id, user_id FROM pm_department_members WHERE department_id IN (${marks}) ORDER BY created_at`,
    )
      .bind(...deptIds)
      .all<{ department_id: string; user_id: string }>(),
    env.DB.prepare(
      `SELECT department_id, COUNT(*) AS n
       FROM pm_tasks
       WHERE department_id IN (${marks}) AND status NOT IN ('COMPLETED', 'CLOSED')
       GROUP BY department_id`,
    )
      .bind(...deptIds)
      .all<{ department_id: string; n: number }>(),
  ]);

  const membersByDept = new Map<string, string[]>();
  const allUserIds: string[] = [];
  for (const r of rows) {
    if (r.head_user_id) allUserIds.push(r.head_user_id);
  }
  for (const m of memberRes.results) {
    const list = membersByDept.get(m.department_id) ?? [];
    list.push(m.user_id);
    membersByDept.set(m.department_id, list);
    allUserIds.push(m.user_id);
  }

  const openCountByDept = new Map<string, number>();
  for (const t of openTaskRes.results) openCountByDept.set(t.department_id, t.n);

  const peopleMap = await resolvePeopleMap(env, allUserIds);

  return rows.map((r): PmDepartment => {
    const memberIds = membersByDept.get(r.id) ?? [];
    const members: PmPerson[] = memberIds.map((uid) => {
      const norm = normaliseEmail(uid);
      return (
        peopleMap.get(norm) ?? {
          id: norm,
          email: uid,
          name: uid,
          title: "",
          avatarUrl: null,
        }
      );
    });
    const headNorm = r.head_user_id ? normaliseEmail(r.head_user_id) : null;
    const headPerson = headNorm ? peopleMap.get(headNorm) : undefined;
    return {
      id: r.id,
      entityId: r.entity_id,
      name: r.name,
      headUserId: headNorm,
      headName: headPerson?.name ?? (headNorm || undefined),
      workflowStatuses: parseWorkflowStatuses(r.workflow_statuses),
      memberIds,
      members,
      memberCount: memberIds.length,
      openTaskCount: openCountByDept.get(r.id) ?? 0,
      createdAt: r.created_at,
    };
  });
}

async function loadDepartment(env: Env, id: string): Promise<DepartmentRow> {
  const row = await env.DB.prepare("SELECT * FROM pm_departments WHERE id = ?")
    .bind(id)
    .first<DepartmentRow>();
  if (!row) throw new InvoiceError("Department not found", 404);
  return row;
}

// ---- Scoped User Directory ----

departmentsApi.get("/directory", async (c) => {
  const scope = await pmScope(c);
  const search = (c.req.query("search") || "").trim().toLowerCase();
  const [rawPeople, authority] = await Promise.all([
    listScopedDirectory(scope),
    getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId),
  ]);
  let people = enrichDirectoryPeople(rawPeople, scope, authority);
  if (search) {
    people = people.filter(
      (p) =>
        p.name.toLowerCase().includes(search) ||
        p.email.toLowerCase().includes(search) ||
        p.title.toLowerCase().includes(search),
    );
  }
  return json({ people });
});

// ---- The people I line-manage ----

departmentsApi.get("/my-people", async (c) => {
  const scope = await pmScope(c);
  const { env, actorNorm } = scope;
  const today = nowIso().slice(0, 10);
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86400_000).toISOString().slice(0, 10);
  const [authority, direct, headed] = await Promise.all([
    getReportingAuthority(env, scope.tree, actorNorm, scope.entityId),
    env.DB.prepare(
      `SELECT COALESCE(r.email_norm, pe.email_norm) AS norm FROM reporting_lines r
         LEFT JOIN employees pe ON pe.id = r.employee_id LEFT JOIN employees me ON me.id = r.manager_employee_id
       WHERE r.line = 'operational' AND r.starts_on <= ?2 AND (r.ends_on IS NULL OR r.ends_on > ?2) AND COALESCE(r.manager_norm, me.email_norm) = ?1`,
    )
      .bind(actorNorm, today)
      .all<{ norm: string | null }>(),
    env.DB.prepare(
      `SELECT DISTINCT m.email_norm AS norm FROM org_unit_members m JOIN org_units u ON u.id = m.org_unit_id LEFT JOIN org_units p ON p.id = u.parent_id
       WHERE u.active = 1 AND (u.head_norm = ?1 OR p.head_norm = ?1)`,
    )
      .bind(actorNorm)
      .all<{ norm: string }>(),
  ]);
  const directSet = new Set(direct.results.flatMap((r) => (r.norm ? [normaliseEmail(r.norm)] : [])));
  const relation = new Map<string, "direct" | "indirect" | "functional" | "department">();
  // Strongest relationship wins: direct, then the line below, then dotted line, then department.
  for (const r of headed.results) relation.set(r.norm, "department");
  for (const n of authority.functionalReports) relation.set(n, "functional");
  for (const n of authority.operationalReports) relation.set(n, "indirect");
  for (const n of directSet) relation.set(n, "direct");
  relation.delete(actorNorm);
  const norms = [...relation.keys()].slice(0, 90);
  if (!norms.length) return json({ people: [] });
  const marks = norms.map(() => "?").join(",");
  const [users, tasks, leave] = await Promise.all([
    env.DB.prepare(`SELECT email_norm, email, name, title FROM users WHERE active = 1 AND email_norm IN (${marks})`).bind(...norms).all<{ email_norm: string; email: string; name: string; title: string }>(),
    env.DB.prepare(
      `SELECT a.user_id, COUNT(*) AS open, SUM(CASE WHEN t.due_date < ? THEN 1 ELSE 0 END) AS overdue
       FROM pm_task_assignments a JOIN pm_tasks t ON t.id = a.task_id
       WHERE t.status NOT IN ('COMPLETED', 'CLOSED') AND a.status <> 'COMPLETED' AND a.user_id IN (${marks}) GROUP BY a.user_id`,
    )
      .bind(today, ...norms)
      .all<{ user_id: string; open: number; overdue: number | null }>(),
    env.DB.prepare(
      `SELECT e.email_norm, l.starts_on, l.ends_on FROM leave_requests l JOIN employees e ON e.id = l.employee_id
       WHERE l.status = 'approved' AND l.ends_on >= ? AND l.starts_on <= ? AND e.email_norm IN (${marks}) ORDER BY l.starts_on`,
    )
      .bind(today, soon, ...norms)
      .all<{ email_norm: string; starts_on: string; ends_on: string }>(),
  ]);
  const load = new Map(tasks.results.map((t) => [t.user_id, t]));
  const order = { direct: 0, indirect: 1, functional: 2, department: 3 };
  const people = users.results
    .map((u) => {
      const mine = leave.results.filter((l) => l.email_norm === u.email_norm);
      return {
        id: u.email_norm,
        email: u.email,
        name: u.name || u.email,
        title: u.title || "",
        relationship: relation.get(u.email_norm)!,
        openTasks: load.get(u.email_norm)?.open ?? 0,
        overdueTasks: load.get(u.email_norm)?.overdue ?? 0,
        onLeaveUntil: mine.find((l) => l.starts_on <= today)?.ends_on ?? null,
        nextLeaveFrom: mine.find((l) => l.starts_on > today)?.starts_on ?? null,
      };
    })
    .sort((a, b) => order[a.relationship] - order[b.relationship] || a.name.localeCompare(b.name));
  return json({ people });
});

// ---- Departments CRUD ----

departmentsApi.get("/departments", async (c) => {
  const scope = await pmScope(c);
  // Departments, teams and their members come from HR.
  await syncProjectDepartments(scope.env, scope.tree, scope.entityId);
  const { results } = await scope.env.DB.prepare(
    "SELECT * FROM pm_departments WHERE entity_id = ? ORDER BY lower(name)",
  )
    .bind(scope.entityId)
    .all<DepartmentRow>();

  const payload: PmDepartmentList = {
    departments: await hydrateDepartments(scope.env, results),
  };
  return json(payload);
});

departmentsApi.post("/departments", async (c) => {
  const input = await valid(c.get("ctx").request, PmDepartmentInput);
  const scope = await pmScope(c, input.entityId);
  requireManageDepartments(scope, "Creating departments");

  const dup = await scope.env.DB.prepare(
    "SELECT id FROM pm_departments WHERE entity_id = ? AND lower(name) = lower(?)",
  )
    .bind(scope.entityId, input.name)
    .first<{ id: string }>();
  if (dup) throw new InvoiceError("A department with that name already exists in this company", 409);

  const headNorm = input.headUserId ? normaliseEmail(input.headUserId) : null;
  const memberNorms = [...new Set(input.memberIds.map(normaliseEmail))];
  if (headNorm && !memberNorms.includes(headNorm)) memberNorms.push(headNorm);

  const toValidate = [...new Set([...(headNorm ? [headNorm] : []), ...memberNorms])];
  if (toValidate.length) {
    await assertScopedUsers(scope, toValidate, "department member");
  }

  const workflowStatuses = input.workflowStatuses?.length ? input.workflowStatuses : DEFAULT_PM_WORKFLOW_STAGES;
  const stageIds = new Set<string>();
  for (const stage of workflowStatuses) {
    if (stage.id === "CLOSED") throw new InvoiceError("CLOSED is reserved for cancelled tasks", 400);
    if (stageIds.has(stage.id)) throw new InvoiceError(`Duplicate workflow stage: ${stage.id}`, 400);
    stageIds.add(stage.id);
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO pm_departments (id, entity_id, name, head_user_id, workflow_statuses, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(id, scope.entityId, input.name, headNorm, JSON.stringify(workflowStatuses), now),
  ];
  for (const uid of memberNorms) {
    stmts.push(
      scope.env.DB.prepare(
        "INSERT OR IGNORE INTO pm_department_members (department_id, user_id, created_at) VALUES (?, ?, ?)",
      ).bind(id, uid, now),
    );
  }
  await scope.env.DB.batch(stmts);

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.created",
    summary: `Created department ${input.name}`,
    actor: scope.actor,
  });

  const created = await loadDepartment(scope.env, id);
  const [hydrated] = await hydrateDepartments(scope.env, [created]);
  return json(hydrated, 201);
});

departmentsApi.get("/departments/:id", async (c) => {
  const row = await loadDepartment(c.get("ctx").env, c.req.param("id"));
  await pmScope(c, row.entity_id);
  const [hydrated] = await hydrateDepartments(c.get("ctx").env, [row]);
  return json(hydrated);
});

async function handleUpdateDepartment(c: Context<AppEnv>) {
  const id = c.req.param("id") || "";
  const existing = await loadDepartment(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);
  requireManageDepartments(scope, "Updating departments");

  const input = await valid(c.get("ctx").request, PmDepartmentUpdateInput);

  const nextName = input.name !== undefined ? input.name : existing.name;
  if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const dup = await scope.env.DB.prepare(
      "SELECT id FROM pm_departments WHERE entity_id = ? AND lower(name) = lower(?) AND id <> ?",
    )
      .bind(scope.entityId, nextName, id)
      .first<{ id: string }>();
    if (dup) throw new InvoiceError("A department with that name already exists in this company", 409);
  }

  const nextHead =
    input.headUserId !== undefined
      ? input.headUserId
        ? normaliseEmail(input.headUserId)
        : null
      : existing.head_user_id;

  const toValidate: string[] = [];
  if (nextHead) toValidate.push(nextHead);
  const nextMembers = input.memberIds !== undefined ? [...new Set(input.memberIds.map(normaliseEmail))] : null;
  if (nextMembers) {
    if (nextHead && !nextMembers.includes(nextHead)) nextMembers.push(nextHead);
    toValidate.push(...nextMembers);
  }
  if (toValidate.length) {
    await assertScopedUsers(scope, toValidate, "department member");
  }

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare("UPDATE pm_departments SET name = ?, head_user_id = ? WHERE id = ?").bind(
      nextName,
      nextHead,
      id,
    ),
  ];

  if (nextMembers !== null) {
    stmts.push(scope.env.DB.prepare("DELETE FROM pm_department_members WHERE department_id = ?").bind(id));
    for (const uid of nextMembers) {
      stmts.push(
        scope.env.DB.prepare(
          "INSERT OR IGNORE INTO pm_department_members (department_id, user_id, created_at) VALUES (?, ?, ?)",
        ).bind(id, uid, now),
      );
    }
  } else if (nextHead) {
    stmts.push(
      scope.env.DB.prepare(
        "INSERT OR IGNORE INTO pm_department_members (department_id, user_id, created_at) VALUES (?, ?, ?)",
      ).bind(id, nextHead, now),
    );
  }

  await scope.env.DB.batch(stmts);

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.updated",
    summary: `Updated department ${nextName}`,
    actor: scope.actor,
  });

  const updated = await loadDepartment(scope.env, id);
  const [hydrated] = await hydrateDepartments(scope.env, [updated]);
  return json(hydrated);
}

departmentsApi.put("/departments/:id", handleUpdateDepartment);
departmentsApi.patch("/departments/:id", handleUpdateDepartment);

departmentsApi.delete("/departments/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await loadDepartment(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);
  requireManageDepartments(scope, "Deleting departments");

  await scope.env.DB.prepare("DELETE FROM pm_departments WHERE id = ?").bind(id).run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.deleted",
    summary: `Deleted department ${existing.name}`,
    actor: scope.actor,
  });

  return json({ deleted: id });
});

// ---- Custom Department Workflow Stages ----

departmentsApi.put("/departments/:id/workflow", async (c) => {
  const id = c.req.param("id");
  const existing = await loadDepartment(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);

  const isHead = sameUser(existing.head_user_id, scope.actorNorm);
  if (!canManageDepartments(scope) && !isHead && !scope.isLead) {
    throw new InvoiceError("Updating department workflows requires the department head, Project lead, or manager role", 403);
  }

  const input = await valid(c.get("ctx").request, PmDepartmentWorkflowInput);
  const seen = new Set<string>();
  for (const stage of input.workflowStatuses) {
    if (stage.id === "CLOSED") {
      throw new InvoiceError("CLOSED is reserved for cancelled tasks and cannot be a workflow stage", 400);
    }
    if (seen.has(stage.id)) {
      throw new InvoiceError(`Duplicate workflow stage: ${stage.id}`, 400);
    }
    seen.add(stage.id);
  }

  await scope.env.DB.prepare("UPDATE pm_departments SET workflow_statuses = ? WHERE id = ?")
    .bind(JSON.stringify(input.workflowStatuses), id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.workflow_updated",
    summary: `Updated workflow stages for department ${existing.name}`,
    actor: scope.actor,
  });

  const updated = await loadDepartment(scope.env, id);
  const [hydrated] = await hydrateDepartments(scope.env, [updated]);
  return json(hydrated);
});

// ---- Department Membership Management ----

departmentsApi.post("/departments/:id/members", async (c) => {
  const id = c.req.param("id");
  const existing = await loadDepartment(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);

  const isHead = sameUser(existing.head_user_id, scope.actorNorm);
  if (!canManageDepartments(scope) && !isHead) {
    throw new InvoiceError("Managing department members requires the department head or Projects manager role", 403);
  }

  const input = await valid(c.get("ctx").request, PmDepartmentMemberInput);
  const userNorm = normaliseEmail(input.userId);
  await assertScopedUsers(scope, [userNorm], "department member");

  await scope.env.DB.prepare(
    "INSERT OR IGNORE INTO pm_department_members (department_id, user_id, created_at) VALUES (?, ?, ?)",
  )
    .bind(id, userNorm, nowIso())
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.member_added",
    summary: `Added ${userNorm} to department ${existing.name}`,
    actor: scope.actor,
  });

  const updated = await loadDepartment(scope.env, id);
  const [hydrated] = await hydrateDepartments(scope.env, [updated]);
  return json(hydrated);
});

departmentsApi.delete("/departments/:id/members/:userId", async (c) => {
  const id = c.req.param("id");
  const existing = await loadDepartment(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);

  const isHead = sameUser(existing.head_user_id, scope.actorNorm);
  if (!canManageDepartments(scope) && !isHead) {
    throw new InvoiceError("Managing department members requires the department head or Projects manager role", 403);
  }

  const userNorm = normaliseEmail(decodeURIComponent(c.req.param("userId")));
  await scope.env.DB.prepare("DELETE FROM pm_department_members WHERE department_id = ? AND user_id = ?")
    .bind(id, userNorm)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "department.member_removed",
    summary: `Removed ${userNorm} from department ${existing.name}`,
    actor: scope.actor,
  });

  const updated = await loadDepartment(scope.env, id);
  const [hydrated] = await hydrateDepartments(scope.env, [updated]);
  return json(hydrated);
});

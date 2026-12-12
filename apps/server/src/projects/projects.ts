// Centra Projects: Options, Dashboard KPIs, and Projects CRUD with immutable project activity.
import {
  PmProjectInput,
  PmProjectUpdateInput,
  type PmDashboard,
  type PmDepartmentSummary,
  type PmOptions,
  type PmPerson,
  type PmProject,
  type PmProjectActivity,
  type PmProjectDetail,
  type PmProjectList,
  type PmProjectStatus,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { hydrateDepartments, type DepartmentRow } from "./departments";
import {
  actorDepartmentIds,
  assertScopedUsers,
  canSeeTask,
  cleanOptionalDate,
  enrichDirectoryPeople,
  escapeLike,
  getReportingAuthority,
  hydrateTasks,
  isLeadRole,
  isTaskArchived,
  listScopedDirectory,
  parseDetailJson,
  pmScope,
  recordProjectActivity,
  resolvePeopleMap,
  sameUser,
  type TaskRow,
} from "./helpers";

export const projectsRouter = new Hono<AppEnv>();

interface ProjectRow {
  id: string;
  entity_id: string;
  name: string;
  description: string;
  manager_user_id: string;
  status: PmProjectStatus;
  start_date: string | null;
  due_date: string | null;
  created_at: string;
  updated_at: string;
}

interface ProjectActivityRow {
  id: string;
  project_id: string;
  actor_user_id: string | null;
  action: string;
  detail: string;
  created_at: string;
}

async function hydrateProjects(env: Env, rows: ProjectRow[]): Promise<PmProject[]> {
  if (!rows.length) return [];
  const projectIds = rows.map((r) => r.id);
  const marks = projectIds.map(() => "?").join(",");

  const [memberRes, taskCountRes] = await Promise.all([
    env.DB.prepare(`SELECT project_id, user_id FROM pm_project_members WHERE project_id IN (${marks})`)
      .bind(...projectIds)
      .all<{ project_id: string; user_id: string }>(),
    env.DB.prepare(
      `SELECT project_id,
              COUNT(*) AS total_count,
              SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_count
       FROM pm_tasks
       WHERE project_id IN (${marks}) AND status <> 'CLOSED'
       GROUP BY project_id`,
    )
      .bind(...projectIds)
      .all<{ project_id: string; total_count: number; completed_count: number }>(),
  ]);

  const membersByProj = new Map<string, string[]>();
  const userIds: string[] = rows.map((r) => r.manager_user_id);
  for (const m of memberRes.results) {
    const list = membersByProj.get(m.project_id) ?? [];
    list.push(m.user_id);
    membersByProj.set(m.project_id, list);
    userIds.push(m.user_id);
  }

  const countsByProj = new Map<string, { total: number; completed: number }>();
  for (const t of taskCountRes.results) {
    countsByProj.set(t.project_id, { total: t.total_count, completed: t.completed_count ?? 0 });
  }

  const peopleMap = await resolvePeopleMap(env, userIds);

  return rows.map((r): PmProject => {
    const memberIds = membersByProj.get(r.id) ?? [];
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
    const managerNorm = normaliseEmail(r.manager_user_id);
    const manager = peopleMap.get(managerNorm);
    const counts = countsByProj.get(r.id);

    return {
      id: r.id,
      entityId: r.entity_id,
      name: r.name,
      description: r.description,
      managerUserId: managerNorm,
      managerName: manager?.name ?? r.manager_user_id,
      status: r.status,
      startDate: r.start_date,
      dueDate: r.due_date,
      memberIds,
      members,
      taskCount: counts?.total ?? 0,
      completedTaskCount: counts?.completed ?? 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

async function loadProject(env: Env, id: string): Promise<ProjectRow> {
  const row = await env.DB.prepare("SELECT * FROM pm_projects WHERE id = ?")
    .bind(id)
    .first<ProjectRow>();
  if (!row) throw new InvoiceError("Project not found", 404);
  return row;
}

// ---- Options ----

projectsRouter.get("/options", async (c) => {
  const scope = await pmScope(c);

  const units = [...scope.tree.byId.values()]
    .filter((u) => !u.parentId)
    .flatMap((r) => scope.tree.subtree(r.id))
    .filter((u) => scope.access.has(u.id))
    .map((u) => {
      const role = scope.access.get(u.id)!;
      return {
        id: u.id,
        name: u.name,
        path: scope.tree.chain(u.id).reverse().map((x) => x.name),
        legalId: scope.tree.legalUnit(u.id).id,
        role,
        team: isLeadRole(role),
      };
    });

  const [deptRes, projRes, rawPeople, authority] = await Promise.all([
    scope.env.DB.prepare("SELECT * FROM pm_departments WHERE entity_id = ? ORDER BY lower(name)")
      .bind(scope.entityId)
      .all<DepartmentRow>(),
    scope.env.DB.prepare("SELECT * FROM pm_projects WHERE entity_id = ? ORDER BY updated_at DESC LIMIT 200")
      .bind(scope.entityId)
      .all<ProjectRow>(),
    listScopedDirectory(scope),
    getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId),
  ]);

  const people = enrichDirectoryPeople(rawPeople, scope, authority);

  const [departments, projects] = await Promise.all([
    hydrateDepartments(scope.env, deptRes.results),
    hydrateProjects(scope.env, projRes.results),
  ]);

  const payload: PmOptions = {
    units,
    departments,
    projects,
    people,
    canManage: scope.isManager,
    canLead: scope.isLead,
    canDelete: scope.isManager,
  };

  return json(payload);
});

// ---- Dashboard ----

projectsRouter.get("/dashboard", async (c) => {
  const scope = await pmScope(c);
  const today = nowIso().slice(0, 10);
  const nowMs = Date.now();

  const [deptInfo, assignedRes, taskRes, deptRes, projRes, authority] = await Promise.all([
    actorDepartmentIds(scope.env, scope.entityId, scope.actorNorm),
    scope.env.DB.prepare(
      `SELECT a.task_id
       FROM pm_task_assignments a
       JOIN pm_tasks t ON t.id = a.task_id
       WHERE t.entity_id = ? AND a.user_id = ?`,
    )
      .bind(scope.entityId, scope.actorNorm)
      .all<{ task_id: string }>(),
    scope.env.DB.prepare("SELECT * FROM pm_tasks WHERE entity_id = ? ORDER BY updated_at DESC LIMIT 1000")
      .bind(scope.entityId)
      .all<TaskRow>(),
    scope.env.DB.prepare("SELECT * FROM pm_departments WHERE entity_id = ? ORDER BY lower(name)")
      .bind(scope.entityId)
      .all<DepartmentRow>(),
    scope.env.DB.prepare(
      "SELECT * FROM pm_projects WHERE entity_id = ? AND status IN ('PLANNING', 'ACTIVE') ORDER BY updated_at DESC LIMIT 50",
    )
      .bind(scope.entityId)
      .all<ProjectRow>(),
    getReportingAuthority(scope.env, scope.tree, scope.actorNorm, scope.entityId),
  ]);

  const assignedTaskIds = new Set(assignedRes.results.map((r) => r.task_id));

  // Load participating department IDs (and assignees for line managers) for visibility filtering.
  const allTaskIds = taskRes.results.map((t) => t.id);
  const participatingByTask = new Map<string, string[]>();
  const assigneesByTask = new Map<string, string[]>();
  for (let i = 0; i < allTaskIds.length; i += 80) {
    const chunk = allTaskIds.slice(i, i + 80);
    const marks = chunk.map(() => "?").join(",");
    const [partRes, assignChunkRes] = await Promise.all([
      scope.env.DB.prepare(
        `SELECT task_id, department_id FROM pm_task_departments WHERE task_id IN (${marks})`,
      )
        .bind(...chunk)
        .all<{ task_id: string; department_id: string }>(),
      authority.managedUserNorms.size
        ? scope.env.DB.prepare(
            `SELECT task_id, user_id FROM pm_task_assignments WHERE task_id IN (${marks})`,
          )
            .bind(...chunk)
            .all<{ task_id: string; user_id: string }>()
        : Promise.resolve({ results: [] as { task_id: string; user_id: string }[] }),
    ]);
    for (const p of partRes.results) {
      const list = participatingByTask.get(p.task_id) ?? [];
      list.push(p.department_id);
      participatingByTask.set(p.task_id, list);
    }
    for (const a of assignChunkRes.results) {
      const list = assigneesByTask.get(a.task_id) ?? [];
      list.push(a.user_id);
      assigneesByTask.set(a.task_id, list);
    }
  }

  const visibleRows = taskRes.results.filter((t) =>
    canSeeTask(
      {
        id: t.id,
        visibility: t.visibility,
        creatorUserId: t.creator_user_id,
        departmentId: t.department_id,
        participatingDepartmentIds: participatingByTask.get(t.id) ?? [],
        assigneeUserIds: assigneesByTask.get(t.id) ?? [],
      },
      scope.actorNorm,
      deptInfo.allDeptIds,
      assignedTaskIds,
      authority.managedUserNorms,
    ),
  );

  const [departments, activeProjects] = await Promise.all([
    hydrateDepartments(scope.env, deptRes.results),
    hydrateProjects(scope.env, projRes.results),
  ]);

  const isActiveStatus = (s: string) => s !== "COMPLETED" && s !== "CLOSED";
  const tasksByStatus: Record<string, number> = {};
  const tasksByPriority: Record<string, number> = {};

  let open = 0;
  let assigned = 0;
  let completed = 0;
  let overdue = 0;
  let blocked = 0;
  let archived = 0;

  const deptStats = new Map<string, { openCount: number; completedCount: number; overdueCount: number }>();
  for (const d of departments) {
    deptStats.set(d.id, { openCount: 0, completedCount: 0, overdueCount: 0 });
  }

  const upcomingRows: TaskRow[] = [];

  for (const t of visibleRows) {
    tasksByStatus[t.status] = (tasksByStatus[t.status] ?? 0) + 1;
    if (isActiveStatus(t.status)) {
      tasksByPriority[t.priority] = (tasksByPriority[t.priority] ?? 0) + 1;
      open += 1;
      if (assignedTaskIds.has(t.id)) assigned += 1;
      if (t.status === "BLOCKED") blocked += 1;
      if (t.due_date && t.due_date < today) overdue += 1;
      if (t.due_date) upcomingRows.push(t);
    } else if (t.status === "COMPLETED") {
      completed += 1;
    }

    if (isTaskArchived({ status: t.status, completedAt: t.completed_at, updatedAt: t.updated_at }, nowMs)) {
      archived += 1;
    }

    if (t.department_id && deptStats.has(t.department_id)) {
      const bucket = deptStats.get(t.department_id)!;
      if (isActiveStatus(t.status)) {
        bucket.openCount += 1;
        if (t.due_date && t.due_date < today) bucket.overdueCount += 1;
      } else if (t.status === "COMPLETED") {
        bucket.completedCount += 1;
      }
    }
  }

  const recentSlice = visibleRows.slice(0, 12);
  upcomingRows.sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));
  const upcomingSlice = upcomingRows.slice(0, 10);

  // Active/overdue/blocked tasks assigned to the user's operational/functional/office/team reports
  // (excluding tasks already assigned to the actor themselves).
  const managedReportsRows: TaskRow[] = [];
  if (authority.managedUserNorms.size) {
    for (const t of visibleRows) {
      if (!isActiveStatus(t.status)) continue;
      if (assignedTaskIds.has(t.id)) continue;
      const assignees = assigneesByTask.get(t.id) ?? [];
      if (assignees.some((uid) => authority.managedUserNorms.has(normaliseEmail(uid)))) {
        managedReportsRows.push(t);
      }
    }
    managedReportsRows.sort((a, b) => {
      const aUrgent = a.status === "BLOCKED" || Boolean(a.due_date && a.due_date < today) ? 0 : 1;
      const bUrgent = b.status === "BLOCKED" || Boolean(b.due_date && b.due_date < today) ? 0 : 1;
      if (aUrgent !== bUrgent) return aUrgent - bUrgent;
      if (a.due_date && b.due_date && a.due_date !== b.due_date) return a.due_date.localeCompare(b.due_date);
      if (a.due_date && !b.due_date) return -1;
      if (!a.due_date && b.due_date) return 1;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }
  const managedReportsSlice = managedReportsRows.slice(0, 30);

  // Deduplicate hydration across recent, upcoming, and managed reports slices.
  const toHydrateMap = new Map<string, TaskRow>();
  for (const t of recentSlice) toHydrateMap.set(t.id, t);
  for (const t of upcomingSlice) toHydrateMap.set(t.id, t);
  for (const t of managedReportsSlice) toHydrateMap.set(t.id, t);
  const hydratedList = await hydrateTasks(scope.env, [...toHydrateMap.values()]);
  const hydratedById = new Map(hydratedList.map((t) => [t.id, t]));

  const departmentSummary: PmDepartmentSummary[] = departments.map((d) => {
    const st = deptStats.get(d.id) ?? { openCount: 0, completedCount: 0, overdueCount: 0 };
    return {
      departmentId: d.id,
      name: d.name,
      openCount: st.openCount,
      completedCount: st.completedCount,
      overdueCount: st.overdueCount,
      memberCount: d.memberCount ?? 0,
    };
  });

  const payload: PmDashboard = {
    entityId: scope.entityId,
    kpis: {
      open,
      assigned,
      completed,
      overdue,
      blocked,
      activeProjects: activeProjects.filter((p) => p.status === "ACTIVE").length,
      departments: departments.length,
      archived,
    },
    tasksByStatus,
    tasksByPriority,
    recentTasks: recentSlice.map((t) => hydratedById.get(t.id)!).filter(Boolean),
    upcomingDue: upcomingSlice.map((t) => hydratedById.get(t.id)!).filter(Boolean),
    managedReportsTasks: managedReportsSlice.map((t) => hydratedById.get(t.id)!).filter(Boolean),
    activeProjects,
    departmentSummary,
  };

  return json(payload);
});

// ---- Projects CRUD ----

projectsRouter.get("/projects", async (c) => {
  const scope = await pmScope(c);
  const status = (c.req.query("status") || "").trim();
  const search = (c.req.query("search") || "").trim();

  const clauses = ["entity_id = ?"];
  const params: unknown[] = [scope.entityId];

  if (status) {
    clauses.push("status = ?");
    params.push(status);
  }
  if (search) {
    const like = `%${escapeLike(search)}%`;
    clauses.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT * FROM pm_projects WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 200`,
  )
    .bind(...params)
    .all<ProjectRow>();

  const payload: PmProjectList = {
    projects: await hydrateProjects(scope.env, results),
  };
  return json(payload);
});

projectsRouter.post("/projects", async (c) => {
  const input = await valid(c.get("ctx").request, PmProjectInput);
  const scope = await pmScope(c, input.entityId);

  if (!scope.isLead) {
    throw new InvoiceError("Creating projects requires the Project lead role or above", 403);
  }

  const startDate = cleanOptionalDate(input.startDate) ?? null;
  const dueDate = cleanOptionalDate(input.dueDate) ?? null;
  if (startDate && dueDate && dueDate < startDate) {
    throw new InvoiceError("Due date cannot be earlier than start date", 400);
  }

  const managerNorm = input.managerUserId ? normaliseEmail(input.managerUserId) : scope.actorNorm;
  const memberNorms = [...new Set([managerNorm, ...input.memberIds.map(normaliseEmail)])];
  await assertScopedUsers(scope, memberNorms, "project member");

  const id = crypto.randomUUID();
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO pm_projects (id, entity_id, name, description, manager_user_id, status, start_date, due_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, scope.entityId, input.name, input.description, managerNorm, input.status, startDate, dueDate, now, now),
  ];
  for (const uid of memberNorms) {
    stmts.push(
      scope.env.DB.prepare("INSERT OR IGNORE INTO pm_project_members (project_id, user_id) VALUES (?, ?)").bind(
        id,
        uid,
      ),
    );
  }
  await scope.env.DB.batch(stmts);

  await recordProjectActivity(scope.env, id, scope.actorNorm, "project.created", {
    name: input.name,
    status: input.status,
    managerUserId: managerNorm,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "project.created",
    summary: `Created project ${input.name}`,
    actor: scope.actor,
  });

  const created = await loadProject(scope.env, id);
  const [hydrated] = await hydrateProjects(scope.env, [created]);
  return json(hydrated, 201);
});

projectsRouter.get("/projects/:id", async (c) => {
  const id = c.req.param("id");
  const row = await loadProject(c.get("ctx").env, id);
  const scope = await pmScope(c, row.entity_id);

  const [projects, actRes] = await Promise.all([
    hydrateProjects(scope.env, [row]),
    scope.env.DB.prepare(
      "SELECT * FROM pm_project_activity WHERE project_id = ? ORDER BY created_at DESC LIMIT 100",
    )
      .bind(id)
      .all<ProjectActivityRow>(),
  ]);

  const actorIds = actRes.results.map((a) => a.actor_user_id).filter(Boolean) as string[];
  const peopleMap = await resolvePeopleMap(scope.env, actorIds);

  const activity: PmProjectActivity[] = actRes.results.map((a) => {
    const norm = a.actor_user_id ? normaliseEmail(a.actor_user_id) : null;
    return {
      id: a.id,
      projectId: a.project_id,
      actorUserId: norm,
      actorName: norm ? (peopleMap.get(norm)?.name ?? norm) : "System",
      action: a.action,
      detail: parseDetailJson(a.detail),
      createdAt: a.created_at,
    };
  });

  const payload: PmProjectDetail = {
    project: projects[0],
    activity,
  };
  return json(payload);
});

async function handleUpdateProject(c: Context<AppEnv>) {
  const id = c.req.param("id") || "";
  const existing = await loadProject(c.get("ctx").env, id);
  const scope = await pmScope(c, existing.entity_id);

  if (!scope.isManager && !sameUser(existing.manager_user_id, scope.actorNorm)) {
    throw new InvoiceError("Only the project manager or a Projects manager can update this project", 403);
  }

  const input = await valid(c.get("ctx").request, PmProjectUpdateInput);

  const nextName = input.name !== undefined ? input.name : existing.name;
  const nextDescription = input.description !== undefined ? input.description : existing.description;
  const nextStatus = input.status !== undefined ? input.status : existing.status;
  const nextManager =
    input.managerUserId !== undefined ? normaliseEmail(input.managerUserId) : existing.manager_user_id;
  const nextStart = input.startDate !== undefined ? (cleanOptionalDate(input.startDate) ?? null) : existing.start_date;
  const nextDue = input.dueDate !== undefined ? (cleanOptionalDate(input.dueDate) ?? null) : existing.due_date;

  if (nextStart && nextDue && nextDue < nextStart) {
    throw new InvoiceError("Due date cannot be earlier than start date", 400);
  }

  const nextMembers =
    input.memberIds !== undefined ? [...new Set([nextManager, ...input.memberIds.map(normaliseEmail)])] : null;
  const toValidate = nextMembers ?? (input.managerUserId !== undefined ? [nextManager] : []);
  if (toValidate.length) {
    await assertScopedUsers(scope, toValidate, "project member");
  }

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `UPDATE pm_projects
       SET name = ?, description = ?, manager_user_id = ?, status = ?, start_date = ?, due_date = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(nextName, nextDescription, nextManager, nextStatus, nextStart, nextDue, now, id),
  ];

  if (nextMembers !== null) {
    stmts.push(scope.env.DB.prepare("DELETE FROM pm_project_members WHERE project_id = ?").bind(id));
    for (const uid of nextMembers) {
      stmts.push(
        scope.env.DB.prepare("INSERT OR IGNORE INTO pm_project_members (project_id, user_id) VALUES (?, ?)").bind(
          id,
          uid,
        ),
      );
    }
  } else if (input.managerUserId !== undefined) {
    stmts.push(
      scope.env.DB.prepare("INSERT OR IGNORE INTO pm_project_members (project_id, user_id) VALUES (?, ?)").bind(
        id,
        nextManager,
      ),
    );
  }

  await scope.env.DB.batch(stmts);

  const changes: Record<string, unknown> = {};
  if (nextName !== existing.name) changes.name = { from: existing.name, to: nextName };
  if (nextStatus !== existing.status) changes.status = { from: existing.status, to: nextStatus };
  if (nextManager !== existing.manager_user_id) changes.managerUserId = { from: existing.manager_user_id, to: nextManager };
  if (nextStart !== existing.start_date) changes.startDate = { from: existing.start_date, to: nextStart };
  if (nextDue !== existing.due_date) changes.dueDate = { from: existing.due_date, to: nextDue };

  await recordProjectActivity(scope.env, id, scope.actorNorm, "project.updated", changes);

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "projects",
    recordId: id,
    action: "project.updated",
    summary: `Updated project ${nextName}`,
    actor: scope.actor,
  });

  const updated = await loadProject(scope.env, id);
  const [hydrated] = await hydrateProjects(scope.env, [updated]);
  return json(hydrated);
}

projectsRouter.put("/projects/:id", handleUpdateProject);
projectsRouter.patch("/projects/:id", handleUpdateProject);

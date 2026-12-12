// Shared helpers for Centra Projects (Package 6 migration):
// scope/RBAC resolution, visibility & workflow rules, directory lookups, task hydration,
// immutable activity writers, and Centra Projects notifications/emails.
import {
  DEFAULT_PM_WORKFLOW_STAGES,
  type PmAssignmentStatus,
  type PmPerson,
  type PmTask,
  type PmTaskAssignee,
  type PmTaskCategory,
  type PmTaskPriority,
  type PmTaskStatus,
  type PmTaskVisibility,
  type PmWorkflowStage,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Context } from "hono";
import type { Env } from "../env";
import type { AppEnv } from "../hono";
import { nowIso } from "../http";
import { appUrl, layout, sendMail } from "../mail";
import { moduleAccessFor, moduleAtLeast, modulesOf } from "../modules";
import { notify } from "../notify";
import { companyUnits } from "../payables";
import type { Tree } from "../units";

export type PmRole = "staff" | "lead" | "manager" | "admin";

const PM_ROLE_RANK: Record<string, number> = {
  staff: 1,
  lead: 2,
  manager: 3,
  admin: 4,
};

export interface PmScope {
  env: Env;
  tree: Tree;
  request: Request;
  actor: string;
  actorNorm: string;
  unitId: string;
  entityId: string;
  unitIds: string[];
  access: Map<string, string>;
  legalIds: string[];
  role: PmRole;
  isLead: boolean;
  isManager: boolean;
  isAdmin: boolean;
}

export const isLeadRole = (role: string | undefined): boolean =>
  moduleAtLeast("projects", role, "lead");

export const isManagerRole = (role: string | undefined): boolean =>
  moduleAtLeast("projects", role, "manager");

export const isAdminRole = (role: string | undefined): boolean =>
  moduleAtLeast("projects", role, "admin");

export const sameUser = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Boolean(a && b && normaliseEmail(a) === normaliseEmail(b));

/** Escape SQLite LIKE wildcards (`\`, `%`, `_`) for use with `ESCAPE '\'`. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Normalise optional date strings: empty string becomes null. */
export function cleanOptionalDate(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Highest Projects role held on `unitId`, its legal entity, or any unit under that legal entity. */
export function pmRoleFor(access: Map<string, string>, tree: Tree, unitId: string): PmRole | undefined {
  const direct = access.get(unitId);
  if (direct) return direct as PmRole;
  if (!tree.byId.has(unitId)) return undefined;
  const { legalId, unitIds } = companyUnits(tree, unitId);
  let best = access.get(legalId);
  for (const id of unitIds) {
    const r = access.get(id);
    if (r && (PM_ROLE_RANK[r] ?? 0) > (PM_ROLE_RANK[best ?? ""] ?? 0)) best = r;
  }
  return best as PmRole | undefined;
}

/**
 * Resolve the Projects request scope: actor, active unitId, legal entityId, all accessible legal
 * entities, and effective role booleans (`isLead`, `isManager`, `isAdmin`).
 * Always verifies `modulesOf(env, tree, entityId).projects` is enabled.
 */
export async function pmScope(c: Context<AppEnv>, requestedEntityId?: string): Promise<PmScope> {
  const { env, tree, email, request } = c.get("ctx");
  const access = await moduleAccessFor(env, tree, email, "projects");
  if (!access.size) throw new InvoiceError("You do not have access to Centra Projects", 403);

  const legalIds = [...new Set([...access.keys()].map((id) => companyUnits(tree, id).legalId))];
  const rawTarget =
    requestedEntityId || c.req.query("entityId") || c.req.query("unitId") || request.headers.get("X-Unit") || "";

  let unitId: string;
  if (rawTarget) {
    if (!tree.byId.has(rawTarget)) throw new InvoiceError("That company or unit does not exist", 404);
    const role = pmRoleFor(access, tree, rawTarget);
    if (!role) throw new InvoiceError("You have no Projects role on that company or unit", 403);
    unitId = rawTarget;
  } else {
    let picked = legalIds[0] ?? [...access.keys()][0];
    for (const id of legalIds) {
      if ((await modulesOf(env, tree, id)).projects) {
        picked = id;
        break;
      }
    }
    unitId = picked;
  }

  const { legalId, unitIds } = companyUnits(tree, unitId);
  if (!(await modulesOf(env, tree, legalId)).projects) {
    throw new InvoiceError("Centra Projects is switched off for this company", 403);
  }
  const role = pmRoleFor(access, tree, unitId) ?? "staff";

  return {
    env,
    tree,
    request,
    actor: email,
    actorNorm: normaliseEmail(email),
    unitId,
    entityId: legalId,
    unitIds,
    access,
    legalIds,
    role,
    isLead: isLeadRole(role),
    isManager: isManagerRole(role),
    isAdmin: isAdminRole(role),
  };
}

// ---- JSON & Workflow Parsing ----

export function parseWorkflowStatuses(raw: string | null | undefined): PmWorkflowStage[] {
  if (!raw) return [...DEFAULT_PM_WORKFLOW_STAGES];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 2) {
      const validStages = parsed.filter(
        (s): s is PmWorkflowStage =>
          Boolean(s && typeof s === "object" && typeof s.id === "string" && typeof s.label === "string" && s.label.trim()),
      );
      if (validStages.length >= 2) return validStages;
    }
  } catch {
    // Fall back to default workflow stages.
  }
  return [...DEFAULT_PM_WORKFLOW_STAGES];
}

export function parseLabels(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((x) => String(x)).filter(Boolean);
  } catch {
    // Ignore malformed JSON.
  }
  return [];
}

export function parseDetailJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON.
  }
  return {};
}

// ---- Visibility, Permission & Workflow Rules ----

export interface TaskVisibilityTarget {
  id: string;
  visibility: PmTaskVisibility | string;
  creatorUserId: string;
  departmentId: string | null;
  participatingDepartmentIds?: string[];
}

export function canSeeTask(
  task: TaskVisibilityTarget,
  actorNorm: string,
  deptIds: Set<string> | string[],
  assignedTaskIds: Set<string> | string[],
): boolean {
  if (task.visibility === "PUBLIC") return true;
  const assignedSet = assignedTaskIds instanceof Set ? assignedTaskIds : new Set(assignedTaskIds);
  if (sameUser(task.creatorUserId, actorNorm) || assignedSet.has(task.id)) return true;
  if (task.visibility !== "DEPARTMENT") return false;
  const deptSet = deptIds instanceof Set ? deptIds : new Set(deptIds);
  if (task.departmentId && deptSet.has(task.departmentId)) return true;
  return (task.participatingDepartmentIds ?? []).some((id) => deptSet.has(id));
}

export function canEditTask(
  task: { creatorUserId: string; departmentId: string | null },
  actorNorm: string,
  headDeptIds: Set<string>,
  assignedUserNorms: Set<string>,
  scope: Pick<PmScope, "isManager" | "isAdmin">,
): boolean {
  if (sameUser(task.creatorUserId, actorNorm)) return true;
  if (assignedUserNorms.has(actorNorm)) return true;
  if (task.departmentId && headDeptIds.has(task.departmentId)) return true;
  return scope.isManager || scope.isAdmin;
}

export function canManageTaskAssignees(
  task: { creatorUserId: string; departmentId: string | null },
  actorNorm: string,
  headDeptIds: Set<string>,
  scope: Pick<PmScope, "isLead" | "isManager" | "isAdmin">,
): boolean {
  if (sameUser(task.creatorUserId, actorNorm)) return true;
  if (task.departmentId && headDeptIds.has(task.departmentId)) return true;
  return scope.isManager || scope.isAdmin;
}

export function canCloseOrDeleteTask(
  task: { creatorUserId: string },
  actorNorm: string,
  scope: Pick<PmScope, "isManager" | "isAdmin">,
): boolean {
  return sameUser(task.creatorUserId, actorNorm) || scope.isManager || scope.isAdmin;
}

export function canReopenTask(scope: Pick<PmScope, "isManager" | "isAdmin">): boolean {
  return scope.isManager || scope.isAdmin;
}

export function canManageDepartments(scope: Pick<PmScope, "isManager" | "isAdmin">): boolean {
  return scope.isManager || scope.isAdmin;
}

export function requireManageDepartments(
  scope: Pick<PmScope, "isManager" | "isAdmin">,
  doing = "Managing departments",
): void {
  if (!canManageDepartments(scope)) {
    throw new InvoiceError(`${doing} requires the Projects manager or admin role`, 403);
  }
}

export function validateDepartmentAssignees(
  assigneeIds: string[],
  memberIds: string[],
  departmentHeadId: string | null,
): boolean {
  const allowed = new Set<string>(memberIds.map(normaliseEmail));
  if (departmentHeadId) allowed.add(normaliseEmail(departmentHeadId));
  return assigneeIds.every((id) => allowed.has(normaliseEmail(id)));
}

const GENERIC_TRANSITIONS: Record<PmTaskStatus, PmTaskStatus[]> = {
  BACKLOG: ["NEW", "TODO", "IN_PROGRESS", "BLOCKED"],
  NEW: ["BACKLOG", "TODO", "IN_PROGRESS", "BLOCKED"],
  TODO: ["BACKLOG", "IN_PROGRESS", "BLOCKED"],
  IN_PROGRESS: ["TODO", "IN_REVIEW", "TESTING", "BUSINESS_ACCEPTANCE", "COMPLETED", "BLOCKED"],
  IN_REVIEW: ["IN_PROGRESS", "TESTING", "BUSINESS_ACCEPTANCE", "COMPLETED", "BLOCKED"],
  TESTING: ["IN_PROGRESS", "IN_REVIEW", "BUSINESS_ACCEPTANCE", "COMPLETED", "BLOCKED"],
  BUSINESS_ACCEPTANCE: ["IN_PROGRESS", "TESTING", "COMPLETED", "BLOCKED"],
  COMPLETED: [],
  CLOSED: [],
  BLOCKED: ["TODO", "IN_PROGRESS"],
};

export function canTransitionGenericStatus(from: PmTaskStatus, to: PmTaskStatus): boolean {
  return from === to || (GENERIC_TRANSITIONS[from]?.includes(to) ?? false);
}

/**
 * Validate a task's status (for creation or transition) against the department's `workflow_statuses`
 * (or the default generic workflow when the task has no department).
 */
export function validateWorkflowStatus(opts: {
  currentStatus?: PmTaskStatus;
  nextStatus: PmTaskStatus;
  workflowStatuses: PmWorkflowStage[];
  hasDepartment: boolean;
  isPrivileged: boolean;
}): void {
  if (opts.nextStatus === "CLOSED") {
    throw new InvoiceError("Use the close action and include a cancellation reason", 400);
  }
  const allowedIds = new Set(opts.workflowStatuses.map((s) => s.id));
  if (!allowedIds.has(opts.nextStatus)) {
    throw new InvoiceError("Choose a status from this task's workflow", 400);
  }
  if (opts.currentStatus && !opts.hasDepartment) {
    const allowed =
      canTransitionGenericStatus(opts.currentStatus, opts.nextStatus) ||
      (opts.isPrivileged && opts.currentStatus === "COMPLETED");
    if (!allowed) {
      throw new InvoiceError("That status change is not allowed from the current workflow stage", 400);
    }
  }
}

// ---- Archive Helper (36-hour completed grace window from Package 6) ----

export const ARCHIVE_GRACE_MS = 36 * 60 * 60 * 1000;

export function isTaskArchived(task: { status: string; completedAt: string | null; updatedAt: string }, nowMs = Date.now()): boolean {
  if (task.status === "CLOSED") return true;
  if (task.status !== "COMPLETED") return false;
  const ref = Date.parse(task.completedAt ?? task.updatedAt);
  return Number.isFinite(ref) && ref <= nowMs - ARCHIVE_GRACE_MS;
}

// ---- Scoped Directory & People Lookups ----

/** All unit IDs within the active company plus its ancestor chain (so parent-level role holders appear). */
export function scopedDirectoryUnitIds(scope: Pick<PmScope, "tree" | "entityId" | "unitIds">): string[] {
  const set = new Set<string>(scope.unitIds);
  for (const u of scope.tree.chain(scope.entityId)) set.add(u.id);
  return [...set];
}

/** List active users scoped strictly to units accessible within `scope.entityId`. */
export async function listScopedDirectory(scope: Pick<PmScope, "env" | "tree" | "entityId" | "unitIds">): Promise<PmPerson[]> {
  const unitList = scopedDirectoryUnitIds(scope);
  if (!unitList.length) return [];
  const marks = unitList.map(() => "?").join(",");
  const { results } = await scope.env.DB.prepare(
    `SELECT DISTINCT u.email_norm, u.email, u.name, u.title
     FROM users u
     WHERE u.active = 1 AND (
       EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm AND m.entity_id IN (${marks}))
       OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm AND r.entity_id IN (${marks}))
     )
     ORDER BY lower(CASE WHEN u.name <> '' THEN u.name ELSE u.email END)
     LIMIT 500`,
  )
    .bind(...unitList, ...unitList)
    .all<{ email_norm: string; email: string; name: string; title: string }>();

  return results.map((u) => ({
    id: u.email_norm,
    email: u.email,
    name: u.name || u.email,
    title: u.title || "",
    avatarUrl: null,
  }));
}

/** Resolve user display records by normalised email (chunks at 80 for D1 parameter limits). */
export async function resolvePeopleMap(env: Env, userIds: string[]): Promise<Map<string, PmPerson>> {
  const out = new Map<string, PmPerson>();
  const norms = [...new Set(userIds.filter(Boolean).map(normaliseEmail))];
  for (let i = 0; i < norms.length; i += 80) {
    const chunk = norms.slice(i, i + 80);
    const { results } = await env.DB.prepare(
      `SELECT email_norm, email, name, title FROM users WHERE email_norm IN (${chunk.map(() => "?").join(",")})`,
    )
      .bind(...chunk)
      .all<{ email_norm: string; email: string; name: string; title: string }>();
    for (const u of results) {
      out.set(u.email_norm, {
        id: u.email_norm,
        email: u.email,
        name: u.name || u.email,
        title: u.title || "",
        avatarUrl: null,
      });
    }
  }
  return out;
}

/** Verify every supplied userId belongs to an active user in the scoped company directory. */
export async function assertScopedUsers(
  scope: Pick<PmScope, "env" | "tree" | "entityId" | "unitIds">,
  userIds: string[],
  label = "selected user",
): Promise<PmPerson[]> {
  const norms = [...new Set(userIds.filter(Boolean).map(normaliseEmail))];
  if (!norms.length) return [];
  const directory = await listScopedDirectory(scope);
  const byId = new Map(directory.map((p) => [p.id, p]));
  const found: PmPerson[] = [];
  for (const id of norms) {
    const person = byId.get(id);
    if (!person) {
      throw new InvoiceError(`One or more ${label}s are unavailable in this company`, 400);
    }
    found.push(person);
  }
  return found;
}

/** Department IDs where the actor is a member or head (within `entityId`). */
export async function actorDepartmentIds(
  env: Env,
  entityId: string,
  actorNorm: string,
): Promise<{ memberDeptIds: Set<string>; headDeptIds: Set<string>; allDeptIds: Set<string> }> {
  const [memberRows, headRows] = await Promise.all([
    env.DB.prepare(
      `SELECT m.department_id
       FROM pm_department_members m
       JOIN pm_departments d ON d.id = m.department_id
       WHERE d.entity_id = ? AND m.user_id = ?`,
    )
      .bind(entityId, actorNorm)
      .all<{ department_id: string }>(),
    env.DB.prepare("SELECT id FROM pm_departments WHERE entity_id = ? AND head_user_id = ?")
      .bind(entityId, actorNorm)
      .all<{ id: string }>(),
  ]);
  const memberDeptIds = new Set(memberRows.results.map((r) => r.department_id));
  const headDeptIds = new Set(headRows.results.map((r) => r.id));
  const allDeptIds = new Set<string>([...memberDeptIds, ...headDeptIds]);
  return { memberDeptIds, headDeptIds, allDeptIds };
}

// ---- Immutable Domain Activity Writers ----

export async function recordProjectActivity(
  env: Env,
  projectId: string,
  actorNorm: string | null,
  action: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO pm_project_activity (id, project_id, actor_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), projectId, actorNorm, action, JSON.stringify(detail), nowIso())
    .run();
}

export async function recordTaskActivity(
  env: Env,
  taskId: string,
  actorNorm: string | null,
  action: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO pm_task_activity (id, task_id, actor_user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), taskId, actorNorm, action, JSON.stringify(detail), nowIso())
    .run();
}

export async function recordAssignmentActivity(
  env: Env,
  assignmentId: string,
  actorNorm: string | null,
  fromStatus: string | null,
  toStatus: string,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), assignmentId, actorNorm, fromStatus, toStatus, nowIso())
    .run();
}

// ---- Task Row & Hydration ----

export interface TaskRow {
  id: string;
  entity_id: string;
  title: string;
  description: string;
  category: PmTaskCategory;
  visibility: PmTaskVisibility;
  status: PmTaskStatus;
  priority: PmTaskPriority;
  creator_user_id: string;
  department_id: string | null;
  project_id: string | null;
  primary_assignee_id: string | null;
  start_date: string | null;
  due_date: string | null;
  labels: string;
  completed_at: string | null;
  closed_at: string | null;
  closed_by_id: string | null;
  closure_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface AssignmentRow {
  id: string;
  task_id: string;
  user_id: string;
  responsibility: string;
  status: PmAssignmentStatus;
  assigned_by_id: string;
  created_at: string;
}

/** Hydrate raw `pm_tasks` rows into full `PmTask` contracts with assignees, department/project names, and counts. */
export async function hydrateTasks(env: Env, rows: TaskRow[]): Promise<PmTask[]> {
  if (!rows.length) return [];
  const taskIds = rows.map((r) => r.id);

  const assignmentsByTask = new Map<string, AssignmentRow[]>();
  const participatingByTask = new Map<string, string[]>();
  const commentCounts = new Map<string, number>();
  const attachmentCounts = new Map<string, number>();

  for (let i = 0; i < taskIds.length; i += 80) {
    const chunk = taskIds.slice(i, i + 80);
    const marks = chunk.map(() => "?").join(",");
    const [assignRes, partRes, commentRes, attachRes] = await Promise.all([
      env.DB.prepare(
        `SELECT id, task_id, user_id, responsibility, status, assigned_by_id, created_at
         FROM pm_task_assignments WHERE task_id IN (${marks}) ORDER BY created_at`,
      )
        .bind(...chunk)
        .all<AssignmentRow>(),
      env.DB.prepare(`SELECT task_id, department_id FROM pm_task_departments WHERE task_id IN (${marks})`)
        .bind(...chunk)
        .all<{ task_id: string; department_id: string }>(),
      env.DB.prepare(`SELECT task_id, COUNT(*) AS n FROM pm_task_comments WHERE task_id IN (${marks}) GROUP BY task_id`)
        .bind(...chunk)
        .all<{ task_id: string; n: number }>(),
      env.DB.prepare(`SELECT task_id, COUNT(*) AS n FROM pm_task_attachments WHERE task_id IN (${marks}) GROUP BY task_id`)
        .bind(...chunk)
        .all<{ task_id: string; n: number }>(),
    ]);
    for (const a of assignRes.results) {
      const list = assignmentsByTask.get(a.task_id) ?? [];
      list.push(a);
      assignmentsByTask.set(a.task_id, list);
    }
    for (const p of partRes.results) {
      const list = participatingByTask.get(p.task_id) ?? [];
      list.push(p.department_id);
      participatingByTask.set(p.task_id, list);
    }
    for (const c of commentRes.results) commentCounts.set(c.task_id, c.n);
    for (const a of attachRes.results) attachmentCounts.set(a.task_id, a.n);
  }

  const deptIds = [...new Set(rows.map((r) => r.department_id).filter(Boolean) as string[])];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter(Boolean) as string[])];
  const userIds: string[] = rows.map((r) => r.creator_user_id);
  for (const list of assignmentsByTask.values()) {
    for (const a of list) userIds.push(a.user_id);
  }

  const deptNames = new Map<string, string>();
  const projectNames = new Map<string, string>();

  const [peopleMap] = await Promise.all([
    resolvePeopleMap(env, userIds),
    deptIds.length
      ? env.DB.prepare(`SELECT id, name FROM pm_departments WHERE id IN (${deptIds.map(() => "?").join(",")})`)
          .bind(...deptIds)
          .all<{ id: string; name: string }>()
          .then(({ results }) => {
            for (const d of results) deptNames.set(d.id, d.name);
          })
      : Promise.resolve(),
    projectIds.length
      ? env.DB.prepare(`SELECT id, name FROM pm_projects WHERE id IN (${projectIds.map(() => "?").join(",")})`)
          .bind(...projectIds)
          .all<{ id: string; name: string }>()
          .then(({ results }) => {
            for (const p of results) projectNames.set(p.id, p.name);
          })
      : Promise.resolve(),
  ]);

  return rows.map((r): PmTask => {
    const assignees: PmTaskAssignee[] = (assignmentsByTask.get(r.id) ?? []).map((a) => {
      const person = peopleMap.get(normaliseEmail(a.user_id));
      return {
        assignmentId: a.id,
        id: normaliseEmail(a.user_id),
        email: person?.email ?? a.user_id,
        name: person?.name ?? a.user_id,
        avatarUrl: person?.avatarUrl ?? null,
        responsibility: a.responsibility,
        status: a.status,
        assignedById: a.assigned_by_id,
        assignedAt: a.created_at,
      };
    });

    const creator = peopleMap.get(normaliseEmail(r.creator_user_id));

    return {
      id: r.id,
      entityId: r.entity_id,
      title: r.title,
      description: r.description,
      category: r.category,
      visibility: r.visibility,
      status: r.status,
      priority: r.priority,
      creatorUserId: r.creator_user_id,
      creatorName: creator?.name ?? r.creator_user_id,
      departmentId: r.department_id,
      departmentName: r.department_id ? (deptNames.get(r.department_id) ?? null) : null,
      participatingDepartmentIds: participatingByTask.get(r.id) ?? [],
      projectId: r.project_id,
      projectName: r.project_id ? (projectNames.get(r.project_id) ?? null) : null,
      primaryAssigneeId: r.primary_assignee_id,
      startDate: r.start_date,
      dueDate: r.due_date,
      labels: parseLabels(r.labels),
      completedAt: r.completed_at,
      closedAt: r.closed_at,
      closedById: r.closed_by_id,
      closureReason: r.closure_reason,
      assignees,
      commentCount: commentCounts.get(r.id) ?? 0,
      attachmentCount: attachmentCounts.get(r.id) ?? 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

// ---- Task Assignment Email & Notification ----

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/**
 * Notify an assignee in Centra and send a branded Centra Projects email using
 * `layout(..., "projects")` + `sendMail(..., "projects")`. Never throws.
 */
export async function sendTaskAssignedEmail(
  env: Env,
  toEmail: string,
  task: { id: string; entityId: string; title: string; priority?: string; dueDate?: string | null },
  opts: { assignedByEmail?: string; assignedByName?: string; responsibility?: string } = {},
): Promise<void> {
  if (!toEmail) return;
  if (opts.assignedByEmail && sameUser(toEmail, opts.assignedByEmail)) return;

  const link = `/next/projects/tasks/${encodeURIComponent(task.id)}`;
  const href = `${appUrl(env)}${link}`;
  const assigner = opts.assignedByName || opts.assignedByEmail || "A colleague";
  const bodyParts = [
    `${assigner} assigned you to "${task.title}".`,
    task.priority ? `Priority: ${task.priority}.` : "",
    task.dueDate ? `Due date: ${task.dueDate}.` : "",
    opts.responsibility ? `Responsibility: ${opts.responsibility}.` : "",
  ].filter(Boolean);
  const summaryBody = bodyParts.join(" ");

  const htmlRows = [
    `<tr><td style="padding:0 0 14px">${escapeHtml(assigner)} assigned you to a task in Centra Projects.</td></tr>`,
    `<tr><td style="padding:14px 16px;background:#eff6ff;border:1px solid #e2e8f0;border-radius:10px;font-size:14px;color:#0f1b2d"><strong>${escapeHtml(task.title)}</strong>${task.priority ? `<br><span style="color:#475569">Priority: ${escapeHtml(task.priority)}</span>` : ""}${task.dueDate ? `<br><span style="color:#475569">Due: ${escapeHtml(task.dueDate)}</span>` : ""}${opts.responsibility ? `<br><span style="color:#475569">Responsibility: ${escapeHtml(opts.responsibility)}</span>` : ""}</td></tr>`,
    `<tr><td style="padding:14px 0 6px">Open Centra Projects to review the task and update your progress.</td></tr>`,
  ].join("");

  const html = layout({
    app: appUrl(env),
    module: "projects",
    preheader: `Task assigned: ${task.title}`,
    heading: "You have been assigned a task",
    body: htmlRows,
    cta: { label: "Open in Centra Projects", href },
    footnote: "Centra Projects sends these when a task is assigned to you.",
  });

  const text = [
    `You have been assigned a task: ${task.title}`,
    "",
    summaryBody,
    "",
    `Open in Centra Projects: ${href}`,
  ].join("\n");

  const work = Promise.allSettled([
    notify(
      env,
      [toEmail],
      {
        unitId: task.entityId,
        kind: "projects",
        recordId: task.id,
        title: `Assigned task: ${task.title}`.slice(0, 200),
        body: summaryBody.slice(0, 500),
        link,
        module: "projects",
      },
      opts.assignedByEmail ?? "",
    ),
    sendMail(
      env,
      toEmail,
      {
        subject: `Task assigned: ${task.title}`.slice(0, 120),
        text,
        html,
      },
      "projects",
    ),
  ]);

  if (env.defer) env.defer(work);
  else await work;
}

// Shared helpers for Centra Projects (Package 6 migration):
// scope/RBAC resolution, visibility & workflow rules, directory lookups, task hydration,
// immutable activity writers, and Centra Projects notifications/emails.
import {
  DEFAULT_PM_WORKFLOW_STAGES,
  type PmAssignmentStatus,
  type PmPerson,
  type PmRecurrenceRule,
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

/** Shift an ISO YYYY-MM-DD date forward by the given recurrence rule (UTC, month-end clamped). */
export function shiftRecurrenceDate(isoDate: string | null, rule: PmRecurrenceRule): string | null {
  if (!isoDate || rule === "none") return isoDate;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (rule === "weekly" || rule === "biweekly") {
    const d = new Date(Date.UTC(year, month, day + (rule === "weekly" ? 7 : 14)));
    return d.toISOString().slice(0, 10);
  }
  const addMonths = rule === "monthly" ? 1 : 3;
  const targetMonthTotal = year * 12 + month + addMonths;
  const targetYear = Math.floor(targetMonthTotal / 12);
  const targetMonth = targetMonthTotal % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const d = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
  return d.toISOString().slice(0, 10);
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

// ---- Line-Management & Office Hierarchy Authority ----

export type PmPersonRelationship =
  | "self"
  | "operational_report"
  | "functional_report"
  | "office_report"
  | "team"
  | "company";

export interface PmDirectoryPerson extends PmPerson {
  relationship: PmPersonRelationship;
  canAssign: boolean;
}

export interface ReportingAuthority {
  operationalReports: Set<string>;
  functionalReports: Set<string>;
  officeSubordinateUnitIds: Set<string>;
  officeReports: Set<string>;
  teamMemberNorms: Set<string>;
  managedUserNorms: Set<string>;
}

const FUNCTIONAL_OFFICE_SCOPE: Record<
  string,
  { deptCode: string; defaultOrgUnitId: string; module?: "hr" | "procurement"; moduleRoles?: string[]; financeRole?: string }
> = {
  head_hr: { deptCode: "HR", defaultOrgUnitId: "ou-hrm", module: "hr", moduleRoles: ["manager", "officer", "admin"] },
  head_finance: { deptCode: "FIN", defaultOrgUnitId: "ou-fnc", financeRole: "finance" },
  head_procurement: { deptCode: "PRC", defaultOrgUnitId: "ou-prc", module: "procurement", moduleRoles: ["buyer", "approver", "admin"] },
  head_legal: { deptCode: "LEG", defaultOrgUnitId: "ou-leg" },
};

/**
 * Compute Centra's real-world line-management & office hierarchy authority for `actorNorm`:
 * - Direct & transitive `operational` reports from `reporting_lines`
 * - Direct & transitive `functional` reports from `reporting_lines`
 * - Subordinate units & staff governed by active `office_holders` offices:
 *   `board_chair`/`ceo` -> all group units;
 *   `company_md` -> their company & descendant units;
 *   `component_manager` -> their component & descendant units;
 *   `head_hr`/`head_finance`/`head_procurement`/`head_legal` -> their functional scope
 * - Members of any `pm_departments` where `head_user_id` is `actorNorm`.
 */
export async function getReportingAuthority(
  env: Env,
  tree: Tree,
  actorNorm: string,
  entityId: string,
): Promise<ReportingAuthority> {
  const actor = normaliseEmail(actorNorm);
  const today = nowIso().slice(0, 10);

  const [linesRes, actingRes, officesRes, teamRes] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(r.email_norm, pe.email_norm) AS emp_norm,
              COALESCE(r.manager_norm, me.email_norm) AS mgr_norm,
              r.line
       FROM reporting_lines r
       LEFT JOIN employees pe ON pe.id = r.employee_id
       LEFT JOIN employees me ON me.id = r.manager_employee_id
       WHERE r.starts_on <= ? AND (r.ends_on IS NULL OR r.ends_on > ?)`,
    )
      .bind(today, today)
      .all<{ emp_norm: string | null; mgr_norm: string | null; line: string }>(),
    env.DB.prepare(
      `SELECT manager_norm
       FROM acting_managers
       WHERE acting_norm = ? AND ended_at IS NULL AND starts_on <= ? AND last_day >= ?`,
    )
      .bind(actor, today, today)
      .all<{ manager_norm: string }>(),
    env.DB.prepare(
      `SELECT o.kind, o.entity_id, o.org_unit_id
       FROM office_holders h
       JOIN offices o ON o.id = h.office_id
       WHERE h.email_norm = ? AND h.starts_on <= ? AND (h.ends_on IS NULL OR h.ends_on > ?)`,
    )
      .bind(actor, today, today)
      .all<{ kind: string; entity_id: string; org_unit_id: string | null }>(),
    env.DB.prepare(
      `SELECT DISTINCT m.user_id
       FROM pm_department_members m
       JOIN pm_departments d ON d.id = m.department_id
       WHERE d.entity_id = ? AND d.head_user_id = ?`,
    )
      .bind(entityId, actor)
      .all<{ user_id: string }>(),
  ]);

  // 1. Operational & functional reporting lines (direct & transitive, including acting cover).
  const opByMgr = new Map<string, Set<string>>();
  const fnByMgr = new Map<string, Set<string>>();
  for (const row of linesRes.results) {
    if (!row.emp_norm || !row.mgr_norm) continue;
    const emp = normaliseEmail(row.emp_norm);
    const mgr = normaliseEmail(row.mgr_norm);
    const bucket = row.line === "functional" ? fnByMgr : opByMgr;
    let set = bucket.get(mgr);
    if (!set) {
      set = new Set<string>();
      bucket.set(mgr, set);
    }
    set.add(emp);
  }

  const seedManagers = new Set<string>([actor]);
  for (const a of actingRes.results) {
    if (a.manager_norm) seedManagers.add(normaliseEmail(a.manager_norm));
  }

  const operationalReports = new Set<string>();
  const opSeen = new Set<string>(seedManagers);
  const opQueue = [...seedManagers];
  while (opQueue.length) {
    const cur = opQueue.shift()!;
    for (const rep of opByMgr.get(cur) ?? []) {
      if (!opSeen.has(rep)) {
        opSeen.add(rep);
        if (rep !== actor) operationalReports.add(rep);
        opQueue.push(rep);
      }
    }
  }

  const functionalReports = new Set<string>();
  const fnSeen = new Set<string>(seedManagers);
  const fnQueue: string[] = [];
  for (const seed of seedManagers) {
    for (const rep of fnByMgr.get(seed) ?? []) {
      if (!fnSeen.has(rep)) {
        fnSeen.add(rep);
        if (rep !== actor) functionalReports.add(rep);
        fnQueue.push(rep);
      }
    }
  }
  while (fnQueue.length) {
    const cur = fnQueue.shift()!;
    for (const rep of [...(fnByMgr.get(cur) ?? []), ...(opByMgr.get(cur) ?? [])]) {
      if (!fnSeen.has(rep)) {
        fnSeen.add(rep);
        if (rep !== actor) functionalReports.add(rep);
        fnQueue.push(rep);
      }
    }
  }

  // 2. Office-holder hierarchy: subordinate units & functional-head scopes.
  const officeSubordinateUnitIds = new Set<string>();
  const treeUnitIds = new Set<string>();
  const functionalOffices: { kind: string; orgUnitId: string | null }[] = [];

  for (const o of officesRes.results) {
    if (o.kind === "board_chair" || o.kind === "ceo") {
      for (const id of tree.byId.keys()) {
        officeSubordinateUnitIds.add(id);
        treeUnitIds.add(id);
      }
    } else if (o.kind === "company_md" || o.kind === "component_manager") {
      if (tree.byId.has(o.entity_id)) {
        for (const u of tree.subtree(o.entity_id)) {
          officeSubordinateUnitIds.add(u.id);
          treeUnitIds.add(u.id);
        }
      }
    } else if (o.kind in FUNCTIONAL_OFFICE_SCOPE) {
      const cfg = FUNCTIONAL_OFFICE_SCOPE[o.kind];
      officeSubordinateUnitIds.add(o.org_unit_id || cfg.defaultOrgUnitId);
      functionalOffices.push({ kind: o.kind, orgUnitId: o.org_unit_id });
    }
  }

  const officeReports = new Set<string>();

  // A department head (and a team lead) manages the people placed in it and in its teams.
  const headed = await env.DB.prepare(
    `SELECT m.email_norm FROM org_unit_members m JOIN org_units u ON u.id = m.org_unit_id
       LEFT JOIN org_units p ON p.id = u.parent_id
     WHERE u.active = 1 AND (u.head_norm = ?1 OR p.head_norm = ?1)`,
  )
    .bind(actor)
    .all<{ email_norm: string }>();
  for (const r of headed.results) if (r.email_norm !== actor) officeReports.add(r.email_norm);

  if (treeUnitIds.size) {
    const unitList = [...treeUnitIds];
    const marks = unitList.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT u.email_norm
       FROM users u
       WHERE u.active = 1 AND (
         EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm AND m.entity_id IN (${marks}))
         OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm AND r.entity_id IN (${marks}))
         OR EXISTS (
           SELECT 1
           FROM employees e
           JOIN employment emp ON emp.employee_id = e.id
           WHERE e.email_norm = u.email_norm
             AND e.status = 'active'
             AND emp.entity_id IN (${marks})
             AND emp.effective_from = (
               SELECT MAX(emp2.effective_from)
               FROM employment emp2
               WHERE emp2.employee_id = e.id AND emp2.effective_from <= ?
             )
         )
       )`,
    )
      .bind(...unitList, ...unitList, ...unitList, today)
      .all<{ email_norm: string }>();

    for (const r of results) {
      const norm = normaliseEmail(r.email_norm);
      if (norm !== actor) officeReports.add(norm);
    }
  }

  for (const fo of functionalOffices) {
    const cfg = FUNCTIONAL_OFFICE_SCOPE[fo.kind];
    const orgUnitId = fo.orgUnitId || cfg.defaultOrgUnitId;
    const queries: Promise<{ results: { email_norm: string }[] }>[] = [
      env.DB.prepare(
        `SELECT DISTINCT e.email_norm
         FROM employees e
         JOIN employment emp ON emp.employee_id = e.id
         JOIN users u ON u.email_norm = e.email_norm
         WHERE u.active = 1
           AND e.status = 'active'
           AND e.email_norm IS NOT NULL
           AND emp.effective_from = (
             SELECT MAX(emp2.effective_from)
             FROM employment emp2
             WHERE emp2.employee_id = e.id AND emp2.effective_from <= ?
           )
           AND (emp.department_code = ? OR emp.org_unit_id = ?)`,
      )
        .bind(today, cfg.deptCode, orgUnitId)
        .all<{ email_norm: string }>(),
    ];

    if (cfg.module && cfg.moduleRoles?.length) {
      const roleMarks = cfg.moduleRoles.map(() => "?").join(",");
      queries.push(
        env.DB.prepare(
          `SELECT DISTINCT r.email_norm
           FROM module_roles r
           JOIN users u ON u.email_norm = r.email_norm
           WHERE u.active = 1 AND r.module = ? AND r.role IN (${roleMarks})`,
        )
          .bind(cfg.module, ...cfg.moduleRoles)
          .all<{ email_norm: string }>(),
      );
    }
    if (cfg.financeRole) {
      queries.push(
        env.DB.prepare(
          `SELECT DISTINCT m.email_norm
           FROM memberships m
           JOIN users u ON u.email_norm = m.email_norm
           WHERE u.active = 1 AND m.role = ?`,
        )
          .bind(cfg.financeRole)
          .all<{ email_norm: string }>(),
      );
    }

    const resList = await Promise.all(queries);
    for (const res of resList) {
      for (const r of res.results) {
        const norm = normaliseEmail(r.email_norm);
        if (norm !== actor) officeReports.add(norm);
      }
    }
  }

  // 3. Members of any pm_departments headed by actorNorm.
  const teamMemberNorms = new Set<string>();
  for (const r of teamRes.results) {
    const norm = normaliseEmail(r.user_id);
    if (norm !== actor) teamMemberNorms.add(norm);
  }

  const managedUserNorms = new Set<string>([
    ...operationalReports,
    ...functionalReports,
    ...officeReports,
    ...teamMemberNorms,
  ]);

  return {
    operationalReports,
    functionalReports,
    officeSubordinateUnitIds,
    officeReports,
    teamMemberNorms,
    managedUserNorms,
  };
}

/**
 * Whether `actorNorm` is allowed to assign a task to `targetUserNorm`:
 * self, anyone in `authority.managedUserNorms`, or Projects manager/admin.
 */
export function canAssignToUser(
  targetUserNorm: string,
  actorNorm: string,
  authority: Pick<ReportingAuthority, "managedUserNorms">,
  scope: Pick<PmScope, "isManager" | "isAdmin">,
): boolean {
  const target = normaliseEmail(targetUserNorm);
  if (sameUser(target, actorNorm)) return true;
  if (scope.isManager || scope.isAdmin) return true;
  return authority.managedUserNorms.has(target);
}

/** Annotate directory people with their reporting relationship to the actor and assignment eligibility. */
export function enrichDirectoryPeople(
  people: PmPerson[],
  scope: Pick<PmScope, "actorNorm" | "isManager" | "isAdmin">,
  authority: ReportingAuthority,
): PmDirectoryPerson[] {
  return people.map((person) => {
    const norm = normaliseEmail(person.id);
    let relationship: PmPersonRelationship = "company";
    if (sameUser(norm, scope.actorNorm)) {
      relationship = "self";
    } else if (authority.operationalReports.has(norm)) {
      relationship = "operational_report";
    } else if (authority.functionalReports.has(norm)) {
      relationship = "functional_report";
    } else if (authority.officeReports.has(norm)) {
      relationship = "office_report";
    } else if (authority.teamMemberNorms.has(norm)) {
      relationship = "team";
    }
    return {
      ...person,
      relationship,
      canAssign: canAssignToUser(norm, scope.actorNorm, authority, scope),
    };
  });
}

// ---- Visibility, Permission & Workflow Rules ----

export interface TaskVisibilityTarget {
  id: string;
  visibility: PmTaskVisibility | string;
  creatorUserId: string;
  departmentId: string | null;
  participatingDepartmentIds?: string[];
  assigneeUserIds?: string[];
}

export function canSeeTask(
  task: TaskVisibilityTarget,
  actorNorm: string,
  deptIds: Set<string> | string[],
  assignedTaskIds: Set<string> | string[],
  managedUserNorms?: Set<string>,
): boolean {
  if (task.visibility === "PUBLIC") return true;
  const assignedSet = assignedTaskIds instanceof Set ? assignedTaskIds : new Set(assignedTaskIds);
  if (sameUser(task.creatorUserId, actorNorm) || assignedSet.has(task.id)) return true;
  if (
    managedUserNorms?.size &&
    (task.assigneeUserIds ?? []).some((uid) => managedUserNorms.has(normaliseEmail(uid)))
  ) {
    return true;
  }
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
  managedUserNorms?: Set<string>,
): boolean {
  if (sameUser(task.creatorUserId, actorNorm)) return true;
  if (assignedUserNorms.has(actorNorm)) return true;
  if (task.departmentId && headDeptIds.has(task.departmentId)) return true;
  if (managedUserNorms?.size && [...assignedUserNorms].some((u) => managedUserNorms.has(u))) return true;
  return scope.isManager || scope.isAdmin;
}

export function canManageTaskAssignees(
  task: { creatorUserId: string; departmentId: string | null },
  actorNorm: string,
  headDeptIds: Set<string>,
  scope: Pick<PmScope, "isLead" | "isManager" | "isAdmin">,
  assignedUserNorms?: Set<string>,
  managedUserNorms?: Set<string>,
): boolean {
  if (sameUser(task.creatorUserId, actorNorm)) return true;
  if (task.departmentId && headDeptIds.has(task.departmentId)) return true;
  if (assignedUserNorms && managedUserNorms?.size && [...assignedUserNorms].some((u) => managedUserNorms.has(u))) {
    return true;
  }
  return scope.isManager || scope.isAdmin;
}

export function canCloseOrDeleteTask(
  task: { creatorUserId: string },
  actorNorm: string,
  scope: Pick<PmScope, "isManager" | "isAdmin">,
  assignedUserNorms?: Set<string>,
  managedUserNorms?: Set<string>,
): boolean {
  if (sameUser(task.creatorUserId, actorNorm) || scope.isManager || scope.isAdmin) return true;
  if (assignedUserNorms && managedUserNorms?.size) {
    return [...assignedUserNorms].some((u) => managedUserNorms.has(u));
  }
  return false;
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

/** All unit IDs within the active company, its full descendant subtree, and its ancestor chain. */
export function scopedDirectoryUnitIds(scope: Pick<PmScope, "tree" | "entityId" | "unitIds">): string[] {
  const set = new Set<string>(scope.unitIds);
  if (scope.tree.byId.has(scope.entityId)) {
    for (const u of scope.tree.subtree(scope.entityId)) set.add(u.id);
    for (const u of scope.tree.chain(scope.entityId)) set.add(u.id);
  }
  return [...set];
}

/** List active users and HR employees scoped to units accessible within `scope.entityId`. */
export async function listScopedDirectory(scope: Pick<PmScope, "env" | "tree" | "entityId" | "unitIds">): Promise<PmPerson[]> {
  const unitList = scopedDirectoryUnitIds(scope);
  if (!unitList.length) return [];
  const marks = unitList.map(() => "?").join(",");
  const [userRes, hrRes] = await Promise.all([
    scope.env.DB.prepare(
      `SELECT DISTINCT u.email_norm, u.email, u.name, u.title
       FROM users u
       WHERE u.active = 1 AND (
         EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm AND m.entity_id IN (${marks}))
         OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm AND r.entity_id IN (${marks}))
         OR EXISTS (
           SELECT 1 FROM employees e
           JOIN employment emp ON emp.employee_id = e.id
           WHERE e.email_norm = u.email_norm AND e.status = 'active' AND emp.entity_id IN (${marks})
         )
       )
       ORDER BY lower(CASE WHEN u.name <> '' THEN u.name ELSE u.email END)
       LIMIT 500`,
    )
      .bind(...unitList, ...unitList, ...unitList)
      .all<{ email_norm: string; email: string; name: string; title: string }>(),
    scope.env.DB.prepare(
      `SELECT e.email_norm, e.work_email, e.first_name, e.last_name, e.preferred_name,
              (SELECT emp.job_title FROM employment emp WHERE emp.employee_id = e.id ORDER BY emp.effective_from DESC, emp.recorded_at DESC LIMIT 1) AS job_title
       FROM employees e
       WHERE e.status = 'active'
         AND EXISTS (SELECT 1 FROM employment emp WHERE emp.employee_id = e.id AND emp.entity_id IN (${marks}))
       LIMIT 500`,
    )
      .bind(...unitList)
      .all<{ email_norm: string | null; work_email: string; first_name: string; last_name: string; preferred_name: string; job_title: string | null }>(),
  ]);

  const byNorm = new Map<string, PmPerson>();
  for (const u of userRes.results) {
    byNorm.set(u.email_norm, {
      id: u.email_norm,
      email: u.email,
      name: u.name || u.email,
      title: u.title || "",
      avatarUrl: null,
    });
  }
  // Enrich with HR employee names/titles and include any active HR employee with an email.
  for (const e of hrRes.results) {
    const rawEmail = (e.work_email || "").trim().toLowerCase();
    const norm = e.email_norm || (rawEmail ? normaliseEmail(rawEmail) : "");
    if (!norm) continue;
    const hrName = `${e.preferred_name || e.first_name} ${e.last_name}`.trim();
    const existing = byNorm.get(norm);
    if (existing) {
      if ((!existing.name || existing.name === existing.email) && hrName) existing.name = hrName;
      if (!existing.title && e.job_title) existing.title = e.job_title;
    } else if (rawEmail) {
      byNorm.set(norm, {
        id: norm,
        email: rawEmail,
        name: hrName || rawEmail,
        title: e.job_title || "",
        avatarUrl: null,
      });
    }
  }

  return [...byNorm.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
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
  recurrence_rule?: PmRecurrenceRule | string | null;
  recurrence_parent_id?: string | null;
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
  const subtaskCounts = new Map<string, { total: number; done: number }>();
  const blockerCounts = new Map<string, number>();

  for (let i = 0; i < taskIds.length; i += 80) {
    const chunk = taskIds.slice(i, i + 80);
    const marks = chunk.map(() => "?").join(",");
    const [assignRes, partRes, commentRes, attachRes, subtaskRes, blockerRes] = await Promise.all([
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
      env.DB.prepare(
        `SELECT task_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS done_count
         FROM pm_task_subtasks
         WHERE task_id IN (${marks})
         GROUP BY task_id`,
      )
        .bind(...chunk)
        .all<{ task_id: string; total_count: number; done_count: number | null }>(),
      env.DB.prepare(
        `SELECT d.task_id, COUNT(*) AS n
         FROM pm_task_dependencies d
         JOIN pm_tasks bt ON bt.id = d.depends_on_task_id
         WHERE d.task_id IN (${marks}) AND bt.status NOT IN ('COMPLETED', 'CLOSED')
         GROUP BY d.task_id`,
      )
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
    for (const s of subtaskRes.results) {
      subtaskCounts.set(s.task_id, { total: s.total_count, done: s.done_count ?? 0 });
    }
    for (const b of blockerRes.results) blockerCounts.set(b.task_id, b.n);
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
      recurrenceRule: ((r.recurrence_rule || "none") as PmRecurrenceRule),
      recurrenceParentId: r.recurrence_parent_id ?? null,
      completedAt: r.completed_at,
      closedAt: r.closed_at,
      closedById: r.closed_by_id,
      closureReason: r.closure_reason,
      assignees,
      commentCount: commentCounts.get(r.id) ?? 0,
      attachmentCount: attachmentCounts.get(r.id) ?? 0,
      subtaskCount: subtaskCounts.get(r.id)?.total ?? 0,
      subtaskDoneCount: subtaskCounts.get(r.id)?.done ?? 0,
      blockerCount: blockerCounts.get(r.id) ?? 0,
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

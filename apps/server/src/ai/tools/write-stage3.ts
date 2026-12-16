// Stage 3 write tools: T3 decision & operational state-change actions.
// Every tool here requires step-up authentication (passkey or TOTP per Owner Decision 6),
// optimistic concurrency verification (expectedUpdatedAt), and Segregation of Duties (SoD).
// STRICT RULE: Money approvals (expense/requisition step approvals) and all T4 never-list actions
// are NOT implemented here (Owner Decision 2 & section 5.4).
import type { AiProposedAction, PmTaskPriority, PmTaskStatus } from "@finance-desk/contracts";
import { DEFAULT_PM_WORKFLOW_STAGES } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { ActivityKind } from "../../activity";
import { decideLeave } from "../../hr/leave";
import { decideEntry } from "../../hr/timesheets";
import { nowIso } from "../../http";
import {
  nextInvNumber,
  recordStockMovement,
  sameUser as sameInvUser,
} from "../../inventory/helpers";
import { moduleAtLeast } from "../../modules";
import {
  actorDepartmentIds,
  canEditTask,
  canManageTaskAssignees,
  canSeeTask,
  getReportingAuthority,
  parseWorkflowStatuses,
  recordAssignmentActivity,
  recordTaskActivity,
  sameUser as samePmUser,
  validateWorkflowStatus,
  type TaskRow,
} from "../../projects/helpers";
import { atLeast } from "../../units";
import type { AgentRuntimeContext } from "../context";
import type { Preview, WriteTool } from "../types";

const PRIORITY_TO_PM: Record<"low" | "medium" | "high" | "urgent", PmTaskPriority> = {
  low: "P3",
  medium: "P2",
  high: "P1",
  urgent: "P0",
};

const viaAi = (id: string) => ` via Centra AI (${id.slice(0, 8)})`;

const needsHr = (ctx: AgentRuntimeContext) =>
  ctx.hrRole && ctx.mods.hr ? null : "An HR record in this company is needed";

const needsTimesheetApprover = (ctx: AgentRuntimeContext) => {
  const hrMgr = Boolean(ctx.hrRole && ctx.mods.hr && moduleAtLeast("hr", ctx.hrRole, "manager"));
  const pmMgr = Boolean(ctx.pmRole && ctx.mods.projects && moduleAtLeast("projects", ctx.pmRole, "manager"));
  const finApprover = Boolean(ctx.hasFinanceAccess && atLeast(ctx.financeRole, "approver"));
  return hrMgr || pmMgr || finApprover
    ? null
    : "Manager, Approver, or HR Manager access is needed to decide timesheets";
};

const needsProjects = (ctx: AgentRuntimeContext) =>
  ctx.pmRole && ctx.mods.projects ? null : "Projects access is needed in this company";

const needsStorekeeper = (ctx: AgentRuntimeContext) =>
  ctx.invRole && ctx.mods.inventory && moduleAtLeast("inventory", ctx.invRole, "storekeeper")
    ? null
    : "Storekeeper access (or above) in Inventory is needed in this company";

// ============================================================================
// 1. decide_leave_request (T3, HR)
// ============================================================================

interface LeaveRowView {
  id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  type_name: string;
  starts_on: string;
  ends_on: string;
  days: number;
  status: string;
  step: number | null;
  requested_by: string;
  decided_at: string | null;
}

async function loadLeaveRow(ctx: AgentRuntimeContext, id: string): Promise<LeaveRowView> {
  const row = await ctx.env.DB.prepare(
    `SELECT r.id, r.employee_id, e.first_name, e.last_name, t.name AS type_name,
            r.starts_on, r.ends_on, r.days, r.status, r.step, r.requested_by, r.decided_at
     FROM leave_requests r
     JOIN employees e ON e.id = r.employee_id
     JOIN leave_types t ON t.id = r.type_id
     WHERE r.id = ? LIMIT 1`,
  )
    .bind(id)
    .first<LeaveRowView>();
  if (!row) throw new InvoiceError("There is no leave request with that ID", 404);
  return row;
}

const leaveVersion = (r: { status: string; step: number | null; decided_at: string | null }) =>
  `${r.status}:${r.step ?? -1}:${r.decided_at ?? ""}`;

const decideLeaveRequest: WriteTool<"decide_leave_request"> = {
  kind: "decide_leave_request",
  module: "hr",
  tier: "T3",
  stage: 3,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "decide_leave_request", "requestId": "...", "decision": "approve"|"decline", "note"?: "..." } (T3 — requires step-up; honouring SoD, nobody decides their own leave)',
  requires: needsHr,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT status, step, decided_at FROM leave_requests WHERE id = ?")
      .bind(a.requestId)
      .first<{ status: string; step: number | null; decided_at: string | null }>();
    return row ? leaveVersion(row) : null;
  },
  async preview(ctx, a) {
    const row = await loadLeaveRow(ctx, a.requestId);
    if (row.status !== "pending") throw new InvoiceError(`That leave request is already ${row.status}`, 409);
    if (normaliseEmail(row.requested_by) === ctx.emailNorm) {
      throw new InvoiceError("Segregation of duties: nobody decides their own leave request", 403);
    }
    const employeeName = `${row.first_name} ${row.last_name}`.trim();
    const verb = a.decision === "approve" ? "Approve" : "Decline";
    const next =
      a.decision === "approve"
        ? "Records your approval step (and deducts leave days once final). Requires step-up verification."
        : "Declines this leave request and notifies the employee. Requires step-up verification.";
    return {
      title: `${verb} leave request for ${employeeName}`,
      summary: `${verb} ${row.days} day${row.days === 1 ? "" : "s"} of ${row.type_name} for ${employeeName}`,
      lines: [
        { label: "Employee", value: employeeName },
        { label: "Leave type", value: row.type_name },
        { label: "Dates", value: `${row.starts_on} to ${row.ends_on} (${row.days} day${row.days === 1 ? "" : "s"})` },
        { label: "Decision", value: verb },
        ...(a.note ? [{ label: "Note", value: a.note }] : []),
      ],
      warnings: ["This decision is recorded under your name and requires authenticator or passkey confirmation."],
      next,
      nextStep: next,
      expectedUpdatedAt: leaveVersion(row),
    };
  },
  async execute(ctx, a, meta) {
    const row = await loadLeaveRow(ctx, a.requestId);
    if (meta?.expectedUpdatedAt && leaveVersion(row) !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    if (normaliseEmail(row.requested_by) === ctx.emailNorm) {
      throw new InvoiceError("Segregation of duties: nobody decides their own leave request", 403);
    }
    const result = await decideLeave(ctx.env, ctx.tree, ctx.email, a.requestId, {
      decision: a.decision,
      note: a.note ?? "",
    });
    return {
      ok: true,
      message: `${a.decision === "approve" ? "Approved" : "Declined"} ${result.person.name}'s ${result.type.name} request (${result.request.status}).`,
      link: "/hr/leave/approvals",
      recordId: result.request.id,
      unitId: result.person.entityId,
    };
  },
};

// ============================================================================
// 2. decide_timesheet (T3, HR)
// ============================================================================

interface TsRowSummary {
  id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  work_date: string;
  week_start: string;
  hours: number;
  status: string;
  created_by: string;
  updated_at: string;
  home_entity_id: string;
  target_entity_id: string;
}

async function loadTargetTimesheets(
  ctx: AgentRuntimeContext,
  a: Extract<AiProposedAction, { kind: "decide_timesheet" }>,
): Promise<TsRowSummary[]> {
  if (a.entryId) {
    const row = await ctx.env.DB.prepare(
      `SELECT t.id, t.employee_id, e.first_name, e.last_name, t.work_date, t.week_start,
              t.hours, t.status, t.created_by, t.updated_at, t.home_entity_id, t.target_entity_id
       FROM timesheet_entries t JOIN employees e ON e.id = t.employee_id
       WHERE t.id = ? LIMIT 1`,
    )
      .bind(a.entryId)
      .first<TsRowSummary>();
    if (!row) throw new InvoiceError("Timesheet entry not found", 404);
    return [row];
  }
  if (!a.employeeId || !a.weekStart) {
    throw new InvoiceError("Provide either entryId, or both employeeId and weekStart", 400);
  }
  const { results } = await ctx.env.DB.prepare(
    `SELECT t.id, t.employee_id, e.first_name, e.last_name, t.work_date, t.week_start,
            t.hours, t.status, t.created_by, t.updated_at, t.home_entity_id, t.target_entity_id
     FROM timesheet_entries t JOIN employees e ON e.id = t.employee_id
     WHERE t.employee_id = ? AND t.week_start = ? AND t.status IN ('submitted', 'borrowing_approved')
     ORDER BY t.work_date ASC`,
  )
    .bind(a.employeeId, a.weekStart)
    .all<TsRowSummary>();
  if (!results.length) {
    throw new InvoiceError("No submitted timesheet entries found for that employee and week", 404);
  }
  return results;
}

async function assertTimesheetSoD(ctx: AgentRuntimeContext, rows: TsRowSummary[]) {
  const callerEmp = await ctx.env.DB.prepare("SELECT id FROM employees WHERE email_norm = ? LIMIT 1")
    .bind(ctx.emailNorm)
    .first<{ id: string }>();
  for (const r of rows) {
    if (normaliseEmail(r.created_by) === ctx.emailNorm || (callerEmp && r.employee_id === callerEmp.id)) {
      throw new InvoiceError("Segregation of duties: you cannot approve or reject your own timesheet", 403);
    }
    const inCompany =
      ctx.unitIds.includes(r.home_entity_id) ||
      ctx.unitIds.includes(r.target_entity_id) ||
      (ctx.tree.byId.has(r.home_entity_id) && ctx.tree.legalUnit(r.home_entity_id).id === ctx.legalId) ||
      (ctx.tree.byId.has(r.target_entity_id) && ctx.tree.legalUnit(r.target_entity_id).id === ctx.legalId);
    if (!inCompany) {
      throw new InvoiceError("That timesheet belongs to a different company", 403);
    }
  }
}

const tsVersion = (rows: TsRowSummary[]) =>
  rows.map((r) => `${r.id}:${r.status}:${r.updated_at}`).join("|");

const decideTimesheet: WriteTool<"decide_timesheet"> = {
  kind: "decide_timesheet",
  module: "hr",
  tier: "T3",
  stage: 3,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "decide_timesheet", "entryId"?: "...", "employeeId"?: "...", "weekStart"?: "YYYY-MM-DD", "decision": "approve"|"reject", "reason"?: "..." } (T3 — requires step-up; honouring SoD)',
  requires: needsTimesheetApprover,
  async currentUpdatedAt(ctx, a) {
    try {
      const rows = await loadTargetTimesheets(ctx, a);
      return tsVersion(rows);
    } catch {
      return null;
    }
  },
  async preview(ctx, a) {
    const rows = await loadTargetTimesheets(ctx, a);
    await assertTimesheetSoD(ctx, rows);
    for (const r of rows) {
      if (r.status !== "submitted" && r.status !== "borrowing_approved") {
        throw new InvoiceError("Only submitted or borrowing-approved timesheet entries can be decided", 409);
      }
    }
    const employeeName = `${rows[0].first_name} ${rows[0].last_name}`.trim();
    const totalHours = Math.round(rows.reduce((s, r) => s + Number(r.hours), 0) * 100) / 100;
    const verb = a.decision === "approve" ? "Approve" : "Reject";
    const next =
      a.decision === "approve"
        ? "Approves these timesheet hours under your name. Requires step-up verification."
        : "Rejects these timesheet entries so the employee can correct and resubmit. Requires step-up verification.";
    return {
      title: `${verb} timesheet for ${employeeName}`,
      summary: `${verb} ${totalHours}h (${rows.length} entr${rows.length === 1 ? "y" : "ies"}) for ${employeeName}`,
      lines: [
        { label: "Employee", value: employeeName },
        { label: "Week starting", value: rows[0].week_start },
        { label: "Entries", value: `${rows.length} (${totalHours} hours total)` },
        { label: "Decision", value: verb },
        ...(a.reason ? [{ label: "Reason", value: a.reason }] : []),
        { label: "Company", value: ctx.activeUnitName },
      ],
      warnings: ["This decision is recorded under your name and requires authenticator or passkey confirmation."],
      next,
      nextStep: next,
      expectedUpdatedAt: tsVersion(rows),
    };
  },
  async execute(ctx, a, meta) {
    const rows = await loadTargetTimesheets(ctx, a);
    await assertTimesheetSoD(ctx, rows);
    if (meta?.expectedUpdatedAt && tsVersion(rows) !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    let count = 0;
    for (const r of rows) {
      await decideEntry(ctx.env, ctx.tree, ctx.email, ctx.access, r.id, {
        decision: a.decision,
        reason: a.reason ?? "",
      });
      count += 1;
    }
    const employeeName = `${rows[0].first_name} ${rows[0].last_name}`.trim();
    return {
      ok: true,
      message: `${a.decision === "approve" ? "Approved" : "Rejected"} ${count} timesheet entr${count === 1 ? "y" : "ies"} for ${employeeName} (week of ${rows[0].week_start}).`,
      link: "/hr/timesheets",
      recordId: rows[0].id,
      unitId: ctx.legalId,
    };
  },
};

// ============================================================================
// 3. update_task (T3, Projects)
// ============================================================================

async function loadEditableTaskForAi(ctx: AgentRuntimeContext, taskId: string) {
  const row = await ctx.env.DB.prepare("SELECT * FROM pm_tasks WHERE id = ? AND entity_id = ?")
    .bind(taskId, ctx.legalId)
    .first<TaskRow>();
  if (!row) throw new InvoiceError("Task not found", 404);
  if (row.status === "CLOSED") throw new InvoiceError("Closed tasks cannot be updated. Reopen the task first.", 409);

  const [deptInfo, assignRes, partRes, authority] = await Promise.all([
    actorDepartmentIds(ctx.env, ctx.legalId, ctx.emailNorm),
    ctx.env.DB.prepare("SELECT id, user_id FROM pm_task_assignments WHERE task_id = ?").bind(taskId).all<{ id: string; user_id: string }>(),
    ctx.env.DB.prepare("SELECT department_id FROM pm_task_departments WHERE task_id = ?").bind(taskId).all<{ department_id: string }>(),
    getReportingAuthority(ctx.env, ctx.tree, ctx.emailNorm, ctx.legalId),
  ]);

  const assignedUserNorms = new Set(assignRes.results.map((r) => normaliseEmail(r.user_id)));
  const assignedTaskIds = assignedUserNorms.has(ctx.emailNorm) ? new Set([taskId]) : new Set<string>();
  const visible = canSeeTask(
    {
      id: row.id,
      visibility: row.visibility,
      creatorUserId: row.creator_user_id,
      departmentId: row.department_id,
      participatingDepartmentIds: partRes.results.map((r) => r.department_id),
      assigneeUserIds: [...assignedUserNorms],
    },
    ctx.emailNorm,
    deptInfo.allDeptIds,
    assignedTaskIds,
    authority.managedUserNorms,
  );
  if (!visible) throw new InvoiceError("Task not found", 404);

  const isLead = moduleAtLeast("projects", ctx.pmRole ?? undefined, "lead");
  const isManager = moduleAtLeast("projects", ctx.pmRole ?? undefined, "manager");
  const isAdmin = moduleAtLeast("projects", ctx.pmRole ?? undefined, "admin");
  const pmScopeLite = { isLead, isManager, isAdmin };
  const taskTarget = { creatorUserId: row.creator_user_id, departmentId: row.department_id };

  if (!canEditTask(taskTarget, ctx.emailNorm, deptInfo.headDeptIds, assignedUserNorms, pmScopeLite, authority.managedUserNorms)) {
    throw new InvoiceError("You do not have permission to update this task", 403);
  }
  return { row, deptInfo, assignedUserNorms, authority, pmScopeLite, taskTarget };
}

const updateTask: WriteTool<"update_task"> = {
  kind: "update_task",
  module: "projects",
  tier: "T3",
  stage: 3,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "update_task", "taskId": "...", "status"?: "BACKLOG"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"BLOCKED"|"COMPLETED", "priority"?: "low"|"medium"|"high"|"urgent", "dueDate"?: "YYYY-MM-DD", "assigneeEmail"?: "user@company.com" } (T3 — requires step-up)',
  requires: needsProjects,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT updated_at FROM pm_tasks WHERE id = ? AND entity_id = ?")
      .bind(a.taskId, ctx.legalId)
      .first<{ updated_at: string }>();
    return row?.updated_at ?? null;
  },
  async preview(ctx, a) {
    if (!a.status && !a.priority && !a.dueDate && !a.assigneeEmail) {
      throw new InvoiceError("Specify at least one change (status, priority, dueDate, or assigneeEmail)", 400);
    }
    const { row, deptInfo, assignedUserNorms, authority, pmScopeLite, taskTarget } = await loadEditableTaskForAi(ctx, a.taskId);
    const managesAssignee = [...assignedUserNorms].some((u) => authority.managedUserNorms.has(u));
    if (a.dueDate !== undefined && !samePmUser(row.creator_user_id, ctx.emailNorm) && !pmScopeLite.isManager && !managesAssignee) {
      throw new InvoiceError("Only the task creator, line manager, or a Projects manager can change the due date", 403);
    }
    if (
      a.assigneeEmail !== undefined &&
      !canManageTaskAssignees(taskTarget, ctx.emailNorm, deptInfo.headDeptIds, pmScopeLite, assignedUserNorms, authority.managedUserNorms)
    ) {
      throw new InvoiceError("Only the task creator, department head, line manager, or Projects manager can reassign this task", 403);
    }
    const lines: Preview["lines"] = [{ label: "Task", value: row.title }];
    if (a.status) lines.push({ label: "Status", value: `${row.status} → ${a.status}` });
    if (a.priority) lines.push({ label: "Priority", value: `${row.priority} → ${PRIORITY_TO_PM[a.priority]}` });
    if (a.dueDate) lines.push({ label: "Due date", value: `${row.due_date || "None"} → ${a.dueDate}` });
    if (a.assigneeEmail) lines.push({ label: "Assignee", value: `${row.primary_assignee_id || "Unassigned"} → ${a.assigneeEmail}` });
    lines.push({ label: "Company", value: ctx.activeUnitName });
    const next = "Updates the task immediately and logs the change in task history. Requires step-up verification.";
    return {
      title: `Update task "${row.title}"`,
      summary: `Update task "${row.title}"`,
      lines,
      next,
      nextStep: next,
      expectedUpdatedAt: row.updated_at,
    };
  },
  async execute(ctx, a, meta) {
    const { row, deptInfo, assignedUserNorms, authority, pmScopeLite, taskTarget } = await loadEditableTaskForAi(ctx, a.taskId);
    if (meta?.expectedUpdatedAt && row.updated_at !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    const managesAssignee = [...assignedUserNorms].some((u) => authority.managedUserNorms.has(u));
    if (a.dueDate !== undefined && !samePmUser(row.creator_user_id, ctx.emailNorm) && !pmScopeLite.isManager && !managesAssignee) {
      throw new InvoiceError("Only the task creator, line manager, or a Projects manager can change the due date", 403);
    }
    if (a.status !== undefined) {
      const dept = row.department_id
        ? await ctx.env.DB.prepare("SELECT workflow_statuses FROM pm_departments WHERE id = ?")
            .bind(row.department_id)
            .first<{ workflow_statuses: string }>()
        : null;
      const workflowStatuses = dept ? parseWorkflowStatuses(dept.workflow_statuses) : [...DEFAULT_PM_WORKFLOW_STAGES];
      validateWorkflowStatus({
        currentStatus: row.status,
        nextStatus: a.status as PmTaskStatus,
        workflowStatuses,
        hasDepartment: Boolean(row.department_id),
        isPrivileged: pmScopeLite.isManager,
      });
    }
    let nextPrimaryAssignee = row.primary_assignee_id;
    let newAssignmentId: string | null = null;
    if (a.assigneeEmail !== undefined) {
      if (!canManageTaskAssignees(taskTarget, ctx.emailNorm, deptInfo.headDeptIds, pmScopeLite, assignedUserNorms, authority.managedUserNorms)) {
        throw new InvoiceError("Only the task creator, department head, line manager, or Projects manager can reassign this task", 403);
      }
      const assigneeNorm = normaliseEmail(a.assigneeEmail);
      const userExists = await ctx.env.DB.prepare("SELECT 1 AS x FROM users WHERE email_norm = ? AND active = 1")
        .bind(assigneeNorm)
        .first();
      if (!userExists) throw new InvoiceError("That assignee is not an active user in Centra", 404);
      nextPrimaryAssignee = assigneeNorm;
      if (!assignedUserNorms.has(assigneeNorm)) {
        newAssignmentId = crypto.randomUUID();
      }
    }

    const nextStatus: PmTaskStatus = (a.status as PmTaskStatus | undefined) ?? row.status;
    const nextPriority: PmTaskPriority = a.priority ? PRIORITY_TO_PM[a.priority] : row.priority;
    const nextDue = a.dueDate ?? row.due_date;
    const now = nowIso();
    const nextCompletedAt =
      nextStatus === "COMPLETED" && row.status !== "COMPLETED"
        ? now
        : nextStatus !== "COMPLETED" && row.status === "COMPLETED"
          ? null
          : row.completed_at;

    const stmts: D1PreparedStatement[] = [
      ctx.env.DB.prepare(
        `UPDATE pm_tasks
         SET status = ?, priority = ?, due_date = ?, primary_assignee_id = ?, completed_at = ?, updated_at = ?
         WHERE id = ? AND entity_id = ?`,
      ).bind(nextStatus, nextPriority, nextDue, nextPrimaryAssignee, nextCompletedAt, now, row.id, ctx.legalId),
    ];
    if (newAssignmentId && nextPrimaryAssignee) {
      stmts.push(
        ctx.env.DB.prepare(
          `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
           VALUES (?, ?, ?, '', 'TODO', ?, ?)`,
        ).bind(newAssignmentId, row.id, nextPrimaryAssignee, ctx.emailNorm, now),
      );
    }
    await ctx.env.DB.batch(stmts);
    if (newAssignmentId) {
      await recordAssignmentActivity(ctx.env, newAssignmentId, ctx.emailNorm, null, "TODO");
    }
    await recordTaskActivity(ctx.env, row.id, ctx.emailNorm, "task.updated", {
      ...(a.status ? { status: { from: row.status, to: nextStatus } } : {}),
      ...(a.priority ? { priority: { from: row.priority, to: nextPriority } } : {}),
      ...(a.dueDate ? { dueDate: { from: row.due_date, to: nextDue } } : {}),
      ...(a.assigneeEmail ? { primaryAssignee: { from: row.primary_assignee_id, to: nextPrimaryAssignee } } : {}),
    });
    return {
      ok: true,
      message: `Updated task "${row.title}".`,
      link: "/projects/tasks",
      recordId: row.id,
      unitId: ctx.legalId,
    };
  },
};

// ============================================================================
// 4. record_stocktake_count (T3, Inventory)
// ============================================================================

const stocktakeVersion = (r: { status: string; counted_at: string | null; created_at: string }) =>
  `${r.status}:${r.counted_at ?? r.created_at}`;

const recordStocktakeCount: WriteTool<"record_stocktake_count"> = {
  kind: "record_stocktake_count",
  module: "inventory",
  tier: "T3",
  stage: 3,
  needsStepUp: true,
  touchesVault: false,
  description:
    '{ "kind": "record_stocktake_count", "stocktakeId": "...", "lines": [{ "lineId": "...", "qtyCounted": 42, "reason"?: "..." }], "note"?: "..." } (T3 — requires step-up; records physical counts without posting variance adjustments)',
  requires: needsStorekeeper,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare(
      "SELECT status, counted_at, created_at FROM inv_stocktakes WHERE id = ? AND entity_id = ?",
    )
      .bind(a.stocktakeId, ctx.legalId)
      .first<{ status: string; counted_at: string | null; created_at: string }>();
    return row ? stocktakeVersion(row) : null;
  },
  async preview(ctx, a) {
    const st = await ctx.env.DB.prepare(
      `SELECT s.id, s.count_no, s.status, s.counted_at, s.created_at, w.name AS warehouse_name
       FROM inv_stocktakes s LEFT JOIN inv_warehouses w ON w.id = s.warehouse_id
       WHERE s.id = ? AND s.entity_id = ?`,
    )
      .bind(a.stocktakeId, ctx.legalId)
      .first<{ id: string; count_no: string; status: string; counted_at: string | null; created_at: string; warehouse_name: string | null }>();
    if (!st) throw new InvoiceError("That stocktake session does not exist in this company", 404);
    if (st.status !== "open" && st.status !== "counted") {
      throw new InvoiceError("Counts can only be submitted while a stocktake is open", 409);
    }
    const { results: dbLines } = await ctx.env.DB.prepare(
      `SELECT l.id, l.qty_system, i.name AS item_name
       FROM inv_stocktake_lines l LEFT JOIN inv_items i ON i.id = l.item_id
       WHERE l.stocktake_id = ?`,
    )
      .bind(st.id)
      .all<{ id: string; qty_system: number; item_name: string | null }>();
    const byId = new Map(dbLines.map((l) => [l.id, l]));
    const warnings: string[] = [];
    const previewLines: Preview["lines"] = [
      { label: "Stocktake", value: `${st.count_no} (${st.warehouse_name ?? "Warehouse"})` },
    ];
    for (const entry of a.lines) {
      const existing = byId.get(entry.lineId);
      if (!existing) throw new InvoiceError(`Line ${entry.lineId} does not belong to this stocktake`, 404);
      const variance = Number((entry.qtyCounted - existing.qty_system).toFixed(6));
      const label = existing.item_name ?? entry.lineId;
      previewLines.push({
        label,
        value: `Counted ${entry.qtyCounted} (system ${existing.qty_system}, variance ${variance >= 0 ? `+${variance}` : variance})`,
      });
      if (variance !== 0) warnings.push(`${label} has a variance of ${variance >= 0 ? `+${variance}` : variance}.`);
    }
    const next = "Records physical counts and marks the stocktake as Counted. Variance reconciliation still requires Inventory manager approval.";
    return {
      title: `Record stocktake counts (${st.count_no})`,
      summary: `Record ${a.lines.length} count line${a.lines.length === 1 ? "" : "s"} on ${st.count_no}`,
      lines: previewLines.slice(0, 12),
      ...(warnings.length ? { warnings: warnings.slice(0, 5) } : {}),
      next,
      nextStep: next,
      expectedUpdatedAt: stocktakeVersion(st),
    };
  },
  async execute(ctx, a, meta) {
    const st = await ctx.env.DB.prepare(
      "SELECT id, count_no, status, counted_at, created_at, note FROM inv_stocktakes WHERE id = ? AND entity_id = ?",
    )
      .bind(a.stocktakeId, ctx.legalId)
      .first<{ id: string; count_no: string; status: string; counted_at: string | null; created_at: string; note: string }>();
    if (!st) throw new InvoiceError("That stocktake session does not exist in this company", 404);
    if (meta?.expectedUpdatedAt && stocktakeVersion(st) !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    if (st.status !== "open" && st.status !== "counted") {
      throw new InvoiceError("Counts can only be submitted while a stocktake is open", 409);
    }
    const { results: dbLines } = await ctx.env.DB.prepare(
      "SELECT id, qty_system FROM inv_stocktake_lines WHERE stocktake_id = ?",
    )
      .bind(st.id)
      .all<{ id: string; qty_system: number }>();
    const byId = new Map(dbLines.map((l) => [l.id, l]));
    const stmts: D1PreparedStatement[] = [];
    for (const entry of a.lines) {
      const existing = byId.get(entry.lineId);
      if (!existing) throw new InvoiceError(`Line ${entry.lineId} does not belong to this stocktake`, 404);
      const variance = Number((entry.qtyCounted - existing.qty_system).toFixed(6));
      stmts.push(
        ctx.env.DB.prepare("UPDATE inv_stocktake_lines SET qty_counted = ?, variance = ?, reason = ? WHERE id = ?").bind(
          entry.qtyCounted,
          variance,
          entry.reason ?? "",
          entry.lineId,
        ),
      );
    }
    const mergedNote = a.note ? (st.note ? `${st.note}\n${a.note}` : a.note) : st.note;
    stmts.push(
      ctx.env.DB.prepare(
        "UPDATE inv_stocktakes SET status = 'counted', counted_by = ?, counted_at = ?, note = ? WHERE id = ?",
      ).bind(ctx.email, nowIso(), mergedNote.slice(0, 1000), st.id),
    );
    await ctx.env.DB.batch(stmts);
    return {
      ok: true,
      message: `Recorded ${a.lines.length} count line${a.lines.length === 1 ? "" : "s"} on stocktake ${st.count_no}.`,
      link: "/inventory/stocktakes",
      recordId: st.id,
      unitId: ctx.legalId,
    };
  },
};

// ============================================================================
// 5. post_grn (T3, Inventory)
// ============================================================================

interface GrnHeaderRow {
  id: string;
  entity_id: string;
  grn_no: string;
  warehouse_id: string;
  warehouse_name: string | null;
  purchase_order_id: string | null;
  supplier_name: string;
  delivery_note_no: string;
  received_on: string;
  status: string;
  evidence_key: string;
  note: string;
  created_at: string;
}

interface GrnLineJoinRow {
  id: string;
  item_id: string;
  item_name: string | null;
  category_name: string | null;
  qty_received: number;
  unit_cost_pesewas: number;
  batch_no: string;
  expiry_on: string | null;
  create_asset: number;
}

const grnVersion = (r: { status: string; created_at: string }) => `${r.status}:${r.created_at}`;

const postGrnTool: WriteTool<"post_grn"> = {
  kind: "post_grn",
  module: "inventory",
  tier: "T3",
  stage: 3,
  needsStepUp: true,
  touchesVault: false,
  description: '{ "kind": "post_grn", "grnId": "..." } (T3 — requires step-up; posts draft GRN to stock ledger as storekeeper)',
  requires: needsStorekeeper,
  async currentUpdatedAt(ctx, a) {
    const row = await ctx.env.DB.prepare("SELECT status, created_at FROM inv_grns WHERE id = ? AND entity_id = ?")
      .bind(a.grnId, ctx.legalId)
      .first<{ status: string; created_at: string }>();
    return row ? grnVersion(row) : null;
  },
  async preview(ctx, a) {
    const header = await ctx.env.DB.prepare(
      `SELECT g.*, w.name AS warehouse_name FROM inv_grns g
       LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id
       WHERE g.id = ? AND g.entity_id = ?`,
    )
      .bind(a.grnId, ctx.legalId)
      .first<GrnHeaderRow>();
    if (!header) throw new InvoiceError("Goods receipt note not found in this company", 404);
    if (header.status === "posted") throw new InvoiceError("This goods receipt note has already been posted", 409);
    if (header.purchase_order_id) {
      const po = await ctx.env.DB.prepare("SELECT status, created_by FROM purchase_orders WHERE id = ?")
        .bind(header.purchase_order_id)
        .first<{ status: string; created_by: string }>();
      if (po?.status === "cancelled") throw new InvoiceError("Cannot receive goods against a cancelled purchase order", 409);
      if (po && sameInvUser(po.created_by, ctx.email)) {
        throw new InvoiceError("Segregation of duties: the person who raised the purchase order cannot post its GRN", 403);
      }
    }
    const { results: lines } = await ctx.env.DB.prepare(
      `SELECT l.id, l.item_id, i.name AS item_name, l.qty_received
       FROM inv_grn_lines l LEFT JOIN inv_items i ON i.id = l.item_id
       WHERE l.grn_id = ?`,
    )
      .bind(header.id)
      .all<{ id: string; item_id: string; item_name: string | null; qty_received: number }>();
    if (!lines.length) throw new InvoiceError("Cannot post a goods receipt note with no lines", 409);
    const totalQty = lines.reduce((s, l) => s + Number(l.qty_received), 0);
    const next = "Posts stock-in movements to the immutable inventory ledger and updates warehouse stock levels. Requires step-up verification.";
    return {
      title: `Post goods receipt note ${header.grn_no}`,
      summary: `Post ${header.grn_no} (${totalQty} units across ${lines.length} line${lines.length === 1 ? "" : "s"})`,
      lines: [
        { label: "GRN", value: header.grn_no },
        { label: "Warehouse", value: header.warehouse_name ?? header.warehouse_id },
        ...(header.supplier_name ? [{ label: "Supplier", value: header.supplier_name }] : []),
        { label: "Items", value: lines.map((l) => `${l.qty_received} × ${l.item_name ?? l.item_id}`).join("; ").slice(0, 180) },
        { label: "Company", value: ctx.activeUnitName },
      ],
      warnings: ["Posting a GRN updates live stock levels and cannot be undone. Requires authenticator or passkey confirmation."],
      next,
      nextStep: next,
      expectedUpdatedAt: grnVersion(header),
    };
  },
  async execute(ctx, a, meta) {
    const header = await ctx.env.DB.prepare(
      `SELECT g.*, w.name AS warehouse_name FROM inv_grns g
       LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id
       WHERE g.id = ? AND g.entity_id = ?`,
    )
      .bind(a.grnId, ctx.legalId)
      .first<GrnHeaderRow>();
    if (!header) throw new InvoiceError("Goods receipt note not found in this company", 404);
    if (meta?.expectedUpdatedAt && grnVersion(header) !== meta.expectedUpdatedAt) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }
    if (header.status === "posted") throw new InvoiceError("This goods receipt note has already been posted", 409);

    let linkedPo: { id: string; status: string; data: string; created_by: string } | null = null;
    if (header.purchase_order_id) {
      linkedPo = await ctx.env.DB.prepare("SELECT id, status, data, created_by FROM purchase_orders WHERE id = ?")
        .bind(header.purchase_order_id)
        .first<{ id: string; status: string; data: string; created_by: string }>();
      if (linkedPo?.status === "cancelled") throw new InvoiceError("Cannot receive goods against a cancelled purchase order", 409);
      if (linkedPo && sameInvUser(linkedPo.created_by, ctx.email)) {
        throw new InvoiceError("Segregation of duties: the person who raised the purchase order cannot post its GRN", 403);
      }
    }

    const { results: lines } = await ctx.env.DB.prepare(
      `SELECT l.id, l.item_id, i.name AS item_name, c.name AS category_name,
              l.qty_received, l.unit_cost_pesewas, l.batch_no, l.expiry_on, l.create_asset
       FROM inv_grn_lines l
       LEFT JOIN inv_items i ON i.id = l.item_id
       LEFT JOIN inv_categories c ON c.id = i.category_id
       WHERE l.grn_id = ?`,
    )
      .bind(header.id)
      .all<GrnLineJoinRow>();
    if (!lines.length) throw new InvoiceError("Cannot post a goods receipt note with no lines", 409);

    const claimed = await ctx.env.DB.prepare("UPDATE inv_grns SET status = 'posted' WHERE id = ? AND status = 'draft'")
      .bind(header.id)
      .run();
    if (!claimed.meta.changes) {
      return { ok: false, code: "record_changed", message: "This changed since I prepared it. Here is the new version." };
    }

    const wh = await ctx.env.DB.prepare("SELECT id, name, location FROM inv_warehouses WHERE id = ?")
      .bind(header.warehouse_id)
      .first<{ id: string; name: string; location: string }>();

    for (const line of lines) {
      if (line.qty_received > 0) {
        await recordStockMovement(ctx.env, {
          entityId: header.entity_id,
          warehouseId: header.warehouse_id,
          itemId: line.item_id,
          movementType: "grn_in",
          qtyDelta: line.qty_received,
          unitCostPesewas: line.unit_cost_pesewas,
          batchNo: line.batch_no,
          expiryOn: line.expiry_on,
          refType: "grn",
          refId: header.id,
          actorUserId: ctx.email,
          evidenceKey: header.evidence_key,
          note: header.note || `Goods receipt ${header.grn_no}`,
        });
        if (line.create_asset === 1 && line.unit_cost_pesewas > 0) {
          const assetCount = Math.max(1, Math.min(20, Math.floor(line.qty_received)));
          const now = nowIso();
          const location = (wh?.location || wh?.name || "").slice(0, 120);
          for (let i = 0; i < assetCount; i++) {
            const tag = await nextInvNumber(ctx.env, header.entity_id, "AST");
            const suffix = assetCount > 1 ? ` #${i + 1}` : "";
            await ctx.env.DB.prepare(
              `INSERT INTO fixed_assets (
                 id, entity_id, name, category, acquired_on, cost_pesewas, residual_pesewas, life_months,
                 location, serial, asset_tag, status, condition, warehouse_id, purchase_order_id, grn_id,
                 notes, created_by, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, 0, 48, ?, ?, ?, 'active', 'new', ?, ?, ?, ?, ?, ?)`,
            )
              .bind(
                crypto.randomUUID(),
                header.entity_id,
                `${line.item_name || "Asset"}${suffix}`.slice(0, 120),
                (line.category_name || "Equipment").slice(0, 60),
                header.received_on,
                line.unit_cost_pesewas,
                location,
                (line.batch_no || "").slice(0, 80),
                tag,
                header.warehouse_id,
                header.purchase_order_id,
                header.id,
                `Registered from ${header.grn_no}`,
                ctx.email,
                now,
              )
              .run();
          }
        }
      }
    }

    if (linkedPo && linkedPo.status === "approved") {
      let dataObj: Record<string, unknown> = {};
      try {
        dataObj = JSON.parse(linkedPo.data) as Record<string, unknown>;
      } catch {
        dataObj = {};
      }
      const nextData = {
        ...dataObj,
        receivedOn: header.received_on,
        receivedNote: header.note || `Received via ${header.grn_no}`,
        grnId: header.id,
        grnNo: header.grn_no,
      };
      await ctx.env.DB.prepare(
        "UPDATE purchase_orders SET status = 'received', data = ?, updated_at = ? WHERE id = ? AND status = 'approved'",
      )
        .bind(JSON.stringify(nextData), nowIso(), linkedPo.id)
        .run();
    }

    return {
      ok: true,
      message: `Posted goods receipt note ${header.grn_no} to inventory.`,
      link: "/inventory/grns",
      recordId: header.id,
      unitId: header.entity_id,
    };
  },
};

export const STAGE3_WRITE_TOOLS = {
  decide_leave_request: decideLeaveRequest,
  decide_timesheet: decideTimesheet,
  update_task: updateTask,
  record_stocktake_count: recordStocktakeCount,
  post_grn: postGrnTool,
} as const;

export type Stage3WriteKind = keyof typeof STAGE3_WRITE_TOOLS;

export const STAGE3_AUDIT_ACTION: Record<Stage3WriteKind, { kind: ActivityKind; action: string }> = {
  decide_leave_request: { kind: "hr", action: "ai.hr.decide_leave" },
  decide_timesheet: { kind: "hr", action: "ai.hr.decide_timesheet" },
  update_task: { kind: "projects", action: "ai.projects.update_task" },
  record_stocktake_count: { kind: "inventory", action: "ai.inventory.record_stocktake_count" },
  post_grn: { kind: "inventory", action: "ai.inventory.post_grn" },
};

export function stage3AuditSummary(
  a: Extract<AiProposedAction, { kind: Stage3WriteKind }>,
  proposalId: string,
): string {
  switch (a.kind) {
    case "decide_leave_request":
      return `${a.decision === "approve" ? "Approved" : "Declined"} leave request ${a.requestId.slice(0, 8)}${viaAi(proposalId)}`;
    case "decide_timesheet":
      return `${a.decision === "approve" ? "Approved" : "Rejected"} timesheet${a.weekStart ? ` (${a.weekStart})` : ""}${viaAi(proposalId)}`;
    case "update_task":
      return `Updated task ${a.taskId.slice(0, 8)}${viaAi(proposalId)}`;
    case "record_stocktake_count":
      return `Recorded stocktake count on ${a.stocktakeId.slice(0, 8)}${viaAi(proposalId)}`;
    case "post_grn":
      return `Posted goods receipt note ${a.grnId.slice(0, 8)}${viaAi(proposalId)}`;
  }
}

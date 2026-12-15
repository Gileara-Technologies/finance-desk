// The write tools. Chat never runs one: the model proposes, the server stores the proposal with a
// preview it builds itself, and it runs only when the person confirms (proposals.ts). Each execute
// calls the same service function the app's own route calls, as the signed-in person.
import type { AiProposedAction, PmTaskPriority } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { askLeave } from "../hr/leave";
import { createTimesheetEntry } from "../hr/timesheets";
import { nowIso } from "../http";
import { Store } from "../store";
import { atLeast } from "../units";
import type { AgentRuntimeContext } from "./context";
import type { WriteKind, WriteTool } from "./types";

const PRIORITY_TO_PM: Record<"low" | "medium" | "high" | "urgent", PmTaskPriority> = {
  low: "P3",
  medium: "P2",
  high: "P1",
  urgent: "P0",
};

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const viaAi = (id: string) => ` via Centra AI (${id.slice(0, 8)})`;

const needsProjects = (ctx: AgentRuntimeContext) =>
  ctx.pmRole && ctx.mods.projects ? null : "Projects access is needed to create tasks in this company";
const needsHr = (ctx: AgentRuntimeContext) =>
  ctx.hrRole && ctx.mods.hr ? null : "An HR record in this company is needed";

const createTask: WriteTool<"create_task"> = {
  kind: "create_task",
  module: "projects",
  tier: "T1",
  stage: 2,
  description:
    '{ "kind": "create_task", "title": "...", "description"?: "...", "priority"?: "low"|"medium"|"high"|"urgent", "dueDate"?: "YYYY-MM-DD", "assigneeEmail"?: "user@company.com" }',
  requires: needsProjects,
  async preview(ctx, a) {
    return {
      title: "Create a task",
      lines: [
        { label: "Title", value: a.title },
        ...(a.description ? [{ label: "Details", value: a.description }] : []),
        { label: "Priority", value: a.priority ?? "medium" },
        ...(a.dueDate ? [{ label: "Due", value: a.dueDate }] : []),
        { label: "Assigned to", value: a.assigneeEmail ?? "You" },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next: "The task is created and assigned. It starts as To do.",
    };
  },
  async execute(ctx, a) {
    const { env, legalId, email } = ctx;
    const actorNorm = normaliseEmail(email);
    const assigneeNorm = a.assigneeEmail ? normaliseEmail(a.assigneeEmail) : actorNorm;
    const taskId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();
    const now = nowIso();
    const priority: PmTaskPriority = a.priority ? PRIORITY_TO_PM[a.priority] : "P2";
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO pm_tasks (
           id, entity_id, title, description, category, visibility, status, priority,
           creator_user_id, department_id, project_id, primary_assignee_id,
           start_date, due_date, labels, recurrence_rule, completed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'INDIVIDUAL', 'PRIVATE', 'TODO', ?, ?, NULL, NULL, ?, NULL, ?, '["centra-ai"]', 'none', NULL, ?, ?)`,
      ).bind(taskId, legalId, a.title, a.description ?? "", priority, actorNorm, assigneeNorm, a.dueDate ?? null, now, now),
      env.DB.prepare(
        `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
         VALUES (?, ?, ?, '', 'TODO', ?, ?)`,
      ).bind(assignmentId, taskId, assigneeNorm, actorNorm, now),
      env.DB.prepare(
        `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
         VALUES (?, ?, ?, NULL, 'TODO', ?)`,
      ).bind(crypto.randomUUID(), assignmentId, actorNorm, now),
    ]);
    return {
      ok: true,
      message: `Task "${a.title}" created and assigned to ${assigneeNorm === actorNorm ? "you" : a.assigneeEmail}.`,
      link: "/projects/tasks",
      recordId: taskId,
      unitId: legalId,
    };
  },
};

const logTimesheet: WriteTool<"log_timesheet"> = {
  kind: "log_timesheet",
  module: "hr",
  tier: "T1",
  stage: 2,
  description: '{ "kind": "log_timesheet", "hours": 4, "workDate": "YYYY-MM-DD", "notes": "..." } (use today\'s date from context for "today")',
  requires: needsHr,
  async preview(ctx, a) {
    return {
      title: "Log time",
      lines: [
        { label: "Date", value: a.workDate },
        { label: "Hours", value: String(a.hours) },
        { label: "Notes", value: a.notes },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next: "Saved as a draft entry. You submit the week yourself from Timesheets.",
    };
  },
  async execute(ctx, a) {
    const entry = await createTimesheetEntry(ctx.env, ctx.tree, ctx.email, ctx.access, {
      targetEntityId: ctx.unitId,
      costCenter: "",
      projectId: null,
      workDate: a.workDate,
      hours: a.hours,
      description: a.notes,
    });
    return {
      ok: true,
      message: `Logged ${entry.hours} hour${entry.hours === 1 ? "" : "s"} for ${entry.workDate} (saved as draft).`,
      link: "/hr/timesheets",
      recordId: entry.id,
      unitId: entry.targetEntityId,
    };
  },
};

const draftInvoice: WriteTool<"draft_invoice"> = {
  kind: "draft_invoice",
  module: "finance",
  tier: "T1",
  stage: 2,
  description:
    '{ "kind": "draft_invoice", "clientName": "...", "currency"?: "GHS"|"USD"|"EUR"|"GBP", "description": "...", "quantity"?: 1, "unitPrice": 1500 }',
  requires: (ctx) => (ctx.hasFinanceAccess && atLeast(ctx.financeRole, "staff") ? null : "Finance access (Staff or above) is needed to draft invoices"),
  async preview(ctx, a) {
    const qty = a.quantity ?? 1;
    const currency = (a.currency || "GHS").toUpperCase();
    return {
      title: "Draft an invoice",
      lines: [
        { label: "Client", value: a.clientName },
        { label: "Line", value: `${qty} × ${a.description} at ${currency} ${money(a.unitPrice)}` },
        { label: "Before tax", value: `${currency} ${money(qty * a.unitPrice)}` },
        { label: "Company", value: ctx.activeUnitName },
      ],
      next: "Saved as a draft. Tax and totals are worked out by Centra, and nothing is issued or sent.",
    };
  },
  async execute(ctx, a) {
    const store = new Store(ctx.env, ctx.tree, ctx.unitId);
    const draft = await store.create();
    const currency = (a.currency || "GHS").toUpperCase();
    const qty = a.quantity ?? 1;
    const updated = await store.update(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      client: { name: a.clientName, address: "", tin: "", email: "", phone: "" },
      lines: [{ description: a.description, quantity: String(qty), unitPrice: String(a.unitPrice), unit: "each" }],
      discountRate: "0",
      withholdingAgent: false,
      amountReceived: "0",
      supplyDate: draft.supplyDate,
      supplyTime: draft.supplyTime,
      dueDate: draft.dueDate,
      paymentTermsDays: draft.paymentTermsDays,
      notes: "Drafted via Centra AI",
      currency,
    });
    return {
      ok: true,
      message: `Draft invoice created for ${a.clientName} (${currency} ${updated.totals?.gross ?? money(qty * a.unitPrice)}).`,
      link: "/finance/invoices",
      recordId: updated.id,
      unitId: ctx.unitId,
    };
  },
};

const submitLeave: WriteTool<"submit_leave_request"> = {
  kind: "submit_leave_request",
  module: "hr",
  tier: "T2",
  stage: 2,
  description:
    '{ "kind": "submit_leave_request", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "reason": "..." } (this SUBMITS the request to the approver once confirmed)',
  requires: needsHr,
  async preview(ctx, a) {
    return {
      title: "Submit a leave request",
      lines: [
        { label: "From", value: a.startDate },
        { label: "To", value: a.endDate },
        { label: "Reason", value: a.reason },
        { label: "Type", value: "Annual leave (or the first active leave type)" },
      ],
      next: "It goes to your approver straight away. You can withdraw it from My Leave.",
    };
  },
  async execute(ctx, a) {
    if (a.endDate < a.startDate) throw new InvoiceError("Leave end date cannot be before the start date", 400);
    const emp = await ctx.env.DB.prepare("SELECT id FROM employees WHERE email_norm = ? AND status = 'active' LIMIT 1")
      .bind(ctx.emailNorm)
      .first<{ id: string }>();
    if (!emp) {
      return {
        ok: false,
        message: "No active employee record is linked to your sign-in yet. Ask HR to link your employee profile or submit from HR → My Leave.",
        link: "/hr/leave",
      };
    }
    const leaveType = await ctx.env.DB.prepare(
      `SELECT id, name FROM leave_types WHERE active = 1
       ORDER BY CASE WHEN lower(name) LIKE '%annual%' THEN 0 ELSE 1 END, sort ASC, name ASC LIMIT 1`,
    ).first<{ id: string; name: string }>();
    if (!leaveType) {
      return { ok: false, message: "No active leave types are configured yet. Please contact HR or open HR → My Leave.", link: "/hr/leave" };
    }
    try {
      const result = await askLeave(ctx.env, ctx.tree, ctx.email, {
        typeId: leaveType.id,
        startsOn: a.startDate,
        endsOn: a.endDate,
        startHalf: false,
        endHalf: false,
        note: a.reason,
        covering: "",
      });
      return {
        ok: true,
        message: `Submitted ${leaveType.name} request for ${a.startDate} to ${a.endDate} (${result.request.days} day${result.request.days === 1 ? "" : "s"}, ${result.request.status}).`,
        link: "/hr/leave",
        recordId: result.request.id,
        unitId: result.person.entityId,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof InvoiceError ? err.message : "Could not submit your leave request right now.",
        link: "/hr/leave",
      };
    }
  },
};

export const WRITE_TOOLS: { [K in WriteKind]: WriteTool<K> } = {
  create_task: createTask,
  log_timesheet: logTimesheet,
  draft_invoice: draftInvoice,
  submit_leave_request: submitLeave,
};

/** The audit action name for a confirmed write, kept from the first release where one existed. */
export const AUDIT_ACTION: Record<WriteKind, { kind: "projects" | "hr" | "invoice"; action: string }> = {
  create_task: { kind: "projects", action: "ai.task.created" },
  log_timesheet: { kind: "hr", action: "ai.timesheet.logged" },
  draft_invoice: { kind: "invoice", action: "ai.invoice.drafted" },
  submit_leave_request: { kind: "hr", action: "ai.leave.requested" },
};

export function auditSummary(a: Exclude<AiProposedAction, { kind: "navigate" }>, proposalId: string): string {
  switch (a.kind) {
    case "create_task":
      return `Created task "${a.title}"${viaAi(proposalId)}`;
    case "log_timesheet":
      return `Logged ${a.hours}h on ${a.workDate}${viaAi(proposalId)}`;
    case "draft_invoice":
      return `Drafted invoice for ${a.clientName}${viaAi(proposalId)}`;
    case "submit_leave_request":
      return `Requested leave ${a.startDate} to ${a.endDate}${viaAi(proposalId)}`;
  }
}

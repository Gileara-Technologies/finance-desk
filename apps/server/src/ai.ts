// Private Centra AI Agent — powered strictly by Cloudflare Workers AI (env.AI).
//
// Security & privacy guarantees:
// 1. Zero third-party LLM calls: all inference runs on Cloudflare Workers AI inside our Worker.
// 2. Strict Vault Firewall: NEVER queries or sends vault records, salaries/compensation, payroll,
//    bank account numbers, SSNIT, TIN, Ghana Card/national IDs, or HR disciplinary cases to the AI.
// 3. Role-scoped autonomous read tools: the agent can call read-only tools scoped strictly to the
//    signed-in caller's permissions and active company/unit.
// 4. Human-in-the-loop writes: chat NEVER mutates the database; it returns a structured
//    `proposedAction` that only executes after the user explicitly clicks Confirm (POST /api/ai/confirm),
//    which re-checks permissions and writes an immutable entry to the activity log.

import {
  AiChatRequest,
  AiConfirmRequest,
  AiNavLink,
  AiProposedAction,
  AiSettingsUpdateRequest,
  type AiChatResponse,
  type AiConfirmResponse,
  type AiStatusResponse,
  type AiToolTraceItem,
  type PmTaskPriority,
} from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { Hono } from "hono";
import { logActivity } from "./activity";
import type { Env } from "./env";
import { valid, type AppEnv } from "./hono";
import { askLeave } from "./hr/leave";
import { createTimesheetEntry } from "./hr/timesheets";
import { json, nowIso } from "./http";
import { moduleAccessFor, modulesOf } from "./modules";
import { companyUnits } from "./payables";
import { allow } from "./ratelimit";
import { DEFAULT_MODEL } from "./reader";
import { Store } from "./store";
import { atLeast, requireRole, type Role, type Tree } from "./units";

const PRIVACY_NOTE = "Private · Cloudflare Workers AI · Vault excluded";
const MAX_TOOL_STEPS = 4;

const PRIORITY_TO_PM: Record<"low" | "medium" | "high" | "urgent", PmTaskPriority> = {
  low: "P3",
  medium: "P2",
  high: "P1",
  urgent: "P0",
};

const CENTRA_ROUTE_MAP = `
Centra Route Map (use ONLY in the \`navigation\` array — NEVER print raw paths in \`reply\` prose):
- Centra Home: /
- Organisation & Companies: /org
- People & Access (Admin): /people
- Your Profile & Signature: /profile
- What's New: /changes
- Help & Guides: /help
- Finance Home: /finance
- Submit / View Expenses (Expenditure): /finance/expenditure
- Invoices: /finance/invoices
- Invoice Tickets / Requests: /finance/request
- Quotes: /finance/quotes
- Client Statements: /finance/statements
- Online Payments: /finance/online
- Budget: /finance/budget
- Suppliers & Payables: /finance/payables
- Petty Cash: /finance/petty
- Payroll (Finance): /finance/payroll
- Internal Billing (Timesheet Recharges): /finance/internal-billing
- Bank & Reconciliation: /finance/bank
- Tax & VAT: /finance/tax
- Books & Ledger: /finance/books
- Tracker: /finance/tracker
- Insights: /finance/insights
- Group Overview: /finance/group
- Company Settings: /finance/settings
- HR Home: /hr
- My Record (Profile & Staff ID Card): /hr/me
- People Directory & Print Staff ID Cards (HR Officers/Admins): /hr/people
- My Leave (Request & View Leave): /hr/leave
- Leave Approvals (Managers): /hr/leave/approvals
- Leave Calendar: /hr/leave/calendar
- My HR Tasks: /hr/tasks
- My Team: /hr/team
- HR Approvals: /hr/approvals
- Timesheets (Log Hours & Submit Week): /hr/timesheets
- Attendance: /hr/attendance
- Reviews & Goals: /hr/reviews
- My Training: /hr/training/me
- Contract Documents: /hr/documents
- Open Roles: /hr/open-roles
- Recruitment: /hr/recruitment
- Procurement Home: /procurement
- Procurement Requisitions: /procurement/requisitions
- Sourcing & RFQs: /procurement/sourcing
- Procurement Approvals: /procurement/approvals
- Procurement Suppliers: /procurement/suppliers
- Framework Agreements: /procurement/frameworks
- Purchase Orders: /procurement/orders
- Procurement Policy: /procurement/policy
- Inventory Overview: /inventory
- Stock & Catalogue: /inventory/stock
- Stock Movements & GRNs: /inventory/movements
- Inventory Requisitions: /inventory/requisitions
- Stocktakes: /inventory/stocktakes
- Fixed Assets: /inventory/assets
- Projects Overview: /projects
- All Tasks: /projects/tasks
- Kanban Board: /projects/board
- Task Archive: /projects/archive
- Projects List: /projects/projects
- Roadmap: /projects/roadmap
- Teams: /projects/teams
`.trim();

function modelFor(env: Env): string {
  return env.RECEIPT_MODEL || DEFAULT_MODEL;
}

function resolveUnitId(tree: Tree, access: Map<string, Role>, requested?: string | null, headerUnit?: string | null): string {
  const candidates = [requested, headerUnit, ...access.keys(), ...tree.byId.keys()];
  for (const id of candidates) {
    if (id && tree.byId.has(id)) return id;
  }
  throw new InvoiceError("No active company or unit is available", 404);
}

function holdingIdFor(tree: Tree, unitId: string): string {
  const chain = tree.chain(unitId);
  return chain[0]?.id ?? unitId;
}

function isAnyAdmin(access: Map<string, Role>, tree: Tree, targetUnitId?: string): boolean {
  if (targetUnitId && tree.byId.has(targetUnitId)) {
    const legalId = tree.legalUnit(targetUnitId).id;
    const holdingId = holdingIdFor(tree, targetUnitId);
    if (
      atLeast(access.get(targetUnitId), "admin") ||
      atLeast(access.get(legalId), "admin") ||
      atLeast(access.get(holdingId), "admin")
    ) {
      return true;
    }
  }
  for (const role of access.values()) {
    if (atLeast(role, "admin")) return true;
  }
  return false;
}

async function isAiEnabled(env: Env, tree: Tree, unitId: string): Promise<boolean> {
  const legalId = tree.legalUnit(unitId).id;
  const holdingId = holdingIdFor(tree, unitId);
  const ids = legalId === holdingId ? [legalId] : [legalId, holdingId];
  const marks = ids.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT entity_id, data FROM settings WHERE entity_id IN (${marks})`)
    .bind(...ids)
    .all<{ entity_id: string; data: string }>();

  const byId = new Map<string, Record<string, unknown>>();
  for (const row of results) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === "object") byId.set(row.entity_id, parsed as Record<string, unknown>);
    } catch {
      // Ignore malformed settings JSON.
    }
  }

  const legalVal = byId.get(legalId)?.ai_assistant_enabled;
  if (typeof legalVal === "boolean") return legalVal;
  const holdingVal = byId.get(holdingId)?.ai_assistant_enabled;
  if (typeof holdingVal === "boolean") return holdingVal;
  return true;
}

async function setAiEnabled(env: Env, entityId: string, enabled: boolean): Promise<void> {
  const row = await env.DB.prepare("SELECT data FROM settings WHERE entity_id = ?")
    .bind(entityId)
    .first<{ data: string }>();
  let data: Record<string, unknown> = {};
  if (row?.data) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = {};
    }
  }
  data.ai_assistant_enabled = enabled;
  await env.DB.prepare(
    `INSERT INTO settings (entity_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(entityId, JSON.stringify(data), nowIso())
    .run();
}

function escapeSqlLike(q: string): string {
  return q.replace(/[!%_]/g, (c) => `!${c}`);
}

interface AgentRuntimeContext {
  env: Env;
  tree: Tree;
  email: string;
  emailNorm: string;
  userName: string;
  userTitle: string;
  access: Map<string, Role>;
  unitId: string;
  legalId: string;
  unitIds: string[];
  activeUnitName: string;
  activeUnitKind: string;
  currentPath: string;
  today: string;
  hasFinanceAccess: boolean;
  financeRole: Role;
  hrRole: string | null;
  procRole: string | null;
  invRole: string | null;
  pmRole: string | null;
  mods: Awaited<ReturnType<typeof modulesOf>>;
}

async function buildAgentContext(
  env: Env,
  tree: Tree,
  email: string,
  access: Map<string, Role>,
  unitId: string,
  currentPath: string,
): Promise<AgentRuntimeContext> {
  const emailNorm = normaliseEmail(email);
  const unit = tree.get(unitId);
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const resolvedFinanceRole = access.get(unitId) ?? access.get(legalId);
  const hasFinanceAccess = Boolean(resolvedFinanceRole);
  const financeRole: Role = resolvedFinanceRole ?? "viewer";

  const [userRow, hrAccess, procAccess, invAccess, pmAccess, mods] = await Promise.all([
    env.DB.prepare("SELECT name, title FROM users WHERE email_norm = ? LIMIT 1")
      .bind(emailNorm)
      .first<{ name: string; title: string }>(),
    moduleAccessFor(env, tree, email, "hr"),
    moduleAccessFor(env, tree, email, "procurement"),
    moduleAccessFor(env, tree, email, "inventory"),
    moduleAccessFor(env, tree, email, "projects"),
    modulesOf(env, tree, legalId),
  ]);

  const hrRole = hrAccess.get(unitId) ?? hrAccess.get(legalId) ?? null;
  const procRole = procAccess.get(unitId) ?? procAccess.get(legalId) ?? null;
  const invRole = invAccess.get(unitId) ?? invAccess.get(legalId) ?? null;
  const pmRole = pmAccess.get(unitId) ?? pmAccess.get(legalId) ?? null;

  return {
    env,
    tree,
    email,
    emailNorm,
    userName: userRow?.name || email.split("@")[0] || "Staff",
    userTitle: userRow?.title || "",
    access,
    unitId,
    legalId,
    unitIds,
    activeUnitName: unit.name,
    activeUnitKind: unit.kind,
    currentPath: currentPath || "/",
    today: isoToday(),
    hasFinanceAccess,
    financeRole,
    hrRole,
    procRole,
    invRole,
    pmRole,
    mods,
  };
}

interface ToolExecutionResult {
  trace: AiToolTraceItem;
  data: unknown;
}

async function toolGetWorkspaceOverview(ctx: AgentRuntimeContext): Promise<ToolExecutionResult> {
  const overview: Record<string, unknown> = {
    company: ctx.activeUnitName,
    today: ctx.today,
  };
  const summaryParts: string[] = [];
  const marks = ctx.unitIds.map(() => "?").join(",");

  const tasksWork = async () => {
    if (!ctx.pmRole || !ctx.mods.projects) return;
    const [mine, total] = await Promise.all([
      ctx.env.DB.prepare(
        `SELECT COUNT(DISTINCT t.id) AS cnt
         FROM pm_tasks t
         LEFT JOIN pm_task_assignments a ON a.task_id = t.id
         WHERE t.entity_id = ?
           AND t.status NOT IN ('COMPLETED', 'CLOSED')
           AND (a.user_id = ? OR t.creator_user_id = ?)`,
      )
        .bind(ctx.legalId, ctx.emailNorm, ctx.emailNorm)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM pm_tasks
         WHERE entity_id = ? AND status NOT IN ('COMPLETED', 'CLOSED')`,
      )
        .bind(ctx.legalId)
        .first<{ cnt: number }>(),
    ]);
    const myOpen = Number(mine?.cnt ?? 0);
    const allOpen = Number(total?.cnt ?? 0);
    overview.tasks = { myOpenTasks: myOpen, companyOpenTasks: allOpen };
    summaryParts.push(`${myOpen} open task${myOpen === 1 ? "" : "s"}`);
  };

  const financeWork = async () => {
    if (!ctx.hasFinanceAccess || !ctx.unitIds.length) return;
    const [invRows, overdueRow, pendingExpRow, openExpRow] = await Promise.all([
      ctx.env.DB.prepare(
        `SELECT status, COUNT(*) AS cnt FROM invoices
         WHERE entity_id IN (${marks})
         GROUP BY status`,
      )
        .bind(...ctx.unitIds)
        .all<{ status: string; cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM invoices
         WHERE entity_id IN (${marks})
           AND status = 'issued'
           AND COALESCE(json_extract(data, '$.dueDate'), '') != ''
           AND json_extract(data, '$.dueDate') < ?`,
      )
        .bind(...ctx.unitIds, ctx.today)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM expenditures
         WHERE entity_id IN (${marks})
           AND status IN ('endorsement', 'ops', 'verification', 'authorisation')`,
      )
        .bind(...ctx.unitIds)
        .first<{ cnt: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM expenditures
         WHERE entity_id IN (${marks})
           AND status NOT IN ('paid', 'reconciled', 'rejected', 'cancelled')`,
      )
        .bind(...ctx.unitIds)
        .first<{ cnt: number }>(),
    ]);

    const invCounts = { draft: 0, issued: 0, paid: 0, void: 0, overdue: Number(overdueRow?.cnt ?? 0) };
    for (const r of invRows.results) {
      if (r.status === "draft") invCounts.draft = Number(r.cnt);
      else if (r.status === "issued") invCounts.issued = Number(r.cnt);
      else if (r.status === "paid") invCounts.paid = Number(r.cnt);
      else if (r.status === "void") invCounts.void = Number(r.cnt);
    }
    const pendingExpenses = Number(pendingExpRow?.cnt ?? 0);
    overview.invoices = invCounts;
    overview.expenses = {
      pendingApproval: pendingExpenses,
      openTotal: Number(openExpRow?.cnt ?? 0),
    };
    summaryParts.push(`${invCounts.draft} draft / ${invCounts.issued} issued / ${invCounts.overdue} overdue invoices`);
    summaryParts.push(`${pendingExpenses} pending expenses`);
  };

  const staffWork = async () => {
    if (!ctx.unitIds.length) return;
    const row = await ctx.env.DB.prepare(
      `SELECT COUNT(DISTINCT e.id) AS cnt
       FROM employees e
       JOIN employment emp ON emp.employee_id = e.id
       WHERE e.status = 'active'
         AND emp.entity_id IN (${marks})
         AND emp.id = (
           SELECT emp2.id FROM employment emp2
           WHERE emp2.employee_id = e.id
           ORDER BY emp2.effective_from DESC, emp2.recorded_at DESC
           LIMIT 1
         )`,
    )
      .bind(...ctx.unitIds)
      .first<{ cnt: number }>();
    const activeStaff = Number(row?.cnt ?? 0);
    overview.activeStaffCount = activeStaff;
    summaryParts.push(`${activeStaff} active staff`);
  };

  const inventoryWork = async () => {
    if (!ctx.invRole || !ctx.mods.inventory) return;
    const row = await ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM inv_stock_levels l
       JOIN inv_items i ON i.id = l.item_id
       WHERE l.entity_id = ?
         AND (
           (CASE WHEN l.reorder_point > 0 THEN l.reorder_point ELSE i.reorder_point END) > 0
           AND l.qty_on_hand <= (CASE WHEN l.reorder_point > 0 THEN l.reorder_point ELSE i.reorder_point END)
         )`,
    )
      .bind(ctx.legalId)
      .first<{ cnt: number }>();
    const lowStock = Number(row?.cnt ?? 0);
    overview.lowStockItems = lowStock;
    summaryParts.push(`${lowStock} low stock`);
  };

  await Promise.all([
    tasksWork().catch(() => undefined),
    financeWork().catch(() => undefined),
    staffWork().catch(() => undefined),
    inventoryWork().catch(() => undefined),
  ]);

  return {
    trace: {
      tool: "get_workspace_overview",
      label: "Workspace overview",
      summary: summaryParts.length ? summaryParts.join(" · ") : `Loaded overview for ${ctx.activeUnitName}`,
      ok: true,
    },
    data: overview,
  };
}

async function toolSearchInvoices(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.hasFinanceAccess || !ctx.unitIds.length) {
    return {
      trace: {
        tool: "search_invoices",
        label: "Search invoices",
        summary: "No Finance access in this company",
        ok: false,
      },
      data: { error: "Caller does not have Finance access to view invoices in this company." },
    };
  }

  const status = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase().slice(0, 80) : "";
  const marks = ctx.unitIds.map(() => "?").join(",");
  const clauses = [`entity_id IN (${marks})`];
  const binds: unknown[] = [...ctx.unitIds];

  if (status === "overdue") {
    clauses.push("status = 'issued'");
    clauses.push("COALESCE(json_extract(data, '$.dueDate'), '') != ''");
    clauses.push("json_extract(data, '$.dueDate') < ?");
    binds.push(ctx.today);
  } else if (["draft", "issued", "paid", "void"].includes(status)) {
    clauses.push("status = ?");
    binds.push(status);
  }

  if (query) {
    clauses.push(
      "lower(COALESCE(number, '') || ' ' || COALESCE(json_extract(data, '$.client.name'), '')) LIKE ? ESCAPE '!'",
    );
    binds.push(`%${escapeSqlLike(query)}%`);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT id, entity_id, number, status, data, updated_at
     FROM invoices
     WHERE ${clauses.join(" AND ")}
     ORDER BY updated_at DESC
     LIMIT 8`,
  )
    .bind(...binds)
    .all<{ id: string; entity_id: string; number: string | null; status: string; data: string; updated_at: string }>();

  const items = results.map((r) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(r.data) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    const client = (parsed.client as Record<string, unknown> | undefined) ?? {};
    const totals = (parsed.totals as Record<string, unknown> | undefined) ?? {};
    const currency = typeof parsed.currency === "string" && parsed.currency ? parsed.currency : "GHS";
    const dueDate = typeof parsed.dueDate === "string" ? parsed.dueDate : null;
    const isOverdue = r.status === "issued" && Boolean(dueDate && dueDate < ctx.today);
    return {
      number: r.number || "DRAFT",
      client: typeof client.name === "string" && client.name ? client.name : "(No client)",
      status: isOverdue ? "overdue" : r.status,
      total: typeof totals.gross === "string" ? totals.gross : "0.00",
      balanceDue: typeof totals.balanceDue === "string" ? totals.balanceDue : undefined,
      currency,
      date: (typeof parsed.issuedOn === "string" && parsed.issuedOn) || (typeof parsed.supplyDate === "string" ? parsed.supplyDate : ""),
      dueDate,
    };
  });

  const filterDesc = [status && `status=${status}`, query && `"${query}"`].filter(Boolean).join(", ");
  return {
    trace: {
      tool: "search_invoices",
      label: "Search invoices",
      summary: `Found ${items.length} invoice${items.length === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}`,
      ok: true,
    },
    data: { count: items.length, invoices: items },
  };
}

async function toolSearchExpenses(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.unitIds.length) {
    return {
      trace: { tool: "search_expenses", label: "Search expenses", summary: "No active company scope", ok: false },
      data: { error: "No active company scope." },
    };
  }

  const status = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase().slice(0, 80) : "";
  const canSeeAll = ctx.hasFinanceAccess && (atLeast(ctx.financeRole, "approver") || atLeast(ctx.financeRole, "finance"));
  const marks = ctx.unitIds.map(() => "?").join(",");
  const clauses = [`entity_id IN (${marks})`];
  const binds: unknown[] = [...ctx.unitIds];

  if (!canSeeAll) {
    clauses.push("lower(requested_by) = ?");
    binds.push(ctx.emailNorm);
  }

  if (status === "pending") {
    clauses.push("status IN ('endorsement', 'ops', 'verification', 'authorisation')");
  } else if (status === "open") {
    clauses.push("status NOT IN ('paid', 'reconciled', 'rejected', 'cancelled')");
  } else if (status) {
    clauses.push("lower(status) = ?");
    binds.push(status);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT id, number, status, data, requested_by, updated_at
     FROM expenditures
     WHERE ${clauses.join(" AND ")}
     ORDER BY updated_at DESC
     LIMIT 40`,
  )
    .bind(...binds)
    .all<{ id: string; number: string | null; status: string; data: string; requested_by: string; updated_at: string }>();

  const mapped = results
    .map((r) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(r.data) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const items = Array.isArray(parsed.items) ? (parsed.items as Array<Record<string, unknown>>) : [];
      const firstDesc = items.find((i) => typeof i?.description === "string" && i.description.trim())?.description;
      const payee = typeof parsed.payee === "string" ? parsed.payee : "";
      const totals = (parsed.totals as Record<string, unknown> | undefined) ?? {};
      const title = typeof firstDesc === "string" ? firstDesc : payee || "Expense request";
      return {
        number: r.number || "DRAFT",
        title,
        payee,
        status: r.status,
        amount: typeof totals.requested === "string" ? totals.requested : "0.00",
        currency: "GHS",
        requester: (typeof parsed.requester === "string" && parsed.requester) || r.requested_by,
        dateSubmitted: typeof parsed.dateSubmitted === "string" ? parsed.dateSubmitted : "",
      };
    })
    .filter((item) => {
      if (!query) return true;
      const hay = `${item.number} ${item.title} ${item.payee} ${item.requester}`.toLowerCase();
      return hay.includes(query);
    })
    .slice(0, 8);

  const filterDesc = [status && `status=${status}`, query && `"${query}"`].filter(Boolean).join(", ");
  return {
    trace: {
      tool: "search_expenses",
      label: "Search expenses",
      summary: `Found ${mapped.length} expense${mapped.length === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}`,
      ok: true,
    },
    data: { count: mapped.length, scope: canSeeAll ? "company" : "mine_only", expenses: mapped },
  };
}

async function toolListTasks(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.pmRole || !ctx.mods.projects) {
    return {
      trace: { tool: "list_tasks", label: "List tasks", summary: "Projects module not accessible", ok: false },
      data: { error: "Caller does not have Projects access in this company." },
    };
  }

  const mineOnly = Boolean(args.mineOnly);
  const status = typeof args.status === "string" ? args.status.trim().toUpperCase() : "";
  const clauses = ["t.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];

  if (mineOnly) {
    clauses.push("(a.user_id = ? OR t.creator_user_id = ? OR t.primary_assignee_id = ?)");
    binds.push(ctx.emailNorm, ctx.emailNorm, ctx.emailNorm);
  }

  if (status === "OPEN" || !status) {
    clauses.push("t.status NOT IN ('COMPLETED', 'CLOSED')");
  } else if (status !== "ALL") {
    clauses.push("t.status = ?");
    binds.push(status);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT DISTINCT t.title, t.status, t.priority, t.due_date, t.primary_assignee_id
     FROM pm_tasks t
     LEFT JOIN pm_task_assignments a ON a.task_id = t.id
     WHERE ${clauses.join(" AND ")}
     ORDER BY CASE t.priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END,
              COALESCE(t.due_date, '9999-12-31') ASC,
              t.updated_at DESC
     LIMIT 10`,
  )
    .bind(...binds)
    .all<{ title: string; status: string; priority: string; due_date: string | null; primary_assignee_id: string | null }>();

  const tasks = results.map((r) => ({
    title: r.title,
    status: r.status,
    priority: r.priority,
    dueDate: r.due_date,
    assignee: r.primary_assignee_id,
  }));

  const desc = [mineOnly ? "assigned to you" : "company", status ? status.toLowerCase() : "open"].join(", ");
  return {
    trace: {
      tool: "list_tasks",
      label: "List tasks",
      summary: `Found ${tasks.length} task${tasks.length === 1 ? "" : "s"} (${desc})`,
      ok: true,
    },
    data: { count: tasks.length, tasks },
  };
}

/**
 * STRICT VAULT FIREWALL: NEVER selects salary, pay, bank account, SSNIT, TIN,
 * Ghana Card, personal IDs, date of birth, or HR disciplinary cases.
 */
async function toolSearchStaff(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.unitIds.length) {
    return {
      trace: { tool: "search_staff", label: "Search staff", summary: "No active company scope", ok: false },
      data: { error: "No active company scope." },
    };
  }

  const query = typeof args.query === "string" ? args.query.trim().toLowerCase().slice(0, 80) : "";
  const marks = ctx.unitIds.map(() => "?").join(",");

  const { results } = await ctx.env.DB.prepare(
    `SELECT e.first_name, e.last_name, e.preferred_name,
            emp.job_title, d.name AS department_name, emp.entity_id
     FROM employees e
     JOIN employment emp ON emp.employee_id = e.id
     LEFT JOIN departments d ON d.code = emp.department_code
     WHERE e.status = 'active'
       AND emp.entity_id IN (${marks})
       AND emp.id = (
         SELECT emp2.id FROM employment emp2
         WHERE emp2.employee_id = e.id
         ORDER BY emp2.effective_from DESC, emp2.recorded_at DESC
         LIMIT 1
       )
     ORDER BY e.first_name ASC, e.last_name ASC
     LIMIT 100`,
  )
    .bind(...ctx.unitIds)
    .all<{
      first_name: string;
      last_name: string;
      preferred_name: string;
      job_title: string;
      department_name: string | null;
      entity_id: string;
    }>();

  const staff = results
    .map((r) => ({
      fullName: `${r.preferred_name || r.first_name} ${r.last_name}`.trim(),
      jobTitle: r.job_title,
      department: r.department_name || "Unassigned",
      company: ctx.tree.byId.get(r.entity_id)?.name ?? ctx.activeUnitName,
    }))
    .filter((s) => {
      if (!query) return true;
      return `${s.fullName} ${s.jobTitle} ${s.department} ${s.company}`.toLowerCase().includes(query);
    })
    .slice(0, 10);

  return {
    trace: {
      tool: "search_staff",
      label: "Search staff directory",
      summary: `Found ${staff.length} active staff member${staff.length === 1 ? "" : "s"}${query ? ` matching "${query}"` : ""}`,
      ok: true,
    },
    data: { count: staff.length, staff },
  };
}

async function toolSearchInventory(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.invRole || !ctx.mods.inventory) {
    return {
      trace: { tool: "search_inventory", label: "Search inventory", summary: "Inventory module not accessible", ok: false },
      data: { error: "Caller does not have Inventory access in this company." },
    };
  }

  const query = typeof args.query === "string" ? args.query.trim().toLowerCase().slice(0, 80) : "";
  const lowStockOnly = Boolean(args.lowStockOnly);
  const clauses = ["l.entity_id = ?"];
  const binds: unknown[] = [ctx.legalId];

  if (query) {
    const like = `%${escapeSqlLike(query)}%`;
    clauses.push("(lower(i.sku) LIKE ? ESCAPE '!' OR lower(i.name) LIKE ? ESCAPE '!' OR lower(w.name) LIKE ? ESCAPE '!')");
    binds.push(like, like, like);
  }

  const { results } = await ctx.env.DB.prepare(
    `SELECT i.sku, i.name AS item_name, w.name AS warehouse_name,
            u.abbreviation AS unit_abbr, l.qty_on_hand, l.qty_reserved,
            l.reorder_point, i.reorder_point AS item_reorder_point
     FROM inv_stock_levels l
     JOIN inv_items i ON i.id = l.item_id
     JOIN inv_warehouses w ON w.id = l.warehouse_id
     LEFT JOIN inv_units u ON u.id = i.unit_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY l.qty_on_hand ASC, i.name ASC
     LIMIT 50`,
  )
    .bind(...binds)
    .all<{
      sku: string;
      item_name: string;
      warehouse_name: string;
      unit_abbr: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      reorder_point: number;
      item_reorder_point: number;
    }>();

  let items = results.map((r) => {
    const reorderPoint = r.reorder_point > 0 ? r.reorder_point : r.item_reorder_point;
    const lowStock = (reorderPoint > 0 && r.qty_on_hand <= reorderPoint) || r.qty_on_hand <= 0;
    return {
      sku: r.sku,
      name: r.item_name,
      warehouse: r.warehouse_name,
      qtyOnHand: r.qty_on_hand,
      qtyAvailable: Math.max(0, Number((r.qty_on_hand - r.qty_reserved).toFixed(4))),
      unit: r.unit_abbr || "pcs",
      reorderPoint,
      lowStock,
    };
  });

  if (lowStockOnly) {
    items = items.filter((i) => i.lowStock);
  }
  items = items.slice(0, 10);

  const filterDesc = [lowStockOnly && "low stock", query && `"${query}"`].filter(Boolean).join(", ");
  return {
    trace: {
      tool: "search_inventory",
      label: "Search inventory",
      summary: `Found ${items.length} stock item${items.length === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}`,
      ok: true,
    },
    data: { count: items.length, items },
  };
}

async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: AgentRuntimeContext,
): Promise<ToolExecutionResult> {
  try {
    switch (name) {
      case "get_workspace_overview":
        return await toolGetWorkspaceOverview(ctx);
      case "search_invoices":
        return await toolSearchInvoices(ctx, args);
      case "search_expenses":
        return await toolSearchExpenses(ctx, args);
      case "list_tasks":
        return await toolListTasks(ctx, args);
      case "search_staff":
        return await toolSearchStaff(ctx, args);
      case "search_inventory":
        return await toolSearchInventory(ctx, args);
      default:
        return {
          trace: { tool: name, label: name, summary: "Unknown tool requested", ok: false },
          data: { error: `Unknown tool "${name}". Use only the documented read tools.` },
        };
    }
  } catch (err) {
    console.error(`Centra AI tool "${name}" failed`, err);
    return {
      trace: { tool: name, label: name, summary: "Tool query failed", ok: false },
      data: { error: "Could not read that data right now." },
    };
  }
}

function buildSystemPrompt(ctx: AgentRuntimeContext): string {
  const callerProfile = {
    today: ctx.today,
    userName: ctx.userName,
    userTitle: ctx.userTitle,
    activeCompany: ctx.activeUnitName,
    activeUnitKind: ctx.activeUnitKind,
    currentPath: ctx.currentPath,
    roles: {
      finance: ctx.hasFinanceAccess ? ctx.financeRole : null,
      hr: ctx.hrRole,
      procurement: ctx.procRole,
      inventory: ctx.invRole,
      projects: ctx.pmRole,
    },
  };

  return [
    "You are **Centra AI**, a private, agentic in-app assistant running strictly on Cloudflare Workers AI for Centra (Finance, HR, Procurement, Inventory, and Projects workspace).",
    "",
    "PRIVACY & VAULT FIREWALL:",
    "- You NEVER have access to vault records, salaries/compensation, payroll figures, bank account numbers, SSNIT, TIN, Ghana Card/national IDs, or HR disciplinary cases. If asked, politely explain they are excluded by Centra's Vault Firewall and offer a navigation link to the authorised page.",
    "- Never invent numbers, invoices, staff names, or records. Always call a read tool first when the user asks about live workspace data.",
    "",
    "AUTONOMOUS READ TOOLS (you may call up to 4 tools sequentially before answering):",
    '1. `get_workspace_overview` — args: `{}` — Live counts for open tasks, draft/issued/overdue invoices, pending expenses, active staff, and low-stock items.',
    '2. `search_invoices` — args: `{ "status"?: "draft"|"issued"|"overdue"|"paid"|"void", "query"?: string }` — Up to 8 matching invoices.',
    '3. `search_expenses` — args: `{ "status"?: "pending"|"open"|"draft"|"paid"|"rejected", "query"?: string }` — Up to 8 matching expenditure requests.',
    '4. `list_tasks` — args: `{ "mineOnly"?: boolean, "status"?: "open"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"COMPLETED"|"ALL" }` — Up to 10 project tasks.',
    '5. `search_staff` — args: `{ "query"?: string }` — Up to 10 active staff (fullName, jobTitle, department, company only).',
    '6. `search_inventory` — args: `{ "query"?: string, "lowStockOnly"?: boolean }` — Up to 10 stock items & levels.',
    "",
    "HUMAN-IN-THE-LOOP WRITE ACTIONS (`proposedAction` — NEVER claim an action is already executed; propose it for the user to confirm):",
    '1. Create task: `{ "kind": "create_task", "title": "...", "description"?: "...", "priority"?: "low"|"medium"|"high"|"urgent", "dueDate"?: "YYYY-MM-DD", "assigneeEmail"?: "user@company.com" }`',
    '2. Log timesheet: `{ "kind": "log_timesheet", "hours": 4, "workDate": "YYYY-MM-DD", "notes": "..." }` (use today\'s date from context for "today")',
    '3. Draft invoice: `{ "kind": "draft_invoice", "clientName": "...", "currency"?: "GHS"|"USD"|"EUR"|"GBP", "description": "...", "quantity"?: 1, "unitPrice": 1500 }`',
    '4. Draft leave request: `{ "kind": "draft_leave_request", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "reason": "..." }`',
    '5. Navigate: `{ "kind": "navigate", "label": "Open ...", "to": "/exact/path" }`',
    "",
    "FORMATTING RULES FOR `reply`:",
    "- Format `reply` in clean **GitHub-flavored Markdown**: use `###` headings for sections, **bold** for key figures/names, bullet lists (`- `), numbered lists (`1. `), concise Markdown tables (`| Col | Col |`) when listing 3+ structured records, and backticks for IDs/invoice numbers/amounts.",
    "- NEVER dump raw URL paths like `/finance/invoices` or `/hr/leave` inside `reply` prose. Put clickable destinations in the `navigation` array (`[{ \"label\": \"Open Invoices\", \"to\": \"/finance/invoices\" }]`) instead.",
    "",
    "STRICT JSON RESPONSE PROTOCOL (output ONLY a single valid JSON object, no extra text outside JSON):",
    '- To invoke a read tool: `{ "thought": "brief reason", "toolCall": { "name": "tool_name", "args": { ... } } }`',
    '- When ready to answer: `{ "reply": "<rich GitHub-flavored Markdown>", "navigation"?: [{ "label": "...", "to": "/exact/path" }], "proposedAction"?: { ... } }`',
    "",
    CENTRA_ROUTE_MAP,
    "",
    `CALLER PROFILE:\n${JSON.stringify(callerProfile)}`,
  ].join("\n");
}

function sanitizeRoute(to: string): string | null {
  const trimmed = to.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /\s/.test(trimmed)) return null;
  return trimmed;
}

function extractRawText(out: unknown): string {
  if (typeof out === "string") return out;
  if (out && typeof out === "object") {
    const obj = out as Record<string, unknown>;
    if (typeof obj.response === "string") return obj.response;
    if (obj.response && typeof obj.response === "object") return JSON.stringify(obj.response);
    if (Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === "object") {
      const msg = (obj.choices[0] as Record<string, unknown>).message as Record<string, unknown> | undefined;
      if (typeof msg?.content === "string") return msg.content;
    }
  }
  return "";
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const tryParse = (str: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(str);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(candidate.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

type ParsedAgentTurn =
  | {
      kind: "tool_call";
      thought: string;
      name: string;
      args: Record<string, unknown>;
    }
  | {
      kind: "final";
      reply: string;
      navigation?: Array<{ label: string; to: string }>;
      proposedAction?: AiProposedAction;
    };

function parseAgentTurn(raw: string): ParsedAgentTurn {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      kind: "final",
      reply: "I couldn't generate a response just now. Please try rephrasing your question.",
    };
  }

  const obj = parseJsonObject(trimmed);

  if (obj && obj.toolCall && typeof obj.toolCall === "object" && !Array.isArray(obj.toolCall) && !obj.reply) {
    const tc = obj.toolCall as Record<string, unknown>;
    if (typeof tc.name === "string" && tc.name.trim()) {
      const args = tc.args && typeof tc.args === "object" && !Array.isArray(tc.args) ? (tc.args as Record<string, unknown>) : {};
      return {
        kind: "tool_call",
        thought: typeof obj.thought === "string" ? obj.thought : "",
        name: tc.name.trim(),
        args,
      };
    }
  }

  if (!obj || typeof obj.reply !== "string" || !obj.reply.trim()) {
    return { kind: "final", reply: trimmed };
  }

  const navigation: Array<{ label: string; to: string }> = [];
  if (Array.isArray(obj.navigation)) {
    for (const item of obj.navigation.slice(0, 4)) {
      const parsed = AiNavLink.safeParse(item);
      if (parsed.success) {
        const safeTo = sanitizeRoute(parsed.data.to);
        if (safeTo) navigation.push({ label: parsed.data.label, to: safeTo });
      }
    }
  }

  let proposedAction: AiProposedAction | undefined;
  if (obj.proposedAction !== undefined && obj.proposedAction !== null) {
    const parsed = AiProposedAction.safeParse(obj.proposedAction);
    if (parsed.success) {
      if (parsed.data.kind === "navigate") {
        const safeTo = sanitizeRoute(parsed.data.to);
        if (safeTo) proposedAction = { ...parsed.data, to: safeTo };
      } else {
        proposedAction = parsed.data;
      }
    }
  }

  return {
    kind: "final",
    reply: obj.reply.trim(),
    ...(navigation.length ? { navigation } : {}),
    ...(proposedAction ? { proposedAction } : {}),
  };
}

/** Graceful local fallback when env.AI is unbound (e.g. local dev or unit tests). */
async function fallbackReply(
  lastUserMessage: string,
  ctx: AgentRuntimeContext,
): Promise<{
  reply: string;
  navigation?: Array<{ label: string; to: string }>;
  toolTrace: AiToolTraceItem[];
}> {
  const q = lastUserMessage.toLowerCase();
  if (q.includes("expense") || q.includes("expenditure")) {
    const res = await toolSearchExpenses(ctx, { status: "pending" });
    return {
      reply:
        "### Submitting & Reviewing Expenses\n\nTo submit an expense, open **Expenditure**, click **New Request**, attach your receipt, and submit it for approval.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [{ label: "Open Expenditure", to: "/finance/expenditure" }],
      toolTrace: [res.trace],
    };
  }
  if (q.includes("id card") || q.includes("staff id")) {
    return {
      reply:
        "### Staff ID Cards\n\nYou can view your own record under **My Record**, or HR officers can print staff ID cards from **HR People** by opening an employee's record.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [
        { label: "My Record", to: "/hr/me" },
        { label: "HR People", to: "/hr/people" },
      ],
      toolTrace: [],
    };
  }
  if (q.includes("timesheet") || q.includes("hours")) {
    return {
      reply:
        "### Logging Timesheets\n\nYou can log your daily or weekly hours under **Timesheets** and submit the week when ready.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [{ label: "Open Timesheets", to: "/hr/timesheets" }],
      toolTrace: [],
    };
  }
  if (q.includes("task")) {
    const res = await toolListTasks(ctx, { mineOnly: true, status: "open" });
    const data = res.data as { count?: number; tasks?: Array<{ title: string }> };
    const summary = data.count
      ? `You currently have **${data.count}** open task(s):\n\n${(data.tasks ?? []).map((t) => `- ${t.title}`).join("\n")}`
      : "You have no open tasks assigned right now.";
    return {
      reply: `### Your Tasks\n\n${summary}\n\n*(Cloudflare Workers AI is not bound in this local environment.)*`,
      navigation: [{ label: "All Tasks", to: "/projects/tasks" }],
      toolTrace: [res.trace],
    };
  }
  const overview = await toolGetWorkspaceOverview(ctx);
  return {
    reply:
      "Centra AI requires the Cloudflare Workers AI binding (`env.AI`) to answer open-ended questions. In the meantime, you can jump directly to your tasks, timesheets, or expenses below.",
    navigation: [
      { label: "All Tasks", to: "/projects/tasks" },
      { label: "Timesheets", to: "/hr/timesheets" },
      { label: "Expenditure", to: "/finance/expenditure" },
    ],
    toolTrace: [overview.trace],
  };
}

export function registerAiRoutes(app: Hono<AppEnv>): void {
  app.get("/api/ai/status", async (c) => {
    const { env, tree, access } = c.get("ctx");
    const unitId = resolveUnitId(tree, access, c.req.query("unitId"), c.req.header("X-Unit"));
    const enabled = await isAiEnabled(env, tree, unitId);
    const response: AiStatusResponse = {
      enabled,
      available: Boolean(env.AI),
      model: modelFor(env),
      privacyNote: PRIVACY_NOTE,
    };
    return json(response);
  });

  app.patch("/api/ai/settings", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const input = await valid(request, AiSettingsUpdateRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const targetEntityId = input.unitId ? tree.legalUnit(unitId).id : holdingIdFor(tree, unitId);

    if (!isAnyAdmin(access, tree, targetEntityId)) {
      throw new InvoiceError("Only administrators can enable or disable Centra AI", 403);
    }

    await setAiEnabled(env, targetEntityId, input.enabled);
    await logActivity(env, {
      unitId: targetEntityId,
      kind: "settings",
      recordId: "ai_assistant_enabled",
      action: input.enabled ? "ai.enabled" : "ai.disabled",
      summary: `${input.enabled ? "Enabled" : "Disabled"} Centra AI Assistant`,
      actor: email,
    });

    const response: AiStatusResponse = {
      enabled: input.enabled,
      available: Boolean(env.AI),
      model: modelFor(env),
      privacyNote: PRIVACY_NOTE,
    };
    return json(response);
  });

  app.post("/api/ai/chat", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const emailNorm = normaliseEmail(email);
    if (!allow(`ai:${emailNorm}`, 40, 3_600_000)) {
      throw new InvoiceError("You have reached the hourly Centra AI limit. Please try again shortly.", 429);
    }

    const input = await valid(request, AiChatRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const model = modelFor(env);
    const enabled = await isAiEnabled(env, tree, unitId);

    if (!enabled) {
      const disabledResp: AiChatResponse = {
        reply: "Centra AI is currently disabled by your administrator.",
        toolTrace: [],
        model,
        enabled: false,
      };
      return json(disabledResp);
    }

    const agentCtx = await buildAgentContext(env, tree, email, access, unitId, input.currentPath || "/");
    const lastUserMsg = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";

    if (!env.AI) {
      const fb = await fallbackReply(lastUserMsg, agentCtx);
      const resp: AiChatResponse = {
        ...fb,
        model,
        enabled: true,
      };
      return json(resp);
    }

    const systemPrompt = buildSystemPrompt(agentCtx);
    const conversationMessages: Array<{ role: string; content: string }> = [
      { role: "system", content: systemPrompt },
      ...input.messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
    ];

    const toolTrace: AiToolTraceItem[] = [];
    let finalTurn: Extract<ParsedAgentTurn, { kind: "final" }> | null = null;

    for (let step = 0; step <= MAX_TOOL_STEPS; step++) {
      let raw = "";
      try {
        const out = await env.AI.run(model, {
          messages: conversationMessages,
          max_tokens: 1100,
          temperature: 0.2,
        });
        raw = extractRawText(out);
      } catch (err) {
        console.error("Centra AI inference failed", err);
        throw new InvoiceError("Centra AI could not answer right now. Please try again in a moment.", 502);
      }

      const turn = parseAgentTurn(raw);
      if (turn.kind === "final") {
        finalTurn = turn;
        break;
      }

      if (step < MAX_TOOL_STEPS) {
        const exec = await executeAgentTool(turn.name, turn.args, agentCtx);
        toolTrace.push(exec.trace);

        conversationMessages.push({
          role: "assistant",
          content: JSON.stringify({ thought: turn.thought, toolCall: { name: turn.name, args: turn.args } }),
        });
        conversationMessages.push({
          role: "user",
          content: [
            `TOOL_OBSERVATION (${turn.name}):`,
            JSON.stringify(exec.data),
            step === MAX_TOOL_STEPS - 1
              ? 'You have reached the tool step limit. Now respond ONLY with the final JSON object containing `reply` (rich Markdown), optional `navigation`, and optional `proposedAction`.'
              : 'Continue: either call another read tool if needed, or respond ONLY with the final JSON object containing `reply` (rich Markdown), optional `navigation`, and optional `proposedAction`.',
          ].join("\n"),
        });
      } else {
        finalTurn = {
          kind: "final",
          reply: "I gathered the live workspace data above, but ran out of reasoning steps. Please ask a more specific follow-up question.",
        };
      }
    }

    const resolved = finalTurn ?? {
      kind: "final" as const,
      reply: "I couldn't generate a response just now. Please try rephrasing your question.",
    };

    const response: AiChatResponse = {
      reply: resolved.reply,
      ...(resolved.navigation ? { navigation: resolved.navigation } : {}),
      ...(resolved.proposedAction ? { proposedAction: resolved.proposedAction } : {}),
      toolTrace,
      model,
      enabled: true,
    };
    return json(response);
  });

  app.post("/api/ai/confirm", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const input = await valid(request, AiConfirmRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const enabled = await isAiEnabled(env, tree, unitId);
    if (!enabled) {
      throw new InvoiceError("Centra AI is currently disabled by your administrator", 403);
    }

    const action = input.action;

    if (action.kind === "navigate") {
      const safeTo = sanitizeRoute(action.to);
      if (!safeTo) throw new InvoiceError("That navigation link is not valid", 400);
      const resp: AiConfirmResponse = {
        ok: true,
        message: `Opening ${action.label}`,
        link: safeTo,
      };
      return json(resp);
    }

    if (action.kind === "create_task") {
      const pmAccess = await moduleAccessFor(env, tree, email, "projects");
      const { legalId } = companyUnits(tree, unitId);
      const hasPmRole = Boolean(pmAccess.get(unitId) || pmAccess.get(legalId));
      if (!hasPmRole) {
        throw new InvoiceError("You do not have Projects access to create tasks in this company", 403);
      }
      if (!(await modulesOf(env, tree, legalId)).projects) {
        throw new InvoiceError("Centra Projects is switched off for this company", 403);
      }

      const actorNorm = normaliseEmail(email);
      const assigneeNorm = action.assigneeEmail ? normaliseEmail(action.assigneeEmail) : actorNorm;
      const taskId = crypto.randomUUID();
      const assignmentId = crypto.randomUUID();
      const now = nowIso();
      const priority: PmTaskPriority = action.priority ? PRIORITY_TO_PM[action.priority] : "P2";
      const dueDate = action.dueDate ?? null;
      const description = action.description ?? "";

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO pm_tasks (
             id, entity_id, title, description, category, visibility, status, priority,
             creator_user_id, department_id, project_id, primary_assignee_id,
             start_date, due_date, labels, recurrence_rule, completed_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'INDIVIDUAL', 'PRIVATE', 'TODO', ?, ?, NULL, NULL, ?, NULL, ?, '["centra-ai"]', 'none', NULL, ?, ?)`,
        ).bind(taskId, legalId, action.title, description, priority, actorNorm, assigneeNorm, dueDate, now, now),
        env.DB.prepare(
          `INSERT INTO pm_task_assignments (id, task_id, user_id, responsibility, status, assigned_by_id, created_at)
           VALUES (?, ?, ?, '', 'TODO', ?, ?)`,
        ).bind(assignmentId, taskId, assigneeNorm, actorNorm, now),
        env.DB.prepare(
          `INSERT INTO pm_assignment_activity (id, assignment_id, actor_user_id, from_status, to_status, created_at)
           VALUES (?, ?, ?, NULL, 'TODO', ?)`,
        ).bind(crypto.randomUUID(), assignmentId, actorNorm, now),
      ]);

      await logActivity(env, {
        unitId: legalId,
        kind: "projects",
        recordId: taskId,
        action: "ai.task.created",
        summary: `Created task "${action.title}" via Centra AI`,
        actor: email,
      });

      const assignedText = assigneeNorm === actorNorm ? "you" : action.assigneeEmail!;
      const resp: AiConfirmResponse = {
        ok: true,
        message: `Task "${action.title}" created and assigned to ${assignedText}.`,
        link: "/projects/tasks",
      };
      return json(resp, 201);
    }

    if (action.kind === "log_timesheet") {
      const entry = await createTimesheetEntry(env, tree, email, access, {
        targetEntityId: unitId,
        costCenter: "",
        projectId: null,
        workDate: action.workDate,
        hours: action.hours,
        description: action.notes,
      });

      await logActivity(env, {
        unitId: entry.targetEntityId,
        kind: "hr",
        recordId: entry.id,
        action: "ai.timesheet.logged",
        summary: `Logged ${entry.hours}h on ${entry.workDate} via Centra AI`,
        actor: email,
      });

      const resp: AiConfirmResponse = {
        ok: true,
        message: `Logged ${entry.hours} hour${entry.hours === 1 ? "" : "s"} for ${entry.workDate} (saved as draft).`,
        link: "/hr/timesheets",
      };
      return json(resp, 201);
    }

    if (action.kind === "draft_invoice") {
      requireRole(access, unitId, "staff");
      const store = new Store(env, tree, unitId);
      const draft = await store.create();
      const currency = (action.currency || "GHS").toUpperCase();
      const qty = action.quantity ?? 1;

      const updated = await store.update(draft.id, {
        expectedUpdatedAt: draft.updatedAt,
        client: {
          name: action.clientName,
          address: "",
          tin: "",
          email: "",
          phone: "",
        },
        lines: [
          {
            description: action.description,
            quantity: String(qty),
            unitPrice: String(action.unitPrice),
            unit: "each",
          },
        ],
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

      await logActivity(env, {
        unitId,
        kind: "invoice",
        recordId: updated.id,
        action: "ai.invoice.drafted",
        summary: `Drafted invoice for ${action.clientName} (${currency} ${updated.totals?.gross ?? action.unitPrice}) via Centra AI`,
        actor: email,
      });

      const resp: AiConfirmResponse = {
        ok: true,
        message: `Draft invoice created for ${action.clientName} (${currency} ${updated.totals?.gross ?? (qty * action.unitPrice).toFixed(2)}).`,
        link: "/finance/invoices",
      };
      return json(resp, 201);
    }

    if (action.kind === "draft_leave_request") {
      if (action.endDate < action.startDate) {
        throw new InvoiceError("Leave end date cannot be before the start date", 400);
      }

      const actorNorm = normaliseEmail(email);
      const emp = await env.DB.prepare(
        "SELECT id FROM employees WHERE email_norm = ? AND status = 'active' LIMIT 1",
      )
        .bind(actorNorm)
        .first<{ id: string }>();

      if (!emp) {
        const resp: AiConfirmResponse = {
          ok: false,
          message:
            "No active employee record is linked to your sign-in yet. Ask HR to link your employee profile or submit from HR → My Leave.",
          link: "/hr/leave",
        };
        return json(resp);
      }

      const leaveType = await env.DB.prepare(
        `SELECT id, name FROM leave_types
         WHERE active = 1
         ORDER BY CASE WHEN lower(name) LIKE '%annual%' THEN 0 ELSE 1 END, sort ASC, name ASC
         LIMIT 1`,
      ).first<{ id: string; name: string }>();

      if (!leaveType) {
        const resp: AiConfirmResponse = {
          ok: false,
          message: "No active leave types are configured yet. Please contact HR or open HR → My Leave.",
          link: "/hr/leave",
        };
        return json(resp);
      }

      try {
        const result = await askLeave(env, tree, email, {
          typeId: leaveType.id,
          startsOn: action.startDate,
          endsOn: action.endDate,
          startHalf: false,
          endHalf: false,
          note: action.reason,
          covering: "",
        });

        await logActivity(env, {
          unitId: result.person.entityId,
          kind: "hr",
          recordId: result.request.id,
          action: "ai.leave.requested",
          summary: `Requested ${result.request.days}d ${leaveType.name} (${action.startDate} to ${action.endDate}) via Centra AI`,
          actor: email,
        });

        const resp: AiConfirmResponse = {
          ok: true,
          message: `Submitted ${leaveType.name} request for ${action.startDate} to ${action.endDate} (${result.request.days} day${result.request.days === 1 ? "" : "s"}, ${result.request.status}).`,
          link: "/hr/leave",
        };
        return json(resp, 201);
      } catch (err) {
        const message =
          err instanceof InvoiceError ? err.message : "Could not submit your leave request right now.";
        const resp: AiConfirmResponse = {
          ok: false,
          message,
          link: "/hr/leave",
        };
        return json(resp);
      }
    }

    throw new InvoiceError("Unsupported action type", 400);
  });
}

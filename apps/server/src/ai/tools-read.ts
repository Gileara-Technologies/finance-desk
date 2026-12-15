// The read tools (tier T0). Each is registered in registry.ts with the access test that guards it.
// Results are whitelisted fields, capped rows, and say how many there were in all.
import type { AiToolTraceItem } from "@finance-desk/contracts";
import { listEmployees } from "../hr/people";
import { moduleAtLeast } from "../modules";
import { atLeast } from "../units";
import { escapeSqlLike, type AgentRuntimeContext } from "./context";
import type { ToolExecutionResult } from "./types";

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
    overview.tasks = ctx.pmRole === "staff" ? { myOpenTasks: myOpen } : { myOpenTasks: myOpen, companyOpenTasks: allOpen };
    summaryParts.push(`${myOpen} open task${myOpen === 1 ? "" : "s"}`);
  };

  const financeWork = async () => {
    if (!ctx.hasFinanceAccess || !ctx.unitIds.length) return;
    // Invoices are open to every role on the unit (as the invoices route is). Company-wide expense
    // counts are for approvers and above: staff see only their own expenses (search_expenses).
    const seesAllExpenses = atLeast(ctx.financeRole, "approver") || atLeast(ctx.financeRole, "finance");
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
    summaryParts.push(`${invCounts.draft} draft / ${invCounts.issued} issued / ${invCounts.overdue} overdue invoices`);
    if (seesAllExpenses) {
      overview.expenses = {
        pendingApproval: pendingExpenses,
        openTotal: Number(openExpRow?.cnt ?? 0),
      };
      summaryParts.push(`${pendingExpenses} pending expenses`);
    }
  };

  const staffWork = async () => {
    // The headcount follows the HR directory: officers and above (the people list route's rule).
    if (!ctx.unitIds.length || !ctx.hrRole || !moduleAtLeast("hr", ctx.hrRole, "officer")) return;
    const { people } = await listEmployees(ctx.env, ctx.tree, ctx.email, {});
    overview.activeStaffCount = people.length;
    summaryParts.push(`${people.length} active staff`);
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

  // Staff on Projects see their own items; the company list is for lead, manager and admin.
  const mineOnly = Boolean(args.mineOnly) || ctx.pmRole === "staff";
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
 * Calls the HR people list itself (listEmployees), so the HR officer rule and the company scope are
 * the route's own. Only name, title, department and company leave this function: never pay, bank,
 * SSNIT, TIN, ID numbers, date of birth or cases (the vault stays closed to the agent).
 */
async function toolSearchStaff(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
  const { people } = await listEmployees(ctx.env, ctx.tree, ctx.email, { q: query || undefined });
  const staff = people.slice(0, 10).map((p) => ({
    fullName: p.name,
    jobTitle: p.jobTitle,
    department: p.departmentName || "Unassigned",
    company: p.entityName,
  }));
  return {
    trace: {
      tool: "search_staff",
      label: "Search staff directory",
      summary: `Found ${people.length} active staff member${people.length === 1 ? "" : "s"}${query ? ` matching "${query}"` : ""}${people.length > staff.length ? ` (showing ${staff.length})` : ""}`,
      ok: true,
    },
    data: { count: people.length, shown: staff.length, staff },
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

export const READ_RUNNERS = {
  get_workspace_overview: (ctx: AgentRuntimeContext) => toolGetWorkspaceOverview(ctx),
  search_invoices: toolSearchInvoices,
  search_expenses: toolSearchExpenses,
  list_tasks: toolListTasks,
  search_staff: toolSearchStaff,
  search_inventory: toolSearchInventory,
} as const;

export { toolSearchExpenses, toolListTasks, toolGetWorkspaceOverview };

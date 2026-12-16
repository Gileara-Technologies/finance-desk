// Stage 1 (T0) Finance read-only tools.
// Every tool mirrors the matching REST route's role check, enforces company scope from
// AgentRuntimeContext, returns whitelisted fields only, caps rows at 10 with totalCount/truncated,
// and formats currency amounts server-side (GHS default). touchesVault is strictly false.
import { normaliseEmail } from "@finance-desk/core";
import { listAccounts, listLines } from "../../bank";
import { listBatches } from "../../batches";
import { readBudget } from "../../budget";
import { accountLedger, balanceSheet, entriesFor, profitAndLoss, trialBalance } from "../../ledger";
import { listAdvances } from "../../payables";
import { listBoxes } from "../../petty";
import { listQuotes } from "../../quotes";
import { toPesewas } from "../../receipts";
import { InvoiceRequests } from "../../requests";
import { clientBalances, clientStatement } from "../../statements";
import { Store } from "../../store";
import { vatReturn } from "../../tax";
import { atLeast } from "../../units";
import { vatPosition } from "../../vat";
import { whtReturn } from "../../wht";
import { escapeSqlLike, type AgentRuntimeContext } from "../context";
import type { ToolExecutionResult } from "../types";
import {
  capRows,
  cleanLimit,
  cleanLower,
  cleanQuery,
  formatMoney,
  formatPesewas,
  isValidIsoDate,
  isValidMonth,
  readDenied,
  readError,
  readOk,
  type Stage1ReadTool,
} from "./read-helpers";

const ok = null;

const requiresFinanceViewer = (ctx: AgentRuntimeContext) =>
  ctx.hasFinanceAccess && ctx.unitIds.length ? ok : "Finance access in this company is needed for this data";

const requiresFinanceRole = (ctx: AgentRuntimeContext) =>
  ctx.hasFinanceAccess && ctx.unitIds.length && atLeast(ctx.financeRole, "finance")
    ? ok
    : "The Finance team role in this company is needed to view this data";

// ---- 1. search_invoices ----

export async function toolSearchInvoices(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("search_invoices", "Search invoices", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
  const marks = ctx.unitIds.map(() => "?").join(",");
  const clauses = [`entity_id IN (${marks})`];
  const binds: unknown[] = [...ctx.unitIds];

  if (status === "overdue") {
    clauses.push("status = 'issued'");
    clauses.push("COALESCE(json_extract(data, '$.dueDate'), '') != ''");
    clauses.push("json_extract(data, '$.dueDate') < ?");
    binds.push(ctx.today);
  } else if (["unpaid", "outstanding", "open"].includes(status)) {
    // Unpaid is every issued invoice still waiting for money, overdue ones included.
    clauses.push("status = 'issued'");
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

  const whereSql = clauses.join(" AND ");
  const [countRow, listRes] = await Promise.all([
    ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM invoices WHERE ${whereSql}`)
      .bind(...binds)
      .first<{ cnt: number }>(),
    ctx.env.DB.prepare(
      `SELECT id, entity_id, number, status, data, updated_at
       FROM invoices
       WHERE ${whereSql}
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
      .bind(...binds, limit)
      .all<{ id: string; entity_id: string; number: string | null; status: string; data: string; updated_at: string }>(),
  ]);

  const totalCount = Number(countRow?.cnt ?? listRes.results.length);
  const invoices = listRes.results.map((r) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(r.data) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    const client = (parsed.client as Record<string, unknown> | undefined) ?? {};
    const totals = (parsed.totals as Record<string, unknown> | undefined) ?? {};
    const currency = typeof parsed.currency === "string" && parsed.currency ? parsed.currency : "GHS";
    const dueDate = typeof parsed.dueDate === "string" && parsed.dueDate ? parsed.dueDate : null;
    const isOverdue = r.status === "issued" && Boolean(dueDate && dueDate < ctx.today);
    return {
      number: r.number || "DRAFT",
      client: typeof client.name === "string" && client.name ? client.name : "(No client)",
      status: isOverdue ? "overdue" : r.status,
      total: formatMoney(typeof totals.gross === "string" ? totals.gross : "0.00", currency),
      balanceDue:
        typeof totals.balanceDue === "string" ? formatMoney(totals.balanceDue, currency) : undefined,
      currency,
      date:
        (typeof parsed.issuedOn === "string" && parsed.issuedOn) ||
        (typeof parsed.supplyDate === "string" ? parsed.supplyDate : ""),
      dueDate,
    };
  });

  const truncated = totalCount > invoices.length;
  const filterDesc = [status && `status=${status}`, query && `"${query}"`].filter(Boolean).join(", ");
  return readOk(
    "search_invoices",
    "Search invoices",
    `Found ${totalCount} invoice${totalCount === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}${truncated ? ` (showing ${invoices.length})` : ""}`,
    { count: invoices.length, totalCount, truncated, invoices },
  );
}

// ---- 2. search_quotes ----

export async function toolSearchQuotes(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("search_quotes", "Search quotes", denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const { quotes } = await listQuotes(ctx.env, ctx.tree, ctx.unitId);
  const filtered = quotes.filter((q) => {
    if (status === "expired") {
      if (!q.expired) return false;
    } else if (status && q.status !== status) {
      return false;
    }
    if (query) {
      const hay = `${q.number || "draft"} ${q.client} ${q.invoiceNumber || ""}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const capped = capRows(
    filtered.map((q) => ({
      number: q.number || "DRAFT",
      client: q.client || "(No client)",
      status: q.expired ? "expired" : q.status,
      total: formatMoney(q.gross, "GHS"),
      validUntil: q.validUntil || null,
      invoiceNumber: q.invoiceNumber,
      updatedAt: q.updatedAt,
    })),
    limit,
  );

  return readOk(
    "search_quotes",
    "Search quotes",
    `Found ${capped.totalCount} quote${capped.totalCount === 1 ? "" : "s"}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, quotes: capped.items },
  );
}

// ---- 3. get_client_statement ----

export async function toolGetClientStatement(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("get_client_statement", "Client statement", denied);

  const clientName = cleanQuery(args.client, 100);
  const limit = cleanLimit(args.limit);

  if (!clientName) {
    const query = cleanLower(args.query, 80);
    const overdueOnly = Boolean(args.overdueOnly);
    // Every company in scope, one row per client, largest total owed first.
    const byName = new Map<string, { name: string; invoiced: number; received: number; owed: number; overdue: number; openInvoices: number; oldestDue: string | null }>();
    for (const unitId of ctx.unitIds) {
      for (const c of (await clientBalances(ctx.env, unitId, ctx.today)).clients) {
        const k = c.name.trim().toLowerCase();
        const sum = byName.get(k) ?? { name: c.name, invoiced: 0, received: 0, owed: 0, overdue: 0, openInvoices: 0, oldestDue: null };
        sum.invoiced += toPesewas(c.invoiced);
        sum.received += toPesewas(c.received);
        sum.owed += toPesewas(c.owed);
        sum.overdue += toPesewas(c.overdue);
        sum.openInvoices += c.openInvoices;
        if (c.oldestDue && (!sum.oldestDue || c.oldestDue < sum.oldestDue)) sum.oldestDue = c.oldestDue;
        byName.set(k, sum);
      }
    }
    const matching = [...byName.values()]
      .filter((c) => (query ? c.name.toLowerCase().includes(query) : c.owed > 0))
      .sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
    const overdue = matching.filter((c) => c.overdue > 0);
    // "Nothing overdue" is not "nothing owed": fall back to the open balances and say so.
    const noneOverdue = overdueOnly && !overdue.length && matching.some((c) => c.owed > 0);
    const filtered = overdueOnly && !noneOverdue ? overdue : matching;
    const totalOwedPesewas = filtered.reduce((s, c) => s + c.owed, 0);
    const totalOverduePesewas = filtered.reduce((s, c) => s + c.overdue, 0);
    const capped = capRows(
      filtered.map((c) => ({
        client: c.name,
        invoiced: formatPesewas(c.invoiced),
        received: formatPesewas(c.received),
        owed: formatPesewas(c.owed),
        overdue: formatPesewas(c.overdue),
        openInvoices: c.openInvoices,
        oldestDue: c.oldestDue,
      })),
      limit,
    );
    return readOk(
      "get_client_statement",
      "Client balances",
      `${capped.totalCount} client${capped.totalCount === 1 ? "" : "s"} · ${formatPesewas(totalOwedPesewas)} owed (${formatPesewas(totalOverduePesewas)} overdue)`,
      {
        mode: "balances",
        ...(noneOverdue ? { note: "Nothing is overdue yet, but these balances are still owed." } : {}),
        totalOwed: formatPesewas(totalOwedPesewas),
        totalOverdue: formatPesewas(totalOverduePesewas),
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        clients: capped.items,
      },
    );
  }

  const year = ctx.today.slice(0, 4);
  const from = isValidIsoDate(args.from) ? args.from.trim() : `${year}-01-01`;
  const to = isValidIsoDate(args.to) ? args.to.trim() : ctx.today;
  if (from > to) {
    return readError("get_client_statement", "Client statement", "invalid_dates", "Start date must be on or before end date.");
  }

  try {
    const stmt = await clientStatement(ctx.env, ctx.unitId, clientName, from, to);
    const cappedLines = capRows(
      stmt.lines.map((l) => ({
        date: l.date,
        kind: l.kind,
        reference: l.reference,
        detail: l.detail,
        debit: l.debit ? formatMoney(l.debit, "GHS") : "",
        credit: l.credit ? formatMoney(l.credit, "GHS") : "",
        balance: formatMoney(l.balance, "GHS"),
      })),
      limit,
    );
    const cappedOpen = capRows(
      stmt.open.map((o) => ({
        number: o.number,
        issuedOn: o.issuedOn,
        dueDate: o.dueDate,
        owed: formatMoney(o.owed, "GHS"),
        daysOverdue: o.daysOverdue,
      })),
      limit,
    );
    return readOk(
      "get_client_statement",
      "Client statement",
      `Statement for ${stmt.client}: closing ${formatMoney(stmt.closing, "GHS")}`,
      {
        mode: "statement",
        client: stmt.client,
        from: stmt.from,
        to: stmt.to,
        opening: formatMoney(stmt.opening, "GHS"),
        invoiced: formatMoney(stmt.invoiced, "GHS"),
        paid: formatMoney(stmt.paid, "GHS"),
        closing: formatMoney(stmt.closing, "GHS"),
        ageing: {
          current: formatMoney(stmt.ageing.current, "GHS"),
          d30: formatMoney(stmt.ageing.d30, "GHS"),
          d60: formatMoney(stmt.ageing.d60, "GHS"),
          d90: formatMoney(stmt.ageing.d90, "GHS"),
          older: formatMoney(stmt.ageing.older, "GHS"),
        },
        count: cappedLines.count,
        totalCount: cappedLines.totalCount,
        truncated: cappedLines.truncated,
        lines: cappedLines.items,
        openInvoicesCount: cappedOpen.totalCount,
        openInvoices: cappedOpen.items,
      },
    );
  } catch {
    return readError("get_client_statement", "Client statement", "not_found", `No issued invoices found for client "${clientName}" in this company.`);
  }
}

// ---- 4. search_expenses ----

export async function toolSearchExpenses(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.unitIds.length) {
    return readDenied("search_expenses", "Search expenses", "No active company scope");
  }

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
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
     LIMIT 200`,
  )
    .bind(...binds)
    .all<{ id: string; number: string | null; status: string; data: string; requested_by: string; updated_at: string }>();

  const filtered = results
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
      const rawAmount = typeof totals.requested === "string" ? totals.requested : "0.00";
      const budgetLine = typeof parsed.budgetLine === "string" ? parsed.budgetLine : "";
      return {
        number: r.number || "DRAFT",
        title,
        payee,
        status: r.status,
        amount: formatMoney(rawAmount, "GHS"),
        rawPesewas: toPesewas(rawAmount),
        requester: (typeof parsed.requester === "string" && parsed.requester) || r.requested_by,
        dateSubmitted: typeof parsed.dateSubmitted === "string" ? parsed.dateSubmitted : "",
        budgetLine,
      };
    })
    .filter((item) => {
      if (!query) return true;
      const hay = `${item.number} ${item.title} ${item.payee} ${item.requester} ${item.budgetLine}`.toLowerCase();
      return hay.includes(query);
    });

  const totalAmountPesewas = filtered.reduce((s, e) => s + e.rawPesewas, 0);
  const capped = capRows(
    filtered.map(({ rawPesewas: _omit, ...rest }) => rest),
    limit,
  );

  const filterDesc = [status && `status=${status}`, query && `"${query}"`].filter(Boolean).join(", ");
  return readOk(
    "search_expenses",
    "Search expenses",
    `Found ${capped.totalCount} expense${capped.totalCount === 1 ? "" : "s"}${filterDesc ? ` (${filterDesc})` : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      scope: canSeeAll ? "company" : "mine_only",
      totalAmount: formatPesewas(totalAmountPesewas),
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      expenses: capped.items,
    },
  );
}

// ---- 5. list_payables ----

export async function toolListPayables(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceRole(ctx);
  if (denied) return readDenied("list_payables", "Payables and bills", denied);

  const view = cleanLower(args.view, 30) || "awaiting_payment";
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  if (view === "advances") {
    const res = await listAdvances(ctx.env, ctx.tree, ctx.unitId);
    const filtered = res.advances.filter((a) => {
      if (!query) return true;
      return `${a.number} ${a.holder} ${a.unitName}`.toLowerCase().includes(query);
    });
    const capped = capRows(
      filtered.map((a) => ({
        number: a.number,
        holder: a.holder,
        unit: a.unitName,
        paidOn: a.paidOn,
        amount: formatMoney(a.amount, "GHS"),
        retired: formatMoney(a.retired, "GHS"),
        outstanding: formatMoney(a.outstanding, "GHS"),
        daysOutstanding: a.days,
      })),
      limit,
    );
    return readOk(
      "list_payables",
      "Staff advances",
      `${res.open} open advance${res.open === 1 ? "" : "s"} · ${formatMoney(res.outstanding, "GHS")} outstanding`,
      {
        view: "advances",
        openAdvances: res.open,
        totalOutstanding: formatMoney(res.outstanding, "GHS"),
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        items: capped.items,
      },
    );
  }

  if (view === "batches") {
    const res = await listBatches(ctx.env, ctx.tree, ctx.access, ctx.unitId);
    const filtered = res.batches.filter((b) => {
      if (!query) return true;
      return `${b.number} ${b.method} ${b.status} ${b.note}`.toLowerCase().includes(query);
    });
    const capped = capRows(
      filtered.map((b) => ({
        number: b.number,
        method: b.method,
        status: b.status,
        payOn: b.payOn,
        itemCount: b.count,
        total: formatMoney(b.total, "GHS"),
        note: b.note,
      })),
      limit,
    );
    return readOk(
      "list_payables",
      "Payment batches",
      `Found ${capped.totalCount} payment batch${capped.totalCount === 1 ? "" : "es"}`,
      {
        view: "batches",
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        items: capped.items,
      },
    );
  }

  // Default: supplier bills / authorised expenses awaiting payment
  const marks = ctx.unitIds.map(() => "?").join(",");
  const { results } = await ctx.env.DB.prepare(
    `SELECT id, entity_id, number, status, data, requested_by, updated_at
     FROM expenditures
     WHERE entity_id IN (${marks}) AND status = 'payment'
     ORDER BY updated_at DESC
     LIMIT 200`,
  )
    .bind(...ctx.unitIds)
    .all<{ id: string; entity_id: string; number: string | null; status: string; data: string; requested_by: string; updated_at: string }>();

  const bills = results
    .map((r) => {
      let d: Record<string, unknown> = {};
      try {
        d = JSON.parse(r.data) as Record<string, unknown>;
      } catch {
        d = {};
      }
      const totals = (d.totals as Record<string, unknown> | undefined) ?? {};
      const amount = String(d.approvedAmount || totals.requested || "0.00");
      return {
        number: r.number || "DRAFT",
        payee: typeof d.payee === "string" ? d.payee : "",
        unit: ctx.tree.byId.get(r.entity_id)?.name ?? r.entity_id,
        status: r.status,
        amount: formatMoney(amount, "GHS"),
        rawPesewas: toPesewas(amount),
        dateSubmitted: typeof d.dateSubmitted === "string" ? d.dateSubmitted : "",
        budgetLine: typeof d.budgetLine === "string" ? d.budgetLine : "",
      };
    })
    .filter((b) => (!query ? true : `${b.number} ${b.payee} ${b.unit} ${b.budgetLine}`.toLowerCase().includes(query)));

  const totalDuePesewas = bills.reduce((s, b) => s + b.rawPesewas, 0);
  const capped = capRows(
    bills.map(({ rawPesewas: _omit, ...rest }) => rest),
    limit,
  );
  return readOk(
    "list_payables",
    "Payables awaiting payment",
    `${capped.totalCount} payable${capped.totalCount === 1 ? "" : "s"} awaiting payment · ${formatPesewas(totalDuePesewas)}`,
    {
      view: "awaiting_payment",
      totalAwaitingPayment: formatPesewas(totalDuePesewas),
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      items: capped.items,
    },
  );
}

// ---- 6. get_petty_cash ----

export async function toolGetPettyCash(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("get_petty_cash", "Petty cash", denied);

  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
  const res = await listBoxes(ctx.env, ctx.tree, ctx.access, ctx.unitId, ctx.email);

  const filtered = res.boxes.filter((b) => {
    if (!query) return true;
    return `${b.name} ${b.custodianName}`.toLowerCase().includes(query);
  });

  const totalBalancePesewas = filtered.filter((b) => b.active).reduce((s, b) => s + toPesewas(b.balance), 0);
  const capped = capRows(
    filtered.map((b) => ({
      name: b.name,
      custodian: b.custodianName,
      float: formatMoney(b.float, "GHS"),
      balance: formatMoney(b.balance, "GHS"),
      topUpDue: formatMoney(b.topUpDue, "GHS"),
      active: b.active,
      lastCountOn: b.lastCountOn,
      recentEntriesCount: b.entries.length,
    })),
    limit,
  );

  return readOk(
    "get_petty_cash",
    "Petty cash",
    `${capped.totalCount} petty cash box${capped.totalCount === 1 ? "" : "es"} · total balance ${formatPesewas(totalBalancePesewas)}`,
    {
      company: res.company,
      totalActiveBalance: formatPesewas(totalBalancePesewas),
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      boxes: capped.items,
    },
  );
}

// ---- 7. get_budget_vs_actual ----

export async function toolGetBudgetVsActual(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("get_budget_vs_actual", "Budget vs actual", denied);

  const rawYear = Number(args.year);
  const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= 2100 ? rawYear : Number(ctx.today.slice(0, 4));
  const kind = cleanLower(args.kind, 20);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const res = await readBudget(ctx.env, ctx.tree, ctx.unitId, year);
  const filtered = res.lines.filter((l) => {
    if (kind === "income" || kind === "spend") {
      if (l.kind !== kind) return false;
    }
    if (query && !l.name.toLowerCase().includes(query)) return false;
    return true;
  });

  const capped = capRows(
    filtered.map((l) => ({
      name: l.name,
      kind: l.kind,
      annualBudget: formatMoney(l.amount, "GHS"),
      budgetToDate: formatMoney(l.toDate, "GHS"),
      requested: formatMoney(l.requested, "GHS"),
      committed: formatMoney(l.committed, "GHS"),
      spent: formatMoney(l.spent, "GHS"),
      remainingAnnual: formatMoney(l.left, "GHS"),
      remainingToDate: formatMoney(l.leftToDate, "GHS"),
    })),
    limit,
  );

  return readOk(
    "get_budget_vs_actual",
    "Budget vs actual",
    `${year} budget for ${res.unitName}: spend ${formatMoney(res.actual.spend, "GHS")} / ${formatMoney(res.budget.spend, "GHS")}`,
    {
      unit: res.unitName,
      year: res.year,
      control: res.control,
      throughMonth: res.throughMonth,
      summary: {
        budgetIncome: formatMoney(res.budget.income, "GHS"),
        actualIncome: formatMoney(res.actual.income, "GHS"),
        varianceIncome: formatMoney(res.variance.income, "GHS"),
        budgetSpend: formatMoney(res.budget.spend, "GHS"),
        actualSpend: formatMoney(res.actual.spend, "GHS"),
        varianceSpend: formatMoney(res.variance.spend, "GHS"),
        unlinkedSpend: formatMoney(res.unlinkedSpend, "GHS"),
      },
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      lines: capped.items,
    },
  );
}

// ---- 8. list_bank_lines ----

export async function toolListBankLines(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceRole(ctx);
  if (denied) return readDenied("list_bank_lines", "Bank accounts and lines", denied);

  const accountQuery = cleanLower(args.account, 80);
  const show = cleanLower(args.show, 20) === "unmatched" ? "unmatched" : "";
  const from = isValidIsoDate(args.from) ? args.from.trim() : "";
  const to = isValidIsoDate(args.to) ? args.to.trim() : "";
  const limit = cleanLimit(args.limit);

  const acctRes = await listAccounts(ctx.env, ctx.tree, ctx.unitId);
  // Whitelist accounts WITHOUT full account numbers (only name, kind, provider, balance, unmatched count).
  const safeAccounts = acctRes.accounts.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    provider: a.provider,
    balance: formatMoney(a.balance, "GHS"),
    unmatchedCount: a.unmatched,
    lastStatementDate: a.lastOn,
    active: a.active,
  }));

  if (!accountQuery && !show && !from && !to) {
    const capped = capRows(
      safeAccounts.map(({ id: _id, ...rest }) => rest),
      limit,
    );
    return readOk(
      "list_bank_lines",
      "Bank accounts",
      `${capped.totalCount} account${capped.totalCount === 1 ? "" : "s"} · total ${formatMoney(acctRes.total, "GHS")}`,
      {
        company: acctRes.company,
        totalBalance: formatMoney(acctRes.total, "GHS"),
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        accounts: capped.items,
      },
    );
  }

  const target =
    (accountQuery
      ? safeAccounts.find((a) => a.name.toLowerCase().includes(accountQuery) || a.provider.toLowerCase().includes(accountQuery))
      : safeAccounts.find((a) => a.active) ?? safeAccounts[0]) ?? null;

  if (!target) {
    return readOk("list_bank_lines", "Bank lines", "No matching bank account found", {
      company: acctRes.company,
      count: 0,
      totalCount: 0,
      truncated: false,
      lines: [],
    });
  }

  const lineRes = await listLines(ctx.env, ctx.tree, ctx.unitId, target.id, { show, from, to });
  const capped = capRows(
    lineRes.lines.map((l) => ({
      date: l.date,
      description: l.description,
      reference: l.reference,
      amount: formatMoney(l.amount, "GHS"),
      matched: Boolean(l.match),
      matchKind: l.match?.kind ?? null,
      matchLabel: l.match?.label ?? null,
    })),
    limit,
  );

  return readOk(
    "list_bank_lines",
    "Bank statement lines",
    `${target.name}: ${capped.totalCount} line${capped.totalCount === 1 ? "" : "s"}${show ? ` (${show})` : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    {
      account: target.name,
      accountKind: target.kind,
      balance: target.balance,
      unmatchedCount: target.unmatchedCount,
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      lines: capped.items,
    },
  );
}

// ---- 9. get_tax_summary ----

export async function toolGetTaxSummary(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceRole(ctx);
  if (denied) return readDenied("get_tax_summary", "Tax and VAT summary", denied);

  const month = isValidMonth(args.month) ? args.month.trim() : ctx.today.slice(0, 7);
  const limit = cleanLimit(args.limit);

  const [vat, wht, settings] = await Promise.all([
    vatReturn(ctx.env, ctx.tree, ctx.unitId, month),
    whtReturn(ctx.env, ctx.tree, ctx.unitId, month),
    new Store(ctx.env, ctx.tree, ctx.unitId).settings(),
  ]);

  const position = settings.onlineVatPayments ? await vatPosition(ctx.env, ctx.tree, ctx.unitId) : null;
  const cappedWhtRates = capRows(
    wht.byRate.map((r) => ({
      label: r.label,
      payments: r.payments,
      gross: formatMoney(r.gross, "GHS"),
      withheld: formatMoney(r.withheld, "GHS"),
    })),
    limit,
  );

  return readOk(
    "get_tax_summary",
    "Tax and VAT summary",
    `${month} tax summary: VAT output ${formatMoney(vat.summary.output, "GHS")}, WHT ${formatMoney(wht.totals.withheld, "GHS")}`,
    {
      company: vat.company,
      month,
      vatRegistered: Boolean(settings.vatRegistered),
      vatReturn: {
        dueOn: vat.dueOn,
        standardSales: formatMoney(vat.summary.standardSales, "GHS"),
        nhil: formatMoney(vat.summary.nhil, "GHS"),
        getfund: formatMoney(vat.summary.getfund, "GHS"),
        vat: formatMoney(vat.summary.vat, "GHS"),
        totalOutputTax: formatMoney(vat.summary.output, "GHS"),
        inputVat: formatMoney(vat.summary.input, "GHS"),
        netPayable: formatMoney(vat.summary.payable, "GHS"),
        salesCount: vat.sales.length,
        purchasesCount: vat.purchases.length,
      },
      vatPosition: position
        ? {
            collected: formatMoney(position.collected, "GHS"),
            remitted: formatMoney(position.remitted, "GHS"),
            balance: formatMoney(position.balance, "GHS"),
          }
        : null,
      whtReturn: {
        dueOn: wht.dueOn,
        overdue: wht.overdue,
        gross: formatMoney(wht.totals.gross, "GHS"),
        withheld: formatMoney(wht.totals.withheld, "GHS"),
        remitted: formatMoney(wht.totals.remitted, "GHS"),
        leftToPay: formatMoney(wht.totals.left, "GHS"),
        missingSupplierTinCount: wht.missingTin,
      },
      count: cappedWhtRates.count,
      totalCount: cappedWhtRates.totalCount,
      truncated: cappedWhtRates.truncated,
      whtByRate: cappedWhtRates.items,
    },
  );
}

// ---- 10. get_trial_balance ----

export async function toolGetTrialBalance(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const denied = requiresFinanceRole(ctx);
  if (denied) return readDenied("get_trial_balance", "Trial balance and ledger", denied);

  const report = cleanLower(args.report, 20) || "trial_balance";
  const to = isValidIsoDate(args.to) ? args.to.trim() : ctx.today;
  const from = isValidIsoDate(args.from) ? args.from.trim() : `${to.slice(0, 4)}-01-01`;
  const accountCode = cleanQuery(args.accountCode, 20);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);

  const { entries, accounts } = await entriesFor(ctx.env, ctx.tree, ctx.legalId, to);
  const company = ctx.tree.get(ctx.legalId).legalName || ctx.tree.get(ctx.legalId).name;

  if (report === "ledger" && accountCode) {
    try {
      const led = accountLedger(entries, accounts, accountCode, from, to);
      const capped = capRows(
        led.rows.map((r) => ({
          date: r.date,
          kind: r.kind,
          ref: r.ref,
          memo: r.memo,
          debit: r.debit ? formatMoney(r.debit, "GHS") : "",
          credit: r.credit ? formatMoney(r.credit, "GHS") : "",
          balance: formatMoney(r.balance, "GHS"),
        })),
        limit,
      );
      return readOk(
        "get_trial_balance",
        `Account ledger ${led.account.code}`,
        `${led.account.code} ${led.account.name}: closing ${formatMoney(led.closing, "GHS")}`,
        {
          report: "ledger",
          company,
          account: { code: led.account.code, name: led.account.name, type: led.account.type },
          from: led.from,
          to: led.to,
          opening: formatMoney(led.opening, "GHS"),
          closing: formatMoney(led.closing, "GHS"),
          count: capped.count,
          totalCount: capped.totalCount,
          truncated: capped.truncated,
          rows: capped.items,
        },
      );
    } catch {
      return readError("get_trial_balance", "Account ledger", "not_found", `Account code "${accountCode}" is not in the chart of accounts.`);
    }
  }

  if (report === "pl") {
    const pl = profitAndLoss(entries, accounts, from, to);
    const lines = [
      ...pl.income.map((l) => ({ section: "income", line: l.line, amount: formatMoney(l.amount, "GHS") })),
      ...pl.expenses.map((l) => ({ section: "expense", line: l.line, amount: formatMoney(l.amount, "GHS") })),
    ].filter((l) => (!query ? true : l.line.toLowerCase().includes(query)));
    const capped = capRows(lines, limit);
    return readOk(
      "get_trial_balance",
      "Profit and loss",
      `P&L (${from} to ${to}): profit ${formatMoney(pl.profit, "GHS")}`,
      {
        report: "pl",
        company,
        from: pl.from,
        to: pl.to,
        totalIncome: formatMoney(pl.totalIncome, "GHS"),
        totalExpenses: formatMoney(pl.totalExpenses, "GHS"),
        profit: formatMoney(pl.profit, "GHS"),
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        lines: capped.items,
      },
    );
  }

  if (report === "balance_sheet") {
    const bs = balanceSheet(entries, accounts, to);
    const lines = [
      ...bs.assets.map((l) => ({ section: "asset", line: l.line, amount: formatMoney(l.amount, "GHS") })),
      ...bs.liabilities.map((l) => ({ section: "liability", line: l.line, amount: formatMoney(l.amount, "GHS") })),
      ...bs.equity.map((l) => ({ section: "equity", line: l.line, amount: formatMoney(l.amount, "GHS") })),
    ].filter((l) => (!query ? true : l.line.toLowerCase().includes(query)));
    const capped = capRows(lines, limit);
    return readOk(
      "get_trial_balance",
      "Balance sheet",
      `Balance sheet as at ${to}: assets ${formatMoney(bs.totalAssets, "GHS")}`,
      {
        report: "balance_sheet",
        company,
        at: bs.at,
        totalAssets: formatMoney(bs.totalAssets, "GHS"),
        totalLiabilities: formatMoney(bs.totalLiabilities, "GHS"),
        totalEquity: formatMoney(bs.totalEquity, "GHS"),
        balanced: bs.balanced,
        count: capped.count,
        totalCount: capped.totalCount,
        truncated: capped.truncated,
        lines: capped.items,
      },
    );
  }

  // Default: trial balance
  const tb = trialBalance(entries, accounts, to);
  const filtered = tb.rows.filter((r) => {
    if (!query) return true;
    return `${r.code} ${r.name} ${r.type}`.toLowerCase().includes(query);
  });
  const capped = capRows(
    filtered.map((r) => ({
      code: r.code,
      name: r.name,
      type: r.type,
      debit: formatMoney(r.debit, "GHS"),
      credit: formatMoney(r.credit, "GHS"),
    })),
    limit,
  );
  return readOk(
    "get_trial_balance",
    "Trial balance",
    `Trial balance as at ${to}: ${capped.totalCount} account${capped.totalCount === 1 ? "" : "s"} (${tb.balanced ? "balanced" : "out of balance"})`,
    {
      report: "trial_balance",
      company,
      asOf: tb.to,
      totalDebit: formatMoney(tb.totals.debit, "GHS"),
      totalCredit: formatMoney(tb.totals.credit, "GHS"),
      balanced: tb.balanced,
      count: capped.count,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
      rows: capped.items,
    },
  );
}

// ---- Invoice requests (tickets) ----

const TICKET_STATUS_LABELS: Record<string, string> = {
  draft: "Draft (not sent)",
  waiting: "Waiting for finance",
  returned: "Sent back to requester",
  declined: "Declined",
  accepted: "Accepted by finance",
  invoiced: "Invoiced",
  delivered: "Work delivered",
  closed: "Closed",
  proforma: "Proforma",
  issued: "Invoice issued",
};

/** The same tickets /finance/request shows, for the companies in scope. */
export async function toolListInvoiceRequests(
  ctx: AgentRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const label = "Invoice requests";
  const denied = requiresFinanceViewer(ctx);
  if (denied) return readDenied("list_invoice_requests", label, denied);

  const status = cleanLower(args.status, 30);
  const query = cleanLower(args.query, 80);
  const limit = cleanLimit(args.limit);
  const mine = args.mine === true;

  const lists = await Promise.all(
    ctx.unitIds.map((unitId) => new InvoiceRequests(ctx.env, ctx.tree, unitId, ctx.email, ctx.access.get(unitId) ?? ctx.financeRole).list()),
  );
  const rows = lists
    .flatMap((l) => l.requests)
    .filter((r) => !mine || normaliseEmail(r.requestedBy) === normaliseEmail(ctx.email))
    .filter((r) => {
      if (!status || status === "all") return true;
      if (status === "open" || status === "pending") return r.status !== "closed" && r.status !== "declined";
      return r.status === status;
    })
    .filter((r) => !query || `${r.number ?? ""} ${r.clientName} ${r.description} ${r.requestedBy}`.toLowerCase().includes(query))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((r) => ({
      number: r.number || "DRAFT",
      client: r.clientName || "(No client)",
      description: r.description.slice(0, 120),
      status: TICKET_STATUS_LABELS[r.status] ?? r.status,
      requester: r.requestedBy,
      neededBy: r.neededBy || undefined,
      invoiceNumber: r.invoiceNumber || undefined,
    }));
  const capped = capRows(rows, limit);
  return readOk(
    "list_invoice_requests",
    label,
    `Found ${capped.totalCount} invoice request${capped.totalCount === 1 ? "" : "s"}${status ? ` (${status})` : ""}${capped.truncated ? ` (showing ${capped.count})` : ""}`,
    { count: capped.count, totalCount: capped.totalCount, truncated: capped.truncated, requests: capped.items },
  );
}

// ---- Tool definitions ----

export const FINANCE_READ_TOOLS: readonly Stage1ReadTool[] = [
  {
    name: "list_invoice_requests",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "open"|"draft"|"waiting"|"returned"|"accepted"|"invoiced"|"delivered"|"closed"|"declined", "mine"?: boolean, "query"?: string, "limit"?: number }`. Invoice requests/tickets that staff send to finance (not invoices). "open" = not closed or declined.',
    requires: requiresFinanceViewer,
    fields: ["number", "client", "description", "status", "requester", "neededBy", "invoiceNumber"],
    run: toolListInvoiceRequests,
  },
  {
    name: "search_invoices",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "unpaid"|"overdue"|"draft"|"issued"|"paid"|"void", "query"?: string, "limit"?: number }`. Up to 10 matching invoices with server-formatted totals and truncation count. "unpaid" = issued and not yet paid, including overdue.',
    requires: requiresFinanceViewer,
    fields: ["number", "client", "status", "total", "balanceDue", "currency", "date", "dueDate"],
    run: toolSearchInvoices,
  },
  {
    name: "search_quotes",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "draft"|"sent"|"accepted"|"declined"|"invoiced"|"expired", "query"?: string, "limit"?: number }`. Up to 10 sales quotes.',
    requires: requiresFinanceViewer,
    fields: ["number", "client", "status", "total", "validUntil", "invoiceNumber", "updatedAt"],
    run: toolSearchQuotes,
  },
  {
    name: "get_client_statement",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "client"?: string, "from"?: "YYYY-MM-DD", "to"?: "YYYY-MM-DD", "overdueOnly"?: boolean, "query"?: string }`. Omit `client` for who owes what, ranked by total owed (issued and overdue; use this for "who owes us"; do not set overdueOnly unless asked about overdue); pass `client` for a detailed statement with ageing.',
    requires: requiresFinanceViewer,
    fields: ["client", "invoiced", "received", "owed", "overdue", "openInvoices", "oldestDue", "opening", "closing", "ageing", "lines"],
    run: toolGetClientStatement,
  },
  {
    name: "search_expenses",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "status"?: "pending"|"open"|"draft"|"endorsement"|"ops"|"verification"|"authorisation"|"payment"|"paid"|"rejected", "query"?: string, "limit"?: number }`. Up to 10 expenditure requests and approval status (your own unless approver/finance).',
    requires: (ctx) => (ctx.unitIds.length ? ok : "No active company scope"),
    fields: ["number", "title", "payee", "status", "amount", "requester", "dateSubmitted", "budgetLine"],
    run: toolSearchExpenses,
  },
  {
    name: "list_payables",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "view"?: "awaiting_payment"|"batches"|"advances", "query"?: string, "limit"?: number }`. Supplier bills/payables awaiting payment, payment batches, or open staff advances. Finance role required.',
    requires: requiresFinanceRole,
    fields: ["number", "payee", "unit", "status", "amount", "dateSubmitted", "budgetLine", "method", "payOn", "itemCount", "total", "holder", "outstanding"],
    run: toolListPayables,
  },
  {
    name: "get_petty_cash",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "query"?: string, "limit"?: number }`. Petty cash boxes, float, live balance, and top-up due (custodians see their own box; Finance sees all).',
    requires: requiresFinanceViewer,
    fields: ["name", "custodian", "float", "balance", "topUpDue", "active", "lastCountOn", "recentEntriesCount"],
    run: toolGetPettyCash,
  },
  {
    name: "get_budget_vs_actual",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "year"?: number, "kind"?: "income"|"spend", "query"?: string, "limit"?: number }`. Annual budget vs actuals, variance, committed and remaining amounts by line.',
    requires: requiresFinanceViewer,
    fields: ["name", "kind", "annualBudget", "budgetToDate", "requested", "committed", "spent", "remainingAnnual", "remainingToDate"],
    run: toolGetBudgetVsActual,
  },
  {
    name: "list_bank_lines",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "account"?: string, "show"?: "all"|"unmatched", "from"?: "YYYY-MM-DD", "to"?: "YYYY-MM-DD", "limit"?: number }`. Bank/MoMo account balances and statement lines with match status. Finance role required.',
    requires: requiresFinanceRole,
    fields: ["name", "kind", "provider", "balance", "unmatchedCount", "date", "description", "reference", "amount", "matched", "matchKind", "matchLabel"],
    run: toolListBankLines,
  },
  {
    name: "get_tax_summary",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "month"?: "YYYY-MM" }`. Ghana VAT, NHIL, GETFund, input VAT, and WHT summary for a month. Finance role required.',
    requires: requiresFinanceRole,
    fields: ["month", "vatRegistered", "vatReturn", "vatPosition", "whtReturn", "whtByRate"],
    run: toolGetTaxSummary,
  },
  {
    name: "get_trial_balance",
    module: "finance",
    tier: "T0",
    stage: 1,
    touchesVault: false,
    description: 'args: `{ "report"?: "trial_balance"|"pl"|"balance_sheet"|"ledger", "from"?: "YYYY-MM-DD", "to"?: "YYYY-MM-DD", "accountCode"?: string, "query"?: string, "limit"?: number }`. Trial balance, P&L, balance sheet, or single-account ledger. Finance role required.',
    requires: requiresFinanceRole,
    fields: ["code", "name", "type", "debit", "credit", "section", "line", "amount", "date", "ref", "memo", "balance"],
    run: toolGetTrialBalance,
  },
];

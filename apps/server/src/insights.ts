// Insights: the figures already in the register, shaped for reporting. Nothing here is
// entered separately; it is read from invoices, expenditure and VAT remittances.
//
// Scope is either every unit the person can see, or one unit and the units beneath it.
// Receivables (ageing, overdue, debtors) include unpaid invoices from earlier years;
// everything else is for the chosen calendar year.
import { Dec, dumps, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import type { Role, Tree } from "./units";

const num = (value: unknown): Dec => Dec.parse(String(value ?? "0") || "0") ?? Dec.zero();
const sum = (values: Dec[]): Dec => values.reduce((a, b) => a.add(b), Dec.zero());
const out = (d: Dec) => dumps(d);

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86_400_000);
}

const TYPE_LABEL: Record<string, string> = {
  operational: "Operational expense",
  allowance: "Allowance",
  advance: "Advance",
  reimbursement: "Reimbursement",
  other: "Other",
};

interface InvoiceRow { entity_id: string; number: string | null; status: string; year: number; data: string }
interface ExpenseRow { entity_id: string; status: string; year: number | null; data: string; updated_at: string }

export interface InsightsOptions {
  scope?: "all" | "unit";
  unitId?: string;
  year?: number;
}

export async function insights(env: Env, tree: Tree, access: Map<string, Role>, opts: InsightsOptions = {}) {
  const today = isoToday();
  const year = Number.isInteger(opts.year) && (opts.year as number) >= 2020 && (opts.year as number) <= 2100 ? (opts.year as number) : Number(today.slice(0, 4));
  let ids = [...access.keys()];
  if (opts.scope === "unit" && opts.unitId && access.has(opts.unitId)) {
    const within = new Set(tree.subtree(opts.unitId).map((u) => u.id));
    ids = ids.filter((id) => within.has(id));
  }
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const monthly = new Map(months.map((m) => [m, { invoiced: Dec.zero(), received: Dec.zero(), spent: Dec.zero() }]));
  const blank = {
    year,
    scope: opts.scope === "unit" ? "unit" : "all",
    unitCount: ids.length,
    kpis: {} as Record<string, string | number>,
    monthly: [] as { month: string; invoiced: string; received: string; spent: string }[],
    ageing: { current: "0.00", d30: "0.00", d60: "0.00", d90: "0.00", older: "0.00" },
    overdue: [] as { number: string | null; client: string; dueDate: string; daysLate: number; balance: string; unitName: string }[],
    debtors: [] as { client: string; balance: string; invoices: number; oldestDays: number }[],
    spendByType: [] as { type: string; label: string; amount: string; requests: number }[],
    byUnit: [] as { unitId: string; name: string; prefix: string; invoiced: string; received: string; spent: string }[],
    pipeline: {} as Record<string, number>,
    taxToRemit: "0.00",
  };
  if (!ids.length) return { ...blank, monthly: months.map((month) => ({ month, invoiced: "0.00", received: "0.00", spent: "0.00" })) };
  const marks = ids.map(() => "?").join(",");

  const [invoices, expenses, remittances, cash] = await Promise.all([
    env.DB.prepare(`SELECT entity_id, number, status, year, data FROM invoices WHERE entity_id IN (${marks}) AND ((year = ? AND status IN ('issued', 'paid')) OR status = 'issued')`)
      .bind(...ids, year)
      .all<InvoiceRow>(),
    env.DB.prepare(`SELECT entity_id, status, year, data, updated_at FROM expenditures WHERE entity_id IN (${marks}) AND year = ?`).bind(...ids, year).all<ExpenseRow>(),
    env.DB.prepare(`SELECT amount FROM vat_remittances WHERE entity_id IN (${marks}) AND paid_on LIKE ?`).bind(...ids, `${year}-%`).all<{ amount: string }>(),
    // Money in, by the day it arrived (the receipts ledger), not by when an invoice was issued.
    env.DB.prepare(
      `SELECT substr(received_on, 1, 7) AS month, SUM(COALESCE(ghs_pesewas, amount_pesewas)) AS p FROM receipts
       WHERE entity_id IN (${marks}) AND reversed_at IS NULL AND received_on BETWEEN ? AND ? GROUP BY month`,
    ).bind(...ids, `${year}-01-01`, `${year}-12-31`).all<{ month: string; p: number }>(),
  ]);
  for (const c of cash.results) {
    const m = monthly.get(c.month);
    if (m) m.received = m.received.add(new Dec(BigInt(Math.trunc(Number(c.p) || 0)), 2));
  }

  const perUnit = new Map(ids.map((id) => [id, { invoiced: Dec.zero(), received: Dec.zero(), spent: Dec.zero() }]));
  let invoiced = Dec.zero();
  let revenue = Dec.zero();
  let received = Dec.zero();
  let tax = Dec.zero();
  let invoiceCount = 0;
  let invoicedLast90 = Dec.zero();
  const since90 = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
  let outstanding = Dec.zero();
  let overdueTotal = Dec.zero();
  const buckets = { current: Dec.zero(), d30: Dec.zero(), d60: Dec.zero(), d90: Dec.zero(), older: Dec.zero() };
  const overdue: { number: string | null; client: string; dueDate: string; daysLate: number; balance: Dec; unitName: string }[] = [];
  const debtors = new Map<string, { balance: Dec; invoices: number; oldestDays: number }>();

  for (const row of invoices.results) {
    const data = JSON.parse(row.data || "{}");
    const totals = data.totalsGhs || data.totals || {};
    const gross = num(totals.gross);
    // Received is in the invoice's currency; at the invoice's rate it is in cedis like the rest.
    const got = row.status === "paid" ? gross : num(data.amountReceived).mul(num(data.totalsGhs ? data.fx?.rate || "1" : "1")).round(2);
    const thisYear = row.year === year;
    if (String(data.issuedOn || "") >= since90) invoicedLast90 = invoicedLast90.add(gross);
    if (thisYear) {
      invoiceCount += 1;
      invoiced = invoiced.add(gross);
      revenue = revenue.add(num(totals.taxable));
      received = received.add(got);
      if (totals.vatRegistered) tax = tax.add(num(totals.nhil)).add(num(totals.getfund)).add(num(totals.vat));
      const issuedMonth = String(data.issuedOn || "").slice(0, 7);
      if (monthly.has(issuedMonth)) monthly.get(issuedMonth)!.invoiced = monthly.get(issuedMonth)!.invoiced.add(gross);
      const unit = perUnit.get(row.entity_id);
      if (unit) {
        unit.invoiced = unit.invoiced.add(gross);
        unit.received = unit.received.add(got);
      }
    }
    if (row.status !== "issued") continue;
    const balance = gross.sub(got);
    if (balance.cmp(Dec.zero()) <= 0) continue;
    outstanding = outstanding.add(balance);
    const due = String(data.dueDate || data.issuedOn || today);
    const late = daysBetween(due, today);
    const key = late <= 0 ? "current" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : "older";
    buckets[key] = buckets[key].add(balance);
    const client = String(data.client?.name || "No client name");
    const debtor = debtors.get(client) ?? { balance: Dec.zero(), invoices: 0, oldestDays: 0 };
    debtor.balance = debtor.balance.add(balance);
    debtor.invoices += 1;
    debtor.oldestDays = Math.max(debtor.oldestDays, late);
    debtors.set(client, debtor);
    if (late > 0) {
      overdueTotal = overdueTotal.add(balance);
      overdue.push({ number: row.number, client, dueDate: due, daysLate: late, balance, unitName: tree.byId.get(row.entity_id)?.name || row.entity_id });
    }
  }

  let spentPaid = Dec.zero();
  let committed = Dec.zero();
  let pending = Dec.zero();
  const byType = new Map<string, { amount: Dec; requests: number }>();
  const pipeline: Record<string, number> = {};
  for (const row of expenses.results) {
    pipeline[row.status] = (pipeline[row.status] || 0) + 1;
    const data = JSON.parse(row.data || "{}");
    const requested = num(data.totals?.requested);
    const approved = data.approvedAmount ? num(data.approvedAmount) : requested;
    const paid = data.payment?.amount ? num(data.payment.amount) : approved;
    const inApproval = ["endorsement", "ops", "verification", "authorisation", "submitted"].includes(row.status);
    if (inApproval) pending = pending.add(requested);
    if (row.status === "payment" || row.status === "approved") committed = committed.add(approved);
    if (row.status !== "paid" && row.status !== "reconciled") continue;
    spentPaid = spentPaid.add(paid);
    const month = String(data.payment?.date || row.updated_at || "").slice(0, 7);
    if (monthly.has(month)) monthly.get(month)!.spent = monthly.get(month)!.spent.add(paid);
    const unit = perUnit.get(row.entity_id);
    if (unit) unit.spent = unit.spent.add(paid);
    const type = (Array.isArray(data.types) && data.types[0]) || "other";
    const entry = byType.get(type) ?? { amount: Dec.zero(), requests: 0 };
    entry.amount = entry.amount.add(paid);
    entry.requests += 1;
    byType.set(type, entry);
  }

  const remitted = sum(remittances.results.map((r) => num(r.amount)));
  const elapsed = year === Number(today.slice(0, 4)) ? Math.max(1, daysBetween(`${year}-01-01`, today) + 1) : 365;
  // Days sales outstanding: what is owed, as days of the last 90 days' invoicing (the usual
  // measure). With nothing invoiced in 90 days, the year so far is used instead.
  const base = invoicedLast90.cmp(Dec.zero()) > 0 ? { amount: invoicedLast90, days: 90 } : { amount: invoiced, days: elapsed };
  const dso = base.amount.cmp(Dec.zero()) > 0 ? Math.round((Number(out(outstanding)) / Number(out(base.amount))) * base.days) : 0;
  const collection = invoiced.cmp(Dec.zero()) > 0 ? Math.round((Number(out(received)) / Number(out(invoiced))) * 100) : 0;

  return {
    ...blank,
    kpis: {
      invoiced: out(invoiced),
      revenue: out(revenue),
      received: out(received),
      outstanding: out(outstanding),
      overdue: out(overdueTotal),
      invoiceCount,
      collectionRate: collection,
      dso,
      spent: out(spentPaid),
      committed: out(committed),
      pending: out(pending),
      netCash: out(received.sub(spentPaid)),
      taxCollected: out(tax),
      taxRemitted: out(remitted),
    },
    monthly: months.map((month) => {
      const m = monthly.get(month)!;
      return { month, invoiced: out(m.invoiced), received: out(m.received), spent: out(m.spent) };
    }),
    ageing: { current: out(buckets.current), d30: out(buckets.d30), d60: out(buckets.d60), d90: out(buckets.d90), older: out(buckets.older) },
    overdue: overdue.sort((a, b) => b.daysLate - a.daysLate).slice(0, 10).map((o) => ({ ...o, balance: out(o.balance) })),
    debtors: [...debtors]
      .sort((a, b) => b[1].balance.cmp(a[1].balance))
      .slice(0, 5)
      .map(([client, d]) => ({ client, balance: out(d.balance), invoices: d.invoices, oldestDays: d.oldestDays })),
    spendByType: [...byType]
      .sort((a, b) => b[1].amount.cmp(a[1].amount))
      .map(([type, t]) => ({ type, label: TYPE_LABEL[type] || type, amount: out(t.amount), requests: t.requests })),
    byUnit: ids
      .map((id) => ({ id, f: perUnit.get(id)! }))
      .filter(({ f }) => f.invoiced.cmp(Dec.zero()) > 0 || f.spent.cmp(Dec.zero()) > 0 || f.received.cmp(Dec.zero()) > 0)
      .map(({ id, f }) => ({ unitId: id, name: tree.get(id).name, prefix: tree.get(id).prefix, invoiced: out(f.invoiced), received: out(f.received), spent: out(f.spent) })),
    pipeline,
    taxToRemit: out(tax.sub(remitted)),
  };
}

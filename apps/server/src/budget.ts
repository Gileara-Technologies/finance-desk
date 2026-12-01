// Annual budget for one unit, phased by month. Actuals come from the register.
//
// - Each line has an annual amount and twelve monthly amounts that add up to it. A line saved
//   without months is spread evenly, with any odd pesewas in December.
// - Expenditure requests name a spend line. For each line the budget shows what is requested
//   (submitted, not yet authorised), committed (authorised, not paid) and spent (paid).
// - A request is checked against what is left of its line's budget up to the month it is
//   needed in. The budget's control decides what happens when it would go over: "warn" shows
//   it on the request; "block" stops it being submitted or authorised.
import { Dec, InvoiceError, dumps, isoToday, type ExpenseRequest } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

function num(value: unknown): Dec {
  return Dec.parse(String(value ?? "0") || "0") ?? Dec.zero();
}

export interface Line {
  name: string;
  kind: "income" | "spend";
  amount: string;
  /** Twelve monthly amounts, January first, adding up to `amount`. */
  months: string[];
}

export type Control = "warn" | "block";

const key = (name: string) => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();

/** Spread an annual amount over twelve months, putting the odd pesewas in December. */
export function evenMonths(amount: string): string[] {
  const total = toPesewas(amount);
  const base = Math.floor(total / 12);
  return Array.from({ length: 12 }, (_, i) => fromPesewas(i === 11 ? total - base * 11 : base));
}

function parseLines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 60).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").trim();
    const kind = row.kind === "spend" ? "spend" : row.kind === "income" ? "income" : "";
    if (!name || !kind) return [];
    let months: string[] | null = null;
    if (Array.isArray(row.months) && row.months.length === 12) {
      const parsed = row.months.map((m) => Dec.parse(String(m ?? "0").replaceAll(",", "").trim() || "0"));
      if (parsed.some((m) => !m || m.cmp(Dec.zero()) < 0)) throw new InvoiceError(`${name}: each month must be an amount of zero or more`);
      months = parsed.map((m) => dumps((m as Dec).round(2)));
    }
    const amountGiven = Dec.parse(String(row.amount ?? "").replaceAll(",", ""));
    if (months) {
      const sum = fromPesewas(months.reduce((s, m) => s + toPesewas(m), 0));
      if (amountGiven && toPesewas(dumps(amountGiven.round(2))) !== toPesewas(sum)) {
        throw new InvoiceError(`${name}: the months add up to ${sum}, not ${dumps(amountGiven.round(2))}`);
      }
      return [{ name: name.slice(0, 80), kind, amount: sum, months }];
    }
    if (!amountGiven || amountGiven.cmp(Dec.zero()) < 0) return [];
    const amount = dumps(amountGiven.round(2));
    return [{ name: name.slice(0, 80), kind, amount, months: evenMonths(amount) }];
  });
}

async function stored(env: Env, unitId: string, year: number): Promise<{ lines: Line[]; control: Control }> {
  const row = await env.DB.prepare("SELECT data FROM budgets WHERE entity_id = ? AND year = ?").bind(unitId, year).first<{ data: string }>();
  if (!row) return { lines: [], control: "warn" };
  const data = JSON.parse(row.data);
  return { lines: parseLines(data.lines), control: data.control === "block" ? "block" : "warn" };
}

interface Usage {
  requested: number;
  committed: number;
  spent: number;
  spentByMonth: number[];
  requests: number;
}

const OPEN = ["endorsement", "ops", "verification", "authorisation"];

/** What each spend line has used this year, from expenditure requests that name it. */
async function lineUsage(env: Env, unitId: string, year: number, exceptId = ""): Promise<Map<string, Usage>> {
  const { results } = await env.DB.prepare(
    "SELECT id, status, data FROM expenditures WHERE entity_id = ? AND year = ? AND status IN ('endorsement', 'ops', 'verification', 'authorisation', 'payment', 'paid', 'reconciled')",
  )
    .bind(unitId, year)
    .all<{ id: string; status: string; data: string }>();
  const out = new Map<string, Usage>();
  for (const r of results) {
    if (r.id === exceptId) continue;
    const d = JSON.parse(r.data || "{}");
    const k = key(d.budgetLine);
    if (!k) continue;
    const u = out.get(k) || { requested: 0, committed: 0, spent: 0, spentByMonth: Array(12).fill(0), requests: 0 };
    u.requests += 1;
    if (OPEN.includes(r.status)) u.requested += toPesewas(String(d.totals?.requested || "0"));
    else if (r.status === "payment") u.committed += toPesewas(String(d.approvedAmount || d.totals?.requested || "0"));
    else {
      const paid = toPesewas(String(d.payment?.amount || d.approvedAmount || "0"));
      u.spent += paid;
      const month = Number(String(d.payment?.date || "").slice(5, 7));
      if (month >= 1 && month <= 12) u.spentByMonth[month - 1] += paid;
    }
    out.set(k, u);
  }
  return out;
}

export async function readBudget(env: Env, tree: Tree, unitId: string, year = Number(isoToday().slice(0, 4))) {
  const { lines, control } = await stored(env, unitId, year);
  const actual = await actuals(env, unitId, year);
  const usage = await lineUsage(env, unitId, year);
  const month = Number(isoToday().slice(0, 4)) === year ? Number(isoToday().slice(5, 7)) : Number(isoToday().slice(0, 4)) > year ? 12 : 0;
  const income = lines.filter((line) => line.kind === "income").reduce((sum, line) => sum.add(num(line.amount)), Dec.zero());
  const spend = lines.filter((line) => line.kind === "spend").reduce((sum, line) => sum.add(num(line.amount)), Dec.zero());
  const named = new Set(lines.filter((l) => l.kind === "spend").map((l) => key(l.name)));
  const unlinked = [...usage.entries()].filter(([k]) => !named.has(k)).reduce((s, [, u]) => s + u.committed + u.spent, 0);
  return {
    unitId,
    unitName: tree.get(unitId).name,
    year,
    control,
    lines: lines.map((l) => {
      const u = usage.get(key(l.name));
      const toDate = l.months.slice(0, month).reduce((s, m) => s + toPesewas(m), 0);
      const used = u ? u.committed + u.spent : 0;
      return {
        ...l,
        toDate: fromPesewas(toDate),
        requested: fromPesewas(u?.requested || 0),
        committed: fromPesewas(u?.committed || 0),
        spent: fromPesewas(u?.spent || 0),
        spentByMonth: (u?.spentByMonth || Array(12).fill(0)).map(fromPesewas),
        left: fromPesewas(toPesewas(l.amount) - used),
        leftToDate: fromPesewas(toDate - used),
        requests: u?.requests || 0,
      };
    }),
    budget: { income: dumps(income), spend: dumps(spend) },
    actual,
    variance: { income: dumps(income.sub(num(actual.income))), spend: dumps(spend.sub(num(actual.spend))) },
    unlinkedSpend: fromPesewas(unlinked),
    throughMonth: month,
    assumption:
      control === "block"
        ? "Each line is phased by month. A request that would take its line over the budget to date cannot be submitted or authorised."
        : "Each line is phased by month. A request that would take its line over the budget to date is flagged, but not stopped.",
  };
}

export async function saveBudget(env: Env, unitId: string, email: string, body: Record<string, unknown>) {
  const year = Number(body.year || isoToday().slice(0, 4));
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new InvoiceError("Choose a year");
  const lines = parseLines(body.lines);
  if (!lines.length) throw new InvoiceError("Add at least one budget line");
  const names = new Set<string>();
  for (const l of lines) {
    if (names.has(key(l.name))) throw new InvoiceError(`"${l.name}" is listed twice. Give each line its own name.`);
    names.add(key(l.name));
  }
  const current = await stored(env, unitId, year);
  const control: Control = body.control === undefined ? current.control : body.control === "block" ? "block" : "warn";
  await env.DB.prepare(
    "INSERT INTO budgets (entity_id, year, data, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (entity_id, year) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
  )
    .bind(unitId, year, JSON.stringify({ lines, control }), email, nowIso())
    .run();
  return { saved: true, year, lines, control };
}

export interface BudgetCheck {
  line: string;
  found: boolean;
  control: Control;
  amount: string;
  annual: string;
  toDate: string;
  used: string;
  available: string;
  over: boolean;
  message: string;
}

/**
 * How a request sits against its budget line: what is left of the line's budget up to the month
 * the money is needed, after what other requests have committed or spent. Null when the request
 * names no line.
 */
export async function checkRequest(env: Env, unitId: string, record: ExpenseRequest): Promise<BudgetCheck | null> {
  const name = String(record.budgetLine || "").trim();
  if (!name) return null;
  const when = String(record.dateRequired || record.dateSubmitted || isoToday());
  const year = Number(when.slice(0, 4)) || Number(isoToday().slice(0, 4));
  const month = Number(when.slice(5, 7)) || 12;
  const { lines, control } = await stored(env, unitId, year);
  const line = lines.find((l) => l.kind === "spend" && key(l.name) === key(name));
  const amount = toPesewas(String((record as unknown as { approvedAmount?: string }).approvedAmount || record.totals?.requested || "0"));
  if (!line) {
    return { line: name, found: false, control, amount: fromPesewas(amount), annual: "0.00", toDate: "0.00", used: "0.00", available: "0.00", over: false, message: `"${name}" is not a spend line in the ${year} budget.` };
  }
  const usage = (await lineUsage(env, unitId, year, record.id)).get(key(line.name));
  const used = usage ? usage.committed + usage.spent : 0;
  const toDate = line.months.slice(0, month).reduce((s, m) => s + toPesewas(m), 0);
  const available = toDate - used;
  const over = amount > available;
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const message = over
    ? `This would take ${line.name} over its budget to the end of ${monthName}: GHS ${fromPesewas(Math.max(0, available))} is left of GHS ${fromPesewas(toDate)}, and this asks for GHS ${fromPesewas(amount)}.`
    : `Within ${line.name}: GHS ${fromPesewas(available)} left to the end of ${monthName}, GHS ${fromPesewas(toPesewas(line.amount) - used)} for the year.`;
  return { line: line.name, found: true, control, amount: fromPesewas(amount), annual: line.amount, toDate: fromPesewas(toDate), used: fromPesewas(used), available: fromPesewas(available), over, message };
}

async function actuals(env: Env, unitId: string, year: number) {
  const invoices = await env.DB.prepare("SELECT data FROM invoices WHERE entity_id = ? AND year = ? AND status IN ('issued', 'paid')").bind(unitId, year).all<{ data: string }>();
  let income = Dec.zero();
  for (const row of invoices.results) income = income.add(num(JSON.parse(row.data || "{}").totals?.gross));
  const expenses = await env.DB.prepare("SELECT status, data FROM expenditures WHERE entity_id = ? AND year = ? AND status IN ('payment', 'paid', 'reconciled', 'approved')")
    .bind(unitId, year)
    .all<{ status: string; data: string }>();
  let spend = Dec.zero();
  for (const row of expenses.results) {
    const data = JSON.parse(row.data || "{}");
    spend = spend.add(num(data.payment?.amount || data.approvedAmount || data.totals?.requested));
  }
  return { income: dumps(income), spend: dumps(spend) };
}

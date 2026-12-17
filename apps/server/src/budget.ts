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

const MOVE_KINDS = ["top_up", "reallocate", "cut", "carry_over"] as const;
type MoveKind = (typeof MOVE_KINDS)[number];

interface MoveRow {
  id: string;
  year: number;
  kind: MoveKind;
  from_line: string;
  to_line: string;
  amount_pesewas: number;
  month: number;
  reason: string;
  recorded_by: string;
  recorded_at: string;
}

const moveOut = (r: MoveRow) => ({ id: r.id, year: r.year, kind: r.kind, fromLine: r.from_line, toLine: r.to_line, amount: fromPesewas(r.amount_pesewas), month: r.month, reason: r.reason, recordedBy: r.recorded_by, recordedAt: r.recorded_at });

/** Add (or, if negative, take) pesewas on a line from a month: an increase lands in that month; a cut comes off that month on, then earlier ones. */
function shiftMonths(line: Line, delta: number, month: number): Line {
  const p = line.months.map(toPesewas);
  if (delta >= 0) p[month - 1] += delta;
  else {
    let left = -delta;
    const order = [...Array.from({ length: 12 - (month - 1) }, (_, i) => month - 1 + i), ...Array.from({ length: month - 1 }, (_, i) => month - 2 - i)];
    for (const i of order) {
      const take = Math.min(p[i], left);
      p[i] -= take;
      left -= take;
    }
    if (left > 0) throw new InvoiceError(`${line.name} does not have that much to take`);
  }
  return { ...line, months: p.map(fromPesewas), amount: fromPesewas(p.reduce((s, m) => s + m, 0)) };
}

async function writeStored(env: Env, unitId: string, year: number, lines: Line[], control: Control, email: string) {
  await env.DB.prepare(
    "INSERT INTO budgets (entity_id, year, data, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (entity_id, year) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
  )
    .bind(unitId, year, JSON.stringify({ lines, control }), email, nowIso())
    .run();
}

/** What last year's spend lines left unspent, less what was already carried into this year. */
async function carryable(env: Env, unitId: string, year: number) {
  const prev = await stored(env, unitId, year - 1);
  if (!prev.lines.length) return [] as { line: string; left: number }[];
  const [usage, carried] = await Promise.all([
    lineUsage(env, unitId, year - 1),
    env.DB.prepare("SELECT from_line, SUM(amount_pesewas) AS total FROM budget_moves WHERE entity_id = ? AND year = ? AND kind = 'carry_over' GROUP BY from_line").bind(unitId, year).all<{ from_line: string; total: number }>(),
  ]);
  const gone = new Map(carried.results.map((r) => [key(r.from_line), r.total]));
  return prev.lines
    .filter((l) => l.kind === "spend")
    .map((l) => {
      const u = usage.get(key(l.name));
      const left = toPesewas(l.amount) - (u ? u.committed + u.spent : 0) - (gone.get(key(l.name)) ?? 0);
      return { line: l.name, left };
    })
    .filter((x) => x.left > 0);
}

export async function budgetMoves(env: Env, unitId: string, year: number) {
  const { results } = await env.DB.prepare("SELECT id, year, kind, from_line, to_line, amount_pesewas, month, reason, recorded_by, recorded_at FROM budget_moves WHERE entity_id = ? AND year = ? ORDER BY recorded_at DESC").bind(unitId, year).all<MoveRow>();
  return { year, moves: results.map(moveOut), carryable: (await carryable(env, unitId, year)).map((c) => ({ line: c.line, left: fromPesewas(c.left) })) };
}

/** Top up a line, move money between lines, cut a line, or carry last year's unspent money in. The reason is kept in the ledger. */
export async function moveBudget(env: Env, unitId: string, email: string, body: Record<string, unknown>) {
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new InvoiceError("Choose a year");
  const kind = String(body.kind) as MoveKind;
  if (!MOVE_KINDS.includes(kind)) throw new InvoiceError("Choose what kind of change this is");
  const month = Number(body.month);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new InvoiceError("Choose the month it counts from");
  const reason = String(body.reason ?? "").trim();
  if (reason.length < 5) throw new InvoiceError("Say why, in a few words");
  const amount = Dec.parse(String(body.amount ?? "").replaceAll(",", "").trim());
  if (!amount || amount.cmp(Dec.zero()) <= 0) throw new InvoiceError("Enter an amount above zero");
  const pesewas = toPesewas(dumps(amount.round(2)));
  if (pesewas <= 0) throw new InvoiceError("Enter an amount above zero");
  const fromName = String(body.fromLine ?? "").trim();
  const toName = String(body.toLine ?? "").trim();

  const current = await stored(env, unitId, year);
  if (!current.lines.length) throw new InvoiceError(`There is no ${year} budget to change yet`);
  const usage = await lineUsage(env, unitId, year);
  const find = (name: string, what: string) => {
    const line = current.lines.find((l) => key(l.name) === key(name));
    if (!line) throw new InvoiceError(`Choose the ${what} line from the ${year} budget`);
    return line;
  };
  const used = (line: Line) => {
    const u = usage.get(key(line.name));
    return u ? u.committed + u.spent : 0;
  };
  const takeFrom = (line: Line) => {
    if (line.kind === "spend" && toPesewas(line.amount) - pesewas < used(line)) {
      throw new InvoiceError(`${line.name} has GHS ${fromPesewas(used(line))} committed or spent. It cannot go below that.`);
    }
    return shiftMonths(line, -pesewas, month);
  };

  let next = current.lines;
  const swap = (before: Line, after: Line) => (next = next.map((l) => (l === before ? after : l)));
  if (kind === "top_up") {
    const to = find(toName, "receiving");
    swap(to, shiftMonths(to, pesewas, month));
  } else if (kind === "cut") {
    const from = find(fromName, "reducing");
    swap(from, takeFrom(from));
  } else if (kind === "reallocate") {
    const from = find(fromName, "giving");
    const to = find(toName, "receiving");
    if (from === to) throw new InvoiceError("Choose two different lines");
    if (from.kind !== to.kind) throw new InvoiceError("Money moves between lines of the same kind");
    const reduced = takeFrom(from);
    swap(from, reduced);
    swap(to, shiftMonths(to, pesewas, month));
  } else {
    const to = find(toName, "receiving");
    if (to.kind !== "spend") throw new InvoiceError("Only spend lines take a carry-over");
    const open = (await carryable(env, unitId, year)).find((c) => key(c.line) === key(fromName));
    if (!open) throw new InvoiceError(`${fromName || "That line"} has nothing left from ${year - 1} to carry over`);
    if (pesewas > open.left) throw new InvoiceError(`Only GHS ${fromPesewas(open.left)} is left of ${open.line} from ${year - 1}`);
    swap(to, shiftMonths(to, pesewas, month));
  }
  await writeStored(env, unitId, year, next, current.control, email);
  await env.DB.prepare("INSERT INTO budget_moves (id, entity_id, year, kind, from_line, to_line, amount_pesewas, month, reason, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), unitId, year, kind, kind === "top_up" ? "" : fromName, kind === "cut" ? "" : toName, pesewas, month, reason.slice(0, 300), email, nowIso())
    .run();
  return budgetMoves(env, unitId, year);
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

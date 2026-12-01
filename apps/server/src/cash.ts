// Cash today and the next 13 weeks, for one company or the whole group.
//
// Today: each account's balance from its statements, and cash in the books (which also counts
// payments recorded but not yet matched to a statement line).
// The forecast starts from cash in the books and adds, week by week:
//   in:   what clients still owe, by due date (anything overdue is shown in the first week)
//   out:  requests authorised and waiting to be paid, by the date the money is needed
//   tax:  VAT, NHIL and GETFund owed (by the last working day of next month) and withholding
//         owed (by the 15th of next month), from the books
//   and, separately, requests still being approved, as "if approved".
import { InvoiceError, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { entriesFor, financeCompanies } from "./ledger";
import { companyUnits } from "./payables";
import { fromPesewas, settledPesewas, toPesewas } from "./receipts";
import { vatDueDate } from "./tax";
import type { Role, Tree } from "./units";

const WEEKS = 13;

function monday(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function companyCash(env: Env, tree: Tree, legalId: string, today: string) {
  const { results: accounts } = await env.DB.prepare(
    `SELECT a.id, a.name, a.kind, a.opening_pesewas + COALESCE(SUM(l.amount_pesewas), 0) AS balance, MAX(l.on_date) AS last_on
       FROM bank_accounts a LEFT JOIN bank_lines l ON l.account_id = a.id WHERE a.entity_id = ? AND a.active = 1 GROUP BY a.id ORDER BY a.name`,
  )
    .bind(legalId)
    .all<{ id: string; name: string; kind: string; balance: number; last_on: string | null }>();
  const { entries } = await entriesFor(env, tree, legalId, today);
  let book = 0;
  let vatOwed = 0;
  let whtOwed = 0;
  for (const e of entries)
    for (const p of e.postings) {
      if (/^10\d\d$/.test(p.code)) book += p.debit - p.credit;
      if (p.code === "2100") vatOwed += p.credit - p.debit;
      if (p.code === "2150") whtOwed += p.credit - p.debit;
    }
  return { accounts, book, vatOwed, whtOwed };
}

/** One expected movement of cash. */
interface Flow {
  date: string;
  amount: number;
  kind: "in" | "out" | "tax" | "pipeline";
  client?: string;
  label?: string;
}

export interface WhatIf {
  type: "late" | "spend" | "income";
  /** late: one client (by name), or every client when empty. */
  client?: string;
  days?: number;
  label?: string;
  amount?: string;
  start?: string;
  repeat?: "once" | "weekly" | "monthly";
  until?: string;
}

const MAX_ITEMS = 20;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Check a scenario someone built. */
export function parseWhatIf(raw: unknown): WhatIf[] {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_ITEMS) throw new InvoiceError(`Keep a scenario to ${MAX_ITEMS} changes`);
  return list.map((x, i): WhatIf => {
    const t = (x || {}) as Record<string, unknown>;
    const where = `Change ${i + 1}`;
    const type = String(t.type || "");
    if (type === "late") {
      const days = Number(t.days);
      if (!Number.isInteger(days) || days < -60 || days > 180) throw new InvoiceError(`${where}: say how many days late, up to 180`);
      return { type, client: String(t.client || "").trim().slice(0, 120), days };
    }
    if (type === "spend" || type === "income") {
      const amount = Number(String(t.amount ?? "").replaceAll(",", ""));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new InvoiceError(`${where}: enter the amount`);
      const start = String(t.start || "");
      if (!ISO.test(start)) throw new InvoiceError(`${where}: choose when it starts`);
      const repeat = ["once", "weekly", "monthly"].includes(String(t.repeat)) ? (String(t.repeat) as WhatIf["repeat"]) : "once";
      const until = ISO.test(String(t.until || "")) ? String(t.until) : "";
      const label = String(t.label || "").trim().slice(0, 80) || (type === "spend" ? "Extra spending" : "Extra income");
      return { type, amount: amount.toFixed(2), start, repeat, until, label };
    }
    throw new InvoiceError(`${where}: choose a late payment, extra spending or extra income`);
  });
}

const clientKey = (a: string) => a.trim().replace(/\s+/g, " ").toLowerCase();

function nthMonth(start: string, n: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const mm = m - 1 + n;
  const yy = y + Math.floor(mm / 12);
  const last = new Date(Date.UTC(yy, (mm % 12) + 1, 0)).getUTCDate();
  return `${yy}-${String((mm % 12) + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The flows with a scenario applied: payments moved later, and spending or income added. */
export function applyWhatIf(flows: Flow[], items: WhatIf[], horizon: string): Flow[] {
  let out = flows.map((f) => ({ ...f }));
  for (const it of items) {
    if (it.type === "late") {
      out = out.map((f) => (f.kind === "in" && (!it.client || clientKey(f.client || "") === clientKey(it.client)) ? { ...f, date: addDays(f.date, it.days || 0) } : f));
      continue;
    }
    const amount = toPesewas(String(it.amount || "0"));
    const kind = it.type === "spend" ? "out" : "in";
    const end = it.until && it.until < horizon ? it.until : horizon;
    const start = String(it.start);
    for (let n = 0; n < 60; n++) {
      const date = it.repeat === "weekly" ? addDays(start, 7 * n) : it.repeat === "monthly" ? nthMonth(start, n) : start;
      if (date > end) break;
      out.push({ date, amount, kind, label: it.label });
      if (it.repeat !== "weekly" && it.repeat !== "monthly") break;
    }
  }
  return out;
}

function weeksOf(flows: Flow[], start: string) {
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: addDays(start, i * 7), end: addDays(start, i * 7 + 6), inflow: 0, outflow: 0, tax: 0, pipeline: 0 }));
  for (const f of flows) {
    const date = !f.date || f.date < start ? start : f.date;
    const w = weeks.find((x) => date >= x.start && date <= x.end);
    if (!w) continue;
    if (f.kind === "in") w.inflow += f.amount;
    else if (f.kind === "out") w.outflow += f.amount;
    else if (f.kind === "tax") w.tax += f.amount;
    else w.pipeline += f.amount;
  }
  return weeks;
}

function rowsOf(weeks: ReturnType<typeof weeksOf>, opening: number) {
  let running = opening;
  let ifApproved = opening;
  return weeks.map((w) => {
    running += w.inflow - w.outflow - w.tax;
    ifApproved += w.inflow - w.outflow - w.tax - w.pipeline;
    return { start: w.start, end: w.end, inflow: fromPesewas(w.inflow), outflow: fromPesewas(w.outflow), tax: fromPesewas(w.tax), pipeline: fromPesewas(w.pipeline), closing: fromPesewas(running), closingIfApproved: fromPesewas(ifApproved) };
  });
}

type Rows = ReturnType<typeof rowsOf>;
const lowestOf = (list: Rows) => list.reduce((lo, r) => (Number(r.closingIfApproved) < Number(lo.closingIfApproved) ? r : lo), list[0]);

export async function cashView(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, scope: "company" | "group", whatIf: WhatIf[] = []) {
  const today = isoToday();
  const companies = scope === "group" ? financeCompanies(tree, access) : [tree.legalUnit(unitId).id];
  if (!companies.length) throw new InvoiceError("This needs the finance role on at least one company", 403);
  const start = monday(today);
  const flows: Flow[] = [];
  const position = [];
  const clients = new Set<string>();
  let opening = 0;
  let overdue = 0;
  for (const legalId of companies) {
    const c = await companyCash(env, tree, legalId, today);
    opening += c.book;
    position.push({
      companyId: legalId,
      company: tree.get(legalId).legalName || tree.get(legalId).name,
      statements: fromPesewas(c.accounts.reduce((s, a) => s + a.balance, 0)),
      book: fromPesewas(c.book),
      accounts: c.accounts.map((a) => ({ name: a.name, kind: a.kind, balance: fromPesewas(a.balance), lastOn: a.last_on })),
    });
    // Taxes owed now fall due next month.
    const month = today.slice(0, 7);
    if (c.vatOwed > 0) flows.push({ date: vatDueDate(month), amount: c.vatOwed, kind: "tax" });
    const [y, m] = month.split("-").map(Number);
    if (c.whtOwed > 0) flows.push({ date: new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10), amount: c.whtOwed, kind: "tax" });

    const { unitIds } = companyUnits(tree, legalId);
    const marks = unitIds.map(() => "?").join(",");
    const { results: invoices } = await env.DB.prepare(`SELECT id, data FROM invoices WHERE status = 'issued' AND entity_id IN (${marks})`).bind(...unitIds).all<{ id: string; data: string }>();
    for (const inv of invoices) {
      const d = JSON.parse(inv.data);
      const owed = toPesewas(String(d.totals?.gross || "0")) - (await settledPesewas(env, inv.id));
      if (owed <= 0) continue;
      const due = String(d.dueDate || today);
      if (due < today) overdue += owed;
      const client = String(d.client?.name || "");
      if (client) clients.add(client);
      flows.push({ date: due < start ? start : due, amount: owed, kind: "in", client });
    }
    const { results: requests } = await env.DB.prepare(`SELECT status, data FROM expenditures WHERE entity_id IN (${marks}) AND status IN ('endorsement', 'ops', 'verification', 'authorisation', 'payment')`).bind(...unitIds).all<{ status: string; data: string }>();
    for (const r of requests) {
      const d = JSON.parse(r.data);
      const date = String(d.dateRequired || today);
      if (r.status === "payment") flows.push({ date, amount: toPesewas(String(d.approvedAmount || d.totals?.requested || "0")), kind: "out" });
      else flows.push({ date, amount: toPesewas(String(d.totals?.requested || "0")), kind: "pipeline" });
    }
  }
  const horizon = addDays(start, WEEKS * 7 - 1);
  const rows = rowsOf(weeksOf(flows, start), opening);
  const lowest = lowestOf(rows);
  const scenario = whatIf.length ? rowsOf(weeksOf(applyWhatIf(flows, whatIf, horizon), start), opening) : null;
  return {
    scope,
    today,
    position,
    opening: fromPesewas(opening),
    overdueIncluded: fromPesewas(overdue),
    weeks: rows,
    lowest: { week: lowest.start, amount: lowest.closingIfApproved },
    clients: [...clients].sort((a, b) => a.localeCompare(b)),
    ...(scenario ? { scenario: { items: whatIf, weeks: scenario, lowest: { week: lowestOf(scenario).start, amount: lowestOf(scenario).closingIfApproved }, endsAt: scenario[scenario.length - 1].closingIfApproved } } : {}),
    assumptions: "Clients pay on the due date (overdue amounts are counted in the first week). Authorised requests are paid on the date needed. Taxes owed are paid when due. Requests still being approved are shown separately.",
  };
}

// ---- Saved scenarios ------------------------------------------------------------------

export async function listScenarios(env: Env, tree: Tree, unitId: string) {
  const legalId = tree.legalUnit(unitId).id;
  const { results } = await env.DB.prepare("SELECT id, name, items, created_by, updated_at FROM scenarios WHERE entity_id = ? ORDER BY name").bind(legalId).all<{ id: string; name: string; items: string; created_by: string; updated_at: string }>();
  return { scenarios: results.map((r) => ({ id: r.id, name: r.name, items: JSON.parse(r.items) as WhatIf[], createdBy: r.created_by, updatedAt: r.updated_at })) };
}

export async function saveScenario(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string, id = "") {
  const legalId = tree.legalUnit(unitId).id;
  const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new InvoiceError("Give the scenario a short name, e.g. Client X pays late");
  const items = parseWhatIf(body.items);
  if (!items.length) throw new InvoiceError("Add at least one change to the scenario");
  const now = new Date().toISOString();
  if (id) {
    const r = await env.DB.prepare("UPDATE scenarios SET name = ?, items = ?, updated_at = ? WHERE id = ? AND entity_id = ?").bind(name, JSON.stringify(items), now, id, legalId).run();
    if (!r.meta.changes) throw new InvoiceError("No such scenario", 404);
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO scenarios (id, entity_id, name, items, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, legalId, name, JSON.stringify(items), by, now).run();
  }
  return (await listScenarios(env, tree, unitId)).scenarios.find((s) => s.id === id)!;
}

export async function removeScenario(env: Env, tree: Tree, unitId: string, id: string) {
  const legalId = tree.legalUnit(unitId).id;
  await env.DB.prepare("DELETE FROM scenarios WHERE id = ? AND entity_id = ?").bind(id, legalId).run();
  return listScenarios(env, tree, unitId);
}

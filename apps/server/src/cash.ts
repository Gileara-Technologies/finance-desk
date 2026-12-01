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
import { fromPesewas, toPesewas } from "./receipts";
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

export async function cashView(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, scope: "company" | "group") {
  const today = isoToday();
  const companies = scope === "group" ? financeCompanies(tree, access) : [tree.legalUnit(unitId).id];
  if (!companies.length) throw new InvoiceError("This needs the finance role on at least one company", 403);
  const start = monday(today);
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: addDays(start, i * 7), end: addDays(start, i * 7 + 6), inflow: 0, outflow: 0, tax: 0, pipeline: 0 }));
  const bucket = (date: string) => {
    if (!date || date < start) return weeks[0];
    return weeks.find((w) => date >= w.start && date <= w.end) || null;
  };
  const position = [];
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
    const vatWeek = bucket(vatDueDate(month));
    if (vatWeek && c.vatOwed > 0) vatWeek.tax += c.vatOwed;
    const [y, m] = month.split("-").map(Number);
    const whtWeek = bucket(new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10));
    if (whtWeek && c.whtOwed > 0) whtWeek.tax += c.whtOwed;

    const { unitIds } = companyUnits(tree, legalId);
    const marks = unitIds.map(() => "?").join(",");
    const { results: invoices } = await env.DB.prepare(`SELECT id, data FROM invoices WHERE status = 'issued' AND entity_id IN (${marks})`).bind(...unitIds).all<{ id: string; data: string }>();
    for (const inv of invoices) {
      const d = JSON.parse(inv.data);
      const got = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas), 0) AS t FROM receipts WHERE invoice_id = ? AND reversed_at IS NULL").bind(inv.id).first<{ t: number }>();
      const owed = toPesewas(String(d.totals?.gross || "0")) - Number(got?.t || 0);
      if (owed <= 0) continue;
      const due = String(d.dueDate || today);
      if (due < today) overdue += owed;
      const w = bucket(due);
      if (w) w.inflow += owed;
    }
    const { results: requests } = await env.DB.prepare(`SELECT status, data FROM expenditures WHERE entity_id IN (${marks}) AND status IN ('endorsement', 'ops', 'verification', 'authorisation', 'payment')`).bind(...unitIds).all<{ status: string; data: string }>();
    for (const r of requests) {
      const d = JSON.parse(r.data);
      const w = bucket(String(d.dateRequired || today));
      if (!w) continue;
      if (r.status === "payment") w.outflow += toPesewas(String(d.approvedAmount || d.totals?.requested || "0"));
      else w.pipeline += toPesewas(String(d.totals?.requested || "0"));
    }
  }
  let running = opening;
  let ifApproved = opening;
  const rows = weeks.map((w) => {
    running += w.inflow - w.outflow - w.tax;
    ifApproved += w.inflow - w.outflow - w.tax - w.pipeline;
    return { start: w.start, end: w.end, inflow: fromPesewas(w.inflow), outflow: fromPesewas(w.outflow), tax: fromPesewas(w.tax), pipeline: fromPesewas(w.pipeline), closing: fromPesewas(running), closingIfApproved: fromPesewas(ifApproved) };
  });
  const lowest = rows.reduce((lo, r) => (Number(r.closingIfApproved) < Number(lo.closingIfApproved) ? r : lo), rows[0]);
  return {
    scope,
    today,
    position,
    opening: fromPesewas(opening),
    overdueIncluded: fromPesewas(overdue),
    weeks: rows,
    lowest: { week: lowest.start, amount: lowest.closingIfApproved },
    assumptions: "Clients pay on the due date (overdue amounts are counted in the first week). Authorised requests are paid on the date needed. Taxes owed are paid when due. Requests still being approved are shown separately.",
  };
}

// Bank and MoMo accounts, statement import, and reconciliation.
//
// - Accounts belong to a legal company. Its balance is the opening balance plus every line
//   imported from statements.
// - Importing the same statement twice adds nothing: each line has a fingerprint (date, amount,
//   reference, description, and how many identical lines came before it in the file).
// - Each line is matched to a receipt (money in), a paid expenditure request (money out), or
//   marked as something else with a note (bank charges, transfers between accounts). A receipt
//   or a request can be matched to one line only.
import { InvoiceError, guessMapping, parseCsv, readStatement, type StatementMapping } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { assertOpen } from "./ledger";
import { companyUnits, paidExpenses } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

const MATCH_WINDOW_DAYS = 10;
const MAX_CSV = 3_000_000;

interface AccountRow {
  id: string;
  entity_id: string;
  kind: "bank" | "momo" | "cash";
  name: string;
  provider: string;
  number: string;
  opening_on: string;
  opening_pesewas: number;
  active: number;
}

interface LineRow {
  id: string;
  account_id: string;
  on_date: string;
  description: string;
  reference: string;
  amount_pesewas: number;
  match_kind: "receipt" | "expense" | "other" | null;
  match_id: string | null;
  match_note: string;
  matched_by: string | null;
  matched_at: string | null;
}

async function account(env: Env, tree: Tree, unitId: string, id: string): Promise<AccountRow> {
  const { legalId } = companyUnits(tree, unitId);
  const row = await env.DB.prepare("SELECT * FROM bank_accounts WHERE id = ? AND entity_id = ?").bind(id, legalId).first<AccountRow>();
  if (!row) throw new InvoiceError("No such account", 404);
  return row;
}

export async function listAccounts(env: Env, tree: Tree, unitId: string) {
  const { legalId } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare(
    `SELECT a.*, COALESCE(SUM(l.amount_pesewas), 0) AS moved, COUNT(l.id) AS line_count,
            SUM(CASE WHEN l.id IS NOT NULL AND l.match_kind IS NULL THEN 1 ELSE 0 END) AS unmatched, MAX(l.on_date) AS last_on
       FROM bank_accounts a LEFT JOIN bank_lines l ON l.account_id = a.id
      WHERE a.entity_id = ? GROUP BY a.id ORDER BY a.active DESC, a.kind, a.name`,
  )
    .bind(legalId)
    .all<AccountRow & { moved: number; line_count: number; unmatched: number; last_on: string | null }>();
  const accounts = results.map((a) => ({
    id: a.id,
    kind: a.kind,
    name: a.name,
    provider: a.provider,
    number: a.number,
    openingOn: a.opening_on,
    opening: fromPesewas(a.opening_pesewas),
    balance: fromPesewas(a.opening_pesewas + a.moved),
    lines: a.line_count,
    unmatched: a.unmatched || 0,
    lastOn: a.last_on,
    active: Boolean(a.active),
  }));
  const total = results.filter((a) => a.active).reduce((s, a) => s + a.opening_pesewas + a.moved, 0);
  return { accounts, total: fromPesewas(total), company: tree.get(legalId).legalName || tree.get(legalId).name };
}

function cleanAccount(body: Record<string, unknown>) {
  const kind = String(body.kind || "bank");
  if (!["bank", "momo", "cash"].includes(kind)) throw new InvoiceError("Choose bank, MoMo or cash");
  const name = String(body.name || "").trim();
  if (!name || name.length > 80) throw new InvoiceError("Give the account a short name, e.g. Sample Bank current");
  const provider = String(body.provider || "").trim().slice(0, 80);
  const number = String(body.number || "").trim().slice(0, 40);
  const openingOn = String(body.openingOn || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(openingOn)) throw new InvoiceError("Enter the date of the opening balance");
  const opening = String(body.opening ?? "0").replaceAll(",", "").trim() || "0";
  if (!/^-?\d+(\.\d{1,2})?$/.test(opening)) throw new InvoiceError("Enter the opening balance as a number, e.g. 12500.00");
  return { kind, name, provider, number, openingOn, openingPesewas: toPesewas(opening) };
}

export async function saveAccount(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string, id = "") {
  const { legalId } = companyUnits(tree, unitId);
  const a = cleanAccount(body);
  await assertOpen(env, legalId, a.openingOn, "The opening balance");
  if (id) {
    const before = await account(env, tree, unitId, id);
    if (before.opening_on !== a.openingOn || before.opening_pesewas !== a.openingPesewas) await assertOpen(env, legalId, before.opening_on, "The old opening balance");
    await env.DB.prepare("UPDATE bank_accounts SET kind = ?, name = ?, provider = ?, number = ?, opening_on = ?, opening_pesewas = ?, active = ? WHERE id = ?")
      .bind(a.kind, a.name, a.provider, a.number, a.openingOn, a.openingPesewas, body.active === false ? 0 : 1, id)
      .run();
  } else {
    id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO bank_accounts (id, entity_id, kind, name, provider, number, opening_on, opening_pesewas, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(id, legalId, a.kind, a.name, a.provider, a.number, a.openingOn, a.openingPesewas, by, nowIso())
      .run();
  }
  return (await listAccounts(env, tree, unitId)).accounts.find((x) => x.id === id)!;
}

function cleanMapping(raw: unknown, columns: number): StatementMapping {
  const m = (raw || {}) as Record<string, unknown>;
  const col = (v: unknown) => {
    if (v === undefined || v === null || v === "") return undefined;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n >= columns) throw new InvoiceError("A chosen column is not in the file");
    return n;
  };
  const mapping: StatementMapping = {
    date: col(m.date) ?? 0,
    description: col(m.description) ?? 1,
    reference: col(m.reference),
    amount: col(m.amount),
    debit: col(m.debit),
    credit: col(m.credit),
    dateFormat: m.dateFormat === "mdy" || m.dateFormat === "ymd" ? m.dateFormat : "dmy",
    skip: Math.max(0, Math.min(50, Number(m.skip) || 0)),
  };
  if (mapping.amount === undefined && (mapping.debit === undefined || mapping.credit === undefined)) throw new InvoiceError("Choose one amount column, or both the money-out and money-in columns");
  return mapping;
}

/**
 * Read a statement. Without `mapping`, nothing is saved: the answer is the first rows and a
 * guessed mapping to confirm. With it, new lines are added and repeats left out.
 */
export async function importStatement(env: Env, tree: Tree, unitId: string, accountId: string, body: Record<string, unknown>, by: string) {
  const acct = await account(env, tree, unitId, accountId);
  const csv = String(body.csv || "");
  if (!csv.trim()) throw new InvoiceError("Choose the statement file (CSV)");
  if (csv.length > MAX_CSV) throw new InvoiceError("That statement is too large. Export a shorter period.", 413);
  const rows = parseCsv(csv);
  const columns = Math.max(0, ...rows.slice(0, 50).map((r) => r.length));
  if (!body.mapping) {
    const mapping = guessMapping(rows);
    const { lines, skipped } = readStatement(rows, mapping);
    return { preview: rows.slice(0, 12), columns, mapping, sample: lines.slice(0, 8), count: lines.length, skipped };
  }
  const mapping = cleanMapping(body.mapping, columns);
  const { lines, skipped } = readStatement(rows, mapping);
  if (!lines.length) throw new InvoiceError("No transactions were found with those columns. Check the date and amount columns.");
  const seen = new Map<string, number>();
  const importId = crypto.randomUUID();
  const now = nowIso();
  const statements = lines.map((l) => {
    const key = `${l.date}|${l.amount}|${l.reference}|${l.description}`.toLowerCase();
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return env.DB.prepare(
      "INSERT INTO bank_lines (id, account_id, entity_id, on_date, description, reference, amount_pesewas, fingerprint, import_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, fingerprint) DO NOTHING",
    ).bind(crypto.randomUUID(), acct.id, acct.entity_id, l.date, l.description, l.reference, toPesewas(l.amount), `${key}#${n}`, importId, now);
  });
  let added = 0;
  for (let i = 0; i < statements.length; i += 100) {
    const results = await env.DB.batch(statements.slice(i, i + 100));
    added += results.reduce((a, r) => a + (r.meta.changes || 0), 0);
  }
  const dates = lines.map((l) => l.date).sort();
  const duplicates = lines.length - added;
  await env.DB.prepare("INSERT INTO bank_imports (id, account_id, file_name, added, duplicates, skipped, first_on, last_on, imported_by, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(importId, acct.id, String(body.fileName || "").slice(0, 120), added, duplicates, skipped, dates[0], dates[dates.length - 1], by, now)
    .run();
  const auto = await autoMatch(env, tree, unitId, acct.id, by);
  return { added, duplicates, skipped, from: dates[0], to: dates[dates.length - 1], matched: auto.matched, matchedExpenses: auto.expenses };
}

interface Candidate {
  kind: "receipt" | "expense";
  id: string;
  date: string;
  amount: string;
  label: string;
}

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

/** Receipts and paid requests of the company not matched to any line yet, between two dates. */
async function openItems(env: Env, tree: Tree, unitId: string, from: string, to: string): Promise<Candidate[]> {
  const { unitIds } = companyUnits(tree, unitId);
  const marks = unitIds.map(() => "?").join(",");
  const { results: receipts } = await env.DB.prepare(
    `SELECT r.id, r.received_on, COALESCE(r.ghs_pesewas, r.amount_pesewas) AS amount_pesewas, r.method, r.reference, i.number, i.data FROM receipts r JOIN invoices i ON i.id = r.invoice_id
      WHERE r.entity_id IN (${marks}) AND r.reversed_at IS NULL AND r.received_on BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM bank_lines b WHERE b.match_kind = 'receipt' AND b.match_id = r.id)`,
  )
    .bind(...unitIds, from, to)
    .all<{ id: string; received_on: string; amount_pesewas: number; method: string; reference: string; number: string | null; data: string }>();
  const { results: matchedExpenses } = await env.DB.prepare("SELECT match_id FROM bank_lines WHERE match_kind = 'expense' AND entity_id = ?").bind(companyUnits(tree, unitId).legalId).all<{ match_id: string }>();
  const taken = new Set(matchedExpenses.map((m) => m.match_id));
  const expenses = (await paidExpenses(env, tree, unitId, from, to)).filter((e) => !taken.has(e.id));
  return [
    ...receipts.map((r) => {
      const client = (() => { try { return JSON.parse(r.data).client?.name || ""; } catch { return ""; } })();
      return { kind: "receipt" as const, id: r.id, date: r.received_on, amount: fromPesewas(r.amount_pesewas), label: `${r.number || "Invoice"} · ${client}${r.reference ? ` · ${r.reference}` : ""}` };
    }),
    ...expenses.map((e) => ({ kind: "expense" as const, id: e.id, date: e.paidOn, amount: `-${e.net}`, label: `${e.number} · ${e.payee}${e.withheld !== "0.00" ? " (after withholding)" : ""}` })),
  ];
}

function suggestionsFor(line: { on_date: string; amount_pesewas: number }, items: Candidate[]): Candidate[] {
  return items
    .filter((c) => toPesewas(c.amount) === line.amount_pesewas && daysApart(c.date, line.on_date) <= MATCH_WINDOW_DAYS)
    .sort((a, b) => daysApart(a.date, line.on_date) - daysApart(b.date, line.on_date))
    .slice(0, 5);
}

export async function listLines(env: Env, tree: Tree, unitId: string, accountId: string, opts: { show?: string; from?: string; to?: string }) {
  const acct = await account(env, tree, unitId, accountId);
  const where = ["account_id = ?"];
  const binds: unknown[] = [acct.id];
  if (opts.show === "unmatched") where.push("match_kind IS NULL");
  if (opts.from && /^\d{4}-\d{2}-\d{2}$/.test(opts.from)) {
    where.push("on_date >= ?");
    binds.push(opts.from);
  }
  if (opts.to && /^\d{4}-\d{2}-\d{2}$/.test(opts.to)) {
    where.push("on_date <= ?");
    binds.push(opts.to);
  }
  const { results } = await env.DB.prepare(`SELECT * FROM bank_lines WHERE ${where.join(" AND ")} ORDER BY on_date DESC, created_at DESC LIMIT 1000`).bind(...binds).all<LineRow>();
  const unmatched = results.filter((l) => !l.match_kind);
  const dates = unmatched.map((l) => l.on_date).sort();
  const items = dates.length ? await openItems(env, tree, unitId, shift(dates[0], -MATCH_WINDOW_DAYS), shift(dates[dates.length - 1], MATCH_WINDOW_DAYS)) : [];
  const labels = await matchedLabels(env, results.filter((l) => l.match_kind === "receipt" || l.match_kind === "expense"));
  return {
    account: { id: acct.id, name: acct.name },
    lines: results.map((l) => ({
      id: l.id,
      date: l.on_date,
      description: l.description,
      reference: l.reference,
      amount: fromPesewas(l.amount_pesewas),
      match: l.match_kind ? { kind: l.match_kind, id: l.match_id, note: l.match_note, label: labels.get(`${l.match_kind}:${l.match_id}`) || l.match_note, by: l.matched_by, at: l.matched_at } : null,
      suggestions: l.match_kind ? [] : suggestionsFor(l, items),
    })),
    open: items,
  };
}

async function matchedLabels(env: Env, lines: LineRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const receiptIds = lines.filter((l) => l.match_kind === "receipt").map((l) => l.match_id!);
  const expenseIds = lines.filter((l) => l.match_kind === "expense").map((l) => l.match_id!);
  if (receiptIds.length) {
    const { results } = await env.DB.prepare(`SELECT r.id, i.number FROM receipts r JOIN invoices i ON i.id = r.invoice_id WHERE r.id IN (${receiptIds.map(() => "?").join(",")})`)
      .bind(...receiptIds)
      .all<{ id: string; number: string | null }>();
    for (const r of results) out.set(`receipt:${r.id}`, `Payment on ${r.number || "an invoice"}`);
  }
  if (expenseIds.length) {
    const { results } = await env.DB.prepare(`SELECT id, number FROM expenditures WHERE id IN (${expenseIds.map(() => "?").join(",")})`)
      .bind(...expenseIds)
      .all<{ id: string; number: string | null }>();
    for (const r of results) out.set(`expense:${r.id}`, `Paid ${r.number || "request"}`);
  }
  return out;
}

async function lineOf(env: Env, tree: Tree, unitId: string, lineId: string): Promise<LineRow> {
  const { legalId } = companyUnits(tree, unitId);
  const row = await env.DB.prepare("SELECT * FROM bank_lines WHERE id = ? AND entity_id = ?").bind(lineId, legalId).first<LineRow>();
  if (!row) throw new InvoiceError("No such statement line", 404);
  return row;
}

/** Match a line. The receipt or request must be the company's, unmatched, and for the same amount. */
export async function matchLine(env: Env, tree: Tree, unitId: string, lineId: string, body: Record<string, unknown>, by: string) {
  const line = await lineOf(env, tree, unitId, lineId);
  if (line.match_kind) throw new InvoiceError("This line is already matched. Undo that first.", 409);
  const { legalId } = companyUnits(tree, unitId);
  await assertOpen(env, legalId, line.on_date, "This statement line");
  const kind = String(body.kind || "");
  const note = String(body.note || "").trim().slice(0, 200);
  if (kind === "other") {
    if (!note) throw new InvoiceError("Say what this line is, e.g. bank charges or a transfer to the MoMo account");
  } else if (kind === "receipt" || kind === "expense") {
    const id = String(body.id || "");
    const items = await openItems(env, tree, unitId, "0000-01-01", "9999-12-31");
    const item = items.find((c) => c.kind === kind && c.id === id);
    if (!item) throw new InvoiceError("That payment is not open on this company, or is already matched", 409);
    if (toPesewas(item.amount) !== line.amount_pesewas) throw new InvoiceError(`The amounts differ (${fromPesewas(line.amount_pesewas)} on the statement, ${item.amount} in Centra)`, 409);
    await assertOpen(env, legalId, item.date, "That payment");
  } else throw new InvoiceError("Match it to a receipt, a paid request, or mark it as something else");
  const r = await env.DB.prepare("UPDATE bank_lines SET match_kind = ?, match_id = ?, match_note = ?, matched_by = ?, matched_at = ? WHERE id = ? AND match_kind IS NULL")
    .bind(kind, kind === "other" ? null : String(body.id), note, by, nowIso(), lineId)
    .run();
  if (!r.meta.changes) throw new InvoiceError("Someone else matched this line. Reload.", 409);
  return { id: lineId, kind, matchId: kind === "other" ? null : String(body.id) };
}

export async function unmatchLine(env: Env, tree: Tree, unitId: string, lineId: string) {
  const line = await lineOf(env, tree, unitId, lineId);
  if (!line.match_kind) throw new InvoiceError("This line is not matched", 409);
  await assertOpen(env, companyUnits(tree, unitId).legalId, line.on_date, "This statement line");
  await env.DB.prepare("UPDATE bank_lines SET match_kind = NULL, match_id = NULL, match_note = '', matched_by = NULL, matched_at = NULL WHERE id = ?").bind(lineId).run();
  return { id: lineId, previous: { kind: line.match_kind, id: line.match_id } };
}

/** Match every line that has exactly one candidate, where that candidate fits no other line. */
export async function autoMatch(env: Env, tree: Tree, unitId: string, accountId: string, by: string) {
  const { lines } = await listLines(env, tree, unitId, accountId, { show: "unmatched" });
  const claims = new Map<string, number>();
  for (const l of lines) for (const s of l.suggestions) claims.set(`${s.kind}:${s.id}`, (claims.get(`${s.kind}:${s.id}`) || 0) + 1);
  let matched = 0;
  const expenses: string[] = [];
  for (const l of lines) {
    if (l.suggestions.length !== 1) continue;
    const s = l.suggestions[0];
    if (claims.get(`${s.kind}:${s.id}`) !== 1) continue;
    const done = await matchLine(env, tree, unitId, l.id, { kind: s.kind, id: s.id }, by).catch(() => null);
    if (!done) continue;
    matched++;
    if (s.kind === "expense") expenses.push(s.id);
  }
  return { matched, expenses };
}

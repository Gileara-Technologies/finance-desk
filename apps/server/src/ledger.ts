// The books: a double-entry ledger for each legal company, posted from the register.
//
// Entries are not typed in. Each one is worked out from a record Centra already keeps:
//   - an issued invoice:   Dr Trade receivables (total) / Cr Sales, Cr VAT, NHIL and GETFund
//   - a payment received:  Dr the bank account it was matched to (or "not yet reconciled") / Cr Trade receivables
//   - a paid request:      Dr the expense (net of input VAT), Dr Input VAT / Cr bank (amount sent), Cr Withholding payable
//   - a VAT payment:       Dr VAT, NHIL and GETFund / Cr bank not yet reconciled
//   - a bank line marked "other": the bank account / Bank items to classify
//   - an account's opening balance: the bank account / Opening balances
//   - a manual journal, for what the register cannot know.
// Void invoices and reversed payments are left out. Closing a month freezes every record dated
// in it, so the books for a closed month never change.
import { Dec, InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { companyUnits, paidExpenses } from "./payables";
import { creditsInGhs } from "./credits";
import { ghsTotalsOf, pesewasAt, rateOf } from "./currency";
import { pettyEntries } from "./petty";
import { fromPesewas, settledPesewas, toPesewas } from "./receipts";
import { atLeast, type Role, type Tree } from "./units";

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export interface Account {
  code: string;
  name: string;
  type: AccountType;
  /** The line on the financial statements it rolls up to. */
  line: string;
  /** Bank and cash accounts are made from the company's accounts on the Bank page. */
  bank?: boolean;
}

export const CHART: Account[] = [
  { code: "1090", name: "Cash and bank not yet reconciled", type: "asset", line: "Cash and bank" },
  { code: "1095", name: "Petty cash", type: "asset", line: "Cash and bank" },
  { code: "1200", name: "Trade receivables", type: "asset", line: "Trade receivables" },
  { code: "1300", name: "Input VAT recoverable", type: "asset", line: "Tax recoverable" },
  { code: "1400", name: "Staff advances", type: "asset", line: "Staff advances" },
  { code: "1500", name: "Property, plant and equipment", type: "asset", line: "Property, plant and equipment" },
  { code: "1590", name: "Accumulated depreciation", type: "asset", line: "Property, plant and equipment" },
  { code: "1600", name: "Prepayments", type: "asset", line: "Prepayments" },
  { code: "2000", name: "Trade payables and accruals", type: "liability", line: "Payables and accruals" },
  { code: "2100", name: "VAT, NHIL and GETFund payable", type: "liability", line: "Taxes payable" },
  { code: "2150", name: "Withholding tax payable", type: "liability", line: "Taxes payable" },
  { code: "2160", name: "PAYE payable", type: "liability", line: "Taxes payable" },
  { code: "2170", name: "SSNIT Tier 1 payable", type: "liability", line: "Payroll liabilities" },
  { code: "2175", name: "Tier 2 pension payable", type: "liability", line: "Payroll liabilities" },
  { code: "2180", name: "Net salaries payable", type: "liability", line: "Payroll liabilities" },
  { code: "2190", name: "Other payroll deductions payable", type: "liability", line: "Payroll liabilities" },
  { code: "2200", name: "Loans", type: "liability", line: "Loans" },
  { code: "2900", name: "Intercompany balances", type: "liability", line: "Intercompany balances" },
  { code: "3000", name: "Capital and opening balances", type: "equity", line: "Capital and opening balances" },
  { code: "3100", name: "Retained earnings brought forward", type: "equity", line: "Retained earnings" },
  { code: "4000", name: "Sales", type: "income", line: "Revenue" },
  { code: "4900", name: "Other income", type: "income", line: "Other income" },
  { code: "4950", name: "Exchange gains and losses", type: "income", line: "Other income" },
  { code: "5100", name: "Staff allowances", type: "expense", line: "Staff costs" },
  { code: "5200", name: "Salaries and wages", type: "expense", line: "Staff costs" },
  { code: "5210", name: "Employer SSNIT", type: "expense", line: "Staff costs" },
  { code: "5300", name: "Reimbursed expenses", type: "expense", line: "Operating expenses" },
  { code: "5400", name: "Operating expenses", type: "expense", line: "Operating expenses" },
  { code: "5800", name: "Depreciation", type: "expense", line: "Depreciation" },
  { code: "5900", name: "Other expenses", type: "expense", line: "Operating expenses" },
  { code: "5950", name: "Payment processing fees", type: "expense", line: "Operating expenses" },
  { code: "7900", name: "Bank items to classify", type: "expense", line: "Bank items to classify" },
];

/** Where a paid expenditure request is posted, by its first transaction type. */
const EXPENSE_ACCOUNT: Record<string, string> = { allowance: "5100", advance: "1400", reimbursement: "5300", operational: "5400", other: "5900" };

export interface Posting {
  code: string;
  debit: number;
  credit: number;
}

export interface Entry {
  id: string;
  date: string;
  kind: "invoice" | "receipt" | "credit" | "expense" | "vat" | "wht" | "petty" | "bank" | "opening" | "journal" | "elimination";
  ref: string;
  memo: string;
  unitId: string | null;
  postings: Posting[];
}

interface BankAccountRow {
  id: string;
  name: string;
  opening_on: string;
  opening_pesewas: number;
}

/** The company's chart: the fixed accounts plus one per bank, MoMo or cash account (1010, 1011…). */
export async function chartFor(env: Env, legalId: string): Promise<{ accounts: Account[]; bankCode: Map<string, string> }> {
  const { results } = await env.DB.prepare("SELECT id, name, opening_on, opening_pesewas FROM bank_accounts WHERE entity_id = ? ORDER BY created_at, id").bind(legalId).all<BankAccountRow>();
  const bankCode = new Map<string, string>();
  const banks: Account[] = results.slice(0, 80).map((b, i) => {
    const code = String(1010 + i);
    bankCode.set(b.id, code);
    return { code, name: b.name, type: "asset", line: "Cash and bank", bank: true };
  });
  return { accounts: [...banks, ...CHART].sort((a, b) => a.code.localeCompare(b.code)), bankCode };
}

const p = (v: unknown) => toPesewas(String(v || "0"));

/** Every entry for a legal company up to and including `to`. */
export async function entriesFor(env: Env, tree: Tree, legalId: string, to = "9999-12-31"): Promise<{ entries: Entry[]; accounts: Account[] }> {
  const { unitIds } = companyUnits(tree, legalId);
  const marks = unitIds.map(() => "?").join(",");
  // All the reads below are independent — they depend only on this company, not on each
  // other's rows — so start them together and let them run concurrently. Each is awaited
  // where its rows are used; the entries are sorted at the end, so fetch order does not matter.
  // D1 is single-region, so overlapping the round trips is the win for a report far from it.
  const chartP = chartFor(env, legalId);
  const linesP = env.DB.prepare("SELECT id, account_id, on_date, description, amount_pesewas, match_kind, match_id, match_note FROM bank_lines WHERE entity_id = ? AND match_kind IS NOT NULL").bind(legalId).all<{ id: string; account_id: string; on_date: string; description: string; amount_pesewas: number; match_kind: string; match_id: string | null; match_note: string }>();
  const banksP = env.DB.prepare("SELECT id, name, opening_on, opening_pesewas FROM bank_accounts WHERE entity_id = ?").bind(legalId).all<BankAccountRow>();
  const invoicesP = env.DB.prepare(`SELECT id, entity_id, number, data FROM invoices WHERE status IN ('issued', 'paid') AND entity_id IN (${marks})`).bind(...unitIds).all<{ id: string; entity_id: string; number: string | null; data: string }>();
  const receiptsP = env.DB.prepare(`SELECT id, entity_id, invoice_id, received_on, amount_pesewas, method, reference, ghs_pesewas FROM receipts WHERE reversed_at IS NULL AND entity_id IN (${marks}) AND received_on <= ?`).bind(...unitIds, to).all<{ id: string; entity_id: string; invoice_id: string; received_on: string; amount_pesewas: number; method: string; reference: string; ghs_pesewas: number | null }>();
  const feeP = env.DB.prepare(`SELECT receipt_id, fee_pesewas FROM payment_attempts WHERE status = 'paid' AND fee_pesewas > 0 AND receipt_id IS NOT NULL AND refund_status = '' AND entity_id IN (${marks})`).bind(...unitIds).all<{ receipt_id: string; fee_pesewas: number }>();
  const creditsP = creditsInGhs(env, unitIds, to);
  const whtP = env.DB.prepare("SELECT id, month, paid_on, amount_pesewas, reference FROM wht_remittances WHERE entity_id = ? AND paid_on <= ?").bind(legalId, to).all<{ id: string; month: string; paid_on: string; amount_pesewas: number; reference: string }>();
  const expensesP = paidExpenses(env, tree, legalId, "0000-01-01", to);
  const vatP = env.DB.prepare("SELECT id, paid_on, amount, reference FROM vat_remittances WHERE entity_id = ? AND paid_on <= ?").bind(legalId, to).all<{ id: string; paid_on: string; amount: string; reference: string }>();
  const pettyP = pettyEntries(env, legalId, to);
  const journalsP = env.DB.prepare("SELECT id, number, on_date, memo, lines FROM journals WHERE entity_id = ? AND on_date <= ?").bind(legalId, to).all<{ id: string; number: string; on_date: string; memo: string; lines: string }>();

  const { accounts, bankCode } = await chartP;
  const entries: Entry[] = [];

  // Which bank account each receipt and request was matched to on a statement.
  const { results: lines } = await linesP;
  const matchedTo = new Map<string, string>();
  for (const l of lines) {
    if (l.match_id) matchedTo.set(`${l.match_kind}:${l.match_id}`, bankCode.get(l.account_id) || "1090");
    else if (l.match_kind === "other" && l.on_date <= to) {
      const bank = bankCode.get(l.account_id) || "1090";
      const amount = Math.abs(l.amount_pesewas);
      const inflow = l.amount_pesewas > 0;
      entries.push({
        id: `bank:${l.id}`, date: l.on_date, kind: "bank", ref: l.description.slice(0, 40), memo: l.match_note || l.description, unitId: null,
        postings: inflow ? [{ code: bank, debit: amount, credit: 0 }, { code: "7900", debit: 0, credit: amount }] : [{ code: "7900", debit: amount, credit: 0 }, { code: bank, debit: 0, credit: amount }],
      });
    }
  }

  // Opening balances of bank accounts.
  const { results: banks } = await banksP;
  for (const b of banks) {
    if (!b.opening_pesewas || b.opening_on > to) continue;
    const code = bankCode.get(b.id)!;
    const amount = Math.abs(b.opening_pesewas);
    entries.push({
      id: `opening:${b.id}`, date: b.opening_on, kind: "opening", ref: b.name, memo: `Opening balance of ${b.name}`, unitId: null,
      postings: b.opening_pesewas > 0 ? [{ code, debit: amount, credit: 0 }, { code: "3000", debit: 0, credit: amount }] : [{ code: "3000", debit: amount, credit: 0 }, { code, debit: 0, credit: amount }],
    });
  }

  // Issued invoices and the payments received on them.
  const { results: invoices } = await invoicesP;
  const invoiceInfo = new Map<string, { number: string; client: string; rate: string; currency: string }>();
  for (const r of invoices) {
    const d = JSON.parse(r.data);
    const date = String(d.issuedOn || "");
    invoiceInfo.set(r.id, { number: r.number || "", client: d.client?.name || "", rate: rateOf(d), currency: d.currency || "GHS" });
    if (!date || date > to) continue;
    const t = ghsTotalsOf(d);
    const gross = p(t.gross);
    const tax = p(t.nhil) + p(t.getfund) + p(t.vat);
    const postings: Posting[] = [{ code: "1200", debit: gross, credit: 0 }, { code: "4000", debit: 0, credit: gross - tax }];
    if (tax) postings.push({ code: "2100", debit: 0, credit: tax });
    entries.push({ id: `invoice:${r.id}`, date, kind: "invoice", ref: r.number || "", memo: `Invoice to ${d.client?.name || "a client"}`, unitId: r.entity_id, postings });
  }
  const { results: receipts } = await receiptsP;
  // Paystack keeps its fee from each online payment: a cost, and less in the bank.
  const { results: feeRows } = await feeP;
  const feeOf = new Map(feeRows.map((f) => [f.receipt_id, f.fee_pesewas]));
  for (const r of receipts) {
    const info = invoiceInfo.get(r.invoice_id);
    if (!info) continue;
    const bank = matchedTo.get(`receipt:${r.id}`) || "1090";
    // A foreign-currency payment clears the receivable at the invoice's rate; the cedis that
    // actually arrived differ by the exchange gain or loss.
    const cleared = pesewasAt(r.amount_pesewas, info.rate);
    const arrived = r.ghs_pesewas ?? cleared;
    const postings: Posting[] = [{ code: bank, debit: arrived, credit: 0 }, { code: "1200", debit: 0, credit: cleared }];
    if (arrived > cleared) postings.push({ code: "4950", debit: 0, credit: arrived - cleared });
    if (arrived < cleared) postings.push({ code: "4950", debit: cleared - arrived, credit: 0 });
    entries.push({
      id: `receipt:${r.id}`, date: r.received_on, kind: "receipt", ref: info.number, memo: `Payment from ${info.client}${r.reference ? ` (${r.reference})` : ""}${info.currency !== "GHS" ? ` in ${info.currency}` : ""}`, unitId: r.entity_id,
      postings,
    });
    const fee = feeOf.get(r.id) || 0;
    if (fee > 0) {
      entries.push({ id: `fee:${r.id}`, date: r.received_on, kind: "receipt", ref: info.number, memo: `Paystack fee on the payment from ${info.client}`, unitId: r.entity_id, postings: [{ code: "5950", debit: fee, credit: 0 }, { code: bank, debit: 0, credit: fee }] });
    }
  }

  // Credit notes: sales and taxes taken back; any refund paid out of cash.
  for (const c of await creditsP) {
    const info = invoiceInfo.get(c.invoice_id);
    if (!info) continue;
    const tax = c.nhil_pesewas + c.getfund_pesewas + c.vat_pesewas;
    const postings: Posting[] = [{ code: "4000", debit: c.amount_pesewas - tax, credit: 0 }];
    if (tax) postings.push({ code: "2100", debit: tax, credit: 0 });
    postings.push({ code: "1200", debit: 0, credit: c.amount_pesewas });
    entries.push({ id: `credit:${c.id}`, date: c.issued_on, kind: "credit", ref: c.number, memo: `Credit note on ${info.number} to ${info.client}: ${c.reason}`, unitId: c.entity_id, postings });
    if (c.refund_pesewas) {
      const bank = matchedTo.get(`refund:${c.id}`) || "1090";
      entries.push({ id: `refund:${c.id}`, date: c.issued_on, kind: "credit", ref: c.number, memo: `Refund to ${info.client}${c.refund_reference ? ` (${c.refund_reference})` : ""}`, unitId: c.entity_id, postings: [{ code: "1200", debit: c.refund_pesewas, credit: 0 }, { code: bank, debit: 0, credit: c.refund_pesewas }] });
    }
  }

  // Withholding tax paid over to the GRA.
  const { results: wht } = await whtP;
  for (const w of wht) {
    const bank = matchedTo.get(`wht:${w.id}`) || "1090";
    entries.push({ id: `wht:${w.id}`, date: w.paid_on, kind: "wht", ref: w.reference, memo: `Withholding tax for ${w.month} paid to the GRA`, unitId: null, postings: [{ code: "2150", debit: w.amount_pesewas, credit: 0 }, { code: bank, debit: 0, credit: w.amount_pesewas }] });
  }

  // Paid expenditure requests.
  for (const e of await expensesP) {
    const gross = p(e.gross);
    const vat = p(e.inputVat);
    const withheld = p(e.withheld);
    const bank = matchedTo.get(`expense:${e.id}`) || "1090";
    const postings: Posting[] = [{ code: EXPENSE_ACCOUNT[e.types[0]] || "5900", debit: gross - vat, credit: 0 }];
    if (vat) postings.push({ code: "1300", debit: vat, credit: 0 });
    postings.push({ code: bank, debit: 0, credit: gross - withheld });
    if (withheld) postings.push({ code: "2150", debit: 0, credit: withheld });
    entries.push({ id: `expense:${e.id}`, date: e.paidOn, kind: "expense", ref: e.number, memo: `Paid ${e.payee}${e.purpose ? `: ${e.purpose}` : ""}`, unitId: e.unitId, postings });
    // A staff advance is accounted for later: what was spent becomes an expense, cash returned goes back.
    e.retirements.forEach((r, i) => {
      if (r.date > to) return;
      const spent = p(r.spent);
      const back = p(r.returned);
      const lines: Posting[] = [];
      if (spent) lines.push({ code: "5400", debit: spent, credit: 0 });
      if (back) lines.push({ code: "1090", debit: back, credit: 0 });
      lines.push({ code: "1400", debit: 0, credit: spent + back });
      entries.push({ id: `retire:${e.id}:${i}`, date: r.date, kind: "expense", ref: e.number, memo: `Advance retired${r.note ? `: ${r.note}` : ""}`, unitId: e.unitId, postings: lines });
    });
  }

  // VAT paid to the GRA.
  const { results: vat } = await vatP;
  for (const v of vat) {
    const amount = p(v.amount);
    entries.push({ id: `vat:${v.id}`, date: v.paid_on, kind: "vat", ref: v.reference, memo: "VAT, NHIL and GETFund paid to the GRA", unitId: null, postings: [{ code: "2100", debit: amount, credit: 0 }, { code: "1090", debit: 0, credit: amount }] });
  }

  // Petty cash boxes.
  for (const e of await pettyP) entries.push({ ...e, kind: "petty", unitId: null });

  // Manual journals.
  const { results: journals } = await journalsP;
  for (const j of journals) {
    const ls = JSON.parse(j.lines) as { code: string; debit: string; credit: string }[];
    entries.push({ id: `journal:${j.id}`, date: j.on_date, kind: "journal", ref: j.number, memo: j.memo, unitId: null, postings: ls.map((l) => ({ code: l.code, debit: p(l.debit), credit: p(l.credit) })) });
  }

  entries.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.ref.localeCompare(b.ref));
  return { entries, accounts };
}

// ---- Reports -------------------------------------------------------------------------

function balances(entries: Entry[], from = "0000-01-01", to = "9999-12-31"): Map<string, { debit: number; credit: number }> {
  const out = new Map<string, { debit: number; credit: number }>();
  for (const e of entries) {
    if (e.date < from || e.date > to) continue;
    for (const pst of e.postings) {
      const b = out.get(pst.code) || { debit: 0, credit: 0 };
      b.debit += pst.debit;
      b.credit += pst.credit;
      out.set(pst.code, b);
    }
  }
  return out;
}

const debitNormal = (t: AccountType) => t === "asset" || t === "expense";

export function trialBalance(entries: Entry[], accounts: Account[], to: string) {
  const b = balances(entries, "0000-01-01", to);
  const rows = accounts
    .filter((a) => b.has(a.code))
    .map((a) => {
      const x = b.get(a.code)!;
      const net = x.debit - x.credit;
      return { code: a.code, name: a.name, type: a.type, debit: fromPesewas(net > 0 ? net : 0), credit: fromPesewas(net < 0 ? -net : 0) };
    });
  const unknown = [...b.keys()].filter((c) => !accounts.some((a) => a.code === c));
  for (const code of unknown) {
    const x = b.get(code)!;
    const net = x.debit - x.credit;
    rows.push({ code, name: "Account not in the chart", type: "asset", debit: fromPesewas(net > 0 ? net : 0), credit: fromPesewas(net < 0 ? -net : 0) });
  }
  const debit = rows.reduce((s, r) => s + toPesewas(r.debit), 0);
  const credit = rows.reduce((s, r) => s + toPesewas(r.credit), 0);
  return { to, rows, totals: { debit: fromPesewas(debit), credit: fromPesewas(credit) }, balanced: debit === credit };
}

function statementLines(b: Map<string, { debit: number; credit: number }>, accounts: Account[], types: AccountType[]) {
  const lines = new Map<string, { line: string; type: AccountType; amount: number; accounts: { code: string; name: string; amount: string }[] }>();
  for (const a of accounts) {
    if (!types.includes(a.type)) continue;
    const x = b.get(a.code);
    if (!x) continue;
    const amount = debitNormal(a.type) ? x.debit - x.credit : x.credit - x.debit;
    if (!amount) continue;
    const l = lines.get(a.line) || { line: a.line, type: a.type, amount: 0, accounts: [] };
    l.amount += amount;
    l.accounts.push({ code: a.code, name: a.name, amount: fromPesewas(amount) });
    lines.set(a.line, l);
  }
  return [...lines.values()];
}

export function profitAndLoss(entries: Entry[], accounts: Account[], from: string, to: string) {
  const b = balances(entries, from, to);
  const income = statementLines(b, accounts, ["income"]);
  const expenses = statementLines(b, accounts, ["expense"]);
  const totalIncome = income.reduce((s, l) => s + l.amount, 0);
  const totalExpenses = expenses.reduce((s, l) => s + l.amount, 0);
  const shape = (ls: typeof income) => ls.map((l) => ({ line: l.line, amount: fromPesewas(l.amount), accounts: l.accounts }));
  return { from, to, income: shape(income), expenses: shape(expenses), totalIncome: fromPesewas(totalIncome), totalExpenses: fromPesewas(totalExpenses), profit: fromPesewas(totalIncome - totalExpenses) };
}

export function balanceSheet(entries: Entry[], accounts: Account[], at: string) {
  const b = balances(entries, "0000-01-01", at);
  const assets = statementLines(b, accounts, ["asset"]);
  const liabilities = statementLines(b, accounts, ["liability"]);
  const equity = statementLines(b, accounts, ["equity"]);
  const pl = profitAndLoss(entries, accounts, "0000-01-01", at);
  const profit = toPesewas(pl.profit);
  const totalAssets = assets.reduce((s, l) => s + l.amount, 0);
  const totalLiabilities = liabilities.reduce((s, l) => s + l.amount, 0);
  const totalEquity = equity.reduce((s, l) => s + l.amount, 0) + profit;
  const shape = (ls: typeof assets) => ls.map((l) => ({ line: l.line, amount: fromPesewas(l.amount), accounts: l.accounts }));
  return {
    at,
    assets: shape(assets),
    liabilities: shape(liabilities),
    equity: [...shape(equity), { line: "Profit to date", amount: fromPesewas(profit), accounts: [] }],
    totalAssets: fromPesewas(totalAssets),
    totalLiabilities: fromPesewas(totalLiabilities),
    totalEquity: fromPesewas(totalEquity),
    balanced: totalAssets === totalLiabilities + totalEquity,
  };
}

export function accountLedger(entries: Entry[], accounts: Account[], code: string, from: string, to: string) {
  const account = accounts.find((a) => a.code === code);
  if (!account) throw new InvoiceError("That account is not in the chart", 404);
  const sign = debitNormal(account.type) ? 1 : -1;
  let opening = 0;
  const rows: { date: string; kind: string; ref: string; memo: string; debit: string; credit: string; balance: string }[] = [];
  let running = 0;
  for (const e of entries) {
    for (const pst of e.postings) {
      if (pst.code !== code) continue;
      if (e.date < from) {
        opening += sign * (pst.debit - pst.credit);
        continue;
      }
      if (e.date > to) continue;
      if (!rows.length) running = opening;
      running += sign * (pst.debit - pst.credit);
      rows.push({ date: e.date, kind: e.kind, ref: e.ref, memo: e.memo, debit: pst.debit ? fromPesewas(pst.debit) : "", credit: pst.credit ? fromPesewas(pst.credit) : "", balance: fromPesewas(running) });
    }
  }
  return { account, from, to, opening: fromPesewas(opening), closing: fromPesewas(rows.length ? running : opening), rows };
}

// ---- The group, consolidated -----------------------------------------------------------

/** Legal companies where the person has finance (or admin) on the company itself. */
export function financeCompanies(tree: Tree, access: Map<string, Role>): string[] {
  const legal = new Set<string>();
  for (const u of tree.byId.values()) if (u.legalName && u.active && atLeast(access.get(u.id), "finance")) legal.add(tree.legalUnit(u.id).id);
  return [...legal];
}

const tinKey = (t: unknown) => String(t || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * The group's entries: each company's, with bank accounts folded into one cash line, plus
 * eliminations for sales and purchases between group companies (matched by TIN) and for
 * receivables still owed by one group company to another. What does not cancel out is left in
 * Intercompany balances for finance to look into.
 */
export async function groupEntries(env: Env, tree: Tree, companies: string[], to: string) {
  const all: Entry[] = [];
  const tins = new Map<string, string>();
  if (companies.length) {
    // One read for every company's TIN, rather than one per company.
    const { results } = await env.DB.prepare(`SELECT entity_id, data FROM settings WHERE entity_id IN (${companies.map(() => "?").join(",")})`).bind(...companies).all<{ entity_id: string; data: string }>();
    const settingsById = new Map(results.map((r) => [r.entity_id, r.data]));
    for (const id of companies) {
      const data = settingsById.get(id);
      const tin = tinKey(data ? JSON.parse(data).tin : "");
      if (tin) tins.set(tin, id);
    }
  }
  for (const id of companies) {
    const { entries } = await entriesFor(env, tree, id, to);
    const name = tree.get(id).legalName || tree.get(id).name;
    for (const e of entries) all.push({ ...e, id: `${id}:${e.id}`, memo: `${name}: ${e.memo}`, postings: e.postings.map((x) => ({ ...x, code: /^10\d\d$/.test(x.code) ? "1090" : x.code })) });
    const { unitIds } = companyUnits(tree, id);
    const marks = unitIds.map(() => "?").join(",");
    // Sales to another group company.
    const { results: invoices } = await env.DB.prepare(`SELECT id, number, data FROM invoices WHERE status IN ('issued', 'paid') AND entity_id IN (${marks})`).bind(...unitIds).all<{ id: string; number: string | null; data: string }>();
    for (const r of invoices) {
      const d = JSON.parse(r.data);
      const other = tins.get(tinKey(d.client?.tin));
      if (!other || other === id || !d.issuedOn || d.issuedOn > to) continue;
      const t = ghsTotalsOf(d);
      const rate = rateOf(d);
      const cr = await env.DB.prepare("SELECT COALESCE(SUM(taxable_pesewas), 0) AS t FROM credit_notes WHERE invoice_id = ? AND issued_on <= ?").bind(r.id, to).first<{ t: number }>();
      const net = p(t.gross) - p(t.nhil) - p(t.getfund) - p(t.vat) - pesewasAt(Number(cr?.t || 0), rate);
      all.push({ id: `elim-sale:${r.id}`, date: d.issuedOn, kind: "elimination", ref: r.number || "", memo: `Sale between group companies removed (${name} to ${tree.get(other).legalName})`, unitId: null, postings: [{ code: "4000", debit: net, credit: 0 }, { code: "2900", debit: 0, credit: net }] });
      const owed = p(t.gross) - pesewasAt(await settledPesewas(env, r.id, to), rate);
      if (owed > 0) all.push({ id: `elim-owed:${r.id}`, date: to, kind: "elimination", ref: r.number || "", memo: `Amount owed between group companies removed`, unitId: null, postings: [{ code: "2900", debit: owed, credit: 0 }, { code: "1200", debit: 0, credit: owed }] });
    }
    // Purchases from another group company.
    const { results: suppliers } = await env.DB.prepare("SELECT id, tin FROM suppliers WHERE entity_id = ?").bind(id).all<{ id: string; tin: string }>();
    const groupSupplier = new Map(suppliers.filter((s) => tins.has(tinKey(s.tin)) && tins.get(tinKey(s.tin)) !== id).map((s) => [s.id, tins.get(tinKey(s.tin))!]));
    if (groupSupplier.size) {
      for (const e of await paidExpenses(env, tree, id, "0000-01-01", to)) {
        if (!groupSupplier.has(e.supplierId)) continue;
        const net = p(e.gross) - p(e.inputVat);
        all.push({ id: `elim-buy:${e.id}`, date: e.paidOn, kind: "elimination", ref: e.number, memo: `Purchase between group companies removed (${name} from ${tree.get(groupSupplier.get(e.supplierId)!).legalName})`, unitId: null, postings: [{ code: "2900", debit: net, credit: 0 }, { code: EXPENSE_ACCOUNT[e.types[0]] || "5900", debit: 0, credit: net }] });
      }
    }
  }
  all.sort((a, b) => a.date.localeCompare(b.date));
  return { entries: all, accounts: CHART };
}

// ---- Manual journals -------------------------------------------------------------------

export async function listJournals(env: Env, legalId: string) {
  const { results } = await env.DB.prepare("SELECT id, number, on_date, memo, lines, reverses, reversed_by, created_by, created_at FROM journals WHERE entity_id = ? ORDER BY on_date DESC, number DESC LIMIT 300")
    .bind(legalId)
    .all<{ id: string; number: string; on_date: string; memo: string; lines: string; reverses: string | null; reversed_by: string | null; created_by: string; created_at: string }>();
  return { journals: results.map((j) => ({ id: j.id, number: j.number, date: j.on_date, memo: j.memo, lines: JSON.parse(j.lines), reverses: j.reverses, reversedBy: j.reversed_by, createdBy: j.created_by, createdAt: j.created_at })) };
}

export async function addJournal(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string, reverses: string | null = null) {
  const { legalId } = companyUnits(tree, unitId);
  const date = String(body.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new InvoiceError("Enter the journal date");
  await assertOpen(env, legalId, date, "A journal");
  const memo = String(body.memo || "").trim();
  if (!memo || memo.length > 200) throw new InvoiceError("Say what the journal is for, in up to 200 characters");
  const { accounts } = await chartFor(env, legalId);
  const raw = Array.isArray(body.lines) ? body.lines : [];
  const lines = raw.map((x, i) => {
    const l = (x || {}) as Record<string, unknown>;
    const code = String(l.code || "");
    if (!accounts.some((a) => a.code === code)) throw new InvoiceError(`Line ${i + 1}: choose an account from the chart`);
    if (code === "2900") throw new InvoiceError("Intercompany balances are worked out for the group view; post to a real account instead");
    const read = (v: unknown) => {
      const t = String(v ?? "").replaceAll(",", "").trim();
      if (!t) return 0;
      const d = Dec.parse(t);
      if (!d || d.cmp(Dec.zero()) < 0) throw new InvoiceError(`Line ${i + 1}: amounts must be numbers of zero or more`);
      return toPesewas(d);
    };
    const debit = read(l.debit);
    const credit = read(l.credit);
    if ((debit && credit) || (!debit && !credit)) throw new InvoiceError(`Line ${i + 1}: enter either a debit or a credit`);
    return { code, debit: fromPesewas(debit), credit: fromPesewas(credit), note: String(l.note || "").slice(0, 120) };
  });
  if (lines.length < 2 || lines.length > 30) throw new InvoiceError("A journal has between 2 and 30 lines");
  const dr = lines.reduce((s, l) => s + toPesewas(l.debit), 0);
  const cr = lines.reduce((s, l) => s + toPesewas(l.credit), 0);
  if (dr !== cr) throw new InvoiceError(`Debits (${fromPesewas(dr)}) and credits (${fromPesewas(cr)}) must be equal`);
  const year = date.slice(0, 4);
  const id = crypto.randomUUID();
  const prefix = tree.get(legalId).prefix;
  // Numbered per company and year, in the same statement, so two journals never share a number.
  await env.DB.prepare(
    `INSERT INTO journals (id, entity_id, number, on_date, memo, lines, reverses, created_by, created_at)
     VALUES (?1, ?2, 'JNL-' || ?3 || '-' || ?4 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM journals WHERE entity_id = ?2 AND substr(on_date, 1, 4) = ?4)), ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(id, legalId, prefix, year, date, memo, JSON.stringify(lines), reverses, by, nowIso())
    .run();
  const row = await env.DB.prepare("SELECT number FROM journals WHERE id = ?").bind(id).first<{ number: string }>();
  return { id, number: row!.number, date, memo, lines };
}

export async function reverseJournal(env: Env, tree: Tree, unitId: string, id: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const j = await env.DB.prepare("SELECT id, number, memo, lines, reverses, reversed_by FROM journals WHERE id = ? AND entity_id = ?").bind(id, legalId).first<{ id: string; number: string; memo: string; lines: string; reverses: string | null; reversed_by: string | null }>();
  if (!j) throw new InvoiceError("No such journal", 404);
  if (j.reversed_by) throw new InvoiceError("This journal is already reversed", 409);
  if (j.reverses) throw new InvoiceError("This journal is itself a reversal", 409);
  const owned = await env.DB.prepare("SELECT 1 FROM fixed_assets WHERE journal_id = ?1 OR disposal_journal_id = ?1 UNION SELECT 1 FROM asset_runs WHERE journal_id = ?1").bind(id).first();
  if (owned) throw new InvoiceError("This journal belongs to the fixed asset register. Change the asset there instead.", 409);
  const payroll = await env.DB.prepare("SELECT 1 FROM payroll_runs WHERE journal_id = ?1 OR reversed_journal_id = ?1 UNION SELECT 1 FROM statutory_payments WHERE journal_id = ?1").bind(id).first();
  if (payroll) throw new InvoiceError("This journal belongs to a payroll. Reverse the payroll under Payroll instead.", 409);
  const adjusted = await env.DB.prepare("SELECT 1 FROM adjustment_posts WHERE journal_id = ?").bind(id).first();
  if (adjusted) throw new InvoiceError("This journal belongs to an accrual or prepayment. Stop it under Accruals instead.", 409);
  const lines = (JSON.parse(j.lines) as { code: string; debit: string; credit: string; note: string }[]).map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
  const made = await addJournal(env, tree, unitId, { date: body.date, memo: `Reversal of ${j.number}: ${j.memo}`.slice(0, 200), lines }, by, j.id);
  const r = await env.DB.prepare("UPDATE journals SET reversed_by = ? WHERE id = ? AND reversed_by IS NULL").bind(made.id, j.id).run();
  if (!r.meta.changes) throw new InvoiceError("Someone else reversed this journal just now", 409);
  return made;
}

// ---- Closing months ----------------------------------------------------------------------

/** Throws when the month of `date` is closed for the legal company. */
export async function assertOpen(env: Env, legalId: string, date: string, what = "This"): Promise<void> {
  const month = String(date || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return;
  const row = await env.DB.prepare("SELECT closed_at FROM periods WHERE entity_id = ? AND month = ? AND closed_at IS NOT NULL").bind(legalId, month).first();
  if (row) {
    const name = new Date(`${month}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    throw new InvoiceError(`${what} is dated in ${name}, which is closed. An admin can reopen the month if it must change.`, 409);
  }
}

/** The same check from a unit (its legal company). */
export async function assertOpenFor(env: Env, tree: Tree, unitId: string, date: string, what?: string) {
  return assertOpen(env, tree.legalUnit(unitId).id, date, what);
}

export async function listPeriods(env: Env, tree: Tree, unitId: string, year: number) {
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const { results } = await env.DB.prepare("SELECT month, closed_at, closed_by, note FROM periods WHERE entity_id = ? AND month LIKE ?").bind(legalId, `${year}-%`).all<{ month: string; closed_at: string | null; closed_by: string | null; note: string }>();
  const state = new Map(results.map((r) => [r.month, r]));
  const marks = unitIds.map(() => "?").join(",");
  const { results: unmatched } = await env.DB.prepare("SELECT substr(on_date, 1, 7) AS m, COUNT(*) AS n FROM bank_lines WHERE entity_id = ? AND match_kind IS NULL AND on_date LIKE ? GROUP BY m").bind(legalId, `${year}-%`).all<{ m: string; n: number }>();
  const { results: waiting } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM expenditures WHERE entity_id IN (${marks}) AND status = 'payment'`).bind(...unitIds).all<{ n: number }>();
  const open = new Map(unmatched.map((u) => [u.m, u.n]));
  return {
    company: tree.get(legalId).legalName || tree.get(legalId).name,
    year,
    months: Array.from({ length: 12 }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, "0")}`;
      const s = state.get(month);
      return { month, closed: Boolean(s?.closed_at), closedAt: s?.closed_at || null, closedBy: s?.closed_by || null, note: s?.note || "", unmatchedBankLines: open.get(month) || 0 };
    }),
    authorisedNotPaid: waiting[0]?.n || 0,
  };
}

export async function setPeriod(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const month = String(body.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month");
  const action = String(body.action || "");
  const note = String(body.note || "").trim().slice(0, 200);
  if (action === "close") {
    if (!atLeast(access.get(legalId), "finance")) throw new InvoiceError("Closing a month needs the finance role on the company", 403);
    const today = new Date().toISOString().slice(0, 7);
    if (month >= today) throw new InvoiceError("Only a month that has ended can be closed", 409);
    await env.DB.prepare("INSERT INTO periods (entity_id, month, closed_at, closed_by, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT (entity_id, month) DO UPDATE SET closed_at = excluded.closed_at, closed_by = excluded.closed_by, note = excluded.note")
      .bind(legalId, month, nowIso(), by, note)
      .run();
  } else if (action === "reopen") {
    if (!atLeast(access.get(legalId), "admin")) throw new InvoiceError("Reopening a closed month needs an admin of the company", 403);
    if (!note) throw new InvoiceError("Say why the month is being reopened");
    await env.DB.prepare("UPDATE periods SET closed_at = NULL, closed_by = NULL, note = ? WHERE entity_id = ? AND month = ?").bind(`Reopened by ${normaliseEmail(by)}: ${note}`, legalId, month).run();
  } else throw new InvoiceError("Close or reopen the month");
  return listPeriods(env, tree, unitId, Number(month.slice(0, 4)));
}

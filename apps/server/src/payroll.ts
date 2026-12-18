// Payroll, imported from the payroll system: one CSV per company and month. Centra does not work
// out pay; it takes the payroll system's figures, checks they add up, posts them to the books and
// prepares the PAYE and SSNIT returns.
//
// - Each row: employee, staff ID, TIN, SSNIT number, basic, allowances, gross, SSNIT (employee
//   5.5%), SSNIT (employer 13%), PAYE, other deductions, net. A row whose net is not gross less
//   the deductions is refused, so the books always balance.
// - Posting (dated the month's last day): Dr Salaries and wages (gross), Dr Employer SSNIT;
//   Cr PAYE payable, Cr SSNIT Tier 1 (13.5% of basic), Cr Tier 2 pension (the rest of the 18.5%),
//   Cr Other payroll deductions, Cr Net salaries payable.
// - Paying salaries, PAYE (by the 15th) and SSNIT (by the 14th) is recorded here and posted: Dr the
//   payable, Cr cash and bank not yet reconciled.
// SSNIT rates differing from 5.5% and 13% of basic are flagged, not refused: the payroll system knows
// about exemptions (for example staff over 60) that Centra does not.
import { Dec, InvoiceError, isoToday, money, parseCsv, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { addJournal, assertOpen } from "./ledger";
import { companyUnits } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";

const MAX_ROWS = 2000;
const FIELDS = ["employee", "staffId", "tin", "ssnitNo", "basic", "allowances", "gross", "ssnitEmployee", "ssnitEmployer", "paye", "other", "net"] as const;
type Field = (typeof FIELDS)[number];
const MONEY: Field[] = ["basic", "allowances", "gross", "ssnitEmployee", "ssnitEmployer", "paye", "other", "net"];

/** Which column is which, from the header row's words. */
export function payrollColumns(header: string[]): Partial<Record<Field, number>> {
  const out: Partial<Record<Field, number>> = {};
  header.forEach((raw, i) => {
    const h = raw.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
    const set = (f: Field) => {
      if (out[f] === undefined) out[f] = i;
    };
    if (/ssnit/.test(h) && /(no|number|num)\b/.test(h)) set("ssnitNo");
    else if (/ssnit|social security/.test(h) && /employer|13/.test(h)) set("ssnitEmployer");
    else if (/ssnit|social security/.test(h)) set("ssnitEmployee");
    else if (/\bpaye\b|income tax/.test(h)) set("paye");
    else if (/\btin\b|ghana card|tax id/.test(h)) set("tin");
    else if (/staff|employee (id|no|number)|\bid\b|payroll no/.test(h)) set("staffId");
    else if (/basic/.test(h)) set("basic");
    else if (/allowance/.test(h)) set("allowances");
    else if (/gross/.test(h)) set("gross");
    else if (/\bnet\b|take home/.test(h)) set("net");
    else if (/other|deduction|loan|welfare/.test(h)) set("other");
    else if (/employee|name|staff name/.test(h)) set("employee");
  });
  return out;
}

export interface PayLine { employee: string; staffId: string; tin: string; ssnitNo: string; basic: number; allowances: number; gross: number; ssnitEmployee: number; ssnitEmployer: number; paye: number; other: number; net: number }

/** Read and check the payroll file. Throws with every bad row named. */
export function readPayroll(text: string): { lines: PayLine[]; warnings: string[] } {
  const rows = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2) throw new InvoiceError("The file has no payroll rows");
  if (rows.length - 1 > MAX_ROWS) throw new InvoiceError(`Up to ${MAX_ROWS} employees in one file`);
  const cols = payrollColumns(rows[0]);
  const missing = (["employee", "basic", "gross", "paye", "net"] as Field[]).filter((f) => cols[f] === undefined);
  if (missing.length) throw new InvoiceError(`The header row needs these columns: ${missing.join(", ")}. Found: ${rows[0].join(", ")}`);
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines: PayLine[] = [];
  rows.slice(1).forEach((r, i) => {
    const n = i + 2;
    const get = (f: Field) => (cols[f] === undefined ? "" : String(r[cols[f]!] ?? "").trim());
    const employee = get("employee");
    if (/^total/i.test(employee)) return;
    if (!employee) {
      errors.push(`Row ${n}: no employee name`);
      return;
    }
    const amounts: Record<string, number> = {};
    for (const f of MONEY) {
      const t = get(f).replace(/[,\s]/g, "").replace(/^GHS/i, "") || "0";
      const d = Dec.parse(t.startsWith("(") ? `-${t.slice(1, -1)}` : t);
      if (!d || d.cmp(Dec.zero()) < 0) {
        errors.push(`Row ${n} (${employee}): ${f} is not an amount`);
        return;
      }
      amounts[f] = toPesewas(d.round(2));
    }
    const line: PayLine = { employee: employee.slice(0, 120), staffId: get("staffId").slice(0, 40), tin: get("tin").slice(0, 30), ssnitNo: get("ssnitNo").slice(0, 30), ...(amounts as Omit<PayLine, "employee" | "staffId" | "tin" | "ssnitNo">) };
    if (!line.allowances && line.gross > line.basic) line.allowances = line.gross - line.basic;
    if (line.basic + line.allowances !== line.gross) warnings.push(`${employee}: basic and allowances (${fromPesewas(line.basic + line.allowances)}) are not the gross (${fromPesewas(line.gross)})`);
    const net = line.gross - line.ssnitEmployee - line.paye - line.other;
    if (Math.abs(net - line.net) > 1) errors.push(`Row ${n} (${employee}): net ${fromPesewas(line.net)} is not gross less SSNIT, PAYE and other deductions (${fromPesewas(net)})`);
    else line.net = net;
    if (Math.abs(line.ssnitEmployee - Math.round(line.basic * 0.055)) > 100) warnings.push(`${employee}: employee SSNIT is not 5.5% of basic`);
    if (Math.abs(line.ssnitEmployer - Math.round(line.basic * 0.13)) > 100) warnings.push(`${employee}: employer SSNIT is not 13% of basic`);
    if (!line.tin) warnings.push(`${employee}: no TIN (needed on the PAYE return)`);
    if ((line.ssnitEmployee || line.ssnitEmployer) && !line.ssnitNo) warnings.push(`${employee}: no SSNIT number`);
    lines.push(line);
  });
  if (errors.length) throw new InvoiceError(`The payroll was not imported. ${errors.slice(0, 8).join("; ")}${errors.length > 8 ? `; and ${errors.length - 8} more` : ""}`);
  if (!lines.length) throw new InvoiceError("The file has no payroll rows");
  return { lines, warnings: warnings.slice(0, 50) };
}

/** Tier 1 (13.5% of basic, to SSNIT) and Tier 2 (the rest, to the pension trustee). */
export function tiers(l: Pick<PayLine, "basic" | "ssnitEmployee" | "ssnitEmployer">) {
  const total = l.ssnitEmployee + l.ssnitEmployer;
  const tier1 = Math.min(total, Math.round(l.basic * 0.135));
  return { tier1, tier2: total - tier1 };
}

function sums(lines: PayLine[]) {
  const t = { employees: lines.length, basic: 0, gross: 0, ssnitEmployee: 0, ssnitEmployer: 0, paye: 0, other: 0, net: 0, tier1: 0, tier2: 0 };
  for (const l of lines) {
    t.basic += l.basic;
    t.gross += l.gross;
    t.ssnitEmployee += l.ssnitEmployee;
    t.ssnitEmployer += l.ssnitEmployer;
    t.paye += l.paye;
    t.other += l.other;
    t.net += l.net;
    const x = tiers(l);
    t.tier1 += x.tier1;
    t.tier2 += x.tier2;
  }
  return t;
}

const monthEnd = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
const nextMonthDay = (m: string, day: number) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, day)).toISOString().slice(0, 10);
};
const P = (n: number) => fromPesewas(n);

export async function importPayroll(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const month = String(body.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose the payroll month");
  if (month > isoToday().slice(0, 7)) throw new InvoiceError("That month has not started");
  const live = await env.DB.prepare("SELECT 1 FROM payroll_runs WHERE entity_id = ? AND month = ? AND reversed_journal_id IS NULL").bind(legalId, month).first();
  if (live) throw new InvoiceError("A payroll is already imported for that month. Reverse it first to import a corrected one.", 409);
  const { lines, warnings } = readPayroll(String(body.csv || ""));
  const t = sums(lines);
  const date = monthEnd(month);
  await assertOpen(env, legalId, date, "This payroll");
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const jl: { code: string; debit: string; credit: string; note?: string }[] = [{ code: "5200", debit: P(t.gross), credit: "" }];
  if (t.ssnitEmployer) jl.push({ code: "5210", debit: P(t.ssnitEmployer), credit: "" });
  if (t.paye) jl.push({ code: "2160", debit: "", credit: P(t.paye) });
  if (t.tier1) jl.push({ code: "2170", debit: "", credit: P(t.tier1) });
  if (t.tier2) jl.push({ code: "2175", debit: "", credit: P(t.tier2) });
  if (t.other) jl.push({ code: "2190", debit: "", credit: P(t.other) });
  if (t.net) jl.push({ code: "2180", debit: "", credit: P(t.net) });
  const journal = await addJournal(env, tree, legalId, { date, memo: `Payroll for ${name} (${t.employees} employees)`, lines: jl }, by);
  const id = crypto.randomUUID();
  const totals = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, k === "employees" ? v : P(v)]));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO payroll_runs (id, entity_id, month, pay_on, journal_id, totals, warnings, imported_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(id, legalId, month, body.payOn ? parseDate(body.payOn, "Pay date") : date, journal.id, JSON.stringify(totals), JSON.stringify(warnings), by, nowIso()),
    ...lines.map((l, i) =>
      env.DB.prepare("INSERT INTO payroll_lines (run_id, seq, employee, staff_id, tin, ssnit_no, basic_pesewas, allowances_pesewas, gross_pesewas, ssnit_employee_pesewas, ssnit_employer_pesewas, paye_pesewas, other_pesewas, net_pesewas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, i + 1, l.employee, l.staffId, l.tin, l.ssnitNo, l.basic, l.allowances, l.gross, l.ssnitEmployee, l.ssnitEmployer, l.paye, l.other, l.net),
    ),
  ]);
  return { id, month, journal: journal.number, totals, warnings };
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const DRAFT_HEADER = ["Employee", "Staff ID", "TIN", "SSNIT number", "Basic", "Allowances", "Gross", "SSNIT employee 5.5%", "SSNIT employer 13%", "PAYE", "Other deductions", "Net"];

/** Post the payroll HR prepared in Centra straight to the books: same checks, same journal, no file to carry. */
export async function postDraft(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const month = String(body.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose the payroll month");
  const draft = await env.DB.prepare("SELECT lines FROM payroll_drafts WHERE entity_id = ? AND month = ? ORDER BY prepared_at DESC LIMIT 1").bind(legalId, month).first<{ lines: string }>();
  if (!draft) throw new InvoiceError("HR has not prepared that month's payroll yet", 409);
  const rows = JSON.parse(draft.lines) as Record<string, string>[];
  const csv = [DRAFT_HEADER, ...rows.map((l) => [l.employee, l.staffId, l.tin, l.ssnitNo, l.basic, l.allowances, l.gross, l.ssnitEmployee, l.ssnitEmployer, l.paye, l.other, l.net])].map((r) => r.map((v) => csvCell(String(v ?? ""))).join(",")).join("\n") + "\n";
  return importPayroll(env, tree, unitId, { ...body, csv }, by);
}

interface RunRow { id: string; month: string; pay_on: string; journal_id: string; reversed_journal_id: string | null; totals: string; warnings: string; imported_by: string; created_at: string }

const KIND_LABEL = { net_pay: "Net salaries", paye: "PAYE", tier1: "SSNIT Tier 1", tier2: "Tier 2 pension" } as const;
type Kind = keyof typeof KIND_LABEL;
const KIND_ACCOUNT: Record<Kind, string> = { net_pay: "2180", paye: "2160", tier1: "2170", tier2: "2175" };

/** One month: the run, its returns, what was paid and what is left. */
export async function payrollMonth(env: Env, tree: Tree, unitId: string, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvoiceError("Choose a month like 2026-11");
  const { legalId } = companyUnits(tree, unitId);
  const run = await env.DB.prepare("SELECT * FROM payroll_runs WHERE entity_id = ? AND month = ? AND reversed_journal_id IS NULL ORDER BY created_at DESC LIMIT 1").bind(legalId, month).first<RunRow>();
  const { results: history } = await env.DB.prepare("SELECT id, month, created_at, imported_by, reversed_journal_id, totals FROM payroll_runs WHERE entity_id = ? ORDER BY month DESC, created_at DESC LIMIT 24").bind(legalId).all<RunRow>();
  const company = tree.get(legalId).legalName || tree.get(legalId).name;
  const base = { company, month, history: history.map((h) => ({ id: h.id, month: h.month, importedBy: h.imported_by, importedAt: h.created_at, reversed: Boolean(h.reversed_journal_id), gross: JSON.parse(h.totals).gross, employees: JSON.parse(h.totals).employees })) };
  if (!run) return { ...base, run: null };
  const { results: lines } = await env.DB.prepare("SELECT * FROM payroll_lines WHERE run_id = ? ORDER BY seq").bind(run.id).all<Record<string, any>>();
  const { results: paid } = await env.DB.prepare("SELECT id, kind, paid_on, amount_pesewas, reference, recorded_by FROM statutory_payments WHERE entity_id = ? AND month = ? ORDER BY paid_on").bind(legalId, month).all<{ id: string; kind: Kind; paid_on: string; amount_pesewas: number; reference: string; recorded_by: string }>();
  const t = sums(lines.map((l) => ({ employee: l.employee, staffId: l.staff_id, tin: l.tin, ssnitNo: l.ssnit_no, basic: l.basic_pesewas, allowances: l.allowances_pesewas, gross: l.gross_pesewas, ssnitEmployee: l.ssnit_employee_pesewas, ssnitEmployer: l.ssnit_employer_pesewas, paye: l.paye_pesewas, other: l.other_pesewas, net: l.net_pesewas })));
  const owed: Record<Kind, number> = { net_pay: t.net, paye: t.paye, tier1: t.tier1, tier2: t.tier2 };
  const due: Record<Kind, string> = { net_pay: run.pay_on, paye: nextMonthDay(month, 15), tier1: nextMonthDay(month, 14), tier2: nextMonthDay(month, 14) };
  const today = isoToday();
  const obligations = (Object.keys(KIND_LABEL) as Kind[]).filter((k) => owed[k] > 0).map((k) => {
    const done = paid.filter((p) => p.kind === k).reduce((s, p) => s + p.amount_pesewas, 0);
    return { kind: k, label: KIND_LABEL[k], owed: P(owed[k]), paid: P(done), left: P(owed[k] - done), dueOn: due[k], late: owed[k] - done > 0 && today > due[k] };
  });
  return {
    ...base,
    run: {
      id: run.id,
      payOn: run.pay_on,
      importedBy: run.imported_by,
      importedAt: run.created_at,
      totals: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, k === "employees" ? v : P(v)])),
      warnings: JSON.parse(run.warnings) as string[],
    },
    obligations,
    payments: paid.map((p) => ({ id: p.id, kind: p.kind, label: KIND_LABEL[p.kind], paidOn: p.paid_on, amount: P(p.amount_pesewas), reference: p.reference, recordedBy: p.recorded_by })),
    paye: lines.map((l) => ({ employee: l.employee, staffId: l.staff_id, tin: l.tin, basic: P(l.basic_pesewas), allowances: P(l.allowances_pesewas), gross: P(l.gross_pesewas), ssnit: P(l.ssnit_employee_pesewas), paye: P(l.paye_pesewas) })),
    ssnit: lines.filter((l) => l.ssnit_employee_pesewas || l.ssnit_employer_pesewas).map((l) => {
      const x = tiers({ basic: l.basic_pesewas, ssnitEmployee: l.ssnit_employee_pesewas, ssnitEmployer: l.ssnit_employer_pesewas });
      return { employee: l.employee, ssnitNo: l.ssnit_no, basic: P(l.basic_pesewas), employee55: P(l.ssnit_employee_pesewas), employer13: P(l.ssnit_employer_pesewas), tier1: P(x.tier1), tier2: P(x.tier2), total: P(x.tier1 + x.tier2) };
    }),
  };
}

export async function recordPayrollPayment(env: Env, tree: Tree, unitId: string, body: Record<string, unknown>, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const kind = String(body.kind || "") as Kind;
  if (!(kind in KIND_LABEL)) throw new InvoiceError("Choose what was paid: net salaries, PAYE, SSNIT Tier 1 or Tier 2");
  const month = String(body.month || "");
  const view = await payrollMonth(env, tree, unitId, month);
  if (!view.run) throw new InvoiceError("Import that month's payroll first", 409);
  const ob = view.obligations!.find((o) => o.kind === kind);
  if (!ob) throw new InvoiceError(`Nothing is owed for ${KIND_LABEL[kind]} that month`, 409);
  const paidOn = parseDate(body.paidOn, "Date paid");
  if (paidOn > isoToday()) throw new InvoiceError("The date paid cannot be in the future");
  await assertOpen(env, legalId, paidOn, "This payment");
  const amount = toPesewas(money(body.amount, "Amount paid"));
  if (amount <= 0) throw new InvoiceError("Enter the amount paid");
  if (amount > toPesewas(ob.left)) throw new InvoiceError(`That is more than is left to pay (GHS ${ob.left})`);
  const reference = String(body.reference ?? "").trim();
  if (!reference || reference.length > 80) throw new InvoiceError("Enter the payment reference, in up to 80 characters");
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const j = await addJournal(env, tree, legalId, { date: paidOn, memo: `${KIND_LABEL[kind]} for ${name} paid (${reference})`.slice(0, 200), lines: [{ code: KIND_ACCOUNT[kind], debit: P(amount), credit: "" }, { code: "1090", debit: "", credit: P(amount) }] }, by);
  await env.DB.prepare("INSERT INTO statutory_payments (id, entity_id, kind, month, paid_on, amount_pesewas, reference, journal_id, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), legalId, kind, month, paidOn, amount, reference, j.id, by, nowIso())
    .run();
  return payrollMonth(env, tree, unitId, month);
}

/** Take a wrong payroll back out of the books, so a corrected one can be imported. */
export async function reversePayroll(env: Env, tree: Tree, unitId: string, id: string, by: string) {
  const { legalId } = companyUnits(tree, unitId);
  const run = await env.DB.prepare("SELECT * FROM payroll_runs WHERE id = ? AND entity_id = ?").bind(id, legalId).first<RunRow>();
  if (!run) throw new InvoiceError("No such payroll", 404);
  if (run.reversed_journal_id) throw new InvoiceError("This payroll is already reversed", 409);
  const paid = await env.DB.prepare("SELECT 1 FROM statutory_payments WHERE entity_id = ? AND month = ?").bind(legalId, run.month).first();
  if (paid) throw new InvoiceError("Payments are recorded against this payroll. A correction is posted as a journal instead.", 409);
  const j = await env.DB.prepare("SELECT number, memo, lines FROM journals WHERE id = ?").bind(run.journal_id).first<{ number: string; memo: string; lines: string }>();
  const lines = (JSON.parse(j!.lines) as { code: string; debit: string; credit: string }[]).map((l) => ({ code: l.code, debit: l.credit, credit: l.debit }));
  const made = await addJournal(env, tree, legalId, { date: monthEnd(run.month), memo: `Reversal of ${j!.number}: ${j!.memo}`.slice(0, 200), lines }, by, run.journal_id);
  await env.DB.batch([
    env.DB.prepare("UPDATE journals SET reversed_by = ? WHERE id = ?").bind(made.id, run.journal_id),
    env.DB.prepare("UPDATE payroll_runs SET reversed_journal_id = ? WHERE id = ?").bind(made.id, id),
  ]);
  return payrollMonth(env, tree, unitId, run.month);
}

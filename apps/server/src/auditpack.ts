// The audit pack: one ZIP of CSV files with a legal company's records for a period, for the
// auditors. It is made from the same records as the books, and lists the files on each record by
// name and fingerprint (SHA-256) so a file can be shown to be the one that was uploaded.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { accountLedger, entriesFor, trialBalance } from "./ledger";
import { companyUnits } from "./payables";
import { fromPesewas } from "./receipts";
import type { Tree } from "./units";
import { csv, makeZip } from "./zip";

export async function auditPack(env: Env, tree: Tree, unitId: string, from: string, to: string, by: string): Promise<{ name: string; bytes: Uint8Array }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new InvoiceError("Choose the start and end of the period");
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const company = tree.get(legalId).legalName || tree.get(legalId).name;
  const marks = unitIds.map(() => "?").join(",");
  const unitName = (id: string) => tree.byId.get(id)?.name || id;
  const files: { name: string; data: string }[] = [];

  const { results: invoices } = await env.DB.prepare(`SELECT id, entity_id, number, status, data, issued_by FROM invoices WHERE entity_id IN (${marks}) AND status IN ('issued', 'paid', 'void')`)
    .bind(...unitIds)
    .all<{ id: string; entity_id: string; number: string | null; status: string; data: string; issued_by: string | null }>();
  const inPeriod = invoices.map((r) => ({ r, d: JSON.parse(r.data) })).filter(({ d }) => d.issuedOn >= from && d.issuedOn <= to);
  files.push({
    name: "invoices.csv",
    data: csv(
      ["Invoice", "Unit", "Issued", "Status", "Voided on", "Client", "Client TIN", "Taxable", "NHIL", "GETFund", "VAT", "Total", "Issued by"],
      inPeriod.map(({ r, d }) => [r.number, unitName(r.entity_id), d.issuedOn, r.status, d.voidedOn || "", d.client?.name, d.client?.tin, d.totals?.taxable, d.totals?.nhil, d.totals?.getfund, d.totals?.vat, d.totals?.gross, r.issued_by]),
    ),
  });
  const numberOf = new Map(invoices.map((r) => [r.id, r.number]));
  const { results: receipts } = await env.DB.prepare(`SELECT * FROM receipts WHERE entity_id IN (${marks}) AND received_on BETWEEN ? AND ? ORDER BY received_on`).bind(...unitIds, from, to).all<Record<string, string | number | null>>();
  files.push({
    name: "payments-received.csv",
    data: csv(
      ["Invoice", "Received on", "Amount", "Method", "Reference", "Note", "Recorded by", "Recorded at", "Reversed at", "Reversed by", "Reason"],
      receipts.map((r) => [numberOf.get(String(r.invoice_id)), r.received_on, fromPesewas(Number(r.amount_pesewas)), r.method, r.reference, r.note, r.recorded_by, r.created_at, r.reversed_at, r.reversed_by, r.reversal_reason]),
    ),
  });

  const { results: expenses } = await env.DB.prepare(`SELECT id, entity_id, number, status, data, requested_by FROM expenditures WHERE entity_id IN (${marks}) AND number IS NOT NULL`).bind(...unitIds).all<{ id: string; entity_id: string; number: string; status: string; data: string; requested_by: string }>();
  const touched = expenses.map((r) => ({ r, d: JSON.parse(r.data) })).filter(({ d }) => (d.dateSubmitted >= from && d.dateSubmitted <= to) || (d.payment?.date >= from && d.payment?.date <= to));
  files.push({
    name: "expenditure.csv",
    data: csv(
      ["Request", "Unit", "Status", "Submitted", "Requested by", "Payee", "Purpose", "Project", "Budget line", "Requested", "Approved", "Paid on", "Paid (gross)", "Withholding", "Sent to payee", "Input VAT", "Method", "Voucher"],
      touched.map(({ r, d }) => [r.number, unitName(r.entity_id), r.status, d.dateSubmitted, r.requested_by, d.payee, (d.items || []).map((i: { description?: string }) => i.description).filter(Boolean).join("; "), d.project, d.budgetLine, d.totals?.requested, d.approvedAmount, d.payment?.date, d.payment?.amount, d.payment?.withheld, d.payment?.net, d.payment?.inputVat, d.payment?.method, d.payment?.voucher]),
    ),
  });
  files.push({
    name: "approval-trail.csv",
    data: csv(
      ["Request", "Step", "By", "On", "Decision"],
      touched.flatMap(({ r, d }) => (d.steps || []).map((s: { step: string; by: string; on: string; decision: string }) => [r.number, s.step, s.by, s.on, s.decision])),
    ),
  });

  const { results: journals } = await env.DB.prepare("SELECT number, on_date, memo, lines, reverses, created_by, created_at FROM journals WHERE entity_id = ? AND on_date BETWEEN ? AND ? ORDER BY on_date, number").bind(legalId, from, to).all<{ number: string; on_date: string; memo: string; lines: string; reverses: string | null; created_by: string; created_at: string }>();
  files.push({
    name: "journals.csv",
    data: csv(["Journal", "Date", "What for", "Account", "Debit", "Credit", "Note", "Posted by", "Posted at"], journals.flatMap((j) => (JSON.parse(j.lines) as { code: string; debit: string; credit: string; note?: string }[]).map((l) => [j.number, j.on_date, j.memo, l.code, l.debit, l.credit, l.note || "", j.created_by, j.created_at]))),
  });

  const { entries, accounts } = await entriesFor(env, tree, legalId, to);
  const tb = trialBalance(entries, accounts, to);
  files.push({ name: "trial-balance.csv", data: csv(["Code", "Account", "Type", "Debit", "Credit"], tb.rows.map((r) => [r.code, r.name, r.type, r.debit, r.credit])) });
  const glRows: unknown[][] = [];
  for (const a of accounts) {
    const l = accountLedger(entries, accounts, a.code, from, to);
    if (!l.rows.length && l.opening === "0.00") continue;
    glRows.push([a.code, a.name, from, "", "Opening balance", "", "", l.opening]);
    for (const r of l.rows) glRows.push([a.code, a.name, r.date, `${r.kind} ${r.ref}`.trim(), r.memo, r.debit, r.credit, r.balance]);
  }
  files.push({ name: "general-ledger.csv", data: csv(["Code", "Account", "Date", "Source", "Details", "Debit", "Credit", "Balance"], glRows) });

  const { results: lines } = await env.DB.prepare("SELECT a.name AS account, l.on_date, l.description, l.reference, l.amount_pesewas, l.match_kind, l.match_note, l.matched_by FROM bank_lines l JOIN bank_accounts a ON a.id = l.account_id WHERE l.entity_id = ? AND l.on_date BETWEEN ? AND ? ORDER BY a.name, l.on_date")
    .bind(legalId, from, to)
    .all<{ account: string; on_date: string; description: string; reference: string; amount_pesewas: number; match_kind: string | null; match_note: string; matched_by: string | null }>();
  files.push({ name: "bank-statement-lines.csv", data: csv(["Account", "Date", "Description", "Reference", "Amount", "Matched to", "Note", "Matched by"], lines.map((l) => [l.account, l.on_date, l.description, l.reference, fromPesewas(l.amount_pesewas), l.match_kind || "Not matched", l.match_note, l.matched_by])) });

  const { results: files_ } = await env.DB.prepare(`SELECT record_kind, record_id, name, size, sha256, uploaded_by, uploaded_at, removed_at FROM attachments WHERE entity_id IN (${marks}) AND uploaded_at <= ? ORDER BY uploaded_at`).bind(...unitIds, `${to}T23:59:59Z`).all<{ record_kind: string; record_id: string; name: string; size: number; sha256: string; uploaded_by: string; uploaded_at: string; removed_at: string | null }>();
  const recordNumber = new Map<string, string>([...invoices.map((r) => [r.id, r.number || ""] as [string, string]), ...expenses.map((r) => [r.id, r.number] as [string, string])]);
  files.push({ name: "files-on-records.csv", data: csv(["Record", "Kind", "File", "Bytes", "SHA-256", "Added by", "Added at", "Removed at"], files_.map((f) => [recordNumber.get(f.record_id) || f.record_id, f.record_kind, f.name, f.size, f.sha256, f.uploaded_by, f.uploaded_at, f.removed_at])) });

  const { results: activity } = await env.DB.prepare(`SELECT at, entity_id, kind, action, summary, actor FROM activity WHERE (entity_id IN (${marks}) OR entity_id IS NULL) AND at BETWEEN ? AND ? ORDER BY at`).bind(...unitIds, from, `${to}T23:59:59Z`).all<{ at: string; entity_id: string | null; kind: string; action: string; summary: string; actor: string }>();
  files.push({ name: "activity-log.csv", data: csv(["When", "Unit", "Area", "Action", "What happened", "Who"], activity.map((a) => [a.at, a.entity_id ? unitName(a.entity_id) : "", a.kind, a.action, a.summary, a.actor])) });

  const readme = [
    `Audit pack: ${company}`,
    `Period: ${from} to ${to}`,
    `Prepared in Centra by ${by} on ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
    "invoices.csv               Invoices issued in the period (including any later voided)",
    "payments-received.csv      Payments received in the period, with reversals and their reasons",
    "expenditure.csv            Expenditure requests submitted or paid in the period",
    "approval-trail.csv         Every step on those requests: who, when, and the decision",
    "journals.csv               Manual journals dated in the period",
    "trial-balance.csv          Trial balance at the end of the period",
    "general-ledger.csv         Every account's entries in the period, with opening and running balances",
    "bank-statement-lines.csv   Statement lines imported for the period and what each was matched to",
    "files-on-records.csv       Files attached to records, with a SHA-256 fingerprint of each",
    "activity-log.csv           Who did what in Centra during the period",
    "",
    "Amounts are in Ghana cedis. The files open in Excel.",
  ].join("\r\n");
  const zip = makeZip([{ name: "README.txt", data: readme }, ...files]);
  return { name: `Audit-pack-${tree.get(legalId).prefix}-${from}-to-${to}.zip`, bytes: zip };
}

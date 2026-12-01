// Export the books to accounting software, for the auditors or for keeping a second set:
//   - xero:       Xero's manual journal import (one journal per Centra entry; amounts signed)
//   - quickbooks: QuickBooks Online's journal entry import (debits and credits columns)
//   - sage:       Sage 50's audit trail import (JD and JC lines, dd/mm/yyyy)
//   - generic:    every posting with its account, in plain columns, for anything else
//   - chart:      the chart of accounts, to set up the same codes there first
// Accounts are Centra's codes and names; map them to the other system's chart on first import.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { entriesFor } from "./ledger";
import { fromPesewas } from "./receipts";
import type { Tree } from "./units";
import { csv } from "./zip";

export const FORMATS = ["xero", "quickbooks", "sage", "generic", "chart"] as const;
export type Format = (typeof FORMATS)[number];

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const SOURCE: Record<string, string> = { invoice: "Invoice", receipt: "Payment received", credit: "Credit note", expense: "Payment made", vat: "VAT paid", wht: "WHT paid", bank: "Bank item", opening: "Opening balance", journal: "Journal", petty: "Petty cash" };

export async function exportBooks(env: Env, tree: Tree, legalId: string, format: string, from: string, to: string) {
  if (!(FORMATS as readonly string[]).includes(format)) throw new InvoiceError("Choose Xero, QuickBooks, Sage, plain CSV or the chart of accounts");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new InvoiceError("Choose the start and end dates");
  const { entries, accounts } = await entriesFor(env, tree, legalId, to);
  const name = new Map(accounts.map((a) => [a.code, a.name]));
  const company = (tree.get(legalId).legalName || tree.get(legalId).name).replace(/[^A-Za-z0-9]+/g, "-");
  if (format === "chart") {
    return { name: `${company}-chart-of-accounts.csv`, text: csv(["Code", "Name", "Type", "Statement line"], accounts.map((a) => [a.code, a.name, a.type, a.line])) };
  }
  const inRange = entries.filter((e) => e.date >= from && e.date <= to && e.postings.some((p) => p.debit || p.credit));
  const label = (e: (typeof inRange)[number]) => `${SOURCE[e.kind] || e.kind} ${e.ref}`.trim().slice(0, 60);
  const rows: unknown[][] = [];
  let header: string[];
  if (format === "xero") {
    header = ["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount", "TrackingName1", "TrackingOption1"];
    for (const e of inRange) for (const p of e.postings) if (p.debit || p.credit) rows.push([`${label(e)}: ${e.memo}`.slice(0, 250), dmy(e.date), e.memo.slice(0, 250), p.code, "Tax Exempt", fromPesewas(p.debit - p.credit), "", ""]);
  } else if (format === "quickbooks") {
    header = ["Journal No", "Journal Date", "Account", "Debits", "Credits", "Description", "Name", "Location", "Class"];
    inRange.forEach((e, i) => {
      for (const p of e.postings) if (p.debit || p.credit) rows.push([`C${String(i + 1).padStart(5, "0")}`, dmy(e.date), `${p.code} ${name.get(p.code) || ""}`.trim(), p.debit ? fromPesewas(p.debit) : "", p.credit ? fromPesewas(p.credit) : "", `${label(e)}: ${e.memo}`.slice(0, 4000), "", "", ""]);
    });
  } else if (format === "sage") {
    header = ["Type", "Account Reference", "Nominal A/C Ref", "Department", "Date", "Reference", "Details", "Net Amount", "Tax Code", "Tax Amount"];
    for (const e of inRange) for (const p of e.postings) if (p.debit || p.credit) rows.push([p.debit ? "JD" : "JC", "", p.code, "", dmy(e.date), e.ref.slice(0, 30), e.memo.slice(0, 60), fromPesewas(p.debit || p.credit), "T9", "0.00"]);
  } else {
    header = ["Date", "Entry", "Source", "Reference", "Details", "Account code", "Account name", "Debit (GHS)", "Credit (GHS)"];
    for (const e of inRange) for (const p of e.postings) if (p.debit || p.credit) rows.push([e.date, e.id, SOURCE[e.kind] || e.kind, e.ref, e.memo, p.code, name.get(p.code) || "", p.debit ? fromPesewas(p.debit) : "", p.credit ? fromPesewas(p.credit) : ""]);
  }
  return { name: `${company}-${format}-${from}-to-${to}.csv`, text: csv(header, rows), entries: inRange.length };
}

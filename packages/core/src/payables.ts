// Payables and bank: withholding tax rates, and reading bank or MoMo statements exported as CSV.
import { Dec, InvoiceError, dumps } from "./money";

/**
 * Ghana withholding tax on payments to resident suppliers. Finance picks the one that fits;
 * the rate is stored on the payment, so a later change to this list never alters history.
 */
export const WHT_RATES: { code: string; label: string; rate: string }[] = [
  { code: "none", label: "No withholding", rate: "0" },
  { code: "goods", label: "Supply of goods (3%)", rate: "3" },
  { code: "works", label: "Supply of works (5%)", rate: "5" },
  { code: "services", label: "Supply of services (7.5%)", rate: "7.5" },
  { code: "rent", label: "Rent on commercial property (15%)", rate: "15" },
  { code: "fees", label: "Management, technical or consultancy fees (20%)", rate: "20" },
];

/** Split CSV text into rows. Handles quotes, doubled quotes, commas and line breaks inside quotes, and a BOM. */
export function parseCsv(text: string): string[][] {
  const src = String(text || "").replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === ";" && !src.includes(",")) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

export interface StatementMapping {
  /** Column numbers, from 0. */
  date: number;
  description: number;
  reference?: number;
  /** One signed amount column (money in positive)... */
  amount?: number;
  /** ...or separate money-out and money-in columns. */
  debit?: number;
  credit?: number;
  dateFormat: "dmy" | "mdy" | "ymd";
  /** Rows to skip before the first transaction, including the header row. */
  skip: number;
}

export interface StatementLine {
  date: string;
  description: string;
  reference: string;
  /** GHS; money in is positive, money out negative. */
  amount: string;
}

const HINTS: Record<string, RegExp> = {
  date: /^(trans(action)?\.?\s*)?date|value date|posting date|^date/i,
  description: /description|narrat|details|particular|remark|memo/i,
  reference: /ref|transaction id|trans\.? id|cheque/i,
  debit: /debit|withdraw|money out|paid out|^dr$/i,
  credit: /credit|deposit|money in|paid in|^cr$/i,
  amount: /^amount|amount \(ghs\)|^value$/i,
};

/** A first guess at the mapping from the header row, for the person to confirm. */
export function guessMapping(rows: string[][]): StatementMapping {
  const headerAt = Math.max(0, rows.findIndex((r) => r.some((c) => HINTS.date.test(c.trim()))));
  const header = (rows[headerAt] || []).map((c) => c.trim());
  const find = (key: string) => {
    const i = header.findIndex((h) => HINTS[key].test(h));
    return i >= 0 ? i : undefined;
  };
  const debit = find("debit");
  const credit = find("credit");
  const mapping: StatementMapping = {
    date: find("date") ?? 0,
    description: find("description") ?? 1,
    reference: find("reference"),
    dateFormat: "dmy",
    skip: headerAt + 1,
  };
  if (debit !== undefined && credit !== undefined) {
    mapping.debit = debit;
    mapping.credit = credit;
  } else mapping.amount = find("amount") ?? 2;
  const sample = rows.slice(mapping.skip, mapping.skip + 20).map((r) => r[mapping.date] || "");
  if (sample.some((d) => /^\d{4}-\d{1,2}-\d{1,2}/.test(d.trim()))) mapping.dateFormat = "ymd";
  else if (sample.some((d) => /^\d{1,2}[/.-](1[3-9]|2\d|3[01])[/.-]/.test(d.trim()))) mapping.dateFormat = "mdy";
  return mapping;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** "31/12/2026", "12/31/2026", "2026-12-31" or "31-Dec-2026" to "2026-12-31"; null when it is not a date. */
export function statementDate(raw: string, format: StatementMapping["dateFormat"]): string | null {
  const text = String(raw || "").trim().split(/[ T]/)[0];
  let y: number, m: number, d: number;
  const named = /^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{2,4})$/.exec(text);
  const parts = text.split(/[/.-]/).map((p) => Number(p));
  if (named) {
    d = Number(named[1]);
    m = MONTHS[named[2].toLowerCase()] || 0;
    y = Number(named[3]);
  } else if (parts.length === 3 && parts.every((p) => Number.isInteger(p))) {
    if (format === "ymd") [y, m, d] = parts;
    else if (format === "mdy") [m, d, y] = parts;
    else [d, m, y] = parts;
  } else return null;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** "1,250.00", "(1,250.00)", "-1250", "GHS 1,250.00 CR" to a signed amount; null when empty or not money. */
function statementAmount(raw: string | undefined): Dec | null {
  let text = String(raw ?? "").trim();
  if (!text) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(text)) {
    sign = -1;
    text = text.slice(1, -1);
  }
  if (/\bDR$/i.test(text)) sign = -1;
  text = text.replace(/GHS|GH₵|₵|CR$|DR$/gi, "").replace(/,/g, "").replace(/\s/g, "");
  if (text.startsWith("-")) {
    sign = -sign;
    text = text.slice(1);
  }
  const value = Dec.parse(text);
  if (!value) return null;
  return sign < 0 ? Dec.zero().sub(value) : value;
}

/** The transactions in a statement. Rows that are not transactions (totals, blank, opening balance) are left out and counted. */
export function readStatement(rows: string[][], mapping: StatementMapping): { lines: StatementLine[]; skipped: number } {
  const lines: StatementLine[] = [];
  let skipped = 0;
  for (const row of rows.slice(Math.max(0, mapping.skip))) {
    const date = statementDate(row[mapping.date] || "", mapping.dateFormat);
    let amount: Dec | null = null;
    if (mapping.amount !== undefined) amount = statementAmount(row[mapping.amount]);
    else {
      const out = statementAmount(row[mapping.debit ?? -1]);
      const inn = statementAmount(row[mapping.credit ?? -1]);
      if (out && out.cmp(Dec.zero()) !== 0) amount = Dec.zero().sub(out.cmp(Dec.zero()) < 0 ? Dec.zero().sub(out) : out);
      else if (inn && inn.cmp(Dec.zero()) !== 0) amount = inn.cmp(Dec.zero()) < 0 ? Dec.zero().sub(inn) : inn;
    }
    const description = String(row[mapping.description] ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!date || !amount || amount.cmp(Dec.zero()) === 0 || /opening balance|closing balance|^total/i.test(description)) {
      skipped++;
      continue;
    }
    lines.push({ date, description, reference: String(mapping.reference !== undefined ? row[mapping.reference] ?? "" : "").trim().slice(0, 120), amount: dumps(amount.round(2)) });
  }
  if (lines.length > 5000) throw new InvoiceError("A statement can have up to 5,000 lines. Export a shorter period.");
  return { lines, skipped };
}

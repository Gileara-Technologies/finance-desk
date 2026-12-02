// Reading a receipt or supplier invoice from a photo. The model's answer is never trusted as it
// comes: it is cut down to the fields Centra uses, every amount is checked as a number, and the
// person always checks and corrects it before anything is saved.
import { Dec } from "./money";
import { CURRENCIES, type Currency } from "./currency";
import { MAX_ITEMS } from "./expenditure";

export interface ReadLine {
  description: string;
  qty: string;
  unitPrice: string;
}

export interface Reading {
  supplier: string;
  tin: string;
  date: string;
  number: string;
  currency: Currency;
  total: string;
  vat: string;
  lines: ReadLine[];
}

/** What the model is asked for, word for word. */
export const READING_PROMPT = [
  "You read receipts and supplier invoices from Ghana for an accounts team.",
  "Answer with one JSON object and nothing else, with these keys:",
  'supplier (the business that issued it), tin (its Ghana taxpayer number (a letter and ten digits), or ""), date (YYYY-MM-DD, or ""),',
  'number (the receipt or invoice number, or ""), currency (GHS, USD, EUR or GBP; GHS if it shows GH₵, GHC or cedis),',
  'total (the amount payable, digits and a dot only), vat (VAT, NHIL and GETFund together, or "0"),',
  "lines (an array of {description, qty, unitPrice}, one per item, amounts as digits and a dot only).",
  "If something cannot be read, use an empty string. Do not guess numbers.",
].join(" ");

const text = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** "GH₵ 1,234.50" → "1234.50"; anything else that is not a positive number → "". */
export function readAmount(v: unknown): string {
  const raw = String(v ?? "").replace(/GH[₵SC]|GHS|USD|EUR|GBP|[$€£,\s]/gi, "");
  const d = Dec.parse(raw);
  if (!d || d.isNeg()) return "";
  return d.round(2).toFixed(2);
}

function readQty(v: unknown): string {
  const d = Dec.parse(String(v ?? "").replace(/[,\s]/g, ""));
  if (!d || d.cmp(Dec.zero()) <= 0) return "1";
  return d.round(4).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function readDate(v: unknown): string {
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    // Ghana writes day first.
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    if (!Number.isNaN(Date.parse(iso))) return iso;
  }
  return "";
}

/** The first JSON object in the model's answer (it may wrap it in words or a code block). */
function firstObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  const s = String(raw ?? "");
  const start = s.indexOf("{");
  if (start < 0) return {};
  let depth = 0;
  let quoted = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(s.slice(start, i + 1));
      } catch {
        return {};
      }
    }
  }
  return {};
}

/** Cut the model's answer down to a Reading. Nothing in it is trusted without this. */
export function cleanReading(raw: unknown): Reading {
  const o = firstObject(raw);
  const cur = String(o.currency ?? "").toUpperCase().replace(/GHC|GH₵|CEDIS?/, "GHS");
  const lines = (Array.isArray(o.lines) ? o.lines : [])
    .slice(0, MAX_ITEMS)
    .map((x) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return { description: text(l.description, 200), qty: readQty(l.qty ?? l.quantity), unitPrice: readAmount(l.unitPrice ?? l.price ?? l.amount) };
    })
    .filter((l) => l.description && l.unitPrice);
  return {
    supplier: text(o.supplier, 120),
    tin: text(o.tin, 20).toUpperCase().replace(/[^A-Z0-9]/g, ""),
    date: readDate(o.date),
    number: text(o.number, 60),
    currency: ((CURRENCIES as readonly string[]).includes(cur) ? cur : "GHS") as Currency,
    total: readAmount(o.total),
    vat: readAmount(o.vat) || "0.00",
    lines,
  };
}

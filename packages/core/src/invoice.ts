import { parseCurrency, parseRate, type Currency } from "./currency";
import { Dec, InvoiceError } from "./money";
import { quote, type Quote, type Totals } from "./quote";
import {
  cleanBlock,
  parseClient,
  parseDate,
  parseLines,
  parseTerms,
  parseTime,
  type Client,
  type Line,
  type Settings,
} from "./validate";

export type Status = "draft" | "issued" | "paid" | "void";

export interface Invoice {
  id: string;
  company: string; // the unit (entity id)
  number: string | null;
  status: Status;
  client: Client;
  lines: Line[];
  discountRate: string;
  withholdingAgent: boolean;
  supplyDate: string;
  supplyTime: string;
  dueDate: string;
  paymentTermsDays: number;
  notes: string;
  amountReceived: string;
  issuedOn: string | null;
  paidOn: string | null;
  voidedOn: string | null;
  issuer: Settings | null;
  totals: Totals | null;
  /** The currency the invoice is priced and paid in (GHS when missing), and cedis for 1 unit. */
  currency?: string;
  fxRate?: string;
  /** Fixed at issue for a foreign-currency invoice: the rate's date and source. */
  fx?: { currency: string; rate: string; rateDate: string; source: string } | null;
  /** The totals in cedis at the invoice's rate, for the books, VAT and reports. */
  totalsGhs?: Totals | null;
  issuedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Editable {
  client: Client;
  lines: Line[];
  discountRate: string;
  withholdingAgent: boolean;
  amountReceived: string;
  supplyDate: string;
  supplyTime: string;
  dueDate: string;
  paymentTermsDays: number;
  notes: string;
  currency: Currency;
  fxRate: string;
  quote: Quote;
}

export function parseEditable(payload: unknown, chargeVat = true): Editable {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new InvoiceError("Invoice details are invalid");
  const p = payload as Record<string, unknown>;
  const lines = parseLines(p.lines ?? []);
  const withholding = Boolean(p.withholdingAgent);
  const priced = quote(lines, p.discountRate ?? "0", withholding, chargeVat, p.amountReceived);
  const currency = parseCurrency(p.currency);
  return {
    client: parseClient(p.client),
    lines,
    discountRate: priced.totals.discountRate,
    withholdingAgent: withholding,
    amountReceived: priced.totals.amountReceived,
    supplyDate: parseDate(p.supplyDate, "Supply date"),
    supplyTime: parseTime(p.supplyTime || "09:00"),
    dueDate: parseDate(p.dueDate, "Due date"),
    paymentTermsDays: parseTerms(p.paymentTermsDays ?? 14),
    notes: cleanBlock(p.notes, "Notes", 1000),
    currency,
    // A draft may leave the rate blank; it is filled from the Bank of Ghana rate when issued.
    fxRate: currency === "GHS" || p.fxRate === undefined || p.fxRate === null || String(p.fxRate).trim() === "" ? (currency === "GHS" ? "1" : "") : parseRate(p.fxRate, currency),
    quote: priced,
  };
}

export function isoToday(now = new Date(), timeZone = "Africa/Accra"): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function blankInvoice(company: string, today: string, terms: number, nowIso: string): Invoice {
  return {
    id: crypto.randomUUID(),
    company,
    number: null,
    status: "draft",
    client: { name: "", address: "", tin: "", email: "", phone: "" },
    lines: [],
    discountRate: "0.00",
    withholdingAgent: false,
    supplyDate: today,
    supplyTime: "09:00",
    dueDate: addDays(today, terms),
    paymentTermsDays: terms,
    notes: "",
    amountReceived: "0.00",
    issuedOn: null,
    paidOn: null,
    voidedOn: null,
    issuer: null,
    totals: null,
    currency: "GHS",
    fxRate: "1",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function requireIssuable(invoice: Pick<Invoice, "client" | "lines" | "discountRate" | "withholdingAgent">): void {
  if (!invoice.client.name) throw new InvoiceError("Add the client name before issuing");
  const priced = quote(invoice.lines, invoice.discountRate, invoice.withholdingAgent);
  if (priced.pending) throw new InvoiceError("Finish every line, or remove the incomplete ones, before issuing");
  if (!priced.lines.length) throw new InvoiceError("Add at least one line before issuing");
  if ((Dec.parse(priced.totals.gross) ?? Dec.zero()).cmp(Dec.zero()) <= 0)
    throw new InvoiceError("The amount payable has to be greater than zero");
}

export function sameClient(left: Partial<Client>, right: Partial<Client>): boolean {
  const tl = (left.tin || "").trim().toUpperCase();
  const tr = (right.tin || "").trim().toUpperCase();
  if (tl && tr) return tl === tr;
  const nl = (left.name || "").trim().toLowerCase();
  const nr = (right.name || "").trim().toLowerCase();
  return Boolean(nl) && nl === nr;
}

/** Invoice number for a unit's prefix, e.g. GTC-2026-001. */
export function formatNumber(prefix: string, year: number, seq: number): string {
  if (!/^[A-Z]{2,5}$/.test(prefix)) throw new InvoiceError(`Bad unit prefix ${prefix}`, 500);
  return `${prefix}-${year}-${String(seq).padStart(3, "0")}`;
}
/** Gmail ignores dots and anything after "+" in the local part. */
export function normaliseEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    local = local.split("+")[0].replaceAll(".", "");
  }
  return `${local}@${domain}`;
}

/** The format a group address must have: name.word@gmail.com (e.g. amos.gileara@gmail.com). */
export function isApprovedFormat(email: string): boolean {
  return /^[a-z][a-z0-9]*\.[a-z0-9]+@gmail\.com$/.test(email.trim().toLowerCase());
}

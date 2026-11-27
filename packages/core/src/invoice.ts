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
  company: string;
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
  quote: Quote;
}

export function parseEditable(payload: unknown, chargeVat = true): Editable {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new InvoiceError("Invoice details are invalid");
  const p = payload as Record<string, unknown>;
  const lines = parseLines(p.lines ?? []);
  const withholding = Boolean(p.withholdingAgent);
  const priced = quote(lines, p.discountRate ?? "0", withholding, chargeVat, p.amountReceived);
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

export const COMPANY_PREFIX: Record<string, string> = {
  gileara: "GIL",
  fortitier: "FOR",
  salvation: "SAL",
};

export function formatNumber(company: string, year: number, seq: number): string {
  const prefix = COMPANY_PREFIX[company];
  if (!prefix) throw new InvoiceError(`Unknown company ${company}`, 500);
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

/** The format an approved address must have: name.gileara@gmail.com */
export function isApprovedFormat(email: string): boolean {
  return /^[a-z][a-z0-9]*\.gileara@gmail\.com$/.test(email.trim().toLowerCase());
}

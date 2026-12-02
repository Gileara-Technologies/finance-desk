import { InvoiceError, dumps, money, quantityOf } from "./money";

const LINE_ID = /^[A-Za-z0-9-]{8,64}$/;

const len = (s: string) => [...s].length;
const hasControl = (s: string, allowNewline = false) =>
  [...s].some((ch) => ch.charCodeAt(0) < 32 && !(allowNewline && ch === "\n"));

export function cleanText(value: unknown, name: string, limit: number, required = false): string {
  const text = String(value ?? "").replaceAll("\r\n", " ").replaceAll("\n", " ").trim();
  if (hasControl(text)) throw new InvoiceError(`${name} contains an unsupported character`);
  if (required && !text) throw new InvoiceError(`${name} is required`);
  if (len(text) > limit) throw new InvoiceError(`${name} is too long`);
  return text;
}

export function cleanBlock(value: unknown, name: string, limit: number): string {
  const text = String(value ?? "").replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  if (hasControl(text, true)) throw new InvoiceError(`${name} contains an unsupported character`);
  if (len(text) > limit) throw new InvoiceError(`${name} is too long`);
  return text;
}

export function cleanTin(value: unknown, name: string): string {
  const text = cleanText(value, name, 32);
  if (text && !/^[A-Za-z0-9\- ]+$/.test(text)) throw new InvoiceError(`${name} should be letters, numbers, or dashes`);
  return text;
}

export function cleanEmail(value: unknown): string {
  const text = cleanText(value, "Email", 120);
  if (text && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) throw new InvoiceError("Email does not look complete");
  return text;
}

export function cleanPhone(value: unknown, name = "Phone"): string {
  const raw = String(value ?? "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (hasControl(raw, true)) throw new InvoiceError(`${name} contains an unsupported character`);
  const numbers: string[] = [];
  for (let part of raw.split(/[\n,]+/)) {
    part = part.trim();
    if (!part) continue;
    if (!/^[0-9+\-() ]+$/.test(part)) throw new InvoiceError(`${name} should contain digits and a leading + only`);
    numbers.push(part);
  }
  const text = numbers.join("\n");
  if (len(text) > 160) throw new InvoiceError(`${name} is too long`);
  return text;
}

export function parseDate(value: unknown, name: string): string {
  const text = String(value ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return text;
  }
  throw new InvoiceError(`${name} must be a date in YYYY-MM-DD form`);
}

export function parseTime(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!/^\d{2}:\d{2}$/.test(text)) throw new InvoiceError("Supply time must be HH:MM");
  const [h, m] = text.split(":").map(Number);
  if (h > 23 || m > 59) throw new InvoiceError("Supply time must be HH:MM");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseTerms(value: unknown): number {
  const text = String(value ?? "").trim();
  if (!/^[+-]?\d+$/.test(text)) throw new InvoiceError("Payment terms must be a whole number of days");
  const days = Number(text);
  if (days < 0 || days > 180) throw new InvoiceError("Payment terms must be between 0 and 180 days");
  return days;
}

export type Group = "" | "core" | "addon" | "retainer";

export interface Line {
  id: string;
  catalogueId: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  unit: string;
  includes?: string[];
  group?: Group;
  amount?: string;
}

function group(raw: unknown): Group {
  const v = String(raw ?? "").trim().toLowerCase();
  return v === "core" || v === "addon" || v === "retainer" ? v : "";
}

function includes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw.slice(0, 16)) {
    if (typeof item !== "string") continue;
    const text = cleanText(item, "Included item", 180);
    if (text) out.push(text);
  }
  return out;
}

export function parseLines(rawLines: unknown): Line[] {
  if (!Array.isArray(rawLines)) throw new InvoiceError("Lines must be a list");
  if (rawLines.length > 40) throw new InvoiceError("An invoice can have at most 40 lines");
  const out: Line[] = [];
  const seen = new Set<string>();
  rawLines.forEach((raw, i) => {
    const index = i + 1;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new InvoiceError(`Line ${index} is invalid`);
    const r = raw as Record<string, unknown>;
    const description = cleanText(r.description, `Line ${index} description`, 240);
    const unit = cleanText(r.unit || "each", `Line ${index} unit`, 24) || "each";
    const quantity = String(r.quantity ?? "").trim().replaceAll(",", "");
    let price = String(r.unitPrice ?? "").trim().replaceAll(",", "").replace("GHS", "").trim();
    if (quantity) quantityOf(quantity);
    if (price) price = dumps(money(price, `Line ${index} unit price`));
    const catalogueId = r.catalogueId === "" || r.catalogueId == null ? null : cleanText(r.catalogueId, "Catalogue item", 64);
    const inc = includes(r.includes);
    const grp = group(r.group);
    let id = String(r.id ?? "");
    if (!LINE_ID.test(id) || seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    if (!description && !price) return; // a placeholder row is not a charge
    const line: Line = { id, catalogueId, description, quantity, unitPrice: price, unit };
    if (inc.length) line.includes = inc;
    if (grp) line.group = grp;
    out.push(line);
  });
  return out;
}

export interface Client {
  name: string;
  address: string;
  tin: string;
  email: string;
  phone: string;
}

export function parseClient(raw: unknown): Client {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (typeof r !== "object" || Array.isArray(r)) throw new InvoiceError("Client details are invalid");
  return {
    name: cleanText(r.name, "Client name", 160),
    address: cleanBlock(r.address, "Client address", 400),
    tin: cleanTin(r.tin, "Client TIN"),
    email: cleanEmail(r.email),
    phone: cleanPhone(r.phone, "Client phone"),
  };
}

export interface Settings {
  legalName: string;
  address: string;
  tin: string;
  email: string;
  phone: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankBranch: string;
  momoNetwork: string;
  momoNumber: string;
  momoName: string;
  paymentTermsDays: number;
  vatRegistered: boolean;
  /** When on, finance records VAT, NHIL and GETFund payments in the app. GRA clearance is separate. */
  onlineVatPayments: boolean;
  /** Unit display name when it differs from the legal name (a component). */
  brandName?: string;
  /** Legal name of the company a component belongs to. */
  serviceOf?: string;
  /** Optional strapline. */
  tagline?: string;
  /** The Company MD: gives operational oversight on expenditure requests. */
  mdEmail?: string;
}

/** Blank defaults. Real company details live only in the server database. */
export const BLANK_SETTINGS: Settings = {
  legalName: "",
  address: "",
  tin: "",
  email: "",
  phone: "",
  bankName: "",
  bankAccountName: "",
  bankAccountNumber: "",
  bankBranch: "",
  momoNetwork: "",
  momoNumber: "",
  momoName: "",
  paymentTermsDays: 14,
  vatRegistered: false,
  onlineVatPayments: false,
  tagline: "",
};

export function parseSettings(payload: unknown): Settings {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new InvoiceError("Company details are invalid");
  const p = payload as Record<string, unknown>;
  return {
    legalName: cleanText(p.legalName, "Legal name", 160, true),
    address: cleanBlock(p.address, "Address", 400),
    tin: cleanTin(p.tin, "Supplier TIN"),
    email: cleanEmail(p.email),
    phone: cleanPhone(p.phone),
    bankName: cleanText(p.bankName, "Bank name", 120),
    bankAccountName: cleanText(p.bankAccountName, "Account name", 160),
    bankAccountNumber: cleanText(p.bankAccountNumber, "Account number", 40),
    bankBranch: cleanText(p.bankBranch, "Branch", 120),
    momoNetwork: cleanText(p.momoNetwork, "MoMo network", 40),
    momoNumber: cleanPhone(p.momoNumber, "MoMo number"),
    momoName: cleanText(p.momoName, "MoMo name", 160),
    paymentTermsDays: parseTerms(p.paymentTermsDays ?? 14),
    vatRegistered: Boolean(p.vatRegistered),
    onlineVatPayments: Boolean(p.onlineVatPayments),
    tagline: cleanText(p.tagline, "Tagline", 120),
    mdEmail: cleanEmail(p.mdEmail),
  };
}

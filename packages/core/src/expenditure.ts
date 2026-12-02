// Expenditure request rules, ported from the expenditure desk (ExpenditureTool/model.py).
// Page 1 is the request; page 2's requesting-side blocks (departmental endorsement and
// operational review) are recorded here. Finance's blocks stay blank on the form.
import { parseCurrency, parseRate } from "./currency";
import { Dec, InvoiceError, dumps } from "./money";

export const TYPES = ["allowance", "advance", "reimbursement", "operational", "other"] as const;
export const DOCUMENTS = ["attached", "pending", "not_available"] as const;
export const ITEM_ROWS = 4;
/** A request can carry more lines than the paper form's four; the rest print on a schedule page. */
export const MAX_ITEMS = 40;
export const APPROVAL_BLOCKS = ["dept", "ops"] as const;
const MAX_TEXT = 2000;

export const REQUEST_TEXT = [
  "typeOther",
  "department",
  "project",
  "requester",
  "lineManager",
  "payee",
  "reason",
  "paymentRoute",
  "budgetLine",
  "missingEvidence",
  "supplierId",
  "lineManagerEmail",
] as const;
export const REQUEST_DATES = ["dateSubmitted", "dateRequired"] as const;
/** Fields copied from the requester's previous request into a new one. */
export const CARRIED = ["requester", "department", "lineManager", "lineManagerEmail", "paymentRoute"] as const;

export type ExpenseStatus =
  | "draft"
  | "returned"
  | "endorsement"
  | "ops"
  | "verification"
  | "authorisation"
  | "payment"
  | "paid"
  | "reconciled"
  | "rejected"
  | "cancelled"
  | "submitted"
  | "approved";

export interface ExpenseItem {
  description: string;
  qty: string;
  unit: string;
}

export interface ApprovalBlock {
  name: string;
  decision: string;
  date: string;
}

export interface ExpenseHistory {
  status: ExpenseStatus;
  on: string;
  by: string;
}

export interface ExpenseRequest {
  id: string;
  entityId: string;
  number: string | null;
  status: ExpenseStatus;
  types: string[];
  typeOther: string;
  department: string;
  project: string;
  requester: string;
  lineManager: string;
  /** The line manager as a Centra user: they approve the request first. */
  lineManagerEmail: string;
  payee: string;
  reason: string;
  paymentRoute: string;
  budgetLine: string;
  /** The supplier from the register, when the payee is one. Empty for a one-off payee. */
  supplierId?: string;
  missingEvidence: string;
  dateSubmitted: string;
  dateRequired: string;
  documents: string;
  items: ExpenseItem[];
  approvals: Record<(typeof APPROVAL_BLOCKS)[number], ApprovalBlock>;
  totals: { items: string[]; requested: string };
  history: ExpenseHistory[];
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
}

function text(value: unknown, label: string): string {
  if (value == null) return "";
  if (typeof value !== "string" && typeof value !== "number") throw new InvoiceError(`${label} must be text`);
  const t = String(value).trim();
  if ([...t].length > MAX_TEXT) throw new InvoiceError(`${label} is too long`);
  if ([...t].some((ch) => ch.charCodeAt(0) < 32 && ch !== "\n" && ch !== "\t")) throw new InvoiceError(`${label} contains an unsupported character`);
  return t;
}

function dateText(value: unknown, label: string): string {
  const t = text(value, label);
  if (!t) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) throw new InvoiceError(`${label} must be a date (YYYY-MM-DD)`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new InvoiceError(`${label} is not a real date`);
  return t;
}

function amount(value: unknown, label: string): Dec | null {
  const t = String(value ?? "").replaceAll(",", "").replace("GHS", "").trim();
  if (!t) return null;
  const d = Dec.parse(t);
  if (!d) throw new InvoiceError(`${label} must be a number`);
  if (d.isNeg()) throw new InvoiceError(`${label} must be zero or more`);
  return d;
}

export function computeExpenseTotals(items: ExpenseItem[]): { items: string[]; requested: string } {
  const rows: string[] = [];
  let grand = Dec.zero();
  let any = false;
  items.forEach((item, i) => {
    const qty = amount(item.qty, `Quantity on row ${i + 1}`);
    const unit = amount(item.unit, `Unit price on row ${i + 1}`);
    if (qty === null || unit === null) {
      rows.push("");
      return;
    }
    const total = qty.mul(unit).round(2);
    rows.push(dumps(total));
    grand = grand.add(total);
    any = true;
  });
  return { items: rows, requested: any ? dumps(grand) : "" };
}

export function blankExpense(id: string, entityId: string, today: string, by: string, nowIso: string): ExpenseRequest {
  return {
    id,
    entityId,
    number: null,
    status: "draft",
    types: [],
    typeOther: "",
    department: "",
    project: "",
    requester: "",
    lineManager: "",
    lineManagerEmail: "",
    payee: "",
    reason: "",
    paymentRoute: "",
    budgetLine: "",
    missingEvidence: "",
    dateSubmitted: today,
    dateRequired: "",
    documents: "",
    items: Array.from({ length: ITEM_ROWS }, () => ({ description: "", qty: "", unit: "" })),
    approvals: { dept: { name: "", decision: "", date: "" }, ops: { name: "", decision: "", date: "" } },
    totals: { items: Array(ITEM_ROWS).fill(""), requested: "" },
    history: [{ status: "draft", on: today, by }],
    requestedBy: by,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/** Apply page-1 fields (drafts only) from a request body. */
export function applyRequestFields(record: ExpenseRequest, body: Record<string, unknown>): ExpenseRequest {
  const next: ExpenseRequest = { ...record };
  for (const f of REQUEST_TEXT) if (f in body) next[f] = text(body[f], f);
  for (const f of REQUEST_DATES) if (f in body) next[f] = dateText(body[f], f);
  if ("types" in body) {
    const raw = Array.isArray(body.types) ? body.types : [];
    next.types = TYPES.filter((t) => raw.includes(t));
  }
  // A supplier's bill in another currency: kept beside the request, which stays in cedis.
  if ("billCurrency" in body) {
    const currency = parseCurrency(body.billCurrency);
    const r = next as ExpenseRequest & { billCurrency?: string; billRate?: string; billAmount?: string };
    if (currency === "GHS") {
      delete r.billCurrency;
      delete r.billRate;
      delete r.billAmount;
    } else {
      r.billCurrency = currency;
      r.billRate = String(body.billRate ?? "").trim() ? parseRate(body.billRate, currency, "Rate for the bill") : "";
      const amount = String(body.billAmount ?? "").replace(/,/g, "").trim();
      const d = amount ? Dec.parse(amount) : null;
      if (amount && (!d || d.cmp(Dec.zero()) <= 0)) throw new InvoiceError(`Give the bill's amount in ${currency}`);
      r.billAmount = d ? d.round(2).toFixed(2) : "";
    }
  }
  if ("documents" in body) next.documents = (DOCUMENTS as readonly string[]).includes(String(body.documents)) ? String(body.documents) : "";
  if ("items" in body) {
    const raw = Array.isArray(body.items) ? body.items : [];
    const items: ExpenseItem[] = [];
    if (raw.length > MAX_ITEMS) throw new InvoiceError(`A request can have up to ${MAX_ITEMS} lines. Split it into two requests.`);
    const rows = Math.max(ITEM_ROWS, raw.length);
    for (let i = 0; i < rows; i++) {
      const src = raw[i] && typeof raw[i] === "object" ? (raw[i] as Record<string, unknown>) : {};
      items.push({
        description: text(src.description, `Description on row ${i + 1}`),
        qty: text(src.qty, `Quantity on row ${i + 1}`),
        unit: text(src.unit, `Unit price on row ${i + 1}`),
      });
    }
    // Empty rows past the form's four are dropped, so the schedule lists only real lines.
    while (items.length > ITEM_ROWS && !items[items.length - 1].description && !items[items.length - 1].qty && !items[items.length - 1].unit) items.pop();
    computeExpenseTotals(items); // refuse bad numbers before they are stored
    next.items = items;
  }
  next.totals = computeExpenseTotals(next.items);
  return next;
}

/** Apply the requesting side's page-2 blocks (name, decision, date). */
export function applyEndorsements(record: ExpenseRequest, body: Record<string, unknown>): ExpenseRequest {
  const approvals = body.approvals;
  if (!approvals || typeof approvals !== "object") return record;
  const next = { ...record, approvals: { dept: { ...record.approvals.dept }, ops: { ...record.approvals.ops } } };
  for (const block of APPROVAL_BLOCKS) {
    const src = (approvals as Record<string, unknown>)[block];
    if (!src || typeof src !== "object") continue;
    const s = src as Record<string, unknown>;
    if ("name" in s) next.approvals[block].name = text(s.name, `${block} name`);
    if ("decision" in s) next.approvals[block].decision = text(s.decision, `${block} decision`);
    if ("date" in s) next.approvals[block].date = dateText(s.date, `${block} date`);
  }
  return next;
}

export function missingForSubmit(record: ExpenseRequest): string[] {
  const missing: string[] = [];
  if (!record.types.length) missing.push("transaction type");
  if (record.types.includes("other") && !record.typeOther) missing.push("what 'Other' means");
  const required: [keyof ExpenseRequest, string][] = [
    ["department", "department / component"],
    ["requester", "requesting officer"],
    ["payee", "payee"],
    ["dateRequired", "date funds required"],
    ["reason", "reason for request"],
  ];
  for (const [field, label] of required) if (!record[field]) missing.push(label);
  const totals = computeExpenseTotals(record.items);
  const hasLine = record.items.some((item, i) => item.description && totals.items[i] && (Dec.parse(totals.items[i]) ?? Dec.zero()).cmp(Dec.zero()) > 0);
  if (!hasLine) missing.push("an expenditure line with a description, quantity and unit price");
  if (record.documents === "not_available" && !record.missingEvidence) missing.push("why supporting documents are not available");
  return missing;
}

/** Who may move a request from one status to another. */
export const EXPENSE_TRANSITIONS: Record<"draft" | "submitted" | "approved" | "rejected" | "cancelled" | "paid", Partial<Record<ExpenseStatus, "staff" | "approver" | "finance">>> = {
  draft: { submitted: "staff" },
  submitted: { draft: "staff", approved: "approver", rejected: "approver", cancelled: "staff" },
  approved: { paid: "finance", cancelled: "finance" },
  rejected: { draft: "staff" },
  cancelled: {},
  paid: {},
};

export function expenseNumber(prefix: string, year: number, seq: number): string {
  return `EXP-${prefix}-${year}-${String(seq).padStart(3, "0")}`;
}

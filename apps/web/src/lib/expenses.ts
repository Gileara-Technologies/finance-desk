// The Expenditure page's helpers: the old page's labels and arithmetic, the unit's form PDF, and
// calls to endpoints that other pages own (suppliers, colleagues, budget, files, comments...).
// Those are sent untyped from here so their contracts can be registered by the page that moves
// them, without two pages editing the same lines of @finance-desk/contracts.
import type { ExpenseRequest, Unit } from "@finance-desk/contracts";
import { renderExpenseForm } from "@finance-desk/core/expform";
import formUrl from "../../../../packages/core/assets/expenditure-form.pdf?url";
import { ApiError } from "./api";
import { folderFor } from "./export";
import { address, desktop, requestInit, saveBlob } from "./platform";

export const ITEM_ROWS = 4;
export const MAX_ITEMS = 40;

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  returned: "Sent back",
  endorsement: "Endorsement",
  ops: "Operational review",
  verification: "Finance verification",
  authorisation: "Authorisation",
  payment: "Payment",
  paid: "Paid",
  reconciled: "Reconciled",
  rejected: "Rejected",
  cancelled: "Cancelled",
  submitted: "Endorsement",
  approved: "Payment",
};

export const STEP_LEAD: Record<string, string> = {
  endorsement: "The line manager named on the request approves it, or sends it back. Tick the box below if the Company MD must also see it.",
  ops: "The Company MD gives operational oversight: approve it, or send it back.",
  verification: "Finance checks the evidence and the amount.",
  authorisation: "Finance records the approved amount. It can be less than the amount asked for.",
  payment: "Finance records the payment. It cannot exceed the approved amount.",
  returned: "Correct it and submit again. The reference stays the same.",
};

export const TYPE_CHOICES: [string, string, string][] = [
  ["allowance", "Allowance", "Per diem, transport or similar paid to staff."],
  ["advance", "Advance", "Money given before spending; retired later with receipts."],
  ["reimbursement", "Reimbursement", "Paying someone back for what they already spent."],
  ["operational", "Operational expense", "Paying a supplier for goods or services."],
  ["other", "Other", "Something else: say what."],
];

export const APPROVALS: [string, string, string][] = [
  ["dept", "Departmental endorsement", "Department / component manager: confirms need and purpose"],
  ["ops", "Operational review (if required)", "Authorised operational reviewer"],
];

/** Signed steps as the Signatures block names them. */
export const STEP_NAME: Record<string, string> = { endorse: "Endorsed", review: "Operational review", verify: "Verified by finance", authorise: "Authorised", signOff: "Signed off" };

/** Words in an incomplete-submit refusal, and the field each points at. */
export const MISSING_MAP: [string, string][] = [
  ["transaction type", "types"],
  ["what 'other' means", "typeOther"],
  ["department", "department"],
  ["requesting officer", "requester"],
  ["payee", "payee"],
  ["date funds required", "dateRequired"],
  ["reason for request", "reason"],
  ["expenditure line", "items"],
  ["supporting documents", "missingEvidence"],
];

export const OPEN_STEPS = ["endorsement", "ops", "verification", "authorisation", "payment"];
const LISTED_OPEN = [...OPEN_STEPS, "submitted", "approved"];

/** The list filter's statuses, as the old page grouped them. */
export function statusMatches(filter: string, status: string) {
  if (!filter) return true;
  if (filter === "open") return LISTED_OPEN.includes(status);
  if (filter === "paid") return ["paid", "reconciled"].includes(status);
  if (filter === "closed") return ["rejected", "cancelled"].includes(status);
  return status === filter;
}

/** A typed amount: null when empty, NaN when it is not a number of zero or more. */
export function toNumber(text: unknown): number | null {
  const clean = String(text ?? "").replace(/,/g, "").replace(/GHS/i, "").trim();
  if (clean === "") return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

export const money = (n: number) => n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ghanaDate(iso: string | null | undefined) {
  if (!iso || iso.length !== 10) return iso || "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export const accraToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
export const refOf = (r: { number?: string | null }) => r.number || "Draft";

export type Line = { description: string; qty: string; unit: string };
export const lineTotal = (l: Line) => {
  const q = toNumber(l.qty);
  const u = toNumber(l.unit);
  if (q === null || u === null || Number.isNaN(q) || Number.isNaN(u)) return null;
  return Math.round(q * u * 100) / 100;
};

/** Send to the server and read its JSON answer, for endpoints without a contract here yet. */
export async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, unit?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(address(path), requestInit({ method, headers: { "Content-Type": "application/json", ...(unit ? { "X-Unit": unit } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  return data as T;
}

/** Send a file as the body, as the Files panel and the receipt reader do. */
export async function sendFile<T = Record<string, unknown>>(path: string, file: Blob, unit: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(address(path), requestInit({ method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-Unit": unit }, body: file }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  return data as T;
}

/** A stored file or picture as bytes, or null when there is none. */
export async function fetchBytes(path: string, unit: string): Promise<Uint8Array | null> {
  try {
    const init = requestInit();
    const res = await fetch(address(path), { ...init, headers: { ...(init.headers as Record<string, string>), "X-Unit": unit } });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export type Supplier = { id: string; name: string; tin?: string; whtCode?: string; bankName?: string; bankAccountName?: string; bankAccountNumber?: string; momoNetwork?: string; momoNumber?: string; momoName?: string };
export type WhtRate = { code: string; label: string; rate: number | string };
export type Colleague = { email: string; name?: string; title?: string };
export type BudgetLine = { name: string; kind: string; left: number };
export type Project = { code: string; name: string; active: boolean };
export type StandIn = { state: string; standIn: string; person: string; startsOn: string };
export type Settings = { tagline?: string; serviceOf?: string; legalName?: string };
export type Rates = { rates?: Record<string, number>; source?: string; date?: string };
export type Attachment = { id: string; name: string; size: number; uploadedBy: string; uploadedByName: string; uploadedAt: string };
export type Comment = { id: string; author: string; authorName: string; body: string; createdAt: string; removed: boolean };

/** "Name, Title" for a colleague, as the line manager is written on the form. */
export const colleagueLabel = (p: Colleague) => (p.name ? `${p.name}${p.title ? `, ${p.title}` : ""}` : p.email);

/** A supplier's bank and MoMo details as the payment route. */
export const routeOf = (x: Supplier) =>
  [x.bankAccountNumber ? `${x.bankName} ${x.bankAccountName} ${x.bankAccountNumber}`.trim() : "", x.momoNumber ? `${x.momoNetwork} MoMo ${x.momoNumber} (${x.momoName || x.name})` : ""].filter(Boolean).join("; ");

/** Cedis for one unit of a currency, from today's Bank of Ghana rates. */
export const cedisPer = (rates: Rates | undefined, code: string) => {
  const r = rates?.rates?.[code];
  return r ? (1 / r).toFixed(4) : "";
};

/** A photo made small enough to send: JPEG, at most `max` pixels a side and `limit` characters of base64. */
export async function shrinkImage(file: File, max = 1600, limit = 700_000): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (let q = 0.85; ; q -= 0.1) {
    const data = canvas.toDataURL("image/jpeg", Math.max(q, 0.3)).split(",")[1] ?? "";
    if (data.length <= limit || q <= 0.3) return data;
  }
}

let template: Uint8Array | null = null;

/** The request on the official form with the unit's brand, saved under the unit's Expenditure folder. */
export async function savePdf(record: ExpenseRequest, unit: Unit, settings: Settings | undefined): Promise<string> {
  if (!template) template = new Uint8Array(await (await fetch(formUrl)).arrayBuffer());
  const was = (record as ExpenseRequest & { brand?: { unit: string; name: string } }).brand;
  const asset = (name: string) => fetchBytes(`/api/units/${encodeURIComponent(was?.unit ?? unit.id)}/assets/${name}`, unit.id);
  const logo = (await asset("logo")) || (await asset("icon")) || undefined;
  const bytes = await renderExpenseForm(record as unknown as Parameters<typeof renderExpenseForm>[0], template, { unitName: was?.name ?? unit.name, tagline: settings?.tagline || "", logo });
  const name = `${record.number || `draft-${record.id.slice(0, 8)}`}.pdf`;
  const where = await saveBlob(new Blob([bytes as BlobPart], { type: "application/pdf" }), name, folderFor(unit, "Expenditure"));
  return desktop ? `PDF saved to ${where}` : `Downloaded ${name}.`;
}

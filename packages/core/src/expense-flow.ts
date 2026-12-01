// The expenditure process. Screens and the PDF follow this. They do not decide it.
//
// draft or returned
//   → endorsement          an approver, never the requester
//   → ops                  only if someone marked it required; otherwise recorded "Not required"
//   → verification         finance
//   → authorisation        finance, may be the same person, records the approved amount
//   → payment              finance records who was paid
//   → paid → reconciled
//
// send back from endorsement, ops, verification or authorisation returns the request
// to the requester and keeps the number. Reject and cancel keep the number too.
import { Dec, InvoiceError, dumps } from "./money";
import type { ExpenseRequest } from "./expenditure";

export const FLOW_STATUSES = [
  "draft",
  "returned",
  "endorsement",
  "ops",
  "verification",
  "authorisation",
  "payment",
  "paid",
  "reconciled",
  "rejected",
  "cancelled",
] as const;

export type FlowStatus = (typeof FLOW_STATUSES)[number];

export type FlowAction =
  | "submit"
  | "endorse"
  | "review"
  | "verify"
  | "authorise"
  | "signOff"
  | "retire"
  | "pay"
  | "reconcile"
  | "awaitingEvidence"
  | "addEvidence"
  | "fileEvidence"
  | "sendBack"
  | "reject"
  | "cancel";

export type FlowRole = "staff" | "approver" | "finance";

export interface FlowActor {
  email: string;
  /** Highest role on the unit. Admin counts as finance. */
  role: FlowRole;
}

export interface FlowInput {
  decision?: string;
  /** Requester at submit, or endorser, may mark operational review required. */
  opsRequired?: boolean;
  approvedAmount?: string;
  payment?: {
    recipient?: string;
    method?: string;
    date?: string;
    voucher?: string;
    amount?: string;
    /** Withholding tax rate in percent ("3", "7.5"); empty or "0" when nothing is withheld. */
    whtRate?: string;
    /** VAT on the supplier's invoice that the company can claim back (input VAT), GHS. */
    inputVat?: string;
  };
  evidence?: { name?: string; note?: string };
  signature?: string;
  /**
   * Set by the server only, never from the request body: the amount rules in force on the
   * unit, and for a sign-off, which tier and on whose behalf (a stand-in signs for someone away).
   */
  tiers?: ApprovalTier[];
  signoff?: { tier: string; onBehalfOf?: string };
  /** Retiring a staff advance: what was spent (with receipts) and what came back in cash. */
  retirement?: { spent?: string; returned?: string; date?: string; note?: string };
}

export interface Retirement {
  spent: string;
  returned: string;
  date: string;
  note: string;
  by: string;
}

/** "Over GHS 10,000 also needs a director": a sign-off by one of the named people before authorisation. */
export interface ApprovalTier {
  /** Requests above this amount (GHS, "10000.00") need this sign-off. */
  over: string;
  label: string;
  approvers: string[];
}

export interface Signoff {
  tier: string;
  over: string;
  by: string;
  onBehalfOf: string;
  on: string;
  decision: string;
}

export interface Waiting {
  step: FlowStatus;
  role: FlowRole;
  /** The requester must not take this step, even if they hold the role. */
  notRequester: boolean;
  emailStep: string;
}

const STEP_EMAIL: Record<string, string> = {
  endorsement: "endorsement",
  ops: "operational review",
  verification: "finance verification",
  authorisation: "spend authorisation",
  payment: "payment",
  returned: "your correction",
};

export interface EvidenceItem {
  id: string;
  name: string;
  note: string;
  addedBy: string;
  addedAt: string;
}

export interface FlowRecord extends ExpenseRequest {
  status: FlowStatus;
  opsRequired: boolean;
  approvedAmount: string;
  financeStatus: "" | "not_yet_released" | "awaiting_evidence" | "paid" | "reconciled";
  payment: {
    recipient: string;
    method: string;
    date: string;
    voucher: string;
    /** The gross amount settled: what the expense cost. */
    amount: string;
    whtRate?: string;
    /** Withheld and owed to the GRA. The supplier receives amount minus withheld. */
    withheld?: string;
    net?: string;
    inputVat?: string;
  };
  steps: { step: string; by: string; on: string; decision: string; signature?: string }[];
  /** The same packet every later step sees. It is not copied off the request. */
  evidence: EvidenceItem[];
  evidenceFiledAt: string;
  evidenceWaiver: string;
  /** Sign-offs required by amount rules, collected while the request waits for authorisation. */
  signoffs: Signoff[];
  /** For a staff advance: how it has been accounted for since it was paid. */
  retirements: Retirement[];
}

function need(text: string | undefined, label: string): string {
  const value = String(text ?? "").trim();
  if (!value) throw new InvoiceError(`${label} is required`);
  if ([...value].length > 2000) throw new InvoiceError(`${label} is too long`);
  return value;
}

function moneyOf(value: string | undefined, label: string, max: Dec): string {
  const parsed = Dec.parse(String(value ?? "").replaceAll(",", "").replace("GHS", "").trim());
  if (!parsed) throw new InvoiceError(`${label} must be a number`);
  if (parsed.cmp(Dec.zero()) <= 0) throw new InvoiceError(`${label} must be greater than zero`);
  const rounded = parsed.round(2);
  if (rounded.cmp(max) > 0) throw new InvoiceError(`${label} cannot be more than ${dumps(max)}`);
  return dumps(rounded);
}

function requested(record: ExpenseRequest): Dec {
  return Dec.parse(record.totals.requested || "0") ?? Dec.zero();
}

function isRequester(record: ExpenseRequest, actor: FlowActor): boolean {
  return actor.email.trim().toLowerCase() === record.requestedBy.trim().toLowerCase();
}

function rank(role: FlowRole): number {
  return role === "finance" ? 3 : role === "approver" ? 2 : 1;
}

function has(actor: FlowActor, needed: FlowRole): boolean {
  return rank(actor.role) >= rank(needed);
}

function denyOwn(record: ExpenseRequest, actor: FlowActor): void {
  if (isRequester(record, actor)) throw new InvoiceError("You cannot take this step on your own request", 403);
}

function stamp(record: FlowRecord, step: string, actor: FlowActor, on: string, decision: string, status: FlowStatus, signature = ""): FlowRecord {
  return {
    ...record,
    status,
    history: [...record.history, { status, on, by: actor.email }],
    steps: [...record.steps, { step, by: actor.email, on, decision, signature: signature.slice(0, 40000) }],
  };
}

export function waitingOn(record: Pick<FlowRecord, "status">): Waiting | null {
  const step = record.status;
  if (step === "endorsement" || step === "ops") {
    return { step, role: "approver", notRequester: true, emailStep: STEP_EMAIL[step] };
  }
  if (step === "verification" || step === "authorisation" || step === "payment") {
    return { step, role: "finance", notRequester: false, emailStep: STEP_EMAIL[step] };
  }
  if (step === "returned") return { step, role: "staff", notRequester: false, emailStep: STEP_EMAIL[step] };
  return null;
}

/** What the email may say. No client, amount, or account number. */
export function waitingEmail(number: string | null, record: Pick<FlowRecord, "status">): string | null {
  const waiting = waitingOn(record);
  if (!waiting || !number) return null;
  return `${number} is waiting for ${waiting.emailStep}. Open Centra.`;
}

export function applyExpenseAction(record: ExpenseRequest, action: FlowAction, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  const current = normalise(record);
  if (action === "submit") return submit(current, actor, input, today);
  if (action === "endorse") return endorse(current, actor, input, today);
  if (action === "review") return review(current, actor, input, today);
  if (action === "verify") return verify(current, actor, input, today);
  if (action === "authorise") return authorise(current, actor, input, today);
  if (action === "signOff") return signOff(current, actor, input, today);
  if (action === "retire") return retire(current, actor, input, today);
  if (action === "pay") return pay(current, actor, input, today);
  if (action === "reconcile") return reconcile(current, actor, today);
  if (action === "awaitingEvidence") return awaiting(current, actor, today);
  if (action === "addEvidence") return addEvidence(current, actor, input, today);
  if (action === "fileEvidence") return fileEvidence(current, actor, today);
  if (action === "sendBack") return sendBack(current, actor, input, today);
  if (action === "reject") return reject(current, actor, input, today);
  if (action === "cancel") return cancel(current, actor, input, today);
  throw new InvoiceError("That step is not part of an expenditure request");
}

function evidenceOpen(status: FlowStatus): boolean {
  return status === "draft" || status === "returned" || status === "endorsement" || status === "ops" || status === "verification" || status === "authorisation" || status === "payment";
}

function addEvidence(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (!evidenceOpen(record.status)) throw new InvoiceError("Evidence cannot be added after the request is closed", 409);
  if (!has(actor, "staff")) throw new InvoiceError("This needs the staff role on this unit", 403);
  const name = need(input.evidence?.name, "Evidence name");
  const item: EvidenceItem = {
    id: `ev-${record.evidence.length + 1}-${today}`,
    name,
    note: String(input.evidence?.note ?? "").trim(),
    addedBy: actor.email,
    addedAt: today,
  };
  const documents = record.documents === "pending" || record.documents === "" ? "attached" : record.documents;
  return { ...record, documents, evidence: [...record.evidence, item] };
}

function fileEvidence(record: FlowRecord, actor: FlowActor, today: string): FlowRecord {
  const ready = record.status === "verification" || record.status === "authorisation" || record.status === "payment";
  if (!ready) throw new InvoiceError("Finance files the evidence once the request reaches finance", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  if (record.documents !== "not_available" && record.evidence.length === 0) {
    throw new InvoiceError("There is no evidence on this request to file");
  }
  return { ...record, evidenceFiledAt: today };
}

function evidenceBlocksPayment(record: FlowRecord): string | null {
  if (record.documents === "not_available") return null;
  if (record.documents !== "attached" && record.documents !== "pending") return null;
  if (record.evidenceWaiver) return null;
  if (record.evidence.length === 0) return "Add the supporting document before this can be paid";
  if (!record.evidenceFiledAt) return "Finance has not filed the evidence yet";
  return null;
}

function submit(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "draft" && record.status !== "returned") {
    throw new InvoiceError("Only a draft can be submitted", 409);
  }
  if (!has(actor, "staff")) throw new InvoiceError("This needs the staff role on this unit", 403);
  if (record.documents === "attached" && record.evidence.length === 0) {
    throw new InvoiceError("Tick attached only after the supporting document is on the request");
  }
  const opsRequired = Boolean(record.opsRequired || input.opsRequired);
  return stamp({ ...record, opsRequired, dateSubmitted: today }, "submit", actor, today, opsRequired ? "Operational review required" : "", "endorsement");
}

function endorse(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "endorsement") throw new InvoiceError("This request is not waiting for endorsement", 409);
  if (!has(actor, "approver")) throw new InvoiceError("This needs the approver role on this unit", 403);
  denyOwn(record, actor);
  const decision = need(input.decision, "Endorsement");
  const opsRequired = Boolean(record.opsRequired || input.opsRequired);
  const next: FlowRecord = {
    ...record,
    opsRequired,
    approvals: { ...record.approvals, dept: { name: actor.email, decision, date: today } },
  };
  const signed = String(input.signature || "");
  if (opsRequired) return stamp(next, "endorse", actor, today, decision, "ops", signed);
  next.approvals = { ...next.approvals, ops: { name: "", decision: "Not required", date: today } };
  return stamp(next, "endorse", actor, today, decision, "verification", signed);
}

function review(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "ops") throw new InvoiceError("Operational review was not required", 409);
  if (!has(actor, "approver")) throw new InvoiceError("This needs the approver role on this unit", 403);
  denyOwn(record, actor);
  const decision = need(input.decision, "Operational review");
  const next: FlowRecord = {
    ...record,
    approvals: { ...record.approvals, ops: { name: actor.email, decision, date: today } },
  };
  return stamp(next, "review", actor, today, decision, "verification", String(input.signature || ""));
}

function verify(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "verification") throw new InvoiceError("Finance cannot verify this until the earlier steps are done", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  const decision = need(input.decision, "Finance verification");
  return stamp(record, "verify", actor, today, decision, "authorisation", String(input.signature || ""));
}

function authorise(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "authorisation") throw new InvoiceError("This request is not waiting for authorisation", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  const pending = pendingSignoffs(record, input.tiers || []);
  if (pending.length) throw new InvoiceError(`This needs sign-off from ${pending.map((t) => t.label).join(" and ")} before it can be authorised`, 409);
  const decision = need(input.decision, "Authorisation");
  const approvedAmount = moneyOf(input.approvedAmount, "Approved amount", requested(record));
  return stamp({ ...record, approvedAmount }, "authorise", actor, today, decision, "payment", String(input.signature || ""));
}

/** The tiers this request is over that nobody has signed yet, lowest first. */
export function pendingSignoffs(record: Pick<FlowRecord, "totals"> & { signoffs?: Signoff[] }, tiers: ApprovalTier[]): ApprovalTier[] {
  const amount = Dec.parse(record.totals?.requested || "0") ?? Dec.zero();
  const signed = new Set((record.signoffs || []).map((s) => s.tier.toLowerCase()));
  return tiers
    .filter((t) => {
      const over = Dec.parse(t.over);
      return over && amount.cmp(over) > 0 && !signed.has(t.label.toLowerCase());
    })
    .sort((a, b) => (Dec.parse(a.over) ?? Dec.zero()).cmp(Dec.parse(b.over) ?? Dec.zero()));
}

function signOff(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "authorisation") throw new InvoiceError("Sign-offs are given once finance has verified the request", 409);
  denyOwn(record, actor);
  const label = String(input.signoff?.tier || "");
  const tier = pendingSignoffs(record, input.tiers || []).find((t) => t.label.toLowerCase() === label.toLowerCase());
  if (!tier) throw new InvoiceError("That sign-off is not needed on this request", 409);
  const onBehalfOf = String(input.signoff?.onBehalfOf || "");
  if (onBehalfOf && onBehalfOf.toLowerCase() === record.requestedBy.toLowerCase()) throw new InvoiceError("You cannot sign for the person who raised the request", 403);
  const decision = need(input.decision, "Sign-off");
  const signoff: Signoff = { tier: tier.label, over: tier.over, by: actor.email, onBehalfOf, on: today, decision };
  const next = { ...record, signoffs: [...record.signoffs, signoff] };
  const said = onBehalfOf ? `${tier.label}: ${decision} (for ${onBehalfOf})` : `${tier.label}: ${decision}`;
  return { ...stamp(next, "signOff", actor, today, said, "authorisation", String(input.signature || "")), status: "authorisation" };
}

/** What is still to be accounted for on a paid staff advance. */
export function advanceOutstanding(record: Pick<FlowRecord, "types" | "status" | "payment"> & { retirements?: Retirement[] }): Dec {
  if (!record.types.includes("advance") || (record.status !== "paid" && record.status !== "reconciled")) return Dec.zero();
  const paid = Dec.parse(record.payment?.amount || "0") ?? Dec.zero();
  const done = (record.retirements || []).reduce((s, r) => s.add(Dec.parse(r.spent) ?? Dec.zero()).add(Dec.parse(r.returned) ?? Dec.zero()), Dec.zero());
  return paid.sub(done);
}

function retire(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (!record.types.includes("advance")) throw new InvoiceError("Only a staff advance is retired", 409);
  if (record.status !== "paid" && record.status !== "reconciled") throw new InvoiceError("An advance is retired after it has been paid", 409);
  if (!has(actor, "finance")) throw new InvoiceError("Finance records the retirement of an advance", 403);
  const r = input.retirement ?? {};
  const read = (v: string | undefined, label: string) => {
    const t = String(v ?? "").replaceAll(",", "").trim();
    if (!t) return Dec.zero();
    const d = Dec.parse(t);
    if (!d || d.cmp(Dec.zero()) < 0) throw new InvoiceError(`${label} must be an amount of zero or more`);
    return d.round(2);
  };
  const spent = read(r.spent, "Amount spent");
  const returned = read(r.returned, "Cash returned");
  if (spent.add(returned).cmp(Dec.zero()) <= 0) throw new InvoiceError("Enter what was spent, what was returned, or both");
  const outstanding = advanceOutstanding(record);
  if (spent.add(returned).cmp(outstanding) > 0) throw new InvoiceError(`That is more than the ${dumps(outstanding)} still to be accounted for`);
  const date = need(r.date, "Date of the retirement");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) throw new InvoiceError("Enter the date of the retirement, not in the future");
  const item: Retirement = { spent: dumps(spent), returned: dumps(returned), date, note: String(r.note ?? "").trim().slice(0, 300), by: actor.email };
  const next = { ...record, retirements: [...record.retirements, item] };
  return { ...stamp(next, "retire", actor, today, `Retired ${dumps(spent)} spent, ${dumps(returned)} returned`, record.status), status: record.status };
}

function pay(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status !== "payment") throw new InvoiceError("This request is not waiting for payment", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  const blocked = evidenceBlocksPayment(record);
  if (blocked) throw new InvoiceError(blocked, 409);
  const payment = input.payment ?? {};
  const cap = Dec.parse(record.approvedAmount) ?? Dec.zero();
  const amount = moneyOf(payment.amount, "Amount paid", cap);
  const gross = Dec.parse(amount) as Dec;
  const rateText = String(payment.whtRate ?? "").replace("%", "").trim() || "0";
  const rate = Dec.parse(rateText);
  if (!rate || rate.cmp(Dec.zero()) < 0 || rate.cmp(Dec.parse("25") as Dec) > 0) throw new InvoiceError("Withholding rate must be between 0 and 25 percent");
  const withheld = gross.mul(rate).mul(Dec.parse("0.01") as Dec).round(2);
  const net = gross.sub(withheld);
  let inputVat = "";
  if (String(payment.inputVat ?? "").trim()) {
    const vat = Dec.parse(String(payment.inputVat).replaceAll(",", "").trim());
    if (!vat || vat.cmp(Dec.zero()) < 0 || vat.cmp(gross) > 0) throw new InvoiceError("Input VAT must be a number no more than the amount paid");
    inputVat = dumps(vat.round(2));
  }
  const filled = {
    recipient: need(payment.recipient, "Payment recipient"),
    method: need(payment.method, "Payment method"),
    date: need(payment.date, "Payment date"),
    voucher: String(payment.voucher ?? "").trim(),
    amount,
    whtRate: dumps(rate.round(2)),
    withheld: dumps(withheld),
    net: dumps(net),
    inputVat,
  };
  const said = withheld.cmp(Dec.zero()) > 0 ? `${filled.method} ${dumps(net)} (withheld ${dumps(withheld)})` : `${filled.method} ${amount}`;
  return stamp({ ...record, payment: filled, financeStatus: "paid" }, "pay", actor, today, said, "paid");
}

function reconcile(record: FlowRecord, actor: FlowActor, today: string): FlowRecord {
  if (record.status !== "paid") throw new InvoiceError("Only a paid request can be reconciled", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  return stamp({ ...record, financeStatus: "reconciled" }, "reconcile", actor, today, "Reconciled", "reconciled");
}

function awaiting(record: FlowRecord, actor: FlowActor, today: string): FlowRecord {
  if (record.status !== "payment") throw new InvoiceError("Evidence is recorded while the request is waiting for payment", 409);
  if (!has(actor, "finance")) throw new InvoiceError("This needs the finance role on this unit", 403);
  return { ...stamp({ ...record, financeStatus: "awaiting_evidence" }, "awaitingEvidence", actor, today, "Awaiting evidence", "payment"), status: "payment" };
}

function sendBack(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  const open = record.status === "endorsement" || record.status === "ops" || record.status === "verification" || record.status === "authorisation";
  if (!open) throw new InvoiceError("This request cannot be sent back", 409);
  const needed: FlowRole = record.status === "endorsement" || record.status === "ops" ? "approver" : "finance";
  if (!has(actor, needed)) throw new InvoiceError(`This needs the ${needed} role on this unit`, 403);
  if (needed === "approver") denyOwn(record, actor);
  const decision = need(input.decision, "Reason for sending it back");
  // The amount may change before it comes back, so sign-offs are given again.
  return stamp({ ...record, signoffs: [] }, "sendBack", actor, today, decision, "returned", String(input.signature || ""));
}

function reject(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  const open = record.status === "endorsement" || record.status === "ops" || record.status === "verification" || record.status === "authorisation";
  if (!open) throw new InvoiceError("This request cannot be rejected", 409);
  const needed: FlowRole = record.status === "endorsement" || record.status === "ops" ? "approver" : "finance";
  if (!has(actor, needed)) throw new InvoiceError(`This needs the ${needed} role on this unit`, 403);
  if (needed === "approver") denyOwn(record, actor);
  const decision = need(input.decision, "Reason for rejection");
  return stamp(record, "reject", actor, today, decision, "rejected", String(input.signature || ""));
}

function cancel(record: FlowRecord, actor: FlowActor, input: FlowInput, today: string): FlowRecord {
  if (record.status === "paid" || record.status === "reconciled" || record.status === "rejected" || record.status === "cancelled") {
    throw new InvoiceError(`A ${record.status} request cannot be cancelled`, 409);
  }
  const requester = isRequester(record, actor);
  const beforeFinance = record.status === "draft" || record.status === "returned" || record.status === "endorsement";
  if (beforeFinance) {
    if (!requester && !has(actor, "approver")) throw new InvoiceError("Only the requester or an approver can cancel it at this step", 403);
  } else if (!has(actor, "finance")) {
    throw new InvoiceError("Only finance can cancel it once finance has it", 403);
  }
  const decision = need(input.decision ?? "Cancelled", "Reason for cancellation");
  return stamp(record, "cancel", actor, today, decision, "cancelled");
}

export function normalise(record: ExpenseRequest): FlowRecord {
  const raw = record as ExpenseRequest & Partial<FlowRecord>;
  const legacy: Record<string, FlowStatus> = { submitted: "endorsement", approved: "payment" };
  const status = (legacy[record.status] ?? record.status) as FlowStatus;
  if (!FLOW_STATUSES.includes(status)) throw new InvoiceError(`Unknown expenditure status ${record.status}`, 500);
  return {
    ...record,
    status,
    opsRequired: Boolean(raw.opsRequired),
    approvedAmount: raw.approvedAmount || "",
    financeStatus: raw.financeStatus || (status === "paid" ? "paid" : status === "reconciled" ? "reconciled" : status === "payment" ? "not_yet_released" : ""),
    payment: raw.payment || { recipient: "", method: "", date: "", voucher: "", amount: "" },
    steps: raw.steps || [],
    evidence: raw.evidence || [],
    evidenceFiledAt: raw.evidenceFiledAt || "",
    evidenceWaiver: raw.evidenceWaiver || "",
    signoffs: raw.signoffs || [],
    retirements: raw.retirements || [],
  };
}

export function pageOneEditable(status: string): boolean {
  return status === "draft" || status === "returned";
}

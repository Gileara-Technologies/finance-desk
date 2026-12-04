// Centra Finance's contracts, added as each page moves from the old screens (docs/UPGRADE-PLAN.md,
// Phase 3). A route may be described here before it leaves legacy.ts: the typed client does not
// care which router answers.
import { z } from "zod";

// ---- the Tracker (GET /api/tracker) ----

export const TrackerKind = z.enum(["expense", "request"]);

/** One request on the Tracker: where it is, how long it has waited, and whose step is next. */
export const TrackerItem = z
  .object({
    type: TrackerKind,
    id: z.string(),
    unitId: z.string(),
    unitName: z.string(),
    unitPrefix: z.string(),
    number: z.string().nullable(),
    title: z.string(),
    amount: z.string(),
    status: z.string(),
    statusLabel: z.string(),
    stage: z.number(),
    stages: z.array(z.string()),
    open: z.boolean(),
    requestedBy: z.string(),
    requestedByName: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    daysWaiting: z.number(),
    /** Raised by this person. */
    mine: z.boolean(),
    /** The next step is this person's to take. */
    actionable: z.boolean(),
    nextStep: z.string(),
    /** The old page that opens it, e.g. expenditure.html?open=… */
    link: z.string(),
  })
  .passthrough();
export type TrackerItem = z.infer<typeof TrackerItem>;

export const Tracker = z.object({
  items: z.array(TrackerItem),
  counts: z.object({ needsMe: z.number(), mine: z.number(), open: z.number(), stuck: z.number() }),
});
export type Tracker = z.infer<typeof Tracker>;

// ---- your saved signature (GET/PUT /api/me/signature) ----

export const SavedSignature = z.object({ signature: z.string() });
export type SavedSignature = z.infer<typeof SavedSignature>;
/** A PNG data URL, or "" to remove the saved one. */
export const PutSignature = z.object({ signature: z.string().max(400_000) });

// ---- a step on an expenditure request (POST /api/expenses/:id/act, still in legacy.ts) ----

export const ExpenseAction = z.enum(["endorse", "review", "verify", "authorise", "signOff", "retire", "pay", "reconcile", "sendBack", "reject", "cancel", "addEvidence", "fileEvidence", "awaitingEvidence"]);
export type ExpenseAction = z.infer<typeof ExpenseAction>;
export const ExpenseAct = z.object({ action: ExpenseAction, decision: z.string().optional(), signature: z.string().optional() }).passthrough();
export type ExpenseAct = z.input<typeof ExpenseAct>;
/** The request as it stands after the step; its full shape is described when Expenditure moves. */
export const ExpenseAfterAct = z.object({ id: z.string(), status: z.string(), number: z.string().nullable().optional() }).passthrough();

// ---- Finance home (GET /api/finance/home, for the unit in X-Unit) ----

export const ActivityItem = z
  .object({
    id: z.string(),
    unitId: z.string().nullable(),
    unitName: z.string(),
    kind: z.string(),
    recordId: z.string().nullable(),
    action: z.string(),
    summary: z.string(),
    actor: z.string(),
    actorName: z.string(),
    at: z.string(),
  })
  .passthrough();
export type ActivityItem = z.infer<typeof ActivityItem>;

export const VatPosition = z.object({ collected: z.string(), remitted: z.string(), balance: z.string() }).passthrough();
export type VatPosition = z.infer<typeof VatPosition>;

/** Everything Finance home shows, in one trip: each role's figures, what waits on you, and recent activity. */
export const FinanceHome = z.object({
  unit: z.object({ id: z.string(), name: z.string(), legalName: z.string() }),
  role: z.string(),
  /** Issued invoices not yet received, this unit and those beneath it, in cedis. */
  outstanding: z.string(),
  invoices: z.number(),
  /** Expenditure requests in this unit still moving through approval. */
  moving: z.number(),
  /** Your own requests: open in any unit; returned, drafts and paid in this one. */
  mine: z.object({ open: z.number(), returned: z.number(), drafts: z.number(), paid: z.number() }),
  /** Requests whose next step is yours, in every unit; the first eight. */
  waiting: z.object({ count: z.number(), items: z.array(TrackerItem) }),
  activity: z.array(ActivityItem),
  /** Finance and admins, when online VAT payment is on for the company. */
  vat: VatPosition.nullable(),
});
export type FinanceHome = z.infer<typeof FinanceHome>;

/** Recording a VAT payment made on the GRA portal (POST /api/vat/payments, still in legacy.ts until Tax moves). */
export const RecordVatPayment = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, "an amount like 1250.00"),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date"),
  reference: z.string().trim().min(1, "the portal reference").max(80),
});

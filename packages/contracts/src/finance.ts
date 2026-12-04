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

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

// ---- Insights (GET /api/insights?scope=all|unit&unit=…&year=…) ----

export const InsightsQuery = z.object({
  scope: z.enum(["all", "unit"]).default("all"),
  unit: z.string().optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
});
export type InsightsQuery = z.input<typeof InsightsQuery>;

const money = z.string();
/** Reporting from the register for every unit the person can see, or one unit and those beneath it. */
export const Insights = z.object({
  year: z.number(),
  scope: z.enum(["all", "unit"]),
  unitCount: z.number(),
  kpis: z
    .object({
      invoiced: money,
      revenue: money,
      received: money,
      outstanding: money,
      overdue: money,
      invoiceCount: z.number(),
      collectionRate: z.number(),
      dso: z.number(),
      spent: money,
      committed: money,
      pending: money,
      netCash: money,
      taxCollected: money,
      taxRemitted: money,
    })
    .partial(),
  monthly: z.array(z.object({ month: z.string(), invoiced: money, received: money, spent: money })),
  ageing: z.object({ current: money, d30: money, d60: money, d90: money, older: money }),
  overdue: z.array(z.object({ number: z.string().nullable(), client: z.string(), dueDate: z.string(), daysLate: z.number(), balance: money, unitName: z.string() })),
  debtors: z.array(z.object({ client: z.string(), balance: money, invoices: z.number(), oldestDays: z.number() })),
  spendByType: z.array(z.object({ type: z.string(), label: z.string(), amount: money, requests: z.number() })),
  byUnit: z.array(z.object({ unitId: z.string(), name: z.string(), prefix: z.string(), invoiced: money, received: money, spent: money })),
  pipeline: z.record(z.string(), z.number()),
  taxToRemit: money,
});
export type Insights = z.infer<typeof Insights>;

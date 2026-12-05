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

// ---- expenditure requests (/api/expenses…, for the unit in X-Unit) ----

export const ExpenseStatus = z.enum(["draft", "returned", "endorsement", "ops", "verification", "authorisation", "payment", "paid", "reconciled", "rejected", "cancelled", "submitted", "approved"]);
export type ExpenseStatus = z.infer<typeof ExpenseStatus>;

/** A request in the list: enough to find it. */
export const ExpenseSummary = z.object({
  id: z.string(),
  number: z.string().nullable(),
  status: z.string(),
  payee: z.string(),
  purpose: z.string(),
  total: z.string(),
  dateSubmitted: z.string(),
  requestedBy: z.string(),
});
export type ExpenseSummary = z.infer<typeof ExpenseSummary>;
export const ExpenseList = z.object({ requests: z.array(ExpenseSummary) });

export const ExpenseLine = z.object({ description: z.string(), qty: z.string(), unit: z.string() });
export type ExpenseLine = z.infer<typeof ExpenseLine>;
const ApprovalBlock = z.object({ name: z.string(), decision: z.string(), date: z.string() }).partial();

/** Where a request stands against its cost centre's budget (the Company MD sees it when over). */
export const CostCentreCheck = z.object({ found: z.boolean(), over: z.boolean(), code: z.string(), name: z.string(), budget: z.string(), used: z.string(), amount: z.string(), left: z.string(), message: z.string() });
/** Where a request stands against its budget line. */
export const BudgetLineCheck = z.object({ line: z.string(), found: z.boolean(), control: z.string(), over: z.boolean(), message: z.string() }).passthrough();
export const SignoffNeeded = z.object({ over: z.string(), label: z.string(), approvers: z.array(z.string()), approverNames: z.array(z.string()).optional() });
export const SignoffGiven = z.object({ tier: z.string(), over: z.string(), by: z.string(), onBehalfOf: z.string(), on: z.string(), decision: z.string() });
export const ExpenseStep = z.object({ step: z.string(), by: z.string(), on: z.string(), decision: z.string(), signature: z.string().optional(), byName: z.string().optional() }).passthrough();
export const Retirement = z.object({ spent: z.string(), returned: z.string(), date: z.string(), note: z.string(), by: z.string() });
export const EvidenceItem = z.object({ id: z.string(), name: z.string(), note: z.string(), addedBy: z.string(), addedAt: z.string() }).passthrough();

/**
 * One expenditure request as the server keeps it, with what it works out when sending it: the cost
 * centre and budget checks, the Company MD, who signed each step, pending sign-offs and, for a staff
 * advance, what is still to be accounted for. A brand-new draft carries only the stored fields.
 */
export const ExpenseRequest = z
  .object({
    id: z.string(),
    entityId: z.string(),
    number: z.string().nullable(),
    status: ExpenseStatus,
    types: z.array(z.string()),
    typeOther: z.string(),
    department: z.string(),
    project: z.string(),
    requester: z.string(),
    lineManager: z.string(),
    lineManagerEmail: z.string().optional(),
    payee: z.string(),
    reason: z.string(),
    paymentRoute: z.string(),
    budgetLine: z.string(),
    supplierId: z.string().optional(),
    missingEvidence: z.string(),
    dateSubmitted: z.string(),
    dateRequired: z.string(),
    documents: z.string(),
    billCurrency: z.string().optional(),
    billAmount: z.string().optional(),
    billRate: z.string().optional(),
    items: z.array(ExpenseLine),
    approvals: z.record(z.string(), ApprovalBlock),
    totals: z.object({ items: z.array(z.string()), requested: z.string() }),
    history: z.array(z.object({ status: z.string(), on: z.string(), by: z.string() }).passthrough()),
    requestedBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    opsRequired: z.boolean().optional(),
    approvedAmount: z.string().optional(),
    payment: z.object({ recipient: z.string(), method: z.string(), date: z.string(), voucher: z.string(), amount: z.string() }).passthrough().optional(),
    evidence: z.array(EvidenceItem).optional(),
    steps: z.array(ExpenseStep).optional(),
    signoffs: z.array(SignoffGiven).optional(),
    retirements: z.array(Retirement).optional(),
    costCentre: CostCentreCheck.nullable().optional(),
    budgetCheck: BudgetLineCheck.nullable().optional(),
    mdEmail: z.string().nullable().optional(),
    advanceOutstanding: z.string().nullable().optional(),
    signoffsNeeded: z.array(SignoffNeeded).optional(),
  })
  .passthrough();
export type ExpenseRequest = z.infer<typeof ExpenseRequest>;

/** Saving page 1 of a draft or returned request. expectedUpdatedAt refuses a save over someone else's. */
export const ExpenseFields = z
  .object({
    expectedUpdatedAt: z.string().optional(),
    types: z.array(z.string()).optional(),
    items: z.array(ExpenseLine.partial()).optional(),
    approvals: z.record(z.string(), ApprovalBlock).optional(),
  })
  .catchall(z.unknown());
export type ExpenseFields = z.input<typeof ExpenseFields>;

export const ExpenseAction = z.enum(["submit", "endorse", "review", "verify", "authorise", "signOff", "retire", "pay", "reconcile", "sendBack", "reject", "cancel", "addEvidence", "fileEvidence", "awaitingEvidence"]);
export type ExpenseAction = z.infer<typeof ExpenseAction>;
/** A step on a request: the rules of who may take it are the server's (apps/server/src/expenditure.ts). */
export const ExpenseAct = z
  .object({
    action: ExpenseAction,
    decision: z.string().optional(),
    signature: z.string().optional(),
    opsRequired: z.boolean().optional(),
    approvedAmount: z.string().optional(),
    tier: z.string().optional(),
    payment: z.object({ recipient: z.string(), method: z.string(), date: z.string(), amount: z.string(), voucher: z.string(), whtRate: z.string(), inputVat: z.string() }).partial().optional(),
    evidence: z.object({ name: z.string(), note: z.string() }).partial().optional(),
    retirement: z.object({ spent: z.string(), returned: z.string(), date: z.string(), note: z.string() }).partial().optional(),
  })
  .passthrough();
export type ExpenseAct = z.input<typeof ExpenseAct>;
/** Kept for older imports: a step answers with the whole request. */
export const ExpenseAfterAct = ExpenseRequest;
export const ExpenseSubmit = z.object({ opsRequired: z.boolean().optional() });

/** Saved request templates (GET/POST /api/me/templates, DELETE /api/me/templates/:id, still in legacy.ts). */
export const ExpenseTemplate = z
  .object({ id: z.string(), name: z.string(), payee: z.string().optional(), types: z.array(z.string()).optional(), items: z.array(ExpenseLine.partial()).optional() })
  .passthrough();
export type ExpenseTemplate = z.infer<typeof ExpenseTemplate>;
export const ExpenseTemplates = z.object({ templates: z.array(ExpenseTemplate) });
export const SaveExpenseTemplate = z.object({ unitId: z.string(), name: z.string(), request: z.record(z.string(), z.unknown()) });
export const SavedExpenseTemplate = z.object({ name: z.string(), replaced: z.boolean().optional() }).passthrough();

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

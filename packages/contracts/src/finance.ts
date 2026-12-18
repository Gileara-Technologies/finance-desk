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
  /** What the company's settings say about tax, for Finance and admins: a TIN on file and VAT registration. */
  tax: z.object({ tinOnFile: z.boolean(), vatRegistered: z.boolean(), onlineVat: z.boolean() }).nullable(),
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

// ---- Invoices (GET /api/bootstrap, /api/invoices*, /api/quote, /api/clients*, /api/receipts) ----

const text = z.string();
const maybe = z.string().nullable();

/** An invoice's figures, worked out by @finance-desk/core on the server. Amounts are decimal strings. */
export const InvoiceTotals = z
  .object({
    subtotal: text,
    discountRate: text,
    discount: text,
    taxable: text,
    nhil: text,
    getfund: text,
    vat: text,
    totalTax: text,
    vatRegistered: z.boolean(),
    gross: text,
    withholding: z.boolean(),
    withholdingTax: text,
    payToGileara: text,
    remitToGra: text,
    amountReceived: text,
    balanceDue: text,
  })
  .passthrough();
export type InvoiceTotals = z.infer<typeof InvoiceTotals>;

export const InvoiceLine = z
  .object({
    id: text,
    catalogueId: maybe,
    description: text,
    quantity: text,
    unitPrice: text,
    unit: text,
    includes: z.array(text).optional(),
    group: text.optional(),
    amount: text.optional(),
  })
  .passthrough();
export type InvoiceLine = z.infer<typeof InvoiceLine>;

export const InvoiceClient = z.object({ name: text, address: text, tin: text, email: text, phone: text }).passthrough();
export type InvoiceClient = z.infer<typeof InvoiceClient>;

/** A unit's details as printed on an invoice (frozen on the invoice once issued). */
export const InvoiceIssuer = z
  .object({
    legalName: text,
    address: text,
    tin: text,
    email: text,
    phone: text,
    bankName: text,
    bankAccountName: text,
    bankAccountNumber: text,
    bankBranch: text,
    momoNetwork: text,
    momoNumber: text,
    momoName: text,
    paymentTermsDays: z.number(),
    vatRegistered: z.boolean(),
    brandName: text.optional(),
    serviceOf: text.optional(),
  })
  .passthrough();
export type InvoiceIssuer = z.infer<typeof InvoiceIssuer>;

/** One payment received on an invoice. A mistake is reversed with a reason, never deleted. */
export const InvoiceReceipt = z
  .object({
    id: text,
    invoiceId: text,
    receivedOn: text,
    amount: text,
    method: text,
    methodLabel: text,
    reference: text,
    note: text,
    recordedBy: text,
    recordedByName: text,
    reversed: z.boolean(),
    reversedBy: maybe,
    reversedByName: text,
    reversalReason: text,
  })
  .passthrough();
export type InvoiceReceipt = z.infer<typeof InvoiceReceipt>;

export const InvoiceStatus = z.enum(["draft", "issued", "paid", "void"]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

export const Invoice = z
  .object({
    id: text,
    company: text,
    number: maybe,
    status: InvoiceStatus,
    client: InvoiceClient,
    lines: z.array(InvoiceLine),
    discountRate: text,
    withholdingAgent: z.boolean(),
    supplyDate: text,
    supplyTime: text,
    dueDate: text,
    paymentTermsDays: z.number(),
    notes: text,
    amountReceived: text,
    issuedOn: maybe.optional(),
    paidOn: maybe.optional(),
    voidedOn: maybe.optional(),
    issuer: InvoiceIssuer.nullable(),
    totals: InvoiceTotals.nullable(),
    pending: z.boolean().optional(),
    currency: text.optional(),
    fxRate: text.optional(),
    fx: z.object({ currency: text, rate: text, rateDate: text, source: text }).passthrough().nullable().optional(),
    totalsGhs: InvoiceTotals.nullable().optional(),
    amountCredited: text.optional(),
    receipts: z.array(InvoiceReceipt).optional(),
    requestId: text.optional(),
    requestNumber: text.optional(),
    createdAt: text,
    updatedAt: text,
  })
  .passthrough();
export type Invoice = z.infer<typeof Invoice>;

/** One invoice in the list, with the figures an export needs without opening each one. */
export const InvoiceListItem = z
  .object({
    id: text,
    number: maybe,
    status: InvoiceStatus,
    clientName: text,
    supplyDate: text,
    updatedAt: text,
    gross: text,
    clientTin: text,
    issuedOn: maybe,
    dueDate: text,
    paidOn: maybe,
    taxable: text,
    tax: text,
    received: text,
    balance: text,
    currency: text,
    grossGhs: text,
    balanceGhs: text,
  })
  .passthrough();
export type InvoiceListItem = z.infer<typeof InvoiceListItem>;

export const InvoiceListing = z.object({ invoices: z.array(InvoiceListItem), nextNumber: text, total: z.number(), more: z.boolean(), next: maybe }).passthrough();
export type InvoiceListing = z.infer<typeof InvoiceListing>;

/** A saved client, with whether they withhold tax. */
export const SavedClient = InvoiceClient.extend({ id: text, withholdingAgent: z.boolean().optional() }).passthrough();
export type SavedClient = z.infer<typeof SavedClient>;
export const SavedClients = z.object({ clients: z.array(SavedClient) }).passthrough();
export const SaveClientAnswer = z.object({ clients: z.array(SavedClient), saved: text }).passthrough();
export const DeleteClientAnswer = z.object({ clients: z.array(SavedClient), deleted: text }).passthrough();

/** A priced item in the unit's catalogue. */
export const CatalogueItem = z
  .object({
    id: text,
    package: text,
    name: text,
    description: text,
    unitPrice: text,
    unit: text,
    group: text.optional(),
    includes: z.array(text).optional(),
    annualDiscount: z.union([z.number(), text]).optional().nullable(),
  })
  .passthrough();
export type CatalogueItem = z.infer<typeof CatalogueItem>;

/** The Invoices page's first load. */
export const InvoicesBootstrap = z
  .object({
    settings: InvoiceIssuer,
    catalogue: z.array(CatalogueItem),
    catalogueSource: text,
    clients: z.array(SavedClient),
    invoices: z.array(InvoiceListItem),
    nextNumber: text,
    invoicesTotal: z.number(),
    invoicesMore: z.boolean(),
    invoicesNext: maybe,
    user: z.object({ email: text, role: text }),
  })
  .passthrough();
export type InvoicesBootstrap = z.infer<typeof InvoicesBootstrap>;

/** The figures for a draft as it is typed, and this client's issued invoices this year. */
export const InvoiceQuote = z
  .object({
    lines: z.array(InvoiceLine),
    totals: InvoiceTotals,
    pending: z.boolean(),
    yearToDate: z.object({ prior: text, withThis: text, threshold: text, over: z.boolean() }),
  })
  .passthrough();
export type InvoiceQuote = z.infer<typeof InvoiceQuote>;

/** A draft's fields as the page sends them; the server checks every one (parseEditable). */
export const InvoiceDraft = z
  .object({
    expectedUpdatedAt: text.optional(),
    id: text.optional(),
    client: InvoiceClient.partial().optional(),
    lines: z.array(z.object({ id: text }).passthrough()).optional(),
    discountRate: text.optional(),
    amountReceived: text.optional(),
    withholdingAgent: z.boolean().optional(),
    currency: text.optional(),
    fxRate: text.optional(),
    supplyDate: text.optional(),
    supplyTime: text.optional(),
    dueDate: text.optional(),
    paymentTermsDays: z.number().optional(),
    notes: text.optional(),
  })
  .passthrough();
export type InvoiceDraft = z.infer<typeof InvoiceDraft>;

export const SaveClient = z
  .object({ id: text.optional(), name: text, address: text.optional(), tin: text.optional(), email: text.optional(), phone: text.optional(), withholdingAgent: z.boolean().optional() })
  .passthrough();
export const RecordPayment = z.object({ receivedOn: text, amount: text, rate: text.optional(), method: text, reference: text.optional(), note: text.optional() }).passthrough();
export const ReversePayment = z.object({ reason: text }).passthrough();

export const PaymentsReceived = z
  .object({ from: text, to: text, receipts: z.array(InvoiceReceipt.extend({ invoiceNumber: maybe, client: text, currency: text }).passthrough()), total: text })
  .passthrough();
export type PaymentsReceived = z.infer<typeof PaymentsReceived>;

/** Email to the client: the drafted message and the emails sent before. */
export const InvoiceEmailDraft = z
  .object({
    draft: z.object({ kind: text, to: text, subject: text, text: text, number: maybe, client: text, replyTo: text, balance: text, canPayOnline: z.boolean() }).passthrough(),
    emails: z.array(z.object({ id: text, kind: text, to: text, subject: text, sentBy: text, sentAt: text, status: text, openedAt: maybe, opens: z.number() }).passthrough()),
  })
  .passthrough();
export type InvoiceEmailDraft = z.infer<typeof InvoiceEmailDraft>;
export const SendInvoiceEmail = z
  .object({ kind: z.enum(["invoice", "reminder"]).optional(), to: text, cc: text.optional(), note: text.optional(), payLink: z.boolean().optional(), pdf: text.optional(), fileName: text.optional() })
  .passthrough();
export const InvoiceEmailSent = z.object({ id: text, kind: text, to: text, cc: z.array(text), subject: text, payLink: z.boolean(), number: maybe }).passthrough();

export const InvoiceProject = z.object({ projectId: maybe }).passthrough();
export const TagInvoiceProject = z.object({ projectId: text }).passthrough();

/** A link the client opens to pay online, and the payments started through it. */
export const PayLinkState = z
  .object({
    active: z.boolean(),
    createdAt: maybe,
    attempts: z.array(z.object({ reference: text, amount: text, status: text, channel: maybe, at: text, note: maybe }).passthrough()),
  })
  .passthrough();
export type PayLinkState = z.infer<typeof PayLinkState>;
export const PayLinkMade = z.object({ url: text }).passthrough();
export const PayLinkRevoked = z.object({ revoked: z.number() }).passthrough();

export const CreditNote = z
  .object({ id: text, number: text, issuedOn: text, reason: text, amount: text, taxable: text, nhil: text, getfund: text, vat: text, tax: text, refund: text, refundMethod: maybe, refundReference: maybe })
  .passthrough();
export type CreditNote = z.infer<typeof CreditNote>;
export const InvoiceCreditNotes = z.object({ invoiceNumber: maybe, status: text, creditNotes: z.array(CreditNote), creditable: text, outstanding: text }).passthrough();
export type InvoiceCreditNotes = z.infer<typeof InvoiceCreditNotes>;
export const RaiseCreditNote = z
  .object({ full: z.boolean().optional(), amount: text.optional(), reason: text, date: text.optional(), refundMethod: text.optional(), refundReference: text.optional() })
  .passthrough();
export const CreditNoteRaised = CreditNote.extend({ invoiceNumber: text }).passthrough();

// Still served by legacy.ts, and used by the Invoices page.
export const FxRates = z.object({ base: text, date: text, source: text, rates: z.record(text, z.number()) }).passthrough();
export const ProjectList = z.object({ projects: z.array(z.object({ id: text, code: text, name: text, active: z.boolean() }).passthrough()) }).passthrough();
export const RecurringList = z.object({ schedules: z.array(z.object({ id: text, sourceInvoiceId: text, active: z.boolean(), everyLabel: text, nextOn: maybe }).passthrough()) }).passthrough();
export const NewRecurring = z.object({ every: text, startOn: text, endsOn: text.optional(), autoIssue: z.boolean().optional(), sourceInvoiceId: text }).passthrough();
export const RecurringMade = z.object({ everyLabel: text, startsOn: text, autoIssue: z.boolean() }).passthrough();
export const AttachmentList = z
  .object({ attachments: z.array(z.object({ id: text, name: text, size: z.number(), uploadedBy: text, uploadedByName: text, uploadedAt: text }).passthrough()), storage: z.boolean(), closed: z.boolean() })
  .passthrough();
export type AttachmentList = z.infer<typeof AttachmentList>;
export const AttachmentSaved = z.object({ id: text }).passthrough();
export const CommentList = z
  .object({ comments: z.array(z.object({ id: text, author: text, authorName: text, body: text, createdAt: text, removed: z.boolean() }).passthrough()) })
  .passthrough();
export type CommentList = z.infer<typeof CommentList>;
export const NewComment = z.object({ body: text }).passthrough();
export const CommentSaved = z.object({ id: text }).passthrough();

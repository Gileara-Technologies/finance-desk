// Centra Procurement (0.18): requisitions, sourcing for the five methods, bids and evaluation,
// awards, supplier vetting, framework agreements and the procurement policy.
// docs/PROCUREMENT-0.18-PLAN.md holds the governance these follow.
import { z } from "zod";
import { FlowStatus } from "./hr-pay";
import { LeaveStep } from "./hr-leave";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-04");
const optionalDate = z.union([date, z.literal("")]).optional().default("");
/** An amount in cedis, as typed: "1,250.50". Checked and rounded by the server. */
const amount = z.string().trim().min(1, "Enter the amount").max(20);
const text = (max: number) => z.string().trim().max(max);

export const ProcCategory = z.enum(["goods", "services", "works"]);
export type ProcCategory = z.infer<typeof ProcCategory>;
export const PROC_CATEGORY_LABEL: Record<ProcCategory, string> = { goods: "Goods", services: "Services", works: "Works" };

export const ProcMethod = z.enum(["petty", "rfq", "rft", "rfp", "direct", "call_off"]);
export type ProcMethod = z.infer<typeof ProcMethod>;
export const PROC_METHOD_LABEL: Record<ProcMethod, string> = {
  petty: "Petty cash (single quote)",
  rfq: "Request for Quotation (RFQ)",
  rft: "Request for Tender (RFT / ITT)",
  rfp: "Request for Proposal (RFP)",
  direct: "Direct procurement / single source",
  call_off: "Call-off under a framework agreement",
};
export const EventMethod = z.enum(["rfq", "rft", "rfp", "direct", "call_off"]);
export type EventMethod = z.infer<typeof EventMethod>;

export const DirectGround = z.enum(["sole_source", "compatibility", "emergency", "specialist", "failed_competition"]);
export type DirectGround = z.infer<typeof DirectGround>;
export const DIRECT_GROUND_LABEL: Record<DirectGround, string> = {
  sole_source: "Sole source: only one supplier can provide it",
  compatibility: "Compatibility or continuation with what we already have",
  emergency: "Emergency: unforeseeable, delay causes loss or danger",
  specialist: "Specialist or confidential work",
  failed_competition: "A competition drew no responsive bids",
};

export const RequisitionStatus = z.enum(["draft", "pending", "approved", "declined", "withdrawn", "sourcing", "ordered", "cancelled"]);
export type RequisitionStatus = z.infer<typeof RequisitionStatus>;
export const REQUISITION_STATUS_LABEL: Record<RequisitionStatus, string> = { draft: "Draft", pending: "Awaiting approval", approved: "Approved, with Procurement", declined: "Declined", withdrawn: "Withdrawn", sourcing: "Sourcing", ordered: "Ordered", cancelled: "Cancelled" };

export const EventStatus = z.enum(["draft", "open", "evaluation", "pending", "awarded", "declined", "cancelled"]);
export type EventStatus = z.infer<typeof EventStatus>;
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = { draft: "Draft", open: "Open for bids", evaluation: "Evaluation", pending: "Award awaiting approval", awarded: "Awarded", declined: "Award declined", cancelled: "Cancelled" };

export const VettingStatus = z.enum(["prospective", "approved", "suspended", "debarred"]);
export type VettingStatus = z.infer<typeof VettingStatus>;
export const VETTING_STATUS_LABEL: Record<VettingStatus, string> = { prospective: "Prospective", approved: "Approved", suspended: "Suspended", debarred: "Debarred" };

export const CheckKey = z.enum(["registration", "tin", "tax_clearance", "ssnit", "vat", "bank", "licence"]);
export type CheckKey = z.infer<typeof CheckKey>;
export const CHECK_LABEL: Record<CheckKey, string> = {
  registration: "Business registration (Registrar of Companies)",
  tin: "TIN or Ghana Card PIN",
  tax_clearance: "GRA Tax Clearance Certificate",
  ssnit: "SSNIT clearance",
  vat: "VAT registration",
  bank: "Bank letter or cancelled cheque",
  licence: "Sector licence",
};

// ---- the policy ----

export const ProcPolicy = z.object({
  /** Upper limits of the micro, small and medium bands, in cedis; above medium is large. */
  bands: z.object({ micro: amount, small: amount, medium: amount }),
  minQuotes: z.object({ small: z.number().int().min(1).max(10), medium: z.number().int().min(1).max(10), large: z.number().int().min(1).max(20) }),
  panel: z.object({ medium: z.number().int().min(1).max(10), large: z.number().int().min(1).max(15) }),
  rfp: z.object({ quality: z.number().int().min(0).max(100), cost: z.number().int().min(0).max(100), passMark: z.number().int().min(0).max(100) }),
  /** Tax and SSNIT clearance are required for awards from this amount. */
  clearanceFrom: amount,
  splitDays: z.number().int().min(0).max(365),
  clearanceWarnDays: z.number().int().min(0).max(365),
  frameworkWarnDays: z.number().int().min(0).max(365),
  frameworkMonths: z.number().int().min(1).max(60),
  tolerancePercent: amount,
  toleranceAmount: amount,
  emergencyDays: z.number().int().min(1).max(60),
  giftLimit: amount,
  retentionYears: z.number().int().min(1).max(30),
});
export type ProcPolicy = z.infer<typeof ProcPolicy>;

export const ProcPolicyView = z.object({ entityId: z.string(), entityName: z.string(), policy: ProcPolicy, source: z.enum(["company", "group", "default"]), canEdit: z.boolean(), updatedBy: z.string().nullable(), updatedAt: z.string().nullable() });
export type ProcPolicyView = z.infer<typeof ProcPolicyView>;

// ---- options ----

export const ProcOptions = z.object({
  units: z.array(z.object({ id: z.string(), name: z.string(), path: z.array(z.string()), legalId: z.string(), role: z.string(), team: z.boolean() })),
  /** A company's service units and component units, which a requisition can be raised for. */
  orgUnits: z.array(z.object({ id: z.string(), name: z.string(), type: z.enum(["service", "component"]), legalId: z.string() })),
  /** The holding company, which can also buy for the whole group. */
  holdingId: z.string().nullable(),
  team: z.boolean(),
  people: z.array(z.object({ email: z.string(), name: z.string() })),
});
export type ProcOptions = z.infer<typeof ProcOptions>;

// ---- requisitions ----

export const ProcLine = z.object({ description: text(240).min(1, "Say what is needed"), qty: z.string().trim().max(20).default("1"), unitPrice: z.string().trim().max(20) });
export type ProcLine = z.input<typeof ProcLine>;

export const RequisitionInput = z.object({
  entityId: z.string().min(1, "Choose the company or unit"),
  category: ProcCategory,
  title: text(160).min(3, "Give it a short title"),
  justification: text(2000).min(5, "Say why it is needed"),
  lines: z.array(ProcLine).min(1, "Add what is needed").max(30),
  costCentre: text(60).optional().default(""),
  /** The service or component unit of the company it is raised for. */
  orgUnitId: z.string().optional().default(""),
  /** A holding-company purchase that serves every company in the group. */
  forGroup: z.boolean().optional().default(false),
  neededBy: optionalDate,
  /** Blank: Centra suggests the method from the value. */
  method: z.union([ProcMethod, z.literal("")]).optional().default(""),
  directGround: z.union([DirectGround, z.literal("")]).optional().default(""),
  directEvidence: text(2000).optional().default(""),
  frameworkId: z.string().optional().default(""),
  /** Send for approval now, instead of keeping a draft. */
  submit: z.boolean().optional().default(false),
});
export type RequisitionInput = z.input<typeof RequisitionInput>;

export const Requisition = z.object({
  id: z.string(),
  number: z.string().nullable(),
  entityId: z.string(),
  entityName: z.string(),
  category: ProcCategory,
  title: z.string(),
  justification: z.string(),
  lines: z.array(z.object({ description: z.string(), qty: z.string(), unitPrice: z.string(), total: z.string() })),
  estimate: z.string(),
  band: z.enum(["micro", "small", "medium", "large"]),
  suggestedMethod: ProcMethod,
  method: ProcMethod,
  costCentre: z.string(),
  orgUnitId: z.string().nullable(),
  orgUnitName: z.string().nullable(),
  /** Who it is for, in words: "Gileara", "Studio, a unit of Gileara", "The whole group". */
  forLabel: z.string(),
  forGroup: z.boolean(),
  neededBy: z.string().nullable(),
  directGround: DirectGround.nullable(),
  directEvidence: z.string(),
  frameworkId: z.string().nullable(),
  status: RequisitionStatus,
  requestedBy: z.string(),
  requestedByName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Earlier requisitions in the split window for something similar: a warning, not a block. */
  splitWarning: z.string().nullable(),
  flow: z.lazy(() => ProcApproval).nullable(),
  events: z.array(z.object({ id: z.string(), number: z.string(), method: EventMethod, status: EventStatus })),
  can: z.object({ edit: z.boolean(), submit: z.boolean(), cancel: z.boolean(), source: z.boolean() }),
});
export type Requisition = z.infer<typeof Requisition>;

export const RequisitionList = z.object({ requisitions: z.array(Requisition.omit({ flow: true, lines: true })), team: z.boolean() });
export type RequisitionList = z.infer<typeof RequisitionList>;

// ---- approvals ----

export const ProcApprovalKind = z.enum(["requisition", "award"]);
export type ProcApprovalKind = z.infer<typeof ProcApprovalKind>;
export const PROC_APPROVAL_KIND_LABEL: Record<ProcApprovalKind, string> = { requisition: "Requisition", award: "Award" };

export const ProcApproval = z.object({
  id: z.string(),
  kind: ProcApprovalKind,
  recordId: z.string(),
  title: z.string(),
  entityName: z.string(),
  details: z.array(z.object({ label: z.string(), value: z.string() })),
  chainTitle: z.string(),
  steps: z.array(LeaveStep),
  step: z.number().nullable(),
  status: FlowStatus,
  requestedBy: z.string(),
  requestedByName: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string(),
  link: z.string(),
  can: z.object({ decide: z.boolean(), withdraw: z.boolean() }),
});
export type ProcApproval = z.infer<typeof ProcApproval>;
export const ProcApprovals = z.object({ waiting: z.array(ProcApproval), mine: z.array(ProcApproval), recent: z.array(ProcApproval) });
export type ProcApprovals = z.infer<typeof ProcApprovals>;
export const ProcDecide = z.object({ decision: z.enum(["approve", "decline"]), note: text(1000).optional().default("") });
export type ProcDecide = z.input<typeof ProcDecide>;

// ---- suppliers and vetting ----

export const VettingCheck = z.object({ ref: text(120).optional().default(""), expiresOn: optionalDate, recordedBy: z.string().optional(), recordedAt: z.string().optional() });
export const ProcSupplier = z.object({
  id: z.string(),
  name: z.string(),
  tin: z.string(),
  phone: z.string(),
  email: z.string(),
  address: z.string(),
  whtCode: z.string(),
  vatRegistered: z.boolean(),
  hasBank: z.boolean(),
  active: z.boolean(),
  status: VettingStatus,
  categories: z.array(ProcCategory),
  checks: z.record(z.string(), VettingCheck),
  /** Checks that have lapsed or will within the warning period. */
  expiring: z.array(z.object({ check: CheckKey, expiresOn: z.string(), lapsed: z.boolean() })),
  /** What is still missing before it can be approved. */
  missing: z.array(z.string()),
  relatedParties: z.string(),
  bankEnteredBy: z.string().nullable(),
  bankConfirmedBy: z.string().nullable(),
  bankConfirmedAt: z.string().nullable(),
  statusNote: z.string(),
  carriedOver: z.boolean(),
  rating: z.number().nullable(),
  ratingCount: z.number(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
});
export type ProcSupplier = z.infer<typeof ProcSupplier>;
export const ProcSupplierList = z.object({ company: z.string(), legalId: z.string(), suppliers: z.array(ProcSupplier), canVet: z.boolean() });
export type ProcSupplierList = z.infer<typeof ProcSupplierList>;

export const NewProcSupplier = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: text(120).min(2, "Enter the supplier's name"),
  tin: text(20).optional().default(""),
  phone: text(40).optional().default(""),
  email: text(120).optional().default(""),
  address: text(300).optional().default(""),
  bankName: text(80).optional().default(""),
  bankAccountName: text(120).optional().default(""),
  bankAccountNumber: text(40).optional().default(""),
  bankBranch: text(80).optional().default(""),
  momoNetwork: text(30).optional().default(""),
  momoNumber: text(20).optional().default(""),
  momoName: text(120).optional().default(""),
  vatRegistered: z.boolean().optional().default(false),
  categories: z.array(ProcCategory).min(1, "Choose what it supplies"),
  note: text(500).optional().default(""),
});
export type NewProcSupplier = z.input<typeof NewProcSupplier>;

export const VettingInput = z.object({
  categories: z.array(ProcCategory).min(1, "Choose what it supplies"),
  relatedParties: text(1000),
  checks: z.partialRecord(CheckKey, VettingCheck),
});
export type VettingInput = z.input<typeof VettingInput>;

export const SupplierStatusInput = z.object({ status: VettingStatus, note: text(500).optional().default("") });
export type SupplierStatusInput = z.input<typeof SupplierStatusInput>;

// ---- sourcing events ----

export const EventInput = z.object({
  entityId: z.string().min(1, "Choose the company or unit"),
  requisitionId: z.string().optional().default(""),
  method: EventMethod,
  category: ProcCategory,
  title: text(160).min(3, "Give it a title"),
  scope: text(4000).optional().default(""),
  closesOn: optionalDate,
  invited: z.array(z.string()).max(50).optional().default([]),
  panel: z.array(z.string().email("Panel members are named by email")).max(15).optional().default([]),
  /** RFP weights; framework terms when the award sets up a framework agreement. */
  framework: z.object({ months: z.number().int().min(1).max(60), perOrder: amount, ceiling: amount }).nullable().optional().default(null),
  directGround: z.union([DirectGround, z.literal("")]).optional().default(""),
  directEvidence: text(2000).optional().default(""),
  /** Call-off: the framework, and the order's value. */
  frameworkId: z.string().optional().default(""),
  amount: z.string().trim().max(20).optional().default(""),
});
export type EventInput = z.input<typeof EventInput>;

export const BidInput = z.object({
  supplierId: z.string().min(1, "Choose the supplier"),
  amount,
  receivedOn: date,
  reference: text(120).optional().default(""),
  notes: text(1000).optional().default(""),
  responsive: z.boolean().optional().default(true),
});
export type BidInput = z.input<typeof BidInput>;

export const DeclareInput = z.object({ conflict: z.boolean(), detail: text(1000).optional().default("") });
export type DeclareInput = z.input<typeof DeclareInput>;
export const ProcScoreInput = z.object({ bidId: z.string().min(1), score: z.number().min(0).max(100), note: text(500).optional().default("") });
export type ProcScoreInput = z.input<typeof ProcScoreInput>;
export const RecommendInput = z.object({ bidId: z.string().min(1, "Choose the bid to recommend"), reason: text(2000).min(5, "Say why this bid") });
export type RecommendInput = z.input<typeof RecommendInput>;

export const ProcBid = z.object({
  id: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  supplierStatus: VettingStatus.nullable(),
  supplierRating: z.number().nullable(),
  /** Hidden ("") from evaluators on an RFP until technical scoring is done. */
  amount: z.string(),
  receivedOn: z.string(),
  reference: z.string(),
  notes: z.string(),
  responsive: z.boolean(),
  myScore: z.number().nullable(),
  scoresIn: z.number(),
  technical: z.number().nullable(),
  priceScore: z.number().nullable(),
  total: z.number().nullable(),
  passed: z.boolean().nullable(),
  rank: z.number().nullable(),
});
export type ProcBid = z.infer<typeof ProcBid>;

export const ProcEvent = z.object({
  id: z.string(),
  number: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  requisitionId: z.string().nullable(),
  requisitionNumber: z.string().nullable(),
  method: EventMethod,
  category: ProcCategory,
  title: z.string(),
  scope: z.string(),
  closesOn: z.string().nullable(),
  estimate: z.string().nullable(),
  weights: z.object({ quality: z.number(), cost: z.number(), passMark: z.number() }).nullable(),
  framework: z.object({ months: z.number(), perOrder: z.string(), ceiling: z.string() }).nullable(),
  invited: z.array(z.object({ id: z.string(), name: z.string(), status: VettingStatus.nullable() })),
  panel: z.array(z.object({ email: z.string(), name: z.string(), declared: z.boolean(), conflict: z.boolean(), detail: z.string() })),
  minQuotes: z.number(),
  panelSize: z.number(),
  directGround: DirectGround.nullable(),
  directEvidence: z.string(),
  frameworkId: z.string().nullable(),
  status: EventStatus,
  bids: z.array(ProcBid),
  recommendation: z.object({ bidId: z.string(), supplierId: z.string(), supplierName: z.string(), amount: z.string(), reason: z.string(), by: z.string(), at: z.string(), direct: z.boolean() }).nullable(),
  orderId: z.string().nullable(),
  orderNumber: z.string().nullable(),
  createdFrameworkId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  warnings: z.array(z.string()),
  flow: ProcApproval.nullable(),
  me: z.object({ onPanel: z.boolean(), declared: z.boolean(), conflict: z.boolean(), team: z.boolean() }),
});
export type ProcEvent = z.infer<typeof ProcEvent>;
export const ProcEventList = z.object({ events: z.array(ProcEvent.omit({ bids: true, flow: true, panel: true, invited: true })), team: z.boolean() });
export type ProcEventList = z.infer<typeof ProcEventList>;

// ---- frameworks ----

export const FrameworkInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  supplierId: z.string().min(1, "Choose the supplier"),
  category: ProcCategory,
  title: text(160).min(3, "Give it a title"),
  startsOn: date,
  endsOn: date,
  perOrder: amount,
  ceiling: amount,
  rates: text(4000).optional().default(""),
});
export type FrameworkInput = z.input<typeof FrameworkInput>;

export const ProcFramework = z.object({
  id: z.string(),
  number: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  category: ProcCategory,
  title: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  perOrder: z.string(),
  ceiling: z.string(),
  used: z.string(),
  remaining: z.string(),
  rates: z.string(),
  status: z.enum(["active", "ended", "suspended"]),
  live: z.boolean(),
  warnings: z.array(z.string()),
  eventId: z.string().nullable(),
  callOffs: z.number(),
});
export type ProcFramework = z.infer<typeof ProcFramework>;
export const ProcFrameworkList = z.object({ frameworks: z.array(ProcFramework), team: z.boolean() });
export type ProcFrameworkList = z.infer<typeof ProcFrameworkList>;

// ---- the home page ----

export const ProcHome = z.object({
  team: z.boolean(),
  counts: z.object({ myOpen: z.number(), toApprove: z.number(), withProcurement: z.number(), openEvents: z.number(), evaluating: z.number(), suppliersToVet: z.number(), expiring: z.number() }),
  spend: z.object({ year: z.string(), awarded: z.string(), direct: z.string(), directShare: z.number(), savings: z.string() }),
  alerts: z.array(z.object({ text: z.string(), link: z.string() })),
});
export type ProcHome = z.infer<typeof ProcHome>;

// ---- Step 2: PO receipts, service completion certificates, three-way match, supplier ratings ----

export const ProcReceiptKind = z.enum(["goods", "service"]);
export type ProcReceiptKind = z.infer<typeof ProcReceiptKind>;
export const PROC_RECEIPT_KIND_LABEL: Record<ProcReceiptKind, string> = {
  goods: "Goods receipt",
  service: "Service completion certificate",
};

export const ProcReceiptStatus = z.enum(["posted", "void"]);
export type ProcReceiptStatus = z.infer<typeof ProcReceiptStatus>;
export const PROC_RECEIPT_STATUS_LABEL: Record<ProcReceiptStatus, string> = {
  posted: "Posted",
  void: "Void",
};

export const ProcReceiptLineInput = z.object({
  poLineIndex: z.number().int().min(0),
  description: text(240).optional().default(""),
  qtyOrdered: z.number().min(0).optional(),
  qtyReceived: z.number().min(0),
  qtyRejected: z.number().min(0).optional().default(0),
  unitPricePesewas: z.number().int().min(0).optional(),
  rejectReason: text(500).optional().default(""),
});
export type ProcReceiptLineInput = z.input<typeof ProcReceiptLineInput>;

export const ProcReceiptInput = z.object({
  kind: ProcReceiptKind.optional().default("goods"),
  receivedOn: optionalDate,
  deliveryNoteNo: text(120).optional().default(""),
  notes: text(2000).optional().default(""),
  evidenceKey: text(240).optional().default(""),
  invGrnId: z.string().nullable().optional().default(null),
  lines: z.array(ProcReceiptLineInput).min(1, "Include at least one order line").max(50),
});
export type ProcReceiptInput = z.input<typeof ProcReceiptInput>;

export const ProcReceiptLine = z.object({
  id: z.string(),
  receiptId: z.string(),
  poLineIndex: z.number().int(),
  description: z.string(),
  qtyOrdered: z.number(),
  qtyReceived: z.number(),
  qtyRejected: z.number(),
  unitPricePesewas: z.number().int(),
  amountPesewas: z.number().int(),
  rejectReason: z.string(),
});
export type ProcReceiptLine = z.infer<typeof ProcReceiptLine>;

export const ProcReceipt = z.object({
  id: z.string(),
  entityId: z.string(),
  poId: z.string(),
  poNumber: z.string().nullable().optional(),
  receiptNo: z.string(),
  kind: ProcReceiptKind,
  receivedBy: z.string(),
  receivedByName: z.string().optional(),
  receivedOn: z.string(),
  deliveryNoteNo: z.string(),
  notes: z.string(),
  evidenceKey: z.string(),
  invGrnId: z.string().nullable(),
  status: ProcReceiptStatus,
  totalPesewas: z.number().int(),
  total: z.string(),
  lines: z.array(ProcReceiptLine),
  createdAt: z.string(),
});
export type ProcReceipt = z.infer<typeof ProcReceipt>;

export const ProcReceiptList = z.object({
  poId: z.string(),
  poNumber: z.string().nullable(),
  poTotalPesewas: z.number().int(),
  receivedTotalPesewas: z.number().int(),
  receipts: z.array(ProcReceipt),
});
export type ProcReceiptList = z.infer<typeof ProcReceiptList>;

export const ThreeWayMatchResult = z.object({
  matched: z.boolean(),
  tolerancePesewas: z.number().int(),
  poTotal: z.number().int(),
  receivedTotal: z.number().int(),
  invoiceTotal: z.number().int(),
  variancePesewas: z.number().int(),
  reason: z.string(),
  poId: z.string().optional(),
  poNumber: z.string().nullable().optional(),
  receiptCount: z.number().int().optional(),
});
export type ThreeWayMatchResult = z.infer<typeof ThreeWayMatchResult>;

export const SupplierRatingInput = z.object({
  receiptId: z.string().nullable().optional().default(null),
  quality: z.number().int().min(1, "Rate quality from 1 to 5").max(5),
  timeliness: z.number().int().min(1, "Rate timeliness from 1 to 5").max(5),
  service: z.number().int().min(1, "Rate service from 1 to 5").max(5),
  comment: text(1000).optional().default(""),
});
export type SupplierRatingInput = z.input<typeof SupplierRatingInput>;

export const SupplierRating = z.object({
  id: z.string(),
  entityId: z.string(),
  supplierId: z.string(),
  supplierName: z.string().optional(),
  poId: z.string(),
  poNumber: z.string().nullable().optional(),
  receiptId: z.string().nullable(),
  quality: z.number().int().min(1).max(5),
  timeliness: z.number().int().min(1).max(5),
  service: z.number().int().min(1).max(5),
  average: z.number(),
  comment: z.string(),
  ratedBy: z.string(),
  ratedByName: z.string().optional(),
  createdAt: z.string(),
});
export type SupplierRating = z.infer<typeof SupplierRating>;

export const SupplierRatingList = z.object({
  supplierId: z.string(),
  supplierName: z.string().optional(),
  average: z.number().nullable(),
  count: z.number().int(),
  ratings: z.array(SupplierRating),
});
export type SupplierRatingList = z.infer<typeof SupplierRatingList>;

// ---- Step 3: Quarterly procurement report & reminders ----

export const ProcReportSpendByMethod = z.object({
  method: EventMethod,
  label: z.string(),
  count: z.number().int(),
  totalPesewas: z.number().int(),
  total: z.string(),
  sharePercent: z.number(),
});
export type ProcReportSpendByMethod = z.infer<typeof ProcReportSpendByMethod>;

export const ProcReportDirectPurchase = z.object({
  eventId: z.string(),
  number: z.string(),
  title: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string(),
  ground: DirectGround.nullable(),
  groundLabel: z.string(),
  evidence: z.string(),
  amountPesewas: z.number().int(),
  amount: z.string(),
  awardedAt: z.string(),
});
export type ProcReportDirectPurchase = z.infer<typeof ProcReportDirectPurchase>;

export const ProcReportSupplierPerf = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  ordersCount: z.number().int(),
  totalSpendPesewas: z.number().int(),
  totalSpend: z.string(),
  avgQuality: z.number().nullable(),
  avgTimeliness: z.number().nullable(),
  avgService: z.number().nullable(),
  avgOverall: z.number().nullable(),
  ratingCount: z.number().int(),
});
export type ProcReportSupplierPerf = z.infer<typeof ProcReportSupplierPerf>;

export const ProcReportExpiringFramework = z.object({
  id: z.string(),
  number: z.string(),
  title: z.string(),
  supplierName: z.string(),
  endsOn: z.string(),
  daysRemaining: z.number().int(),
  ceilingPesewas: z.number().int(),
  usedPesewas: z.number().int(),
  usedPercent: z.number(),
});
export type ProcReportExpiringFramework = z.infer<typeof ProcReportExpiringFramework>;

export const ProcReportExpiringClearance = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  check: CheckKey,
  checkLabel: z.string(),
  expiresOn: z.string(),
  lapsed: z.boolean(),
  daysRemaining: z.number().int(),
});
export type ProcReportExpiringClearance = z.infer<typeof ProcReportExpiringClearance>;

export const ProcReportOverdueDelivery = z.object({
  poId: z.string(),
  poNumber: z.string().nullable(),
  supplierName: z.string(),
  neededBy: z.string(),
  daysOverdue: z.number().int(),
  totalPesewas: z.number().int(),
  total: z.string(),
  receivedPesewas: z.number().int(),
  received: z.string(),
  status: z.string(),
});
export type ProcReportOverdueDelivery = z.infer<typeof ProcReportOverdueDelivery>;

export const ProcQuarterlyReport = z.object({
  entityId: z.string(),
  entityName: z.string(),
  quarter: z.string(),
  from: z.string(),
  to: z.string(),
  generatedAt: z.string(),
  totals: z.object({
    awardedCount: z.number().int(),
    awardedPesewas: z.number().int(),
    awarded: z.string(),
    directCount: z.number().int(),
    directPesewas: z.number().int(),
    direct: z.string(),
    directSharePercent: z.number(),
    estimatePesewas: z.number().int(),
    estimate: z.string(),
    savingsPesewas: z.number().int(),
    savings: z.string(),
    savingsPercent: z.number(),
  }),
  spendByMethod: z.array(ProcReportSpendByMethod),
  directPurchases: z.array(ProcReportDirectPurchase),
  supplierPerformance: z.array(ProcReportSupplierPerf),
  expiringFrameworks: z.array(ProcReportExpiringFramework),
  expiringClearances: z.array(ProcReportExpiringClearance),
  overdueDeliveries: z.array(ProcReportOverdueDelivery),
});
export type ProcQuarterlyReport = z.infer<typeof ProcQuarterlyReport>;

export const ProcReminderKind = z.enum([
  "clearance_expiring",
  "clearance_expired",
  "framework_expiring",
  "framework_ceiling",
  "overdue_delivery",
  "emergency_ratification",
]);
export type ProcReminderKind = z.infer<typeof ProcReminderKind>;

export const ProcReminderSummary = z.object({
  ranAt: z.string(),
  sent: z.number().int(),
  skipped: z.number().int(),
  byKind: z.record(z.string(), z.number().int()),
  items: z.array(
    z.object({
      kind: ProcReminderKind,
      entityId: z.string(),
      targetId: z.string(),
      periodKey: z.string(),
      title: z.string(),
      sent: z.boolean(),
    }),
  ),
});
export type ProcReminderSummary = z.infer<typeof ProcReminderSummary>;

// ---- Step 4: Supplier self-service portal ----

export const PortalInviteStatus = z.enum(["pending", "submitted", "expired", "revoked"]);
export type PortalInviteStatus = z.infer<typeof PortalInviteStatus>;
export const PORTAL_INVITE_STATUS_LABEL: Record<PortalInviteStatus, string> = {
  pending: "Pending",
  submitted: "Quote submitted",
  expired: "Expired",
  revoked: "Revoked",
};

export const CreatePortalInviteInput = z.object({
  supplierId: z.string().min(1, "Choose the supplier"),
  expiresInDays: z.number().int().min(1).max(90).optional().default(14),
  sendEmail: z.boolean().optional().default(true),
});
export type CreatePortalInviteInput = z.input<typeof CreatePortalInviteInput>;

export const PortalInvite = z.object({
  id: z.string(),
  entityId: z.string(),
  eventId: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  supplierEmail: z.string(),
  token: z.string(),
  portalUrl: z.string(),
  status: PortalInviteStatus,
  expiresAt: z.string(),
  submittedAt: z.string().nullable(),
  bidId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type PortalInvite = z.infer<typeof PortalInvite>;

export const PortalInviteList = z.object({
  eventId: z.string(),
  invites: z.array(PortalInvite),
});
export type PortalInviteList = z.infer<typeof PortalInviteList>;

export const PublicPortalView = z.object({
  status: PortalInviteStatus,
  expired: z.boolean(),
  submitted: z.boolean(),
  revoked: z.boolean(),
  companyName: z.string(),
  supplierName: z.string(),
  eventNumber: z.string(),
  method: EventMethod,
  methodLabel: z.string(),
  category: ProcCategory,
  title: z.string(),
  scope: z.string(),
  closesOn: z.string().nullable(),
  expiresAt: z.string(),
  submittedAt: z.string().nullable(),
  submittedQuote: z
    .object({
      amount: z.string(),
      reference: z.string(),
      notes: z.string(),
      receivedOn: z.string(),
    })
    .nullable(),
});
export type PublicPortalView = z.infer<typeof PublicPortalView>;

export const PublicPortalSubmitInput = z.object({
  amount,
  reference: text(120).optional().default(""),
  notes: text(2000).optional().default(""),
  contactName: text(120).optional().default(""),
  contactEmail: text(120).optional().default(""),
});
export type PublicPortalSubmitInput = z.input<typeof PublicPortalSubmitInput>;

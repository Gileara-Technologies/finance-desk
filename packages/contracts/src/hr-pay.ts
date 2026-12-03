// Centra HR, step 5: pay, salary bands, pay changes and payroll from HR (docs/HR-FRAMEWORK.md,
// 0.17 step 5), and the HR approvals that run through the approvals engine.
import { z } from "zod";
import { LeaveStep } from "./hr-leave";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-12");

/** A cedi amount as text, "2500" or "2,500.00". Sent back as "2500.00". */
export const Money = z
  .string()
  .trim()
  .transform((v) => v.replace(/,/g, ""))
  .pipe(z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "Give an amount like 2500.00"));

export const Allowance = z.object({ name: z.string().trim().min(1, "Name the allowance").max(60), amount: Money });
export type Allowance = z.input<typeof Allowance>;

const PayFigures = z.object({ grade: z.string(), basic: z.string(), allowances: z.array(z.object({ name: z.string(), amount: z.string() })), gross: z.string() });

export const Compensation = PayFigures.extend({
  id: z.string(),
  effectiveFrom: z.string(),
  currency: z.string(),
  reason: z.string(),
  payChangeId: z.string().nullable(),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type Compensation = z.infer<typeof Compensation>;

export const PayKind = z.enum(["increase", "promotion", "adjustment", "correction"]);
export type PayKind = z.infer<typeof PayKind>;
export const PAY_KIND_LABEL: Record<PayKind, string> = { increase: "Increase", promotion: "Promotion", adjustment: "Adjustment", correction: "Correction" };

export const FlowStatus = z.enum(["pending", "approved", "declined", "withdrawn"]);
export type FlowStatus = z.infer<typeof FlowStatus>;

export const PayChange = PayFigures.extend({
  id: z.string(),
  employeeId: z.string(),
  kind: PayKind,
  before: PayFigures.nullable(),
  effectiveFrom: z.string(),
  reason: z.string(),
  outsideBand: z.boolean(),
  status: FlowStatus,
  flowId: z.string().nullable(),
  requestedBy: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  payrollMonth: z.string().nullable(),
});
export type PayChange = z.infer<typeof PayChange>;

export const SalaryBand = z.object({
  id: z.string(),
  entityId: z.string().nullable(),
  entityName: z.string(),
  grade: z.string(),
  min: z.string(),
  mid: z.string(),
  max: z.string(),
  can: z.object({ edit: z.boolean() }),
});
export type SalaryBand = z.infer<typeof SalaryBand>;

const cedis = (v: string) => Number(v.replace(/,/g, ""));

/** POST /api/hr/pay/bands, PUT /api/hr/pay/bands/:id */
export const BandInput = z
  .object({
    entityId: z.string().optional().nullable().transform((v) => v || null),
    grade: z.string().trim().min(1, "Name the grade").max(20),
    min: Money,
    mid: Money,
    max: Money,
  })
  .refine((v) => cedis(v.min) <= cedis(v.mid) && cedis(v.mid) <= cedis(v.max), { message: "The minimum, midpoint and maximum must go up", path: ["max"] });
export type BandInput = z.input<typeof BandInput>;

/** GET /api/hr/people/:id/pay. Opening someone else's pay needs ?reason= and is logged. */
export const PersonPay = z.object({
  current: Compensation.nullable(),
  history: z.array(Compensation),
  changes: z.array(PayChange),
  band: SalaryBand.nullable(),
  /** True when this is someone else's pay, opened with a reason. */
  logged: z.boolean(),
  can: z.object({ record: z.boolean(), propose: z.boolean() }),
});
export type PersonPay = z.infer<typeof PersonPay>;

/** POST /api/hr/people/:id/pay: starting pay or a correction, by someone with vault access. */
export const RecordPay = z.object({
  effectiveFrom: date,
  grade: z.string().trim().max(20).optional().default(""),
  basic: Money,
  allowances: z.array(Allowance).max(12, "Up to 12 allowances").optional().default([]),
  reason: z.string().trim().min(1, "Say why").max(300),
});
export type RecordPay = z.input<typeof RecordPay>;

/** POST /api/hr/people/:id/pay-changes */
export const ProposePay = RecordPay.extend({ kind: PayKind });
export type ProposePay = z.input<typeof ProposePay>;

export const PayeBand = z.object({ from: z.string(), to: z.string().nullable(), rate: z.number() });

/** GET /api/hr/pay/bands: salary bands, the PAYE table in use, and the companies payroll is prepared for. */
export const PaySettings = z.object({
  bands: z.array(SalaryBand),
  adminUnits: z.array(z.object({ id: z.string(), name: z.string() })),
  groupAdmin: z.boolean(),
  paye: z.object({ effectiveFrom: z.string(), bands: z.array(PayeBand), note: z.string() }),
  /** Legal companies; payroll is prepared only by people with vault access. */
  companies: z.array(z.object({ id: z.string(), name: z.string() })),
  vault: z.boolean(),
});
export type PaySettings = z.infer<typeof PaySettings>;

export const PayrollLine = z.object({
  employeeId: z.string(),
  employee: z.string(),
  staffId: z.string(),
  tin: z.string(),
  ssnitNo: z.string(),
  basic: z.string(),
  allowances: z.string(),
  gross: z.string(),
  ssnitEmployee: z.string(),
  ssnitEmployer: z.string(),
  paye: z.string(),
  other: z.string(),
  net: z.string(),
  paidDays: z.number(),
  workingDays: z.number(),
  notes: z.array(z.string()),
});
export type PayrollLine = z.infer<typeof PayrollLine>;

/** GET /api/hr/payroll?entity=&month= (a preview) and POST /api/hr/payroll (recorded for Finance). */
export const PayrollPreview = z.object({
  entityId: z.string(),
  entityName: z.string(),
  month: z.string(),
  lines: z.array(PayrollLine),
  totals: z.object({ employees: z.number(), gross: z.string(), ssnitEmployee: z.string(), ssnitEmployer: z.string(), paye: z.string(), net: z.string() }),
  warnings: z.array(z.string()),
  /** The file Finance imports on its Payroll page, in the columns it reads. */
  csv: z.string(),
  prepared: z.object({ by: z.string(), at: z.string() }).nullable(),
});
export type PayrollPreview = z.infer<typeof PayrollPreview>;

/** POST /api/hr/payroll */
export const PreparePayroll = z.object({ entityId: z.string().min(1, "Choose the company"), month });
export type PreparePayroll = z.input<typeof PreparePayroll>;

// HR approvals: pay changes, vacancies, offers, probation outcomes, disciplinary action and contract
// documents, each run
// through its chain.

export const ApprovalKind = z.enum(["pay_change", "vacancy", "offer", "probation", "disciplinary", "contract"]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;
export const APPROVAL_KIND_LABEL: Record<ApprovalKind, string> = { pay_change: "Pay change", vacancy: "Vacancy", offer: "Offer", probation: "Probation outcome", disciplinary: "Disciplinary action", contract: "Contract document" };

export const HrApproval = z.object({
  id: z.string(),
  kind: ApprovalKind,
  title: z.string(),
  employeeId: z.string().nullable(),
  entityName: z.string(),
  /** What is being decided, line by line, for the people on the chain. */
  details: z.array(z.object({ label: z.string(), value: z.string() })),
  chainTitle: z.string(),
  steps: z.array(LeaveStep),
  step: z.number().nullable(),
  status: FlowStatus,
  requestedBy: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string(),
  link: z.string().nullable(),
  can: z.object({ decide: z.boolean(), withdraw: z.boolean() }),
});
export type HrApproval = z.infer<typeof HrApproval>;

/** GET /api/hr/approvals */
export const HrApprovals = z.object({ waiting: z.array(HrApproval), mine: z.array(HrApproval), recent: z.array(HrApproval) });
export type HrApprovals = z.infer<typeof HrApprovals>;

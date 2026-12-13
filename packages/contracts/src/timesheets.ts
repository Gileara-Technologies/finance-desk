// Slice 3: Staff Timesheets & Cross-Subsidiary Internal Billing (% of Monthly Salary).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-14");
const month = z.string().regex(/^\d{4}-\d{2}$/, "Use a month like 2026-12");

// ---- Timesheets ----

export const TimesheetStatus = z.enum(["draft", "submitted", "borrowing_approved", "approved", "billed", "rejected"]);
export type TimesheetStatus = z.infer<typeof TimesheetStatus>;

export const TIMESHEET_STATUS_LABEL: Record<TimesheetStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  borrowing_approved: "Borrowing approved",
  approved: "Approved",
  billed: "Billed",
  rejected: "Rejected",
};

export const TimesheetScope = z.enum(["mine", "approvals", "all"]);
export type TimesheetScope = z.infer<typeof TimesheetScope>;

export const TimesheetCompanyOption = z.object({
  id: z.string(),
  name: z.string(),
  legalName: z.string().nullable(),
  legalEntityId: z.string(),
  kind: z.enum(["holding", "subsidiary", "component"]),
});
export type TimesheetCompanyOption = z.infer<typeof TimesheetCompanyOption>;

export const TimesheetEntry = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  homeEntityId: z.string(),
  homeEntityName: z.string(),
  targetEntityId: z.string(),
  targetEntityName: z.string(),
  costCenter: z.string(),
  projectId: z.string().nullable(),
  workDate: z.string(),
  weekStart: z.string(),
  hours: z.number(),
  description: z.string(),
  isCrossSubsidiary: z.boolean(),
  status: TimesheetStatus,
  borrowingApprovedBy: z.string().nullable(),
  borrowingApprovedAt: z.string().nullable(),
  homeApprovedBy: z.string().nullable(),
  homeApprovedAt: z.string().nullable(),
  rejectedBy: z.string().nullable(),
  rejectedReason: z.string(),
  rechargeId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  canEdit: z.boolean().optional(),
  canApprove: z.boolean().optional(),
  canReject: z.boolean().optional(),
  approvalStep: z.enum(["borrowing", "home", "both"]).nullable().optional(),
});
export type TimesheetEntry = z.infer<typeof TimesheetEntry>;

export const CreateTimesheetEntry = z.object({
  targetEntityId: z.string().min(1, "Choose a company or subsidiary"),
  costCenter: z.string().trim().max(120).optional().default(""),
  projectId: z.string().trim().max(80).nullable().optional().transform((v) => (v ? v : null)),
  workDate: date,
  hours: z.coerce.number().gt(0, "Hours must be greater than 0").max(24, "Hours cannot exceed 24 in a single day"),
  description: z.string().trim().max(500).optional().default(""),
});
export type CreateTimesheetEntry = z.input<typeof CreateTimesheetEntry>;

export const UpdateTimesheetEntry = z.object({
  targetEntityId: z.string().min(1, "Choose a company or subsidiary").optional(),
  costCenter: z.string().trim().max(120).optional(),
  projectId: z.string().trim().max(80).nullable().optional().transform((v) => (v === undefined ? undefined : v ? v : null)),
  workDate: date.optional(),
  hours: z.coerce.number().gt(0, "Hours must be greater than 0").max(24, "Hours cannot exceed 24 in a single day").optional(),
  description: z.string().trim().max(500).optional(),
});
export type UpdateTimesheetEntry = z.input<typeof UpdateTimesheetEntry>;

export const SubmitWeekInput = z.object({
  weekStart: date,
});
export type SubmitWeekInput = z.input<typeof SubmitWeekInput>;

export const SubmitWeekResponse = z.object({
  ok: z.literal(true),
  weekStart: z.string(),
  submittedCount: z.number().int(),
});
export type SubmitWeekResponse = z.infer<typeof SubmitWeekResponse>;

export const DecideTimesheetInput = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(300).optional().default(""),
});
export type DecideTimesheetInput = z.input<typeof DecideTimesheetInput>;

export const TimesheetTotals = z.object({
  totalHours: z.number(),
  homeHours: z.number(),
  crossSubsidiaryHours: z.number(),
  draftCount: z.number().int(),
});
export type TimesheetTotals = z.infer<typeof TimesheetTotals>;

export const TimesheetListResponse = z.object({
  weekStart: z.string(),
  weekEnd: z.string(),
  scope: TimesheetScope,
  employeeId: z.string().nullable(),
  homeEntityId: z.string().nullable(),
  homeEntityName: z.string().nullable(),
  homeLegalEntityId: z.string().nullable(),
  canApproveAny: z.boolean(),
  companies: z.array(TimesheetCompanyOption),
  entries: z.array(TimesheetEntry),
  totals: TimesheetTotals,
});
export type TimesheetListResponse = z.infer<typeof TimesheetListResponse>;

// ---- Internal Recharges (% of Monthly Salary) ----

export const RechargeStatus = z.enum(["draft", "issued", "settled"]);
export type RechargeStatus = z.infer<typeof RechargeStatus>;

export const RECHARGE_STATUS_LABEL: Record<RechargeStatus, string> = {
  draft: "Draft",
  issued: "Issued",
  settled: "Settled",
};

/** Privacy-safe recharge line item: NEVER includes raw salary (basicPesewas). */
export const RechargeLineItem = z.object({
  employeeId: z.string(),
  employeeName: z.string(),
  costCenter: z.string(),
  hours: z.number(),
  salarySharePct: z.number(),
  amountPesewas: z.number().int(),
  hasSalary: z.boolean().optional(),
});
export type RechargeLineItem = z.infer<typeof RechargeLineItem>;

export const InternalRecharge = z.object({
  id: z.string(),
  reference: z.string(),
  month: z.string(),
  lendingEntityId: z.string(),
  lendingEntityName: z.string(),
  borrowingEntityId: z.string(),
  borrowingEntityName: z.string(),
  standardMonthlyHours: z.number(),
  totalHours: z.number(),
  totalPesewas: z.number().int(),
  currency: z.string(),
  status: RechargeStatus,
  notes: z.string(),
  lineItems: z.array(RechargeLineItem),
  createdBy: z.string(),
  createdAt: z.string(),
  issuedAt: z.string().nullable(),
  settledAt: z.string().nullable(),
});
export type InternalRecharge = z.infer<typeof InternalRecharge>;

export const RechargeCostCenterSummary = z.object({
  costCenter: z.string(),
  hours: z.number(),
  salarySharePct: z.number(),
  amountPesewas: z.number().int(),
});
export type RechargeCostCenterSummary = z.infer<typeof RechargeCostCenterSummary>;

export const RechargePreviewGroup = z.object({
  lendingEntityId: z.string(),
  lendingEntityName: z.string(),
  borrowingEntityId: z.string(),
  borrowingEntityName: z.string(),
  standardMonthlyHours: z.number(),
  totalHours: z.number(),
  totalSalarySharePct: z.number(),
  totalPesewas: z.number().int(),
  currency: z.string(),
  entryCount: z.number().int(),
  missingSalaryCount: z.number().int(),
  costCenters: z.array(RechargeCostCenterSummary),
  lineItems: z.array(RechargeLineItem),
});
export type RechargePreviewGroup = z.infer<typeof RechargePreviewGroup>;

export const RechargePreviewResponse = z.object({
  month: z.string(),
  groups: z.array(RechargePreviewGroup),
});
export type RechargePreviewResponse = z.infer<typeof RechargePreviewResponse>;

export const RechargeListResponse = z.object({
  month: z.string(),
  recharges: z.array(InternalRecharge),
});
export type RechargeListResponse = z.infer<typeof RechargeListResponse>;

export const GenerateRechargeInput = z.object({
  month,
  lendingEntityId: z.string().min(1, "Choose the lending company"),
  borrowingEntityId: z.string().min(1, "Choose the borrowing company"),
  notes: z.string().trim().max(500).optional().default(""),
});
export type GenerateRechargeInput = z.input<typeof GenerateRechargeInput>;

export const UpdateRechargeStatusInput = z.object({
  status: z.enum(["issued", "settled"]),
});
export type UpdateRechargeStatusInput = z.input<typeof UpdateRechargeStatusInput>;

export const TimesheetSettingsInput = z.object({
  entityId: z.string().min(1).optional(),
  standardMonthlyHours: z.coerce.number().gt(0, "Standard monthly hours must be greater than 0").max(744, "Cannot exceed 744 hours in a month"),
});
export type TimesheetSettingsInput = z.input<typeof TimesheetSettingsInput>;

export const TimesheetSettingsResponse = z.object({
  entityId: z.string(),
  entityName: z.string(),
  standardMonthlyHours: z.number(),
  updatedBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type TimesheetSettingsResponse = z.infer<typeof TimesheetSettingsResponse>;

// ---- Route Contract Map ----

export const TimesheetRoutes = {
  "GET /api/timesheets": { response: TimesheetListResponse },
  "POST /api/timesheets": { body: CreateTimesheetEntry, response: TimesheetEntry },
  "PUT /api/timesheets/:id": { body: UpdateTimesheetEntry, response: TimesheetEntry },
  "DELETE /api/timesheets/:id": { response: z.object({ ok: z.literal(true) }) },
  "POST /api/timesheets/submit-week": { body: SubmitWeekInput, response: SubmitWeekResponse },
  "POST /api/timesheets/:id/decide": { body: DecideTimesheetInput, response: TimesheetEntry },
  "GET /api/timesheets/recharges/preview": { response: RechargePreviewResponse },
  "GET /api/timesheets/recharges": { response: RechargeListResponse },
  "POST /api/timesheets/recharges/generate": { body: GenerateRechargeInput, response: InternalRecharge },
  "POST /api/timesheets/recharges/:id/status": { body: UpdateRechargeStatusInput, response: InternalRecharge },
  "GET /api/timesheets/settings": { response: TimesheetSettingsResponse },
  "PUT /api/timesheets/settings": { body: TimesheetSettingsInput, response: TimesheetSettingsResponse },
} as const;

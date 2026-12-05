// Centra Finance contracts for Company settings, approval rules by amount, backups and
// reported problems. Spread into endpoints in packages/contracts/src/index.ts.
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable();

// ---- Company settings (GET/PUT /api/settings, for the unit in X-Unit) ----

export const CompanySettings = z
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
    onlineVatPayments: z.boolean(),
    brandName: text.optional(),
    serviceOf: text.optional(),
    tagline: text.optional(),
    mdEmail: text.optional(),
    unitId: text,
    unitName: text,
    prefix: text,
    legalUnitId: text,
    isLegal: z.boolean(),
  })
  .passthrough();
export type CompanySettings = z.infer<typeof CompanySettings>;

export const CompanySettingsInput = z
  .object({
    legalName: text.max(160).optional(),
    address: text.max(400).optional(),
    tin: text.max(32).optional(),
    email: text.max(120).optional(),
    phone: text.max(160).optional(),
    bankName: text.max(120).optional(),
    bankAccountName: text.max(160).optional(),
    bankAccountNumber: text.max(40).optional(),
    bankBranch: text.max(120).optional(),
    momoNetwork: text.max(40).optional(),
    momoNumber: text.max(40).optional(),
    momoName: text.max(160).optional(),
    paymentTermsDays: z.union([z.number(), text]).optional(),
    vatRegistered: z.boolean().optional(),
    onlineVatPayments: z.boolean().optional(),
    tagline: text.max(120).optional(),
    mdEmail: text.max(120).optional(),
  })
  .passthrough();
export type CompanySettingsInput = z.input<typeof CompanySettingsInput>;

// ---- Approval rules by amount (GET/PUT /api/approval-rules, for the unit in X-Unit) ----

export const ApprovalRuleTier = z
  .object({
    over: text,
    label: text,
    approvers: z.array(text),
    approverNames: z.array(text).optional(),
  })
  .passthrough();
export type ApprovalRuleTier = z.infer<typeof ApprovalRuleTier>;

export const ApprovalRules = z
  .object({
    tiers: z.array(ApprovalRuleTier),
    fromUnitId: maybe,
    fromUnitName: maybe,
    own: z.boolean(),
  })
  .passthrough();
export type ApprovalRules = z.infer<typeof ApprovalRules>;

export const ApprovalRuleTierInput = z.object({
  over: z.union([text, z.number()]),
  label: text,
  approvers: z.array(text),
});
export type ApprovalRuleTierInput = z.input<typeof ApprovalRuleTierInput>;

export const ApprovalRulesInput = z.object({
  tiers: z.array(ApprovalRuleTierInput),
});
export type ApprovalRulesInput = z.input<typeof ApprovalRulesInput>;

// ---- Backups (GET /api/backups, POST /api/backups/run; holding company admins only) ----

export const BackupEntry = z
  .object({
    id: text,
    at: text,
    name: text,
    bytes: z.number(),
    tables: z.number(),
    rows: z.number(),
    status: text,
    error: maybe.optional(),
  })
  .passthrough();
export type BackupEntry = z.infer<typeof BackupEntry>;

export const BackupList = z
  .object({
    bucket: text,
    separate: z.boolean(),
    backups: z.array(BackupEntry),
  })
  .passthrough();
export type BackupList = z.infer<typeof BackupList>;

export const BackupRunResult = z
  .object({
    id: text,
    at: text,
    key: text,
    bytes: z.number(),
    tables: z.number(),
    rows: z.number(),
  })
  .passthrough();
export type BackupRunResult = z.infer<typeof BackupRunResult>;

// ---- Reported problems (POST /api/errors, GET /api/errors, POST /api/errors/:id/resolve) ----

export const ErrorReportInput = z
  .object({
    message: text,
    detail: text.optional(),
    page: text.optional(),
    version: text.optional(),
  })
  .passthrough();
export type ErrorReportInput = z.input<typeof ErrorReportInput>;

export const ErrorReportAck = z
  .object({
    kept: z.boolean(),
  })
  .passthrough();
export type ErrorReportAck = z.infer<typeof ErrorReportAck>;

export const ErrorReport = z
  .object({
    id: text,
    source: text,
    message: text,
    detail: text,
    page: text,
    version: text,
    lastEmail: text,
    userAgent: text,
    count: z.number(),
    firstAt: text,
    lastAt: text,
    resolvedAt: maybe,
    resolvedBy: maybe,
  })
  .passthrough();
export type ErrorReport = z.infer<typeof ErrorReport>;

export const ErrorList = z
  .object({
    open: z.number(),
    times: z.number(),
    errors: z.array(ErrorReport),
  })
  .passthrough();
export type ErrorList = z.infer<typeof ErrorList>;

export const ErrorResolved = z
  .object({
    resolved: text,
  })
  .passthrough();
export type ErrorResolved = z.infer<typeof ErrorResolved>;

/** Endpoints for Company settings, approval rules, backups and reported problems. */
export const settingsEndpoints = {
  "GET /api/settings": { response: CompanySettings },
  "PUT /api/settings": { body: CompanySettingsInput, response: CompanySettings },
  "GET /api/approval-rules": { response: ApprovalRules },
  "PUT /api/approval-rules": { body: ApprovalRulesInput, response: ApprovalRules },
  "GET /api/backups": { response: BackupList },
  "POST /api/backups/run": { response: BackupRunResult },
  "POST /api/errors": { body: ErrorReportInput, response: ErrorReportAck },
  "GET /api/errors": { response: ErrorList },
  "POST /api/errors/:id/resolve": { response: ErrorResolved },
} as const;

// Centra HR 0.17: contract documents drafted from templates, approved, signed in Centra and filed
// (docs/HR-0.17-PLAN.md, section B).
import { z } from "zod";
import { ContractType } from "./hr-files";
import { HrApproval, Money } from "./hr-pay";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const optionalDate = z.union([z.literal(""), date]).optional().nullable().transform((v) => v || null);
const optionalText = (max: number) => z.string().trim().max(max).optional().default("");

export const ContractDocKind = z.enum(["new", "renewal", "amendment", "termination", "nda", "policy", "agreement"]);
export type ContractDocKind = z.infer<typeof ContractDocKind>;
export const CONTRACT_DOC_KIND_LABEL: Record<ContractDocKind, string> = {
  new: "New contract",
  renewal: "Renewal",
  amendment: "Amendment",
  termination: "Termination",
  nda: "NDA / Confidentiality",
  policy: "Policy / Code of Conduct",
  agreement: "Other Agreement",
};

export const FillableField = z.object({
  key: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(120),
  required: z.boolean().optional().default(true),
});
export type FillableField = z.infer<typeof FillableField>;

export const ContractDocStatus = z.enum(["draft", "approval", "signing", "signed", "cancelled"]);
export type ContractDocStatus = z.infer<typeof ContractDocStatus>;
export const CONTRACT_DOC_STATUS_LABEL: Record<ContractDocStatus, string> = { draft: "Draft", approval: "Waiting for approval", signing: "Out for signature", signed: "Signed", cancelled: "Cancelled" };

/** Why employment ends. Dismissal and redundancy are approved first; the others go straight to signing. */
export const TerminationReason = z.enum(["resignation", "end_of_contract", "mutual_agreement", "retirement", "dismissal", "redundancy"]);
export type TerminationReason = z.infer<typeof TerminationReason>;
export const TERMINATION_REASON_LABEL: Record<TerminationReason, string> = {
  resignation: "Resignation accepted",
  end_of_contract: "End of contract",
  mutual_agreement: "Mutual agreement",
  retirement: "Retirement",
  dismissal: "Dismissal",
  redundancy: "Redundancy",
};

/** The structured part of a document: what happens to the record once it is signed. */
export const ContractTerms = z.object({
  // New contract or renewal.
  contractType: ContractType.optional().nullable(),
  startsOn: optionalDate,
  endsOn: optionalDate,
  probationMonths: z.coerce.number().int().min(0).max(12).optional().default(0),
  // New contract or amendment: the job.
  positionId: z.string().optional().nullable().transform((v) => v || null),
  jobTitle: optionalText(120),
  workLocation: optionalText(120),
  hours: optionalText(120),
  /** Basic pay a month, in cedis. Setting it needs pay access (vault or the Company MD). */
  basic: z.union([z.literal(""), Money]).optional().nullable().transform((v) => v || null),
  grade: optionalText(20),
  // Amendment: when the change takes effect.
  effectiveFrom: optionalDate,
  // Termination.
  reason: TerminationReason.optional().nullable(),
  noticeDays: z.coerce.number().int().min(0).max(365).optional().default(0),
  lastDay: optionalDate,
});
export type ContractTerms = z.output<typeof ContractTerms>;
export type ContractTermsInput = z.input<typeof ContractTerms>;

/** Fields a template's text can use, filled from the record and the document's terms. */
export const TEMPLATE_FIELDS: { key: string; label: string }[] = [
  { key: "company", label: "Company's legal name" },
  { key: "company_address", label: "Company's address" },
  { key: "employee", label: "Employee's full name" },
  { key: "staff_id", label: "Staff ID" },
  { key: "job_title", label: "Job title" },
  { key: "department", label: "Department" },
  { key: "work_location", label: "Work location" },
  { key: "hours", label: "Working hours" },
  { key: "contract_type", label: "Contract type" },
  { key: "starts_on", label: "Start date" },
  { key: "ends_on", label: "End date" },
  { key: "probation_months", label: "Probation in months" },
  { key: "basic", label: "Basic pay a month" },
  { key: "grade", label: "Grade" },
  { key: "effective_from", label: "Change takes effect" },
  { key: "termination_reason", label: "Why employment ends" },
  { key: "notice_days", label: "Notice in days" },
  { key: "last_day", label: "Last working day" },
  { key: "previous_reference", label: "Reference of the contract it follows" },
  { key: "today", label: "Date the document is drafted" },
  { key: "signatory", label: "Company signatory's name" },
  { key: "signatory_title", label: "Company signatory's title" },
];

/** A contract template. A template with no company is the group's. */
export const ContractTemplate = z.object({
  id: z.string(),
  entityId: z.string().nullable(),
  entityName: z.string(),
  kind: ContractDocKind,
  contractType: ContractType.nullable(),
  roleType: z.string().optional().default(""),
  title: z.string(),
  body: z.string(),
  fillableFields: z.array(FillableField).optional().default([]),
  signatoryOffice: z.string(),
  active: z.boolean(),
  updatedBy: z.string(),
  updatedAt: z.string(),
  can: z.object({ edit: z.boolean() }),
});
export type ContractTemplate = z.infer<typeof ContractTemplate>;

/** POST /api/hr/contract-templates and PUT /api/hr/contract-templates/:id */
export const ContractTemplateInput = z.object({
  entityId: z.string().optional().nullable().transform((v) => v || null),
  kind: ContractDocKind,
  contractType: ContractType.optional().nullable().transform((v) => v || null),
  roleType: z.string().trim().max(80).optional().default(""),
  title: z.string().trim().min(1, "Give the template a title").max(120),
  body: z.string().trim().min(20, "Write the template's text").max(40_000, "The text is too long"),
  fillableFields: z.array(FillableField).max(20).optional().default([]),
  signatoryOffice: z.string().trim().min(1).max(40).optional().default("company_md"),
  active: z.boolean().optional().default(true),
});
export type ContractTemplateInput = z.input<typeof ContractTemplateInput>;

/** GET /api/hr/contract-templates */
export const ContractTemplates = z.object({
  templates: z.array(ContractTemplate),
  fields: z.array(z.object({ key: z.string(), label: z.string() })),
  /** Offices that can sign for the company. */
  offices: z.array(z.object({ kind: z.string(), title: z.string() })),
  /** Companies this person may keep templates for; group templates need an HR admin at the group. */
  units: z.array(z.object({ id: z.string(), name: z.string() })),
  can: z.object({ add: z.boolean(), group: z.boolean() }),
});
export type ContractTemplates = z.infer<typeof ContractTemplates>;

const signed = z.object({ at: z.string(), name: z.string(), byLink: z.boolean() }).nullable();

/** A contract document and where it is on its way to signature. */
export const ContractDoc = z.object({
  id: z.string(),
  reference: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  kind: ContractDocKind,
  templateId: z.string().nullable(),
  roleType: z.string().optional().default(""),
  title: z.string(),
  /** The wording; empty when it carries pay this person may not see. */
  body: z.string(),
  bodyHidden: z.boolean(),
  terms: ContractTerms,
  fillableFields: z.array(FillableField).optional().default([]),
  filledValues: z.record(z.string(), z.string()).optional().default({}),
  attachment: z
    .object({
      name: z.string(),
      type: z.string(),
      size: z.number(),
    })
    .nullable()
    .optional()
    .default(null),
  signedOn: z.string().nullable().optional().default(null),
  liveLink: z.string().nullable().optional().default(null),
  /** Fields still to fill in the text, e.g. ["basic"]. A document can't go forward with any left. */
  unfilled: z.array(z.string()),
  previousContractId: z.string().nullable(),
  contractId: z.string().nullable(),
  status: ContractDocStatus,
  lastDecision: z.string(),
  signatory: z.object({ office: z.string(), title: z.string(), email: z.string().nullable(), name: z.string() }),
  employeeSigned: signed,
  companySigned: signed,
  /** Whether the employee signs in Centra or through an emailed link. */
  employeeHasSignIn: z.boolean(),
  linkSentTo: z.string().nullable(),
  linkExpiresAt: z.string().nullable(),
  documentId: z.string().nullable(),
  paperReason: z.string(),
  cancelReason: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  approval: HrApproval.nullable(),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    /** "employee" or "company" when it is this person's turn to sign. */
    sign: z.enum(["employee", "company"]).nullable(),
    cancel: z.boolean(),
    paper: z.boolean(),
    resend: z.boolean(),
  }),
});
export type ContractDoc = z.infer<typeof ContractDoc>;

/** A line in a list of contract documents. */
export const ContractDocRow = ContractDoc.pick({ id: true, reference: true, employeeId: true, employeeName: true, entityName: true, kind: true, title: true, status: true, createdAt: true, updatedAt: true }).extend({
  /** What it is waiting for, in words. */
  waiting: z.string(),
});
export type ContractDocRow = z.infer<typeof ContractDocRow>;

/** GET /api/hr/contract-docs */
export const ContractDocList = z.object({
  /** Documents waiting for this person to sign. */
  toSign: z.array(ContractDocRow),
  /** Documents HR keeps for the companies this person keeps. */
  kept: z.array(ContractDocRow),
  /** Fixed-term contracts of this person's team ending within 90 days, for their word on renewal. */
  toRecommend: z.array(
    z.object({ contractId: z.string(), employeeId: z.string(), employeeName: z.string(), endsOn: z.string(), recommendation: z.enum(["renew", "end"]).nullable(), note: z.string() }),
  ),
  can: z.object({ draft: z.boolean() }),
});
export type ContractDocList = z.infer<typeof ContractDocList>;

/** POST /api/hr/people/:id/contract-docs */
export const DraftContractDoc = z.object({
  kind: ContractDocKind,
  templateId: z.string().optional().nullable().transform((v) => v || null),
  roleType: z.string().trim().max(80).optional().default(""),
  title: z.string().trim().max(160).optional().default(""),
  body: z.string().trim().max(60_000).optional().default(""),
  fillableFields: z.array(FillableField).max(20).optional(),
  /** The contract a renewal, amendment or termination is about; the current one when left out. */
  previousContractId: z.string().optional().nullable().transform((v) => v || null),
  terms: z.preprocess((v) => v ?? {}, ContractTerms),
});
export type DraftContractDoc = z.input<typeof DraftContractDoc>;

/** PUT /api/hr/contract-docs/:id: change a draft's wording or terms. */
export const EditContractDoc = z.object({
  title: z.string().trim().min(1, "Give the document a title").max(160),
  body: z.string().trim().min(10, "Write the document's text").max(60_000, "The text is too long"),
  roleType: z.string().trim().max(80).optional(),
  fillableFields: z.array(FillableField).max(20).optional(),
  terms: ContractTerms,
});
export type EditContractDoc = z.input<typeof EditContractDoc>;

/** POST /api/hr/contract-docs/:id/sign, and the public signing page. */
export const SignContractDoc = z.object({
  /** The signer's full name, typed as they sign. */
  name: z.string().trim().min(2, "Type your full name").max(120),
  /** A drawn signature (PNG data URL). Left out, a signed-in person's saved signature is used. */
  signature: z.string().optional().default(""),
  /** Keep a newly drawn signature as this person's saved one. */
  save: z.boolean().optional().default(false),
  /** Values for employee-fillable fields defined on this contract/document. */
  filledValues: z.record(z.string(), z.string().max(500)).optional().default({}),
  agree: z.literal(true, { message: "Tick the box to confirm you have read it and agree" }),
});
export type SignContractDoc = z.input<typeof SignContractDoc>;

/** POST /api/hr/contract-docs/:id/cancel */
export const CancelContractDoc = z.object({ reason: z.string().trim().min(1, "Say why it is cancelled").max(300) });
export type CancelContractDoc = z.input<typeof CancelContractDoc>;

/** POST /api/hr/contracts/:id/recommend: the line manager's word on renewing a fixed-term contract. */
export const RecommendRenewal = z
  .object({ recommendation: z.enum(["renew", "end"]), note: z.string().trim().max(500).optional().default("") })
  .refine((v) => v.recommendation === "renew" || v.note.length > 0, { message: "Say why it should not be renewed", path: ["note"] });
export type RecommendRenewal = z.input<typeof RecommendRenewal>;

/** GET /sign/api/:token: what someone with a signing link sees. */
export const PublicSigning = z.object({
  reference: z.string(),
  kind: ContractDocKind.optional().default("new"),
  roleType: z.string().optional().default(""),
  title: z.string(),
  body: z.string(),
  company: z.string(),
  employee: z.string(),
  expiresAt: z.string(),
  fillableFields: z.array(FillableField).optional().default([]),
  filledValues: z.record(z.string(), z.string()).optional().default({}),
  attachment: z
    .object({
      name: z.string(),
      type: z.string(),
      size: z.number(),
    })
    .nullable()
    .optional()
    .default(null),
  /** Set once they have signed, or when the document no longer needs them. */
  done: z.string().nullable(),
});
export type PublicSigning = z.infer<typeof PublicSigning>;

// Centra HR, step 2: contracts with expiry alerts, and the personnel file of documents with access
// tiers (docs/HR-FRAMEWORK.md, 0.17 step 2).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const optionalDate = z.union([z.literal(""), date]).optional().nullable().transform((v) => v || null);

export const ContractType = z.enum(["permanent", "fixed_term", "internship", "national_service", "consultancy", "casual"]);
export type ContractType = z.infer<typeof ContractType>;
export const CONTRACT_TYPE_LABEL: Record<ContractType, string> = {
  permanent: "Permanent",
  fixed_term: "Fixed term",
  internship: "Internship",
  national_service: "National service",
  consultancy: "Consultancy",
  casual: "Casual",
};
/** Every type except permanent runs to an end date. */
export const needsEndDate = (type: ContractType) => type !== "permanent";

export const Renewal = z.enum(["undecided", "renew", "end"]);
export type Renewal = z.infer<typeof Renewal>;
export const RENEWAL_LABEL: Record<Renewal, string> = { undecided: "Not decided", renew: "To be renewed", end: "Not renewed" };

/** An employment contract. Its status follows from its dates. */
export const Contract = z.object({
  id: z.string(),
  employeeId: z.string(),
  type: ContractType,
  reference: z.string(),
  startsOn: date,
  endsOn: date.nullable(),
  status: z.enum(["upcoming", "active", "ended"]),
  /** Days until it ends, from today; null when it has no end date. */
  daysLeft: z.number().int().nullable(),
  probationMonths: z.number().int(),
  probationEndsOn: date.nullable(),
  probationConfirmedOn: date.nullable(),
  probationConfirmedBy: z.string().nullable(),
  renewal: Renewal,
  renewalNote: z.string(),
  /** The line manager's recommendation on renewing it. */
  recommendation: z.enum(["renew", "end"]).nullable(),
  recommendationNote: z.string(),
  recommendedBy: z.string().nullable(),
  notes: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type Contract = z.infer<typeof Contract>;

const contractFields = {
  reference: z.string().trim().max(60).optional().default(""),
  endsOn: optionalDate,
  probationMonths: z.coerce.number().int().min(0, "Probation can't be negative").max(12, "Probation can be at most 12 months").optional().default(0),
  notes: z.string().trim().max(500).optional().default(""),
};

/** POST /api/hr/people/:id/contracts */
export const NewContract = z
  .object({ type: ContractType, startsOn: date, ...contractFields })
  .refine((v) => !needsEndDate(v.type) || v.endsOn, { message: "Give the date this contract ends", path: ["endsOn"] })
  .refine((v) => !v.endsOn || v.endsOn > v.startsOn, { message: "The end date must be after the start", path: ["endsOn"] });
export type NewContract = z.input<typeof NewContract>;

/** PUT /api/hr/contracts/:id: correct or extend a contract. */
export const ContractEdit = z.object(contractFields);
export type ContractEdit = z.input<typeof ContractEdit>;

/** POST /api/hr/contracts/:id/renewal */
export const RenewalDecision = z
  .object({ renewal: Renewal, note: z.string().trim().max(300).optional().default("") })
  .refine((v) => v.renewal !== "end" || v.note.length > 0, { message: "Say why it is not renewed", path: ["note"] });
export type RenewalDecision = z.input<typeof RenewalDecision>;

/** POST /api/hr/contracts/:id/confirm-probation */
export const ConfirmProbation = z.object({ confirmedOn: date });
export type ConfirmProbation = z.input<typeof ConfirmProbation>;

export const DocumentCategory = z.enum(["contract", "offer_letter", "identification", "certificate", "cv", "reference", "medical", "policy", "other"]);
export type DocumentCategory = z.infer<typeof DocumentCategory>;
export const DOCUMENT_CATEGORY_LABEL: Record<DocumentCategory, string> = {
  contract: "Contract",
  offer_letter: "Offer letter",
  identification: "Identification",
  certificate: "Certificate or qualification",
  cv: "CV",
  reference: "Reference",
  medical: "Medical",
  policy: "Signed policy",
  other: "Other",
};

/** Who may open a document, from the HRIS documents register (HR-FRAMEWORK section 3). */
export const DocumentTier = z.enum(["standard", "manager_hr", "hr_admin", "restricted"]);
export type DocumentTier = z.infer<typeof DocumentTier>;
export const TIER_LABEL: Record<DocumentTier, string> = {
  standard: "Standard",
  manager_hr: "Managers and HR",
  hr_admin: "HR only",
  restricted: "Restricted vault",
};
export const TIER_HELP: Record<DocumentTier, string> = {
  standard: "Anyone who can open the record",
  manager_hr: "The person, their managers and HR",
  hr_admin: "The person and HR officers",
  restricted: "The person and the vault's named people; every opening is logged",
};
/** The tier a new document of each category starts at. */
export const DEFAULT_TIER: Record<DocumentCategory, DocumentTier> = {
  contract: "hr_admin",
  offer_letter: "hr_admin",
  identification: "restricted",
  certificate: "standard",
  cv: "manager_hr",
  reference: "hr_admin",
  medical: "restricted",
  policy: "standard",
  other: "hr_admin",
};

/** A document in someone's personnel file (not the file itself). */
export const EmployeeDocument = z.object({
  id: z.string(),
  employeeId: z.string(),
  contractId: z.string().nullable(),
  courseId: z.string().nullable().optional().default(null),
  category: DocumentCategory,
  title: z.string(),
  tier: DocumentTier,
  expiresOn: date.nullable(),
  /** pending: added by the person, waiting for HR to check it. */
  state: z.enum(["pending", "verified", "expiring", "expired"]),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  uploadedBy: z.string(),
  uploadedAt: z.string(),
  verifiedBy: z.string().nullable(),
  verifiedAt: z.string().nullable(),
  /** reason: opening it needs a reason, which is logged (someone else's restricted document). */
  can: z.object({ verify: z.boolean(), remove: z.boolean(), reason: z.boolean() }),
});
export type EmployeeDocument = z.infer<typeof EmployeeDocument>;

/**
 * POST /api/hr/people/:id/documents?… : the file is the request body, so what it is goes in the
 * query string, checked against this.
 */
export const DocumentUpload = z.object({
  name: z.string().min(1, "The file needs a name"),
  category: DocumentCategory,
  title: z.string().trim().min(1, "Give the document a title").max(120, "The title is too long"),
  tier: DocumentTier,
  expiresOn: optionalDate,
  contractId: z.string().optional().nullable().transform((v) => v || null),
  /** For a certificate: the training course it proves. */
  courseId: z.string().optional().nullable().transform((v) => v || null),
});
export type DocumentUpload = z.input<typeof DocumentUpload>;

/** POST /api/hr/documents/:id/file: a reason is needed to open someone else's restricted document. */
export const OpenDocument = z.object({ reason: z.string().trim().max(200).optional().default("") });

/** GET /api/hr/people/:id/file: the contracts and documents this person may see. */
export const PersonnelFile = z.object({
  contracts: z.array(Contract),
  documents: z.array(EmployeeDocument),
  /** Documents in the file this person may not open. */
  hidden: z.number().int(),
  can: z.object({
    /** Keep contracts and verify documents (HR officer or admin where they work). */
    keep: z.boolean(),
    upload: z.boolean(),
    /** The tiers this person may file a document under. */
    tiers: z.array(DocumentTier),
  }),
  storage: z.boolean(),
});
export type PersonnelFile = z.infer<typeof PersonnelFile>;

const who = { employeeId: z.string(), employeeName: z.string(), entityName: z.string() };

/** GET /api/hr/due: what needs HR's attention across the companies this person keeps. */
export const HrDue = z.object({
  contractsEnding: z.array(Contract.extend(who)),
  probationsEnding: z.array(Contract.extend(who)),
  documentsExpiring: z.array(EmployeeDocument.extend(who)),
  documentsToVerify: z.array(EmployeeDocument.extend(who)),
});
export type HrDue = z.infer<typeof HrDue>;

/** How far ahead the "due" lists and alerts look. */
export const DUE_DAYS = { contract: 60, probation: 14, document: 30 } as const;

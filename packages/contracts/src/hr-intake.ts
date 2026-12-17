import { z } from "zod";
import { EmployeeRecord, EmploymentCategory } from "./hr";

export const IntakeStatus = z.enum(["pending", "submitted", "approved", "cancelled"]);
export type IntakeStatus = z.infer<typeof IntakeStatus>;

export const CreateIntakeInvite = z.object({
  entityId: z.string().min(1),
  email: z.string().email(),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  jobTitle: z.string().trim().max(120).optional().default(""),
  category: EmploymentCategory.optional().default("probation"),
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sendEmail: z.boolean().optional().default(true),
});
export type CreateIntakeInvite = z.input<typeof CreateIntakeInvite>;

/** A unit a new hire can say they are joining. */
export const IntakeUnitChoice = z.object({ id: z.string(), name: z.string(), type: z.enum(["service", "component"]) });
export type IntakeUnitChoice = z.infer<typeof IntakeUnitChoice>;

export const SubmitIntake = z.object({
  /** The service unit or component unit they are joining; HR can change it when approving. */
  orgUnitId: z.string().optional().default(""),
  firstName: z.string().trim().min(1, "Enter your first name").max(80),
  lastName: z.string().trim().min(1, "Enter your last name").max(80),
  otherNames: z.string().trim().max(80).optional().default(""),
  preferredName: z.string().trim().max(80).optional().default(""),
  workPhone: z.string().trim().max(40).optional().default(""),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give your date of birth as YYYY-MM-DD").or(z.literal("")).optional().default(""),
  homeAddress: z.string().trim().max(240).optional().default(""),
  idType: z.string().trim().max(40).optional().default("Ghana Card"),
  idNumber: z.string().trim().max(40).optional().default(""),
  ssnit: z.string().trim().max(30).optional().default(""),
  tin: z.string().trim().max(30).optional().default(""),
  bankName: z.string().trim().max(80).optional().default(""),
  bankBranch: z.string().trim().max(80).optional().default(""),
  bankAccountName: z.string().trim().max(100).optional().default(""),
  bankAccountNumber: z.string().trim().max(30).optional().default(""),
  momoNumber: z.string().trim().max(20).optional().default(""),
  emergencyName: z.string().trim().max(100).optional().default(""),
  emergencyRelation: z.string().trim().max(40).optional().default(""),
  emergencyPhone: z.string().trim().max(30).optional().default(""),
});
export type SubmitIntake = z.input<typeof SubmitIntake>;

export const IntakeInvite = z
  .object({
    id: z.string(),
    entityId: z.string(),
    entityName: z.string(),
    email: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    jobTitle: z.string(),
    category: EmploymentCategory,
    joinedOn: z.string(),
    status: IntakeStatus,
    expiresAt: z.string(),
    submittedAt: z.string().nullable(),
    employeeId: z.string().nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
    payload: SubmitIntake.partial().nullable().optional(),
  })
  .passthrough();
export type IntakeInvite = z.infer<typeof IntakeInvite>;

export const IntakeInviteList = z.object({
  invites: z.array(IntakeInvite),
  canAdd: z.boolean(),
});
export type IntakeInviteList = z.infer<typeof IntakeInviteList>;

export const IntakeInviteCreated = z.object({
  invite: IntakeInvite,
  link: z.string(),
  emailed: z.boolean(),
});
export type IntakeInviteCreated = z.infer<typeof IntakeInviteCreated>;

export const PublicIntakeView = z
  .object({
    company: z.string(),
    email: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    jobTitle: z.string(),
    joinedOn: z.string(),
    expiresAt: z.string(),
    status: IntakeStatus,
    units: z.array(IntakeUnitChoice).optional(),
    done: z.string().optional(),
  })
  .passthrough();
export type PublicIntakeView = z.infer<typeof PublicIntakeView>;

export const ApproveIntake = z.object({
  entityId: z.string().min(1),
  orgUnitId: z.string().optional().default(""),
  departmentCode: z.string().optional().default(""),
  positionId: z.string().optional().default(""),
  jobTitle: z.string().trim().min(1, "Enter a job title").max(120),
  category: EmploymentCategory.optional().default("probation"),
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  workLocation: z.string().trim().max(120).optional().default(""),
});
export type ApproveIntake = z.input<typeof ApproveIntake>;

export const IntakeApproved = z.object({
  invite: IntakeInvite,
  employee: EmployeeRecord,
});
export type IntakeApproved = z.infer<typeof IntakeApproved>;

export const CompanyIntakeLink = z.object({
  entityId: z.string(),
  entityName: z.string(),
  legalName: z.string(),
  kind: z.enum(["holding", "subsidiary", "component"]),
  isParent: z.boolean(),
  active: z.boolean(),
  token: z.string().nullable(),
  link: z.string().nullable(),
  submissionCount: z.number().int().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
});
export type CompanyIntakeLink = z.infer<typeof CompanyIntakeLink>;

export const CompanyIntakeLinksResponse = z.object({
  companies: z.array(CompanyIntakeLink),
  canManage: z.boolean(),
});
export type CompanyIntakeLinksResponse = z.infer<typeof CompanyIntakeLinksResponse>;

export const CreateOrRotateCompanyLinkInput = z.object({
  entityId: z.string().min(1),
  rotate: z.boolean().optional().default(false),
});
export type CreateOrRotateCompanyLinkInput = z.input<typeof CreateOrRotateCompanyLinkInput>;

export const CompanyIntakeLinkMutated = z.object({
  link: z.string(),
  record: CompanyIntakeLink,
});
export type CompanyIntakeLinkMutated = z.infer<typeof CompanyIntakeLinkMutated>;

export const ToggleCompanyLinkInput = z.object({
  entityId: z.string().min(1),
  active: z.boolean(),
});
export type ToggleCompanyLinkInput = z.input<typeof ToggleCompanyLinkInput>;

export const PublicCompanyIntakeView = z
  .object({
    entityId: z.string(),
    companyName: z.string(),
    legalName: z.string(),
    logoUrl: z.string().nullable(),
    active: z.boolean(),
    units: z.array(IntakeUnitChoice).optional(),
    done: z.string().optional(),
  })
  .passthrough();
export type PublicCompanyIntakeView = z.infer<typeof PublicCompanyIntakeView>;

export const SubmitCompanyIntake = SubmitIntake.extend({
  email: z.string().trim().email("Enter a valid email address"),
  jobTitle: z.string().trim().max(120).optional().default(""),
});
export type SubmitCompanyIntake = z.input<typeof SubmitCompanyIntake>;

export const hrIntakeEndpoints = {
  "GET /api/hr/intake": { response: IntakeInviteList },
  "POST /api/hr/intake": { body: CreateIntakeInvite, response: IntakeInviteCreated },
  "POST /api/hr/intake/:id/cancel": { response: IntakeInvite },
  "POST /api/hr/intake/:id/approve": { body: ApproveIntake, response: IntakeApproved },
  "GET /api/hr/intake/companies": { response: CompanyIntakeLinksResponse },
  "POST /api/hr/intake/companies": { body: CreateOrRotateCompanyLinkInput, response: CompanyIntakeLinkMutated },
  "POST /api/hr/intake/companies/toggle": { body: ToggleCompanyLinkInput, response: CompanyIntakeLink },
  "GET /intake/api/:token": { response: PublicIntakeView },
  "POST /intake/api/:token": { body: SubmitIntake, response: PublicIntakeView },
  "GET /api/intake/company/:token": { response: PublicCompanyIntakeView },
  "POST /api/intake/company/:token": { body: SubmitCompanyIntake, response: PublicCompanyIntakeView },
} as const;

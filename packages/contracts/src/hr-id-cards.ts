// Virtual Staff ID Cards: contracts shared by the server and React screens.
import { z } from "zod";

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const BloodGroup = z.enum(BLOOD_GROUPS);
export type BloodGroup = z.infer<typeof BloodGroup>;

export const IdCardStatus = z.enum(["active", "revoked"]);
export type IdCardStatus = z.infer<typeof IdCardStatus>;

export const IdCardRecord = z.object({
  id: z.string(),
  employeeId: z.string(),
  verifyToken: z.string(),
  verifyPath: z.string(),
  bloodGroup: BloodGroup.nullable(),
  emergencyPhone: z.string().nullable(),
  status: IdCardStatus,
  issuedAt: z.string(),
  issuedBy: z.string(),
  revokedAt: z.string().nullable(),
  revokedBy: z.string().nullable(),
  revokeReason: z.string().nullable(),
  updatedAt: z.string(),
});
export type IdCardRecord = z.infer<typeof IdCardRecord>;

/** Full card view model for an employee (front + back details + issued card state). */
export const IdCard = z.object({
  employeeId: z.string(),
  staffNumber: z.string(),
  fullName: z.string(),
  jobTitle: z.string(),
  unitName: z.string().nullable(),
  departmentName: z.string().nullable(),
  entityId: z.string(),
  entityName: z.string(),
  legalEntityName: z.string(),
  companyAddress: z.string(),
  companyPhone: z.string(),
  companyEmail: z.string(),
  logoUrl: z.string().nullable(),
  photoUrl: z.string().nullable(),
  employeeStatus: z.enum(["active", "left"]),
  card: IdCardRecord.nullable(),
});
export type IdCard = z.infer<typeof IdCard>;

export const MyIdCardResponse = z.object({
  item: IdCard.nullable(),
});
export type MyIdCardResponse = z.infer<typeof MyIdCardResponse>;

export const IdCardListResponse = z.object({
  items: z.array(IdCard),
  canManage: z.boolean(),
});
export type IdCardListResponse = z.infer<typeof IdCardListResponse>;

export const UpsertIdCardBody = z.object({
  bloodGroup: z
    .union([BloodGroup, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === "" ? null : v)),
  emergencyPhone: z
    .string()
    .trim()
    .max(40, "Emergency phone is too long")
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  reissue: z.boolean().optional().default(false),
});
export type UpsertIdCardBody = z.input<typeof UpsertIdCardBody>;

export const RevokeIdCardBody = z.object({
  reason: z.string().trim().max(300, "Reason is too long").optional().default(""),
});
export type RevokeIdCardBody = z.input<typeof RevokeIdCardBody>;

/** Public verification answer: strictly public badge identity fields only, zero vault/PII. */
export const PublicIdVerifyResponse = z.object({
  valid: z.boolean(),
  status: z.enum(["active", "revoked", "not_found"]),
  fullName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  staffNumber: z.string().nullable(),
  department: z.string().nullable(),
  companyName: z.string().nullable(),
  legalEntityName: z.string().nullable(),
  logoUrl: z.string().nullable(),
  photoUrl: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type PublicIdVerifyResponse = z.infer<typeof PublicIdVerifyResponse>;

export const hrIdCardEndpoints = {
  "GET /api/hr/id-cards/me": { response: MyIdCardResponse },
  "GET /api/hr/id-cards": { response: IdCardListResponse },
  "PUT /api/hr/people/:id/id-card": { body: UpsertIdCardBody, response: IdCard },
  "POST /api/hr/people/:id/id-card/revoke": { body: RevokeIdCardBody, response: IdCard },
  "GET /api/public/verify-id/:token": { response: PublicIdVerifyResponse },
} as const;

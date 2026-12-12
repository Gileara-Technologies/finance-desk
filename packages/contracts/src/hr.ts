// Centra HR: the employee register (docs/HR-FRAMEWORK.md, 0.17 step 1).
import { z } from "zod";
import { ManagerRef } from "./hr-lines";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const name = (label: string, max = 60) => z.string().trim().min(1, `Give the ${label}`).max(max, `The ${label} is too long`);

export const EmploymentCategory = z.enum(["permanent", "fixed_term", "probation", "contract", "intern", "national_service", "casual"]);
export type EmploymentCategory = z.infer<typeof EmploymentCategory>;
export const CATEGORY_LABEL: Record<EmploymentCategory, string> = {
  permanent: "Permanent",
  fixed_term: "Fixed term",
  probation: "On probation",
  contract: "Contractor",
  intern: "Intern",
  national_service: "National service",
  casual: "Casual",
};

/** A job as it stands from a date: where they work and what they do. */
export const EmploymentEntry = z.object({
  id: z.string(),
  effectiveFrom: date,
  entityId: z.string(),
  entityName: z.string(),
  orgUnitId: z.string().nullable(),
  orgUnitName: z.string().nullable(),
  departmentCode: z.string().nullable(),
  departmentName: z.string().nullable(),
  jobTitle: z.string(),
  positionId: z.string().nullable(),
  positionTitle: z.string().nullable(),
  category: EmploymentCategory,
  workLocation: z.string(),
  reason: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type EmploymentEntry = z.infer<typeof EmploymentEntry>;

/** One row of the staff list. */
export const EmployeeSummary = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  jobTitle: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  departmentName: z.string().nullable(),
  category: EmploymentCategory,
  status: z.enum(["active", "left"]),
  joinedOn: date,
});
export type EmployeeSummary = z.infer<typeof EmployeeSummary>;

/** An employee's record: standard details, the current job and the job history (newest first). */
export const EmployeeRecord = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  otherNames: z.string(),
  preferredName: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  workEmail: z.string(),
  workPhone: z.string(),
  formerIds: z.array(z.string()),
  status: z.enum(["active", "left"]),
  joinedOn: date,
  leftOn: z.string().nullable(),
  current: EmploymentEntry.nullable(),
  history: z.array(EmploymentEntry),
  lineManager: ManagerRef.nullable(),
  functionalManagers: z.array(ManagerRef),
  /** What the person looking may do with this record. */
  can: z.object({ edit: z.boolean() }),
});
export type EmployeeRecord = z.infer<typeof EmployeeRecord>;

/** GET /api/hr/people */
export const EmployeeList = z.object({ people: z.array(EmployeeSummary), canAdd: z.boolean() });

const job = {
  entityId: z.string().min(1, "Choose the employing company or unit"),
  orgUnitId: z.string().optional().nullable(),
  departmentCode: z.string().optional().nullable(),
  jobTitle: name("job title", 120),
  positionId: z.string().optional().nullable(),
  category: EmploymentCategory,
  workLocation: z.string().trim().max(120).optional().default(""),
};

/** POST /api/hr/people: a new employee and their first job. The staff ID is issued by the server. */
export const NewEmployee = z.object({
  firstName: name("first name"),
  lastName: name("last name"),
  otherNames: z.string().trim().max(120).optional().default(""),
  preferredName: z.string().trim().max(60).optional().default(""),
  email: z.union([z.literal(""), z.string().trim().email("That email does not look right")]).optional().default(""),
  workPhone: z.string().trim().max(30).optional().default(""),
  joinedOn: date,
  formerIds: z.array(z.string().trim().min(1).max(30)).max(10).optional().default([]),
  ...job,
});
export type NewEmployee = z.input<typeof NewEmployee>;

/** POST /api/hr/people/:id/employment: a change to their job from a date. */
export const EmploymentChange = z.object({
  effectiveFrom: date,
  reason: name("reason for the change", 200),
  ...job,
});
export type EmploymentChange = z.input<typeof EmploymentChange>;

/** PUT /api/hr/people/:id: names and work contact details. */
export const EmployeeDetails = z.object({
  firstName: name("first name"),
  lastName: name("last name"),
  otherNames: z.string().trim().max(120).optional().default(""),
  preferredName: z.string().trim().max(60).optional().default(""),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address")]).optional(),
  workPhone: z.string().trim().max(30).optional().default(""),
});
export type EmployeeDetails = z.input<typeof EmployeeDetails>;

/** GET /api/hr/options: the choices the HR forms offer. */
export const HrOptions = z.object({
  units: z.array(z.object({ id: z.string(), name: z.string(), path: z.array(z.string()), canAdd: z.boolean() })),
  departments: z.array(z.object({ code: z.string(), name: z.string() })),
  orgUnits: z.array(z.object({ id: z.string(), name: z.string(), entityId: z.string() })),
  /** Active positions in the companies this person keeps records for. */
  positions: z.array(z.object({ id: z.string(), title: z.string(), entityId: z.string(), grade: z.string() })),
  role: z.enum(["employee", "manager", "officer", "admin"]).nullable(),
});
export type HrOptions = z.infer<typeof HrOptions>;

/** GET /api/hr/me: the signed-in person's own record, if HR has one for them. */
export const MyRecord = z.object({ record: EmployeeRecord.nullable() });

/** The details a person may ask HR to change on their own record. */
export const SELF_FIELDS = ["firstName", "lastName", "otherNames", "preferredName", "workPhone"] as const;
export type SelfField = (typeof SELF_FIELDS)[number];
export const SELF_FIELD_LABEL: Record<SelfField, string> = { firstName: "First name", lastName: "Last name", otherNames: "Other names", preferredName: "Known as", workPhone: "Work phone" };

const selfValues = z.object({ firstName: z.string(), lastName: z.string(), otherNames: z.string(), preferredName: z.string(), workPhone: z.string() });

/** A request to change one's own details, and what HR decided. */
export const DetailChange = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  entityName: z.string(),
  requestedBy: z.string(),
  before: selfValues,
  proposed: selfValues.partial(),
  note: z.string(),
  status: z.enum(["pending", "approved", "declined", "withdrawn"]),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string(),
  createdAt: z.string(),
});
export type DetailChange = z.infer<typeof DetailChange>;

/** POST /api/hr/me/changes: the new values (only those changing) and a note for HR. */
export const AskDetailChange = z
  .object({
    firstName: name("first name").optional(),
    lastName: name("last name").optional(),
    otherNames: z.string().trim().max(120).optional(),
    preferredName: z.string().trim().max(60).optional(),
    workPhone: z.string().trim().max(30).optional(),
    note: z.string().trim().max(300).optional().default(""),
  })
  .refine((v) => SELF_FIELDS.some((f) => v[f] !== undefined), { message: "Change at least one detail" });
export type AskDetailChange = z.input<typeof AskDetailChange>;

/** POST /api/hr/changes/:id/decide */
export const DecideDetailChange = z
  .object({ decision: z.enum(["approve", "decline"]), note: z.string().trim().max(300).optional().default("") })
  .refine((v) => v.decision === "approve" || v.note.length > 0, { message: "Say why it is declined", path: ["note"] });
export type DecideDetailChange = z.input<typeof DecideDetailChange>;

/** GET /api/hr/changes: requests waiting for this HR officer, and recent decisions. */
export const DetailChangeList = z.object({ pending: z.array(DetailChange), recent: z.array(DetailChange) });

/** GET /api/hr/me/changes: the person's own requests, newest first. */
export const MyDetailChanges = z.object({ changes: z.array(DetailChange) });

// Centra HR 0.17, step 4: capacity development (docs/HR-0.17-PLAN.md, section D).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const optionalDate = z.union([z.literal(""), date]).optional().nullable().transform((v) => v || null);
const text = (max: number) => z.string().trim().max(max).optional().default("");
const optionalId = z.string().optional().nullable().transform((v) => v || null);

export const NeedKind = z.enum(["skill", "compliance", "development"]);
export type NeedKind = z.infer<typeof NeedKind>;
export const NEED_KIND_LABEL: Record<NeedKind, string> = { skill: "Skill", compliance: "Compliance", development: "Development" };

export const NeedPriority = z.enum(["low", "medium", "high"]);
export type NeedPriority = z.infer<typeof NeedPriority>;
export const PRIORITY_LABEL: Record<NeedPriority, string> = { low: "Low", medium: "Medium", high: "High" };

export const NeedStatus = z.enum(["raised", "agreed", "declined", "planned", "done", "dropped"]);
export type NeedStatus = z.infer<typeof NeedStatus>;
export const NEED_STATUS_LABEL: Record<NeedStatus, string> = { raised: "Waiting for the line manager", agreed: "Agreed, to plan", declined: "Not agreed", planned: "Booked on a session", done: "Done", dropped: "Dropped" };

export const NeedSource = z.enum(["self", "manager", "hr", "review"]);
export type NeedSource = z.infer<typeof NeedSource>;
export const NEED_SOURCE_LABEL: Record<NeedSource, string> = { self: "Raised by them", manager: "Raised by their manager", hr: "Raised by HR", review: "From a review" };

export const MandatoryFor = z.enum(["none", "company", "department", "position"]);
export type MandatoryFor = z.infer<typeof MandatoryFor>;

export const BookingStatus = z.enum(["nominated", "booked", "declined", "cancelled", "attended", "absent"]);
export type BookingStatus = z.infer<typeof BookingStatus>;
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = { nominated: "Waiting for the line manager", booked: "Booked", declined: "Not agreed", cancelled: "Cancelled", attended: "Attended", absent: "Did not attend" };

export const TrainingOutcome = z.enum(["passed", "failed", "completed"]);
export type TrainingOutcome = z.infer<typeof TrainingOutcome>;
export const TRAINING_OUTCOME_LABEL: Record<TrainingOutcome, string> = { passed: "Passed", failed: "Did not pass", completed: "Completed" };

export const ComplianceStatus = z.enum(["ok", "expiring", "lapsed", "missing"]);
export type ComplianceStatus = z.infer<typeof ComplianceStatus>;
export const COMPLIANCE_LABEL: Record<ComplianceStatus, string> = { ok: "Held", expiring: "Lapses within 60 days", lapsed: "Lapsed", missing: "Not held" };

/** Who a course is offered to, from the widest to a single person. */
export const CourseScope = z.enum(["group", "company", "unit", "team", "individual"]);
export type CourseScope = z.infer<typeof CourseScope>;
export const COURSE_SCOPE_LABEL: Record<CourseScope, string> = { group: "The whole group", company: "A company", unit: "A service or component unit", team: "A team", individual: "One person" };

export const Course = z.object({
  scope: CourseScope,
  scopeUnitId: z.string().nullable(),
  scopeEmployeeId: z.string().nullable(),
  /** Who it is offered to, in words: "The Fortitier team of Studio". */
  scopeLabel: z.string(),
  /** A link to the course, for a self-paced one such as a free Udemy course. */
  link: z.string(),
  selfPaced: z.boolean(),
  id: z.string(),
  entityId: z.string().nullable(),
  entityName: z.string(),
  title: z.string(),
  provider: z.enum(["internal", "external"]),
  providerName: z.string(),
  description: z.string(),
  mandatoryFor: MandatoryFor,
  mandatoryDepartment: z.string().nullable(),
  mandatoryPositionId: z.string().nullable(),
  /** Who must hold it, in words: "Everyone at Gileara", "The IT department". */
  mandatoryLabel: z.string(),
  validMonths: z.number().nullable(),
  active: z.boolean(),
  can: z.object({ edit: z.boolean() }),
});
export type Course = z.infer<typeof Course>;

/** POST /api/hr/training/courses, PUT /api/hr/training/courses/:id */
export const CourseInput = z
  .object({
    entityId: optionalId,
    title: z.string().trim().min(1, "Name the course").max(160),
    provider: z.enum(["internal", "external"]),
    providerName: text(160),
    description: text(4000),
    /** A unit or team of that company, or one person, narrows who it is offered to. */
    scopeUnitId: optionalId,
    scopeEmployeeId: optionalId,
    link: z.union([z.literal(""), z.string().trim().url("Give the full web address, starting with https://").max(300)]).optional().default(""),
    selfPaced: z.boolean().optional().default(false),
    mandatoryFor: MandatoryFor.optional().default("none"),
    mandatoryDepartment: optionalId,
    mandatoryPositionId: optionalId,
    validMonths: z.union([z.literal(""), z.coerce.number().int().min(1, "At least a month").max(120)]).optional().nullable().transform((v) => (v === "" || v === undefined ? null : v)),
    active: z.boolean().optional().default(true),
  })
  .refine((v) => v.mandatoryFor !== "department" || v.mandatoryDepartment, { message: "Choose the department", path: ["mandatoryDepartment"] })
  .refine((v) => v.mandatoryFor !== "position" || v.mandatoryPositionId, { message: "Choose the position", path: ["mandatoryPositionId"] });
export type CourseInput = z.input<typeof CourseInput>;

export const Need = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  title: z.string(),
  kind: NeedKind,
  priority: NeedPriority,
  targetOn: z.string().nullable(),
  detail: z.string(),
  courseId: z.string().nullable(),
  courseTitle: z.string().nullable(),
  source: NeedSource,
  status: NeedStatus,
  raisedBy: z.string(),
  raisedByName: z.string(),
  decisionNote: z.string(),
  createdAt: z.string(),
  can: z.object({ decide: z.boolean(), drop: z.boolean() }),
});
export type Need = z.infer<typeof Need>;

/** POST /api/hr/training/needs: for yourself, or (as their manager or HR) for someone else. */
export const NeedInput = z.object({
  employeeId: optionalId,
  title: z.string().trim().min(1, "Say what the training is for").max(160),
  kind: NeedKind,
  priority: NeedPriority.optional().default("medium"),
  targetOn: optionalDate,
  detail: text(2000),
  courseId: optionalId,
});
export type NeedInput = z.input<typeof NeedInput>;

/** POST /api/hr/training/needs/:id/decide, POST /api/hr/training/bookings/:id/decide */
export const DecideTraining = z.object({ decision: z.enum(["agree", "decline"]), note: text(500) }).refine((v) => v.decision === "agree" || v.note, { message: "Say why you don't agree", path: ["note"] });
export type DecideTraining = z.input<typeof DecideTraining>;

export const Booking = z.object({
  id: z.string(),
  sessionId: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  needId: z.string().nullable(),
  status: BookingStatus,
  outcome: TrainingOutcome.nullable(),
  outcomeNote: z.string(),
  completedOn: z.string().nullable(),
  certificateDocumentId: z.string().nullable(),
  note: z.string(),
  // The session, so a booking reads on its own.
  courseId: z.string(),
  courseTitle: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  times: z.string(),
  place: z.string(),
  link: z.string(),
  can: z.object({ decide: z.boolean(), complete: z.boolean(), certificate: z.boolean(), cancel: z.boolean() }),
});
export type Booking = z.infer<typeof Booking>;

export const Session = z.object({
  id: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  entityName: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  times: z.string(),
  place: z.string(),
  link: z.string(),
  capacity: z.number().nullable(),
  facilitator: z.string(),
  status: z.enum(["scheduled", "done", "cancelled"]),
  notes: z.string(),
  booked: z.number(),
  seatsLeft: z.number().nullable(),
  /** The places on it, for HR. */
  bookings: z.array(Booking),
  can: z.object({ edit: z.boolean(), book: z.boolean() }),
});
export type Session = z.infer<typeof Session>;

/** POST /api/hr/training/sessions, PUT /api/hr/training/sessions/:id */
export const SessionInput = z
  .object({
    courseId: z.string().min(1, "Choose the course"),
    startsOn: date,
    endsOn: optionalDate,
    times: text(80),
    place: text(160),
    link: z
      .union([
        z.literal(""),
        z
          .string()
          .trim()
          .url("That link does not look right")
          .max(500)
          .refine((v) => /^https?:\/\//i.test(v), "Link must start with http:// or https://"),
      ])
      .optional()
      .default(""),
    capacity: z.union([z.literal(""), z.coerce.number().int().min(1).max(500)]).optional().nullable().transform((v) => (v === "" || v === undefined ? null : v)),
    facilitator: text(160),
    notes: text(2000),
    status: z.enum(["scheduled", "done", "cancelled"]).optional().default("scheduled"),
  })
  .refine((v) => !v.endsOn || v.endsOn >= v.startsOn, { message: "It ends before it starts", path: ["endsOn"] });
export type SessionInput = z.input<typeof SessionInput>;

/** POST /api/hr/training/sessions/:id/book: HR books people, from an agreed need or directly. */
export const BookPeople = z.object({ employeeIds: z.array(z.string().min(1)).min(1, "Choose who to book").max(100), needId: optionalId });
export type BookPeople = z.input<typeof BookPeople>;

/** POST /api/hr/training/sessions/:id/nominate: put yourself forward; your line manager agrees. */
export const Nominate = z.object({ note: text(500) });
export type Nominate = z.input<typeof Nominate>;

/** POST /api/hr/training/bookings/:id/complete: attendance and the outcome. */
export const CompleteBooking = z.object({ attended: z.boolean(), outcome: TrainingOutcome.optional().nullable(), note: text(1000), completedOn: optionalDate }).refine((v) => !v.attended || v.outcome, { message: "Choose the outcome", path: ["outcome"] });
export type CompleteBooking = z.input<typeof CompleteBooking>;

export const Certificate = z.object({
  documentId: z.string(),
  courseId: z.string().nullable(),
  courseTitle: z.string().nullable(),
  title: z.string(),
  expiresOn: z.string().nullable(),
  status: ComplianceStatus,
});
export type Certificate = z.infer<typeof Certificate>;

export const ComplianceRow = z.object({
  employeeId: z.string(),
  employeeName: z.string(),
  entityName: z.string(),
  department: z.string().nullable(),
  courseId: z.string(),
  courseTitle: z.string(),
  status: ComplianceStatus,
  expiresOn: z.string().nullable(),
});
export type ComplianceRow = z.infer<typeof ComplianceRow>;

/** GET /api/hr/training/me */
export const MyTraining = z.object({
  employeeId: z.string().nullable(),
  needs: z.array(Need),
  bookings: z.array(Booking),
  certificates: z.array(Certificate),
  mandatory: z.array(ComplianceRow),
  /** Sessions coming up that this person can put themselves forward for. */
  sessions: z.array(Session),
  /** For a line manager: needs and nominations from their team, waiting for them. */
  toAgree: z.object({ needs: z.array(Need), nominations: z.array(Booking) }),
  team: z.array(z.object({ id: z.string(), name: z.string() })),
  courses: z.array(z.object({ id: z.string(), title: z.string() })),
});
export type MyTraining = z.infer<typeof MyTraining>;

/** GET /api/hr/training: HR's view. */
export const TrainingBoard = z.object({
  needs: z.array(Need),
  courses: z.array(Course),
  sessions: z.array(Session),
  compliance: z.array(ComplianceRow),
  people: z.array(z.object({ id: z.string(), name: z.string(), entityName: z.string() })),
  units: z.array(z.object({ id: z.string(), name: z.string() })),
  can: z.object({ group: z.boolean() }),
});
export type TrainingBoard = z.infer<typeof TrainingBoard>;

/** GET /api/hr/people/:id/training: training on the record. */
export const PersonTraining = z.object({ needs: z.array(Need), bookings: z.array(Booking), certificates: z.array(Certificate), mandatory: z.array(ComplianceRow) });
export type PersonTraining = z.infer<typeof PersonTraining>;

// ---- Self-paced courses, such as free Udemy courses ----

export const StudyStatus = z.enum(["reported", "verified", "declined"]);
export type StudyStatus = z.infer<typeof StudyStatus>;
export const STUDY_STATUS_LABEL: Record<StudyStatus, string> = { reported: "Waiting to be verified", verified: "Verified", declined: "Not accepted" };

/** A person's report that they finished a self-paced course, with their certificate. */
export const StudyReport = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  completedOn: z.string(),
  documentId: z.string(),
  note: z.string(),
  status: StudyStatus,
  decidedBy: z.string().nullable(),
  decisionNote: z.string(),
  createdAt: z.string(),
  can: z.object({ decide: z.boolean() }),
});
export type StudyReport = z.infer<typeof StudyReport>;

/** A self-paced course this person can take, and where they stand with it. */
export const StudyCourse = z.object({
  id: z.string(),
  title: z.string(),
  providerName: z.string(),
  link: z.string(),
  description: z.string(),
  mandatory: z.boolean(),
  state: z.enum(["open", "waiting", "done"]),
});
export type StudyCourse = z.infer<typeof StudyCourse>;

export const StudyView = z.object({
  /** False when this sign-in has no staff record to report against. */
  canReport: z.boolean(),
  courses: z.array(StudyCourse),
  mine: z.array(StudyReport),
  /** Reports from their team (or, for HR, from the people they keep records for) that wait for verification. */
  toVerify: z.array(StudyReport),
});
export type StudyView = z.infer<typeof StudyView>;

export const DecideStudy = z.object({ decision: z.enum(["verified", "declined"]), note: z.string().trim().max(300).optional().default("") });
export type DecideStudy = z.input<typeof DecideStudy>;

export const hrStudyEndpoints = {
  "GET /api/hr/training/study": { response: StudyView },
  "POST /api/hr/training/study/:id/decide": { body: DecideStudy, response: StudyReport },
  /** The certificate is the request body; the day finished, a note and the file name come in the query string. */
  "POST /api/hr/training/courses/:id/report": { response: StudyReport },
} as const;

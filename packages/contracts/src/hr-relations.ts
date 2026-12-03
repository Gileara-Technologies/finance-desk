// Centra HR, step 7: employee relations cases, attendance, the HR dashboard and reports
// (docs/HR-FRAMEWORK.md, 0.17 step 7).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:30");
const optionalTime = z.union([z.literal(""), time]).optional().nullable().transform((v) => v || null);
const text = (max: number) => z.string().trim().max(max).optional().default("");

// Cases

export const CaseKind = z.enum(["disciplinary", "grievance", "harassment", "whistleblower"]);
export type CaseKind = z.infer<typeof CaseKind>;
export const CASE_KIND_LABEL: Record<CaseKind, string> = { disciplinary: "Disciplinary", grievance: "Grievance", harassment: "Harassment", whistleblower: "Whistleblowing" };

export const CaseStatus = z.enum(["open", "investigating", "awaiting_approval", "decided", "closed"]);
export type CaseStatus = z.infer<typeof CaseStatus>;
export const CASE_STATUS_LABEL: Record<CaseStatus, string> = { open: "Open", investigating: "Being investigated", awaiting_approval: "Outcome waiting for approval", decided: "Decided", closed: "Closed" };

export const OutcomeKind = z.enum(["no_case", "resolved", "advice", "warning", "final_warning", "suspension", "dismissal"]);
export type OutcomeKind = z.infer<typeof OutcomeKind>;
export const OUTCOME_LABEL: Record<OutcomeKind, string> = { no_case: "No case to answer", resolved: "Resolved", advice: "Advice or coaching", warning: "Written warning", final_warning: "Final written warning", suspension: "Suspension", dismissal: "Dismissal" };
/** Outcomes that are disciplinary action, decided through the disciplinary chain. */
export const ACTION_OUTCOMES: OutcomeKind[] = ["warning", "final_warning", "suspension", "dismissal"];

export const CaseSummary = z.object({
  id: z.string(),
  ref: z.string(),
  kind: CaseKind,
  entityName: z.string(),
  subjectName: z.string().nullable(),
  /** Hidden ("Anonymous") for an anonymous report, except to vault holders. */
  raisedBy: z.string(),
  title: z.string(),
  status: CaseStatus,
  investigator: z.string().nullable(),
  outcomeKind: OutcomeKind.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** How this person comes to see it. */
  as: z.enum(["raiser", "investigator", "vault", "subject"]),
});
export type CaseSummary = z.infer<typeof CaseSummary>;

/** GET /api/hr/cases */
export const CaseList = z.object({ cases: z.array(CaseSummary), vault: z.boolean() });
export type CaseList = z.infer<typeof CaseList>;

/** GET /api/hr/cases/:id. A vault holder who is not on the case opens it with ?reason=, logged. */
export const CaseDetail = CaseSummary.extend({
  summary: z.string(),
  subjectEmployeeId: z.string().nullable(),
  outcome: z.string(),
  flowId: z.string().nullable(),
  notes: z.array(z.object({ id: z.string(), note: z.string(), by: z.string(), at: z.string() })),
  logged: z.boolean(),
  can: z.object({ assign: z.boolean(), note: z.boolean(), decide: z.boolean(), close: z.boolean() }),
});
export type CaseDetail = z.infer<typeof CaseDetail>;

/** POST /api/hr/cases */
export const NewCase = z
  .object({
    kind: CaseKind,
    entityId: z.string().min(1, "Choose the company"),
    subjectEmployeeId: z.string().optional().nullable().transform((v) => v || null),
    title: z.string().trim().min(1, "Give it a short title").max(120),
    summary: z.string().trim().min(1, "Say what happened").max(6000),
    anonymous: z.boolean().optional().default(false),
  })
  .refine((v) => v.kind !== "disciplinary" || v.subjectEmployeeId, { message: "Name the person the case is about", path: ["subjectEmployeeId"] })
  .refine((v) => !v.anonymous || v.kind === "whistleblower", { message: "Only a whistleblowing report can be anonymous", path: ["anonymous"] });
export type NewCase = z.input<typeof NewCase>;

/** POST /api/hr/cases/:id/investigator */
export const AssignInvestigator = z.object({ email: z.string().trim().email("Give the investigator's email") });
export type AssignInvestigator = z.input<typeof AssignInvestigator>;

/** POST /api/hr/cases/:id/notes */
export const CaseNote = z.object({ note: z.string().trim().min(1, "Write the note").max(4000) });
export type CaseNote = z.input<typeof CaseNote>;

/** POST /api/hr/cases/:id/decide. Disciplinary action goes through the disciplinary chain first. */
export const DecideCase = z.object({ outcomeKind: OutcomeKind, outcome: z.string().trim().min(1, "Write the outcome").max(4000) });
export type DecideCase = z.input<typeof DecideCase>;

// Attendance

export const AttendanceEntry = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  day: z.string(),
  clockIn: z.string().nullable(),
  clockOut: z.string().nullable(),
  late: z.boolean(),
  hours: z.number().nullable(),
  source: z.enum(["self", "hr", "import"]),
  note: z.string(),
  corrected: z.object({ by: z.string(), at: z.string(), original: z.string() }).nullable(),
});
export type AttendanceEntry = z.infer<typeof AttendanceEntry>;

/** GET /api/hr/attendance/me: today and the last 31 days. */
export const MyAttendance = z.object({
  employeeId: z.string().nullable(),
  today: AttendanceEntry.nullable(),
  recent: z.array(AttendanceEntry),
  hours: z.object({ workStart: z.string(), workEnd: z.string(), graceMinutes: z.number() }),
});
export type MyAttendance = z.infer<typeof MyAttendance>;

/** GET /api/hr/attendance?day=: everyone HR keeps records for, on one day. */
export const AttendanceDay = z.object({
  day: z.string(),
  rows: z.array(
    z.object({
      employeeId: z.string(),
      name: z.string(),
      entityName: z.string(),
      entry: AttendanceEntry.nullable(),
      /** Approved leave covering the day, by type name. */
      onLeave: z.string().nullable(),
    }),
  ),
  totals: z.object({ people: z.number(), present: z.number(), late: z.number(), onLeave: z.number(), absent: z.number() }),
  settings: z.array(z.object({ id: z.string(), entityId: z.string().nullable(), entityName: z.string(), workStart: z.string(), workEnd: z.string(), graceMinutes: z.number(), can: z.object({ edit: z.boolean() }) })),
});
export type AttendanceDay = z.infer<typeof AttendanceDay>;

/** POST /api/hr/attendance/clock */
export const Clock = z.object({ action: z.enum(["in", "out"]), note: text(200) });
export type Clock = z.input<typeof Clock>;

/** POST /api/hr/attendance/correct: HR sets a day's times, keeping what was there. */
export const CorrectAttendance = z
  .object({ employeeId: z.string().min(1), day: date, clockIn: optionalTime, clockOut: optionalTime, note: z.string().trim().min(1, "Say why it is corrected").max(200) })
  .refine((v) => !v.clockIn || !v.clockOut || v.clockIn <= v.clockOut, { message: "Clock-out is before clock-in", path: ["clockOut"] });
export type CorrectAttendance = z.input<typeof CorrectAttendance>;

/** POST /api/hr/attendance/import: a CSV with Staff ID, Date, In, Out (from a time clock). */
export const ImportAttendance = z.object({ csv: z.string().min(1, "Choose the file").max(500_000) });
export type ImportAttendance = z.input<typeof ImportAttendance>;
export const ImportResult = z.object({ saved: z.number(), skipped: z.array(z.string()) });
export type ImportResult = z.infer<typeof ImportResult>;

/** PUT /api/hr/attendance/settings */
export const AttendanceSettingsInput = z
  .object({ entityId: z.string().optional().nullable().transform((v) => v || null), workStart: time, workEnd: time, graceMinutes: z.coerce.number().int().min(0).max(120) })
  .refine((v) => v.workStart < v.workEnd, { message: "The day ends before it starts", path: ["workEnd"] });
export type AttendanceSettingsInput = z.input<typeof AttendanceSettingsInput>;

// Dashboard and reports

export const HrDashboard = z.object({
  figures: z.object({
    headcount: z.number(),
    joinersThisMonth: z.number(),
    leaversThisMonth: z.number(),
    turnover12m: z.number(),
    openVacancies: z.number(),
    onLeaveToday: z.number(),
    presentToday: z.number(),
    lateToday: z.number(),
    reviewsInProgress: z.number(),
    openChecklists: z.number(),
    openCases: z.number().nullable(),
  }),
  byCompany: z.array(z.object({ name: z.string(), headcount: z.number() })),
  byCategory: z.array(z.object({ category: z.string(), headcount: z.number() })),
  /** Joiners and leavers for each of the last 12 months. */
  movements: z.array(z.object({ month: z.string(), joiners: z.number(), leavers: z.number() })),
  alerts: z.array(z.object({ tone: z.enum(["warn", "danger", "neutral"]), text: z.string(), link: z.string() })),
});
export type HrDashboard = z.infer<typeof HrDashboard>;

export const ReportKey = z.enum(["headcount", "movements", "leave_taken", "leave_balances", "contracts", "probation", "recruitment", "reviews", "documents", "attendance", "payroll_cost", "access_audit", "training_completed", "training_compliance"]);
export type ReportKey = z.infer<typeof ReportKey>;
export const REPORTS: { key: ReportKey; title: string; about: string; vault?: boolean; range?: boolean }[] = [
  { key: "headcount", title: "Headcount", about: "Everyone active today, with their company, department, job and category." },
  { key: "movements", title: "Joiners and leavers", about: "Who joined and who left in the period.", range: true },
  { key: "leave_taken", title: "Leave taken", about: "Approved leave in the period, by person and type.", range: true },
  { key: "leave_balances", title: "Leave balances", about: "Days left this year by person and type, as recorded in the leave ledger." },
  { key: "contracts", title: "Contracts", about: "Contracts in force today and when they end." },
  { key: "probation", title: "Probation", about: "People on probation, when it ends, and their reviews." },
  { key: "recruitment", title: "Recruitment", about: "Vacancies with candidates at each stage and hires.", range: true },
  { key: "reviews", title: "Reviews", about: "Reviews in the period with their status and rating.", range: true },
  { key: "documents", title: "Documents", about: "Documents on file that have expired, expire within 90 days, or are not verified." },
  { key: "attendance", title: "Attendance", about: "Days present, late and absent by person in the period.", range: true },
  { key: "payroll_cost", title: "Payroll cost", about: "Payroll HR prepared for Finance, by company and month.", vault: true, range: true },
  { key: "access_audit", title: "Restricted access log", about: "Every opening and change of restricted records: pay, the vault, cases.", vault: true, range: true },
  { key: "training_completed", title: "Training completed", about: "Sessions people attended in the period, with the outcome.", range: true },
  { key: "training_compliance", title: "Mandatory training", about: "For each mandatory course, who holds it, whose certificate lapses soon, and who is missing it, by company and department." },
];

/** GET /api/hr/reports/:key?from=&to= */
export const HrReport = z.object({
  key: ReportKey,
  title: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.union([z.string(), z.number()]))),
  csv: z.string(),
});
export type HrReport = z.infer<typeof HrReport>;

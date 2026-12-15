// Centra HR, step 3: leave (docs/HR-FRAMEWORK.md, 0.17 step 3).
import { z } from "zod";
import { EmploymentCategory } from "./hr";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const days = z.coerce.number().min(0, "Days can't be negative").max(366, "That is more than a year");
const halfStep = (n: number) => Math.round(n * 2) === n * 2;

/** A kind of leave. `days`: the yearly entitlement if tracked, else the most one request may take (0: no limit). */
export const LeaveType = z.object({
  id: z.string(),
  name: z.string(),
  paid: z.boolean(),
  tracked: z.boolean(),
  needsDocument: z.boolean(),
  countsWeekends: z.boolean(),
  days: z.number(),
  active: z.boolean(),
});
export type LeaveType = z.infer<typeof LeaveType>;

/** PUT /api/hr/leave/types/:id */
export const LeaveTypeEdit = z.object({
  name: z.string().trim().min(1, "Give the leave a name").max(60),
  paid: z.boolean(),
  tracked: z.boolean(),
  needsDocument: z.boolean(),
  countsWeekends: z.boolean(),
  days,
  active: z.boolean(),
});
export type LeaveTypeEdit = z.input<typeof LeaveTypeEdit>;

export const Accrual = z.enum(["yearly", "monthly"]);
export const ACCRUAL_LABEL: Record<z.infer<typeof Accrual>, string> = { yearly: "All at the start of the year", monthly: "A twelfth each month" };

/** Entitlement for a company (or the whole group) and a category (or every category). */
export const LeavePolicy = z.object({
  id: z.string(),
  typeId: z.string(),
  entityId: z.string().nullable(),
  entityName: z.string(),
  category: EmploymentCategory.nullable(),
  days: z.number(),
  accrual: Accrual,
  carryOverMax: z.number(),
  updatedBy: z.string(),
  updatedAt: z.string(),
});
export type LeavePolicy = z.infer<typeof LeavePolicy>;

/** POST /api/hr/leave/policies, PUT /api/hr/leave/policies/:id */
export const LeavePolicyInput = z.object({
  typeId: z.string().min(1, "Choose the leave type"),
  entityId: z.string().optional().nullable().transform((v) => v || null),
  category: z.union([z.literal(""), EmploymentCategory]).optional().nullable().transform((v) => v || null),
  days,
  accrual: Accrual,
  carryOverMax: days,
});
export type LeavePolicyInput = z.input<typeof LeavePolicyInput>;

export const Holiday = z.object({ id: z.string(), day: date, name: z.string(), entityId: z.string().nullable(), entityName: z.string() });
export type Holiday = z.infer<typeof Holiday>;

/** POST /api/hr/leave/holidays */
export const NewHoliday = z.object({
  day: date,
  name: z.string().trim().min(1, "Give the holiday a name").max(80),
  entityId: z.string().optional().nullable().transform((v) => v || null),
});
export type NewHoliday = z.input<typeof NewHoliday>;

/** GET /api/hr/leave/settings?year= */
export const LeaveSettings = z.object({
  types: z.array(LeaveType),
  policies: z.array(LeavePolicy),
  holidays: z.array(Holiday),
  year: z.number().int(),
  /** Companies where this person is HR admin, for policies and company days off. */
  adminUnits: z.array(z.object({ id: z.string(), name: z.string() })),
  /** HR admin on the group's top company: may change types, group policies and public holidays. */
  groupAdmin: z.boolean(),
});
export type LeaveSettings = z.infer<typeof LeaveSettings>;

/** A balance for one tracked type and year: what the ledger adds up to, and what is booked against it. */
export const LeaveBalance = z.object({
  typeId: z.string(),
  typeName: z.string(),
  year: z.number().int(),
  entitlement: z.number(),
  carriedIn: z.number(),
  adjustments: z.number(),
  taken: z.number(),
  balance: z.number(),
  /** Days in requests still waiting for approval. */
  pending: z.number(),
  available: z.number(),
  accrual: Accrual,
  carryOverMax: z.number(),
});
export type LeaveBalance = z.infer<typeof LeaveBalance>;

export const LedgerEntry = z.object({
  id: z.string(),
  typeId: z.string(),
  year: z.number().int(),
  kind: z.enum(["accrual", "adjustment", "carry_in", "carry_out", "expiry", "taken", "returned"]),
  days: z.number(),
  note: z.string(),
  requestId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type LedgerEntry = z.infer<typeof LedgerEntry>;
export const LEDGER_KIND_LABEL: Record<LedgerEntry["kind"], string> = {
  accrual: "Entitlement",
  adjustment: "Adjustment",
  carry_in: "Carried over from last year",
  carry_out: "Carried over to next year",
  expiry: "Expired at year end",
  taken: "Leave taken",
  returned: "Leave cancelled, days returned",
};

/** One step of the leave chain on a request: who acts, and what they decided. */
export const LeaveStep = z.object({
  label: z.string(),
  kind: z.enum(["initiate", "review", "recommend", "approve", "dual"]),
  groups: z.array(
    z.object({
      label: z.string(),
      people: z.array(z.string()),
      names: z.array(z.string()),
      /** Set when HR officers act because the office is vacant or held by the requester. */
      insteadOf: z.string().nullable(),
    }),
  ),
  decisions: z.array(z.object({ by: z.string(), name: z.string(), decision: z.enum(["approve", "decline"]), note: z.string(), at: z.string(), /** An acting manager deciding in the manager's place: the manager. */ for: z.string().optional() })),
  done: z.boolean(),
});
export type LeaveStep = z.infer<typeof LeaveStep>;

export const LeaveRequest = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  entityName: z.string(),
  typeId: z.string(),
  typeName: z.string(),
  paid: z.boolean(),
  needsDocument: z.boolean(),
  startsOn: date,
  endsOn: date,
  startHalf: z.boolean(),
  endHalf: z.boolean(),
  days: z.number(),
  note: z.string(),
  covering: z.string(),
  status: z.enum(["pending", "approved", "declined", "withdrawn", "cancelled"]),
  chainTitle: z.string(),
  steps: z.array(LeaveStep),
  /** The step waiting, if any. */
  step: z.number().int().nullable(),
  requestedBy: z.string(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string(),
  can: z.object({ decide: z.boolean(), withdraw: z.boolean(), cancel: z.boolean() }),
});
export type LeaveRequest = z.infer<typeof LeaveRequest>;

const asked = {
  typeId: z.string().min(1, "Choose the kind of leave"),
  startsOn: date,
  endsOn: date,
  startHalf: z.boolean().optional().default(false),
  endHalf: z.boolean().optional().default(false),
};
const order = (v: { startsOn: string; endsOn: string }) => v.endsOn >= v.startsOn;

/** POST /api/hr/leave/quote: what a request would come to, before it is made. */
export const LeaveQuoteInput = z.object(asked).refine(order, { message: "The last day can't be before the first", path: ["endsOn"] });
export type LeaveQuoteInput = z.input<typeof LeaveQuoteInput>;

export const LeaveQuote = z.object({
  days: z.number(),
  holidays: z.array(z.object({ day: date, name: z.string() })),
  balance: LeaveBalance.nullable(),
  /** Who will decide it, step by step. */
  steps: z.array(z.object({ label: z.string(), names: z.array(z.string()) })),
  chainTitle: z.string(),
  /** Reasons it can't be asked for as it stands. */
  problems: z.array(z.string()),
});
export type LeaveQuote = z.infer<typeof LeaveQuote>;

/** POST /api/hr/leave/requests */
export const NewLeaveRequest = z
  .object({ ...asked, note: z.string().trim().max(500).optional().default(""), covering: z.string().trim().max(120).optional().default("") })
  .refine(order, { message: "The last day can't be before the first", path: ["endsOn"] });
export type NewLeaveRequest = z.input<typeof NewLeaveRequest>;

/** POST /api/hr/people/:id/leave: HR records leave for someone, for staff without a sign-in or leave already taken. It is filed as approved. */
export const RecordLeave = z.object({ ...asked, note: z.string().trim().max(500).optional().default("") }).refine(order, { message: "The last day can't be before the first", path: ["endsOn"] });
export type RecordLeave = z.input<typeof RecordLeave>;

/** POST /api/hr/leave/requests/:id/decide */
export const DecideLeave = z
  .object({ decision: z.enum(["approve", "decline"]), note: z.string().trim().max(300).optional().default("") })
  .refine((v) => v.decision === "approve" || v.note.length > 0, { message: "Say why it is declined", path: ["note"] });
export type DecideLeave = z.input<typeof DecideLeave>;

/** POST /api/hr/people/:id/leave/adjust */
export const LeaveAdjustment = z.object({
  typeId: z.string().min(1, "Choose the leave type"),
  year: z.coerce.number().int().min(2000).max(2100),
  days: z.coerce
    .number()
    .min(-366)
    .max(366)
    .refine((n) => n !== 0, "Give the days to add (or take away, with a minus)")
    .refine(halfStep, "Use whole or half days"),
  note: z.string().trim().min(3, "Say why").max(300),
});
export type LeaveAdjustment = z.input<typeof LeaveAdjustment>;

/** GET /api/hr/leave/me */
export const MyLeave = z.object({
  employeeId: z.string().nullable(),
  year: z.number().int(),
  types: z.array(LeaveType),
  balances: z.array(LeaveBalance),
  requests: z.array(LeaveRequest),
});
export type MyLeave = z.infer<typeof MyLeave>;

/** GET /api/hr/people/:id/leave?year= */
export const PersonLeave = z.object({
  year: z.number().int(),
  types: z.array(LeaveType),
  balances: z.array(LeaveBalance),
  ledger: z.array(LedgerEntry),
  requests: z.array(LeaveRequest),
  can: z.object({ adjust: z.boolean() }),
});
export type PersonLeave = z.infer<typeof PersonLeave>;

/** GET /api/hr/leave/approvals */
export const LeaveApprovals = z.object({ waiting: z.array(LeaveRequest), recent: z.array(LeaveRequest) });

/** GET /api/hr/leave/calendar?month=YYYY-MM (or YYYY for the year): leave and holidays for the people this person can see. */
export const LeaveCalendar = z.object({
  month: z.string(),
  holidays: z.array(z.object({ day: date, name: z.string() })),
  absences: z.array(z.object({ requestId: z.string(), employeeId: z.string(), employeeName: z.string(), typeName: z.string(), startsOn: date, endsOn: date, status: z.enum(["pending", "approved"]) })),
});
export type LeaveCalendar = z.infer<typeof LeaveCalendar>;

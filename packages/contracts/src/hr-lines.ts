// Centra HR 0.17: positions and reporting lines on staff records (docs/HR-0.17-PLAN.md, section A).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const text = (label: string, max: number) => z.string().trim().min(1, `Give the ${label}`).max(max, `The ${label} is too long`);

export const LineKind = z.enum(["operational", "functional"]);
export type LineKind = z.infer<typeof LineKind>;
export const LINE_LABEL: Record<LineKind, string> = { operational: "Line manager", functional: "Functional manager" };

/** A job a company has: who it reports to and what it involves. */
export const Position = z.object({
  id: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  title: z.string(),
  grade: z.string(),
  departmentCode: z.string().nullable(),
  departmentName: z.string().nullable(),
  orgUnitId: z.string().nullable(),
  orgUnitName: z.string().nullable(),
  reportsTo: z.string().nullable(),
  reportsToTitle: z.string().nullable(),
  description: z.string(),
  active: z.boolean(),
  /** The people whose current job is this position. */
  holders: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type Position = z.infer<typeof Position>;

/** POST /api/hr/positions, PUT /api/hr/positions/:id */
export const PositionInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  title: text("position title", 120),
  grade: z.string().trim().max(30).optional().default(""),
  departmentCode: z.string().optional().nullable(),
  orgUnitId: z.string().optional().nullable(),
  reportsTo: z.string().optional().nullable(),
  description: z.string().trim().max(6000, "The job description is too long").optional().default(""),
  active: z.boolean().optional().default(true),
});
export type PositionInput = z.input<typeof PositionInput>;

/** A manager on one of a person's lines. Email is empty when the manager has no Centra sign-in. */
export const ManagerRef = z.object({
  employeeId: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  line: LineKind,
  functionName: z.string(),
  since: date,
  reason: z.string(),
  /** Someone standing in for the manager today. Approvals go to them until their last day. */
  acting: z.object({ email: z.string(), name: z.string(), lastDay: date }).nullable(),
});
export type ManagerRef = z.infer<typeof ManagerRef>;

/** A person as the reporting lines screens show them. */
export const LinePerson = z.object({
  id: z.string(),
  name: z.string(),
  jobTitle: z.string(),
  positionId: z.string().nullable(),
  entityId: z.string(),
  entityName: z.string(),
  departmentName: z.string().nullable(),
  hasSignIn: z.boolean(),
  lineManager: ManagerRef.nullable(),
  functional: z.array(ManagerRef),
});
export type LinePerson = z.infer<typeof LinePerson>;

export const ActingManager = z.object({
  id: z.string(),
  manager: z.object({ email: z.string(), name: z.string() }),
  acting: z.object({ email: z.string(), name: z.string() }),
  startsOn: date,
  lastDay: date,
  reason: z.string(),
  /** Standing in today. */
  current: z.boolean(),
  canEnd: z.boolean(),
});
export type ActingManager = z.infer<typeof ActingManager>;

export const LineRequestStatus = z.enum(["pending", "approved", "declined", "withdrawn"]);
export const LINE_REQUEST_STATUS_LABEL: Record<z.infer<typeof LineRequestStatus>, string> = { pending: "Waiting for HR", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" };

export const LineRequest = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  line: LineKind,
  managerEmployeeId: z.string(),
  managerName: z.string(),
  functionName: z.string(),
  startsOn: date,
  reason: z.string(),
  status: LineRequestStatus,
  requestedBy: z.string(),
  requestedByName: z.string(),
  requestedAt: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string(),
  canDecide: z.boolean(),
  canWithdraw: z.boolean(),
});
export type LineRequest = z.infer<typeof LineRequest>;

const company = z.object({ id: z.string(), name: z.string() });

/** GET /api/hr/lines?entityId=: one company's people, positions and lines, for HR. */
export const LinesView = z.object({
  entityId: z.string(),
  companies: z.array(company),
  people: z.array(LinePerson),
  positions: z.array(Position),
  acting: z.array(ActingManager),
  requests: z.array(LineRequest),
});
export type LinesView = z.infer<typeof LinesView>;

/** GET /api/hr/team: the people who report to the signed-in person. */
export const MyTeam = z.object({
  people: z.array(LinePerson),
  /** Managers this person is standing in for, now or ahead. */
  covering: z.array(ActingManager),
  /** Who stands in for this person, now or ahead. */
  coveredBy: z.array(ActingManager),
  requests: z.array(LineRequest),
  /** People who could become a manager in a change request: those working where the team works. */
  choices: z.array(z.object({ id: z.string(), name: z.string(), jobTitle: z.string(), hasSignIn: z.boolean() })),
  /** This person's own staff ID, when they have a record. */
  me: z.string().nullable(),
});
export type MyTeam = z.infer<typeof MyTeam>;

/** POST /api/hr/lines, and POST /api/hr/line-requests: who someone reports to from a date. */
export const SetLine = z.object({
  employeeId: z.string().min(1, "Choose the person"),
  line: LineKind,
  managerEmployeeId: z.string().min(1, "Choose the manager"),
  functionName: z.string().trim().max(60).optional().default(""),
  startsOn: date,
  reason: text("reason", 200),
});
export type SetLine = z.input<typeof SetLine>;

/** POST /api/hr/lines/end */
export const EndLine = z.object({
  employeeId: z.string().min(1),
  line: LineKind,
  /** For a functional line: which one. */
  managerEmployeeId: z.string().optional().nullable(),
  endsOn: date,
  reason: text("reason", 200),
});
export type EndLine = z.input<typeof EndLine>;

/** POST /api/hr/lines/move-team: everyone under one manager moves to another. */
export const MoveTeam = z.object({
  fromEmployeeId: z.string().min(1, "Choose the current manager"),
  toEmployeeId: z.string().min(1, "Choose the new manager"),
  startsOn: date,
  reason: text("reason", 200),
});
export type MoveTeam = z.input<typeof MoveTeam>;

/** POST /api/hr/acting */
export const ActingInput = z.object({
  managerEmployeeId: z.string().min(1, "Choose the manager"),
  actingEmployeeId: z.string().min(1, "Choose who stands in"),
  startsOn: date,
  lastDay: date,
  reason: z.string().trim().max(200).optional().default(""),
});
export type ActingInput = z.input<typeof ActingInput>;

/** POST /api/hr/line-requests/:id/decide */
export const DecideLineRequest = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(500).optional().default(""),
});
export type DecideLineRequest = z.input<typeof DecideLineRequest>;

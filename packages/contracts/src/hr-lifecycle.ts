// Centra HR, step 4: onboarding and exit checklists, and assets held by staff
// (docs/HR-FRAMEWORK.md, 0.17 step 4).
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03");
const optionalDate = z.union([z.literal(""), date]).optional().nullable().transform((v) => v || null);
const text = (max: number) => z.string().trim().max(max).optional().default("");

export const ChecklistKind = z.enum(["onboarding", "exit"]);
export type ChecklistKind = z.infer<typeof ChecklistKind>;
export const CHECKLIST_KIND_LABEL: Record<ChecklistKind, string> = { onboarding: "Onboarding", exit: "Exit" };

export const TaskStatus = z.enum(["not_started", "in_progress", "completed", "blocked", "waived"]);
export type TaskStatus = z.infer<typeof TaskStatus>;
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { not_started: "Not started", in_progress: "In progress", completed: "Done", blocked: "Blocked", waived: "Waived" };

export const ExitReason = z.enum(["resignation", "end_of_contract", "termination", "redundancy", "retirement", "death", "other"]);
export type ExitReason = z.infer<typeof ExitReason>;
export const EXIT_REASON_LABEL: Record<ExitReason, string> = {
  resignation: "Resignation",
  end_of_contract: "End of contract",
  termination: "Termination",
  redundancy: "Redundancy",
  retirement: "Retirement",
  death: "Death in service",
  other: "Other",
};

/**
 * Who does a step: "hr" (HR officers where the person works), "employee", "rel:operational" (their
 * line manager) or "office:<kind>" (that office's holder for their company).
 */
export const TaskOwner = z.string().regex(/^(hr|employee|rel:operational|office:[a-z_]+)$/, "Choose who does this step");

export const ChecklistTask = z.object({
  id: z.string(),
  checklistId: z.string(),
  title: z.string(),
  detail: z.string(),
  owner: z.string(),
  ownerLabel: z.string(),
  /** The people who can do it now: the assignee if HR set one, else the owner's people. */
  actors: z.array(z.string()),
  /** True when the owner has nobody, so HR officers do it. */
  hrStandsIn: z.boolean(),
  assignee: z.string().nullable(),
  dueOn: z.string(),
  overdue: z.boolean(),
  status: TaskStatus,
  note: z.string(),
  doneBy: z.string().nullable(),
  doneAt: z.string().nullable(),
  can: z.object({ update: z.boolean(), waive: z.boolean(), assign: z.boolean() }),
});
export type ChecklistTask = z.infer<typeof ChecklistTask>;

export const Checklist = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  entityName: z.string(),
  kind: ChecklistKind,
  anchorOn: z.string(),
  reason: z.string(),
  note: z.string(),
  status: z.enum(["open", "completed", "cancelled"]),
  startedBy: z.string(),
  startedAt: z.string(),
  closedBy: z.string().nullable(),
  closedAt: z.string().nullable(),
  closeNote: z.string(),
  tasks: z.array(ChecklistTask),
  progress: z.object({ done: z.number(), total: z.number(), overdue: z.number() }),
  /** What stops HR completing it, in words. Empty when it can be completed. */
  blockers: z.array(z.string()),
  /** What completing it will do besides closing it (for an exit: sign-in, reporting lines, offices). */
  onComplete: z.array(z.string()),
  can: z.object({ complete: z.boolean(), cancel: z.boolean() }),
});
export type Checklist = z.infer<typeof Checklist>;

export const AssetStatus = z.enum(["held", "returned", "lost", "written_off"]);
export type AssetStatus = z.infer<typeof AssetStatus>;
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = { held: "Held", returned: "Returned", lost: "Lost", written_off: "Written off" };

export const AssetAssignment = z.object({
  id: z.string(),
  employeeId: z.string(),
  fixedAssetId: z.string().nullable(),
  item: z.string(),
  serial: z.string(),
  issuedOn: z.string(),
  conditionOut: z.string(),
  expectedReturnOn: z.string().nullable(),
  overdue: z.boolean(),
  status: AssetStatus,
  settledOn: z.string().nullable(),
  conditionIn: z.string(),
  settleNote: z.string(),
  issuedBy: z.string(),
  settledBy: z.string().nullable(),
  can: z.object({ settle: z.boolean() }),
});
export type AssetAssignment = z.infer<typeof AssetAssignment>;

/** GET /api/hr/people/:id/lifecycle */
export const PersonLifecycle = z.object({
  checklists: z.array(Checklist),
  assets: z.array(AssetAssignment),
  /** Fixed assets in the register this person's company may issue: not disposed and not held. */
  freeAssets: z.array(z.object({ id: z.string(), name: z.string(), serial: z.string(), entityName: z.string() })),
  /** How many people report to them now: an exit should give those people a new manager. */
  reports: z.number(),
  can: z.object({ startOnboarding: z.boolean(), startExit: z.boolean(), issue: z.boolean() }),
});
export type PersonLifecycle = z.infer<typeof PersonLifecycle>;

/** POST /api/hr/people/:id/onboarding */
export const StartOnboarding = z.object({ startsOn: optionalDate, note: text(500) });
export type StartOnboarding = z.input<typeof StartOnboarding>;

/** POST /api/hr/people/:id/exit */
export const StartExit = z.object({
  leavingOn: date,
  reason: ExitReason,
  note: text(1000),
});
export type StartExit = z.input<typeof StartExit>;

/** POST /api/hr/checklists/:id/complete and /cancel. Cancelling needs a note. */
export const CloseChecklist = z.object({ note: text(1000) });
export type CloseChecklist = z.input<typeof CloseChecklist>;

/** PUT /api/hr/tasks/:id. Blocked and waived need a note; only HR waives. */
export const TaskUpdate = z
  .object({ status: TaskStatus, note: text(1000) })
  .refine((v) => !["blocked", "waived"].includes(v.status) || v.note.length > 0, { message: "Say why", path: ["note"] });
export type TaskUpdate = z.input<typeof TaskUpdate>;

/** POST /api/hr/tasks/:id/assign. An empty email gives the step back to its owner. */
export const AssignTask = z.object({ email: z.union([z.literal(""), z.string().trim().email("Give a Centra sign-in email")]).optional().default("") });
export type AssignTask = z.input<typeof AssignTask>;

/** POST /api/hr/people/:id/assets */
export const IssueAsset = z
  .object({
    fixedAssetId: z.string().optional().nullable().transform((v) => v || null),
    item: text(120),
    serial: text(80),
    issuedOn: date,
    conditionOut: text(200),
    expectedReturnOn: optionalDate,
  })
  .refine((v) => v.fixedAssetId || v.item.length > 0, { message: "Choose an asset from the register or describe the item", path: ["item"] });
export type IssueAsset = z.input<typeof IssueAsset>;

/** POST /api/hr/assets/:id/settle. Lost and written off need a note. */
export const SettleAsset = z
  .object({ status: AssetStatus.exclude(["held"]), on: date, conditionIn: text(200), note: text(500) })
  .refine((v) => v.status === "returned" || v.note.length > 0, { message: "Say what happened", path: ["note"] });
export type SettleAsset = z.input<typeof SettleAsset>;

/** A step someone has to do, with whose checklist it is on. */
export const MyTask = ChecklistTask.extend({ employeeId: z.string(), employeeName: z.string(), kind: ChecklistKind, anchorOn: z.string() });
export type MyTask = z.infer<typeof MyTask>;

/** GET /api/hr/tasks/me: the steps waiting for the signed-in person, and their own checklists. */
export const MyTasks = z.object({ tasks: z.array(MyTask), mine: z.array(Checklist) });
export type MyTasks = z.infer<typeof MyTasks>;

/** GET /api/hr/lifecycle: open checklists and overdue items where this person keeps HR records. */
export const LifecycleBoard = z.object({
  open: z.array(Checklist.omit({ tasks: true }).extend({ nextDue: z.object({ title: z.string(), dueOn: z.string() }).nullable() })),
  assetsOverdue: z.array(AssetAssignment.extend({ employeeName: z.string() })),
  assetsHeld: z.number(),
});
export type LifecycleBoard = z.infer<typeof LifecycleBoard>;

export const ChecklistTemplate = z.object({
  id: z.string(),
  kind: ChecklistKind,
  entityId: z.string().nullable(),
  entityName: z.string(),
  title: z.string(),
  detail: z.string(),
  owner: z.string(),
  ownerLabel: z.string(),
  dueDays: z.number(),
  sort: z.number(),
  can: z.object({ edit: z.boolean() }),
});
export type ChecklistTemplate = z.infer<typeof ChecklistTemplate>;

/** POST /api/hr/checklists/templates, PUT /api/hr/checklists/templates/:id */
export const TemplateInput = z.object({
  kind: ChecklistKind,
  entityId: z.string().optional().nullable().transform((v) => v || null),
  title: z.string().trim().min(1, "Say what the step is").max(120),
  detail: text(300),
  owner: TaskOwner,
  dueDays: z.coerce.number().int("Whole days").min(-365).max(365),
  sort: z.coerce.number().int().min(0).max(999).optional().default(0),
});
export type TemplateInput = z.input<typeof TemplateInput>;

/** GET /api/hr/checklists/settings */
export const ChecklistSettings = z.object({
  templates: z.array(ChecklistTemplate),
  owners: z.array(z.object({ id: z.string(), label: z.string() })),
  adminUnits: z.array(z.object({ id: z.string(), name: z.string() })),
  groupAdmin: z.boolean(),
});
export type ChecklistSettings = z.infer<typeof ChecklistSettings>;

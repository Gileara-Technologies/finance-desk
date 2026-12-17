// Contracts for Group view (/api/group, /api/units*) and Budget & Cost centres (/api/budget, /api/projects*).
import { z } from "zod";

const text = z.string();
const maybe = z.string().nullable();

// ---- Group view (GET /api/group) and unit admin (POST /api/units, PUT /api/units/:id/assets/:name) ----

/** Income and expenditure figures for one unit (either its own or rolled up with units below). */
export const GroupFigures = z
  .object({
    invoiced: text,
    received: text,
    outstanding: text,
    invoices: z.number(),
    expenditureApproved: text,
    expenditurePaid: text,
    expenditurePending: text,
    requests: z.number(),
  })
  .passthrough();
export type GroupFigures = z.infer<typeof GroupFigures>;

/** One unit in the group summary, with its own figures and the rolled-up total for its subtree. */
export const GroupUnit = z
  .object({
    id: text,
    parentId: maybe,
    kind: z.enum(["holding", "subsidiary", "component"]),
    name: text,
    legalName: maybe.optional(),
    prefix: text,
    active: z.union([z.boolean(), z.number()]).optional(),
    role: z.enum(["viewer", "staff", "approver", "finance", "admin"]).nullable(),
    path: z.array(text),
    own: GroupFigures,
    total: GroupFigures,
  })
  .passthrough();
export type GroupUnit = z.infer<typeof GroupUnit>;

export const GroupSummary = z
  .object({
    year: z.number(),
    units: z.array(GroupUnit),
  })
  .passthrough();
export type GroupSummary = z.infer<typeof GroupSummary>;

export const CreateUnitInput = z
  .object({
    parentId: text.min(1),
    name: text.trim().min(1).max(80),
    prefix: text.trim().min(2).max(5),
    legalName: text.max(160).optional(),
  })
  .passthrough();
export type CreateUnitInput = z.input<typeof CreateUnitInput>;

export const CreatedUnit = z
  .object({
    id: text,
    parentId: maybe,
    kind: z.enum(["holding", "subsidiary", "component"]),
    name: text,
    legalName: maybe.optional(),
    prefix: text,
  })
  .passthrough();
export type CreatedUnit = z.infer<typeof CreatedUnit>;

export const UploadUnitAssetInput = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg"]),
    data: text.min(1),
  })
  .passthrough();
export type UploadUnitAssetInput = z.input<typeof UploadUnitAssetInput>;

export const UploadedUnitAsset = z.object({ saved: text }).passthrough();
export type UploadedUnitAsset = z.infer<typeof UploadedUnitAsset>;

// ---- Annual budget (GET /api/budget, PUT /api/budget) ----

export const BudgetControl = z.enum(["warn", "block"]);
export type BudgetControl = z.infer<typeof BudgetControl>;

export const BudgetLineKind = z.enum(["income", "spend"]);
export type BudgetLineKind = z.infer<typeof BudgetLineKind>;

/** One line in a unit's annual budget, phased by month, with register actuals against it. */
export const BudgetLine = z
  .object({
    name: text,
    kind: BudgetLineKind,
    amount: text,
    months: z.array(text),
    toDate: text,
    requested: text,
    committed: text,
    spent: text,
    spentByMonth: z.array(text),
    left: text,
    leftToDate: text,
    requests: z.number(),
  })
  .passthrough();
export type BudgetLine = z.infer<typeof BudgetLine>;

export const BudgetSummary = z
  .object({
    unitId: text,
    unitName: text,
    year: z.number(),
    control: BudgetControl,
    lines: z.array(BudgetLine),
    budget: z.object({ income: text, spend: text }).passthrough(),
    actual: z.object({ income: text, spend: text }).passthrough(),
    variance: z.object({ income: text, spend: text }).passthrough(),
    unlinkedSpend: text,
    throughMonth: z.number(),
    assumption: text,
  })
  .passthrough();
export type BudgetSummary = z.infer<typeof BudgetSummary>;

export const SaveBudgetLineInput = z
  .object({
    name: text,
    kind: BudgetLineKind,
    amount: text.optional(),
    months: z.array(text).length(12).optional(),
  })
  .passthrough();
export type SaveBudgetLineInput = z.input<typeof SaveBudgetLineInput>;

export const SaveBudgetInput = z
  .object({
    year: z.number().int().min(2020).max(2100),
    control: BudgetControl.optional(),
    lines: z.array(SaveBudgetLineInput),
  })
  .passthrough();
export type SaveBudgetInput = z.input<typeof SaveBudgetInput>;

export const SaveBudgetResponse = z
  .object({
    saved: z.boolean(),
    year: z.number(),
    lines: z.array(
      z
        .object({
          name: text,
          kind: BudgetLineKind,
          amount: text,
          months: z.array(text),
        })
        .passthrough(),
    ),
    control: BudgetControl,
  })
  .passthrough();
export type SaveBudgetResponse = z.infer<typeof SaveBudgetResponse>;

// ---- Cost centres and projects (GET /api/projects, POST /api/projects/standard, POST/PUT /api/projects) ----

/** One department, service component, or project with its budget and register actuals. */
export const BudgetProject = z
  .object({
    id: text,
    code: text,
    name: text,
    kind: z.enum(["project", "cost_centre"]),
    category: text,
    parentId: maybe,
    unitId: maybe,
    budget: text,
    startsOn: maybe,
    endsOn: maybe,
    active: z.boolean(),
    income: text,
    spent: text,
    committed: text,
    left: text,
    margin: text,
    requests: z.number(),
    invoices: z.number(),
  })
  .passthrough();
export type BudgetProject = z.infer<typeof BudgetProject>;

export const BudgetProjectList = z
  .object({
    company: text,
    projects: z.array(BudgetProject),
  })
  .passthrough();
export type BudgetProjectList = z.infer<typeof BudgetProjectList>;

export const StandardProjectsResponse = BudgetProjectList.extend({
  made: z.number(),
  total: z.number(),
}).passthrough();
export type StandardProjectsResponse = z.infer<typeof StandardProjectsResponse>;

export const SaveProjectInput = z
  .object({
    code: text,
    name: text,
    category: z.enum(["department", "component", "project"]).optional(),
    kind: z.enum(["project", "cost_centre"]).optional(),
    parentId: maybe.optional(),
    budget: text.optional(),
    startsOn: maybe.optional(),
    endsOn: maybe.optional(),
    active: z.boolean().optional(),
  })
  .passthrough();
export type SaveProjectInput = z.input<typeof SaveProjectInput>;

export const groupBudgetEndpoints = {
  "GET /api/group": { response: GroupSummary },
  "GET /api/budget": { response: BudgetSummary },
  "PUT /api/budget": { body: SaveBudgetInput, response: SaveBudgetResponse },
  "GET /api/projects": { response: BudgetProjectList },
  "POST /api/projects/standard": { response: StandardProjectsResponse },
  "POST /api/projects": { body: SaveProjectInput, response: BudgetProject },
  "PUT /api/projects/:id": { body: SaveProjectInput, response: BudgetProject },
} as const;

// ---- Changes to a budget after it was set: top-ups, reallocations, cuts, carry-overs ----

export const BudgetMoveKind = z.enum(["top_up", "reallocate", "cut", "carry_over"]);
export type BudgetMoveKind = z.infer<typeof BudgetMoveKind>;

export const BUDGET_MOVE_LABEL: Record<BudgetMoveKind, string> = {
  top_up: "Top-up",
  reallocate: "Reallocation",
  cut: "Cut",
  carry_over: "Carry-over",
};

export const BudgetMoveInput = z.object({
  year: z.number().int().min(2020).max(2100),
  kind: BudgetMoveKind,
  /** The line money comes out of (a cut, a reallocation) or, for a carry-over, last year's line. */
  fromLine: z.string().trim().max(80).optional().default(""),
  /** The line money goes into (a top-up, a reallocation, a carry-over). */
  toLine: z.string().trim().max(80).optional().default(""),
  amount: z.string().trim().min(1, "Enter an amount"),
  /** The month the change starts to count from, 1 to 12. */
  month: z.number().int().min(1).max(12),
  reason: z.string().trim().min(5, "Say why, in a few words").max(300),
});
export type BudgetMoveInput = z.input<typeof BudgetMoveInput>;

export const BudgetMove = z.object({
  id: z.string(),
  year: z.number(),
  kind: BudgetMoveKind,
  fromLine: z.string(),
  toLine: z.string(),
  amount: z.string(),
  month: z.number(),
  reason: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type BudgetMove = z.infer<typeof BudgetMove>;

export const BudgetMoves = z.object({
  year: z.number(),
  moves: z.array(BudgetMove),
  /** What each of last year's spend lines left, that can still be carried over. */
  carryable: z.array(z.object({ line: z.string(), left: z.string() })),
});
export type BudgetMoves = z.infer<typeof BudgetMoves>;

export const budgetMoveEndpoints = {
  "GET /api/budget/moves": { response: BudgetMoves },
  "POST /api/budget/moves": { body: BudgetMoveInput, response: BudgetMoves },
} as const;

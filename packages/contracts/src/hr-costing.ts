// Cost centres on a person's HR record, and loan arrangements: a split of their time across cost
// centres, in whole percentages that total 100.
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-20");

export const CostSplitInput = z.object({
  projectId: z.string().min(1, "Choose a cost centre"),
  percent: z.number().int("Use whole percentages").min(1, "Each share is at least 1%").max(100),
});

export const SetCosting = z
  .object({
    effectiveFrom: date,
    note: z.string().trim().max(200).optional().default(""),
    splits: z.array(CostSplitInput).min(1, "Choose at least one cost centre").max(6, "A person can be charged to at most 6 cost centres"),
  })
  .superRefine((v, ctx) => {
    const total = v.splits.reduce((n, s) => n + s.percent, 0);
    if (total !== 100) ctx.addIssue({ code: "custom", path: ["splits"], message: `The shares total ${total}%. They must total 100%` });
    if (new Set(v.splits.map((s) => s.projectId)).size !== v.splits.length) ctx.addIssue({ code: "custom", path: ["splits"], message: "Each cost centre can appear once" });
  });
export type SetCosting = z.input<typeof SetCosting>;

export const CostShare = z.object({
  projectId: z.string(),
  code: z.string(),
  name: z.string(),
  entityId: z.string(),
  entityName: z.string(),
  percent: z.number(),
  /** True when the cost centre belongs to a different company from the one that employs them. */
  loan: z.boolean(),
});
export type CostShare = z.infer<typeof CostShare>;

export const CostArrangement = z.object({
  effectiveFrom: z.string(),
  note: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string(),
  shares: z.array(CostShare),
});
export type CostArrangement = z.infer<typeof CostArrangement>;

export const CostChoice = z.object({ projectId: z.string(), code: z.string(), name: z.string(), entityId: z.string(), entityName: z.string(), loan: z.boolean() });
export type CostChoice = z.infer<typeof CostChoice>;

export const PersonCosting = z.object({
  /** The arrangement in force today, if any. */
  current: CostArrangement.nullable(),
  history: z.array(CostArrangement),
  choices: z.array(CostChoice),
  can: z.object({ edit: z.boolean() }),
});
export type PersonCosting = z.infer<typeof PersonCosting>;

export const hrCostingEndpoints = {
  "GET /api/hr/people/:id/costing": { response: PersonCosting },
  "PUT /api/hr/people/:id/costing": { body: SetCosting, response: PersonCosting },
} as const;

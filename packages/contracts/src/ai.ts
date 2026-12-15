// Private Centra AI Assistant contracts (Cloudflare Workers AI only, strict Vault Firewall).
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");

export const AiChatMessage = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000),
});
export type AiChatMessage = z.infer<typeof AiChatMessage>;

export const AiNavLink = z.object({
  label: z.string().trim().min(1).max(80),
  to: z.string().trim().min(1).max(200),
});
export type AiNavLink = z.infer<typeof AiNavLink>;

export const AiTaskPriority = z.enum(["low", "medium", "high", "urgent"]);
export type AiTaskPriority = z.infer<typeof AiTaskPriority>;

export const AiToolTraceItem = z.object({
  tool: z.string(),
  label: z.string(),
  summary: z.string(),
  ok: z.boolean(),
});
export type AiToolTraceItem = z.infer<typeof AiToolTraceItem>;

export const AiProposedAction = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("navigate"),
    label: z.string().trim().min(1).max(80),
    to: z.string().trim().min(1).max(200),
  }),
  z.object({
    kind: z.literal("create_task"),
    title: z.string().trim().min(1).max(240),
    description: z.string().trim().max(2000).optional(),
    priority: AiTaskPriority.optional(),
    dueDate: isoDate.optional(),
    assigneeEmail: z.string().trim().email().max(120).optional(),
  }),
  z.object({
    kind: z.literal("log_timesheet"),
    hours: z.number().min(0.25).max(24),
    workDate: isoDate,
    notes: z.string().trim().min(1).max(1000),
  }),
  z.object({
    kind: z.literal("draft_invoice"),
    clientName: z.string().trim().min(1).max(160),
    currency: z.string().trim().min(3).max(8).optional(),
    description: z.string().trim().min(1).max(240),
    quantity: z.number().positive().max(100000).optional(),
    unitPrice: z.number().positive().max(1000000000),
  }),
  z.object({
    kind: z.literal("submit_leave_request"),
    startDate: isoDate,
    endDate: isoDate,
    reason: z.string().trim().min(1).max(500),
  }),
]);
export type AiProposedAction = z.infer<typeof AiProposedAction>;

export const AiTier = z.enum(["T0", "T1", "T2", "T3"]);
export type AiTier = z.infer<typeof AiTier>;

/** What the person sees before confirming. Built by the server from the stored proposal, never by the model. */
export const AiPreview = z.object({
  title: z.string(),
  lines: z.array(z.object({ label: z.string(), value: z.string() })),
  next: z.string().optional(),
});
export type AiPreview = z.infer<typeof AiPreview>;

/** A write the agent has prepared and the server is holding until the person confirms or declines. */
export const AiProposal = z.object({
  id: z.string(),
  kind: z.string(),
  tier: AiTier,
  preview: AiPreview,
  expiresAt: z.string(),
  /** True when confirming needs a fresh passkey or authenticator check (stage 3 tiers). */
  needsStepUp: z.boolean(),
});
export type AiProposal = z.infer<typeof AiProposal>;

export const AiChatRequest = z.object({
  messages: z.array(AiChatMessage).min(1).max(24),
  currentPath: z.string().max(240).optional(),
  unitId: z.string().max(120).optional(),
});
export type AiChatRequest = z.infer<typeof AiChatRequest>;

export const AiChatResponse = z.object({
  reply: z.string(),
  navigation: z.array(AiNavLink).optional(),
  proposal: AiProposal.optional(),
  toolTrace: z.array(AiToolTraceItem).optional().default([]),
  model: z.string(),
  enabled: z.boolean(),
  runId: z.string().optional(),
});
export type AiChatResponse = z.infer<typeof AiChatResponse>;

export const AiConfirmRequest = z.object({
  unitId: z.string().max(120).optional(),
});
export type AiConfirmRequest = z.infer<typeof AiConfirmRequest>;

export const AiConfirmResponse = z.object({
  ok: z.boolean(),
  message: z.string(),
  link: z.string().optional(),
});
export type AiConfirmResponse = z.infer<typeof AiConfirmResponse>;

export const AiDeclineResponse = z.object({ ok: z.boolean() });
export type AiDeclineResponse = z.infer<typeof AiDeclineResponse>;

export const AiLevel = z.enum(["read", "draft", "act"]);
export type AiLevel = z.infer<typeof AiLevel>;

export const AiStatusResponse = z.object({
  enabled: z.boolean(),
  /** What the agent may do here: read only, prepare drafts and submit your own, or act. Set by the company's Admin. */
  level: AiLevel,
  available: z.boolean(),
  model: z.string(),
  privacyNote: z.string(),
  /** True when the person may change the settings (an Admin). */
  canManage: z.boolean().optional(),
});
export type AiStatusResponse = z.infer<typeof AiStatusResponse>;

export const AiSettingsUpdateRequest = z.object({
  enabled: z.boolean().optional(),
  level: AiLevel.optional(),
  unitId: z.string().max(120).optional(),
});
export type AiSettingsUpdateRequest = z.infer<typeof AiSettingsUpdateRequest>;

/** One chat request and the tools it used. Metadata only: no prompts or replies are kept. */
export const AiRunSummary = z.object({
  id: z.string(),
  at: z.string(),
  person: z.string(),
  personName: z.string(),
  unitName: z.string(),
  model: z.string(),
  outcome: z.string(),
  tools: z.array(z.object({ tool: z.string(), tier: z.string(), allowed: z.boolean(), ok: z.boolean(), reason: z.string().optional(), rows: z.number().nullable() })),
  proposals: z.array(z.object({ id: z.string(), kind: z.string(), state: z.string() })),
});
export type AiRunSummary = z.infer<typeof AiRunSummary>;

export const AiRunList = z.object({ scope: z.enum(["mine", "company"]), runs: z.array(AiRunSummary) });
export type AiRunList = z.infer<typeof AiRunList>;

export const aiEndpoints = {
  "GET /api/ai/status": { response: AiStatusResponse },
  "PATCH /api/ai/settings": { body: AiSettingsUpdateRequest, response: AiStatusResponse },
  "POST /api/ai/chat": { body: AiChatRequest, response: AiChatResponse },
  "POST /api/ai/proposals/:id/confirm": { body: AiConfirmRequest, response: AiConfirmResponse },
  "POST /api/ai/proposals/:id/decline": { response: AiDeclineResponse },
  "GET /api/ai/runs": { response: AiRunList },
} as const;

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
    kind: z.literal("draft_leave_request"),
    startDate: isoDate,
    endDate: isoDate,
    reason: z.string().trim().min(1).max(500),
  }),
]);
export type AiProposedAction = z.infer<typeof AiProposedAction>;

export const AiChatRequest = z.object({
  messages: z.array(AiChatMessage).min(1).max(24),
  currentPath: z.string().max(240).optional(),
  unitId: z.string().max(120).optional(),
});
export type AiChatRequest = z.infer<typeof AiChatRequest>;

export const AiChatResponse = z.object({
  reply: z.string(),
  navigation: z.array(AiNavLink).optional(),
  proposedAction: AiProposedAction.optional(),
  toolTrace: z.array(AiToolTraceItem).optional().default([]),
  model: z.string(),
  enabled: z.boolean(),
});
export type AiChatResponse = z.infer<typeof AiChatResponse>;

export const AiConfirmRequest = z.object({
  action: AiProposedAction,
  unitId: z.string().max(120).optional(),
});
export type AiConfirmRequest = z.infer<typeof AiConfirmRequest>;

export const AiConfirmResponse = z.object({
  ok: z.boolean(),
  message: z.string(),
  link: z.string().optional(),
});
export type AiConfirmResponse = z.infer<typeof AiConfirmResponse>;

export const AiStatusResponse = z.object({
  enabled: z.boolean(),
  available: z.boolean(),
  model: z.string(),
  privacyNote: z.string(),
});
export type AiStatusResponse = z.infer<typeof AiStatusResponse>;

export const AiSettingsUpdateRequest = z.object({
  enabled: z.boolean(),
  unitId: z.string().max(120).optional(),
});
export type AiSettingsUpdateRequest = z.infer<typeof AiSettingsUpdateRequest>;

export const aiEndpoints = {
  "GET /api/ai/status": { response: AiStatusResponse },
  "PATCH /api/ai/settings": { body: AiSettingsUpdateRequest, response: AiStatusResponse },
  "POST /api/ai/chat": { body: AiChatRequest, response: AiChatResponse },
  "POST /api/ai/confirm": { body: AiConfirmRequest, response: AiConfirmResponse },
} as const;

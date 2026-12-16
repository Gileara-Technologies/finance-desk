// Private Centra AI Assistant contracts (Cloudflare Workers AI only, strict Vault Firewall).
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");
const procCategory = z.enum(["goods", "services", "works"]);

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

export const AiTaskStatus = z.enum(["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "BLOCKED", "COMPLETED"]);
export type AiTaskStatus = z.infer<typeof AiTaskStatus>;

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

  // ---- Stage 2: T1 Own Drafts ----
  z.object({
    kind: z.literal("draft_invoice"),
    clientName: z.string().trim().min(1).max(160),
    currency: z.string().trim().min(3).max(8).optional(),
    description: z.string().trim().min(1).max(240),
    quantity: z.number().positive().max(100000).optional(),
    unitPrice: z.number().positive().max(1000000000),
    dueDate: isoDate.optional(),
    notes: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("draft_quote"),
    clientName: z.string().trim().min(1).max(160),
    clientEmail: z.string().trim().email().max(160).optional(),
    description: z.string().trim().min(1).max(240),
    quantity: z.number().positive().max(100000).optional(),
    unitPrice: z.number().positive().max(1000000000),
    validUntil: isoDate.optional(),
    notes: z.string().trim().max(1500).optional(),
  }),
  z.object({
    kind: z.literal("draft_expense_request"),
    payee: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(300),
    amount: z.number().positive().max(1000000000),
    quantity: z.number().positive().max(100000).optional(),
    reason: z.string().trim().min(1).max(1000),
    dateRequired: isoDate.optional(),
    department: z.string().trim().max(120).optional(),
    costCentre: z.string().trim().max(100).optional(),
    lineManagerEmail: z.string().trim().email().max(160).optional(),
  }),
  z.object({
    kind: z.literal("draft_requisition"),
    title: z.string().trim().min(1).max(200),
    category: procCategory.optional(),
    justification: z.string().trim().min(1).max(1000),
    items: z
      .array(
        z.object({
          description: z.string().trim().min(1).max(240),
          qty: z.number().positive().max(100000).optional(),
          unitPrice: z.number().positive().max(1000000000),
        }),
      )
      .min(1)
      .max(20),
    costCentre: z.string().trim().max(100).optional(),
    neededBy: isoDate.optional(),
  }),
  z.object({
    kind: z.literal("draft_inventory_requisition"),
    warehouseId: z.string().trim().min(1).max(120),
    purpose: z.string().trim().min(1).max(500),
    neededBy: isoDate.optional(),
    lines: z
      .array(
        z.object({
          itemId: z.string().trim().min(1).max(120),
          qtyRequested: z.number().positive().max(1000000),
          note: z.string().trim().max(300).optional(),
        }),
      )
      .min(1)
      .max(30),
  }),
  z.object({
    kind: z.literal("draft_rfq"),
    title: z.string().trim().min(1).max(200),
    requisitionId: z.string().trim().min(1).max(120).optional(),
    category: procCategory.optional(),
    scope: z.string().trim().max(2000).optional(),
    estimatedAmount: z.number().positive().max(1000000000).optional(),
    closesOn: isoDate.optional(),
    supplierIds: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  }),
  z.object({
    kind: z.literal("draft_po_from_quote"),
    eventId: z.string().trim().min(1).max(120).optional(),
    bidId: z.string().trim().min(1).max(120).optional(),
    supplierId: z.string().trim().min(1).max(120).optional(),
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1).max(240),
          qty: z.number().positive().max(100000).optional(),
          unitPrice: z.number().nonnegative().max(1000000000),
        }),
      )
      .min(1)
      .max(30)
      .optional(),
    neededBy: isoDate.optional(),
    deliverTo: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("draft_stocktake_sheet"),
    warehouseId: z.string().trim().min(1).max(120),
    itemIds: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal("draft_grn"),
    warehouseId: z.string().trim().min(1).max(120),
    purchaseOrderId: z.string().trim().min(1).max(120).optional(),
    supplierName: z.string().trim().max(160).optional(),
    deliveryNoteNo: z.string().trim().max(80).optional(),
    receivedOn: isoDate.optional(),
    note: z.string().trim().max(500).optional(),
    lines: z
      .array(
        z.object({
          itemId: z.string().trim().min(1).max(120),
          qtyExpected: z.number().nonnegative().max(1000000).optional(),
          qtyReceived: z.number().nonnegative().max(1000000),
          qtyRejected: z.number().nonnegative().max(1000000).optional(),
          unitCost: z.number().nonnegative().max(1000000000).optional(),
          batchNo: z.string().trim().max(80).optional(),
        }),
      )
      .min(1)
      .max(50),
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

  // ---- Stage 2: T2 Submit / Share ----
  z.object({
    kind: z.literal("request_training"),
    title: z.string().trim().min(1).max(160),
    /** `kind` is taken by the action discriminator, so the training need's kind is `needKind`. */
    needKind: z.enum(["skill", "compliance", "development"]).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
    targetOn: isoDate.optional(),
    detail: z.string().trim().max(2000).optional(),
    /** A course title from the catalogue; the server resolves it to the course. */
    course: z.string().trim().max(160).optional(),
  }),
  z.object({
    kind: z.literal("submit_leave_request"),
    startDate: isoDate,
    endDate: isoDate,
    reason: z.string().trim().min(1).max(500),
  }),
  z.object({
    kind: z.literal("submit_expense_request"),
    expenseId: z.string().trim().min(1).max(120),
    opsRequired: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("submit_requisition"),
    requisitionId: z.string().trim().min(1).max(120),
  }),
  z.object({
    kind: z.literal("submit_inventory_requisition"),
    requisitionId: z.string().trim().min(1).max(120),
  }),
  z.object({
    kind: z.literal("comment_on_task"),
    taskId: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2000),
  }),
  z.object({
    kind: z.literal("mark_notifications_read"),
    ids: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  }),
  z.object({
    kind: z.literal("update_own_profile"),
    name: z.string().trim().min(1).max(120).optional(),
    title: z.string().trim().max(80).optional(),
    digest: z.enum(["instant", "daily"]).optional(),
  }),
  z.object({
    kind: z.literal("send_invoice_reminder"),
    invoiceId: z.string().trim().min(1).max(120),
    to: z.string().trim().email().max(160).optional(),
    cc: z.array(z.string().trim().email().max(160)).max(5).optional(),
    note: z.string().trim().max(1000).optional(),
    payLink: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("send_rfq_to_suppliers"),
    eventId: z.string().trim().min(1).max(120),
    note: z.string().trim().max(1000).optional(),
  }),

  // ---- Stage 3: T3 Decisions (step-up required) ----
  z.object({
    kind: z.literal("decide_leave_request"),
    requestId: z.string().trim().min(1).max(120),
    decision: z.enum(["approve", "decline"]),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal("decide_timesheet"),
    entryId: z.string().trim().min(1).max(120).optional(),
    employeeId: z.string().trim().min(1).max(120).optional(),
    weekStart: isoDate.optional(),
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal("update_task"),
    taskId: z.string().trim().min(1).max(120),
    status: AiTaskStatus.optional(),
    priority: AiTaskPriority.optional(),
    dueDate: isoDate.optional(),
    assigneeEmail: z.string().trim().email().max(120).optional(),
  }),
  z.object({
    kind: z.literal("record_stocktake_count"),
    stocktakeId: z.string().trim().min(1).max(120),
    lines: z
      .array(
        z.object({
          lineId: z.string().trim().min(1).max(120),
          qtyCounted: z.number().nonnegative().max(10000000),
          reason: z.string().trim().max(300).optional(),
        }),
      )
      .min(1)
      .max(200),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal("post_grn"),
    grnId: z.string().trim().min(1).max(120),
  }),
]);
export type AiProposedAction = z.infer<typeof AiProposedAction>;

export const AiTier = z.enum(["T0", "T1", "T2", "T3"]);
export type AiTier = z.infer<typeof AiTier>;

/** Exact outbound message details shown verbatim to the user before confirming an external send. */
export const AiExternalMessagePreview = z.object({
  recipients: z.array(z.string()),
  subject: z.string().optional(),
  body: z.string(),
});
export type AiExternalMessagePreview = z.infer<typeof AiExternalMessagePreview>;

/** What the person sees before confirming. Built by the server from the stored proposal, never by the model. */
export const AiPreview = z.object({
  title: z.string(),
  summary: z.string().optional(),
  lines: z.array(z.object({ label: z.string(), value: z.string() })),
  next: z.string().optional(),
  nextStep: z.string().optional(),
  warnings: z.array(z.string()).optional(),
  externalMessage: AiExternalMessagePreview.optional(),
});
export type AiPreview = z.infer<typeof AiPreview>;

/** A write the agent has prepared and the server is holding until the person confirms or declines. */
export const AiProposal = z.object({
  id: z.string(),
  kind: z.string(),
  tier: AiTier,
  preview: AiPreview,
  expiresAt: z.string(),
  /** True when confirming needs a fresh passkey or authenticator check (T3 decisions & external/spend T2s). */
  needsStepUp: z.boolean(),
});
export type AiProposal = z.infer<typeof AiProposal>;

export const AiChatRequest = z.object({
  messages: z.array(AiChatMessage).min(1).max(24),
  currentPath: z.string().max(240).optional(),
  unitId: z.string().max(120).optional(),
});
export type AiChatRequest = z.infer<typeof AiChatRequest>;

export const AiPlanStep = z.object({
  title: z.string().min(1).max(160),
  status: z.enum(["done", "current", "pending"]),
});
export type AiPlanStep = z.infer<typeof AiPlanStep>;

export const AiProcessPlan = z.object({
  steps: z.array(AiPlanStep).min(1).max(8),
  nextPrompt: z.string().min(1).max(400).optional(),
});
export type AiProcessPlan = z.infer<typeof AiProcessPlan>;

/** A one-tap answer to the assistant's question. Tapping sends `prompt` as the person's message. */
export const AiQuickReply = z.object({
  label: z.string().trim().min(1).max(40),
  prompt: z.string().trim().min(1).max(400),
});
export type AiQuickReply = z.infer<typeof AiQuickReply>;

export const AiChatResponse = z.object({
  reply: z.string(),
  quickReplies: z.array(AiQuickReply).max(4).optional(),
  navigation: z.array(AiNavLink).optional(),
  proposal: AiProposal.optional(),
  plan: AiProcessPlan.optional(),
  toolTrace: z.array(AiToolTraceItem).optional().default([]),
  model: z.string(),
  enabled: z.boolean(),
  runId: z.string().optional(),
});
export type AiChatResponse = z.infer<typeof AiChatResponse>;

export const AiStepUpMethod = z.enum(["totp", "passkey"]);
export type AiStepUpMethod = z.infer<typeof AiStepUpMethod>;

export const AiStepUpPasskeyPayload = z.object({
  challengeId: z.string().min(1).max(160),
  response: z.record(z.string(), z.unknown()),
});
export type AiStepUpPasskeyPayload = z.infer<typeof AiStepUpPasskeyPayload>;

export const AiConfirmRequest = z.object({
  unitId: z.string().max(120).optional(),
  totpCode: z.string().trim().min(6).max(12).optional(),
  passkey: AiStepUpPasskeyPayload.optional(),
});
export type AiConfirmRequest = z.infer<typeof AiConfirmRequest>;

export const AiConfirmResponse = z.object({
  ok: z.boolean(),
  message: z.string(),
  link: z.string().optional(),
});
export type AiConfirmResponse = z.infer<typeof AiConfirmResponse>;

export const AiStepUpErrorResponse = z.object({
  error: z.string(),
  code: z.enum([
    "step_up_required",
    "step_up_not_configured",
    "step_up_invalid",
    "record_changed",
    "expired",
    "already_done",
    "declined",
  ]),
  methods: z.array(AiStepUpMethod).optional(),
  preview: AiPreview.optional(),
});
export type AiStepUpErrorResponse = z.infer<typeof AiStepUpErrorResponse>;

export const AiStepUpPasskeyOptionsResponse = z.object({
  options: z.record(z.string(), z.unknown()),
  challengeId: z.string(),
});
export type AiStepUpPasskeyOptionsResponse = z.infer<typeof AiStepUpPasskeyOptionsResponse>;

export const AiDeclineResponse = z.object({ ok: z.boolean() });
export type AiDeclineResponse = z.infer<typeof AiDeclineResponse>;

export const AiLevel = z.enum(["off", "read", "draft", "act"]);
export type AiLevel = z.infer<typeof AiLevel>;

export const AiStatusResponse = z.object({
  enabled: z.boolean(),
  /** What the agent may do here: off, read only, prepare drafts and submit your own, or act. Set by the company's Admin. */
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

/** SSE stream event payloads for POST /api/ai/chat/stream. */
export const AiStreamStatusEvent = z.object({
  step: z.number(),
  phase: z.enum(["thinking", "tool", "answering"]),
  message: z.string(),
});
export type AiStreamStatusEvent = z.infer<typeof AiStreamStatusEvent>;

export const AiStreamToolStartEvent = z.object({
  step: z.number(),
  tool: z.string(),
  label: z.string(),
});
export type AiStreamToolStartEvent = z.infer<typeof AiStreamToolStartEvent>;

export const AiStreamToolEndEvent = z.object({
  step: z.number(),
  tool: z.string(),
  label: z.string(),
  summary: z.string(),
  ok: z.boolean(),
});
export type AiStreamToolEndEvent = z.infer<typeof AiStreamToolEndEvent>;

export const AiStreamDeltaEvent = z.object({
  text: z.string(),
});
export type AiStreamDeltaEvent = z.infer<typeof AiStreamDeltaEvent>;

export const AiStreamNavigationEvent = z.object({
  links: z.array(AiNavLink),
});
export type AiStreamNavigationEvent = z.infer<typeof AiStreamNavigationEvent>;

export const AiStreamErrorEvent = z.object({
  error: z.string(),
  code: z.string().optional(),
  status: z.number().optional(),
});
export type AiStreamErrorEvent = z.infer<typeof AiStreamErrorEvent>;

/** One chat request and the tools it used. Metadata only: no prompts or replies are kept. */
export const AiRunSummary = z.object({
  id: z.string(),
  at: z.string(),
  person: z.string(),
  personName: z.string(),
  unitName: z.string(),
  model: z.string(),
  outcome: z.string(),
  tools: z.array(
    z.object({
      tool: z.string(),
      tier: z.string(),
      allowed: z.boolean(),
      ok: z.boolean(),
      reason: z.string().optional(),
      rows: z.number().nullable(),
    }),
  ),
  proposals: z.array(z.object({ id: z.string(), kind: z.string(), state: z.string() })),
});
export type AiRunSummary = z.infer<typeof AiRunSummary>;

export const AiRunList = z.object({ scope: z.enum(["mine", "company"]), runs: z.array(AiRunSummary) });
export type AiRunList = z.infer<typeof AiRunList>;

export const aiEndpoints = {
  "GET /api/ai/status": { response: AiStatusResponse },
  "PATCH /api/ai/settings": { body: AiSettingsUpdateRequest, response: AiStatusResponse },
  "POST /api/ai/chat": { body: AiChatRequest, response: AiChatResponse },
  "POST /api/ai/chat/stream": { body: AiChatRequest, response: AiChatResponse },
  "POST /api/ai/proposals/:id/confirm": { body: AiConfirmRequest, response: AiConfirmResponse },
  "POST /api/ai/proposals/:id/decline": { response: AiDeclineResponse },
  "POST /api/ai/step-up/passkey/options": { response: AiStepUpPasskeyOptionsResponse },
  "GET /api/ai/runs": { response: AiRunList },
} as const;

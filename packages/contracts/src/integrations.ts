// Contracts for the Discord-First Integrations Hub: Discord channel webhooks,
// generic HMAC-SHA256 outgoing webhooks, and module-scoped API keys.
import { z } from "zod";

export const INTEGRATION_EVENTS = [
  "invoice.issued",
  "invoice.paid",
  "expense.submitted",
  "expense.approved",
  "hr.staff_onboarded",
  "hr.contract_signed",
  "hr.id_card_issued",
  "procurement.po_issued",
  "inventory.low_stock",
  "projects.task_assigned",
] as const;

export const IntegrationEvent = z.enum(INTEGRATION_EVENTS);
export type IntegrationEvent = z.infer<typeof IntegrationEvent>;

export const INTEGRATION_SCOPES = [
  "finance",
  "hr",
  "procurement",
  "inventory",
  "projects",
] as const;

export const IntegrationScope = z.enum(INTEGRATION_SCOPES);
export type IntegrationScope = z.infer<typeof IntegrationScope>;

export interface IntegrationEventMeta {
  event: IntegrationEvent;
  module: IntegrationScope;
  label: string;
  description: string;
}

export const INTEGRATION_EVENT_META: readonly IntegrationEventMeta[] = [
  {
    event: "invoice.issued",
    module: "finance",
    label: "Invoice issued",
    description: "Fired when a new client invoice is issued.",
  },
  {
    event: "invoice.paid",
    module: "finance",
    label: "Invoice paid",
    description: "Fired when an invoice is settled or marked paid.",
  },
  {
    event: "expense.submitted",
    module: "finance",
    label: "Expense submitted",
    description: "Fired when a staff expenditure request is submitted for review.",
  },
  {
    event: "expense.approved",
    module: "finance",
    label: "Expense approved",
    description: "Fired when an expenditure request receives final approval.",
  },
  {
    event: "hr.staff_onboarded",
    module: "hr",
    label: "Staff onboarded",
    description: "Fired when a new staff member completes onboarding.",
  },
  {
    event: "hr.contract_signed",
    module: "hr",
    label: "Contract signed",
    description: "Fired when an employment contract document is signed.",
  },
  {
    event: "hr.id_card_issued",
    module: "hr",
    label: "ID card issued",
    description: "Fired when a staff ID card is generated and issued.",
  },
  {
    event: "procurement.po_issued",
    module: "procurement",
    label: "Purchase order issued",
    description: "Fired when a purchase order is issued to a supplier.",
  },
  {
    event: "inventory.low_stock",
    module: "inventory",
    label: "Low stock alert",
    description: "Fired when an inventory item drops below its reorder threshold.",
  },
  {
    event: "projects.task_assigned",
    module: "projects",
    label: "Task assigned",
    description: "Fired when a project task is assigned to a team member.",
  },
] as const;

export const INTEGRATION_SCOPE_LABEL: Record<IntegrationScope, string> = {
  finance: "Finance",
  hr: "HR",
  procurement: "Procurement",
  inventory: "Inventory",
  projects: "Projects",
};

export const WebhookKind = z.enum(["discord", "webhook"]);
export type WebhookKind = z.infer<typeof WebhookKind>;

export const IntegrationWebhook = z.object({
  id: z.string(),
  entityId: z.string(),
  entityName: z.string().optional(),
  kind: WebhookKind,
  name: z.string(),
  url: z.string(),
  secret: z.string().nullable(),
  events: z.array(IntegrationEvent),
  active: z.boolean(),
  lastStatus: z.number().nullable(),
  lastError: z.string().nullable(),
  lastSentAt: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type IntegrationWebhook = z.infer<typeof IntegrationWebhook>;

export const IntegrationWebhookList = z.object({
  webhooks: z.array(IntegrationWebhook),
});
export type IntegrationWebhookList = z.infer<typeof IntegrationWebhookList>;

export const CreateWebhookInput = z.object({
  entityId: z.string().min(1).optional(),
  kind: WebhookKind,
  name: z.string().trim().min(1, "Give this channel or webhook a name").max(100),
  url: z.string().trim().url("Enter a valid HTTPS URL").max(500),
  events: z.array(IntegrationEvent).min(1, "Select at least one event"),
  active: z.boolean().optional(),
});
export type CreateWebhookInput = z.infer<typeof CreateWebhookInput>;

export const UpdateWebhookInput = z.object({
  entityId: z.string().min(1).optional(),
  name: z.string().trim().min(1, "Name cannot be empty").max(100).optional(),
  url: z.string().trim().url("Enter a valid HTTPS URL").max(500).optional(),
  events: z.array(IntegrationEvent).min(1, "Select at least one event").optional(),
  active: z.boolean().optional(),
});
export type UpdateWebhookInput = z.infer<typeof UpdateWebhookInput>;

export const WebhookTestResult = z.object({
  ok: z.boolean(),
  status: z.number().nullable(),
  error: z.string().nullable(),
  sentAt: z.string(),
  durationMs: z.number(),
});
export type WebhookTestResult = z.infer<typeof WebhookTestResult>;

export const IntegrationApiKey = z.object({
  id: z.string(),
  entityId: z.string(),
  entityName: z.string().optional(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(IntegrationScope),
  active: z.boolean(),
  lastUsedAt: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type IntegrationApiKey = z.infer<typeof IntegrationApiKey>;

export const IntegrationApiKeyList = z.object({
  apiKeys: z.array(IntegrationApiKey),
});
export type IntegrationApiKeyList = z.infer<typeof IntegrationApiKeyList>;

export const CreateApiKeyInput = z.object({
  entityId: z.string().min(1).optional(),
  name: z.string().trim().min(1, "Give this API key a name").max(100),
  scopes: z.array(IntegrationScope).min(1, "Select at least one module scope"),
});
export type CreateApiKeyInput = z.infer<typeof CreateApiKeyInput>;

export const CreateApiKeyResponse = z.object({
  apiKey: IntegrationApiKey,
  token: z.string(),
});
export type CreateApiKeyResponse = z.infer<typeof CreateApiKeyResponse>;

export const integrationsEndpoints = {
  "GET /api/integrations/webhooks": { response: IntegrationWebhookList },
  "POST /api/integrations/webhooks": { body: CreateWebhookInput, response: IntegrationWebhook },
  "PATCH /api/integrations/webhooks/:id": { body: UpdateWebhookInput, response: IntegrationWebhook },
  "DELETE /api/integrations/webhooks/:id": { response: z.object({ ok: z.literal(true) }) },
  "POST /api/integrations/webhooks/:id/test": { response: WebhookTestResult },
  "GET /api/integrations/api-keys": { response: IntegrationApiKeyList },
  "POST /api/integrations/api-keys": { body: CreateApiKeyInput, response: CreateApiKeyResponse },
  "POST /api/integrations/api-keys/:id/revoke": { response: IntegrationApiKey },
} as const;

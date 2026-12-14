import type {
  CreateApiKeyInput,
  CreateWebhookInput,
  UpdateWebhookInput,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export const integrationsKeys = {
  all: ["integrations"] as const,
  webhooks: (entityId?: string) => ["integrations", "webhooks", entityId ?? "all"] as const,
  apiKeys: (entityId?: string) => ["integrations", "api-keys", entityId ?? "all"] as const,
};

export function useIntegrationWebhooks(entityId?: string, enabled = true) {
  return useQuery({
    queryKey: integrationsKeys.webhooks(entityId),
    queryFn: () =>
      api("GET /api/integrations/webhooks", {
        query: entityId ? { entityId } : { entityId: "all" },
      }),
    enabled,
  });
}

export function useCreateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateWebhookInput) =>
      api("POST /api/integrations/webhooks", { body, unit: body.entityId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "webhooks"] });
    },
  });
}

export function useUpdateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateWebhookInput }) =>
      api("PATCH /api/integrations/webhooks/:id", { params: { id }, body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "webhooks"] });
    },
  });
}

export function useDeleteWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api("DELETE /api/integrations/webhooks/:id", { params: { id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "webhooks"] });
    },
  });
}

export function useTestWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api("POST /api/integrations/webhooks/:id/test", { params: { id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "webhooks"] });
    },
  });
}

export function useIntegrationApiKeys(entityId?: string, enabled = true) {
  return useQuery({
    queryKey: integrationsKeys.apiKeys(entityId),
    queryFn: () =>
      api("GET /api/integrations/api-keys", {
        query: entityId ? { entityId } : { entityId: "all" },
      }),
    enabled,
  });
}

export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateApiKeyInput) =>
      api("POST /api/integrations/api-keys", { body, unit: body.entityId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "api-keys"] });
    },
  });
}

export function useRevokeApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api("POST /api/integrations/api-keys/:id/revoke", { params: { id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["integrations", "api-keys"] });
    },
  });
}

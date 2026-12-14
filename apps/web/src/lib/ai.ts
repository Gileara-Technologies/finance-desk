// API calls and React Query hooks for the Private Centra AI Assistant.
import type {
  AiChatRequest,
  AiChatResponse,
  AiConfirmRequest,
  AiConfirmResponse,
  AiSettingsUpdateRequest,
  AiStatusResponse,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export const aiKeys = {
  status: (unitId?: string) => ["ai", "status", unitId || "_"] as const,
};

export function getAiStatus(unitId?: string): Promise<AiStatusResponse> {
  return api("GET /api/ai/status", {
    query: unitId ? { unitId } : undefined,
    unit: unitId,
  });
}

export function updateAiSettings(body: AiSettingsUpdateRequest): Promise<AiStatusResponse> {
  return api("PATCH /api/ai/settings", {
    body,
    unit: body.unitId,
  });
}

export function sendAiChat(body: AiChatRequest): Promise<AiChatResponse> {
  return api("POST /api/ai/chat", {
    body,
    unit: body.unitId,
  });
}

export function confirmAiAction(body: AiConfirmRequest): Promise<AiConfirmResponse> {
  return api("POST /api/ai/confirm", {
    body,
    unit: body.unitId,
  });
}

export function useAiStatus(unitId?: string) {
  return useQuery({
    queryKey: aiKeys.status(unitId),
    queryFn: () => getAiStatus(unitId),
    staleTime: 60_000,
    retry: false,
  });
}

export function useToggleAiSettings(unitId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => updateAiSettings({ enabled, unitId }),
    onSuccess: (next) => {
      qc.setQueryData(aiKeys.status(unitId), next);
      void qc.invalidateQueries({ queryKey: ["ai", "status"] });
    },
  });
}

export function useAiChat() {
  return useMutation({
    mutationFn: (body: AiChatRequest) => sendAiChat(body),
  });
}

export function useAiConfirm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AiConfirmRequest) => confirmAiAction(body),
    onSuccess: (_, vars) => {
      if (vars.action.kind === "create_task") {
        void qc.invalidateQueries({ queryKey: ["projects"] });
      } else if (vars.action.kind === "log_timesheet") {
        void qc.invalidateQueries({ queryKey: ["timesheets"] });
      } else if (vars.action.kind === "draft_invoice") {
        void qc.invalidateQueries({ queryKey: ["invoices"] });
      } else if (vars.action.kind === "draft_leave_request") {
        void qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      }
    },
  });
}

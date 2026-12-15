// API calls and React Query hooks for the Private Centra AI Assistant.
import type {
  AiChatRequest,
  AiChatResponse,
  AiConfirmResponse,
  AiDeclineResponse,
  AiLevel,
  AiRunList,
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

/** Confirm a proposal the server is holding. Only its id goes up: the server runs what it stored. */
export function confirmAiProposal(vars: { id: string; unitId?: string }): Promise<AiConfirmResponse> {
  return api("POST /api/ai/proposals/:id/confirm", {
    params: { id: vars.id },
    body: { unitId: vars.unitId },
    unit: vars.unitId,
  });
}

export function declineAiProposal(vars: { id: string; unitId?: string }): Promise<AiDeclineResponse> {
  return api("POST /api/ai/proposals/:id/decline", { params: { id: vars.id }, unit: vars.unitId });
}

export function getAiRuns(scope: "mine" | "company", unitId?: string): Promise<AiRunList> {
  return api("GET /api/ai/runs", { query: { scope }, unit: unitId });
}

export function useAiStatus(unitId?: string) {
  return useQuery({
    queryKey: aiKeys.status(unitId),
    queryFn: () => getAiStatus(unitId),
    staleTime: 60_000,
    retry: false,
  });
}

function useAiSettingsMutation(unitId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: { enabled?: boolean; level?: AiLevel }) => updateAiSettings({ ...change, unitId }),
    onSuccess: (next) => {
      qc.setQueryData(aiKeys.status(unitId), next);
      void qc.invalidateQueries({ queryKey: ["ai", "status"] });
    },
  });
}

export function useToggleAiSettings(unitId?: string) {
  const m = useAiSettingsMutation(unitId);
  return { ...m, mutateAsync: (enabled: boolean) => m.mutateAsync({ enabled }) };
}

export function useAiLevel(unitId?: string) {
  const m = useAiSettingsMutation(unitId);
  return { ...m, mutateAsync: (level: AiLevel) => m.mutateAsync({ level }) };
}

export function useAiRuns(scope: "mine" | "company", unitId?: string, enabled = true) {
  return useQuery({
    queryKey: ["ai", "runs", scope, unitId || "_"] as const,
    queryFn: () => getAiRuns(scope, unitId),
    enabled,
    staleTime: 15_000,
    retry: false,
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
    mutationFn: (vars: { id: string; kind: string; unitId?: string }) => confirmAiProposal(vars),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: ["ai", "runs"] });
      if (!res.ok) return;
      if (vars.kind === "create_task") void qc.invalidateQueries({ queryKey: ["projects"] });
      else if (vars.kind === "log_timesheet") void qc.invalidateQueries({ queryKey: ["timesheets"] });
      else if (vars.kind === "draft_invoice") void qc.invalidateQueries({ queryKey: ["invoices"] });
      else if (vars.kind === "submit_leave_request") void qc.invalidateQueries({ queryKey: ["hr", "leave"] });
    },
  });
}

export function useAiDecline() {
  return useMutation({ mutationFn: (vars: { id: string; unitId?: string }) => declineAiProposal(vars) });
}

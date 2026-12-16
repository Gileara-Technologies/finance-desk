// API calls and React Query hooks for the Private Centra AI Assistant.
import type {
  AiChatRequest,
  AiChatResponse,
  AiConfirmRequest,
  AiConfirmResponse,
  AiDeclineResponse,
  AiLevel,
  AiNavLink,
  AiProcessPlan,
  AiProposal,
  AiRunList,
  AiSettingsUpdateRequest,
  AiStatusResponse,
  AiStepUpPasskeyOptionsResponse,
  AiStreamDeltaEvent,
  AiStreamErrorEvent,
  AiStreamNavigationEvent,
  AiStreamStatusEvent,
  AiStreamToolEndEvent,
  AiStreamToolStartEvent,
  AiToolTraceItem,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, currentUnitId } from "./api";
import { address, requestInit } from "./platform";

export const aiKeys = {
  status: (unitId?: string) => ["ai", "status", unitId || "_"] as const,
};

/** Maximum consecutive automatic turns after confirming proposals in a multi-step plan. */
export const MAX_AUTO_CONTINUES = 5;

/**
 * Returns the next step instruction when a multi-step process plan still has remaining work,
 * or `null` when all steps are done (or no plan exists).
 */
export function getNextPlanInstruction(plan?: AiProcessPlan | null): string | null {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) return null;
  const nextPending = plan.steps.find((s) => s.status === "pending");
  const hasRemaining = Boolean(nextPending) || plan.steps.some((s) => s.status !== "done");
  if (!hasRemaining) return null;
  if (plan.nextPrompt && plan.nextPrompt.trim()) return plan.nextPrompt.trim();
  return nextPending ? nextPending.title : null;
}

/**
 * Formats the wire message recorded after a proposal is confirmed on the server so subsequent
 * turns (and automatic multi-step continuations) retain the exact created record summary.
 */
export function buildConfirmedWireMessage(
  kind: string,
  summary: string,
  nextInstruction?: string | null,
): string {
  const cleanSummary = summary.trim() || "done";
  const base = `[Confirmed ${kind}: ${cleanSummary}]`;
  if (nextInstruction && nextInstruction.trim()) {
    return `${base} Continue with next step: ${nextInstruction.trim()}`;
  }
  return base;
}

export interface AiStreamHandlers {
  onStatus?: (event: AiStreamStatusEvent) => void;
  onToolStart?: (event: AiStreamToolStartEvent) => void;
  onToolEnd?: (event: AiStreamToolEndEvent) => void;
  onDelta?: (event: AiStreamDeltaEvent) => void;
  onProposal?: (proposal: AiProposal) => void;
  onNavigation?: (event: AiStreamNavigationEvent) => void;
  onDone?: (response: AiChatResponse) => void;
  onError?: (event: AiStreamErrorEvent) => void;
}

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

/** Parse one SSE frame ("event: ...\ndata: ...") into event name and raw data string. */
function parseSseFrame(rawFrame: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of rawFrame.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

/**
 * Streams a Centra AI chat turn over Server-Sent Events (`POST /api/ai/chat/stream`),
 * falling back gracefully to `POST /api/ai/chat` if the streaming endpoint is unavailable.
 */
export async function streamAiChat(
  body: AiChatRequest,
  handlers: AiStreamHandlers = {},
  signal?: AbortSignal,
): Promise<AiChatResponse> {
  const unitId = body.unitId ?? currentUnitId();

  const fallback = async (): Promise<AiChatResponse> => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const res = await sendAiChat(body);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (res.reply) handlers.onDelta?.({ text: res.reply });
    if (res.navigation?.length) handlers.onNavigation?.({ links: res.navigation });
    if (res.proposal) handlers.onProposal?.(res.proposal);
    handlers.onDone?.(res);
    return res;
  };

  let res: Response;
  try {
    res = await fetch(
      address("/api/ai/chat/stream"),
      requestInit({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          ...(unitId ? { "X-Unit": unitId } : {}),
        },
        body: JSON.stringify(body),
        signal,
      }),
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("You are not connected to the internet. Check your connection and try again.", 0, { offline: true });
  }

  // Graceful fallback if streaming route is not deployed on the server.
  if (res.status === 404 || res.status === 405) {
    return fallback();
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { error: text };
    }
    throw new ApiError(String(data.error || `The server answered ${res.status}`), res.status, data);
  }

  const contentType = res.headers.get("Content-Type") || "";
  if (!contentType.includes("text/event-stream") || !res.body) {
    const text = await res.text().catch(() => "");
    if (!text) return fallback();
    try {
      const parsed = JSON.parse(text) as AiChatResponse;
      if (parsed && typeof parsed.reply === "string") {
        if (parsed.reply) handlers.onDelta?.({ text: parsed.reply });
        if (parsed.navigation?.length) handlers.onNavigation?.({ links: parsed.navigation });
        if (parsed.proposal) handlers.onProposal?.(parsed.proposal);
        handlers.onDone?.(parsed);
        return parsed;
      }
    } catch {
      // Fall through to non-streaming endpoint.
    }
    return fallback();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let accumulatedReply = "";
  const accumulatedTrace: AiToolTraceItem[] = [];
  let latestNavigation: AiNavLink[] | undefined;
  let latestProposal: AiProposal | undefined;
  let finalResponse: AiChatResponse | null = null;
  let streamError: ApiError | null = null;

  const dispatchFrame = (rawFrame: string) => {
    const frame = parseSseFrame(rawFrame);
    if (!frame) return;
    let payload: unknown;
    try {
      payload = JSON.parse(frame.data);
    } catch {
      return;
    }

    switch (frame.event) {
      case "status":
        handlers.onStatus?.(payload as AiStreamStatusEvent);
        break;
      case "tool_start":
        handlers.onToolStart?.(payload as AiStreamToolStartEvent);
        break;
      case "tool_end": {
        const ev = payload as AiStreamToolEndEvent;
        accumulatedTrace.push({
          tool: ev.tool,
          label: ev.label,
          summary: ev.summary,
          ok: ev.ok,
        });
        handlers.onToolEnd?.(ev);
        break;
      }
      case "delta": {
        const ev = payload as AiStreamDeltaEvent;
        if (typeof ev.text === "string" && ev.text.length > 0) {
          accumulatedReply += ev.text;
          handlers.onDelta?.(ev);
        }
        break;
      }
      case "proposal": {
        const proposal = payload as AiProposal;
        latestProposal = proposal;
        handlers.onProposal?.(proposal);
        break;
      }
      case "navigation": {
        const ev = payload as AiStreamNavigationEvent;
        latestNavigation = ev.links;
        handlers.onNavigation?.(ev);
        break;
      }
      case "done": {
        const done = payload as AiChatResponse;
        finalResponse = done;
        handlers.onDone?.(done);
        break;
      }
      case "error": {
        const ev = payload as AiStreamErrorEvent;
        handlers.onError?.(ev);
        streamError = new ApiError(
          ev.error || "Centra AI could not complete that request.",
          ev.status ?? 500,
          ev as unknown as Record<string, unknown>,
        );
        break;
      }
      default:
        break;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let sep = buffer.indexOf("\n\n");
      while (sep !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        dispatchFrame(frame);
        sep = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (buffer.trim()) {
      dispatchFrame(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (streamError) throw streamError;
  if (finalResponse) return finalResponse;

  const synthesized: AiChatResponse = {
    reply: accumulatedReply,
    navigation: latestNavigation,
    proposal: latestProposal,
    toolTrace: accumulatedTrace,
    model: "",
    enabled: true,
  };
  handlers.onDone?.(synthesized);
  return synthesized;
}

/** Confirm a proposal the server is holding. Only its id (and optional step-up proof) goes up. */
export function confirmAiProposal(
  vars: { id: string } & AiConfirmRequest,
): Promise<AiConfirmResponse> {
  return api("POST /api/ai/proposals/:id/confirm", {
    params: { id: vars.id },
    body: {
      unitId: vars.unitId,
      ...(vars.totpCode ? { totpCode: vars.totpCode } : {}),
      ...(vars.passkey ? { passkey: vars.passkey } : {}),
    },
    unit: vars.unitId,
  });
}

/** Fetch WebAuthn challenge options for inline step-up confirmation. */
export function getAiStepUpPasskeyOptions(unitId?: string): Promise<AiStepUpPasskeyOptionsResponse> {
  return api("POST /api/ai/step-up/passkey/options", { unit: unitId });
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
    mutationFn: (vars: { id: string; kind: string } & AiConfirmRequest) => confirmAiProposal(vars),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: ["ai", "runs"] });
      void qc.invalidateQueries({ queryKey: ["activity"] });
      if (!res.ok) return;
      const k = vars.kind;
      if (k.includes("task")) void qc.invalidateQueries({ queryKey: ["projects"] });
      else if (k.includes("training")) void qc.invalidateQueries({ queryKey: ["hr", "training"] });
      else if (k.includes("timesheet")) void qc.invalidateQueries({ queryKey: ["timesheets"] });
      else if (k.includes("invoice") || k.includes("quote")) void qc.invalidateQueries({ queryKey: ["invoices"] });
      else if (k.includes("expense")) void qc.invalidateQueries({ queryKey: ["expenses"] });
      else if (k.includes("leave")) void qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      else if (k.includes("requisition") || k.includes("rfq") || k.includes("po_")) {
        void qc.invalidateQueries({ queryKey: ["procurement"] });
        void qc.invalidateQueries({ queryKey: ["inventory"] });
      } else if (k.includes("stocktake") || k.includes("grn")) {
        void qc.invalidateQueries({ queryKey: ["inventory"] });
      } else if (k.includes("notification")) {
        void qc.invalidateQueries({ queryKey: ["notifications"] });
      } else if (k.includes("profile")) {
        void qc.invalidateQueries({ queryKey: ["me"] });
      }
    },
  });
}

export function useAiDecline() {
  return useMutation({ mutationFn: (vars: { id: string; unitId?: string }) => declineAiProposal(vars) });
}

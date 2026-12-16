import type { AiChatResponse, AiConfirmResponse, AiNavLink, AiProposal, AiProposedAction, AiToolTraceItem } from "@finance-desk/contracts";
import type { AgentRuntimeContext } from "./context";

/** T0 read, T1 own draft, T2 submit or share, T3 decide. T4 tools do not exist. */
export type Tier = "T0" | "T1" | "T2" | "T3";
export type AgentModule = "finance" | "hr" | "procurement" | "inventory" | "projects" | "org";

export interface ToolExecutionResult {
  trace: AiToolTraceItem;
  data: unknown;
}

/** Why a tool was refused, or null when the person may use it. The same rule the route applies. */
export type Requires = (ctx: AgentRuntimeContext) => string | null;

export interface ReadTool {
  name: string;
  module: AgentModule;
  tier: "T0";
  /** First rollout stage the tool may be on. */
  stage: 1 | 2 | 3;
  /** Compile-time Vault Firewall guarantee: setting true will not compile. */
  touchesVault?: false;
  /** Optional human-readable progress label shown during SSE streaming (e.g. "Checking overdue invoices…"). */
  label?: string;
  /** What the model is told, with its arguments. */
  description: string;
  requires: Requires;
  run(ctx: AgentRuntimeContext, args: Record<string, unknown>): Promise<ToolExecutionResult>;
}

export interface PreviewLine {
  label: string;
  value: string;
}

export interface PreviewExternalMessage {
  recipients: string[];
  subject?: string;
  body: string;
}

export interface Preview {
  title: string;
  summary?: string;
  lines: PreviewLine[];
  /** What happens next, in plain words. */
  next?: string;
  nextStep?: string;
  warnings?: string[];
  /** Exact outbound text & recipients for external-message actions (email/RFQ). */
  externalMessage?: PreviewExternalMessage;
  /** Optimistic concurrency token captured at preview time, checked again on confirm. */
  expectedUpdatedAt?: string | null;
}

type Writable = Exclude<AiProposedAction, { kind: "navigate" }>;
export type WriteKind = Writable["kind"];

export interface WriteExecuteMeta {
  proposalId: string;
  expectedUpdatedAt?: string | null;
}

export interface WriteExecuteResult extends AiConfirmResponse {
  recordId?: string;
  unitId?: string;
  /** Structured failure code such as "record_changed". */
  code?: string;
  /** Optional refreshed preview when code === "record_changed". */
  preview?: Preview;
}

export interface WriteTool<K extends WriteKind = WriteKind> {
  kind: K;
  module: AgentModule;
  tier: "T1" | "T2" | "T3";
  stage: 1 | 2 | 3;
  /** True when confirming requires fresh TOTP or passkey step-up (all T3 + external/spend T2). */
  needsStepUp?: boolean;
  /** Compile-time Vault Firewall guarantee: setting true will not compile. */
  touchesVault?: false;
  /** What the model is told, with its arguments. */
  description: string;
  requires: Requires;
  /** Built by the server from the stored arguments, never written by the model. */
  preview(ctx: AgentRuntimeContext, action: Extract<AiProposedAction, { kind: K }>): Promise<Preview>;
  /** Optional pre-confirm concurrency check returning the live record's updated_at timestamp. */
  currentUpdatedAt?(ctx: AgentRuntimeContext, action: Extract<AiProposedAction, { kind: K }>): Promise<string | null>;
  execute(
    ctx: AgentRuntimeContext,
    action: Extract<AiProposedAction, { kind: K }>,
    meta?: WriteExecuteMeta,
  ): Promise<WriteExecuteResult>;
}

export type StepUpMethod = "totp" | "passkey";

export interface StepUpProof {
  totpCode?: string;
  passkey?: {
    challengeId: string;
    response: Record<string, unknown>;
  };
}

export type AiStreamEvent =
  | { event: "status"; data: { step: number; phase: "thinking" | "tool" | "answering"; message: string } }
  | { event: "tool_start"; data: { step: number; tool: string; label: string } }
  | { event: "tool_end"; data: { step: number; tool: string; label: string; summary: string; ok: boolean } }
  | { event: "delta"; data: { text: string } }
  | { event: "proposal"; data: AiProposal }
  | { event: "navigation"; data: { links: AiNavLink[] } }
  | { event: "done"; data: AiChatResponse }
  | { event: "error"; data: { error: string; code?: string; status?: number; resetsAt?: string } };

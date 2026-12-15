import type { AiConfirmResponse, AiProposedAction, AiToolTraceItem } from "@finance-desk/contracts";
import type { AgentRuntimeContext } from "./context";

/** T0 read, T1 own draft, T2 submit or share. T3 (decide) arrives in stage 3. T4 tools do not exist. */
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
  /** What the model is told, with its arguments. */
  description: string;
  requires: Requires;
  run(ctx: AgentRuntimeContext, args: Record<string, unknown>): Promise<ToolExecutionResult>;
}

export interface PreviewLine {
  label: string;
  value: string;
}
export interface Preview {
  title: string;
  lines: PreviewLine[];
  /** What happens next, in plain words. */
  next?: string;
}

type Writable = Exclude<AiProposedAction, { kind: "navigate" }>;
export type WriteKind = Writable["kind"];

export interface WriteTool<K extends WriteKind = WriteKind> {
  kind: K;
  module: AgentModule;
  tier: "T1" | "T2" | "T3";
  stage: 1 | 2 | 3;
  /** What the model is told, with its arguments. */
  description: string;
  requires: Requires;
  /** Built by the server from the stored arguments, never written by the model. */
  preview(ctx: AgentRuntimeContext, action: Extract<AiProposedAction, { kind: K }>): Promise<Preview>;
  execute(ctx: AgentRuntimeContext, action: Extract<AiProposedAction, { kind: K }>): Promise<AiConfirmResponse & { recordId?: string; unitId?: string }>;
}

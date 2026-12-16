// The write tools registry: combines Stage 2 (T1 own drafts, T2 submit/share & external messages)
// and Stage 3 (T3 operational & manager decisions). Chat never runs a write directly: the model
// proposes, the server builds the preview from live records and stores the proposal, and execution
// runs only after the person confirms (with step-up for T3 and external T2 actions).
// STRICT RULE: T4 never-list actions and money approvals do not exist here.
import type { AiProposedAction } from "@finance-desk/contracts";
import type { ActivityKind } from "../activity";
import {
  STAGE2_AUDIT_ACTION,
  STAGE2_WRITE_TOOLS,
  stage2AuditSummary,
  type Stage2WriteKind,
} from "./tools/write-stage2";
import {
  STAGE3_AUDIT_ACTION,
  STAGE3_WRITE_TOOLS,
  stage3AuditSummary,
  type Stage3WriteKind,
} from "./tools/write-stage3";
import type { WriteKind, WriteTool } from "./types";

export { STAGE2_WRITE_TOOLS, STAGE3_WRITE_TOOLS };

export const WRITE_TOOLS: { [K in WriteKind]: WriteTool<K> } = {
  ...STAGE2_WRITE_TOOLS,
  ...STAGE3_WRITE_TOOLS,
};

/** The audit action name for a confirmed write (`ai.<module>.<verb>`). */
export const AUDIT_ACTION: Record<WriteKind, { kind: ActivityKind; action: string }> = {
  ...STAGE2_AUDIT_ACTION,
  ...STAGE3_AUDIT_ACTION,
};

export function auditSummary(
  a: Exclude<AiProposedAction, { kind: "navigate" }>,
  proposalId: string,
): string {
  if (a.kind in STAGE3_WRITE_TOOLS) {
    return stage3AuditSummary(a as Extract<AiProposedAction, { kind: Stage3WriteKind }>, proposalId);
  }
  return stage2AuditSummary(a as Extract<AiProposedAction, { kind: Stage2WriteKind }>, proposalId);
}

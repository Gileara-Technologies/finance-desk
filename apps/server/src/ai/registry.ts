// The tool registry: every tool the agent can use, with its module, tier, first stage, and the access
// test the route applies. The model is told only about the tools this person may use at this
// company's AI level ("off" | "read" | "draft" | "act"), and the executor checks again on every call,
// so a request for any other tool is refused and logged. T4 tools (pay, payroll, vault, delete,
// roles, integrations, money approvals) are not here at all.
import { WRITE_TOOLS } from "./actions";
import type { AgentRuntimeContext, AiLevel } from "./context";
import { LEVEL_STAGE } from "./context";
import { READ_TOOLS_BY_NAME, STAGE1_READ_TOOLS } from "./tools-read";
import type { ReadTool, ToolExecutionResult, WriteTool } from "./types";

/** All Stage 1 (T0) read tools across Finance, HR, Procurement, Inventory, Projects, and Org. */
export const READ_TOOLS: readonly ReadTool[] = STAGE1_READ_TOOLS;

/** Re-exported Stage 2 & Stage 3 write tools map for unified inspection and permission-matrix tests. */
export { WRITE_TOOLS };

export const levelAllows = (level: AiLevel, stage: number): boolean =>
  level !== "off" && stage <= LEVEL_STAGE[level];

/** Read tools this person may use now. */
export function readToolsFor(ctx: AgentRuntimeContext, level: AiLevel): ReadTool[] {
  if (level === "off") return [];
  return READ_TOOLS.filter((t) => levelAllows(level, t.stage) && t.requires(ctx) === null);
}

/** Write tools this person may propose now. */
export function writeToolsFor(ctx: AgentRuntimeContext, level: AiLevel) {
  if (level === "off") return [];
  return Object.values(WRITE_TOOLS).filter((t) => levelAllows(level, t.stage) && t.requires(ctx) === null);
}

export interface ToolOutcome {
  result: ToolExecutionResult;
  allowed: boolean;
  /** Why it was refused. */
  reason?: string;
}

/** Runs one read tool for the model, after checking again that this person may use it. */
export async function runReadTool(
  ctx: AgentRuntimeContext,
  level: AiLevel,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const tool = READ_TOOLS_BY_NAME[name] ?? READ_TOOLS.find((t) => t.name === name);
  if (!tool) {
    return {
      allowed: false,
      reason: "unknown tool",
      result: {
        trace: { tool: name, label: name, summary: "Unknown tool requested", ok: false },
        data: { error: `Unknown tool "${name}". Use only the documented read tools.` },
      },
    };
  }
  const denied = !levelAllows(level, tool.stage)
    ? "not switched on at this company's AI level"
    : tool.requires(ctx);
  if (denied) {
    return {
      allowed: false,
      reason: denied,
      result: {
        trace: { tool: name, label: name, summary: denied, ok: false },
        data: { error: `Not available to this person: ${denied}.` },
      },
    };
  }
  try {
    return { allowed: true, result: await tool.run(ctx, args) };
  } catch (err) {
    console.error(`Centra AI tool "${name}" failed`, err);
    return {
      allowed: true,
      reason: "tool error",
      result: {
        trace: { tool: name, label: name, summary: "Tool query failed", ok: false },
        data: { error: "Could not read that data right now." },
      },
    };
  }
}

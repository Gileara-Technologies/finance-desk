// The tool registry: every tool the agent can use, with its module, tier, first stage and the access
// test the route applies. The model is told only about the tools this person may use at this
// company's AI level, and the executor checks again on every call, so a request for any other tool
// is refused and logged. T4 tools (pay, vault, delete, roles, integrations) are not here at all.
import type { AgentRuntimeContext, AiLevel } from "./context";
import { LEVEL_STAGE } from "./context";
import { READ_RUNNERS } from "./tools-read";
import type { ReadTool, ToolExecutionResult } from "./types";
import { moduleAtLeast } from "../modules";
import { WRITE_TOOLS } from "./actions";

const ok = null;

export const READ_TOOLS: ReadTool[] = [
  {
    name: "get_workspace_overview",
    module: "org",
    tier: "T0",
    stage: 1,
    description: "args: `{}`. Live counts for the sections this person can see: open tasks, invoices, pending expenses (approvers), active staff (HR officers), low-stock items.",
    requires: () => ok,
    run: (ctx) => READ_RUNNERS.get_workspace_overview(ctx),
  },
  {
    name: "search_invoices",
    module: "finance",
    tier: "T0",
    stage: 1,
    description: 'args: `{ "status"?: "draft"|"issued"|"overdue"|"paid"|"void", "query"?: string }`. Up to 8 matching invoices.',
    requires: (ctx) => (ctx.hasFinanceAccess && ctx.unitIds.length ? ok : "Finance access in this company is needed to view invoices"),
    run: (ctx, args) => READ_RUNNERS.search_invoices(ctx, args),
  },
  {
    name: "search_expenses",
    module: "finance",
    tier: "T0",
    stage: 1,
    description: 'args: `{ "status"?: "pending"|"open"|"draft"|"paid"|"rejected", "query"?: string }`. Up to 8 expenditure requests (your own unless you approve or run Finance).',
    requires: (ctx) => (ctx.unitIds.length ? ok : "No active company scope"),
    run: (ctx, args) => READ_RUNNERS.search_expenses(ctx, args),
  },
  {
    name: "list_tasks",
    module: "projects",
    tier: "T0",
    stage: 1,
    description: 'args: `{ "mineOnly"?: boolean, "status"?: "open"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"COMPLETED"|"ALL" }`. Up to 10 project tasks (Staff see their own).',
    requires: (ctx) => (ctx.pmRole && ctx.mods.projects ? ok : "Projects access in this company is needed to list tasks"),
    run: (ctx, args) => READ_RUNNERS.list_tasks(ctx, args),
  },
  {
    name: "search_staff",
    module: "hr",
    tier: "T0",
    stage: 1,
    description: 'args: `{ "query"?: string }`. Up to 10 active staff (fullName, jobTitle, department, company only). For HR officers and above.',
    requires: (ctx) => (ctx.hrRole && ctx.mods.hr && moduleAtLeast("hr", ctx.hrRole, "officer") ? ok : "The staff directory is for HR officers and admins"),
    run: (ctx, args) => READ_RUNNERS.search_staff(ctx, args),
  },
  {
    name: "search_inventory",
    module: "inventory",
    tier: "T0",
    stage: 1,
    description: 'args: `{ "query"?: string, "lowStockOnly"?: boolean }`. Up to 10 stock items and levels.',
    requires: (ctx) => (ctx.invRole && ctx.mods.inventory ? ok : "Inventory access in this company is needed to see stock"),
    run: (ctx, args) => READ_RUNNERS.search_inventory(ctx, args),
  },
];

export const levelAllows = (level: AiLevel, stage: number) => stage <= LEVEL_STAGE[level];

/** Read tools this person may use now. */
export function readToolsFor(ctx: AgentRuntimeContext, level: AiLevel): ReadTool[] {
  return READ_TOOLS.filter((t) => levelAllows(level, t.stage) && t.requires(ctx) === null);
}

/** Write tools this person may propose now. */
export function writeToolsFor(ctx: AgentRuntimeContext, level: AiLevel) {
  return Object.values(WRITE_TOOLS).filter((t) => levelAllows(level, t.stage) && t.requires(ctx) === null);
}

export interface ToolOutcome {
  result: ToolExecutionResult;
  allowed: boolean;
  /** Why it was refused. */
  reason?: string;
}

/** Runs one read tool for the model, after checking again that this person may use it. */
export async function runReadTool(ctx: AgentRuntimeContext, level: AiLevel, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const tool = READ_TOOLS.find((t) => t.name === name);
  if (!tool) {
    return {
      allowed: false,
      reason: "unknown tool",
      result: { trace: { tool: name, label: name, summary: "Unknown tool requested", ok: false }, data: { error: `Unknown tool "${name}". Use only the documented read tools.` } },
    };
  }
  const denied = !levelAllows(level, tool.stage) ? "not switched on at this company's AI level" : tool.requires(ctx);
  if (denied) {
    return {
      allowed: false,
      reason: denied,
      result: { trace: { tool: name, label: name, summary: denied, ok: false }, data: { error: `Not available to this person: ${denied}.` } },
    };
  }
  try {
    return { allowed: true, result: await tool.run(ctx, args) };
  } catch (err) {
    console.error(`Centra AI tool "${name}" failed`, err);
    return {
      allowed: true,
      reason: "tool error",
      result: { trace: { tool: name, label: name, summary: "Tool query failed", ok: false }, data: { error: "Could not read that data right now." } },
    };
  }
}


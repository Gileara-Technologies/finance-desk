// Proposals: a write the agent has prepared, held on the server until the person confirms.
// The client sends back only the proposal's id, so it cannot change what runs. Confirming checks
// the same person, the same company, the expiry, that it has not run, and the person's access again;
// it runs once; and it writes the activity entry under the person's name, marked as done with AI.
import type { AiProposal, AiProposedAction, AiConfirmResponse } from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { nowIso } from "../http";
import { AUDIT_ACTION, auditSummary, WRITE_TOOLS } from "./actions";
import type { AgentRuntimeContext, AiLevel } from "./context";
import { levelAllows } from "./registry";
import type { Preview, WriteKind } from "./types";

const EXPIRES_MS = 15 * 60_000;

type Writable = Exclude<AiProposedAction, { kind: "navigate" }>;

interface Row {
  id: string;
  run_id: string;
  email_norm: string;
  unit_id: string;
  kind: WriteKind;
  tier: string;
  args: string;
  preview: string;
  state: string;
  expires_at: string;
}

/** Validates the model's proposal, checks the person may do it, and stores it with a server-built preview. */
export async function createProposal(ctx: AgentRuntimeContext, level: AiLevel, runId: string, action: Writable): Promise<{ proposal: AiProposal } | { refused: string }> {
  const tool = WRITE_TOOLS[action.kind];
  if (!tool) return { refused: "That action is not available." };
  if (!levelAllows(level, tool.stage)) return { refused: "That is not switched on for this company yet." };
  const denied = tool.requires(ctx);
  if (denied) return { refused: denied };
  // The tool's preview is typed per kind; the kind was just checked.
  const preview: Preview = await (tool.preview as (c: AgentRuntimeContext, a: Writable) => Promise<Preview>)(ctx, action);
  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = new Date(now + EXPIRES_MS).toISOString();
  await ctx.env.DB.prepare(
    `INSERT INTO ai_proposals (id, run_id, email_norm, unit_id, kind, tier, args, preview, state, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(id, runId, ctx.emailNorm, ctx.unitId, action.kind, tool.tier, JSON.stringify(action), JSON.stringify(preview), new Date(now).toISOString(), expiresAt)
    .run();
  return { proposal: { id, kind: action.kind, tier: tool.tier, preview, expiresAt, needsStepUp: tool.tier === "T3" } };
}

async function load(env: Env, id: string, emailNorm: string): Promise<Row> {
  const row = await env.DB.prepare("SELECT id, run_id, email_norm, unit_id, kind, tier, args, preview, state, expires_at FROM ai_proposals WHERE id = ?").bind(id).first<Row>();
  // Someone else's proposal looks the same as one that does not exist.
  if (!row || row.email_norm !== emailNorm) throw new InvoiceError("That proposal was not found", 404);
  return row;
}

export async function declineProposal(env: Env, id: string, emailNorm: string): Promise<void> {
  const row = await load(env, id, emailNorm);
  if (row.state !== "pending") return;
  await env.DB.prepare("UPDATE ai_proposals SET state = 'declined', decided_at = ? WHERE id = ? AND state = 'pending'").bind(nowIso(), id).run();
}

/** `ctx` must be built fresh for the confirming request, so the person's access is read again now. */
export async function confirmProposal(ctx: AgentRuntimeContext, level: AiLevel, id: string): Promise<AiConfirmResponse> {
  const { env } = ctx;
  const row = await load(env, id, ctx.emailNorm);
  if (row.state === "done") throw new InvoiceError("That has already been done", 409);
  if (row.state !== "pending") throw new InvoiceError(`That proposal is ${row.state === "declined" ? "declined" : "no longer available"}`, 409);
  if (row.expires_at < nowIso()) {
    await env.DB.prepare("UPDATE ai_proposals SET state = 'expired', decided_at = ? WHERE id = ? AND state = 'pending'").bind(nowIso(), id).run();
    throw new InvoiceError("That proposal has expired. Ask again and I will prepare it afresh.", 410);
  }
  if (row.unit_id !== ctx.unitId) throw new InvoiceError("That proposal belongs to a different company", 409);
  const tool = WRITE_TOOLS[row.kind];
  if (!tool) throw new InvoiceError("That action is not available", 400);
  if (!levelAllows(level, tool.stage)) throw new InvoiceError("That is not switched on for this company any more", 403);
  const denied = tool.requires(ctx);
  if (denied) throw new InvoiceError(`${denied}.`, 403);
  if (tool.tier === "T3") throw new InvoiceError("Decisions need a fresh passkey or authenticator check, which is not available yet", 403);

  // Claim it first: a double click or a retry finds it already running and does nothing twice.
  const claimed = await env.DB.prepare("UPDATE ai_proposals SET state = 'running', decided_at = ? WHERE id = ? AND state = 'pending'").bind(nowIso(), id).run();
  if (!claimed.meta.changes) throw new InvoiceError("That is already being done", 409);

  const action = JSON.parse(row.args) as Writable;
  let result: Awaited<ReturnType<typeof tool.execute>>;
  try {
    result = await (tool.execute as (c: AgentRuntimeContext, a: Writable) => ReturnType<typeof tool.execute>)(ctx, action);
  } catch (err) {
    await env.DB.prepare("UPDATE ai_proposals SET state = 'failed', message = ? WHERE id = ?").bind((err instanceof Error ? err.message : "failed").slice(0, 200), id).run();
    throw err;
  }
  await env.DB.prepare("UPDATE ai_proposals SET state = ?, record_id = ?, message = ? WHERE id = ?").bind(result.ok ? "done" : "failed", result.recordId ?? null, result.message.slice(0, 200), id).run();
  if (result.ok) {
    const audit = AUDIT_ACTION[row.kind];
    await logActivity(env, {
      unitId: result.unitId ?? ctx.legalId,
      kind: audit.kind,
      recordId: result.recordId ?? id,
      action: audit.action,
      summary: auditSummary(action, id),
      actor: ctx.email,
    });
  }
  return { ok: result.ok, message: result.message, ...(result.link ? { link: result.link } : {}) };
}

/** Proposals made in a run, for the run list. */
export async function proposalsForRuns(env: Env, runIds: string[]): Promise<Map<string, { id: string; kind: string; state: string }[]>> {
  const out = new Map<string, { id: string; kind: string; state: string }[]>();
  if (!runIds.length) return out;
  const { results } = await env.DB.prepare(`SELECT id, run_id, kind, state FROM ai_proposals WHERE run_id IN (${runIds.map(() => "?").join(",")})`).bind(...runIds).all<{ id: string; run_id: string; kind: string; state: string }>();
  for (const r of results) out.set(r.run_id, [...(out.get(r.run_id) ?? []), { id: r.id, kind: r.kind, state: r.state }]);
  return out;
}

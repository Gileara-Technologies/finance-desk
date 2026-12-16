// Proposals: a write the agent has prepared, held on the server until the person confirms.
// The client sends back only the proposal's id (plus step-up proof when required), so it cannot
// change what runs. Confirming checks the same person, the same company, the expiry, that it has
// not run, the person's access again, optimistic concurrency (expectedUpdatedAt), and fresh step-up
// verification for T3 decisions and external-message/spend T2 actions. It runs once and writes the
// activity entry under the person's name, marked as done with AI.
import type { AiConfirmResponse, AiProposal, AiProposedAction } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { nowIso } from "../http";
import { listPasskeys, verifyLogin } from "../passkeys";
import { hasSecondFactor, useCode } from "../totp";
import { AUDIT_ACTION, auditSummary, WRITE_TOOLS } from "./actions";
import type { AgentRuntimeContext, AiLevel } from "./context";
import { levelAllows } from "./registry";
import type { Preview, StepUpMethod, StepUpProof, WriteKind } from "./types";

const EXPIRES_MS = 15 * 60_000;
const RECORD_CHANGED_MSG = "This changed since I prepared it. Here is the new version.";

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

export type ProposalErrorCode =
  | "step_up_required"
  | "step_up_invalid"
  | "step_up_not_configured"
  | "record_changed"
  | "expired"
  | "already_done"
  | "declined";

export class ProposalError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: ProposalErrorCode,
    public readonly methods?: StepUpMethod[],
    public readonly preview?: Preview,
  ) {
    super(message);
    this.name = "ProposalError";
  }

  toJSON(): Record<string, unknown> {
    return {
      error: this.message,
      code: this.code,
      ...(this.methods !== undefined ? { methods: this.methods } : {}),
      ...(this.preview !== undefined ? { preview: this.preview } : {}),
    };
  }
}

/** Which step-up verification methods the person currently has configured. */
export async function availableStepUpMethods(env: Env, email: string): Promise<StepUpMethod[]> {
  const [hasTotp, passkeyList] = await Promise.all([hasSecondFactor(env, email), listPasskeys(env, email)]);
  const methods: StepUpMethod[] = [];
  if (hasTotp) methods.push("totp");
  if (passkeyList.passkeys.length > 0) methods.push("passkey");
  return methods;
}

/** Verifies fresh step-up proof (TOTP code or passkey assertion) for the signed-in person. */
export async function verifyStepUp(
  ctx: AgentRuntimeContext,
  request: Request | undefined,
  proof?: StepUpProof,
): Promise<void> {
  const methods = await availableStepUpMethods(ctx.env, ctx.email);
  if (!methods.length) {
    throw new ProposalError(
      "This action requires an authenticator app or passkey. Set one up under Profile first.",
      403,
      "step_up_not_configured",
      [],
    );
  }
  const totpCode = proof?.totpCode?.trim();
  const passkey = proof?.passkey;
  if (!totpCode && !passkey) {
    throw new ProposalError(
      "A fresh authenticator code or passkey check is required to confirm this action.",
      403,
      "step_up_required",
      methods,
    );
  }
  if (totpCode) {
    if (!methods.includes("totp")) {
      throw new ProposalError("Authenticator app is not configured on your account.", 401, "step_up_invalid", methods);
    }
    const ok = await useCode(ctx.env, ctx.email, totpCode);
    if (!ok) {
      throw new ProposalError(
        "That authenticator code is invalid or already used. Enter the current 6-digit code.",
        401,
        "step_up_invalid",
        methods,
      );
    }
    return;
  }
  if (passkey) {
    if (!methods.includes("passkey")) {
      throw new ProposalError("No passkey is configured on your account.", 401, "step_up_invalid", methods);
    }
    if (!request) {
      throw new ProposalError("Passkey verification requires an active request.", 401, "step_up_invalid", methods);
    }
    let verifiedEmail: string;
    try {
      verifiedEmail = await verifyLogin(ctx.env, request, {
        challengeId: passkey.challengeId,
        response: passkey.response,
      });
    } catch {
      throw new ProposalError("Passkey verification failed. Please try again.", 401, "step_up_invalid", methods);
    }
    if (normaliseEmail(verifiedEmail) !== ctx.emailNorm) {
      throw new ProposalError("That passkey does not belong to your account.", 401, "step_up_invalid", methods);
    }
  }
}

function previewForClient(preview: Preview): Preview {
  // Normalise next / nextStep so both old and new clients see the same guidance.
  const next = preview.next ?? preview.nextStep;
  const nextStep = preview.nextStep ?? preview.next;
  return {
    ...preview,
    ...(next ? { next } : {}),
    ...(nextStep ? { nextStep } : {}),
  };
}

/** Validates the model's proposal, checks the person may do it, and stores it with a server-built preview. */
export async function createProposal(
  ctx: AgentRuntimeContext,
  level: AiLevel,
  runId: string,
  action: Writable,
): Promise<{ proposal: AiProposal } | { refused: string }> {
  if (level === "off") return { refused: "Centra AI is turned off for this company." };
  const tool = WRITE_TOOLS[action.kind];
  if (!tool) return { refused: "That action is not available." };
  if (!levelAllows(level, tool.stage)) return { refused: "That is not switched on for this company yet." };
  const denied = tool.requires(ctx);
  if (denied) return { refused: denied };

  // The tool's preview is typed per kind; the kind was just checked.
  let rawPreview: Preview;
  try {
    rawPreview = await (tool.preview as (c: AgentRuntimeContext, a: Writable) => Promise<Preview>)(ctx, action);
  } catch (err) {
    if (err instanceof InvoiceError) return { refused: err.message };
    throw err;
  }
  const preview = previewForClient(rawPreview);
  const needsStepUp = Boolean(tool.needsStepUp) || tool.tier === "T3";
  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = new Date(now + EXPIRES_MS).toISOString();

  await ctx.env.DB.prepare(
    `INSERT INTO ai_proposals (id, run_id, email_norm, unit_id, kind, tier, args, preview, state, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(
      id,
      runId,
      ctx.emailNorm,
      ctx.unitId,
      action.kind,
      tool.tier,
      JSON.stringify(action),
      JSON.stringify(preview),
      new Date(now).toISOString(),
      expiresAt,
    )
    .run();

  return {
    proposal: {
      id,
      kind: action.kind,
      tier: tool.tier,
      preview: preview as AiProposal["preview"],
      expiresAt,
      needsStepUp,
    },
  };
}

async function load(env: Env, id: string, emailNorm: string): Promise<Row> {
  const row = await env.DB.prepare(
    "SELECT id, run_id, email_norm, unit_id, kind, tier, args, preview, state, expires_at FROM ai_proposals WHERE id = ?",
  )
    .bind(id)
    .first<Row>();
  // Someone else's proposal looks the same as one that does not exist.
  if (!row || row.email_norm !== emailNorm) throw new InvoiceError("That proposal was not found", 404);
  return row;
}

export async function declineProposal(env: Env, id: string, emailNorm: string): Promise<void> {
  const row = await load(env, id, emailNorm);
  if (row.state !== "pending") return;
  await env.DB.prepare("UPDATE ai_proposals SET state = 'declined', decided_at = ? WHERE id = ? AND state = 'pending'")
    .bind(nowIso(), id)
    .run();
}

/** `ctx` must be built fresh for the confirming request, so the person's access is read again now. */
export async function confirmProposal(
  ctx: AgentRuntimeContext,
  level: AiLevel,
  id: string,
  opts: { proof?: StepUpProof; request?: Request } = {},
): Promise<AiConfirmResponse> {
  const { env } = ctx;
  const row = await load(env, id, ctx.emailNorm);
  if (row.state === "done") throw new ProposalError("That has already been done", 409, "already_done");
  if (row.state === "declined") throw new ProposalError("That proposal was declined", 409, "declined");
  if (row.state === "stale") throw new ProposalError(RECORD_CHANGED_MSG, 409, "record_changed");
  if (row.state !== "pending") throw new InvoiceError("That proposal is no longer available", 409);
  if (row.expires_at < nowIso()) {
    await env.DB.prepare("UPDATE ai_proposals SET state = 'expired', decided_at = ? WHERE id = ? AND state = 'pending'")
      .bind(nowIso(), id)
      .run();
    throw new ProposalError("That proposal has expired. Ask again and I will prepare it afresh.", 410, "expired");
  }
  if (row.unit_id !== ctx.unitId) throw new InvoiceError("That proposal belongs to a different company", 409);
  if (level === "off") throw new InvoiceError("Centra AI is turned off for this company", 403);

  const tool = WRITE_TOOLS[row.kind];
  if (!tool) throw new InvoiceError("That action is not available", 400);
  if (!levelAllows(level, tool.stage)) throw new InvoiceError("That is not switched on for this company any more", 403);
  const denied = tool.requires(ctx);
  if (denied) throw new InvoiceError(`${denied}.`, 403);

  const needsStepUp = Boolean(tool.needsStepUp) || tool.tier === "T3";
  if (needsStepUp) {
    await verifyStepUp(ctx, opts.request, opts.proof);
  }

  const action = JSON.parse(row.args) as Writable;
  let storedPreview: Preview | null = null;
  try {
    storedPreview = JSON.parse(row.preview) as Preview;
  } catch {
    storedPreview = null;
  }
  const expectedUpdatedAt =
    storedPreview?.expectedUpdatedAt ??
    (action as { expectedUpdatedAt?: string | null }).expectedUpdatedAt ??
    null;

  // Optimistic concurrency check before claiming, if the tool exposes a live version reader.
  if (expectedUpdatedAt && tool.currentUpdatedAt) {
    const current = await (
      tool.currentUpdatedAt as (c: AgentRuntimeContext, a: Writable) => Promise<string | null>
    )(ctx, action);
    if (current !== expectedUpdatedAt) {
      let freshPreview: Preview | undefined;
      try {
        freshPreview = previewForClient(
          await (tool.preview as (c: AgentRuntimeContext, a: Writable) => Promise<Preview>)(ctx, action),
        );
      } catch {
        freshPreview = undefined;
      }
      await env.DB.prepare("UPDATE ai_proposals SET state = 'stale', decided_at = ?, message = ? WHERE id = ? AND state = 'pending'")
        .bind(nowIso(), RECORD_CHANGED_MSG, id)
        .run();
      throw new ProposalError(RECORD_CHANGED_MSG, 409, "record_changed", undefined, freshPreview);
    }
  }

  // Claim it first: a double click or a retry finds it already running and does nothing twice.
  const claimed = await env.DB.prepare("UPDATE ai_proposals SET state = 'running', decided_at = ? WHERE id = ? AND state = 'pending'")
    .bind(nowIso(), id)
    .run();
  if (!claimed.meta.changes) throw new InvoiceError("That is already being done", 409);

  let result: Awaited<ReturnType<typeof tool.execute>>;
  try {
    result = await (
      tool.execute as (
        c: AgentRuntimeContext,
        a: Writable,
        meta?: { proposalId: string; expectedUpdatedAt?: string | null },
      ) => ReturnType<typeof tool.execute>
    )(ctx, action, { proposalId: id, expectedUpdatedAt });
  } catch (err) {
    await env.DB.prepare("UPDATE ai_proposals SET state = 'failed', message = ? WHERE id = ?")
      .bind((err instanceof Error ? err.message : "failed").slice(0, 200), id)
      .run();
    throw err;
  }

  if (!result.ok && result.code === "record_changed") {
    await env.DB.prepare("UPDATE ai_proposals SET state = 'stale', message = ? WHERE id = ?")
      .bind(RECORD_CHANGED_MSG, id)
      .run();
    throw new ProposalError(
      result.message || RECORD_CHANGED_MSG,
      409,
      "record_changed",
      undefined,
      result.preview ? previewForClient(result.preview) : undefined,
    );
  }

  await env.DB.prepare("UPDATE ai_proposals SET state = ?, record_id = ?, message = ? WHERE id = ?")
    .bind(result.ok ? "done" : "failed", result.recordId ?? null, result.message.slice(0, 200), id)
    .run();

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
export async function proposalsForRuns(
  env: Env,
  runIds: string[],
): Promise<Map<string, { id: string; kind: string; state: string }[]>> {
  const out = new Map<string, { id: string; kind: string; state: string }[]>();
  if (!runIds.length) return out;
  const { results } = await env.DB.prepare(
    `SELECT id, run_id, kind, state FROM ai_proposals WHERE run_id IN (${runIds.map(() => "?").join(",")})`,
  )
    .bind(...runIds)
    .all<{ id: string; run_id: string; kind: string; state: string }>();
  for (const r of results) out.set(r.run_id, [...(out.get(r.run_id) ?? []), { id: r.id, kind: r.kind, state: r.state }]);
  return out;
}

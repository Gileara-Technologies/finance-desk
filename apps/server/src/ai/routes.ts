// Centra AI agent: the HTTP routes and SSE stream. The model picks tools and fills arguments; the
// server decides what runs, scopes it to the signed-in person, enforces step-up verification, and logs it.
import {
  AiChatRequest,
  AiConfirmRequest,
  AiSettingsUpdateRequest,
  type AiChatResponse,
  type AiConfirmResponse,
  type AiRunList,
  type AiStatusResponse,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Hono } from "hono";
import { logActivity } from "../activity";
import { valid, type AppEnv } from "../hono";
import { json } from "../http";
import { listPasskeys, loginOptions } from "../passkeys";
import { companyUnits } from "../payables";
import {
  aiConfigFor,
  buildAgentContext,
  holdingIdFor,
  isAnyAdmin,
  modelFor,
  resolveUnitId,
  setAiSettings,
  type AiLevel,
} from "./context";
import {
  availableStepUpMethods,
  confirmProposal,
  declineProposal,
  ProposalError,
  proposalsForRuns,
} from "./proposals";
import {
  AI_BUDGET_PAUSED_MESSAGE,
  getAiBudgetSnapshot,
  runsInLastHour,
  startRun,
} from "./runlog";
import { detectTargetModules, selectModelForTurn } from "./router";
import { createAiStreamResponse, runAgentLoop } from "./stream";

const PRIVACY_NOTE = "Private · Cloudflare Workers AI · Vault excluded";
const HOURLY_LIMIT = 40;

export function registerAiRoutes(app: Hono<AppEnv>): void {
  const statusFor = async (
    env: import("../env").Env,
    tree: import("../units").Tree,
    unitId: string,
    canManage: boolean,
  ): Promise<AiStatusResponse> => {
    const cfg = await aiConfigFor(env, tree, unitId);
    return {
      enabled: cfg.enabled && cfg.level !== "off",
      level: cfg.level,
      available: Boolean(env.AI),
      model: modelFor(env),
      privacyNote: PRIVACY_NOTE,
      canManage,
    };
  };

  app.get("/api/ai/status", async (c) => {
    const { env, tree, access } = c.get("ctx");
    const unitId = resolveUnitId(tree, access, c.req.query("unitId"), c.req.header("X-Unit"));
    return json(await statusFor(env, tree, unitId, isAnyAdmin(access, tree, tree.legalUnit(unitId).id)));
  });

  app.patch("/api/ai/settings", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const input = await valid(request, AiSettingsUpdateRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    // The Admin of the company sets its AI level (decision 9). A holding's Admin sets the holding's.
    const targetEntityId = input.unitId ? tree.legalUnit(unitId).id : holdingIdFor(tree, unitId);
    if (!isAnyAdmin(access, tree, targetEntityId)) {
      throw new InvoiceError("Only administrators can change Centra AI settings", 403);
    }
    if (input.enabled === undefined && input.level === undefined) throw new InvoiceError("Nothing to change", 400);
    await setAiSettings(env, targetEntityId, { enabled: input.enabled, level: input.level as AiLevel | undefined });
    if (input.enabled !== undefined) {
      await logActivity(env, {
        unitId: targetEntityId,
        kind: "settings",
        recordId: "ai_assistant_enabled",
        action: input.enabled ? "ai.enabled" : "ai.disabled",
        summary: `${input.enabled ? "Enabled" : "Disabled"} Centra AI Assistant`,
        actor: email,
      });
    }
    if (input.level !== undefined) {
      await logActivity(env, {
        unitId: targetEntityId,
        kind: "settings",
        recordId: "ai_level",
        action: "ai.level",
        summary: `Set Centra AI level to ${input.level}`,
        actor: email,
      });
    }
    return json(await statusFor(env, tree, unitId, true));
  });

  app.post("/api/ai/chat", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const emailNorm = normaliseEmail(email);
    if ((await runsInLastHour(env, emailNorm)) >= HOURLY_LIMIT) {
      throw new InvoiceError("You have reached the hourly Centra AI limit. Please try again shortly.", 429);
    }

    const input = await valid(request, AiChatRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const cfg = await aiConfigFor(env, tree, unitId);
    const targetModules = detectTargetModules(input.messages, input.currentPath || "/");
    const model = selectModelForTurn(env, input.messages, targetModules, cfg.level);
    if (!cfg.enabled || cfg.level === "off") {
      const disabled: AiChatResponse = {
        reply: "Centra AI is currently disabled by your administrator.",
        toolTrace: [],
        model,
        enabled: false,
      };
      return json(disabled);
    }

    if (env.AI) {
      const budget = await getAiBudgetSnapshot(env, companyUnits(tree, unitId));
      if (budget.paused) {
        return json(
          { error: AI_BUDGET_PAUSED_MESSAGE, code: "ai_budget_paused", resetsAt: budget.resetsAt },
          429,
        );
      }
    }

    const level: AiLevel = cfg.level;
    const ctx = await buildAgentContext(env, tree, email, access, unitId, input.currentPath || "/");
    const runId = crypto.randomUUID();
    await startRun(env, { id: runId, emailNorm, unitId, model, level });

    const response = await runAgentLoop({
      ctx,
      level,
      model,
      runId,
      messages: input.messages,
      targetModules,
    });
    return json(response);
  });

  app.post("/api/ai/chat/stream", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const emailNorm = normaliseEmail(email);
    if ((await runsInLastHour(env, emailNorm)) >= HOURLY_LIMIT) {
      throw new InvoiceError("You have reached the hourly Centra AI limit. Please try again shortly.", 429);
    }

    const input = await valid(request, AiChatRequest);
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const cfg = await aiConfigFor(env, tree, unitId);
    const targetModules = detectTargetModules(input.messages, input.currentPath || "/");
    const model = selectModelForTurn(env, input.messages, targetModules, cfg.level);

    if (!cfg.enabled || cfg.level === "off") {
      const disabled: AiChatResponse = {
        reply: "Centra AI is currently disabled by your administrator.",
        toolTrace: [],
        model,
        enabled: false,
      };
      return createAiStreamResponse(async (emit) => {
        emit({ event: "delta", data: { text: disabled.reply } });
        emit({ event: "done", data: disabled });
      });
    }

    if (env.AI) {
      const budget = await getAiBudgetSnapshot(env, companyUnits(tree, unitId));
      if (budget.paused) {
        return createAiStreamResponse(async (emit) => {
          emit({
            event: "error",
            data: {
              error: AI_BUDGET_PAUSED_MESSAGE,
              code: "ai_budget_paused",
              status: 429,
              resetsAt: budget.resetsAt,
            },
          });
        });
      }
    }

    const level: AiLevel = cfg.level;
    const ctx = await buildAgentContext(env, tree, email, access, unitId, input.currentPath || "/");
    const runId = crypto.randomUUID();
    await startRun(env, { id: runId, emailNorm, unitId, model, level });

    return createAiStreamResponse(async (emit) => {
      await runAgentLoop({
        ctx,
        level,
        model,
        runId,
        messages: input.messages,
        targetModules,
        onEvent: emit,
      });
    });
  });

  /** Which step-up methods (TOTP / passkey) the signed-in person has configured. */
  app.get("/api/ai/step-up/methods", async (c) => {
    const { env, email } = c.get("ctx");
    const methods = await availableStepUpMethods(env, email);
    return json({ methods });
  });

  /** Generates a fresh WebAuthn authentication challenge for inline passkey step-up confirmation. */
  app.post("/api/ai/step-up/passkey/options", async (c) => {
    const { env, email, request } = c.get("ctx");
    const { passkeys } = await listPasskeys(env, email);
    if (!passkeys.length) {
      throw new InvoiceError("No passkey is configured on your account. Add one under Profile first.", 400);
    }
    return json(await loginOptions(env, request));
  });

  app.post("/api/ai/proposals/:id/confirm", async (c) => {
    const { env, tree, email, access, request } = c.get("ctx");
    const input = await valid(request, AiConfirmRequest).catch(
      () => ({}) as { unitId?: string; totpCode?: string; passkey?: { challengeId: string; response: Record<string, unknown> } },
    );
    const unitId = resolveUnitId(tree, access, input.unitId, c.req.header("X-Unit"));
    const cfg = await aiConfigFor(env, tree, unitId);
    if (!cfg.enabled || cfg.level === "off") {
      throw new InvoiceError("Centra AI is currently disabled by your administrator", 403);
    }
    // Built fresh: the person's access is read again at the moment they confirm.
    const ctx = await buildAgentContext(env, tree, email, access, unitId, "/");
    try {
      const resp: AiConfirmResponse = await confirmProposal(ctx, cfg.level, c.req.param("id"), {
        proof: { totpCode: input.totpCode, passkey: input.passkey },
        request,
      });
      return json(resp, resp.ok ? 201 : 200);
    } catch (err) {
      if (err instanceof ProposalError) {
        return json(err.toJSON(), err.status);
      }
      throw err;
    }
  });

  app.post("/api/ai/proposals/:id/decline", async (c) => {
    const { env, email } = c.get("ctx");
    await declineProposal(env, c.req.param("id"), normaliseEmail(email));
    return json({ ok: true });
  });

  /** Admin-only view of global & company AI Neuron/USD spend against the configured ceiling. */
  app.get("/api/ai/budget", async (c) => {
    const { env, tree, access } = c.get("ctx");
    const unitId = resolveUnitId(tree, access, c.req.query("unitId"), c.req.header("X-Unit"));
    const legalId = tree.legalUnit(unitId).id;
    if (!isAnyAdmin(access, tree, legalId)) {
      throw new InvoiceError("Only administrators can view Centra AI spend and budget limits", 403);
    }
    return json(await getAiBudgetSnapshot(env, companyUnits(tree, unitId)));
  });

  /** The AI run log: a person sees their own runs, an Admin sees the company's. Metadata only. */
  app.get("/api/ai/runs", async (c) => {
    const { env, tree, email, access } = c.get("ctx");
    const unitId = resolveUnitId(tree, access, c.req.query("unitId"), c.req.header("X-Unit"));
    const emailNorm = normaliseEmail(email);
    const legalId = tree.legalUnit(unitId).id;
    const company = c.req.query("scope") === "company";
    if (company && !isAnyAdmin(access, tree, legalId)) {
      throw new InvoiceError("Only administrators can see the company's AI runs", 403);
    }
    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 30, 1), 100);
    const { results } = company
      ? await env.DB.prepare(
          "SELECT r.id, r.email_norm, r.unit_id, r.model, r.started_at, r.outcome, u.name FROM ai_runs r LEFT JOIN users u ON u.email_norm = r.email_norm WHERE r.unit_id IN (" +
            tree.subtree(legalId).map(() => "?").join(",") +
            ") ORDER BY r.started_at DESC LIMIT ?",
        )
          .bind(...tree.subtree(legalId).map((u) => u.id), limit)
          .all<{
            id: string;
            email_norm: string;
            unit_id: string;
            model: string;
            started_at: string;
            outcome: string;
            name: string | null;
          }>()
      : await env.DB.prepare(
          "SELECT r.id, r.email_norm, r.unit_id, r.model, r.started_at, r.outcome, u.name FROM ai_runs r LEFT JOIN users u ON u.email_norm = r.email_norm WHERE r.email_norm = ? ORDER BY r.started_at DESC LIMIT ?",
        )
          .bind(emailNorm, limit)
          .all<{
            id: string;
            email_norm: string;
            unit_id: string;
            model: string;
            started_at: string;
            outcome: string;
            name: string | null;
          }>();
    const ids = results.map((r) => r.id);
    const calls = ids.length
      ? (
          await env.DB.prepare(
            `SELECT run_id, tool, tier, allowed, ok, reason, rows FROM ai_tool_calls WHERE run_id IN (${ids.map(() => "?").join(",")}) ORDER BY step`,
          )
            .bind(...ids)
            .all<{
              run_id: string;
              tool: string;
              tier: string;
              allowed: number;
              ok: number;
              reason: string;
              rows: number | null;
            }>()
        ).results
      : [];
    const props = await proposalsForRuns(env, ids);
    const budget = company ? await getAiBudgetSnapshot(env, companyUnits(tree, unitId)) : undefined;
    const body: AiRunList & { budget?: Awaited<ReturnType<typeof getAiBudgetSnapshot>> } = {
      scope: company ? "company" : "mine",
      runs: results.map((r) => ({
        id: r.id,
        at: r.started_at,
        person: r.email_norm,
        personName: r.name || "",
        unitName: tree.byId.has(r.unit_id) ? tree.get(r.unit_id).name : "",
        model: r.model,
        outcome: r.outcome,
        tools: calls
          .filter((x) => x.run_id === r.id)
          .map((x) => ({
            tool: x.tool,
            tier: x.tier,
            allowed: Boolean(x.allowed),
            ok: Boolean(x.ok),
            ...(x.reason ? { reason: x.reason } : {}),
            rows: x.rows,
          })),
        proposals: props.get(r.id) ?? [],
      })),
      ...(budget ? { budget } : {}),
    };
    return json(body);
  });
}

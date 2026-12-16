// The AI run log & spend ceiling: who asked, which tools the agent used, what was refused, and
// token/Neuron usage against the group's monthly USD budget and daily Neuron ceiling. Metadata only
// (decision 7): no prompts, no replies. Arguments are stored redacted. Written under the person's
// email, kept 12 months. The agent has no tool that reads or writes these tables.
import type { Env } from "../env";
import { nowIso } from "../http";

export const USD_PER_1K_NEURONS = 0.011;
export const DEFAULT_MONTHLY_BUDGET_USD = 5;
export const DEFAULT_COMPANY_DAILY_RUN_LIMIT = 200;
export const AI_BUDGET_PAUSED_MESSAGE =
  "Centra AI is paused until tomorrow because today's usage limit has been reached. You can still use the help guides and pages directly.";

export interface AiRunUsage {
  tokensIn: number;
  tokensOut: number;
  neurons: number;
}

export interface AiBudgetConfig {
  monthlyBudgetUsd: number;
  monthlyNeuronLimit: number;
  dailyNeuronLimit: number;
  companyDailyNeuronLimit: number;
  companyDailyRunLimit: number;
}

export type AiBudgetPauseReason =
  | "global_daily_limit"
  | "global_monthly_limit"
  | "company_daily_limit"
  | null;

export interface AiBudgetSnapshot extends AiBudgetConfig {
  paused: boolean;
  pauseReason: AiBudgetPauseReason;
  resetsAt: string;
  today: {
    neurons: number;
    tokensIn: number;
    tokensOut: number;
    runs: number;
    estimatedUsd: number;
  };
  month: {
    neurons: number;
    tokensIn: number;
    tokensOut: number;
    runs: number;
    estimatedUsd: number;
  };
  companyToday: {
    unitId: string | null;
    neurons: number;
    runs: number;
  };
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Resolves the group monthly USD budget, daily Neuron ceiling, and per-company daily caps. */
export function aiBudgetConfig(env: Env): AiBudgetConfig {
  const monthlyBudgetUsd = parsePositiveNumber(env.AI_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD);
  const monthlyNeuronLimit = Math.max(1, Math.floor((monthlyBudgetUsd / USD_PER_1K_NEURONS) * 1000));
  const defaultDailyNeurons = Math.max(1, Math.floor(monthlyNeuronLimit / 30));
  const dailyNeuronLimit = parsePositiveInt(env.AI_DAILY_NEURON_LIMIT, defaultDailyNeurons);
  const companyDailyNeuronLimit = parsePositiveInt(env.AI_COMPANY_DAILY_NEURON_LIMIT, dailyNeuronLimit);
  const companyDailyRunLimit = parsePositiveInt(env.AI_COMPANY_DAILY_RUN_LIMIT, DEFAULT_COMPANY_DAILY_RUN_LIMIT);
  return {
    monthlyBudgetUsd,
    monthlyNeuronLimit,
    dailyNeuronLimit,
    companyDailyNeuronLimit,
    companyDailyRunLimit,
  };
}

export function utcDayStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

export function nextUtcMidnightIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

export function utcMonthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

/** Conservative Neuron estimate for Workers AI Llama-class models (~25/1k input, ~77/1k output). */
export function estimateNeurons(tokensIn: number, tokensOut: number): number {
  if (tokensIn <= 0 && tokensOut <= 0) return 0;
  return Math.max(1, Math.ceil(tokensIn * 0.025 + tokensOut * 0.077));
}

/** Extracts token usage from a Workers AI response, falling back to a ~4 chars/token estimate. */
export function extractTokenUsage(out: unknown, inputChars: number, outputChars: number): AiRunUsage {
  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  if (out && typeof out === "object") {
    const usage = (out as { usage?: unknown }).usage;
    if (usage && typeof usage === "object") {
      const u = usage as Record<string, unknown>;
      const pi = Number(u.prompt_tokens ?? u.input_tokens);
      const po = Number(u.completion_tokens ?? u.output_tokens);
      if (Number.isFinite(pi) && pi >= 0) tokensIn = Math.floor(pi);
      if (Number.isFinite(po) && po >= 0) tokensOut = Math.floor(po);
    }
  }
  const resolvedIn = tokensIn ?? Math.max(1, Math.ceil(inputChars / 4));
  const resolvedOut = tokensOut ?? Math.max(1, Math.ceil(outputChars / 4));
  return {
    tokensIn: resolvedIn,
    tokensOut: resolvedOut,
    neurons: estimateNeurons(resolvedIn, resolvedOut),
  };
}

const neuronsToUsd = (neurons: number) => Math.round((neurons / 1000) * USD_PER_1K_NEURONS * 10000) / 10000;

/** Computes current UTC daily & monthly usage vs ceiling directly from D1 (`ai_runs`). */
export async function getAiBudgetSnapshot(
  env: Env,
  company?: { legalId: string; unitIds: string[] },
  now = new Date(),
): Promise<AiBudgetSnapshot> {
  const cfg = aiBudgetConfig(env);
  const dayStart = utcDayStartIso(now);
  const monthStart = utcMonthStartIso(now);
  const resetsAt = nextUtcMidnightIso(now);

  interface AggRow {
    neurons: number | null;
    tokens_in: number | null;
    tokens_out: number | null;
    runs: number | null;
  }

  const [todayRow, monthRow, companyRow] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(SUM(neurons), 0) AS neurons,
              COALESCE(SUM(tokens_in), 0) AS tokens_in,
              COALESCE(SUM(tokens_out), 0) AS tokens_out,
              COUNT(*) AS runs
         FROM ai_runs
        WHERE started_at >= ? AND outcome NOT IN ('fallback', 'budget_paused')`,
    )
      .bind(dayStart)
      .first<AggRow>(),
    env.DB.prepare(
      `SELECT COALESCE(SUM(neurons), 0) AS neurons,
              COALESCE(SUM(tokens_in), 0) AS tokens_in,
              COALESCE(SUM(tokens_out), 0) AS tokens_out,
              COUNT(*) AS runs
         FROM ai_runs
        WHERE started_at >= ? AND outcome NOT IN ('fallback', 'budget_paused')`,
    )
      .bind(monthStart)
      .first<AggRow>(),
    company?.unitIds.length
      ? env.DB.prepare(
          `SELECT COALESCE(SUM(neurons), 0) AS neurons,
                  COUNT(*) AS runs
             FROM ai_runs
            WHERE unit_id IN (${company.unitIds.map(() => "?").join(",")})
              AND started_at >= ?
              AND outcome NOT IN ('fallback', 'budget_paused')`,
        )
          .bind(...company.unitIds, dayStart)
          .first<{ neurons: number | null; runs: number | null }>()
      : Promise.resolve(null),
  ]);

  const todayNeurons = Number(todayRow?.neurons ?? 0);
  const monthNeurons = Number(monthRow?.neurons ?? 0);
  const companyNeurons = Number(companyRow?.neurons ?? 0);
  const companyRuns = Number(companyRow?.runs ?? 0);

  let pauseReason: AiBudgetPauseReason = null;
  if (monthNeurons >= cfg.monthlyNeuronLimit) {
    pauseReason = "global_monthly_limit";
  } else if (todayNeurons >= cfg.dailyNeuronLimit) {
    pauseReason = "global_daily_limit";
  } else if (
    company?.unitIds.length &&
    (companyNeurons >= cfg.companyDailyNeuronLimit || companyRuns >= cfg.companyDailyRunLimit)
  ) {
    pauseReason = "company_daily_limit";
  }

  return {
    ...cfg,
    paused: pauseReason !== null,
    pauseReason,
    resetsAt,
    today: {
      neurons: todayNeurons,
      tokensIn: Number(todayRow?.tokens_in ?? 0),
      tokensOut: Number(todayRow?.tokens_out ?? 0),
      runs: Number(todayRow?.runs ?? 0),
      estimatedUsd: neuronsToUsd(todayNeurons),
    },
    month: {
      neurons: monthNeurons,
      tokensIn: Number(monthRow?.tokens_in ?? 0),
      tokensOut: Number(monthRow?.tokens_out ?? 0),
      runs: Number(monthRow?.runs ?? 0),
      estimatedUsd: neuronsToUsd(monthNeurons),
    },
    companyToday: {
      unitId: company?.legalId ?? null,
      neurons: companyNeurons,
      runs: companyRuns,
    },
  };
}

/** Keep the shape of the arguments and short plain words (statuses, flags). Drop everything else. */
export function redactArgs(args: Record<string, unknown>): string {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args).slice(0, 12)) {
    if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "number") out[k] = "#";
    else if (typeof v === "string")
      out[k] = /^[A-Za-z_]{1,14}$/.test(v) && /^(status|mineOnly|lowStockOnly)$/.test(k) ? v : `len:${v.length}`;
    else out[k] = typeof v;
  }
  return JSON.stringify(out);
}

export async function startRun(
  env: Env,
  run: { id: string; emailNorm: string; unitId: string; model: string; level: string },
): Promise<void> {
  await env.DB.prepare("INSERT INTO ai_runs (id, email_norm, unit_id, model, level, started_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(run.id, run.emailNorm, run.unitId, run.model, run.level, nowIso())
    .run()
    .catch((e) => console.error("ai run log failed", e));
}

export async function logToolCall(
  env: Env,
  call: {
    runId: string;
    step: number;
    tool: string;
    tier: string;
    allowed: boolean;
    ok: boolean;
    reason?: string;
    args: Record<string, unknown>;
    rows: number | null;
    ms: number;
  },
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO ai_tool_calls (id, run_id, step, tool, tier, allowed, ok, reason, args, rows, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      call.runId,
      call.step,
      call.tool.slice(0, 60),
      call.tier,
      call.allowed ? 1 : 0,
      call.ok ? 1 : 0,
      (call.reason ?? "").slice(0, 120),
      redactArgs(call.args),
      call.rows,
      call.ms,
    )
    .run()
    .catch((e) => console.error("ai tool log failed", e));
}

export async function finishRun(
  env: Env,
  runId: string,
  outcome: string,
  steps: number,
  ms: number,
  usage?: AiRunUsage,
): Promise<void> {
  await env.DB.prepare(
    "UPDATE ai_runs SET outcome = ?, steps = ?, ms = ?, tokens_in = ?, tokens_out = ?, neurons = ? WHERE id = ?",
  )
    .bind(outcome, steps, ms, usage?.tokensIn ?? 0, usage?.tokensOut ?? 0, usage?.neurons ?? 0, runId)
    .run()
    .catch((e) => console.error("ai run log failed", e));
}

/** Chat requests by this person in the last hour: the limit holds across Worker instances. */
export async function runsInLastHour(env: Env, emailNorm: string): Promise<number> {
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM ai_runs WHERE email_norm = ? AND started_at > ?")
    .bind(emailNorm, since)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

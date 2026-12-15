// The AI run log: who asked, which tools the agent used, what was refused. Metadata only
// (decision 7): no prompts, no replies. Arguments are stored redacted. Written under the person's
// email, kept 12 months. The agent has no tool that reads or writes these tables.
import type { Env } from "../env";
import { nowIso } from "../http";

/** Keep the shape of the arguments and short plain words (statuses, flags). Drop everything else. */
export function redactArgs(args: Record<string, unknown>): string {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args).slice(0, 12)) {
    if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "number") out[k] = "#";
    else if (typeof v === "string") out[k] = /^[A-Za-z_]{1,14}$/.test(v) && /^(status|mineOnly|lowStockOnly)$/.test(k) ? v : `len:${v.length}`;
    else out[k] = typeof v;
  }
  return JSON.stringify(out);
}

export async function startRun(env: Env, run: { id: string; emailNorm: string; unitId: string; model: string; level: string }): Promise<void> {
  await env.DB.prepare("INSERT INTO ai_runs (id, email_norm, unit_id, model, level, started_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(run.id, run.emailNorm, run.unitId, run.model, run.level, nowIso())
    .run()
    .catch((e) => console.error("ai run log failed", e));
}

export async function logToolCall(
  env: Env,
  call: { runId: string; step: number; tool: string; tier: string; allowed: boolean; ok: boolean; reason?: string; args: Record<string, unknown>; rows: number | null; ms: number },
): Promise<void> {
  await env.DB.prepare("INSERT INTO ai_tool_calls (id, run_id, step, tool, tier, allowed, ok, reason, args, rows, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), call.runId, call.step, call.tool.slice(0, 60), call.tier, call.allowed ? 1 : 0, call.ok ? 1 : 0, (call.reason ?? "").slice(0, 120), redactArgs(call.args), call.rows, call.ms)
    .run()
    .catch((e) => console.error("ai tool log failed", e));
}

export async function finishRun(env: Env, runId: string, outcome: string, steps: number, ms: number): Promise<void> {
  await env.DB.prepare("UPDATE ai_runs SET outcome = ?, steps = ?, ms = ? WHERE id = ?")
    .bind(outcome, steps, ms, runId)
    .run()
    .catch((e) => console.error("ai run log failed", e));
}

/** Chat requests by this person in the last hour: the limit holds across Worker instances. */
export async function runsInLastHour(env: Env, emailNorm: string): Promise<number> {
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM ai_runs WHERE email_norm = ? AND started_at > ?").bind(emailNorm, since).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

import { SIGN_IN_RETENTION_MONTHS, type Env } from "./env";

/** Daily: drop sign-in records older than 6 months, expired sessions, and day-old login codes. */
export async function cleanup(env: Env, now = new Date()): Promise<{ signIns: number; sessions: number; codes: number; drafts: number }> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SIGN_IN_RETENTION_MONTHS);
  // Invoice ticket drafts nobody has touched for 30 days, with no files attached, are abandoned.
  const stale = new Date(now.getTime() - 30 * 86400_000).toISOString();
  // Centra AI run metadata is kept 12 months (owner decision 2026-12-15), then removed.
  const aiCutoff = new Date(now);
  aiCutoff.setUTCMonth(aiCutoff.getUTCMonth() - 12);
  const aiOld = aiCutoff.toISOString();
  const [a, b, d, e] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_ins WHERE at < ?").bind(cutoff.toISOString()),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now.toISOString()),
    env.DB.prepare("DELETE FROM login_codes WHERE created_at < ?").bind(new Date(now.getTime() - 86400_000).toISOString()),
    env.DB.prepare("DELETE FROM invoice_requests WHERE status = 'draft' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.record_kind = 'request' AND a.record_id = invoice_requests.id)").bind(stale),
    env.DB.prepare("DELETE FROM ai_tool_calls WHERE run_id IN (SELECT id FROM ai_runs WHERE started_at < ?)").bind(aiOld),
    env.DB.prepare("DELETE FROM ai_proposals WHERE created_at < ?").bind(aiOld),
    env.DB.prepare("DELETE FROM ai_runs WHERE started_at < ?").bind(aiOld),
  ]);
  await env.DB.prepare("DELETE FROM totp_attempts WHERE at < ?").bind(new Date(now.getTime() - 86400_000).toISOString()).run();
  return { signIns: a.meta.changes ?? 0, sessions: b.meta.changes ?? 0, codes: d.meta.changes ?? 0, drafts: e.meta.changes ?? 0 };
}

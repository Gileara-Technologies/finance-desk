import { SIGN_IN_RETENTION_MONTHS, type Env } from "./env";

/** Daily: drop sign-in records older than 6 months, expired sessions, and day-old login codes. */
export async function cleanup(env: Env, now = new Date()): Promise<{ signIns: number; sessions: number; codes: number; drafts: number }> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SIGN_IN_RETENTION_MONTHS);
  // Invoice ticket drafts nobody has touched for 30 days, with no files attached, are abandoned.
  const stale = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const [a, b, d, e] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_ins WHERE at < ?").bind(cutoff.toISOString()),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now.toISOString()),
    env.DB.prepare("DELETE FROM login_codes WHERE created_at < ?").bind(new Date(now.getTime() - 86400_000).toISOString()),
    env.DB.prepare("DELETE FROM invoice_requests WHERE status = 'draft' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.record_kind = 'request' AND a.record_id = invoice_requests.id)").bind(stale),
  ]);
  return { signIns: a.meta.changes ?? 0, sessions: b.meta.changes ?? 0, codes: d.meta.changes ?? 0, drafts: e.meta.changes ?? 0 };
}

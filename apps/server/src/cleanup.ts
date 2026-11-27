import { SIGN_IN_RETENTION_MONTHS, type Env } from "./env";

/** Daily: drop sign-in records older than 6 months, expired sessions, and day-old login codes. */
export async function cleanup(env: Env, now = new Date()): Promise<{ signIns: number; sessions: number; codes: number }> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SIGN_IN_RETENTION_MONTHS);
  const [a, b, d] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_ins WHERE at < ?").bind(cutoff.toISOString()),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now.toISOString()),
    env.DB.prepare("DELETE FROM login_codes WHERE created_at < ?").bind(new Date(now.getTime() - 86400_000).toISOString()),
  ]);
  return { signIns: a.meta.changes ?? 0, sessions: b.meta.changes ?? 0, codes: d.meta.changes ?? 0 };
}

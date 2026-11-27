import { SIGN_IN_RETENTION_MONTHS, type Env } from "./env";

/** Daily: drop sign-in records older than 6 months and expired sessions. */
export async function cleanup(env: Env, now = new Date()): Promise<{ signIns: number; sessions: number }> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SIGN_IN_RETENTION_MONTHS);
  const [a, b] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_ins WHERE at < ?").bind(cutoff.toISOString()),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now.toISOString()),
  ]);
  return { signIns: a.meta.changes ?? 0, sessions: b.meta.changes ?? 0 };
}

// Sessions you can see and end: each sign-in is a session on one device, valid for 12 hours.
// A person sees their own and can end any of them; an admin can end every session of someone
// who has a role on a unit they administer (a lost phone, someone leaving).
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { atLeast, type Role } from "./units";

interface Row {
  token_hash: string;
  created_at: string;
  expires_at: string;
  kind: string;
  agent: string;
  app_version: string;
  last_seen_at: string | null;
}

/** Sessions are stored under the address as typed at sign-in; match them however it was written. */
async function addressesOf(env: Env, email: string): Promise<string[]> {
  const norm = normaliseEmail(email);
  const { results } = await env.DB.prepare("SELECT DISTINCT email FROM sessions WHERE expires_at > ?").bind(new Date().toISOString()).all<{ email: string }>();
  return results.map((r) => r.email).filter((e) => normaliseEmail(e) === norm);
}

export async function listSessions(env: Env, email: string, currentId = "") {
  const emails = await addressesOf(env, email);
  if (!emails.length) return { sessions: [] };
  const { results } = await env.DB.prepare(
    `SELECT token_hash, created_at, expires_at, kind, agent, app_version, last_seen_at FROM sessions WHERE expires_at > ? AND email IN (${emails.map(() => "?").join(",")}) ORDER BY COALESCE(last_seen_at, created_at) DESC`,
  )
    .bind(new Date().toISOString(), ...emails)
    .all<Row>();
  return {
    sessions: results.map((r) => ({
      id: r.token_hash.slice(0, 16),
      device: r.agent || (r.kind === "web" ? "A browser" : r.kind === "desktop" ? "Centra desktop app" : "Signed in before devices were recorded"),
      kind: r.kind || "unknown",
      appVersion: r.app_version,
      signedInAt: r.created_at,
      lastSeenAt: r.last_seen_at || r.created_at,
      expiresAt: r.expires_at,
      current: r.token_hash.slice(0, 16) === currentId,
    })),
  };
}

/** End one of my sessions, or with id "others" every one except this one. */
export async function endMine(env: Env, email: string, id: string, currentId: string) {
  const emails = await addressesOf(env, email);
  if (!emails.length) throw new InvoiceError("No such session", 404);
  const marks = emails.map(() => "?").join(",");
  if (id === "others") {
    const r = await env.DB.prepare(`DELETE FROM sessions WHERE email IN (${marks}) AND substr(token_hash, 1, 16) <> ?`).bind(...emails, currentId).run();
    return { ended: r.meta.changes || 0 };
  }
  if (!/^[0-9a-f]{16}$/.test(id)) throw new InvoiceError("No such session", 404);
  const r = await env.DB.prepare(`DELETE FROM sessions WHERE email IN (${marks}) AND substr(token_hash, 1, 16) = ?`).bind(...emails, id).run();
  if (!r.meta.changes) throw new InvoiceError("No such session", 404);
  return { ended: 1, signedOut: id === currentId };
}

/** An admin may manage the sessions of someone with a role on a unit they administer. */
async function mayManage(env: Env, access: Map<string, Role>, email: string): Promise<boolean> {
  const { results } = await env.DB.prepare("SELECT entity_id FROM memberships WHERE email_norm = ?").bind(normaliseEmail(email)).all<{ entity_id: string }>();
  return results.some((m) => atLeast(access.get(m.entity_id), "admin"));
}

export async function sessionsOfPerson(env: Env, access: Map<string, Role>, email: string) {
  if (!(await mayManage(env, access, email))) throw new InvoiceError("That person is not on a unit you administer", 404);
  return listSessions(env, email);
}

export async function endAllOfPerson(env: Env, access: Map<string, Role>, callerEmail: string, email: string) {
  if (normaliseEmail(email) === normaliseEmail(callerEmail)) throw new InvoiceError("To end your own sessions, use Profile", 409);
  if (!(await mayManage(env, access, email))) throw new InvoiceError("That person is not on a unit you administer", 404);
  const emails = await addressesOf(env, email);
  if (!emails.length) return { ended: 0 };
  const r = await env.DB.prepare(`DELETE FROM sessions WHERE email IN (${emails.map(() => "?").join(",")})`).bind(...emails).run();
  return { ended: r.meta.changes || 0 };
}

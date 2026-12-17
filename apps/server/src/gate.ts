// The front door for signed-in requests: in one database trip, the session, whether its person
// is still on the approved list, the group's units, and the person's roles (their own and any
// they borrow as a stand-in today). Before this, those were five or six trips one after another,
// paid by every screen. The checks are the same ones sessionOf and accessFor make.
import { isoToday, normaliseEmail } from "@finance-desk/core";
import { approvedAddress, sessionHash, type Session } from "./auth";
import { BORROWED_SQL, capBorrowed } from "./controls";
import type { Env } from "./env";
import { SENSITIVE_SQL, idleLapsed, idleTooLong, owedFrom, passkeyOwed } from "./security";
import { OWN_ROLES_SQL, Tree, UNITS_SQL, accessFor, accessFrom, type Role } from "./units";

export interface Gate {
  session: Session;
  tree: Tree;
  access: Map<string, Role>;
  /** Bookkeeping writes (when the session was last used) to run after the answer has gone. */
  afterwards: (() => Promise<unknown>) | null;
  /** Set when the person's role needs a passkey and this session was not started with one: "enroll" (add one) or "signin" (use it). */
  passkeyOwed: "enroll" | "signin" | null;
}

interface SessionRow {
  email: string;
  email_norm: string | null;
  expires_at: string;
  last_seen_at: string | null;
  method: string;
  /** 1 when the person's role needs a passkey, and whether they have one (only filled in once the session has its address). */
  sensitive: number | null;
  has_passkey: number | null;
  /** The person's address when they are active and still have a role somewhere; else null. */
  approved: string | null;
}

type Membership = { entity_id: string; role: Role };

/** The person this session belongs to, as SQL, for the batch below. */
const WHO = (param: string) => `(SELECT email_norm FROM sessions WHERE token_hash = ${param})`;

/** The signed-in person with their units and roles, or null when the request is not signed in. */
export async function signedIn(request: Request, env: Env, today = isoToday()): Promise<Gate | null> {
  const hash = await sessionHash(request);
  if (!hash) return null;
  const [sessions, units, own, borrowed] = await env.DB.batch([
    env.DB.prepare(
      `SELECT s.email, s.email_norm, s.expires_at, s.last_seen_at, s.method, u.email AS approved,
              CASE WHEN s.email_norm IS NULL THEN NULL ELSE ${SENSITIVE_SQL("s.email_norm")} END AS sensitive,
              CASE WHEN s.email_norm IS NULL THEN NULL ELSE EXISTS (SELECT 1 FROM passkeys k WHERE k.email_norm = s.email_norm) END AS has_passkey
         FROM sessions s
         LEFT JOIN users u ON u.email_norm = s.email_norm AND u.active = 1
              AND EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm)
        WHERE s.token_hash = ?1`,
    ).bind(hash),
    env.DB.prepare(UNITS_SQL),
    env.DB.prepare(OWN_ROLES_SQL(WHO("?1"))).bind(hash),
    env.DB.prepare(BORROWED_SQL(WHO("?2"))).bind(today, hash),
  ]);
  const row = sessions.results[0] as SessionRow | undefined;
  if (!row || row.expires_at <= new Date().toISOString()) return null;
  const tree = Tree.fromRows(units.results as Parameters<typeof Tree.fromRows>[0]);
  const writes: D1PreparedStatement[] = [];
  let access: Map<string, Role>;
  let owed: Gate["passkeyOwed"];
  if (row.email_norm) {
    // Removing someone from the list ends their access at once.
    if (!row.approved) return null;
    // A role that must use a passkey is signed out sooner when the session sits unused.
    if (row.sensitive && idleTooLong(row.last_seen_at)) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
      return null;
    }
    owed = owedFrom(env, row.method, Boolean(row.sensitive), Boolean(row.has_passkey));
    access = accessFrom(tree, [...(own.results as Membership[]), ...capBorrowed(borrowed.results as Membership[])]);
  } else {
    // A session started before sessions kept the address: the old checks this once, then fill it in.
    if (!(await approvedAddress(env, row.email))) return null;
    if (await idleLapsed(env, normaliseEmail(row.email), row.last_seen_at)) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
      return null;
    }
    owed = await passkeyOwed(env, normaliseEmail(row.email), row.method);
    access = await accessFor(env, tree, row.email);
    writes.push(env.DB.prepare("UPDATE sessions SET email_norm = ? WHERE token_hash = ?").bind(normaliseEmail(row.email), hash));
  }
  // When it was last used, at most every five minutes, so the list of sessions is honest.
  const now = Date.now();
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > 300_000) {
    writes.push(env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").bind(new Date(now).toISOString(), hash));
  }
  return {
    session: { email: row.email, id: hash.slice(0, 16), expiresAt: row.expires_at },
    tree,
    access,
    afterwards: writes.length ? () => env.DB.batch(writes) : null,
    passkeyOwed: owed,
  };
}

// Security options (docs/SECURITY-OPTIONS.md, Release E).
//
// 1. Roles that must sign in with a passkey: an Admin, a Finance, HR or Procurement team member, or
//    the Developer. A session started by an emailed or authenticator code is held to the passkey
//    screen until they have one; someone who has a passkey and uses a code is turned back.
// 2. A shorter idle limit for those roles (SENSITIVE_IDLE_HOURS) than the 12-hour session for others.
// 4. Alerts, to the person affected and their admins, for a new device, a role change, a bank or
//    MoMo detail change and repeated wrong codes. Sent at once, whatever the person's notice choices.
import { normaliseEmail } from "@finance-desk/core";
import { SENSITIVE_IDLE_HOURS, type Env } from "./env";
import { notify } from "./notify";
import { Tree, roleUnitsOf } from "./units";

/** How a session was started. "dev" is local development only, where there is no passkey to use. */
export type SignInMethod = "code" | "totp" | "passkey" | "dev";

/** The setting that switches the passkey rule off in an emergency (PASSKEY_REQUIRED = "0"). */
export const passkeysRequired = (env: Env) => env.PASSKEY_REQUIRED !== "0";

/** As SQL, for a query that already has the person (a bound parameter or a column): true when the role needs the stronger sign-in. */
export const SENSITIVE_SQL = (who: string) =>
  `(EXISTS (SELECT 1 FROM access_roles WHERE email_norm = ${who} AND (role = 'admin' OR finance_team = 1 OR hr_team = 1 OR procurement_team = 1))
    OR EXISTS (SELECT 1 FROM memberships WHERE email_norm = ${who} AND role IN ('admin', 'finance'))
    OR EXISTS (SELECT 1 FROM module_roles WHERE email_norm = ${who} AND ((module = 'hr' AND role IN ('officer', 'admin')) OR (module = 'procurement' AND role IN ('buyer', 'admin'))))
    OR EXISTS (SELECT 1 FROM users WHERE email_norm = ${who} AND developer = 1 AND active = 1))`;

/** Whether this person holds a role that needs the stronger sign-in. */
export async function isSensitive(env: Env, norm: string): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT ${SENSITIVE_SQL("?1")} AS s`).bind(norm).first<{ s: number }>();
  return Boolean(row?.s);
}

/** What a session owes, given what is already known about its person (the gate reads these in its one trip). */
export function owedFrom(env: Env, method: string, sensitive: boolean, hasPasskey: boolean): "enroll" | "signin" | null {
  if (!passkeysRequired(env) || method === "passkey" || method === "dev" || !sensitive) return null;
  return hasPasskey ? "signin" : "enroll";
}

/** Whether the session has sat unused past the shorter limit for sensitive roles. */
export function idleTooLong(lastSeenAt: string | null, now = Date.now()): boolean {
  return Boolean(lastSeenAt) && now - Date.parse(lastSeenAt as string) > SENSITIVE_IDLE_HOURS * 3600_000;
}

async function hasPasskey(env: Env, norm: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM passkeys WHERE email_norm = ? LIMIT 1").bind(norm).first());
}

/**
 * What a session still owes the passkey rule: "enroll" (no passkey yet: add one), "signin" (has one:
 * sign in with it), or null (nothing, or the rule does not apply).
 */
export async function passkeyOwed(env: Env, norm: string, method: string): Promise<"enroll" | "signin" | null> {
  if (!passkeysRequired(env) || method === "passkey" || method === "dev") return null;
  if (!(await isSensitive(env, norm))) return null;
  return owedFrom(env, method, true, await hasPasskey(env, norm));
}

/** Whether a session unused for this long has lapsed under the shorter limit that sensitive roles have. */
export async function idleLapsed(env: Env, norm: string, lastSeenAt: string | null, now = Date.now()): Promise<boolean> {
  return idleTooLong(lastSeenAt, now) && (await isSensitive(env, norm));
}

/** The pages a session held to the passkey screen may still use: adding a passkey, and nothing else. */
export function allowedBeforePasskey(path: string): boolean {
  return path === "/api/me/passkeys" || path === "/api/me/passkeys/options";
}

/** Admins of every company or unit the person has a role on (a role covers the units beneath it). */
async function adminsAround(env: Env, tree: Tree, email: string): Promise<string[]> {
  const out = new Set<string>();
  for (const unitId of await roleUnitsOf(env, email)) {
    if (!tree.byId.has(unitId)) continue;
    const chain = tree.chain(unitId).map((u) => u.id);
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE m.entity_id IN (${chain.map(() => "?").join(",")}) AND m.role = 'admin' AND u.active = 1`,
    )
      .bind(...chain)
      .all<{ email: string }>();
    for (const r of results) out.add(r.email);
  }
  return [...out];
}

export interface SecurityAlert {
  /** The person the event is about. */
  email: string;
  title: string;
  body?: string;
  /** Tell the person too (default). Off when they already heard some other way. */
  includePerson?: boolean;
  /** A unit whose admins should also hear, for events about a unit rather than a person. */
  unitId?: string | null;
}

/**
 * Tell the person affected and their admins. The same alert is not sent twice in an hour, a
 * failure never stops the action that raised it, and the email goes at once.
 */
export async function alertSecurity(env: Env, alert: SecurityAlert, tree?: Tree): Promise<void> {
  try {
    const t = tree ?? (await Tree.load(env));
    const admins = new Set(await adminsAround(env, t, alert.email));
    if (alert.unitId && t.byId.has(alert.unitId)) {
      const chain = t.chain(alert.unitId).map((u) => u.id);
      const { results } = await env.DB.prepare(
        `SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE m.entity_id IN (${chain.map(() => "?").join(",")}) AND m.role = 'admin' AND u.active = 1`,
      )
        .bind(...chain)
        .all<{ email: string }>();
      for (const r of results) admins.add(r.email);
    }
    const recipients = [...(alert.includePerson === false ? [] : [alert.email]), ...admins];
    if (!recipients.length) return;
    const since = new Date(Date.now() - 3600_000).toISOString();
    const first = normaliseEmail(recipients[0]);
    const dup = await env.DB.prepare("SELECT 1 AS x FROM notifications WHERE email_norm = ? AND kind = 'security' AND title = ? AND created_at > ? LIMIT 1").bind(first, alert.title, since).first();
    if (dup) return;
    await notify(env, recipients, { unitId: alert.unitId ?? null, kind: "security", title: alert.title, body: alert.body, link: "/next/profile" });
  } catch (error) {
    console.error("security alert failed", error);
  }
}

/** Record a device a person signs in from; true when it is new to someone who has signed in before. */
export async function noteDevice(env: Env, norm: string, device: string): Promise<boolean> {
  const now = new Date().toISOString();
  const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM known_devices WHERE email_norm = ?").bind(norm).first<{ n: number }>();
  const added = await env.DB.prepare("INSERT INTO known_devices (email_norm, device, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?) ON CONFLICT (email_norm, device) DO UPDATE SET last_seen_at = excluded.last_seen_at RETURNING first_seen_at").bind(norm, device, now, now).first<{ first_seen_at: string }>();
  return (before?.n ?? 0) > 0 && added?.first_seen_at === now;
}

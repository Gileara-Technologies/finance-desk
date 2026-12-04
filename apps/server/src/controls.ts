// Controls: approval rules by amount, stand-ins while someone is away, and the daily digest.
//
// - Rules belong to a unit and cover the units beneath it; the nearest unit with rules wins.
//   A request over a tier's amount needs that tier's sign-off before finance authorises it.
// - A stand-in receives the away person's notices and, for the dates set, may act with the
//   away person's roles (admin is capped at finance) and give their sign-offs.
// - People who choose the digest get one email a day instead of one per notice. Their in-app
//   notices are unchanged.
import { Dec, InvoiceError, dumps, isoToday, normaliseEmail, type ApprovalTier } from "@finance-desk/core";
import type { Env } from "./env";
import { categoryOf, cleanNoticePrefs } from "./notify";
import { nowIso } from "./http";
import { appUrl, layout, sendMail } from "./mail";
import { namesFor } from "./people";
import { atLeast, requireRole, type Role, type Tree } from "./units";

const MAX_TIERS = 5;
const MAX_APPROVERS = 5;
const MAX_STAND_IN_DAYS = 92;

// ---- Approval rules ----------------------------------------------------------------

export async function rulesFor(env: Env, tree: Tree, unitId: string): Promise<{ tiers: ApprovalTier[]; fromUnitId: string | null }> {
  for (const u of tree.chain(unitId)) {
    const row = await env.DB.prepare("SELECT data FROM approval_rules WHERE entity_id = ?").bind(u.id).first<{ data: string }>();
    if (row) return { tiers: JSON.parse(row.data) as ApprovalTier[], fromUnitId: u.id };
  }
  return { tiers: [], fromUnitId: null };
}

export async function readRules(env: Env, tree: Tree, unitId: string) {
  const { tiers, fromUnitId } = await rulesFor(env, tree, unitId);
  const names = await namesFor(env, tiers.flatMap((t) => t.approvers));
  return {
    tiers: tiers.map((t) => ({ ...t, approverNames: t.approvers.map((a) => names.get(normaliseEmail(a)) || a) })),
    fromUnitId,
    fromUnitName: fromUnitId ? tree.get(fromUnitId).name : null,
    own: fromUnitId === unitId,
  };
}

/** Replace a unit's own rules. An empty list removes them, so the unit follows the unit above. */
export async function saveRules(env: Env, tree: Tree, access: Map<string, Role>, unitId: string, body: Record<string, unknown>, by: string) {
  requireRole(access, unitId, "admin");
  const raw = Array.isArray(body.tiers) ? body.tiers : null;
  if (!raw) throw new InvoiceError("Send the rules as a list of tiers");
  if (raw.length > MAX_TIERS) throw new InvoiceError(`Keep it to ${MAX_TIERS} tiers`);
  const tiers: ApprovalTier[] = [];
  for (const [i, item] of raw.entries()) {
    const t = (item || {}) as Record<string, unknown>;
    const where = `Tier ${i + 1}`;
    const over = Dec.parse(String(t.over ?? "").replaceAll(",", "").trim());
    if (!over || over.cmp(Dec.zero()) <= 0) throw new InvoiceError(`${where}: enter the amount above which it applies, e.g. 10000`);
    const label = String(t.label ?? "").replace(/\s+/g, " ").trim();
    if (!label || label.length > 40) throw new InvoiceError(`${where}: give it a short name, e.g. Director`);
    if (tiers.some((x) => x.label.toLowerCase() === label.toLowerCase())) throw new InvoiceError(`${where}: "${label}" is used twice`);
    const emails = [...new Set((Array.isArray(t.approvers) ? t.approvers : []).map((e) => String(e).trim()).filter(Boolean).map((e) => normaliseEmail(e)))];
    if (!emails.length || emails.length > MAX_APPROVERS) throw new InvoiceError(`${where}: name between 1 and ${MAX_APPROVERS} people who can sign it`);
    const { results } = await env.DB.prepare(`SELECT email FROM users WHERE active = 1 AND email_norm IN (${emails.map(() => "?").join(",")})`).bind(...emails).all<{ email: string }>();
    if (results.length !== emails.length) throw new InvoiceError(`${where}: everyone named must be someone in Centra who is switched on`);
    tiers.push({ over: dumps(over.round(2)), label, approvers: results.map((r) => r.email) });
  }
  tiers.sort((a, b) => (Dec.parse(a.over) as Dec).cmp(Dec.parse(b.over) as Dec));
  if (tiers.length) {
    await env.DB.prepare(
      "INSERT INTO approval_rules (entity_id, data, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
    )
      .bind(unitId, JSON.stringify(tiers), by, nowIso())
      .run();
  } else {
    await env.DB.prepare("DELETE FROM approval_rules WHERE entity_id = ?").bind(unitId).run();
  }
  return readRules(env, tree, unitId);
}

// ---- Stand-ins -------------------------------------------------------------------

interface StandInRow {
  id: string;
  email_norm: string;
  stand_in_norm: string;
  starts_on: string;
  ends_on: string;
  note: string;
  created_by: string;
  created_at: string;
  cancelled_at: string | null;
}

const ACTIVE = "cancelled_at IS NULL AND starts_on <= ?1 AND ends_on >= ?1";

/** For each person in `emails` who is away today, who stands in. */
export async function standInsFor(env: Env, emails: string[], today = isoToday()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const norms = [...new Set(emails.filter(Boolean).map((e) => normaliseEmail(e)))];
  if (!norms.length) return out;
  const { results } = await env.DB.prepare(
    `SELECT s.email_norm, u.email FROM stand_ins s JOIN users u ON u.email_norm = s.stand_in_norm
      WHERE ${ACTIVE} AND u.active = 1 AND s.email_norm IN (${norms.map((_, i) => `?${i + 2}`).join(",")})
      ORDER BY s.created_at`,
  )
    .bind(today, ...norms)
    .all<{ email_norm: string; email: string }>();
  for (const r of results) out.set(r.email_norm, r.email);
  return out;
}

/** The people `email` is standing in for today. */
export async function standingInFor(env: Env, email: string, today = isoToday()): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT u.email FROM stand_ins s JOIN users u ON u.email_norm = s.email_norm WHERE ${ACTIVE} AND s.stand_in_norm = ?2 AND u.active = 1`,
  )
    .bind(today, normaliseEmail(email))
    .all<{ email: string }>();
  return results.map((r) => r.email);
}

/**
 * The memberships a stand-in borrows today. ?1 is today; `who` is SQL for the stand-in's
 * email_norm (a parameter, or a lookup by session in the sign-in batch).
 */
export const BORROWED_SQL = (who: string) => `SELECT m.entity_id, m.role FROM stand_ins s
       JOIN users away ON away.email_norm = s.email_norm AND away.active = 1
       JOIN users me ON me.email_norm = s.stand_in_norm AND me.active = 1
       JOIN memberships m ON m.email_norm = s.email_norm
      WHERE ${ACTIVE} AND s.stand_in_norm = ${who}`;

/** Borrowed roles have admin capped at finance. */
export const capBorrowed = (rows: { entity_id: string; role: Role }[]) => rows.map((r) => ({ entity_id: r.entity_id, role: (r.role === "admin" ? "finance" : r.role) as Role }));

/** Memberships a stand-in borrows today: the away people's roles, admin capped at finance. */
export async function borrowedMemberships(env: Env, email: string, today = isoToday()): Promise<{ entity_id: string; role: Role }[]> {
  const { results } = await env.DB.prepare(BORROWED_SQL("?2")).bind(today, normaliseEmail(email)).all<{ entity_id: string; role: Role }>();
  return capBorrowed(results);
}

/** Units the caller administers, and whether the person has a role on one of them. */
async function canManageFor(env: Env, access: Map<string, Role>, norm: string): Promise<boolean> {
  const { results } = await env.DB.prepare("SELECT entity_id FROM memberships WHERE email_norm = ?").bind(norm).all<{ entity_id: string }>();
  return results.some((m) => atLeast(access.get(m.entity_id), "admin"));
}

async function shapeStandIns(env: Env, rows: StandInRow[]) {
  const names = await namesFor(env, rows.flatMap((r) => [r.email_norm, r.stand_in_norm]));
  const { results: emails } = rows.length
    ? await env.DB.prepare(`SELECT email_norm, email FROM users WHERE email_norm IN (${[...new Set(rows.flatMap((r) => [r.email_norm, r.stand_in_norm]))].map(() => "?").join(",")})`)
        .bind(...new Set(rows.flatMap((r) => [r.email_norm, r.stand_in_norm])))
        .all<{ email_norm: string; email: string }>()
    : { results: [] as { email_norm: string; email: string }[] };
  const emailOf = new Map(emails.map((e) => [e.email_norm, e.email]));
  const today = isoToday();
  return rows.map((r) => ({
    id: r.id,
    person: emailOf.get(r.email_norm) || r.email_norm,
    personName: names.get(r.email_norm) || "",
    standIn: emailOf.get(r.stand_in_norm) || r.stand_in_norm,
    standInName: names.get(r.stand_in_norm) || "",
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    note: r.note,
    createdBy: r.created_by,
    cancelled: Boolean(r.cancelled_at),
    state: r.cancelled_at ? "cancelled" : r.ends_on < today ? "ended" : r.starts_on > today ? "planned" : "active",
  }));
}

/** Stand-ins that involve me, plus (for admins) those of people on units I administer. Current and future only. */
export async function listStandIns(env: Env, access: Map<string, Role>, email: string) {
  const me = normaliseEmail(email);
  const today = isoToday();
  const { results } = await env.DB.prepare("SELECT * FROM stand_ins WHERE ends_on >= ? ORDER BY starts_on, created_at LIMIT 200").bind(today).all<StandInRow>();
  const visible: StandInRow[] = [];
  for (const r of results) {
    if (r.email_norm === me || r.stand_in_norm === me || (await canManageFor(env, access, r.email_norm))) visible.push(r);
  }
  return { standIns: await shapeStandIns(env, visible) };
}

export async function addStandIn(env: Env, access: Map<string, Role>, email: string, body: Record<string, unknown>) {
  const me = normaliseEmail(email);
  const person = normaliseEmail(String(body.person || email));
  const standIn = normaliseEmail(String(body.standIn || ""));
  if (person !== me && !(await canManageFor(env, access, person))) throw new InvoiceError("You can set a stand-in for yourself, or for people on a unit you administer", 403);
  if (!standIn) throw new InvoiceError("Choose who stands in");
  if (standIn === person) throw new InvoiceError("Someone cannot stand in for themselves");
  const startsOn = String(body.startsOn || "");
  const endsOn = String(body.endsOn || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) throw new InvoiceError("Enter the first and last day away");
  if (endsOn < startsOn) throw new InvoiceError("The last day must be on or after the first day");
  if (endsOn < isoToday()) throw new InvoiceError("Those dates are already over");
  const days = (Date.parse(endsOn) - Date.parse(startsOn)) / 86400000 + 1;
  if (days > MAX_STAND_IN_DAYS) throw new InvoiceError("A stand-in can cover up to three months. Add another after that.");
  const users = await env.DB.prepare("SELECT email_norm, active FROM users WHERE email_norm IN (?, ?)").bind(person, standIn).all<{ email_norm: string; active: number }>();
  const found = new Map(users.results.map((u) => [u.email_norm, u.active]));
  if (!found.get(person)) throw new InvoiceError("That person is not in Centra or is switched off");
  if (!found.get(standIn)) throw new InvoiceError("The stand-in must be someone in Centra who is switched on");
  // No chains: a stand-in who is away themselves on those dates cannot cover.
  const away = await env.DB.prepare("SELECT 1 FROM stand_ins WHERE cancelled_at IS NULL AND email_norm = ? AND starts_on <= ? AND ends_on >= ?").bind(standIn, endsOn, startsOn).first();
  if (away) throw new InvoiceError("The stand-in is away themselves on some of those days. Choose someone else.", 409);
  const overlap = await env.DB.prepare("SELECT 1 FROM stand_ins WHERE cancelled_at IS NULL AND email_norm = ? AND starts_on <= ? AND ends_on >= ?").bind(person, endsOn, startsOn).first();
  if (overlap) throw new InvoiceError("There is already a stand-in for some of those days. Cancel it first.", 409);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO stand_ins (id, email_norm, stand_in_norm, starts_on, ends_on, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, person, standIn, startsOn, endsOn, String(body.note || "").trim().slice(0, 200), email, nowIso())
    .run();
  const row = await env.DB.prepare("SELECT * FROM stand_ins WHERE id = ?").bind(id).first<StandInRow>();
  return (await shapeStandIns(env, [row!]))[0];
}

export async function cancelStandIn(env: Env, access: Map<string, Role>, email: string, id: string) {
  const me = normaliseEmail(email);
  const row = await env.DB.prepare("SELECT * FROM stand_ins WHERE id = ?").bind(id).first<StandInRow>();
  if (!row) throw new InvoiceError("No such stand-in", 404);
  const allowed = row.email_norm === me || row.stand_in_norm === me || normaliseEmail(row.created_by) === me || (await canManageFor(env, access, row.email_norm));
  if (!allowed) throw new InvoiceError("No such stand-in", 404);
  if (row.cancelled_at) throw new InvoiceError("That stand-in is already cancelled", 409);
  await env.DB.prepare("UPDATE stand_ins SET cancelled_at = ?, cancelled_by = ? WHERE id = ?").bind(nowIso(), email, id).run();
  return (await shapeStandIns(env, [{ ...row, cancelled_at: nowIso() }]))[0];
}

// ---- Sign-offs ---------------------------------------------------------------------

/** Who may give a tier's sign-off: a named approver, or today's stand-in for one. */
export async function signerFor(env: Env, tier: ApprovalTier, email: string): Promise<{ onBehalfOf: string } | null> {
  const me = normaliseEmail(email);
  if (tier.approvers.some((a) => normaliseEmail(a) === me)) return { onBehalfOf: "" };
  const covering = await standingInFor(env, email);
  const named = covering.find((c) => tier.approvers.some((a) => normaliseEmail(a) === normaliseEmail(c)));
  return named ? { onBehalfOf: named } : null;
}

// ---- Daily digest ------------------------------------------------------------------

const DIGEST_MAX = 25;

/** One email per person on the daily digest, listing the notices since the last one. */
export async function sendDigests(env: Env, now = new Date()): Promise<{ sent: number }> {
  const { results: people } = await env.DB.prepare("SELECT email_norm, email, name, digest_sent_at, notice_prefs FROM users WHERE active = 1 AND digest = 'daily'").all<{
    email_norm: string;
    email: string;
    name: string;
    digest_sent_at: string | null;
    notice_prefs: string;
  }>();
  let sent = 0;
  const fallback = new Date(now.getTime() - 86400000).toISOString();
  for (const p of people) {
    const since = p.digest_sent_at || fallback;
    const { results } = await env.DB.prepare(
      "SELECT title, link, kind, created_at FROM notifications WHERE email_norm = ? AND read_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT ?",
    )
      .bind(p.email_norm, since, DIGEST_MAX * 3)
      .all<{ title: string; link: string; kind: string; created_at: string }>();
    // Kinds this person keeps in Centra only stay out of the digest too.
    const choices = cleanNoticePrefs(p.notice_prefs);
    const wanted = results.filter((r) => choices[categoryOf(r)] !== "app");
    results.splice(0, results.length, ...wanted.slice(0, DIGEST_MAX + 1));
    await env.DB.prepare("UPDATE users SET digest_sent_at = ? WHERE email_norm = ?").bind(now.toISOString(), p.email_norm).run();
    if (!results.length) continue;
    const ok = await sendMail(env, p.email, digestEmail(env, p.name, results.slice(0, DIGEST_MAX), results.length > DIGEST_MAX));
    if (ok) sent += 1;
  }
  return { sent };
}

export function digestEmail(env: Env, name: string, items: { title: string; link: string }[], more: boolean) {
  const app = appUrl(env);
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
  const heading = items.length === 1 ? "1 thing in Centra since yesterday" : `${items.length}${more ? "+" : ""} things in Centra since yesterday`;
  const rows = items
    .map((i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #e3e8ef"><a href="${esc(`${app}/${(i.link || "dashboard.html").replace(/^\//, "")}`)}" style="color:#0f1b2d;text-decoration:none">${esc(i.title)}</a></td></tr>`)
    .join("");
  const html = layout({
    app,
    preheader: items[0]?.title || heading,
    heading,
    body: `<tr><td style="padding:0 0 10px">${esc(name ? `Good morning, ${name.split(" ")[0]}.` : "Good morning.")} Here is what came in for you.</td></tr><tr><td><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table></td></tr>${more ? `<tr><td style="padding:10px 0 0;color:#6b7a90">There are more in Centra.</td></tr>` : ""}`,
    cta: { label: "Open Centra", href: `${app}/tracker.html` },
    footnote: "You chose one email a day. Change it under your name in Centra.",
  });
  const text = [heading, "", ...items.map((i) => `- ${i.title}`), more ? "- and more in Centra" : "", "", `Open Centra: ${app}/tracker.html`].join("\n");
  return { subject: heading, text, html };
}

/** Colleagues to choose a stand-in from: active people with a role on a unit I can see, or above it. */
export async function colleagues(env: Env, tree: Tree, access: Map<string, Role>) {
  const ids = new Set<string>();
  for (const id of access.keys()) for (const u of tree.chain(id)) ids.add(u.id);
  if (!ids.size) return { people: [] };
  const list = [...ids];
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT u.email, u.name, u.title FROM memberships m JOIN users u ON u.email_norm = m.email_norm
      WHERE u.active = 1 AND m.entity_id IN (${list.map(() => "?").join(",")}) ORDER BY lower(CASE WHEN u.name <> '' THEN u.name ELSE u.email END) LIMIT 500`,
  )
    .bind(...list)
    .all<{ email: string; name: string; title: string }>();
  return { people: results.map((r) => ({ email: r.email, name: r.name, title: r.title || "", active: true })) };
}

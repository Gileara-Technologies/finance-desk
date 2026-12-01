// Units and people, managed in the app by admins. An admin on a unit manages that unit,
// everything beneath it, and the people who hold roles there.
import { InvoiceError, isApprovedFormat, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { ROLES, Tree, publicUnit, requireRole, type Role } from "./units";

const PREFIX_RE = /^[A-Z]{2,5}$/;

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function listUnits(tree: Tree, access: Map<string, Role>) {
  return [...tree.byId.values()].filter((u) => access.has(u.id)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).map((u) => publicUnit(u, access.get(u.id), tree));
}

export async function addUnit(env: Env, tree: Tree, access: Map<string, Role>, body: Record<string, unknown>) {
  const parentId = String(body.parentId || "");
  requireRole(access, parentId, "admin");
  const parent = tree.get(parentId);
  const name = String(body.name || "").trim();
  if (!name || name.length > 80) throw new InvoiceError("Give the unit a name (up to 80 characters)");
  const prefix = String(body.prefix || "").trim().toUpperCase();
  if (!PREFIX_RE.test(prefix)) throw new InvoiceError("The prefix must be 2 to 5 capital letters, e.g. GMK");
  if (prefix === "EXP") throw new InvoiceError("EXP is reserved for expenditure numbers");
  if ([...tree.byId.values()].some((u) => u.prefix === prefix)) throw new InvoiceError(`The prefix ${prefix} is already used`, 409);
  const kind = parent.kind === "holding" ? "subsidiary" : "component";
  const legalName = kind === "subsidiary" ? String(body.legalName || "").trim() || null : null;
  let id = slug(name) || prefix.toLowerCase();
  if (tree.byId.has(id)) id = `${id}-${prefix.toLowerCase()}`;
  if (tree.byId.has(id)) throw new InvoiceError("A unit with that name already exists", 409);
  const sort = tree.children(parentId).length + 1;
  await env.DB.prepare("INSERT INTO entities (id, parent_id, kind, name, legal_name, prefix, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, parentId, kind, name, legalName, prefix, sort, nowIso())
    .run();
  return { id, parentId, kind, name, legalName, prefix };
}

export async function renameUnit(env: Env, tree: Tree, access: Map<string, Role>, id: string, body: Record<string, unknown>) {
  requireRole(access, id, "admin");
  const unit = tree.get(id);
  const name = body.name === undefined ? unit.name : String(body.name).trim();
  if (!name || name.length > 80) throw new InvoiceError("Give the unit a name (up to 80 characters)");
  const active = body.active === undefined ? unit.active : Boolean(body.active);
  if (!active && !unit.parentId) throw new InvoiceError("The holding company cannot be switched off");
  await env.DB.prepare("UPDATE entities SET name = ?, active = ? WHERE id = ?").bind(name, active ? 1 : 0, id).run();
  return { ...unit, name, active };
}

/** Save a unit's logo or icon. The app shrinks images before upload; D1 caps a statement at 100 KB. */
export async function putAsset(env: Env, access: Map<string, Role>, id: string, name: string, body: Record<string, unknown>) {
  requireRole(access, id, "admin");
  if (name !== "icon" && name !== "logo") throw new InvoiceError("Only an icon or a logo can be uploaded");
  const contentType = String(body.contentType || "");
  if (contentType !== "image/png" && contentType !== "image/jpeg") throw new InvoiceError("Upload a PNG or JPEG image");
  const data = String(body.data || "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(data)) throw new InvoiceError("The image data is damaged");
  if (data.length > 90_000) throw new InvoiceError("The image is too large after shrinking (over about 65 KB)");
  const head = atob(data.slice(0, 12));
  const png = head.charCodeAt(0) === 0x89 && head.slice(1, 4) === "PNG";
  const jpg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8;
  if (!(png && contentType === "image/png") && !(jpg && contentType === "image/jpeg")) throw new InvoiceError("The file is not the image type it claims to be");
  await env.DB.prepare("INSERT INTO assets (entity_id, name, content_type, data) VALUES (?, ?, ?, ?) ON CONFLICT (entity_id, name) DO UPDATE SET content_type = excluded.content_type, data = excluded.data")
    .bind(id, name, contentType, data)
    .run();
  return { saved: name };
}

interface MemberRow {
  email_norm: string;
  email: string;
  name: string;
  title: string;
  active: number;
  entity_id: string;
  role: Role;
}

function cleanName(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function cleanTitle(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Units this person administers (a role covers the units beneath it, so this is already the whole reach). */
function adminUnits(access: Map<string, Role>): string[] {
  return [...access].filter(([, r]) => r === "admin").map(([id]) => id);
}

/** What each Centra role may do, for the admin screen. A role covers the unit and every unit beneath it. */
export const ROLE_GUIDE: { role: Role; label: string; can: string[] }[] = [
  { role: "viewer", label: "Viewer", can: ["See invoices, requests, budgets and reports"] },
  { role: "staff", label: "Staff", can: ["Everything a viewer can", "Draft invoices", "Raise expenditure and invoice requests", "Save clients"] },
  { role: "approver", label: "Approver", can: ["Everything staff can", "Endorse, review, send back or reject other people's expenditure requests"] },
  { role: "finance", label: "Finance", can: ["Everything an approver can", "Issue, void and mark invoices paid", "Verify, authorise and pay expenditure", "Answer invoice requests", "Set budgets, VAT and legal details"] },
  { role: "admin", label: "Admin", can: ["Everything finance can", "Add units and logos", "Add people, set their roles, deactivate them"] },
];

async function lastSignIns(env: Env, emails: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!emails.length) return out;
  const { results } = await env.DB.prepare(
    `SELECT lower(email) AS email, MAX(at) AS at FROM sign_ins WHERE result = 'allowed' AND lower(email) IN (${emails.map(() => "?").join(",")}) GROUP BY lower(email)`,
  )
    .bind(...emails.map((e) => e.toLowerCase()))
    .all<{ email: string; at: string }>();
  for (const r of results) out.set(r.email, r.at);
  return out;
}

/** People who hold a role on any unit the caller administers, with those roles, their job title and last sign-in. */
export async function listPeople(env: Env, access: Map<string, Role>) {
  const units = adminUnits(access);
  if (!units.length) throw new InvoiceError("This needs the admin role", 403);
  const { results } = await env.DB.prepare(
    `SELECT u.email_norm, u.email, u.name, u.title, u.active, m.entity_id, m.role FROM memberships m JOIN users u ON u.email_norm = m.email_norm
     WHERE m.entity_id IN (${units.map(() => "?").join(",")}) ORDER BY lower(CASE WHEN u.name <> '' THEN u.name ELSE u.email END)`,
  )
    .bind(...units)
    .all<MemberRow>();
  const last = await lastSignIns(env, [...new Set(results.map((r) => r.email))]);
  const people = new Map<string, { email: string; name: string; title: string; active: boolean; lastSignIn: string | null; roles: { unitId: string; role: Role }[] }>();
  for (const r of results) {
    const p = people.get(r.email_norm) ?? { email: r.email, name: r.name, title: r.title || "", active: Boolean(r.active), lastSignIn: last.get(r.email.toLowerCase()) ?? null, roles: [] };
    p.roles.push({ unitId: r.entity_id, role: r.role });
    people.set(r.email_norm, p);
  }
  return { people: [...people.values()], roles: ROLE_GUIDE };
}

/** Add a person, or give them a role on a unit. Name and job title are saved when given. */
export async function grant(env: Env, access: Map<string, Role>, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  requireRole(access, unitId, "admin");
  const email = String(body.email || "").trim().toLowerCase();
  if (!isApprovedFormat(email)) throw new InvoiceError("Use an address in the name.company@gmail.com form, e.g. amos.gileara@gmail.com");
  const role = String(body.role || "") as Role;
  if (!ROLES.includes(role)) throw new InvoiceError("Choose a role: viewer, staff, approver, finance or admin");
  const name = cleanName(body.name);
  const title = cleanTitle(body.title);
  const norm = normaliseEmail(email);
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (email_norm, email, name, title, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (email_norm) DO UPDATE SET
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE users.name END,
         title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE users.title END,
         active = 1, updated_at = excluded.updated_at`,
    ).bind(norm, email, name, title, now, now),
    env.DB.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role").bind(norm, unitId, role),
  ]);
  return { granted: { email, unitId, role, name, title } };
}

/**
 * An admin changes a person's name, job title, or whether they can sign in. Switching someone
 * off is allowed only when every role they hold sits on units this admin manages, so one
 * company's admin cannot lock out a person who also works elsewhere in the group.
 */
export async function updatePerson(env: Env, access: Map<string, Role>, callerEmail: string, body: Record<string, unknown>) {
  const norm = normaliseEmail(String(body.email || ""));
  const user = await env.DB.prepare("SELECT email, name, title, active FROM users WHERE email_norm = ?").bind(norm).first<{ email: string; name: string; title: string; active: number }>();
  if (!user) throw new InvoiceError("No one with that email", 404);
  const roles = (await env.DB.prepare("SELECT entity_id, role FROM memberships WHERE email_norm = ?").bind(norm).all<{ entity_id: string; role: Role }>()).results;
  const managed = roles.filter((r) => access.get(r.entity_id) === "admin");
  if (!managed.length) throw new InvoiceError("That person has no role on a unit you administer", 404);
  const name = body.name === undefined ? user.name : cleanName(body.name);
  const title = body.title === undefined ? user.title : cleanTitle(body.title);
  let active = Boolean(user.active);
  if (body.active !== undefined && Boolean(body.active) !== active) {
    if (managed.length !== roles.length) throw new InvoiceError("That person also has roles on units you do not administer. Remove their roles here instead, or ask an admin above you.", 403);
    if (norm === normaliseEmail(callerEmail)) throw new InvoiceError("You cannot deactivate yourself. Ask another admin.", 409);
    active = Boolean(body.active);
  }
  const statements = [env.DB.prepare("UPDATE users SET name = ?, title = ?, active = ?, updated_at = ? WHERE email_norm = ?").bind(name, title, active ? 1 : 0, nowIso(), norm)];
  // Switching someone off ends their sessions at once.
  if (!active) statements.push(env.DB.prepare("DELETE FROM sessions WHERE email = ?").bind(user.email));
  await env.DB.batch(statements);
  return { person: { email: user.email, name, title, active } };
}

/** The signed-in person's own name and job title. */
export async function profileOf(env: Env, email: string) {
  const row = await env.DB.prepare("SELECT email, name, title, digest FROM users WHERE email_norm = ?").bind(normaliseEmail(email)).first<{ email: string; name: string; title: string; digest: string }>();
  return { email: row?.email ?? email, name: row?.name ?? "", title: row?.title ?? "", digest: row?.digest === "daily" ? "daily" : "instant" };
}

/** A person updates their own display name and job title. */
export async function updateProfile(env: Env, email: string, body: Record<string, unknown>) {
  const current = await profileOf(env, email);
  const name = body.name === undefined ? current.name : cleanName(body.name);
  const title = body.title === undefined ? current.title : cleanTitle(body.title);
  if (!name) throw new InvoiceError("Enter your name as colleagues know it");
  const digest = body.digest === undefined ? current.digest : body.digest === "daily" ? "daily" : body.digest === "instant" ? "instant" : null;
  if (!digest) throw new InvoiceError("Choose an email for each notice, or one digest a day");
  await env.DB.prepare("UPDATE users SET name = ?, title = ?, digest = ?, updated_at = ? WHERE email_norm = ?").bind(name, title, digest, nowIso(), normaliseEmail(email)).run();
  return { ...current, name, title, digest };
}

/** Display names for a set of emails, for showing who raised or did something. */
export async function namesFor(env: Env, emails: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const list = [...new Set(emails.filter(Boolean).map((e) => normaliseEmail(e)))];
  if (!list.length) return out;
  const { results } = await env.DB.prepare(`SELECT email_norm, name FROM users WHERE email_norm IN (${list.map(() => "?").join(",")})`)
    .bind(...list)
    .all<{ email_norm: string; name: string }>();
  for (const r of results) if (r.name) out.set(r.email_norm, r.name);
  return out;
}

/** Remove a person's role on a unit. With no roles left, their sessions end. */
export async function revoke(env: Env, access: Map<string, Role>, callerEmail: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  requireRole(access, unitId, "admin");
  const norm = normaliseEmail(String(body.email || ""));
  if (norm === normaliseEmail(callerEmail) && access.get(unitId) === "admin") {
    const own = await env.DB.prepare("SELECT role FROM memberships WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).first<{ role: Role }>();
    if (own?.role === "admin") throw new InvoiceError("You cannot remove your own admin role. Ask another admin.", 409);
  }
  await env.DB.prepare("DELETE FROM memberships WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).run();
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE email_norm = ?").bind(norm).first<{ n: number }>();
  if (!left?.n) await env.DB.prepare("DELETE FROM sessions WHERE email = (SELECT email FROM users WHERE email_norm = ?)").bind(norm).run();
  return { revoked: { unitId }, remainingRoles: left?.n ?? 0 };
}

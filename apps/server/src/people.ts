// Units and people, managed in the app by admins. An admin on a unit manages that unit,
// everything beneath it, and the people who hold roles there.
import { InvoiceError, isApprovedFormat, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { cleanNoticePrefs } from "./notify";
import { ROLES, Tree, atLeast, publicUnit, requireRole, roleUnitsOf, type Role } from "./units";

const PREFIX_RE = /^[A-Z]{2,5}$/;

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function listUnits(tree: Tree, access: Map<string, Role>, alsoWithoutRole: Set<string> = new Set()) {
  return [...tree.byId.values()].filter((u) => (access.has(u.id) || alsoWithoutRole.has(u.id)) && tree.chain(u.id).every((x) => x.active)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).map((u) => publicUnit(u, access.get(u.id), tree));
}

export async function addUnit(env: Env, tree: Tree, access: Map<string, Role>, body: Record<string, unknown>) {
  const parentId = String(body.parentId || "");
  requireRole(access, parentId, "admin");
  const parent = tree.get(parentId);
  // Once a company's parts are departments, new parts are added as departments too.
  if (parent.kind !== "holding" && [...tree.merged.values()].includes(parent.id)) throw new InvoiceError("Add it as a department, under HR, Departments and teams", 409);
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

/** Switched-off units the person could bring back: those directly under a unit they administer. */
export function removedUnits(tree: Tree, access: Map<string, Role>) {
  return [...tree.byId.values()].filter((u) => !u.active && u.parentId && atLeast(access.get(u.parentId), "admin")).map((u) => publicUnit(u, undefined, tree));
}

export async function renameUnit(env: Env, tree: Tree, access: Map<string, Role>, id: string, body: Record<string, unknown>) {
  const unit0 = tree.byId.get(tree.resolve(id));
  // A removed company is out of reach, so whoever administers the unit above it brings it back.
  if (unit0 && !unit0.active && unit0.parentId && body.active === true) requireRole(access, unit0.parentId, "admin");
  else requireRole(access, id, "admin");
  const unit = tree.get(id);
  const name = body.name === undefined ? unit.name : String(body.name).trim();
  if (!name || name.length > 80) throw new InvoiceError("Give the unit a name (up to 80 characters)");
  const active = body.active === undefined ? unit.active : Boolean(body.active);
  if (!active && !unit.parentId) throw new InvoiceError("The holding company cannot be switched off");
  await env.DB.prepare("UPDATE entities SET name = ?, active = ? WHERE id = ?").bind(name, active ? 1 : 0, id).run();
  return { ...unit, name, active };
}

/** Save a unit's logo or icon. The app shrinks images before upload; D1 caps a statement at 100 KB. */
/** Base64 image text: about 1 MB for unit logos (sharp on paper), less for profile photos. */
const ASSET_MAX = 1_400_000;
const PHOTO_MAX = 400_000;

/** Check an uploaded image: a PNG or JPEG whose bytes match its type, under a size. */
export function cleanImage(body: Record<string, unknown>, max: number, sizeWords: string) {
  const contentType = String(body.contentType || "");
  if (contentType !== "image/png" && contentType !== "image/jpeg") throw new InvoiceError("Upload a PNG or JPEG image");
  const data = String(body.data || "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(data)) throw new InvoiceError("The image data is damaged");
  if (data.length > max) throw new InvoiceError(`The image is too large after shrinking (over ${sizeWords})`);
  const head = atob(data.slice(0, 12));
  const png = head.charCodeAt(0) === 0x89 && head.slice(1, 4) === "PNG";
  const jpg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8;
  if (!(png && contentType === "image/png") && !(jpg && contentType === "image/jpeg")) throw new InvoiceError("The file is not the image type it claims to be");
  return { contentType, data };
}

export async function putAsset(env: Env, access: Map<string, Role>, id: string, name: string, body: Record<string, unknown>) {
  requireRole(access, id, "admin");
  if (name !== "icon" && name !== "logo") throw new InvoiceError("Only an icon or a logo can be uploaded");
  const { contentType, data } = cleanImage(body, ASSET_MAX, "about 1 MB");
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

export function cleanName(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
}

export function cleanTitle(raw: unknown): string {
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
  // People with only an HR, Procurement, Inventory or Projects role here: listed with no Finance role, so an admin
  // can see, change and remove them.
  const { results: moduleOnly } = await env.DB.prepare(
    `SELECT DISTINCT u.email_norm, u.email, u.name, u.title, u.active FROM module_roles r JOIN users u ON u.email_norm = r.email_norm
     WHERE r.entity_id IN (${units.map(() => "?").join(",")})`,
  )
    .bind(...units)
    .all<Omit<MemberRow, "entity_id" | "role">>();
  // Also include onboarded employees in these units (or unassigned users) so admins can assign roles to them right away.
  const { results: hrUsers } = await env.DB.prepare(
    `SELECT DISTINCT u.email_norm, u.email, u.name, u.title, u.active
     FROM users u
     JOIN employees e ON e.email_norm = u.email_norm
     JOIN employment emp ON emp.employee_id = e.id
     WHERE emp.entity_id IN (${units.map(() => "?").join(",")})`,
  )
    .bind(...units)
    .all<Omit<MemberRow, "entity_id" | "role">>();
  const extraMap = new Map<string, Omit<MemberRow, "entity_id" | "role">>();
  for (const r of [...moduleOnly, ...hrUsers]) {
    if (!people.has(r.email_norm) && !extraMap.has(r.email_norm)) extraMap.set(r.email_norm, r);
  }
  const extra = [...extraMap.values()];
  const lastExtra = await lastSignIns(env, extra.map((r) => r.email));
  for (const r of extra) people.set(r.email_norm, { email: r.email, name: r.name, title: r.title || "", active: Boolean(r.active), lastSignIn: lastExtra.get(r.email.toLowerCase()) ?? null, roles: [] });
  const sorted = [...people.values()].sort((a, b) => (a.name || a.email).toLowerCase().localeCompare((b.name || b.email).toLowerCase()));
  return { people: sorted, roles: ROLE_GUIDE };
}

/** Add a person, or give them a role on a unit. Name and job title are saved when given. */
export async function grant(env: Env, access: Map<string, Role>, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  requireRole(access, unitId, "admin");
  const email = String(body.email || "").trim().toLowerCase();
  if (!isApprovedFormat(email)) throw new InvoiceError("Enter a valid email address");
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
 * Atomically migrate a user's email address across all identity, access, HR, vault, security, and
 * projects tables, and clear existing sessions so they sign in cleanly with their new email and
 * immediately keep all roles and access.
 */
export async function migrateUserEmail(env: Env, oldEmail: string, newEmail: string): Promise<{ oldEmail: string; newEmail: string; changed: boolean }> {
  const cleanedNew = String(newEmail || "").trim().toLowerCase();
  if (!isApprovedFormat(cleanedNew)) throw new InvoiceError("Enter a valid email address");
  const oldNorm = normaliseEmail(oldEmail);
  const newNorm = normaliseEmail(cleanedNew);
  const existing = await env.DB.prepare("SELECT email, email_norm FROM users WHERE email_norm = ?").bind(oldNorm).first<{ email: string; email_norm: string }>();
  if (!existing) throw new InvoiceError("No one with that email", 404);
  const now = nowIso();
  if (newNorm === oldNorm) {
    if (existing.email.toLowerCase() === cleanedNew) return { oldEmail: existing.email, newEmail: existing.email, changed: false };
    await env.DB.prepare("UPDATE users SET email = ?, updated_at = ? WHERE email_norm = ?").bind(cleanedNew, now, oldNorm).run();
    return { oldEmail: existing.email, newEmail: cleanedNew, changed: true };
  }
  const conflict = await env.DB.prepare("SELECT email_norm FROM users WHERE email_norm = ?").bind(newNorm).first<{ email_norm: string }>();
  if (conflict) throw new InvoiceError("That email address is already in use", 409);

  // Insert the new users row first so every foreign key referencing users(email_norm) stays valid
  // while child tables are repointed, then delete the old sessions, login codes, and old user row.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (email_norm, email, name, title, active, created_at, updated_at, digest, digest_sent_at, onboarded_at, notice_prefs, developer)
       SELECT ?, ?, name, title, active, created_at, ?, digest, digest_sent_at, onboarded_at, notice_prefs, developer
       FROM users WHERE email_norm = ?`,
    ).bind(newNorm, cleanedNew, now, oldNorm),
    env.DB.prepare("UPDATE memberships SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE module_roles SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE access_roles SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare(
      "UPDATE employees SET email_norm = ?, work_email = CASE WHEN lower(work_email) = lower(?) OR work_email = '' THEN ? ELSE work_email END, updated_at = ? WHERE email_norm = ?",
    ).bind(newNorm, existing.email, cleanedNew, now, oldNorm),
    env.DB.prepare("UPDATE office_holders SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE reporting_lines SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE reporting_lines SET manager_norm = ? WHERE manager_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE acting_managers SET manager_norm = ? WHERE manager_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE acting_managers SET acting_norm = ? WHERE acting_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE stand_ins SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE stand_ins SET stand_in_norm = ? WHERE stand_in_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE user_photos SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE user_signatures SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE expense_templates SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE restricted_records SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE vault_grants SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE passkeys SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE push_subscriptions SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE totp_factors SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE report_subscriptions SET email_norm = ? WHERE email_norm = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_departments SET head_user_id = ? WHERE head_user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_department_members SET user_id = ? WHERE user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_projects SET manager_user_id = ? WHERE manager_user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_project_members SET user_id = ? WHERE user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_task_assignments SET user_id = ? WHERE user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_task_assignments SET assigned_by_id = ? WHERE assigned_by_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_tasks SET creator_user_id = ? WHERE creator_user_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_tasks SET primary_assignee_id = ? WHERE primary_assignee_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("UPDATE pm_tasks SET closed_by_id = ? WHERE closed_by_id = ?").bind(newNorm, oldNorm),
    env.DB.prepare("DELETE FROM sessions WHERE email_norm = ? OR lower(email) = lower(?)").bind(oldNorm, existing.email),
    env.DB.prepare("DELETE FROM login_codes WHERE email_norm = ?").bind(oldNorm),
    env.DB.prepare("DELETE FROM users WHERE email_norm = ?").bind(oldNorm),
  ]);
  return { oldEmail: existing.email, newEmail: cleanedNew, changed: true };
}

/**
 * An admin changes a person's name, job title, email address, or whether they can sign in.
 * Switching someone off or changing their email is allowed only when every role they hold sits
 * on units this admin manages, so one company's admin cannot lock out a person who also works
 * elsewhere in the group.
 */
export async function updatePerson(env: Env, access: Map<string, Role>, callerEmail: string, body: Record<string, unknown>) {
  let norm = normaliseEmail(String(body.email || ""));
  const user = await env.DB.prepare("SELECT email, name, title, active FROM users WHERE email_norm = ?").bind(norm).first<{ email: string; name: string; title: string; active: number }>();
  if (!user) throw new InvoiceError("No one with that email", 404);
  // Finance, HR and Procurement roles alike: someone with only an HR role is still managed here.
  const roles = (await roleUnitsOf(env, norm)).map((entity_id) => ({ entity_id }));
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
  let currentEmail = user.email;
  if (body.newEmail !== undefined) {
    const requested = String(body.newEmail || "").trim().toLowerCase();
    if (requested && requested !== user.email.toLowerCase()) {
      if (managed.length !== roles.length) throw new InvoiceError("That person also has roles on units you do not administer. Ask an admin above you to change their email.", 403);
      const migrated = await migrateUserEmail(env, user.email, requested);
      currentEmail = migrated.newEmail;
      norm = normaliseEmail(migrated.newEmail);
    }
  }
  const statements = [env.DB.prepare("UPDATE users SET name = ?, title = ?, active = ?, updated_at = ? WHERE email_norm = ?").bind(name, title, active ? 1 : 0, nowIso(), norm)];
  // Switching someone off ends their sessions at once.
  if (!active) statements.push(env.DB.prepare("DELETE FROM sessions WHERE email_norm = ? OR lower(email) = lower(?)").bind(norm, currentEmail));
  await env.DB.batch(statements);
  return { person: { email: currentEmail, name, title, active } };
}

/** The signed-in person's own name and job title. */
export async function profileOf(env: Env, email: string) {
  const norm = normaliseEmail(email);
  const row = await env.DB.prepare("SELECT u.email, u.name, u.title, u.digest, u.notice_prefs, u.onboarded_at, p.updated_at AS photo_at, s.updated_at AS signed_at FROM users u LEFT JOIN user_photos p ON p.email_norm = u.email_norm LEFT JOIN user_signatures s ON s.email_norm = u.email_norm WHERE u.email_norm = ?")
    .bind(norm)
    .first<{ email: string; name: string; title: string; digest: string; notice_prefs: string; onboarded_at: string | null; photo_at: string | null; signed_at: string | null }>();
  const photoAt = row?.photo_at ?? null;
  return {
    email: row?.email ?? email,
    name: row?.name ?? "",
    title: row?.title ?? "",
    digest: row?.digest === "daily" ? "daily" : "instant",
    photoAt,
    hasSignature: Boolean(row?.signed_at),
    noticePrefs: cleanNoticePrefs(row?.notice_prefs),
    // Set up means a name, a job title and a photo; until then the app walks them through it.
    onboarded: Boolean(row?.onboarded_at && row?.name && row?.title && photoAt),
  };
}

/** A person's own profile photo: a square image made in the app. */
export async function putPhoto(env: Env, email: string, body: Record<string, unknown>) {
  const { contentType, data } = cleanImage(body, PHOTO_MAX, "about 300 KB");
  await env.DB.prepare("INSERT INTO user_photos (email_norm, content_type, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (email_norm) DO UPDATE SET content_type = excluded.content_type, data = excluded.data, updated_at = excluded.updated_at")
    .bind(normaliseEmail(email), contentType, data, nowIso())
    .run();
  return profileOf(env, email);
}

export async function photoOf(env: Env, email: string): Promise<{ content_type: string; data: string } | null> {
  return env.DB.prepare("SELECT content_type, data FROM user_photos WHERE email_norm = ?").bind(normaliseEmail(email)).first<{ content_type: string; data: string }>();
}

/** Finish first-time setup. Needs the name, job title and photo in place first. */
export async function finishOnboarding(env: Env, email: string) {
  const current = await profileOf(env, email);
  if (!current.name) throw new InvoiceError("Enter your name as colleagues know it");
  if (!current.title) throw new InvoiceError("Enter your job title");
  if (!current.photoAt) throw new InvoiceError("Add a profile photo, so colleagues know who they are working with");
  await env.DB.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, ?) WHERE email_norm = ?").bind(nowIso(), normaliseEmail(email)).run();
  return profileOf(env, email);
}

/** A person updates their own display name and job title. */
export async function updateProfile(env: Env, email: string, body: Record<string, unknown>) {
  const current = await profileOf(env, email);
  const name = body.name === undefined ? current.name : cleanName(body.name);
  const title = body.title === undefined ? current.title : cleanTitle(body.title);
  if (!name) throw new InvoiceError("Enter your name as colleagues know it");
  const digest = body.digest === undefined ? current.digest : body.digest === "daily" ? "daily" : body.digest === "instant" ? "instant" : null;
  if (!digest) throw new InvoiceError("Choose an email for each notice, or one digest a day");
  const noticePrefs = body.noticePrefs === undefined ? current.noticePrefs : cleanNoticePrefs(body.noticePrefs);
  await env.DB.prepare("UPDATE users SET name = ?, title = ?, digest = ?, notice_prefs = ?, updated_at = ? WHERE email_norm = ?").bind(name, title, digest, JSON.stringify(noticePrefs), nowIso(), normaliseEmail(email)).run();
  return { ...current, name, title, digest, noticePrefs };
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
  const left = (await roleUnitsOf(env, norm)).length;
  if (!left) await env.DB.prepare("DELETE FROM sessions WHERE email = (SELECT email FROM users WHERE email_norm = ?)").bind(norm).run();
  return { revoked: { unitId }, remainingRoles: left };
}

/** A drawn signature: a PNG data URL, small enough to stamp on each approval step. */
export const SIGNATURE_MAX = 40_000;
export function cleanSignature(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(text);
  if (!m) throw new InvoiceError("The signature is not a drawn image. Sign again.");
  if (text.length > SIGNATURE_MAX) throw new InvoiceError("The signature image is too large. Clear it and sign again.");
  const head = atob(m[1].slice(0, 12));
  if (head.charCodeAt(0) !== 0x89 || head.slice(1, 4) !== "PNG") throw new InvoiceError("The signature is not a drawn image. Sign again.");
  return text;
}

export async function signatureOf(env: Env, email: string): Promise<string> {
  const row = await env.DB.prepare("SELECT data FROM user_signatures WHERE email_norm = ?").bind(normaliseEmail(email)).first<{ data: string }>();
  return row?.data ?? "";
}

/** Save (or with an empty value, remove) a person's own signature. */
export async function putSignature(env: Env, email: string, body: Record<string, unknown>) {
  const data = cleanSignature(body.signature);
  if (!data) {
    await env.DB.prepare("DELETE FROM user_signatures WHERE email_norm = ?").bind(normaliseEmail(email)).run();
  } else {
    await env.DB.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (email_norm) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
      .bind(normaliseEmail(email), data, nowIso())
      .run();
  }
  return { signature: data };
}

/** Who has a profile photo, among the people in units this person can see: email → version. */
export async function photosFor(env: Env, access: Map<string, Role>): Promise<Record<string, string>> {
  const ids = [...access.keys()];
  if (!ids.length) return {};
  const { results } = await env.DB.prepare(`SELECT DISTINCT u.email, p.updated_at FROM user_photos p JOIN users u ON u.email_norm = p.email_norm JOIN memberships m ON m.email_norm = p.email_norm WHERE m.entity_id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ email: string; updated_at: string }>();
  const out: Record<string, string> = {};
  for (const r of results) out[r.email.toLowerCase()] = r.updated_at;
  return out;
}

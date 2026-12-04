// The restricted vault: personal and pay details kept apart from the ordinary record. A person
// always sees and keeps their own. Others need a grant from the group's top admin, must give a
// reason, and every read or change is logged for the quarterly access audit (Data Protection Act,
// 2012). Each field carries an access tier; HR admins may see the "HR admin only" ones.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { developerSwitch, hrTeamByRole, realTopAdmin } from "./access";
import { nowIso } from "./http";
import { moduleAccessFor } from "./modules";
import { officeHolderFor } from "./org";
import { atLeast, type Role, type Tree } from "./units";

export type Tier = "restricted" | "hr_admin";

/** The vault's fields: [key, label, tier, longest length]. */
export const VAULT_FIELDS: [string, string, Tier, number][] = [
  ["dateOfBirth", "Date of birth", "restricted", 10],
  ["homeAddress", "Home address", "restricted", 240],
  ["idType", "Identification type", "restricted", 40],
  ["idNumber", "Identification number (Ghana Card)", "restricted", 40],
  ["ssnit", "SSNIT number", "restricted", 30],
  ["tin", "Tax identification number", "restricted", 30],
  ["bankName", "Bank", "restricted", 80],
  ["bankBranch", "Branch", "restricted", 80],
  ["bankAccountName", "Account name", "restricted", 100],
  ["bankAccountNumber", "Account number", "restricted", 30],
  ["momoNumber", "Mobile money number", "restricted", 20],
  ["emergencyName", "Emergency contact", "hr_admin", 100],
  ["emergencyRelation", "Relationship", "hr_admin", 40],
  ["emergencyPhone", "Emergency contact phone", "hr_admin", 30],
  ["notes", "Confidential HR notes", "restricted", 2000],
];
const SELF_EDITABLE = new Set(VAULT_FIELDS.map(([k]) => k).filter((k) => k !== "notes"));

function top(tree: Tree) {
  return [...tree.byId.values()].find((u) => u.kind === "holding" && !u.parentId) ?? null;
}

/**
 * The group's top admin, by a role actually given: the Developer switch reaches every part of
 * Centra but not the vault, so it never counts here (decided 2026-12-04).
 */
async function isTopAdmin(env: Env, tree: Tree, finance: Map<string, Role>, email: string): Promise<boolean> {
  const t = top(tree);
  return Boolean(t && atLeast(finance.get(t.id), "admin")) && (await realTopAdmin(env, tree, email));
}

async function granted(env: Env, email: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM vault_grants WHERE email_norm = ?").bind(normaliseEmail(email)).first());
}

async function isHrAdminAnywhere(env: Env, tree: Tree, email: string): Promise<boolean> {
  // The Developer switch makes someone HR admin everywhere, but never opens the vault: only a
  // role actually given (HR team or Admin) counts for them.
  if (await developerSwitch(env, email)) return hrTeamByRole(env, email);
  const hr = await moduleAccessFor(env, tree, email, "hr");
  return [...hr.values()].includes("admin");
}

/** What a caller may see of someone else's vault: all of it, the HR admin tier, or nothing. */
export async function reach(env: Env, tree: Tree, email: string): Promise<"all" | "hr_admin" | null> {
  if (await granted(env, email)) return "all";
  if (await isHrAdminAnywhere(env, tree, email)) return "hr_admin";
  return null;
}

function clean(raw: Record<string, unknown>, allowed: Set<string>) {
  const out: Record<string, string> = {};
  for (const [key, label, , max] of VAULT_FIELDS) {
    if (!allowed.has(key) || raw[key] === undefined) continue;
    const v = String(raw[key] ?? "").trim().replace(/[\u0000-\u0008\u000b-\u001f]/g, "");
    if (v.length > max) throw new InvoiceError(`${label} is too long`);
    if (key === "dateOfBirth" && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new InvoiceError("Give the date of birth as YYYY-MM-DD");
    out[key] = v;
  }
  return out;
}

async function load(env: Env, norm: string): Promise<{ data: Record<string, string>; updatedAt: string | null; updatedBy: string | null }> {
  const row = await env.DB.prepare("SELECT data, updated_at, updated_by FROM restricted_records WHERE email_norm = ?").bind(norm).first<{ data: string; updated_at: string; updated_by: string }>();
  return row ? { data: JSON.parse(row.data), updatedAt: row.updated_at, updatedBy: row.updated_by } : { data: {}, updatedAt: null, updatedBy: null };
}

export async function logRead(env: Env, reader: string, subject: string, action: "read" | "update", fields: string[], reason: string) {
  await env.DB.prepare("INSERT INTO restricted_reads (id, reader, subject, action, fields, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), reader, subject, action, fields.join(","), reason, nowIso()).run();
}

function fieldsView(data: Record<string, string>, tiers: Set<Tier>) {
  return VAULT_FIELDS.filter(([, , t]) => tiers.has(t)).map(([key, label, tier]) => ({ key, label, tier, value: data[key] ?? "" }));
}

/** The person's own vault: all fields except confidential HR notes about them. */
export async function myVault(env: Env, email: string) {
  const { data, updatedAt } = await load(env, normaliseEmail(email));
  return { fields: fieldsView(data, new Set<Tier>(["restricted", "hr_admin"])).filter((f) => f.key !== "notes"), updatedAt };
}

export async function saveMyVault(env: Env, email: string, body: Record<string, unknown>) {
  const norm = normaliseEmail(email);
  const current = await load(env, norm);
  const changes = clean(body, SELF_EDITABLE);
  const data = { ...current.data, ...changes };
  await env.DB.prepare(
    `INSERT INTO restricted_records (email_norm, data, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (email_norm) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(norm, JSON.stringify(data), email, nowIso())
    .run();
  return myVault(env, email);
}

function needReason(reason: unknown): string {
  const r = String(reason || "").trim().slice(0, 200);
  if (r.length < 5) throw new InvoiceError("Say why you are opening this record (it is logged for the access audit)");
  return r;
}

/** Open someone else's vault, with a reason. Logged. */
export async function readVault(env: Env, tree: Tree, caller: string, subjectEmail: string, reason: unknown) {
  const subject = normaliseEmail(subjectEmail);
  if (subject === normaliseEmail(caller)) return myVault(env, caller);
  const why = needReason(reason);
  const level = await reach(env, tree, caller);
  if (!level) throw new InvoiceError("Restricted records are open only to the people the group has named", 403);
  const user = await env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ?").bind(subject).first<{ email: string; name: string }>();
  if (!user) throw new InvoiceError("No one with that email", 404);
  const tiers = new Set<Tier>(level === "all" ? ["restricted", "hr_admin"] : ["hr_admin"]);
  const { data, updatedAt, updatedBy } = await load(env, subject);
  const fields = fieldsView(data, tiers);
  await logRead(env, caller, user.email, "read", fields.map((f) => f.key), why);
  return { person: user, fields, updatedAt, updatedBy, level };
}

/** Change someone else's vault, with a reason. Only for people with a full grant. Logged. */
export async function updateVault(env: Env, tree: Tree, caller: string, subjectEmail: string, body: Record<string, unknown>) {
  const subject = normaliseEmail(subjectEmail);
  if (subject === normaliseEmail(caller)) return saveMyVault(env, caller, body);
  const why = needReason(body.reason);
  if ((await reach(env, tree, caller)) !== "all") throw new InvoiceError("Changing restricted records needs a vault grant", 403);
  const user = await env.DB.prepare("SELECT email FROM users WHERE email_norm = ?").bind(subject).first<{ email: string }>();
  if (!user) throw new InvoiceError("No one with that email", 404);
  const changes = clean((body.fields || {}) as Record<string, unknown>, new Set(VAULT_FIELDS.map(([k]) => k)));
  const current = await load(env, subject);
  await env.DB.prepare(
    `INSERT INTO restricted_records (email_norm, data, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (email_norm) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(subject, JSON.stringify({ ...current.data, ...changes }), caller, nowIso())
    .run();
  await logRead(env, caller, user.email, "update", Object.keys(changes), why);
  return readVaultQuiet(env, user.email);
}

async function readVaultQuiet(env: Env, email: string) {
  const { data, updatedAt, updatedBy } = await load(env, normaliseEmail(email));
  return { fields: fieldsView(data, new Set<Tier>(["restricted", "hr_admin"])), updatedAt, updatedBy };
}

/** The top admin names who may open restricted records. */
export async function listGrants(env: Env, tree: Tree, finance: Map<string, Role>, caller: string) {
  if (!(await isTopAdmin(env, tree, finance, caller)) && !(await auditor(env, tree, caller))) throw new InvoiceError("The vault's grants are for the group's top admin and the auditors", 403);
  const { results } = await env.DB.prepare("SELECT u.email, u.name, u.title, g.granted_by, g.granted_at FROM vault_grants g JOIN users u ON u.email_norm = g.email_norm ORDER BY lower(u.name)").all<{ email: string; name: string; title: string; granted_by: string; granted_at: string }>();
  return { grants: results.map((r) => ({ email: r.email, name: r.name, title: r.title, grantedBy: r.granted_by, grantedAt: r.granted_at })), canGrant: await isTopAdmin(env, tree, finance, caller) };
}

export async function grantVault(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  if (!(await isTopAdmin(env, tree, finance, caller))) throw new InvoiceError("Only the group's top admin can give vault access", 403);
  const norm = normaliseEmail(String(body.email || ""));
  const user = await env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ? AND active = 1").bind(norm).first<{ email: string; name: string }>();
  if (!user) throw new InvoiceError("That person must use Centra", 404);
  await env.DB.prepare("INSERT INTO vault_grants (email_norm, granted_by, granted_at) VALUES (?, ?, ?) ON CONFLICT (email_norm) DO NOTHING").bind(norm, caller, nowIso()).run();
  return { granted: user };
}

export async function revokeVault(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  if (!(await isTopAdmin(env, tree, finance, caller))) throw new InvoiceError("Only the group's top admin can remove vault access", 403);
  const r = await env.DB.prepare("DELETE FROM vault_grants WHERE email_norm = ?").bind(normaliseEmail(String(body.email || ""))).run();
  if (!r.meta.changes) throw new InvoiceError("That person has no vault access", 404);
  return { revoked: String(body.email || "") };
}

/** The CISO and Internal Auditor read the access audit, as does the top admin. */
async function auditor(env: Env, tree: Tree, email: string): Promise<boolean> {
  const t = top(tree);
  if (!t) return false;
  for (const kind of ["ciso", "internal_auditor"]) {
    const h = await officeHolderFor(env, tree, t.id, kind);
    if (h && normaliseEmail(h.email) === normaliseEmail(email)) return true;
  }
  return false;
}

/** Who opened or changed which restricted records, between two dates (a quarter by default). */
export async function accessAudit(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, from: string, to: string) {
  if (!(await isTopAdmin(env, tree, finance, caller)) && !(await auditor(env, tree, caller))) throw new InvoiceError("The access audit is for the group's top admin, the CISO and the Internal Auditor", 403);
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const today = nowIso().slice(0, 10);
  const end = day.test(to) ? to : today;
  const startDefault = new Date(`${end}T00:00:00Z`);
  startDefault.setUTCMonth(startDefault.getUTCMonth() - 3);
  const start = day.test(from) ? from : startDefault.toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT r.reader, r.subject, r.action, r.fields, r.reason, r.at, a.name AS reader_name, b.name AS subject_name FROM restricted_reads r
     LEFT JOIN users a ON lower(a.email) = lower(r.reader) LEFT JOIN users b ON lower(b.email) = lower(r.subject)
     WHERE r.at >= ? AND r.at < ? ORDER BY r.at DESC LIMIT 1000`,
  )
    .bind(start, `${end}T99`)
    .all<{ reader: string; subject: string; action: string; fields: string; reason: string; at: string; reader_name: string | null; subject_name: string | null }>();
  return {
    from: start,
    to: end,
    entries: results.map((r) => ({ reader: r.reader, readerName: r.reader_name || r.reader, subject: r.subject, subjectName: r.subject_name || r.subject, action: r.action, fields: r.fields ? r.fields.split(",") : [], reason: r.reason, at: r.at })),
  };
}

/** Whether the caller can open others' vaults (for showing the menu item). */
export async function vaultReach(env: Env, tree: Tree, finance: Map<string, Role>, email: string) {
  return { open: await reach(env, tree, email), grants: await isTopAdmin(env, tree, finance, email), audit: (await isTopAdmin(env, tree, finance, email)) || (await auditor(env, tree, email)) };
}

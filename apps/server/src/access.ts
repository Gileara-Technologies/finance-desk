// One role model for every module (decided 2026-12-04, migration 0040). Each module is seen four
// ways, the same everywhere:
//   Staff    use Centra: their own requests, record, leave.
//   Manager  do their part: approve, see their company's records, their people.
//   Team     a module's team (Finance, HR, Procurement) runs that module and its settings.
//   Admin    sees everything and manages the platform: people, roles, units.
// A person holds one role per unit (Staff, Manager or Admin) and ticks for the teams they are on.
// A role covers the unit and every unit beneath it. A Developer reaches every part of Centra on
// every company while it is built, but not the private vault (pay, TIN, SSNIT, ID numbers).
//
// The permission checks still read the older per-module roles (memberships for Finance,
// module_roles for HR and Procurement). They are written from access_roles here, and only here.
import { InvoiceError, isApprovedFormat, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { cleanName, cleanTitle } from "./people";
import { alertSecurity } from "./security";
import { requireRole, type Role, type Tree } from "./units";

export type AccessRole = "staff" | "manager" | "admin";
export const ACCESS_ROLES: AccessRole[] = ["staff", "manager", "admin"];
export type Team = "finance" | "hr" | "procurement" | "inventory" | "projects";
export const TEAMS: Team[] = ["finance", "hr", "procurement", "inventory", "projects"];
export type Teams = Record<Team, boolean>;
export interface Access {
  role: AccessRole;
  teams: Teams;
}

export const ACCESS_LABEL: Record<AccessRole, string> = { staff: "Staff", manager: "Manager", admin: "Admin" };
export const TEAM_LABEL: Record<Team, string> = {
  finance: "Finance team",
  hr: "HR team",
  procurement: "Procurement team",
  inventory: "Inventory team",
  projects: "Projects team",
};

/** What each role and team does, for the People page. The same in every module. */
export const ACCESS_GUIDE = [
  { key: "staff", label: "Staff", can: ["Uses Centra: raises their own requests, keeps their record, asks for leave", "Sees their own items in every module"] },
  { key: "manager", label: "Manager", can: ["Everything Staff can", "Approves requests and leave", "Sees their company's records, budgets and reports, and their people"] },
  { key: "team", label: "Module team", can: ["Finance, HR, Procurement, Inventory or Projects team: runs that module", "Does the module's work and changes its settings and approval chains", "On top of the person's role"] },
  { key: "admin", label: "Admin", can: ["Sees everything, on every module", "Manages the platform: people, roles, companies and units"] },
  { key: "developer", label: "Developer", can: ["Reaches every part of Centra on every company while it is built", "Not the private vault: pay, TIN, SSNIT and ID numbers keep their own grant"] },
];

const RANK: Record<AccessRole, number> = { staff: 1, manager: 2, admin: 3 };
const noTeams = (): Teams => ({ finance: false, hr: false, procurement: false, inventory: false, projects: false });
const allTeams = (): Teams => ({ finance: true, hr: true, procurement: true, inventory: true, projects: true });

/** The older per-module roles one Access gives. Mirrors migration 0040, 0044 and 0048. */
export function deriveRoles(a: Access): { finance: Role; hr: string; procurement: string; inventory: string; projects: string } {
  const admin = a.role === "admin";
  return {
    finance: admin ? "admin" : a.teams.finance ? "finance" : a.role === "manager" ? "approver" : "staff",
    hr: admin || a.teams.hr ? "admin" : a.role === "manager" ? "manager" : "employee",
    procurement: admin || a.teams.procurement ? "admin" : a.role === "manager" ? "approver" : "requester",
    inventory: admin ? "admin" : a.role === "manager" ? "inventory_manager" : a.teams.inventory ? "storekeeper" : "staff",
    projects: admin ? "admin" : a.role === "manager" ? "manager" : a.teams.projects ? "lead" : "staff",
  };
}

/** The old role names, still accepted from older apps: a Finance role in the new model. */
export function fromFinanceRole(role: string): { role: AccessRole; financeTeam: boolean } | null {
  if (role === "staff") return { role: "staff", financeTeam: false };
  if (role === "viewer" || role === "approver") return { role: "manager", financeTeam: false };
  if (role === "finance") return { role: "manager", financeTeam: true };
  if (role === "admin") return { role: "admin", financeTeam: false };
  return null;
}

interface Row {
  email_norm: string;
  entity_id: string;
  role: AccessRole;
  finance_team: number;
  hr_team: number;
  procurement_team: number;
  inventory_team?: number;
  projects_team?: number;
}
const toAccess = (r: Row): Access => ({
  role: r.role,
  teams: {
    finance: Boolean(r.finance_team),
    hr: Boolean(r.hr_team),
    procurement: Boolean(r.procurement_team),
    inventory: Boolean(r.inventory_team),
    projects: Boolean(r.projects_team),
  },
});
const roots = (tree: Tree) => [...tree.byId.values()].filter((u) => !u.parentId).map((u) => u.id);

async function isDeveloper(env: Env, norm: string): Promise<boolean> {
  return Boolean((await env.DB.prepare("SELECT developer FROM users WHERE email_norm = ? AND active = 1").bind(norm).first<{ developer: number }>())?.developer);
}

/** What a person holds on one unit as given (not spread down the tree), Developer included. */
async function heldOn(env: Env, tree: Tree, norm: string, unitId: string): Promise<Access | null> {
  if (roots(tree).includes(unitId) && (await isDeveloper(env, norm))) return { role: "admin", teams: allTeams() };
  const r = await env.DB.prepare("SELECT * FROM access_roles WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).first<Row>();
  return r ? toAccess(r) : null;
}

/**
 * What a person holds on a unit, as given: their access_roles row, or, for roles written before
 * it (older data, tests), read back from the older per-module roles the same way migration 0040 does.
 */
export async function givenOn(env: Env, norm: string, unitId: string): Promise<Access | null> {
  const r = await env.DB.prepare("SELECT * FROM access_roles WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).first<Row>();
  if (r) return toAccess(r);
  const f = await env.DB.prepare("SELECT role FROM memberships WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).first<{ role: string }>();
  const { results: m } = await env.DB.prepare("SELECT module, role FROM module_roles WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).all<{ module: string; role: string }>();
  if (!f && !m.length) return null;
  const hr = m.find((x) => x.module === "hr")?.role;
  const pr = m.find((x) => x.module === "procurement")?.role;
  const inv = m.find((x) => x.module === "inventory")?.role;
  const prj = m.find((x) => x.module === "projects")?.role;
  const role: AccessRole = f?.role === "admin" ? "admin" : ["viewer", "approver", "finance"].includes(f?.role ?? "") || hr === "manager" || pr === "approver" || inv === "inventory_manager" || prj === "manager" ? "manager" : "staff";
  return {
    role,
    teams: {
      finance: f?.role === "finance",
      hr: hr === "officer" || hr === "admin",
      procurement: pr === "buyer" || pr === "admin",
      inventory: inv === "storekeeper" || inv === "inventory_manager" || inv === "admin",
      projects: prj === "lead" || prj === "manager" || prj === "admin",
    },
  };
}

/** What someone holds on a company after a part of it merges in: nothing is lowered, and admin of the part is Manager of the whole. */
export function mergeAccess(whole: Access | null, part: Access): Access {
  const carried: AccessRole = part.role === "admin" ? "manager" : part.role;
  const role = whole && RANK[whole.role] >= RANK[carried] ? whole.role : carried;
  const teams = noTeams();
  for (const t of TEAMS) teams[t] = Boolean(whole?.teams[t]) || part.teams[t];
  return { role, teams };
}

/** The writes that give a person this Access on a unit, for a caller that batches them. */
export function applyRoleStatements(env: Env, norm: string, unitId: string, a: Access, by: string): D1PreparedStatement[] {
  const now = nowIso();
  const d = deriveRoles(a);
  const t = a.teams;
  return [
    env.DB.prepare(
      `INSERT INTO access_roles (email_norm, entity_id, role, finance_team, hr_team, procurement_team, inventory_team, projects_team, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role, finance_team = excluded.finance_team, hr_team = excluded.hr_team, procurement_team = excluded.procurement_team, inventory_team = excluded.inventory_team, projects_team = excluded.projects_team, granted_by = excluded.granted_by, granted_at = excluded.granted_at`,
    ).bind(norm, unitId, a.role, Number(t.finance), Number(t.hr), Number(t.procurement), Number(t.inventory), Number(t.projects), by, now),
    env.DB.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role").bind(norm, unitId, d.finance),
    ...(["hr", "procurement", "inventory", "projects"] as const).map((module) =>
      env.DB.prepare(
        `INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (email_norm, entity_id, module) DO UPDATE SET role = excluded.role, granted_at = excluded.granted_at`,
      ).bind(norm, unitId, module, d[module], by, now),
    ),
  ];
}

/** Rewrite the older module roles for one person on one unit from what they hold now. */
export async function applyAccess(env: Env, tree: Tree, norm: string, unitId: string) {
  const a = await heldOn(env, tree, norm, unitId);
  if (!a) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM memberships WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId),
      env.DB.prepare("DELETE FROM module_roles WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId),
    ]);
    return;
  }
  const d = deriveRoles(a);
  const now = nowIso();
  const mod = (module: string, role: string) =>
    env.DB.prepare(
      `INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, ?, ?, 'centra', ?)
       ON CONFLICT (email_norm, entity_id, module) DO UPDATE SET role = excluded.role, granted_at = excluded.granted_at`,
    ).bind(norm, unitId, module, role, now);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role").bind(norm, unitId, d.finance),
    mod("hr", d.hr),
    mod("procurement", d.procurement),
    mod("inventory", d.inventory),
    mod("projects", d.projects),
  ]);
}

/** Effective access on every unit, a role covering its subtree: the highest role, every team held. */
export async function accessView(env: Env, tree: Tree, email: string): Promise<Map<string, Access>> {
  const norm = normaliseEmail(email);
  const { results } = await env.DB.prepare("SELECT * FROM access_roles WHERE email_norm = ?").bind(norm).all<Row>();
  const given = results.filter((r) => tree.byId.has(r.entity_id)).map((r) => ({ unitId: r.entity_id, access: toAccess(r) }));
  if (await isDeveloper(env, norm)) for (const id of roots(tree)) given.push({ unitId: id, access: { role: "admin", teams: allTeams() } });
  const out = new Map<string, Access>();
  for (const g of given) {
    for (const u of tree.subtree(g.unitId)) {
      const cur = out.get(u.id) ?? { role: "staff" as AccessRole, teams: noTeams() };
      const has = out.has(u.id);
      out.set(u.id, {
        role: !has || RANK[g.access.role] > RANK[cur.role] ? g.access.role : cur.role,
        teams: {
          finance: cur.teams.finance || g.access.teams.finance,
          hr: cur.teams.hr || g.access.teams.hr,
          procurement: cur.teams.procurement || g.access.teams.procurement,
          inventory: cur.teams.inventory || g.access.teams.inventory,
          projects: cur.teams.projects || g.access.teams.projects,
        },
      });
    }
  }
  return out;
}

/** Every role many people hold, as given, keyed by normalised email, and who is a Developer. */
export async function accessOf(env: Env, emails: string[]) {
  const out = new Map<string, { unitId: string; role: AccessRole; teams: Teams }[]>();
  const developers = new Set<string>();
  const norms = [...new Set(emails.map(normaliseEmail))];
  for (let i = 0; i < norms.length; i += 80) {
    const part = norms.slice(i, i + 80);
    const marks = part.map(() => "?").join(",");
    const { results } = await env.DB.prepare(`SELECT * FROM access_roles WHERE email_norm IN (${marks}) ORDER BY entity_id`).bind(...part).all<Row>();
    for (const r of results) {
      const list = out.get(r.email_norm) ?? [];
      list.push({ unitId: r.entity_id, ...toAccess(r) });
      out.set(r.email_norm, list);
    }
    const dev = await env.DB.prepare(`SELECT email_norm FROM users WHERE developer = 1 AND email_norm IN (${marks})`).bind(...part).all<{ email_norm: string }>();
    for (const d of dev.results) developers.add(d.email_norm);
  }
  return { access: out, developers };
}

function cleanTeams(raw: unknown, base: Teams = noTeams()): Teams {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    finance: t.finance === undefined ? base.finance : Boolean(t.finance),
    hr: t.hr === undefined ? base.hr : Boolean(t.hr),
    procurement: t.procurement === undefined ? base.procurement : Boolean(t.procurement),
    inventory: t.inventory === undefined ? base.inventory : Boolean(t.inventory),
    projects: t.projects === undefined ? base.projects : Boolean(t.projects),
  };
}

/** Make sure the person exists (adding them with the name and title given), and is switched on. */
async function ensurePerson(env: Env, body: Record<string, unknown>) {
  const email = String(body.email || "").trim().toLowerCase();
  if (!isApprovedFormat(email)) throw new InvoiceError("Enter a valid email address");
  const norm = normaliseEmail(email);
  const name = cleanName(body.name);
  const title = cleanTitle(body.title);
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO users (email_norm, email, name, title, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT (email_norm) DO UPDATE SET
       name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE users.name END,
       title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE users.title END,
       active = 1, updated_at = excluded.updated_at`,
  )
    .bind(norm, email, name, title, now, now)
    .run();
  const user = (await env.DB.prepare("SELECT email, name, title FROM users WHERE email_norm = ?").bind(norm).first<{ email: string; name: string; title: string }>())!;
  return { norm, ...user };
}

/**
 * An admin on the unit gives a person a role there and the teams they are on (adding the person
 * if they are new). Teams not mentioned keep what the person had.
 */
export async function giveAccess(env: Env, tree: Tree, access: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  if (!tree.byId.has(unitId)) throw new InvoiceError("Choose the company or unit", 404);
  requireRole(access, unitId, "admin");
  const role = String(body.role || "") as AccessRole;
  if (!ACCESS_ROLES.includes(role)) throw new InvoiceError("Choose a role: Staff, Manager or Admin");
  const person = await ensurePerson(env, body);
  const before = await givenOn(env, person.norm, unitId);
  if (before?.role === "admin" && role !== "admin" && person.norm === normaliseEmail(caller)) throw new InvoiceError("You cannot lower your own admin role. Ask another admin.", 409);
  const teams = cleanTeams(body.teams, before?.teams ?? noTeams());
  await env.DB.prepare(
    `INSERT INTO access_roles (email_norm, entity_id, role, finance_team, hr_team, procurement_team, inventory_team, projects_team, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (email_norm, entity_id) DO UPDATE SET role = excluded.role, finance_team = excluded.finance_team, hr_team = excluded.hr_team,
       procurement_team = excluded.procurement_team, inventory_team = excluded.inventory_team, projects_team = excluded.projects_team, granted_by = excluded.granted_by, granted_at = excluded.granted_at`,
  )
    .bind(person.norm, unitId, role, teams.finance ? 1 : 0, teams.hr ? 1 : 0, teams.procurement ? 1 : 0, teams.inventory ? 1 : 0, teams.projects ? 1 : 0, caller, nowIso())
    .run();
  await applyAccess(env, tree, person.norm, unitId);
  const label = describe({ role, teams });
  const changed = !before || before.role !== role || (Object.keys(teams) as (keyof Teams)[]).some((t) => Boolean(before.teams[t]) !== Boolean(teams[t]));
  // The person is already told they have a new role; their admins are told too.
  if (changed) await alertSecurity(env, { email: person.email, includePerson: false, unitId, title: `${person.name || person.email} is now ${label} on ${tree.get(unitId).name}`, body: `${caller} changed this access. Check that it was meant.` }, tree);
  return { granted: { email: person.email, name: person.name, title: person.title, unitId, role, teams, label: describe({ role, teams }) } };
}

/**
 * Grant default Staff access on a company/unit when HR onboards or adds an employee,
 * unless they already hold access covering that unit. Opens Centra sign-in for any valid email.
 */
export async function ensureDefaultStaffAccess(
  env: Env,
  tree: Tree,
  opts: { email: string; unitId: string; name?: string; title?: string; grantedBy: string },
): Promise<boolean> {
  const email = String(opts.email || "").trim().toLowerCase();
  if (!isApprovedFormat(email) || !tree.byId.has(opts.unitId)) return false;
  const person = await ensurePerson(env, { email, name: opts.name || "", title: opts.title || "" });
  const existing = await accessView(env, tree, person.email);
  if (existing.has(opts.unitId)) return false;
  await env.DB.prepare(
    `INSERT INTO access_roles (email_norm, entity_id, role, finance_team, hr_team, procurement_team, inventory_team, projects_team, granted_by, granted_at)
     VALUES (?, ?, 'staff', 0, 0, 0, 0, 0, ?, ?)
     ON CONFLICT (email_norm, entity_id) DO NOTHING`,
  )
    .bind(person.norm, opts.unitId, opts.grantedBy, nowIso())
    .run();
  await applyAccess(env, tree, person.norm, opts.unitId);
  return true;
}

/** Change only some teams (or raise the role) for a person on a unit, keeping the rest. */
export async function adjustAccess(env: Env, tree: Tree, access: Map<string, Role>, caller: string, body: Record<string, unknown>, change: { atLeast?: AccessRole; teams?: Partial<Teams> }) {
  const unitId = String(body.unitId || "");
  const norm = normaliseEmail(String(body.email || ""));
  const cur: Access = (await givenOn(env, norm, unitId)) ?? { role: "staff", teams: noTeams() };
  const role = change.atLeast && RANK[change.atLeast] > RANK[cur.role] ? change.atLeast : cur.role;
  return giveAccess(env, tree, access, caller, { ...body, role, teams: { ...cur.teams, ...change.teams } });
}

/** Remove a person's role on a unit. With nothing left anywhere, their sessions end. */
export async function removeAccess(env: Env, tree: Tree, access: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  requireRole(access, unitId, "admin");
  const norm = normaliseEmail(String(body.email || ""));
  const own = await givenOn(env, norm, unitId);
  if (norm === normaliseEmail(caller) && own?.role === "admin") throw new InvoiceError("You cannot remove your own admin role. Ask another admin.", 409);
  const r = await env.DB.prepare("DELETE FROM access_roles WHERE email_norm = ? AND entity_id = ?").bind(norm, unitId).run();
  // Rows written before access_roles (tests, older data) go too.
  await applyAccess(env, tree, norm, unitId);
  if (r.meta.changes) await alertSecurity(env, { email: String(body.email || ""), unitId, title: `${String(body.email || "")} was removed from ${tree.get(unitId).name}`, body: `${caller} took this access away.` }, tree);
  const left = await remaining(env, norm);
  if (!left) await env.DB.prepare("DELETE FROM sessions WHERE email = (SELECT email FROM users WHERE email_norm = ?)").bind(norm).run();
  return { revoked: { unitId, email: String(body.email || "") }, removed: Boolean(r.meta.changes), remainingRoles: left };
}

async function remaining(env: Env, norm: string): Promise<number> {
  const n = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM access_roles WHERE email_norm = ?1) + (SELECT COUNT(*) FROM memberships WHERE email_norm = ?1) + (SELECT developer FROM users WHERE email_norm = ?1) AS n").bind(norm).first<{ n: number }>();
  return n?.n ?? 0;
}

/** The group's top admin by a role actually given, not by the Developer switch. */
export async function realTopAdmin(env: Env, tree: Tree, email: string): Promise<boolean> {
  const ids = roots(tree);
  if (!ids.length) return false;
  const r = await env.DB.prepare(`SELECT 1 AS x FROM access_roles WHERE email_norm = ? AND role = 'admin' AND entity_id IN (${ids.map(() => "?").join(",")})`).bind(normaliseEmail(email), ...ids).first();
  if (r) return true;
  // Before access_roles existed (and in tests that write roles directly): a Finance admin there,
  // unless that admin role comes only from the Developer switch.
  if (await isDeveloper(env, normaliseEmail(email))) return false;
  const m = await env.DB.prepare(`SELECT 1 AS x FROM memberships WHERE email_norm = ? AND role = 'admin' AND entity_id IN (${ids.map(() => "?").join(",")})`).bind(normaliseEmail(email), ...ids).first();
  return Boolean(m);
}

/** Whether the Developer switch is on for someone. */
export async function developerSwitch(env: Env, email: string): Promise<boolean> {
  return isDeveloper(env, normaliseEmail(email));
}

/** HR team or Admin on some unit, by a role actually given (not the Developer switch). */
export async function hrTeamByRole(env: Env, email: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM access_roles WHERE email_norm = ? AND (role = 'admin' OR hr_team = 1)").bind(normaliseEmail(email)).first());
}

/** Inventory team or Admin on some unit, by a role actually given (not the Developer switch). */
export async function inventoryTeamByRole(env: Env, email: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM access_roles WHERE email_norm = ? AND (role = 'admin' OR inventory_team = 1)").bind(normaliseEmail(email)).first());
}

/** Projects team or Admin on some unit, by a role actually given (not the Developer switch). */
export async function projectsTeamByRole(env: Env, email: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM access_roles WHERE email_norm = ? AND (role = 'admin' OR projects_team = 1)").bind(normaliseEmail(email)).first());
}

/** The group's top admin switches the Developer role on or off for someone. */
export async function setDeveloper(env: Env, tree: Tree, caller: string, body: Record<string, unknown>) {
  if (!(await realTopAdmin(env, tree, caller))) throw new InvoiceError("Only the group's top admin can switch the Developer role", 403);
  const on = Boolean(body.on);
  const norm = normaliseEmail(String(body.email || ""));
  if (on) await ensurePerson(env, body);
  const r = await env.DB.prepare("UPDATE users SET developer = ?, updated_at = ? WHERE email_norm = ?").bind(on ? 1 : 0, nowIso(), norm).run();
  if (!r.meta.changes) throw new InvoiceError("No one with that email", 404);
  for (const id of roots(tree)) await applyAccess(env, tree, norm, id);
  if (!on && !(await remaining(env, norm))) await env.DB.prepare("DELETE FROM sessions WHERE email = (SELECT email FROM users WHERE email_norm = ?)").bind(norm).run();
  return { email: String(body.email || ""), developer: on };
}

export function describe(a: Access): string {
  const teams = TEAMS.filter((t) => a.teams[t]).map((t) => TEAM_LABEL[t]);
  return [ACCESS_LABEL[a.role], ...teams].join(", ");
}

// The suite's modules (Finance, HR, Procurement), which ones each company uses, and the role a
// person holds in each module per unit. Finance roles stay in memberships, as before; HR and
// Procurement roles are kept here. A role covers the unit and everything beneath it.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { atLeast, type Role, type Tree } from "./units";

export type Module = "finance" | "hr" | "procurement";
export const MODULES: Module[] = ["finance", "hr", "procurement"];
export type ModuleWithRoles = "hr" | "procurement";

/** Roles per module, lowest first. */
export const MODULE_ROLES: Record<ModuleWithRoles, string[]> = {
  hr: ["employee", "manager", "officer", "admin"],
  procurement: ["requester", "buyer", "approver", "admin"],
};

export const MODULE_ROLE_LABEL: Record<string, string> = {
  "hr:employee": "Employee",
  "hr:manager": "Manager",
  "hr:officer": "HR officer",
  "hr:admin": "HR admin",
  "procurement:requester": "Requester",
  "procurement:buyer": "Buyer",
  "procurement:approver": "Approver",
  "procurement:admin": "Procurement admin",
};

export const MODULE_ROLE_GUIDE = [
  { module: "hr", role: "employee", label: "Employee", does: "Sees their own record, payslips and leave (from 0.17)." },
  { module: "hr", role: "manager", label: "Manager", does: "Sees and approves for the people who report to them." },
  { module: "hr", role: "officer", label: "HR officer", does: "Keeps staff records, the organisation and reporting lines." },
  { module: "hr", role: "admin", label: "HR admin", does: "Everything an HR officer does, plus HR roles and the HR approval chains." },
  { module: "procurement", role: "requester", label: "Requester", does: "Raises purchase requisitions (from 0.18)." },
  { module: "procurement", role: "buyer", label: "Buyer", does: "Gets quotes and raises purchase orders." },
  { module: "procurement", role: "approver", label: "Approver", does: "Approves requisitions and orders." },
  { module: "procurement", role: "admin", label: "Procurement admin", does: "Procurement roles, suppliers and the procurement approval chains." },
];

export function isModuleWithRoles(m: unknown): m is ModuleWithRoles {
  return m === "hr" || m === "procurement";
}

function rank(module: ModuleWithRoles, role: string | undefined): number {
  return role ? MODULE_ROLES[module].indexOf(role) + 1 : 0;
}

export function moduleAtLeast(module: ModuleWithRoles, role: string | undefined, needed: string): boolean {
  return rank(module, role) >= rank(module, needed) && rank(module, role) > 0;
}

/** Effective role in one module on every unit, with a role covering the subtree. */
export async function moduleAccessFor(env: Env, tree: Tree, email: string, module: ModuleWithRoles): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(
    "SELECT m.entity_id, m.role FROM module_roles m JOIN users u ON u.email_norm = m.email_norm WHERE m.email_norm = ? AND m.module = ? AND u.active = 1",
  )
    .bind(normaliseEmail(email), module)
    .all<{ entity_id: string; role: string }>();
  const out = new Map<string, string>();
  for (const m of results) {
    if (!tree.byId.has(m.entity_id)) continue;
    for (const u of tree.subtree(m.entity_id)) {
      if (rank(module, m.role) > rank(module, out.get(u.id))) out.set(u.id, m.role);
    }
  }
  return out;
}

/** Every module role the person holds, as given (not spread down the tree). */
export async function moduleRolesOf(env: Env, email: string) {
  const { results } = await env.DB.prepare("SELECT entity_id, module, role FROM module_roles WHERE email_norm = ? ORDER BY module, entity_id").bind(normaliseEmail(email)).all<{ entity_id: string; module: ModuleWithRoles; role: string }>();
  return results.map((r) => ({ unitId: r.entity_id, module: r.module, role: r.role }));
}

/** Module roles of many people at once, keyed by normalised email. */
export async function moduleRolesFor(env: Env, emails: string[]) {
  const out = new Map<string, { unitId: string; module: ModuleWithRoles; role: string }[]>();
  const norms = [...new Set(emails.map(normaliseEmail))];
  for (let i = 0; i < norms.length; i += 80) {
    const part = norms.slice(i, i + 80);
    const { results } = await env.DB.prepare(`SELECT email_norm, entity_id, module, role FROM module_roles WHERE email_norm IN (${part.map(() => "?").join(",")})`).bind(...part).all<{ email_norm: string; entity_id: string; module: ModuleWithRoles; role: string }>();
    for (const r of results) {
      const list = out.get(r.email_norm) ?? [];
      list.push({ unitId: r.entity_id, module: r.module, role: r.role });
      out.set(r.email_norm, list);
    }
  }
  return out;
}

/**
 * Who may give a role in a module on a unit: a Finance admin there (the group's admins), or the
 * module's own admin there.
 */
async function mayGrant(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, unitId: string, module: ModuleWithRoles): Promise<boolean> {
  if (atLeast(finance.get(unitId), "admin")) return true;
  const own = await moduleAccessFor(env, tree, caller, module);
  return own.get(unitId) === "admin";
}

/**
 * Give a person a role in HR or Procurement on a unit. For now they must already sign in to
 * Centra (hold a Finance role somewhere); from 0.17 an HR role alone will be enough.
 */
export async function grantModuleRole(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  const module = body.module;
  const role = String(body.role || "");
  if (!isModuleWithRoles(module)) throw new InvoiceError("Choose the HR or Procurement module");
  if (!tree.byId.has(unitId)) throw new InvoiceError("That unit does not exist", 404);
  if (!MODULE_ROLES[module].includes(role)) throw new InvoiceError(`Choose a role: ${MODULE_ROLES[module].map((r) => MODULE_ROLE_LABEL[`${module}:${r}`]).join(", ")}`);
  if (!(await mayGrant(env, tree, finance, caller, unitId, module))) throw new InvoiceError(`Giving ${module === "hr" ? "HR" : "Procurement"} roles here needs the admin role or the module's admin role on this unit`, 403);
  const norm = normaliseEmail(String(body.email || ""));
  const user = await env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ? AND active = 1").bind(norm).first<{ email: string; name: string }>();
  if (!user) throw new InvoiceError("Add the person to Centra first, then give them a module role", 404);
  await env.DB.prepare(
    `INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (email_norm, entity_id, module) DO UPDATE SET role = excluded.role, granted_by = excluded.granted_by, granted_at = excluded.granted_at`,
  )
    .bind(norm, unitId, module, role, caller, nowIso())
    .run();
  return { granted: { email: user.email, name: user.name, unitId, module, role, label: MODULE_ROLE_LABEL[`${module}:${role}`] } };
}

export async function revokeModuleRole(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  const module = body.module;
  if (!isModuleWithRoles(module)) throw new InvoiceError("Choose the HR or Procurement module");
  if (!(await mayGrant(env, tree, finance, caller, unitId, module))) throw new InvoiceError("Removing this role needs the admin role or the module's admin role on this unit", 403);
  const norm = normaliseEmail(String(body.email || ""));
  if (norm === normaliseEmail(caller) && !atLeast(finance.get(unitId), "admin")) throw new InvoiceError("Ask another admin to remove your own module role", 409);
  const r = await env.DB.prepare("DELETE FROM module_roles WHERE email_norm = ? AND entity_id = ? AND module = ?").bind(norm, unitId, module).run();
  if (!r.meta.changes) throw new InvoiceError("That person has no such role on this unit", 404);
  return { revoked: { email: String(body.email || ""), unitId, module } };
}

/** Which modules a unit uses: the nearest setting on the unit or above it; on by default. */
export async function modulesOf(env: Env, tree: Tree, unitId: string): Promise<Record<Module, boolean>> {
  const chain = tree.chain(unitId).map((u) => u.id);
  const out: Record<Module, boolean> = { finance: true, hr: true, procurement: true };
  if (!chain.length) return out;
  const { results } = await env.DB.prepare(`SELECT entity_id, module, enabled FROM entity_modules WHERE entity_id IN (${chain.map(() => "?").join(",")})`).bind(...chain).all<{ entity_id: string; module: Module; enabled: number }>();
  for (const m of MODULES) {
    for (const id of chain) {
      const row = results.find((r) => r.entity_id === id && r.module === m);
      if (row) {
        out[m] = Boolean(row.enabled);
        break;
      }
    }
  }
  return out;
}

/** A Finance admin on the unit switches a module on or off for it (and the units beneath it). */
export async function setModule(env: Env, finance: Map<string, Role>, caller: string, unitId: string, body: Record<string, unknown>) {
  if (!atLeast(finance.get(unitId), "admin")) throw new InvoiceError("Switching modules needs the admin role on this unit", 403);
  const module = body.module as Module;
  if (!MODULES.includes(module)) throw new InvoiceError("Choose Finance, HR or Procurement");
  if (module === "finance" && !body.enabled) throw new InvoiceError("Finance cannot be switched off: the books depend on it", 409);
  await env.DB.prepare(
    `INSERT INTO entity_modules (entity_id, module, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (entity_id, module) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(unitId, module, body.enabled ? 1 : 0, caller, nowIso())
    .run();
  return { unitId, module, enabled: Boolean(body.enabled) };
}

/** For /api/me: each visible unit's modules and this person's HR and Procurement roles there. */
export async function moduleViewFor(env: Env, tree: Tree, email: string, unitIds: string[]) {
  const hr = await moduleAccessFor(env, tree, email, "hr");
  const procurement = await moduleAccessFor(env, tree, email, "procurement");
  const out: Record<string, { modules: Record<Module, boolean>; hr: string | null; procurement: string | null }> = {};
  for (const id of unitIds) out[id] = { modules: await modulesOf(env, tree, id), hr: hr.get(id) ?? null, procurement: procurement.get(id) ?? null };
  return out;
}

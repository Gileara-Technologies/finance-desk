// The suite's modules (Finance, HR, Procurement, Inventory, Projects), which ones each company uses, and
// the role a person holds in each module per unit. Finance roles stay in memberships, as before;
// HR, Procurement, Inventory and Projects roles are kept here. A role covers the unit and everything beneath it.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { atLeast, type Role, type Tree } from "./units";

export type Module = "finance" | "hr" | "procurement" | "inventory" | "projects";
export const MODULES: Module[] = ["finance", "hr", "procurement", "inventory", "projects"];
export type ModuleWithRoles = "hr" | "procurement" | "inventory" | "projects";

/** Roles per module, lowest first. */
export const MODULE_ROLES: Record<ModuleWithRoles, string[]> = {
  hr: ["employee", "manager", "officer", "admin"],
  procurement: ["requester", "buyer", "approver", "admin"],
  inventory: ["staff", "storekeeper", "inventory_manager", "admin"],
  projects: ["staff", "lead", "manager", "admin"],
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
  "inventory:staff": "Staff",
  "inventory:storekeeper": "Storekeeper",
  "inventory:inventory_manager": "Inventory manager",
  "inventory:admin": "Inventory admin",
  "projects:staff": "Staff",
  "projects:lead": "Project lead",
  "projects:manager": "Projects manager",
  "projects:admin": "Projects admin",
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
  { module: "inventory", role: "staff", label: "Staff", does: "Browses catalogue, raises stock requisitions, acknowledges receipts and views own custody items." },
  { module: "inventory", role: "storekeeper", label: "Storekeeper", does: "Receives goods (GRNs), issues approved requisitions, runs transfers, stocktakes and asset maintenance." },
  { module: "inventory", role: "inventory_manager", label: "Inventory manager", does: "Manages catalogue and warehouses, approves requisitions and stocktake variances, assigns and retires assets." },
  { module: "inventory", role: "admin", label: "Inventory admin", does: "Full Inventory and Fixed Asset configuration, cross-entity oversight and audit controls." },
  { module: "projects", role: "staff", label: "Staff", does: "Creates and updates own or assigned tasks, comments, and views public and department boards." },
  { module: "projects", role: "lead", label: "Project lead", does: "Coordinates projects, manages department workflows, and assigns cross-department tasks." },
  { module: "projects", role: "manager", label: "Projects manager", does: "Manages departments, projects, task closures and deletions, and portfolio oversight." },
  { module: "projects", role: "admin", label: "Projects admin", does: "Full Projects configuration, cross-entity department management, and audit oversight." },
];

export function isModuleWithRoles(m: unknown): m is ModuleWithRoles {
  return m === "hr" || m === "procurement" || m === "inventory" || m === "projects";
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
  if (module === "inventory") {
    const today = nowIso().slice(0, 10);
    const { results: heads } = await env.DB.prepare(
      `SELECT o.entity_id FROM office_holders h JOIN offices o ON o.id = h.office_id
       WHERE h.email_norm = ? AND o.kind = 'head_inventory' AND h.starts_on <= ? AND (h.ends_on IS NULL OR h.ends_on > ?)`,
    )
      .bind(normaliseEmail(email), today, today)
      .all<{ entity_id: string }>();
    for (const h of heads) {
      if (!tree.byId.has(h.entity_id)) continue;
      for (const u of tree.subtree(h.entity_id)) {
        if (rank("inventory", "inventory_manager") > rank("inventory", out.get(u.id))) out.set(u.id, "inventory_manager");
      }
    }
  }
  if (module === "projects") {
    // Heading a department or team is enough to give its people work.
    const { results: leads } = await env.DB.prepare("SELECT DISTINCT entity_id FROM org_units WHERE head_norm = ? AND active = 1").bind(normaliseEmail(email)).all<{ entity_id: string }>();
    for (const l of leads) {
      if (!tree.byId.has(tree.resolve(l.entity_id))) continue;
      for (const u of tree.subtree(tree.resolve(l.entity_id))) {
        if (rank(module, "staff") > rank(module, out.get(u.id))) out.set(u.id, "staff");
      }
    }
    const today = nowIso().slice(0, 10);
    const { results: heads } = await env.DB.prepare(
      `SELECT o.entity_id FROM office_holders h JOIN offices o ON o.id = h.office_id
       WHERE h.email_norm = ? AND o.kind = 'head_projects' AND h.starts_on <= ? AND (h.ends_on IS NULL OR h.ends_on > ?)`,
    )
      .bind(normaliseEmail(email), today, today)
      .all<{ entity_id: string }>();
    for (const h of heads) {
      if (!tree.byId.has(h.entity_id)) continue;
      for (const u of tree.subtree(h.entity_id)) {
        if (rank("projects", "manager") > rank("projects", out.get(u.id))) out.set(u.id, "manager");
      }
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
 * An older app's HR, Procurement, Inventory or Projects role, as a change in the one role model: a manager role
 * raises the person to Manager; a module team role puts them on the team; a base role takes them off it.
 */
export function moduleRoleChange(body: Record<string, unknown>): { atLeast?: "manager"; teams: Partial<Record<ModuleWithRoles, boolean>> } {
  const module = body.module;
  const role = String(body.role || "");
  if (!isModuleWithRoles(module)) throw new InvoiceError("Choose the HR, Procurement, Inventory or Projects module");
  if (!MODULE_ROLES[module].includes(role)) throw new InvoiceError(`Choose a role: ${MODULE_ROLES[module].map((r) => MODULE_ROLE_LABEL[`${module}:${r}`]).join(", ")}`);
  const team =
    module === "hr"
      ? ["officer", "admin"].includes(role)
      : module === "procurement"
        ? ["buyer", "admin"].includes(role)
        : module === "inventory"
          ? ["storekeeper", "inventory_manager", "admin"].includes(role)
          : ["lead", "manager", "admin"].includes(role);
  const manager =
    module === "hr"
      ? role === "manager"
      : module === "procurement"
        ? role === "approver"
        : module === "inventory"
          ? role === "inventory_manager"
          : role === "manager";
  return { ...(manager ? { atLeast: "manager" as const } : {}), teams: { [module]: team } };
}

/** Which modules a unit uses: the nearest setting on the unit or above it; on by default. */
export async function modulesOf(env: Env, tree: Tree, unitId: string): Promise<Record<Module, boolean>> {
  const chain = tree.chain(unitId).map((u) => u.id);
  const out: Record<Module, boolean> = { finance: true, hr: true, procurement: true, inventory: true, projects: true };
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
  if (!MODULES.includes(module)) throw new InvoiceError("Choose Finance, HR, Procurement, Inventory or Projects");
  if (module === "finance" && !body.enabled) throw new InvoiceError("Finance cannot be switched off: the books depend on it", 409);
  await env.DB.prepare(
    `INSERT INTO entity_modules (entity_id, module, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (entity_id, module) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(unitId, module, body.enabled ? 1 : 0, caller, nowIso())
    .run();
  return { unitId, module, enabled: Boolean(body.enabled) };
}

/** Units a person reaches through an HR, Procurement, Inventory or Projects role (a role covers the subtree). */
export async function moduleReach(env: Env, tree: Tree, email: string): Promise<Set<string>> {
  const [hr, procurement, inventory, projects] = await Promise.all([
    moduleAccessFor(env, tree, email, "hr"),
    moduleAccessFor(env, tree, email, "procurement"),
    moduleAccessFor(env, tree, email, "inventory"),
    moduleAccessFor(env, tree, email, "projects"),
  ]);
  return new Set([...hr.keys(), ...procurement.keys(), ...inventory.keys(), ...projects.keys()]);
}

/** For /api/me: each visible unit's modules and this person's HR, Procurement, Inventory and Projects roles there. */
export async function moduleViewFor(env: Env, tree: Tree, email: string, unitIds: string[]) {
  const [hr, procurement, inventory, projects] = await Promise.all([
    moduleAccessFor(env, tree, email, "hr"),
    moduleAccessFor(env, tree, email, "procurement"),
    moduleAccessFor(env, tree, email, "inventory"),
    moduleAccessFor(env, tree, email, "projects"),
  ]);
  const out: Record<string, { modules: Record<Module, boolean>; hr: string | null; procurement: string | null; inventory: string | null; projects: string | null }> = {};
  for (const id of unitIds) {
    out[id] = {
      modules: await modulesOf(env, tree, id),
      hr: hr.get(id) ?? null,
      procurement: procurement.get(id) ?? null,
      inventory: inventory.get(id) ?? null,
      projects: projects.get(id) ?? null,
    };
  }
  return out;
}

// The group as a tree of units, who may act on which unit, and the settings, brand and
// assets a unit inherits from the units above it.
import { BLANK_SETTINGS, InvoiceError, normaliseEmail, type Settings } from "@finance-desk/core";
import { borrowedMemberships } from "./controls";
import type { Env } from "./env";

export type Role = "viewer" | "staff" | "approver" | "finance" | "admin";
export const ROLES: Role[] = ["viewer", "staff", "approver", "finance", "admin"];
const RANK: Record<Role, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

export interface Unit {
  id: string;
  parentId: string | null;
  kind: "holding" | "subsidiary" | "component";
  name: string;
  legalName: string | null;
  prefix: string;
  active: boolean;
  sort: number;
}

interface UnitRow {
  id: string;
  parent_id: string | null;
  kind: Unit["kind"];
  name: string;
  legal_name: string | null;
  prefix: string;
  active: number;
  sort: number;
  merged_into?: string | null;
}

export class Tree {
  readonly byId = new Map<string, Unit>();
  /** Former component "companies" that are now departments: their id -> the company's id. */
  readonly merged = new Map<string, string>();

  constructor(units: Unit[], merged: [string, string][] = []) {
    for (const u of units) this.byId.set(u.id, u);
    for (const [from, to] of merged) this.merged.set(from, to);
  }

  /** The unit an id means today: a merged component means its company. */
  resolve(id: string): string {
    return this.merged.get(id) ?? id;
  }

  static async load(env: Env): Promise<Tree> {
    const { results } = await env.DB.prepare(UNITS_SQL).all<UnitRow>();
    return Tree.fromRows(results);
  }

  static fromRows(rows: UnitRow[]): Tree {
    const live = rows.filter((r) => !r.merged_into);
    return new Tree(
      live.map((r) => ({ id: r.id, parentId: r.parent_id, kind: r.kind, name: r.name, legalName: r.legal_name, prefix: r.prefix, active: Boolean(r.active), sort: r.sort })),
      rows.filter((r) => r.merged_into).map((r) => [r.id, r.merged_into!]),
    );
  }

  get(id: string): Unit {
    const u = this.byId.get(this.resolve(id));
    if (!u) throw new InvoiceError("That unit does not exist", 404);
    return u;
  }

  /** Self first, then each parent up to the root. */
  chain(id: string): Unit[] {
    const out: Unit[] = [];
    let cur: Unit | undefined = this.byId.get(this.resolve(id));
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      out.push(cur);
      seen.add(cur.id);
      cur = cur.parentId ? this.byId.get(cur.parentId) : undefined;
    }
    return out;
  }

  children(id: string): Unit[] {
    return [...this.byId.values()].filter((u) => u.parentId === id).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  }

  /** The unit and everything beneath it. */
  subtree(id: string): Unit[] {
    const out: Unit[] = [];
    const walk = (u: Unit) => {
      out.push(u);
      for (const c of this.children(u.id)) walk(c);
    };
    walk(this.get(id));
    return out;
  }

  /** The nearest unit (self or above) that is a legal company. */
  legalUnit(id: string): Unit {
    return this.chain(id).find((u) => u.legalName) ?? this.get(id);
  }
}

/** Effective role on every unit the person can see. A role covers the whole subtree. */
export async function accessFor(env: Env, tree: Tree, email: string): Promise<Map<string, Role>> {
  const { results } = await env.DB.prepare(OWN_ROLES_SQL("?")).bind(normaliseEmail(email)).all<{ entity_id: string; role: Role }>();
  // A stand-in also acts with the roles of whoever they cover today (admin capped at finance).
  return accessFrom(tree, [...results, ...(await borrowedMemberships(env, email))]);
}

/** Every unit in the group, for Tree.fromRows. */
export const UNITS_SQL = "SELECT id, parent_id, kind, name, legal_name, prefix, active, sort, merged_into FROM entities";

/** A person's own memberships; `who` is SQL for their email_norm. */
export const OWN_ROLES_SQL = (who: string) => `SELECT m.entity_id, m.role FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE m.email_norm = ${who} AND u.active = 1`;

/** Each membership reaches its unit and everything beneath it; the highest role wins. */
export function accessFrom(tree: Tree, memberships: { entity_id: string; role: Role }[]): Map<string, Role> {
  const access = new Map<string, Role>();
  for (const m of memberships) {
    if (!tree.byId.has(m.entity_id)) continue;
    for (const u of tree.subtree(m.entity_id)) {
      // A switched-off company, and everything beneath it, is out of reach for everyone.
      if (!tree.chain(u.id).every((x) => x.active)) continue;
      const current = access.get(u.id);
      if (!current || RANK[m.role] > RANK[current]) access.set(u.id, m.role);
    }
  }
  return access;
}

/**
 * Every unit a person holds a role on, in any module: Finance (memberships) or HR and
 * Procurement (module_roles). From 0.17 an HR role alone lets someone sign in, so "on a unit you
 * administer" and "any role left" count both.
 */
export async function roleUnitsOf(env: Env, email: string): Promise<string[]> {
  const norm = normaliseEmail(email);
  const { results } = await env.DB.prepare("SELECT entity_id FROM memberships WHERE email_norm = ?1 UNION SELECT entity_id FROM module_roles WHERE email_norm = ?1").bind(norm).all<{ entity_id: string }>();
  return results.map((r) => r.entity_id);
}

export function atLeast(role: Role | undefined, needed: Role): boolean {
  return Boolean(role) && RANK[role as Role] >= RANK[needed];
}

/** Throws 404 when the unit is outside the person's reach, 403 when the role is too low. */
export function requireRole(access: Map<string, Role>, unitId: string, needed: Role): Role {
  const role = access.get(unitId);
  if (!role) throw new InvoiceError("That unit is not available to you", 404);
  if (!atLeast(role, needed)) throw new InvoiceError(`This needs the ${needed} role on this unit`, 403);
  return role;
}

const LEGAL_FIELDS = ["tin", "mdEmail", "vatRegistered", "onlineVatPayments", "bankName", "bankAccountName", "bankAccountNumber", "bankBranch", "momoNetwork", "momoNumber", "momoName"] as const;
const CONTACT_FIELDS = ["address", "email", "phone", "paymentTermsDays", "tagline"] as const;

async function settingsRows(env: Env, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!ids.length) return out;
  const { results } = await env.DB.prepare(`SELECT entity_id, data FROM settings WHERE entity_id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ entity_id: string; data: string }>();
  for (const r of results) out.set(r.entity_id, JSON.parse(r.data));
  return out;
}

export interface EffectiveSettings extends Settings {
  unitId: string;
  unitName: string;
  prefix: string;
  legalUnitId: string;
  isLegal: boolean;
}

/**
 * A unit's settings: legal details (legal name, TIN, VAT, bank, MoMo) come from the
 * nearest legal company; contact details come from the nearest unit that sets them;
 * the brand is the unit itself. A component's documents read "a service of <legal name>".
 */
export async function effectiveSettings(env: Env, tree: Tree, unitId: string): Promise<EffectiveSettings> {
  const unit = tree.get(unitId);
  const chain = tree.chain(unitId);
  const legal = tree.legalUnit(unitId);
  const rows = await settingsRows(env, chain.map((u) => u.id));
  const merged: Record<string, unknown> = { ...BLANK_SETTINGS };
  const legalRow = rows.get(legal.id) ?? {};
  for (const f of LEGAL_FIELDS) if (legalRow[f] !== undefined && legalRow[f] !== "") merged[f] = legalRow[f];
  for (const f of CONTACT_FIELDS) {
    for (const u of chain) {
      const v = rows.get(u.id)?.[f];
      if (v !== undefined && v !== "" && v !== null) {
        merged[f] = v;
        break;
      }
    }
  }
  const isLegal = legal.id === unit.id;
  return {
    ...(merged as unknown as Settings),
    legalName: legal.legalName || unit.name,
    brandName: unit.name,
    serviceOf: isLegal ? "" : legal.legalName || "",
    unitId: unit.id,
    unitName: unit.name,
    prefix: unit.prefix,
    legalUnitId: legal.id,
    isLegal,
  };
}

/** Save a unit's own settings. Legal fields are only stored on a legal company. */
export async function saveUnitSettings(env: Env, tree: Tree, unitId: string, cleaned: Settings, now: string): Promise<void> {
  const unit = tree.get(unitId);
  const isLegal = tree.legalUnit(unitId).id === unit.id;
  const own: Record<string, unknown> = {};
  for (const f of CONTACT_FIELDS) own[f] = (cleaned as unknown as Record<string, unknown>)[f] ?? "";
  if (isLegal) for (const f of LEGAL_FIELDS) own[f] = (cleaned as unknown as Record<string, unknown>)[f];
  const statements = [
    env.DB.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").bind(
      unitId,
      JSON.stringify(own),
      now,
    ),
  ];
  if (isLegal && cleaned.legalName) statements.push(env.DB.prepare("UPDATE entities SET legal_name = ? WHERE id = ?").bind(cleaned.legalName, unitId));
  await env.DB.batch(statements);
}

/** An asset (icon or logo) of the unit, or of the nearest unit above it that has one. */
export async function resolveAsset(env: Env, tree: Tree, unitId: string, name: string): Promise<{ content_type: string; data: string } | null> {
  for (const id of new Set([unitId, ...tree.chain(unitId).map((u) => u.id)])) {
    const row = await env.DB.prepare("SELECT content_type, data FROM assets WHERE entity_id = ? AND name = ?").bind(id, name).first<{ content_type: string; data: string }>();
    if (row) return row;
  }
  return null;
}

/** The catalogue of the unit, or of the nearest unit above it that has one. */
export async function resolveCatalogue(env: Env, tree: Tree, unitId: string): Promise<{ items: unknown[]; source: string }> {
  for (const u of tree.chain(unitId)) {
    const row = await env.DB.prepare("SELECT items, source FROM catalogue WHERE entity_id = ?").bind(u.id).first<{ items: string; source: string }>();
    if (row) return { items: JSON.parse(row.items), source: row.source };
  }
  return { items: [], source: "" };
}

export function publicUnit(u: Unit, role: Role | undefined, tree?: Tree) {
  const path = tree ? tree.chain(u.id).reverse().map((x) => x.name) : [u.name];
  return { id: u.id, parentId: u.parentId, kind: u.kind, name: u.name, legalName: u.legalName, prefix: u.prefix, active: u.active, role: role ?? null, path };
}

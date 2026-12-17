// What every part of Centra Procurement shares: who may do what, amounts, running numbers and the
// procurement policy (docs/PROCUREMENT-0.18-PLAN.md, Part 1).
//
// Roles come from the one role model: everyone is a requester; a Manager is an approver; the
// Procurement team and Admins are "admin" here, and run sourcing, vetting and the policy.
import { ProcPolicy, type ProcOptions, type ProcPolicyView } from "@finance-desk/contracts";
import { Dec, InvoiceError, normaliseEmail } from "@finance-desk/core";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { procNumbers, procPolicy } from "../db/procurement";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAccessFor } from "../modules";
import { fromPesewas, toPesewas } from "../receipts";
import type { Tree } from "../units";

export const db = (env: Env) => drizzle(env.DB);

export async function procAccess(env: Env, tree: Tree, email: string) {
  return moduleAccessFor(env, tree, email, "procurement");
}
/** On the Procurement team (or an Admin) for this unit. */
export const isTeam = (access: Map<string, string>, unitId: string) => access.get(unitId) === "admin";
export const anyTeam = (access: Map<string, string>) => [...access.values()].includes("admin");

export function needTeam(access: Map<string, string>, unitId: string, doing: string) {
  if (!isTeam(access, unitId)) throw new InvoiceError(`${doing} is for the Procurement team`, 403);
}
export function needUnit(tree: Tree, access: Map<string, string>, unitId: string) {
  if (!tree.byId.has(unitId) || !access.has(unitId)) throw new InvoiceError("You have no role on that company or unit", 403);
}

/** "1,250.5" → 125050 pesewas; refuses anything that is not a positive amount. */
export function pesewas(raw: string, what: string, allowZero = false): number {
  const d = Dec.parse(String(raw ?? "").replaceAll(",", "").trim());
  if (!d) throw new InvoiceError(`${what}: enter an amount like 1250.00`);
  const p = toPesewas(d);
  if (p < 0 || (!allowZero && p === 0)) throw new InvoiceError(`${what} must be more than zero`);
  if (p > 1e14) throw new InvoiceError(`${what} is too large`);
  return p;
}
export const cedis = (p: number) => fromPesewas(p);
/** For text people read: 1900000 → "GHS 19,000.00". API fields keep plain cedis strings. */
export const ghs = (p: number) => `GHS ${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** The same, from a cedis string such as "19000.00". */
export const ghsOf = (c: string | number) => ghs(Math.round(Number(c) * 100));
export const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && normaliseEmail(a) === normaliseEmail(b));

/** The next running number, e.g. PR-GIL-2026-004. One statement, so two people never share one. */
export async function nextNumber(env: Env, tree: Tree, entityId: string, kind: string): Promise<string> {
  const year = nowIso().slice(0, 4);
  const legal = tree.legalUnit(entityId);
  const [row] = await db(env)
    .insert(procNumbers)
    .values({ entityId: legal.id, kind, year, last: 1 })
    .onConflictDoUpdate({ target: [procNumbers.entityId, procNumbers.kind, procNumbers.year], set: { last: sql`${procNumbers.last} + 1` } })
    .returning({ last: procNumbers.last });
  return `${kind}-${tree.get(entityId).prefix}-${year}-${String(row.last).padStart(3, "0")}`;
}

// ---- the policy ----

/** Centra's starting policy; every value is the owner's to change (Part 4 of the plan). */
export const DEFAULT_POLICY: ProcPolicy = {
  bands: { micro: "2000.00", small: "20000.00", medium: "200000.00" },
  minQuotes: { small: 3, medium: 3, large: 3 },
  panel: { medium: 2, large: 3 },
  rfp: { quality: 70, cost: 30, passMark: 70 },
  clearanceFrom: "20000.00",
  splitDays: 30,
  clearanceWarnDays: 30,
  frameworkWarnDays: 60,
  frameworkMonths: 24,
  tolerancePercent: "2",
  toleranceAmount: "500.00",
  emergencyDays: 5,
  giftLimit: "500.00",
  retentionYears: 6,
};

const root = (tree: Tree) => [...tree.byId.values()].find((u) => !u.parentId && u.kind === "holding") ?? [...tree.byId.values()].find((u) => !u.parentId)!;

/** The policy that applies to a unit: its legal company's, else the group's, else the default. */
export async function policyFor(env: Env, tree: Tree, unitId: string): Promise<{ policy: ProcPolicy; source: "company" | "group" | "default"; row: typeof procPolicy.$inferSelect | null }> {
  const legal = tree.legalUnit(unitId);
  const top = root(tree);
  for (const [id, source] of [[legal.id, "company"], [top.id, "group"]] as const) {
    const [row] = await db(env).select().from(procPolicy).where(eq(procPolicy.entityId, id)).limit(1);
    if (row) {
      const parsed = ProcPolicy.safeParse({ ...DEFAULT_POLICY, ...JSON.parse(row.data) });
      if (parsed.success) return { policy: parsed.data, source: legal.id === top.id ? "group" : source, row };
    }
  }
  return { policy: DEFAULT_POLICY, source: "default", row: null };
}

export async function policyView(env: Env, tree: Tree, email: string, entityId: string): Promise<ProcPolicyView> {
  const access = await procAccess(env, tree, email);
  const id = entityId && tree.byId.has(entityId) ? tree.legalUnit(entityId).id : root(tree).id;
  if (!access.has(id) && ![...access.keys()].some((u) => tree.legalUnit(u).id === id)) throw new InvoiceError("You have no role on that company", 403);
  const { policy, source, row } = await policyFor(env, tree, id);
  return { entityId: id, entityName: tree.get(id).name, policy, source, canEdit: isTeam(access, id), updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null };
}

export async function savePolicy(env: Env, tree: Tree, email: string, entityId: string, input: ProcPolicy): Promise<ProcPolicyView> {
  if (!tree.byId.has(entityId)) throw new InvoiceError("No such company", 404);
  const id = tree.legalUnit(entityId).id;
  const access = await procAccess(env, tree, email);
  needTeam(access, id, "Changing the procurement policy");
  const micro = pesewas(input.bands.micro, "The micro band");
  const small = pesewas(input.bands.small, "The small band");
  const medium = pesewas(input.bands.medium, "The medium band");
  if (!(micro < small && small < medium)) throw new InvoiceError("Each band's limit must be above the one before it");
  if (input.rfp.quality + input.rfp.cost !== 100) throw new InvoiceError("The RFP quality and cost weights must add up to 100");
  pesewas(input.clearanceFrom, "Clearance required from", true);
  pesewas(input.toleranceAmount, "Match tolerance", true);
  pesewas(input.tolerancePercent, "Match tolerance (%)", true);
  pesewas(input.giftLimit, "Gift limit", true);
  const data = JSON.stringify({ ...input, bands: { micro: cedis(micro), small: cedis(small), medium: cedis(medium) } });
  const now = nowIso();
  await db(env).insert(procPolicy).values({ entityId: id, data, updatedBy: email, updatedAt: now }).onConflictDoUpdate({ target: procPolicy.entityId, set: { data, updatedBy: email, updatedAt: now } });
  return policyView(env, tree, email, id);
}

export type Band = "micro" | "small" | "medium" | "large";
export function bandOf(policy: ProcPolicy, p: number): Band {
  if (p <= toPesewas(policy.bands.micro)) return "micro";
  if (p <= toPesewas(policy.bands.small)) return "small";
  if (p <= toPesewas(policy.bands.medium)) return "medium";
  return "large";
}
export const minQuotesFor = (policy: ProcPolicy, band: Band) => (band === "micro" ? 1 : policy.minQuotes[band]);
export const panelFor = (policy: ProcPolicy, band: Band) => (band === "medium" ? policy.panel.medium : band === "large" ? policy.panel.large : 0);

/** The options the procurement forms offer: the units this person reaches, and people to name. */
export async function procOptions(env: Env, tree: Tree, email: string): Promise<ProcOptions> {
  const access = await procAccess(env, tree, email);
  const units = [...tree.byId.values()]
    .filter((u) => !u.parentId)
    .flatMap((r) => tree.subtree(r.id))
    .filter((u) => access.has(u.id))
    .map((u) => ({ id: u.id, name: u.name, path: tree.chain(u.id).reverse().map((x) => x.name), legalId: tree.legalUnit(u.id).id, role: access.get(u.id)!, team: isTeam(access, u.id) }));
  const team = anyTeam(access);
  let people: { email: string; name: string }[] = [];
  if (team) {
    const { results } = await env.DB.prepare("SELECT email, name FROM users WHERE active = 1 ORDER BY lower(name) LIMIT 500").all<{ email: string; name: string }>();
    people = results.map((r) => ({ email: r.email, name: r.name || r.email }));
  }
  const legal = new Set(units.map((u) => u.legalId));
  const { results: orgRows } = await env.DB.prepare("SELECT id, name, entity_id, unit_type, classification FROM org_units WHERE active = 1 AND parent_id IS NULL ORDER BY sort, lower(name)").all<{ id: string; name: string; entity_id: string; unit_type: string; classification: string }>();
  const orgUnits = orgRows
    .filter((r) => tree.byId.has(r.entity_id) && legal.has(tree.legalUnit(r.entity_id).id))
    .map((r) => ({ id: r.id, name: r.name, legalId: tree.legalUnit(r.entity_id).id, type: (r.unit_type === "component" || (r.unit_type !== "service" && r.classification === "business_unit") ? "component" : "service") as "service" | "component" }));
  const top = [...tree.byId.values()].find((u) => !u.parentId);
  return { units, orgUnits, holdingId: top && legal.has(top.id) ? top.id : null, team, people };
}

export async function nameMap(env: Env, emails: (string | null | undefined)[]) {
  const norms = [...new Set(emails.filter((e): e is string => Boolean(e)).map(normaliseEmail))];
  if (!norms.length) return new Map<string, string>();
  const { results } = await env.DB.prepare(`SELECT email_norm, name FROM users WHERE email_norm IN (${norms.map(() => "?").join(",")})`).bind(...norms).all<{ email_norm: string; name: string }>();
  return new Map(results.map((r) => [r.email_norm, r.name]));
}
export const nameOf = (names: Map<string, string>, email: string | null | undefined) => (email ? names.get(normaliseEmail(email)) || email : "");

/** The Procurement team for a unit: people with the team tick (or Admin) on it or above it. */
export async function teamFor(env: Env, tree: Tree, unitId: string): Promise<string[]> {
  const ids = tree.chain(unitId).map((u) => u.id);
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT u.email FROM module_roles m JOIN users u ON u.email_norm = m.email_norm WHERE u.active = 1 AND m.module = 'procurement' AND m.role = 'admin' AND m.entity_id IN (${ids.map(() => "?").join(",")})`,
  )
    .bind(...ids)
    .all<{ email: string }>();
  return results.map((r) => r.email);
}

export { and, eq };

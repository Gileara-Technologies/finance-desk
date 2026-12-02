// The agreed ways of working (December 2026, from the AFH organogram):
// - Expenditure: the requester's named line manager approves first and decides whether operational
//   oversight is needed; oversight is the Company MD's. A request over its cost centre's budget
//   always goes to the MD. Then finance verifies, authorises and pays.
// - Cost centres: Company → department or service component → optional project.
// - Live changes: what changed since a moment, so open pages can refresh themselves.
import { Dec, normaliseEmail, type ExpenseRequest } from "@finance-desk/core";
import type { Env } from "./env";
import { standingInFor } from "./controls";
import { nowIso } from "./http";
import { companyUnits } from "./payables";
import { fromPesewas, toPesewas } from "./receipts";
import { effectiveSettings, type Role, type Tree } from "./units";
import { keyedStepPeople } from "./approvals";
import { managerOf, officeHolderFor } from "./org";

/**
 * Who gives operational oversight on an expenditure request: whoever holds the office named in the
 * expenditure chain's oversight step (the Company MD unless changed), else the Company MD set in the
 * legal company's details, else "".
 */
export async function mdFor(env: Env, tree: Tree, unitId: string): Promise<string> {
  const people = await keyedStepPeople(env, tree, "expenditure", "oversight", unitId, "").catch(() => [] as string[]);
  if (people.length) return people[0];
  const settings = (await effectiveSettings(env, tree, unitId)) as unknown as { mdEmail?: string };
  return String(settings.mdEmail || "").trim();
}

/** The requester's operational manager from the reporting lines, or "". */
export async function lineManagerFor(env: Env, email: string): Promise<string> {
  const m = await managerOf(env, email, "operational").catch(() => null);
  return m ? m.email : "";
}

/** The Company MD office holder of the unit's company, or "". */
export async function mdOfficeHolder(env: Env, tree: Tree, unitId: string): Promise<string> {
  const h = await officeHolderFor(env, tree, unitId, "company_md").catch(() => null);
  return h ? h.email : "";
}

/** Whether `email` may act as `named`: the same person, or someone standing in for them today. */
export async function actsAs(env: Env, email: string, named: string): Promise<boolean> {
  if (!named) return false;
  if (normaliseEmail(email) === normaliseEmail(named)) return true;
  return (await standingInFor(env, email)).some((e) => normaliseEmail(e) === normaliseEmail(named));
}

// ---- Cost centres ------------------------------------------------------------------------

/** Department cost centres every company keeps (organogram: internal units). */
export const DEPARTMENTS: [string, string][] = [
  ["FIN", "Finance and accounts"],
  ["HR", "Human resources"],
  ["LEG", "Legal and administration"],
  ["PRC", "Procurement"],
  ["IT", "Internal IT and systems"],
];

/** A short code for a service component from its name: Marketing → MKT. */
export function componentCode(name: string): string {
  const known: [RegExp, string][] = [[/market/i, "MKT"], [/technolog/i, "TEC"], [/product|engineer/i, "PEN"], [/logistic/i, "LOG"], [/design/i, "DSN"], [/consult/i, "CON"]];
  for (const [re, code] of known) if (re.test(name)) return code;
  const letters = name.replace(/^(gileara|fortitier|afh)\s+/i, "").replace(/[^A-Za-z]/g, "").toUpperCase();
  return letters.slice(0, 3) || "CMP";
}

/**
 * Create the standard cost centres for the unit's legal company, once: one per department, and
 * one per service component (a unit beneath the company). Existing codes are left alone.
 */
export async function seedCostCentres(env: Env, tree: Tree, unitId: string, by: string) {
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const company = tree.get(legalId);
  const prefix = company.prefix;
  const wanted: { code: string; name: string; category: string; unitId: string | null }[] = DEPARTMENTS.map(([code, name]) => ({ code: `${prefix}-${code}`, name, category: "department", unitId: null }));
  for (const id of unitIds) {
    if (id === legalId) continue;
    const u = tree.get(id);
    wanted.push({ code: `${prefix}-${componentCode(u.name)}`, name: u.name, category: "component", unitId: u.id });
  }
  const { results } = await env.DB.prepare("SELECT upper(code) AS code FROM projects WHERE entity_id = ?").bind(legalId).all<{ code: string }>();
  const have = new Set(results.map((r) => r.code));
  let made = 0;
  for (const w of wanted) {
    if (have.has(w.code.toUpperCase())) continue;
    await env.DB.prepare("INSERT INTO projects (id, entity_id, code, name, kind, category, unit_id, budget_pesewas, active, created_by, created_at) VALUES (?, ?, ?, ?, 'cost_centre', ?, ?, 0, 1, ?, ?)")
      .bind(crypto.randomUUID(), legalId, w.code, w.name, w.category, w.unitId, by, nowIso())
      .run();
    have.add(w.code.toUpperCase());
    made += 1;
  }
  return { made, total: wanted.length };
}

const key = (t: unknown) => String(t || "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Where a request stands against its cost centre's budget (the "project" field names it by code or
 * name). Spent and committed count paid and authorised requests; a budget of 0 means no limit.
 */
export async function costCentreCheck(env: Env, tree: Tree, unitId: string, record: ExpenseRequest) {
  const named = key(record.project);
  if (!named) return null;
  const { legalId, unitIds } = companyUnits(tree, unitId);
  const centre = await env.DB.prepare("SELECT id, code, name, budget_pesewas FROM projects WHERE entity_id = ? AND active = 1 AND (lower(code) = ? OR lower(name) = ?)").bind(legalId, named, named).first<{ id: string; code: string; name: string; budget_pesewas: number }>();
  if (!centre) return { found: false, over: false, code: "", name: String(record.project), budget: "0.00", used: "0.00", amount: "0.00", left: "0.00", message: `"${record.project}" is not a cost centre or project in the register.` };
  const marks = unitIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT id, status, data FROM expenditures WHERE entity_id IN (${marks}) AND status IN ('verification', 'authorisation', 'payment', 'paid', 'reconciled')`).bind(...unitIds).all<{ id: string; status: string; data: string }>();
  let used = 0;
  for (const r of results) {
    if (r.id === record.id) continue;
    const d = JSON.parse(r.data);
    if (key(d.project) !== key(centre.code) && key(d.project) !== key(centre.name)) continue;
    used += toPesewas(String(d.payment?.amount || d.approvedAmount || d.totals?.requested || "0"));
  }
  const amount = toPesewas(String(record.totals?.requested || "0"));
  const budget = centre.budget_pesewas;
  const over = budget > 0 && used + amount > budget;
  const left = budget - used;
  const message = budget <= 0
    ? `${centre.code} ${centre.name} has no budget set.`
    : over
      ? `This would take ${centre.code} ${centre.name} over its budget: GHS ${fromPesewas(Math.max(0, left))} is left of GHS ${fromPesewas(budget)}, and this asks for GHS ${fromPesewas(amount)}. The Company MD must approve it.`
      : `Within ${centre.code} ${centre.name}: GHS ${fromPesewas(left - amount)} left after this, of GHS ${fromPesewas(budget)}.`;
  return { found: true, over, code: centre.code, name: centre.name, budget: fromPesewas(budget), used: fromPesewas(used), amount: fromPesewas(amount), left: fromPesewas(left), message };
}

// ---- Live changes --------------------------------------------------------------------------

/** What changed in the units this person can see since `since`: for refreshing open pages. */
export async function changesSince(env: Env, access: Map<string, Role>, since: string) {
  const ids = [...access.keys()];
  const now = nowIso();
  if (!ids.length || !/^\d{4}-\d{2}-\d{2}T/.test(since)) return { now, changes: [] };
  const { results } = await env.DB.prepare(`SELECT entity_id, kind, record_id, action, actor, at FROM activity WHERE at > ? AND (entity_id IS NULL OR entity_id IN (${ids.map(() => "?").join(",")})) ORDER BY at DESC LIMIT 60`)
    .bind(since, ...ids)
    .all<{ entity_id: string | null; kind: string; record_id: string | null; action: string; actor: string; at: string }>();
  return { now, changes: results.map((r) => ({ unitId: r.entity_id, kind: r.kind, recordId: r.record_id, action: r.action, actor: r.actor, at: r.at })) };
}

export function decAmount(text: unknown): Dec {
  return Dec.parse(String(text || "0").replace(/,/g, "")) ?? Dec.zero();
}

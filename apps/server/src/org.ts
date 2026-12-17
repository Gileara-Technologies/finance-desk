// The organisation, from the organogram and the HR registers: org units inside Centra's companies
// (group functions, independent offices, business units), the shared department list, leadership
// offices and who holds them, and each person's operational and functional reporting lines.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { moduleAccessFor, moduleAtLeast } from "./modules";
import { atLeast, type Role, type Tree } from "./units";

/** Group offices on the holding company: [kind, title, independent]. */
export const GROUP_OFFICES: [string, string, boolean][] = [
  ["board_chair", "Board Chairperson", false],
  ["ceo", "Executive Committee Chairperson", false],
  ["coo", "Chief Operating Officer", false],
  ["cto", "Chief Technology Officer", false],
  ["head_finance", "Head of Finance", false],
  ["head_legal", "Head of Legal & Compliance", false],
  ["head_hr", "Head of HR", false],
  ["head_admin", "Head of Administration", false],
  ["head_procurement", "Head of Procurement", false],
  ["head_comms", "Communications Head", false],
  ["head_it", "Head of Internal IT", false],
  ["bpo", "Business Performance Officer", true],
  ["ciso", "Chief Information Security Officer", true],
  ["internal_auditor", "Internal Auditor", true],
];
export const SUBSIDIARY_OFFICES: [string, string][] = [
  ["company_md", "Company MD"],
  ["hr_lead", "Subsidiary HR Lead"],
];
export const COMPONENT_OFFICES: [string, string][] = [["component_manager", "Component Manager"]];

export const OFFICE_KINDS: Record<string, string> = Object.fromEntries([
  ...GROUP_OFFICES.map(([k, t]) => [k, t]),
  ...SUBSIDIARY_OFFICES,
  ...COMPONENT_OFFICES,
]);

/** The group's own org units on the holding company: [code, name, classification, reports to]. */
const GROUP_UNITS: [string, string, "independent_office" | "group_function", string][] = [
  ["BPO", "Business Performance", "independent_office", "board_chair"],
  ["SEC", "Information Security", "independent_office", "board_chair"],
  ["AUD", "Internal Audit", "independent_office", "board_chair"],
  ["EXO", "Executive & Operations", "group_function", "ceo"],
  ["TEC", "Technology", "group_function", "ceo"],
  ["FNC", "Finance", "group_function", "ceo"],
  ["LEG", "Legal & Compliance", "group_function", "ceo"],
  ["HRM", "Human Resources", "group_function", "ceo"],
  ["ADM", "Administration", "group_function", "coo"],
  ["PRC", "Procurement", "group_function", "coo"],
  ["COM", "Communications", "group_function", "ceo"],
  ["ITS", "Internal IT", "group_function", "cto"],
];
/** Which org unit each group office leads. */
const OFFICE_UNIT: Record<string, string> = { bpo: "BPO", ciso: "SEC", internal_auditor: "AUD", coo: "EXO", cto: "TEC", head_finance: "FNC", head_legal: "LEG", head_hr: "HRM", head_admin: "ADM", head_procurement: "PRC", head_comms: "COM", head_it: "ITS" };

const CLASSIFICATIONS = ["independent_office", "group_function", "business_unit", "department"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function root(tree: Tree) {
  return [...tree.byId.values()].find((u) => u.kind === "holding" && !u.parentId) ?? null;
}

/**
 * Make sure every office and the group's own org units exist: the group offices and units on the
 * holding company, Company MD and HR lead on each subsidiary, a manager on each component. Only
 * missing ones are added, so renamed or retired ones stay as they are.
 */
export async function ensureOrganisation(env: Env, tree: Tree): Promise<void> {
  const top = root(tree);
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  if (top) {
    GROUP_UNITS.forEach(([code, name, cls, reports], i) => {
      statements.push(
        env.DB.prepare("INSERT OR IGNORE INTO org_units (id, code, name, entity_id, classification, reports_to, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(`ou-${code.toLowerCase()}`, `ORG-${top.prefix}-${code}`, name, top.id, cls, reports, i + 1, now),
      );
    });
    GROUP_OFFICES.forEach(([kind, title, independent], i) => {
      const unit = OFFICE_UNIT[kind];
      statements.push(
        env.DB.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, org_unit_id, independent, sort) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(`${kind}@${top.id}`, kind, title, top.id, unit ? `ou-${unit.toLowerCase()}` : null, independent ? 1 : 0, i + 1),
      );
    });
  }
  for (const u of tree.byId.values()) {
    const list = u.kind === "subsidiary" ? SUBSIDIARY_OFFICES : u.kind === "component" ? COMPONENT_OFFICES : [];
    list.forEach(([kind, title], i) => {
      statements.push(env.DB.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES (?, ?, ?, ?, ?)").bind(`${kind}@${u.id}`, kind, title, u.id, 20 + i));
    });
  }
  if (statements.length) await env.DB.batch(statements);
}

/** HR officers and admins, and Finance admins, keep the organisation for their units. */
export async function mayKeepOrg(env: Env, tree: Tree, finance: Map<string, Role>, email: string, unitId: string): Promise<boolean> {
  if (atLeast(finance.get(unitId), "admin")) return true;
  const hr = await moduleAccessFor(env, tree, email, "hr");
  return moduleAtLeast("hr", hr.get(unitId), "officer");
}

async function requireKeeper(env: Env, tree: Tree, finance: Map<string, Role>, email: string, unitId: string) {
  if (!tree.byId.has(unitId)) throw new InvoiceError("That unit does not exist", 404);
  if (!(await mayKeepOrg(env, tree, finance, email, unitId))) throw new InvoiceError("Keeping the organisation needs the admin role, or HR officer or HR admin, on this unit", 403);
}

interface HolderRow {
  id: string;
  office_id: string;
  email_norm: string;
  email: string;
  name: string;
  title: string;
  starts_on: string;
  ends_on: string | null;
}

/** The person holding an office today, or null. */
export async function holderOf(env: Env, officeId: string, today = isoToday()): Promise<{ email: string; name: string } | null> {
  const row = await env.DB.prepare(
    `SELECT u.email, u.name FROM office_holders h JOIN users u ON u.email_norm = h.email_norm
     WHERE h.office_id = ? AND h.starts_on <= ? AND (h.ends_on IS NULL OR h.ends_on > ?) AND u.active = 1 ORDER BY h.starts_on DESC LIMIT 1`,
  )
    .bind(officeId, today, today)
    .first<{ email: string; name: string }>();
  return row ?? null;
}

/**
 * The holder of an office of this kind nearest the unit: the unit's own, then each unit above it.
 * Company MD for a component is its subsidiary's MD; Head of HR is the group's.
 */
export async function officeHolderFor(env: Env, tree: Tree, unitId: string, kind: string): Promise<{ email: string; name: string; officeId: string; title: string } | null> {
  if (!tree.byId.has(unitId)) return null;
  for (const u of tree.chain(unitId)) {
    const office = await env.DB.prepare("SELECT id, title FROM offices WHERE kind = ? AND entity_id = ?").bind(kind, u.id).first<{ id: string; title: string }>();
    if (!office) continue;
    const holder = await holderOf(env, office.id);
    return holder ? { ...holder, officeId: office.id, title: office.title } : null;
  }
  return null;
}

/**
 * Who acts as Company MD for a person. A subsidiary has its own Company MD office (vacant means
 * nobody, as before). The holding company has none: it is the Board of Directors, then the
 * Executive Committee (the Managing Directors and the heads of the group's service units). So for
 * the holding company's own staff the step goes to the head of the person's group unit (Head of HR
 * for HR staff), and where that is the person themselves or nobody, to the Executive Committee
 * Chairperson, then the Board Chairperson.
 */
export async function companyMdFor(env: Env, tree: Tree, unitId: string, about: { orgUnitId?: string | null; subject?: string | null } = {}): Promise<{ email: string; name: string; officeId: string; title: string } | null> {
  if (!tree.byId.has(unitId)) return null;
  for (const u of tree.chain(unitId)) {
    const office = await env.DB.prepare("SELECT id, title FROM offices WHERE kind = 'company_md' AND entity_id = ?").bind(u.id).first<{ id: string; title: string }>();
    if (!office) continue;
    const holder = await holderOf(env, office.id);
    return holder ? { ...holder, officeId: office.id, title: office.title } : null;
  }
  const top = root(tree);
  if (!top) return null;
  const self = normaliseEmail(about.subject ?? "");
  const usable = async (office: { id: string; title: string } | null) => {
    if (!office) return null;
    const holder = await holderOf(env, office.id);
    return holder && normaliseEmail(holder.email) !== self ? { ...holder, officeId: office.id, title: office.title } : null;
  };
  if (about.orgUnitId) {
    const head = await env.DB.prepare("SELECT id, title FROM offices WHERE org_unit_id = ? AND entity_id = ? ORDER BY sort LIMIT 1").bind(about.orgUnitId, top.id).first<{ id: string; title: string }>();
    const found = await usable(head);
    if (found) return found;
  }
  for (const kind of ["ceo", "board_chair"]) {
    const found = await usable(await env.DB.prepare("SELECT id, title FROM offices WHERE kind = ? AND entity_id = ?").bind(kind, top.id).first<{ id: string; title: string }>());
    if (found) return found;
  }
  return null;
}

/**
 * The person's manager on a line today (operational by default), or null. Where someone stands in
 * for that manager today (HR's acting managers), it is them, unless `acting` is false.
 */
export async function managerOf(env: Env, email: string, line: "operational" | "functional" = "operational", today = isoToday(), acting = true): Promise<{ email: string; name: string } | null> {
  const row = await env.DB.prepare(
    `SELECT u.email, u.name, u.email_norm FROM reporting_lines r JOIN users u ON u.email_norm = r.manager_norm
     WHERE r.email_norm = ? AND r.line = ? AND r.starts_on <= ? AND (r.ends_on IS NULL OR r.ends_on > ?) AND u.active = 1 ORDER BY r.starts_on DESC LIMIT 1`,
  )
    .bind(normaliseEmail(email), line, today, today)
    .first<{ email: string; name: string; email_norm: string }>();
  if (!row) return null;
  const cover = acting ? await actingFor(env, row.email_norm, today) : null;
  return cover ?? { email: row.email, name: row.name };
}

/** Who stands in for a manager on a day, if anyone. */
async function actingFor(env: Env, managerNorm: string, day: string): Promise<{ email: string; name: string } | null> {
  const row = await env.DB.prepare(
    `SELECT u.email, u.name FROM acting_managers a JOIN users u ON u.email_norm = a.acting_norm
     WHERE a.manager_norm = ? AND a.ended_at IS NULL AND a.starts_on <= ? AND a.last_day >= ? AND u.active = 1 ORDER BY a.starts_on DESC LIMIT 1`,
  )
    .bind(managerNorm, day, day)
    .first<{ email: string; name: string }>();
  return row ?? null;
}

/** Everything the org chart and the Organisation page show. Anyone signed in can see the structure. */
export async function orgView(env: Env, tree: Tree, finance: Map<string, Role>, email: string) {
  await ensureOrganisation(env, tree);
  const today = isoToday();
  const [units, departments, offices, holders, lines] = await Promise.all([
    env.DB.prepare("SELECT id, code, name, entity_id, parent_id, classification, reports_to, active, sort FROM org_units ORDER BY sort, name").all<{ id: string; code: string; name: string; entity_id: string; parent_id: string | null; classification: string; reports_to: string; active: number; sort: number }>(),
    env.DB.prepare("SELECT code, name, active, sort FROM departments ORDER BY sort, name").all<{ code: string; name: string; active: number; sort: number }>(),
    env.DB.prepare("SELECT id, kind, title, entity_id, org_unit_id, independent, sort FROM offices ORDER BY sort, title").all<{ id: string; kind: string; title: string; entity_id: string; org_unit_id: string | null; independent: number; sort: number }>(),
    env.DB.prepare(
      `SELECT h.id, h.office_id, h.email_norm, u.email, u.name, u.title, h.starts_on, h.ends_on FROM office_holders h JOIN users u ON u.email_norm = h.email_norm
       WHERE (h.ends_on IS NULL OR h.ends_on > ?) ORDER BY h.starts_on`,
    ).bind(today).all<HolderRow>(),
    env.DB.prepare(
      `SELECT r.id, r.line, r.function_name, r.starts_on, r.ends_on, p.email AS email, p.name AS name, p.title AS title, m.email AS manager, m.name AS manager_name
       FROM reporting_lines r JOIN users p ON p.email_norm = r.email_norm JOIN users m ON m.email_norm = r.manager_norm
       WHERE (r.ends_on IS NULL OR r.ends_on > ?) ORDER BY lower(p.name)`,
    ).bind(today).all<{ id: string; line: string; function_name: string; starts_on: string; ends_on: string | null; email: string; name: string; title: string; manager: string; manager_name: string }>(),
  ]);
  const people = await env.DB.prepare(
    `SELECT u.email, u.name, u.title FROM users u WHERE u.active = 1 AND (EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm) OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm)) ORDER BY lower(CASE WHEN u.name <> '' THEN u.name ELSE u.email END)`,
  ).all<{ email: string; name: string; title: string }>();
  const keeps: string[] = [];
  for (const u of tree.byId.values()) if (await mayKeepOrg(env, tree, finance, email, u.id)) keeps.push(u.id);
  const visible = new Set(tree.byId.keys());
  return {
    entities: [...tree.byId.values()].filter((u) => visible.has(u.id)).map((u) => ({ id: u.id, parentId: u.parentId, kind: u.kind, name: u.name, legalName: u.legalName, prefix: u.prefix, active: u.active, sort: u.sort })),
    orgUnits: units.results.map((u) => ({ id: u.id, code: u.code, name: u.name, unitId: u.entity_id, parentId: u.parent_id, classification: u.classification, reportsTo: u.reports_to, active: Boolean(u.active) })),
    departments: departments.results.map((d) => ({ code: d.code, name: d.name, active: Boolean(d.active) })),
    offices: offices.results.map((o) => {
      const current = holders.results.filter((h) => h.office_id === o.id && h.starts_on <= today);
      const next = holders.results.filter((h) => h.office_id === o.id && h.starts_on > today);
      const now = current[current.length - 1];
      return {
        id: o.id,
        kind: o.kind,
        title: o.title,
        unitId: o.entity_id,
        orgUnitId: o.org_unit_id,
        independent: Boolean(o.independent),
        holder: now ? { email: now.email, name: now.name, title: now.title, since: now.starts_on } : null,
        next: next[0] ? { email: next[0].email, name: next[0].name, from: next[0].starts_on } : null,
      };
    }),
    lines: lines.results.filter((l) => l.starts_on <= today).map((l) => ({ id: l.id, line: l.line, functionName: l.function_name, since: l.starts_on, email: l.email, name: l.name, title: l.title, manager: l.manager, managerName: l.manager_name })),
    people: people.results.map((p) => ({ email: p.email, name: p.name, title: p.title || "" })),
    keeps,
    officeKinds: OFFICE_KINDS,
  };
}

/**
 * Put a person in an office from a date (today by default). Whoever held it hands over that day.
 * Returns the office, so the caller can keep linked settings (the Company MD) in step.
 */
export async function assignOffice(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, officeId: string, body: Record<string, unknown>) {
  await ensureOrganisation(env, tree);
  const office = await env.DB.prepare("SELECT id, kind, title, entity_id FROM offices WHERE id = ?").bind(officeId).first<{ id: string; kind: string; title: string; entity_id: string }>();
  if (!office) throw new InvoiceError("That office does not exist", 404);
  await requireKeeper(env, tree, finance, caller, office.entity_id);
  const startsOn = String(body.startsOn || isoToday());
  if (!DATE.test(startsOn)) throw new InvoiceError("Give the start date as YYYY-MM-DD");
  const norm = normaliseEmail(String(body.email || ""));
  const person = await env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ? AND active = 1").bind(norm).first<{ email: string; name: string }>();
  if (!person) throw new InvoiceError("The office holder must be someone who uses Centra", 404);
  const now = nowIso();
  // Whoever holds it on that date hands over; any later appointment already made is replaced.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM office_holders WHERE office_id = ? AND starts_on >= ?").bind(office.id, startsOn),
    env.DB.prepare("UPDATE office_holders SET ends_on = ? WHERE office_id = ? AND (ends_on IS NULL OR ends_on > ?)").bind(startsOn, office.id, startsOn),
    env.DB.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), office.id, norm, startsOn, caller, now),
  ]);
  return { office: { id: office.id, kind: office.kind, title: office.title, unitId: office.entity_id }, holder: person, startsOn };
}

/** Leave an office empty from today. */
export async function vacateOffice(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, officeId: string) {
  const office = await env.DB.prepare("SELECT id, kind, title, entity_id FROM offices WHERE id = ?").bind(officeId).first<{ id: string; kind: string; title: string; entity_id: string }>();
  if (!office) throw new InvoiceError("That office does not exist", 404);
  await requireKeeper(env, tree, finance, caller, office.entity_id);
  const today = isoToday();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM office_holders WHERE office_id = ? AND starts_on > ?").bind(office.id, today),
    env.DB.prepare("UPDATE office_holders SET ends_on = ? WHERE office_id = ? AND (ends_on IS NULL OR ends_on > ?)").bind(today, office.id, today),
  ]);
  return { office: { id: office.id, kind: office.kind, title: office.title, unitId: office.entity_id } };
}

/** Offices a company adds for itself (an Auditor, a Company Secretary) have a kind that starts with this. */
const CUSTOM = "custom:";

/** Add an office of the company's own to a company or unit. Approval chains keep to the built-in offices. */
export async function addOffice(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  await requireKeeper(env, tree, finance, caller, unitId);
  const title = String(body.title || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (title.length < 3) throw new InvoiceError("Give the office a title of at least 3 characters");
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!slug) throw new InvoiceError("Give the office a title with letters or numbers in it");
  const orgUnitId = body.orgUnitId ? String(body.orgUnitId) : null;
  if (orgUnitId) {
    const unit = await env.DB.prepare("SELECT entity_id FROM org_units WHERE id = ?").bind(orgUnitId).first<{ entity_id: string }>();
    if (!unit) throw new InvoiceError("That unit does not exist", 404);
    if (unit.entity_id !== unitId) throw new InvoiceError("That unit belongs to another company", 409);
  }
  const kind = `${CUSTOM}${slug}`;
  const taken = await env.DB.prepare("SELECT id FROM offices WHERE kind = ? AND entity_id = ?").bind(kind, unitId).first();
  if (taken) throw new InvoiceError("This company already has an office with that title", 409);
  const id = `${kind}@${unitId}`;
  await env.DB.prepare("INSERT INTO offices (id, kind, title, entity_id, org_unit_id, independent, sort) VALUES (?, ?, ?, ?, ?, 0, 100)").bind(id, kind, title, unitId, orgUnitId).run();
  return { id, kind, title, unitId };
}

/** Remove an office the company added, once nobody holds it. The built-in offices stay. */
export async function removeOffice(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, officeId: string) {
  const office = await env.DB.prepare("SELECT id, kind, title, entity_id FROM offices WHERE id = ?").bind(officeId).first<{ id: string; kind: string; title: string; entity_id: string }>();
  if (!office) throw new InvoiceError("That office does not exist", 404);
  await requireKeeper(env, tree, finance, caller, office.entity_id);
  if (!office.kind.startsWith(CUSTOM)) throw new InvoiceError("Only an office you added can be removed", 409);
  if (await holderOf(env, office.id)) throw new InvoiceError("Someone holds this office. Vacate it first", 409);
  await env.DB.batch([env.DB.prepare("DELETE FROM office_holders WHERE office_id = ?").bind(office.id), env.DB.prepare("DELETE FROM offices WHERE id = ?").bind(office.id)]);
  return { office: { id: office.id, kind: office.kind, title: office.title, unitId: office.entity_id } };
}

/** Add or change an org unit (a group function, independent office, business unit or department). */
export async function saveOrgUnit(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const unitId = String(body.unitId || "");
  await requireKeeper(env, tree, finance, caller, unitId);
  const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (name.length < 2) throw new InvoiceError("Give the org unit a name");
  const classification = String(body.classification || "");
  if (!(CLASSIFICATIONS as readonly string[]).includes(classification)) throw new InvoiceError("Choose what it is: independent office, group function, business unit or department");
  const code = String(body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{2,24}$/.test(code)) throw new InvoiceError("Give a code of 2 to 24 letters, numbers or dashes, e.g. ORG-AFH-FNC");
  const parentId = body.parentId ? String(body.parentId) : null;
  const reportsTo = String(body.reportsTo || "").trim().slice(0, 40);
  if (reportsTo && !OFFICE_KINDS[reportsTo]) throw new InvoiceError("Reports to must be one of the offices");
  const active = body.active === undefined ? 1 : body.active ? 1 : 0;
  const id = body.id ? String(body.id) : `ou-${crypto.randomUUID()}`;
  if (parentId) {
    if (parentId === id) throw new InvoiceError("An org unit cannot sit under itself");
    const parent = await env.DB.prepare("SELECT id FROM org_units WHERE id = ?").bind(parentId).first();
    if (!parent) throw new InvoiceError("That parent org unit does not exist", 404);
  }
  const clash = await env.DB.prepare("SELECT id FROM org_units WHERE code = ? AND id <> ?").bind(code, id).first();
  if (clash) throw new InvoiceError("Another org unit already has that code", 409);
  if (body.id) {
    const existing = await env.DB.prepare("SELECT entity_id FROM org_units WHERE id = ?").bind(id).first<{ entity_id: string }>();
    if (!existing) throw new InvoiceError("That org unit does not exist", 404);
    await requireKeeper(env, tree, finance, caller, existing.entity_id);
    await env.DB.prepare("UPDATE org_units SET code = ?, name = ?, entity_id = ?, parent_id = ?, classification = ?, reports_to = ?, active = ? WHERE id = ?").bind(code, name, unitId, parentId, classification, reportsTo, active, id).run();
  } else {
    await env.DB.prepare("INSERT INTO org_units (id, code, name, entity_id, parent_id, classification, reports_to, active, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 100, ?)").bind(id, code, name, unitId, parentId, classification, reportsTo, active, nowIso()).run();
  }
  return { id, code, name, unitId, parentId, classification, reportsTo, active: Boolean(active) };
}

/**
 * Set a person's manager on a line from a date. The previous manager on that line hands over.
 * The keeper needs the right on a unit where the person holds a role.
 */
export async function setLine(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const line = body.line === "functional" ? "functional" : body.line === "operational" ? "operational" : null;
  if (!line) throw new InvoiceError("Choose the operational or functional line");
  const person = normaliseEmail(String(body.email || ""));
  const manager = normaliseEmail(String(body.manager || ""));
  if (!person || !manager) throw new InvoiceError("Choose the person and their manager");
  if (person === manager) throw new InvoiceError("A person cannot report to themselves");
  const startsOn = String(body.startsOn || isoToday());
  if (!DATE.test(startsOn)) throw new InvoiceError("Give the start date as YYYY-MM-DD");
  const [p, m] = await Promise.all([
    env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ? AND active = 1").bind(person).first<{ email: string; name: string }>(),
    env.DB.prepare("SELECT email, name FROM users WHERE email_norm = ? AND active = 1").bind(manager).first<{ email: string; name: string }>(),
  ]);
  if (!p || !m) throw new InvoiceError("Both people must use Centra", 404);
  await requirePersonKeeper(env, tree, finance, caller, person);
  // No loops: the manager must not already report (on the same line) up to the person.
  let cursor: string | null = manager;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === person) throw new InvoiceError(`That would make a loop: ${m.name || m.email} already reports up to ${p.name || p.email}`, 409);
    seen.add(cursor);
    const up = await managerOf(env, cursor, line, startsOn, false);
    cursor = up ? normaliseEmail(up.email) : null;
  }
  const functionName = String(body.functionName || "").trim().slice(0, 60);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reporting_lines WHERE email_norm = ? AND line = ? AND starts_on >= ?").bind(person, line, startsOn),
    env.DB.prepare("UPDATE reporting_lines SET ends_on = ? WHERE email_norm = ? AND line = ? AND (ends_on IS NULL OR ends_on > ?)").bind(startsOn, person, line, startsOn),
    env.DB.prepare(
      `INSERT INTO reporting_lines (id, employee_id, email_norm, manager_employee_id, manager_norm, line, function_name, starts_on, created_by, created_at)
       VALUES (?, (SELECT id FROM employees WHERE email_norm = ?), ?, (SELECT id FROM employees WHERE email_norm = ?), ?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), person, person, manager, manager, line, functionName, startsOn, caller, nowIso()),
  ]);
  return { line, person: p, manager: m, functionName, startsOn };
}

/** End a person's line from today (they no longer report to anyone on it). */
export async function endLine(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, body: Record<string, unknown>) {
  const line = body.line === "functional" ? "functional" : "operational";
  const person = normaliseEmail(String(body.email || ""));
  await requirePersonKeeper(env, tree, finance, caller, person);
  const today = isoToday();
  const r = await env.DB.prepare("UPDATE reporting_lines SET ends_on = ? WHERE email_norm = ? AND line = ? AND (ends_on IS NULL OR ends_on > ?)").bind(today, person, line, today).run();
  if (!r.meta.changes) throw new InvoiceError("That person has no current manager on that line", 404);
  return { ended: true, line };
}

/** The keeper must have the right on at least one unit where the person holds a role. */
async function requirePersonKeeper(env: Env, tree: Tree, finance: Map<string, Role>, caller: string, person: string) {
  const { results } = await env.DB.prepare("SELECT entity_id FROM memberships WHERE email_norm = ? UNION SELECT entity_id FROM module_roles WHERE email_norm = ?").bind(person, person).all<{ entity_id: string }>();
  for (const r of results) if (tree.byId.has(r.entity_id) && (await mayKeepOrg(env, tree, finance, caller, r.entity_id))) return;
  throw new InvoiceError("Setting reporting lines needs the admin role, or HR officer, on a unit where this person works", 403);
}

/** The people who report to someone today, on either line, and to managers they stand in for today. */
export async function reportsOf(env: Env, email: string) {
  const today = isoToday();
  const { results } = await env.DB.prepare(
    `SELECT u.email, u.name, u.title, r.line FROM reporting_lines r JOIN users u ON u.email_norm = r.email_norm
     WHERE (r.manager_norm = ? OR r.manager_norm IN (SELECT a.manager_norm FROM acting_managers a WHERE a.acting_norm = ? AND a.ended_at IS NULL AND a.starts_on <= ? AND a.last_day >= ?))
       AND r.starts_on <= ? AND (r.ends_on IS NULL OR r.ends_on > ?) AND u.active = 1 ORDER BY lower(u.name)`,
  )
    .bind(normaliseEmail(email), normaliseEmail(email), today, today, today, today)
    .all<{ email: string; name: string; title: string; line: string }>();
  return results;
}

/** Settings saved a new Company MD: they hold the office from today. Unknown people are ignored. */
export async function appointCompanyMd(env: Env, tree: Tree, unitId: string, email: string, by: string): Promise<void> {
  await ensureOrganisation(env, tree);
  const norm = normaliseEmail(email);
  const user = await env.DB.prepare("SELECT email FROM users WHERE email_norm = ? AND active = 1").bind(norm).first();
  if (!user) return;
  const officeId = `company_md@${unitId}`;
  const current = await holderOf(env, officeId);
  if (current && normaliseEmail(current.email) === norm) return;
  const today = isoToday();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM office_holders WHERE office_id = ? AND starts_on >= ?").bind(officeId, today),
    env.DB.prepare("UPDATE office_holders SET ends_on = ? WHERE office_id = ? AND (ends_on IS NULL OR ends_on > ?)").bind(today, officeId, today),
    env.DB.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), officeId, norm, today, by, nowIso()),
  ]);
}

/** The Company MD office was filled or emptied on the Organisation page: the settings follow. */
export async function syncMdSetting(env: Env, unitId: string, email: string): Promise<void> {
  const row = await env.DB.prepare("SELECT data FROM settings WHERE entity_id = ?").bind(unitId).first<{ data: string }>();
  const data = row ? JSON.parse(row.data) : {};
  data.mdEmail = email;
  await env.DB.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (entity_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").bind(unitId, JSON.stringify(data), nowIso()).run();
}

/** Settings cleared the Company MD: the office is left empty from today. */
export async function clearCompanyMd(env: Env, unitId: string): Promise<void> {
  const officeId = `company_md@${unitId}`;
  const today = isoToday();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM office_holders WHERE office_id = ? AND starts_on > ?").bind(officeId, today),
    env.DB.prepare("UPDATE office_holders SET ends_on = ? WHERE office_id = ? AND (ends_on IS NULL OR ends_on > ?)").bind(today, officeId, today),
  ]);
}

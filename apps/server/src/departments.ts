// Departments and teams (docs: migration 0057). A company has Service Units and Component Units,
// each with teams; they are org_units rows. HR officers and admins, and Finance admins, keep them
// (mayKeepOrg). HR is the source of truth: Projects mirrors them (syncProjectDepartments).
import { DepartmentEdit, DepartmentMemberAdd, NewDepartment, type CompanyDepartments, type Department, type DepartmentMember, type UnitType } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "./activity";
import { convertComponent, mergePreview } from "./departments-merge";
import type { Env } from "./env";
import { valid, type AppEnv } from "./hono";
import { json, nowIso } from "./http";
import { companyMdFor, mayKeepOrg } from "./org";
import { atLeast, type Role, type Tree, type Unit } from "./units";

interface UnitRow {
  id: string;
  entity_id: string;
  parent_id: string | null;
  unit_type: string;
  classification: string;
  name: string;
  head_norm: string | null;
  active: number;
}

/** The unit_type of a row, filling in rows written before 0057. */
const typeOf = (r: Pick<UnitRow, "unit_type" | "classification">): UnitType =>
  r.unit_type === "service" || r.unit_type === "component" || r.unit_type === "team" ? r.unit_type : r.classification === "business_unit" ? "component" : "service";

/** Each person's current HR job record, as SQL: the latest one in effect today. */
const CURRENT_JOB = `SELECT e.email_norm, emp.org_unit_id, emp.entity_id FROM employees e
  JOIN employment emp ON emp.employee_id = e.id
  WHERE e.status = 'active' AND e.email_norm IS NOT NULL
    AND emp.id = (SELECT x.id FROM employment x WHERE x.employee_id = e.id AND x.effective_from <= ?1 ORDER BY x.effective_from DESC, x.recorded_at DESC LIMIT 1)`;

interface Person {
  email: string;
  name: string;
  title: string;
}

async function peopleByNorm(env: Env): Promise<Map<string, Person>> {
  const { results } = await env.DB.prepare("SELECT email_norm, email, name, title FROM users WHERE active = 1").all<{ email_norm: string; email: string; name: string; title: string }>();
  return new Map(results.map((u) => [u.email_norm, { email: u.email, name: u.name || u.email, title: u.title || "" }]));
}

async function unitRows(env: Env): Promise<UnitRow[]> {
  const { results } = await env.DB.prepare("SELECT id, entity_id, parent_id, unit_type, classification, name, head_norm, active FROM org_units WHERE active = 1 ORDER BY sort, lower(name)").all<UnitRow>();
  return results;
}

/** Who is in each unit: added here, or placed there by their HR job record. */
async function membersByUnit(env: Env): Promise<Map<string, Map<string, boolean>>> {
  const [added, fromRecord] = await Promise.all([
    env.DB.prepare("SELECT org_unit_id, email_norm FROM org_unit_members").all<{ org_unit_id: string; email_norm: string }>(),
    env.DB.prepare(CURRENT_JOB).bind(isoToday()).all<{ email_norm: string; org_unit_id: string | null }>(),
  ]);
  const out = new Map<string, Map<string, boolean>>();
  const put = (unit: string, norm: string, record: boolean) => {
    const m = out.get(unit) ?? new Map<string, boolean>();
    m.set(norm, record || (m.get(norm) ?? false));
    out.set(unit, m);
  };
  for (const r of added.results) put(r.org_unit_id, r.email_norm, false);
  for (const r of fromRecord.results) if (r.org_unit_id) put(r.org_unit_id, r.email_norm, true);
  return out;
}

/** The companies: the holding and its subsidiaries (and components not yet made departments). */
const companiesOf = (tree: Tree): Unit[] => [...tree.byId.values()].filter((u) => u.kind !== "component" && u.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

export async function departmentsView(env: Env, tree: Tree, access: Map<string, Role>, email: string) {
  const [rows, members, people, roleRows, jobRows] = await Promise.all([
    unitRows(env),
    membersByUnit(env),
    peopleByNorm(env),
    env.DB.prepare("SELECT email_norm, entity_id FROM access_roles UNION SELECT email_norm, entity_id FROM memberships UNION SELECT email_norm, entity_id FROM module_roles").all<{ email_norm: string; entity_id: string }>(),
    env.DB.prepare(CURRENT_JOB).bind(isoToday()).all<{ email_norm: string; entity_id: string }>(),
  ]);
  const companies: CompanyDepartments[] = [];
  for (const company of companiesOf(tree)) {
    const components = tree.children(company.id).filter((u) => u.kind === "component");
    const reach = [company.id, ...components.map((c) => c.id)];
    const canEdit = await mayKeepOrg(env, tree, access, email, company.id);
    if (!canEdit && !reach.some((id) => access.has(id))) continue;
    // Anyone with a role on the company or above it, and anyone employed by it.
    const holds = new Set([...reach, ...tree.chain(company.id).map((u) => u.id)]);
    const norms = new Set<string>();
    for (const r of roleRows.results) if (holds.has(r.entity_id)) norms.add(r.email_norm);
    for (const r of jobRows.results) if (reach.includes(r.entity_id)) norms.add(r.email_norm);
    const departments: Department[] = rows
      .filter((r) => tree.resolve(r.entity_id) === company.id)
      .map((r) => {
        const list: DepartmentMember[] = [...(members.get(r.id) ?? [])].flatMap(([norm, fromRecord]) => {
          const p = people.get(norm);
          return p ? [{ ...p, fromRecord }] : [];
        });
        const head = r.head_norm ? people.get(r.head_norm) : undefined;
        return { id: r.id, parentId: r.parent_id, type: typeOf(r), name: r.name, headEmail: head?.email ?? null, headName: head?.name ?? null, members: list.sort((a, b) => a.name.localeCompare(b.name)) };
      });
    const canConvert = atLeast(access.get(company.id), "admin");
    // The holding company has no MD; a company's MD heads all its units and needs no home unit of their own.
    const md = company.kind === "holding" ? null : await companyMdFor(env, tree, company.id);
    companies.push({
      id: company.id,
      name: company.name,
      canEdit,
      canConvert,
      leader: md ? { email: md.email, name: md.name || md.email, title: md.title } : null,
      departments,
      people: canEdit ? [...norms].flatMap((n) => (people.has(n) ? [people.get(n)!] : [])).sort((a, b) => a.name.localeCompare(b.name)) : [],
      mergeable: canConvert ? await Promise.all(components.map((c) => mergePreview(env, c))) : [],
    });
  }
  return { companies };
}

async function keeper(env: Env, tree: Tree, access: Map<string, Role>, email: string, entityId: string) {
  if (!tree.byId.has(entityId)) throw new InvoiceError("That company does not exist", 404);
  if (!(await mayKeepOrg(env, tree, access, email, entityId))) throw new InvoiceError("Keeping departments needs the admin role or the HR team on this company", 403);
}

async function loadUnit(env: Env, id: string): Promise<UnitRow> {
  const row = await env.DB.prepare("SELECT id, entity_id, parent_id, unit_type, classification, name, head_norm, active FROM org_units WHERE id = ?").bind(id).first<UnitRow>();
  if (!row) throw new InvoiceError("That department does not exist", 404);
  return row;
}

/** Insert one department or team. The name must be new beside its siblings. */
export async function createDepartment(env: Env, tree: Tree, entityId: string, type: UnitType, name: string, parentId: string | null): Promise<string> {
  const clean = name.trim().replace(/\s+/g, " ");
  const dup = await env.DB.prepare("SELECT 1 AS x FROM org_units WHERE entity_id = ? AND active = 1 AND lower(name) = lower(?) AND COALESCE(parent_id, '') = ?")
    .bind(entityId, clean, parentId ?? "")
    .first();
  if (dup) throw new InvoiceError(`There is already a ${parentId ? "team" : "department"} called ${clean}`, 409);
  const id = crypto.randomUUID();
  const code = `${tree.get(entityId).prefix}-${clean.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "DEPT"}-${id.slice(0, 4).toUpperCase()}`;
  const classification = type === "component" ? "business_unit" : "department";
  await env.DB.prepare("INSERT INTO org_units (id, code, name, entity_id, parent_id, classification, unit_type, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 100, ?)")
    .bind(id, code, clean, entityId, parentId, classification, type, nowIso())
    .run();
  return id;
}

const STANDARD_SERVICE_UNITS = ["Finance", "Human Resources", "Procurement", "Inventory", "Administration"];

/**
 * Make Projects show what HR holds: one Projects department per department or team with people or
 * a head. Members added in Projects itself are left alone.
 */
export async function syncProjectDepartments(env: Env, tree: Tree, entityId: string): Promise<void> {
  const [rows, members, linked] = await Promise.all([
    unitRows(env),
    membersByUnit(env),
    env.DB.prepare("SELECT id, org_unit_id, name FROM pm_departments WHERE entity_id = ?").bind(entityId).all<{ id: string; org_unit_id: string | null; name: string }>(),
  ]);
  const mine = rows.filter((r) => tree.resolve(r.entity_id) === entityId);
  const byId = new Map(mine.map((r) => [r.id, r]));
  const byOrgUnit = new Map(linked.results.filter((d) => d.org_unit_id).map((d) => [d.org_unit_id!, d]));
  const byName = new Map(linked.results.map((d) => [d.name.toLowerCase(), d]));
  const writes: D1PreparedStatement[] = [];
  const now = nowIso();
  for (const r of mine) {
    const people = [...(members.get(r.id)?.keys() ?? [])];
    let dept = byOrgUnit.get(r.id);
    if (!dept && !people.length && !r.head_norm) continue;
    const parent = r.parent_id ? byId.get(r.parent_id) : undefined;
    const name = parent ? `${parent.name} · ${r.name}` : r.name;
    if (!dept) {
      // Adopt a Projects department of the same name; else make one.
      const same = byName.get(name.toLowerCase());
      if (same && !same.org_unit_id) {
        dept = same;
        writes.push(env.DB.prepare("UPDATE pm_departments SET org_unit_id = ? WHERE id = ?").bind(r.id, same.id));
      } else if (!same) {
        dept = { id: crypto.randomUUID(), org_unit_id: r.id, name };
        writes.push(env.DB.prepare("INSERT OR IGNORE INTO pm_departments (id, entity_id, name, org_unit_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(dept.id, entityId, name, r.id, now));
      } else continue;
    } else if (dept.name !== name && !byName.has(name.toLowerCase())) {
      writes.push(env.DB.prepare("UPDATE pm_departments SET name = ? WHERE id = ?").bind(name, dept.id));
    }
    writes.push(env.DB.prepare("UPDATE pm_departments SET head_user_id = ? WHERE id = ? AND head_user_id IS NOT ?").bind(r.head_norm, dept.id, r.head_norm));
    const wanted = [...new Set([...people, ...(r.head_norm ? [r.head_norm] : [])])];
    const marks = wanted.map((_, i) => `?${i + 2}`).join(",");
    writes.push(env.DB.prepare(`DELETE FROM pm_department_members WHERE department_id = ?1 AND source = 'hr'${wanted.length ? ` AND user_id NOT IN (${marks})` : ""}`).bind(dept.id, ...wanted));
    for (const norm of wanted) writes.push(env.DB.prepare("INSERT OR IGNORE INTO pm_department_members (department_id, user_id, created_at, source) VALUES (?, ?, ?, 'hr')").bind(dept.id, norm, now));
  }
  // A department closed in HR stops taking its HR members in Projects.
  for (const d of linked.results) if (d.org_unit_id && !byId.has(d.org_unit_id)) writes.push(env.DB.prepare("DELETE FROM pm_department_members WHERE department_id = ? AND source = 'hr'").bind(d.id));
  for (let i = 0; i < writes.length; i += 80) await env.DB.batch(writes.slice(i, i + 80));
}

export const companyUnitsApi = new Hono<AppEnv>();

companyUnitsApi.get("/departments", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await departmentsView(env, tree, access, email));
});

companyUnitsApi.post("/departments", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const input = await valid(request, NewDepartment);
  await keeper(env, tree, access, email, input.entityId);
  let parentId: string | null = null;
  let type = input.type;
  if (input.parentId) {
    const parent = await loadUnit(env, input.parentId);
    if (tree.resolve(parent.entity_id) !== input.entityId) throw new InvoiceError("That department belongs to another company", 400);
    if (parent.parent_id) throw new InvoiceError("A team cannot have teams of its own", 400);
    parentId = parent.id;
    type = "team";
  } else if (type === "team") throw new InvoiceError("Choose the department this team belongs to", 400);
  const id = await createDepartment(env, tree, input.entityId, type, input.name, parentId);
  await logActivity(env, { unitId: input.entityId, kind: "org", action: "unit", summary: `Added the ${parentId ? "team" : `${type} unit`} ${input.name}`, actor: email });
  return json({ id }, 201);
});

companyUnitsApi.post("/departments/standard", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const entityId = String(((await request.json().catch(() => ({}))) as { entityId?: unknown }).entityId ?? "");
  await keeper(env, tree, access, email, entityId);
  const have = new Set((await unitRows(env)).filter((r) => tree.resolve(r.entity_id) === entityId && !r.parent_id).map((r) => r.name.toLowerCase()));
  let made = 0;
  for (const name of STANDARD_SERVICE_UNITS) {
    if (have.has(name.toLowerCase())) continue;
    await createDepartment(env, tree, entityId, "service", name, null);
    made++;
  }
  if (made) await logActivity(env, { unitId: entityId, kind: "org", action: "unit", summary: `Added ${made} standard service units`, actor: email });
  return json({ made });
});

companyUnitsApi.patch("/departments/:id", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const input = await valid(request, DepartmentEdit);
  const row = await loadUnit(env, c.req.param("id"));
  const entityId = tree.resolve(row.entity_id);
  await keeper(env, tree, access, email, entityId);
  let head = row.head_norm;
  if (input.headEmail !== undefined) {
    head = input.headEmail ? normaliseEmail(input.headEmail) : null;
    if (head && !(await env.DB.prepare("SELECT 1 AS x FROM users WHERE email_norm = ? AND active = 1").bind(head).first())) throw new InvoiceError("That person cannot sign in to Centra", 400);
  }
  const active = input.active === undefined ? row.active : input.active ? 1 : 0;
  await env.DB.batch([
    env.DB.prepare("UPDATE org_units SET name = ?, head_norm = ?, active = ? WHERE id = ?").bind(input.name ?? row.name, head, active, row.id),
    // Closing a department closes its teams.
    ...(active ? [] : [env.DB.prepare("UPDATE org_units SET active = 0 WHERE parent_id = ?").bind(row.id)]),
  ]);
  await syncProjectDepartments(env, tree, entityId);
  await logActivity(env, { unitId: entityId, kind: "org", action: "unit", summary: active ? `Changed the department ${input.name ?? row.name}` : `Closed the department ${row.name}`, actor: email });
  return json({ id: row.id });
});

async function changeMember(c: { env: Env; tree: Tree; access: Map<string, Role>; email: string }, unitId: string, memberEmail: string, add: boolean) {
  const row = await loadUnit(c.env, unitId);
  const entityId = c.tree.resolve(row.entity_id);
  await keeper(c.env, c.tree, c.access, c.email, entityId);
  const norm = normaliseEmail(memberEmail);
  const person = await c.env.DB.prepare("SELECT name, email FROM users WHERE email_norm = ? AND active = 1").bind(norm).first<{ name: string; email: string }>();
  if (add && !person) throw new InvoiceError("That person cannot sign in to Centra. Add them under People first.", 400);
  if (add) await c.env.DB.prepare("INSERT OR IGNORE INTO org_unit_members (org_unit_id, email_norm, added_by, added_at) VALUES (?, ?, ?, ?)").bind(unitId, norm, c.email, nowIso()).run();
  else await c.env.DB.prepare("DELETE FROM org_unit_members WHERE org_unit_id = ? AND email_norm = ?").bind(unitId, norm).run();
  await syncProjectDepartments(c.env, c.tree, entityId);
  await logActivity(c.env, { unitId: entityId, kind: "org", action: "unit", summary: `${add ? "Added" : "Removed"} ${person?.name || person?.email || memberEmail} ${add ? "to" : "from"} ${row.name}`, actor: c.email });
  return { id: unitId };
}

companyUnitsApi.post("/departments/:id/members", async (c) => {
  const ctx = c.get("ctx");
  const input = await valid(ctx.request, DepartmentMemberAdd);
  return json(await changeMember(ctx, c.req.param("id"), input.email, true));
});

companyUnitsApi.delete("/departments/:id/members/:email", async (c) => json(await changeMember(c.get("ctx"), c.req.param("id"), decodeURIComponent(c.req.param("email")), false)));

companyUnitsApi.post("/departments/convert/:unitId", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const input = (await request.json().catch(() => ({}))) as { keep?: unknown };
  const keep = Array.isArray(input.keep) ? input.keep.map(String) : [];
  const done = await convertComponent(env, tree, access, email, c.req.param("unitId"), keep);
  return json(done);
});

// Centra HR, the employee register (docs/HR-FRAMEWORK.md, 0.17 step 1). Written with Drizzle.
//
// Who sees what:
//   HR officer or HR admin on a company: every employee employed there (and in its units), and may
//     add people and record job changes.
//   A line manager: the records of the people who report to them, without changing them.
//   Everyone: their own record.
// Restricted details (date of birth, IDs, bank, pay) are not here: they stay in the restricted vault.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { ensureDefaultStaffAccess } from "../access";
import type { EmployeeRecord, EmployeeSummary, EmploymentEntry, HrOptions } from "@finance-desk/contracts";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { departments, employeeIds, employees, employment, orgUnits, positions, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso } from "../http";
import { moduleAccessFor, moduleAtLeast } from "../modules";
import { migrateUserEmail } from "../people";
import type { Tree } from "../units";
import { checkPosition, managersOf, managesEmployee, positionChoices, syncLines } from "./lines";

type NewEmployeeIn = z.output<typeof import("@finance-desk/contracts").NewEmployee>;
type ChangeIn = z.output<typeof import("@finance-desk/contracts").EmploymentChange>;
type DetailsIn = z.output<typeof import("@finance-desk/contracts").EmployeeDetails>;
type EmployeeRow = typeof employees.$inferSelect;
type EmploymentRow = typeof employment.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
export const displayName = (e: Pick<EmployeeRow, "firstName" | "lastName" | "preferredName">) => `${e.preferredName || e.firstName} ${e.lastName}`.trim();

/** The person's HR role on each unit they can reach, a role covering the units below it. */
export async function hrAccess(env: Env, tree: Tree, email: string) {
  return moduleAccessFor(env, tree, email, "hr");
}

export const keeps = (access: Map<string, string>, unitId: string) => moduleAtLeast("hr", access.get(unitId), "officer");

/** The choices the HR forms offer, limited to what this person may use. */
export async function hrOptions(env: Env, tree: Tree, email: string): Promise<HrOptions> {
  const access = await hrAccess(env, tree, email);
  const [deps, units] = await Promise.all([
    db(env).select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.active, 1)).orderBy(asc(departments.sort)),
    db(env).select({ id: orgUnits.id, name: orgUnits.name, entityId: orgUnits.entityId }).from(orgUnits).where(eq(orgUnits.active, 1)).orderBy(asc(orgUnits.name)),
  ]);
  const ranks = ["employee", "manager", "officer", "admin"] as const;
  const best = [...access.values()].reduce<(typeof ranks)[number] | null>((top, r) => (ranks.indexOf(r as never) > (top ? ranks.indexOf(top) : -1) ? (r as (typeof ranks)[number]) : top), null);
  return {
    // In the order of the company tree: each company, then its units under it.
    units: [...tree.byId.values()]
      .filter((u) => !u.parentId)
      .flatMap((r) => tree.subtree(r.id))
      .filter((u) => access.has(u.id))
      .map((u) => ({ id: u.id, name: u.name, path: tree.chain(u.id).reverse().map((x) => x.name), canAdd: keeps(access, u.id) })),
    departments: deps,
    orgUnits: units.filter((o) => access.has(o.entityId)),
    positions: await positionChoices(env, [...access.keys()].filter((id) => keeps(access, id))),
    role: best,
  };
}

/** The job that applies today: the latest entry from today or before, else the first one ahead. */
export function currentOf(rows: EmploymentRow[], today = isoToday()): EmploymentRow | null {
  const sorted = [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.recordedAt.localeCompare(b.recordedAt));
  const past = sorted.filter((r) => r.effectiveFrom <= today);
  return past.at(-1) ?? sorted[0] ?? null;
}

async function names(env: Env) {
  const [deps, units, posts] = await Promise.all([db(env).select().from(departments), db(env).select().from(orgUnits), db(env).select({ id: positions.id, title: positions.title }).from(positions)]);
  return { dep: new Map(deps.map((d) => [d.code, d.name])), org: new Map(units.map((o) => [o.id, o.name])), pos: new Map(posts.map((p) => [p.id, p.title])) };
}

function entryOut(r: EmploymentRow, tree: Tree, n: Awaited<ReturnType<typeof names>>): EmploymentEntry {
  return {
    id: r.id,
    effectiveFrom: r.effectiveFrom,
    entityId: r.entityId,
    entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
    orgUnitId: r.orgUnitId,
    orgUnitName: r.orgUnitId ? (n.org.get(r.orgUnitId) ?? null) : null,
    departmentCode: r.departmentCode,
    departmentName: r.departmentCode ? (n.dep.get(r.departmentCode) ?? null) : null,
    jobTitle: r.jobTitle,
    positionId: r.positionId ?? null,
    positionTitle: r.positionId ? (n.pos.get(r.positionId) ?? null) : null,
    category: r.category,
    workLocation: r.workLocation,
    reason: r.reason,
    recordedBy: r.recordedBy,
    recordedAt: r.recordedAt,
  };
}

/** The staff list for the units where this person keeps HR records. */
export async function listEmployees(env: Env, tree: Tree, email: string, query: { q?: string; unit?: string; status?: string }) {
  const access = await hrAccess(env, tree, email);
  const kept = [...access.keys()].filter((id) => keeps(access, id));
  if (!kept.length) return { people: [] as EmployeeSummary[], canAdd: false };
  const scope = query.unit && kept.includes(query.unit) ? new Set(tree.subtree(query.unit).map((u) => u.id).filter((id) => kept.includes(id))) : new Set(kept);
  const status = query.status === "left" ? "left" : query.status === "all" ? null : "active";
  const people = await db(env)
    .select()
    .from(employees)
    .where(status ? eq(employees.status, status) : undefined)
    .orderBy(asc(employees.lastName), asc(employees.firstName));
  if (!people.length) return { people: [], canAdd: true };
  const jobs = await db(env).select().from(employment).where(inArray(employment.employeeId, people.map((p) => p.id)));
  const byPerson = new Map<string, EmploymentRow[]>();
  for (const j of jobs) byPerson.set(j.employeeId, [...(byPerson.get(j.employeeId) ?? []), j]);
  const n = await names(env);
  const emails = await linkedEmails(env, people);
  const q = (query.q || "").trim().toLowerCase();
  const out: EmployeeSummary[] = [];
  for (const p of people) {
    const cur = currentOf(byPerson.get(p.id) ?? []);
    if (!cur || !scope.has(cur.entityId)) continue;
    const row: EmployeeSummary = {
      id: p.id,
      name: displayName(p),
      email: emails.get(p.id) ?? (p.workEmail || null),
      jobTitle: cur.jobTitle,
      entityId: cur.entityId,
      entityName: tree.byId.get(cur.entityId)?.name ?? cur.entityId,
      departmentName: cur.departmentCode ? (n.dep.get(cur.departmentCode) ?? null) : null,
      category: cur.category,
      status: p.status,
      joinedOn: p.joinedOn,
    };
    if (q && !`${row.id} ${row.name} ${p.firstName} ${p.lastName} ${row.email ?? ""} ${row.jobTitle} ${row.departmentName ?? ""}`.toLowerCase().includes(q)) continue;
    out.push(row);
  }
  return { people: out, canAdd: true };
}

async function linkedEmails(env: Env, people: EmployeeRow[]) {
  const norms = people.map((p) => p.emailNorm).filter((x): x is string => Boolean(x));
  if (!norms.length) return new Map<string, string>();
  const rows = await db(env).select({ emailNorm: users.emailNorm, email: users.email }).from(users).where(inArray(users.emailNorm, norms));
  const byNorm = new Map(rows.map((r) => [r.emailNorm, r.email]));
  return new Map(people.filter((p) => p.emailNorm && byNorm.has(p.emailNorm)).map((p) => [p.id, byNorm.get(p.emailNorm!)!]));
}

/** One employee's record, if this person may see it. */
export async function employeeRecord(env: Env, tree: Tree, email: string, id: string): Promise<EmployeeRecord> {
  const [p] = await db(env).select().from(employees).where(eq(employees.id, id)).limit(1);
  if (!p) throw new InvoiceError("There is no employee with that staff ID", 404);
  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, id)).orderBy(desc(employment.effectiveFrom), desc(employment.recordedAt));
  const cur = currentOf(jobs);
  const access = await hrAccess(env, tree, email);
  const edit = Boolean(cur && keeps(access, cur.entityId));
  const self = Boolean(p.emailNorm && p.emailNorm === normaliseEmail(email));
  if (!edit && !self && !(await managesEmployee(env, email, p))) throw new InvoiceError("You can't see that employee's record", 403);
  const [n, emails, managers] = await Promise.all([names(env), linkedEmails(env, [p]), managersOf(env, p)]);
  return {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    otherNames: p.otherNames,
    preferredName: p.preferredName,
    name: displayName(p),
    email: emails.get(p.id) ?? null,
    workEmail: p.workEmail,
    workPhone: p.workPhone,
    formerIds: safeList(p.formerIds),
    status: p.status,
    joinedOn: p.joinedOn,
    leftOn: p.leftOn,
    current: cur ? entryOut(cur, tree, n) : null,
    history: jobs.map((j) => entryOut(j, tree, n)),
    lineManager: managers.line,
    functionalManagers: managers.functional,
    can: { edit },
  };
}

function safeList(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** The signed-in person's own record. Links it to their sign-in the first time, by work email. */
export async function myRecord(env: Env, tree: Tree, email: string) {
  const norm = normaliseEmail(email);
  let [p] = await db(env).select().from(employees).where(eq(employees.emailNorm, norm)).limit(1);
  if (!p) {
    const candidates = await db(env).select().from(employees).where(and(isNull(employees.emailNorm), sql`lower(${employees.workEmail}) <> ''`));
    const match = candidates.find((c) => normaliseEmail(c.workEmail) === norm);
    if (match) {
      await db(env).update(employees).set({ emailNorm: norm, updatedAt: nowIso() }).where(eq(employees.id, match.id));
      await syncLines(env, match.id, norm);
      p = { ...match, emailNorm: norm };
    }
  }
  return { record: p ? await employeeRecord(env, tree, email, p.id) : null };
}

/** Check a job's company, org unit and department, and that this person keeps HR records there. */
async function checkJob(env: Env, tree: Tree, email: string, job: { entityId: string; orgUnitId?: string | null; departmentCode?: string | null; positionId?: string | null }) {
  await checkPosition(env, job.positionId, job.entityId);
  if (!tree.byId.has(job.entityId)) throw new InvoiceError("That company or unit does not exist");
  const access = await hrAccess(env, tree, email);
  if (!keeps(access, job.entityId)) throw new InvoiceError(`Keeping staff records for ${tree.get(job.entityId).name} needs the HR officer or HR admin role there`, 403);
  if (job.orgUnitId) {
    const [o] = await db(env).select().from(orgUnits).where(eq(orgUnits.id, job.orgUnitId)).limit(1);
    if (!o) throw new InvoiceError("That org unit does not exist");
    const chainIds = new Set(tree.chain(job.entityId).map((u) => u.id));
    if (!chainIds.has(o.entityId)) throw new InvoiceError(`${o.name} is not part of ${tree.get(job.entityId).name}`);
  }
  if (job.departmentCode) {
    const [d] = await db(env).select().from(departments).where(eq(departments.code, job.departmentCode)).limit(1);
    if (!d) throw new InvoiceError("That department does not exist");
  }
}

/** The next staff ID for the year someone joins: AFH-26-0001. Never issued twice. */
async function nextStaffId(env: Env, tree: Tree, joinedOn: string) {
  const year = joinedOn.slice(2, 4);
  const [row] = await db(env)
    .insert(employeeIds)
    .values({ year, last: 1 })
    .onConflictDoUpdate({ target: employeeIds.year, set: { last: sql`${employeeIds.last} + 1` } })
    .returning({ last: employeeIds.last });
  const root = [...tree.byId.values()].find((u) => !u.parentId);
  const prefix = (root?.prefix || "AFH").toUpperCase();
  return `${prefix}-${year}-${String(row.last).padStart(4, "0")}`;
}

/** Add an employee with their first job. Returns their record. */
export async function addEmployee(env: Env, tree: Tree, email: string, input: NewEmployeeIn): Promise<EmployeeRecord> {
  await checkJob(env, tree, email, input);
  let emailNorm: string | null = null;
  if (input.email) {
    const norm = normaliseEmail(input.email);
    const [u] = await db(env).select({ emailNorm: users.emailNorm }).from(users).where(eq(users.emailNorm, norm)).limit(1);
    if (u) {
      const [taken] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, norm)).limit(1);
      if (taken) throw new InvoiceError(`${input.email} already belongs to employee ${taken.id}`, 409);
      emailNorm = norm;
    }
  }
  const id = await nextStaffId(env, tree, input.joinedOn);
  const now = nowIso();
  await db(env).batch([
    db(env).insert(employees).values({
      id,
      emailNorm,
      firstName: input.firstName,
      lastName: input.lastName,
      otherNames: input.otherNames,
      preferredName: input.preferredName,
      workEmail: input.email,
      workPhone: input.workPhone,
      formerIds: JSON.stringify(input.formerIds),
      status: "active",
      joinedOn: input.joinedOn,
      createdBy: email,
      createdAt: now,
      updatedAt: now,
    }),
    db(env).insert(employment).values({
      id: crypto.randomUUID(),
      employeeId: id,
      effectiveFrom: input.joinedOn,
      entityId: input.entityId,
      orgUnitId: input.orgUnitId || null,
      departmentCode: input.departmentCode || null,
      positionId: input.positionId || null,
      jobTitle: input.jobTitle,
      category: input.category,
      workLocation: input.workLocation,
      reason: "Joined",
      recordedBy: email,
      recordedAt: now,
    }),
  ]);
  if (emailNorm) await syncLines(env, id, emailNorm);
  return employeeRecord(env, tree, email, id);
}

/** Record a change to someone's job from a date. Their history keeps every earlier entry. */
export async function changeEmployment(env: Env, tree: Tree, email: string, id: string, input: ChangeIn): Promise<EmployeeRecord> {
  const before = await employeeRecord(env, tree, email, id);
  if (!before.can.edit) throw new InvoiceError("Changing this person's job needs the HR officer or HR admin role where they work", 403);
  await checkJob(env, tree, email, input);
  if (input.effectiveFrom < before.joinedOn) throw new InvoiceError(`The change can't be before they joined (${before.joinedOn})`);
  await db(env).insert(employment).values({
    id: crypto.randomUUID(),
    employeeId: id,
    effectiveFrom: input.effectiveFrom,
    entityId: input.entityId,
    orgUnitId: input.orgUnitId || null,
    departmentCode: input.departmentCode || null,
    positionId: input.positionId || null,
    jobTitle: input.jobTitle,
    category: input.category,
    workLocation: input.workLocation,
    reason: input.reason,
    recordedBy: email,
    recordedAt: nowIso(),
  });
  if (before.email || before.workEmail) {
    await ensureDefaultStaffAccess(env, tree, {
      email: before.email || before.workEmail,
      unitId: input.entityId,
      name: before.name,
      title: input.jobTitle,
      grantedBy: email,
    });
  }
  return employeeRecord(env, tree, email, id);
}

/** Change names, work email and work phone. Migrates the linked sign-in account if the email changes. */
export async function updateEmployee(env: Env, tree: Tree, email: string, id: string, input: DetailsIn): Promise<EmployeeRecord> {
  const before = await employeeRecord(env, tree, email, id);
  if (!before.can.edit) throw new InvoiceError("Changing this record needs the HR officer or HR admin role where they work", 403);
  const updates: Partial<typeof employees.$inferInsert> = {
    firstName: input.firstName,
    lastName: input.lastName,
    otherNames: input.otherNames,
    preferredName: input.preferredName,
    workPhone: input.workPhone,
    updatedAt: nowIso(),
  };
  let linkedNorm: string | null = null;
  if (input.email !== undefined) {
    const nextEmail = input.email.trim().toLowerCase();
    updates.workEmail = nextEmail;
    if (nextEmail) {
      const [emp] = await db(env).select({ emailNorm: employees.emailNorm }).from(employees).where(eq(employees.id, id)).limit(1);
      const nextNorm = normaliseEmail(nextEmail);
      if (emp?.emailNorm) {
        if (emp.emailNorm !== nextNorm || (before.email && before.email.toLowerCase() !== nextEmail)) {
          await migrateUserEmail(env, before.email ?? emp.emailNorm, nextEmail);
        }
      } else {
        const [u] = await db(env).select({ emailNorm: users.emailNorm }).from(users).where(eq(users.emailNorm, nextNorm)).limit(1);
        if (u) {
          const [taken] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, nextNorm)).limit(1);
          if (!taken) {
            updates.emailNorm = nextNorm;
            linkedNorm = nextNorm;
          }
        }
      }
    }
  }
  await db(env).update(employees).set(updates).where(eq(employees.id, id));
  if (linkedNorm) await syncLines(env, id, linkedNorm);
  return employeeRecord(env, tree, email, id);
}


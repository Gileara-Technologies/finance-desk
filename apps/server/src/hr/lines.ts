// Centra HR 0.17: positions and reporting lines on staff records (docs/HR-0.17-PLAN.md, section A).
//
// A reporting line names the staff record on each side (employee_id, manager_employee_id) and keeps
// the Centra sign-in beside it where there is one (email_norm, manager_norm). Finance finds managers
// by sign-in (org.ts managerOf); HR finds them by staff record, here. syncLines keeps the two in step
// when a record gains a sign-in.
//
// Each person has one line manager (operational) and may have functional managers, one per
// function. Changes never overwrite: the old line ends the day the new one starts. ends_on is the
// first day a line no longer counts.
//
// An acting manager stands in for a manager from starts_on to last_day inclusive. Approvals and
// steps that would go to the manager go to them instead (routeOf). Both need Centra sign-ins.
//
// Who may do what:
//   HR officers and admins   positions, lines, team moves and acting managers where they keep records;
//                            decide change requests
//   a manager                sees their team, names who stands in for them, asks HR to change a line
//                            for someone in their team
import { LINE_LABEL, type ActingManager, type LinePerson, type LineRequest, type LinesView, type ManagerRef, type MyTeam, type Position } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, gt, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { logActivity } from "../activity";
import { actingManagers, departments, employees, employment, lineRequests, orgUnits, positions, reportingLines, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { keepersFor } from "./changes";
import { currentOf, displayName, hrAccess, keeps } from "./people";

type SetLineIn = z.output<typeof import("@finance-desk/contracts").SetLine>;
type EndLineIn = z.output<typeof import("@finance-desk/contracts").EndLine>;
type MoveTeamIn = z.output<typeof import("@finance-desk/contracts").MoveTeam>;
type ActingIn = z.output<typeof import("@finance-desk/contracts").ActingInput>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideLineRequest>;
type PositionIn = z.output<typeof import("@finance-desk/contracts").PositionInput>;
type LineRow = typeof reportingLines.$inferSelect;
type ActingRow = typeof actingManagers.$inferSelect;
type RequestRow = typeof lineRequests.$inferSelect;
type PositionRow = typeof positions.$inferSelect;
type Line = LineRow["line"];

const db = (env: Env) => drizzle(env.DB);
const RL = reportingLines;
const LINES_PAGE = "next/hr/lines";
const TEAM_PAGE = "next/hr/team";
const personPage = (id: string) => `next/hr/people/${id}`;

/** Someone as these screens need them: their record, current job and sign-in. */
export interface Staff {
  id: string;
  name: string;
  status: "active" | "left";
  joinedOn: string;
  emailNorm: string | null;
  /** Their Centra sign-in, when linked and active. */
  email: string | null;
  entityId: string;
  jobTitle: string;
  positionId: string | null;
  departmentCode: string | null;
}

type Who = { id: string; emailNorm: string | null };

/** Runs a query for ids in slices, as D1 takes at most 100 bound values in one statement. */
async function inSlices<T>(ids: string[], run: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 90) out.push(...(await run(unique.slice(i, i + 90))));
  return out;
}

/** Staff records with their current job. With no ids, everyone. */
export async function staffBook(env: Env, ids?: string[]): Promise<Map<string, Staff>> {
  const [people, jobs] = ids
    ? await Promise.all([inSlices(ids, (s) => db(env).select().from(employees).where(inArray(employees.id, s))), inSlices(ids, (s) => db(env).select().from(employment).where(inArray(employment.employeeId, s)))])
    : await Promise.all([db(env).select().from(employees), db(env).select().from(employment)]);
  const norms = people.map((p) => p.emailNorm).filter((x): x is string => Boolean(x));
  const signIns = new Map((await inSlices(norms, (s) => db(env).select({ emailNorm: users.emailNorm, email: users.email }).from(users).where(and(inArray(users.emailNorm, s), eq(users.active, 1))))).map((u) => [u.emailNorm, u.email]));
  const byPerson = new Map<string, (typeof jobs)[number][]>();
  for (const j of jobs) byPerson.set(j.employeeId, [...(byPerson.get(j.employeeId) ?? []), j]);
  const out = new Map<string, Staff>();
  for (const p of people) {
    const cur = currentOf(byPerson.get(p.id) ?? []);
    if (!cur) continue;
    out.set(p.id, {
      id: p.id,
      name: displayName(p),
      status: p.status,
      joinedOn: p.joinedOn,
      emailNorm: p.emailNorm,
      email: p.emailNorm ? (signIns.get(p.emailNorm) ?? null) : null,
      entityId: cur.entityId,
      jobTitle: cur.jobTitle,
      positionId: cur.positionId ?? null,
      departmentCode: cur.departmentCode,
    });
  }
  return out;
}

async function staffOf(env: Env, id: string, label = "employee") {
  const s = (await staffBook(env, [id])).get(id);
  if (!s) throw new InvoiceError(`There is no ${label} with that staff ID`, 404);
  return s;
}

const activeOn = (day: string): SQL => and(lte(RL.startsOn, day), or(isNull(RL.endsOn), gt(RL.endsOn, day)))!;
/** Lines for this person: by staff record, or by sign-in on lines not yet tied to a record. */
const personIs = (w: Who): SQL => (w.emailNorm ? or(eq(RL.employeeId, w.id), and(isNull(RL.employeeId), eq(RL.emailNorm, w.emailNorm)))! : eq(RL.employeeId, w.id));
const managerIs = (w: Who): SQL => (w.emailNorm ? or(eq(RL.managerEmployeeId, w.id), and(isNull(RL.managerEmployeeId), eq(RL.managerNorm, w.emailNorm)))! : eq(RL.managerEmployeeId, w.id));

/** Who stands in for each manager on a day, by the manager's sign-in. */
export async function actingOn(env: Env, day = isoToday()): Promise<Map<string, { email: string; name: string; lastDay: string; norm: string }>> {
  const rows = await db(env)
    .select({ managerNorm: actingManagers.managerNorm, actingNorm: actingManagers.actingNorm, lastDay: actingManagers.lastDay, email: users.email, name: users.name })
    .from(actingManagers)
    .innerJoin(users, eq(users.emailNorm, actingManagers.actingNorm))
    .where(and(isNull(actingManagers.endedAt), lte(actingManagers.startsOn, day), gte(actingManagers.lastDay, day), eq(users.active, 1)))
    .orderBy(desc(actingManagers.startsOn));
  const out = new Map<string, { email: string; name: string; lastDay: string; norm: string }>();
  for (const r of rows) if (!out.has(r.managerNorm)) out.set(r.managerNorm, { email: r.email, name: r.name || r.email, lastDay: r.lastDay, norm: r.actingNorm });
  return out;
}

/** Turns line rows into managers: names from the staff record (else the sign-in), with any acting cover. */
async function refsFor(env: Env, rows: LineRow[], day: string, staff?: Map<string, Staff>): Promise<Map<string, ManagerRef>> {
  if (!rows.length) return new Map();
  const ids = rows.map((r) => r.managerEmployeeId).filter((x): x is string => Boolean(x));
  const known = staff ?? (await staffBook(env, ids));
  const loose = rows.filter((r) => !r.managerEmployeeId && r.managerNorm).map((r) => r.managerNorm!);
  const signIns = new Map((await inSlices(loose, (s) => db(env).select().from(users).where(inArray(users.emailNorm, s)))).map((u) => [u.emailNorm, u]));
  const acting = await actingOn(env, day);
  const out = new Map<string, ManagerRef>();
  for (const r of rows) {
    const s = r.managerEmployeeId ? known.get(r.managerEmployeeId) : undefined;
    const u = !s && r.managerNorm ? signIns.get(r.managerNorm) : undefined;
    const norm = s?.emailNorm ?? r.managerNorm;
    const cover = norm ? acting.get(norm) : undefined;
    out.set(r.id, {
      employeeId: r.managerEmployeeId,
      name: s?.name ?? (u ? u.name || u.email : (r.managerNorm ?? "Unknown")),
      email: s ? (s.email ?? "") : u && u.active ? u.email : "",
      line: r.line,
      functionName: r.functionName,
      since: r.startsOn,
      reason: r.reason,
      acting: cover ? { email: cover.email, name: cover.name, lastDay: cover.lastDay } : null,
    });
  }
  return out;
}

/** Where an approval or step for this manager goes today: whoever stands in, else the manager. */
export const routeOf = (m: ManagerRef | null): string | null => (m ? m.acting?.email || m.email || null : null);

/** A person's line manager and functional managers on a day. */
export async function managersOf(env: Env, who: Who, day = isoToday()) {
  const rows = await db(env).select().from(RL).where(and(personIs(who), activeOn(day))).orderBy(desc(RL.startsOn));
  const refs = await refsFor(env, rows, day);
  const op = rows.find((r) => r.line === "operational");
  return { line: op ? refs.get(op.id)! : null, functional: rows.filter((r) => r.line === "functional").map((r) => refs.get(r.id)!) };
}

export async function lineManagerOf(env: Env, who: Who, day = isoToday()): Promise<ManagerRef | null> {
  return (await managersOf(env, who, day)).line;
}

/** The staff ID tied to a sign-in, if any. */
async function employeeIdOf(env: Env, email: string) {
  const [row] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, normaliseEmail(email))).limit(1);
  return row?.id ?? null;
}

/** Whether `email` manages this person today on either line, themselves or standing in for their manager. */
export async function managesEmployee(env: Env, email: string, who: Who, day = isoToday()) {
  const norm = normaliseEmail(email);
  const [mine, rows, acting] = await Promise.all([employeeIdOf(env, email), db(env).select().from(RL).where(and(personIs(who), activeOn(day))), actingOn(env, day)]);
  if (!rows.length) return false;
  const covered = new Set([...acting].filter(([, a]) => a.norm === norm).map(([m]) => m));
  const managerNorms = rows.some((r) => r.managerEmployeeId && !r.managerNorm) ? await managerNormsOf(env, rows) : new Map<string, string>();
  return rows.some((r) => {
    if (mine && r.managerEmployeeId === mine) return true;
    const m = r.managerNorm ?? (r.managerEmployeeId ? managerNorms.get(r.managerEmployeeId) : undefined);
    return m === norm || (m !== undefined && covered.has(m));
  });
}

async function managerNormsOf(env: Env, rows: LineRow[]) {
  const ids = rows.map((r) => r.managerEmployeeId).filter((x): x is string => Boolean(x));
  const found = await inSlices(ids, (s) => db(env).select({ id: employees.id, emailNorm: employees.emailNorm }).from(employees).where(inArray(employees.id, s)));
  return new Map(found.filter((f) => f.emailNorm).map((f) => [f.id, f.emailNorm!]));
}

/** Staff IDs of the people who report to `email` today. With `acting`, also those of managers they stand in for. */
export async function reportIdsOf(env: Env, email: string, day = isoToday(), opts: { line?: Line; acting?: boolean } = {}) {
  const norm = normaliseEmail(email);
  const mine = await employeeIdOf(env, email);
  const norms = [norm];
  if (opts.acting) for (const [m, a] of await actingOn(env, day)) if (a.norm === norm) norms.push(m);
  const ids = [mine, ...(opts.acting ? await idsOfNorms(env, norms.slice(1)) : [])].filter((x): x is string => Boolean(x));
  const who = or(inArray(RL.managerNorm, norms), ids.length ? inArray(RL.managerEmployeeId, ids) : undefined)!;
  const rows = await db(env)
    .select({ employeeId: RL.employeeId, emailNorm: RL.emailNorm })
    .from(RL)
    .where(and(who, activeOn(day), opts.line ? eq(RL.line, opts.line) : undefined));
  // Lines set by sign-in before the person had a staff record: find the record by the sign-in.
  const loose = rows.filter((r) => !r.employeeId && r.emailNorm).map((r) => r.emailNorm!);
  const found = await idsOfNorms(env, loose);
  return [...new Set([...rows.map((r) => r.employeeId).filter((x): x is string => Boolean(x)), ...found])];
}

async function idsOfNorms(env: Env, norms: string[]) {
  return (await inSlices(norms, (s) => db(env).select({ id: employees.id }).from(employees).where(inArray(employees.emailNorm, s)))).map((r) => r.id);
}

/** A staff record gained a sign-in: tie its lines both ways (lines set by sign-in, and by record). */
export async function syncLines(env: Env, employeeId: string, emailNorm: string) {
  await env.DB.batch([
    env.DB.prepare("UPDATE reporting_lines SET employee_id = ? WHERE email_norm = ? AND employee_id IS NULL").bind(employeeId, emailNorm),
    env.DB.prepare("UPDATE reporting_lines SET manager_employee_id = ? WHERE manager_norm = ? AND manager_employee_id IS NULL").bind(employeeId, emailNorm),
    env.DB.prepare("UPDATE reporting_lines SET email_norm = ? WHERE employee_id = ? AND email_norm IS NULL").bind(emailNorm, employeeId),
    env.DB.prepare("UPDATE reporting_lines SET manager_norm = ? WHERE manager_employee_id = ? AND manager_norm IS NULL").bind(emailNorm, employeeId),
    // The other side of those lines, where that person already has a record.
    env.DB.prepare("UPDATE reporting_lines SET manager_employee_id = (SELECT e.id FROM employees e WHERE e.email_norm = reporting_lines.manager_norm) WHERE employee_id = ? AND manager_employee_id IS NULL AND manager_norm IS NOT NULL").bind(employeeId),
    env.DB.prepare("UPDATE reporting_lines SET employee_id = (SELECT e.id FROM employees e WHERE e.email_norm = reporting_lines.email_norm) WHERE manager_employee_id = ? AND employee_id IS NULL AND email_norm IS NOT NULL").bind(employeeId),
  ]);
}

// ---- views ---------------------------------------------------------------------------------------

async function lookups(env: Env) {
  const [deps, units, posts] = await Promise.all([db(env).select().from(departments), db(env).select().from(orgUnits), db(env).select().from(positions)]);
  return { dep: new Map(deps.map((d) => [d.code, d.name])), org: new Map(units.map((o) => [o.id, o.name])), pos: new Map(posts.map((p) => [p.id, p])) };
}

/** People with their managers, all from one read of today's lines. */
async function peopleOut(env: Env, tree: Tree, people: Staff[], staff: Map<string, Staff>, day = isoToday()): Promise<LinePerson[]> {
  if (!people.length) return [];
  const wanted = new Set(people.map((p) => p.id));
  const norms = new Map(people.filter((p) => p.emailNorm).map((p) => [p.emailNorm!, p.id]));
  const rows = (await db(env).select().from(RL).where(activeOn(day)).orderBy(desc(RL.startsOn))).filter((r) => (r.employeeId ? wanted.has(r.employeeId) : r.emailNorm ? norms.has(r.emailNorm) : false));
  const refs = await refsFor(env, rows, day, staff);
  const n = await lookups(env);
  return people
    .map((p) => {
      const mine = rows.filter((r) => (r.employeeId ?? norms.get(r.emailNorm ?? "")) === p.id);
      const op = mine.find((r) => r.line === "operational");
      return {
        id: p.id,
        name: p.name,
        jobTitle: p.jobTitle,
        positionId: p.positionId,
        entityId: p.entityId,
        entityName: tree.byId.get(p.entityId)?.name ?? p.entityId,
        departmentName: p.departmentCode ? (n.dep.get(p.departmentCode) ?? null) : null,
        hasSignIn: Boolean(p.email),
        lineManager: op ? refs.get(op.id)! : null,
        functional: mine.filter((r) => r.line === "functional").map((r) => refs.get(r.id)!),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function onePerson(env: Env, tree: Tree, id: string) {
  const staff = await staffBook(env);
  const p = staff.get(id);
  if (!p) throw new InvoiceError("There is no employee with that staff ID", 404);
  return (await peopleOut(env, tree, [p], staff))[0];
}

function positionOut(r: PositionRow, tree: Tree, n: Awaited<ReturnType<typeof lookups>>, staff: Map<string, Staff>): Position {
  return {
    id: r.id,
    entityId: r.entityId,
    entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
    title: r.title,
    grade: r.grade,
    departmentCode: r.departmentCode,
    departmentName: r.departmentCode ? (n.dep.get(r.departmentCode) ?? null) : null,
    orgUnitId: r.orgUnitId,
    orgUnitName: r.orgUnitId ? (n.org.get(r.orgUnitId) ?? null) : null,
    reportsTo: r.reportsTo,
    reportsToTitle: r.reportsTo ? (n.pos.get(r.reportsTo)?.title ?? null) : null,
    description: r.description,
    active: Boolean(r.active),
    holders: [...staff.values()].filter((s) => s.status === "active" && s.positionId === r.id).map((s) => ({ id: s.id, name: s.name })),
  };
}

async function actingOut(env: Env, rows: ActingRow[], can: (r: ActingRow) => boolean, day = isoToday()): Promise<ActingManager[]> {
  const norms = rows.flatMap((r) => [r.managerNorm, r.actingNorm]);
  const signIns = new Map((await inSlices(norms, (s) => db(env).select().from(users).where(inArray(users.emailNorm, s)))).map((u) => [u.emailNorm, u]));
  const who = (norm: string) => {
    const u = signIns.get(norm);
    return { email: u?.email ?? norm, name: u?.name || u?.email || norm };
  };
  return rows.map((r) => ({
    id: r.id,
    manager: who(r.managerNorm),
    acting: who(r.actingNorm),
    startsOn: r.startsOn,
    lastDay: r.lastDay,
    reason: r.reason,
    current: !r.endedAt && r.startsOn <= day && r.lastDay >= day,
    canEnd: !r.endedAt && r.lastDay >= day && can(r),
  }));
}

async function requestsOut(env: Env, rows: RequestRow[], viewer: string, decides: (r: RequestRow) => boolean, staff: Map<string, Staff>): Promise<LineRequest[]> {
  const by = rows.map((r) => normaliseEmail(r.requestedBy));
  const signIns = new Map((await inSlices(by, (s) => db(env).select().from(users).where(inArray(users.emailNorm, s)))).map((u) => [u.emailNorm, u]));
  const me = normaliseEmail(viewer);
  return rows.map((r) => {
    const u = signIns.get(normaliseEmail(r.requestedBy));
    return {
      id: r.id,
      employeeId: r.employeeId,
      employeeName: staff.get(r.employeeId)?.name ?? r.employeeId,
      line: r.line,
      managerEmployeeId: r.managerEmployeeId,
      managerName: staff.get(r.managerEmployeeId)?.name ?? r.managerEmployeeId,
      functionName: r.functionName,
      startsOn: r.startsOn,
      reason: r.reason,
      status: r.status,
      requestedBy: r.requestedBy,
      requestedByName: u?.name || r.requestedBy,
      requestedAt: r.requestedAt,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      canDecide: r.status === "pending" && decides(r),
      canWithdraw: r.status === "pending" && normaliseEmail(r.requestedBy) === me,
    };
  });
}

/** One company's people, positions, acting managers and change requests, for HR. */
export async function linesView(env: Env, tree: Tree, email: string, entityId?: string): Promise<LinesView> {
  const access = await hrAccess(env, tree, email);
  const kept = [...tree.byId.values()].filter((u) => keeps(access, u.id));
  if (!kept.length) throw new InvoiceError("Reporting lines need the HR officer or HR admin role", 403);
  const id = entityId && kept.some((u) => u.id === entityId) ? entityId : kept[0].id;
  const scope = new Set(tree.subtree(id).map((u) => u.id));
  const staff = await staffBook(env);
  const people = [...staff.values()].filter((s) => s.status === "active" && scope.has(s.entityId));
  const norms = new Set(people.map((p) => p.emailNorm).filter(Boolean));
  const today = isoToday();
  const [posts, acting, requests] = await Promise.all([
    db(env).select().from(positions),
    db(env).select().from(actingManagers).where(and(isNull(actingManagers.endedAt), gte(actingManagers.lastDay, today))).orderBy(actingManagers.startsOn),
    db(env).select().from(lineRequests).orderBy(desc(lineRequests.requestedAt)),
  ]);
  const ids = new Set(people.map((p) => p.id));
  const recent = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const n = await lookups(env);
  return {
    entityId: id,
    companies: kept.map((u) => ({ id: u.id, name: tree.chain(u.id).reverse().map((x) => x.name).join(" / ") })),
    people: await peopleOut(env, tree, people, staff),
    positions: posts.filter((p) => scope.has(p.entityId)).map((p) => positionOut(p, tree, n, staff)).sort((a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title)),
    acting: await actingOut(env, acting.filter((a) => norms.has(a.managerNorm)), () => true),
    requests: await requestsOut(env, requests.filter((r) => ids.has(r.employeeId) && (r.status === "pending" || (r.decidedAt ?? "") >= recent)), email, () => true, staff),
  };
}

/** The people who report to the signed-in person, who stands in for whom, and their change requests. */
export async function myTeam(env: Env, tree: Tree, email: string): Promise<MyTeam> {
  const norm = normaliseEmail(email);
  const staff = await staffBook(env);
  const meRow = [...staff.values()].find((s) => s.emailNorm === norm) ?? null;
  const ids = await reportIdsOf(env, email);
  const people = ids.map((id) => staff.get(id)).filter((s): s is Staff => Boolean(s && s.status === "active"));
  const today = isoToday();
  const [acting, requests] = await Promise.all([
    db(env).select().from(actingManagers).where(and(isNull(actingManagers.endedAt), gte(actingManagers.lastDay, today), or(eq(actingManagers.managerNorm, norm), eq(actingManagers.actingNorm, norm)))).orderBy(actingManagers.startsOn),
    db(env).select().from(lineRequests).where(eq(lineRequests.requestedBy, email)).orderBy(desc(lineRequests.requestedAt)).limit(30),
  ]);
  const where = new Set([...people.map((p) => p.entityId), ...(meRow ? [meRow.entityId] : [])]);
  const access = await hrAccess(env, tree, email);
  const decides = (r: RequestRow) => keeps(access, staff.get(r.employeeId)?.entityId ?? "");
  return {
    people: await peopleOut(env, tree, people, staff),
    covering: await actingOut(env, acting.filter((a) => a.actingNorm === norm), () => false),
    coveredBy: await actingOut(env, acting.filter((a) => a.managerNorm === norm), () => true),
    requests: await requestsOut(env, requests, email, decides, staff),
    choices: [...staff.values()]
      .filter((s) => s.status === "active" && where.has(s.entityId))
      .map((s) => ({ id: s.id, name: s.name, jobTitle: s.jobTitle, hasSignIn: Boolean(s.email) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    me: meRow?.id ?? null,
  };
}

// ---- positions ------------------------------------------------------------------------------------

export async function savePosition(env: Env, tree: Tree, email: string, id: string | null, input: PositionIn): Promise<Position> {
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("That company or unit does not exist");
  const access = await hrAccess(env, tree, email);
  if (!keeps(access, input.entityId)) throw new InvoiceError(`Positions for ${tree.get(input.entityId).name} need the HR officer or HR admin role there`, 403);
  const all = await db(env).select().from(positions);
  const before = id ? all.find((p) => p.id === id) : undefined;
  if (id && !before) throw new InvoiceError("There is no such position", 404);
  if (before && before.entityId !== input.entityId) throw new InvoiceError("A position stays with its company. Add a new one for the other company.");
  if (input.active && all.some((p) => p.id !== id && p.active && p.entityId === input.entityId && p.title.toLowerCase() === input.title.toLowerCase())) throw new InvoiceError(`${tree.get(input.entityId).name} already has a position called ${input.title}`, 409);
  if (input.orgUnitId) {
    const [o] = await db(env).select().from(orgUnits).where(eq(orgUnits.id, input.orgUnitId)).limit(1);
    if (!o || o.entityId !== input.entityId) throw new InvoiceError("Choose an org unit of the same company");
  }
  if (input.departmentCode) {
    const [d] = await db(env).select().from(departments).where(eq(departments.code, input.departmentCode)).limit(1);
    if (!d) throw new InvoiceError("That department does not exist");
  }
  if (input.reportsTo) {
    const up = all.find((p) => p.id === input.reportsTo);
    if (!up) throw new InvoiceError("The position it reports to does not exist");
    if (!tree.chain(input.entityId).some((u) => u.id === up.entityId)) throw new InvoiceError("A position reports to one in its own company or a company above it");
    // No loops: walking up from the parent must never reach this position.
    const seen = new Set<string>();
    for (let cur: PositionRow | undefined = up; cur; cur = cur.reportsTo ? all.find((p) => p.id === cur!.reportsTo) : undefined) {
      if (cur.id === id) throw new InvoiceError(`That would make a loop: ${up.title} already reports up to this position`, 409);
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
    }
  }
  const now = nowIso();
  const values = { entityId: input.entityId, title: input.title, grade: input.grade, departmentCode: input.departmentCode || null, orgUnitId: input.orgUnitId || null, reportsTo: input.reportsTo || null, description: input.description, active: input.active ? 1 : 0, updatedAt: now };
  const key = id ?? crypto.randomUUID();
  if (before) await db(env).update(positions).set(values).where(eq(positions.id, key));
  else await db(env).insert(positions).values({ id: key, ...values, createdBy: email, createdAt: now });
  await logActivity(env, { unitId: input.entityId, kind: "hr", recordId: key, action: "position", summary: `${before ? "Changed" : "Added"} the position ${input.title}${input.active ? "" : " (closed)"}`, actor: email });
  const [row] = await db(env).select().from(positions).where(eq(positions.id, key)).limit(1);
  return positionOut(row, tree, await lookups(env), await staffBook(env));
}

/** Positions in the companies this person keeps records for, for the job form. */
export async function positionChoices(env: Env, entityIds: string[]) {
  if (!entityIds.length) return [];
  const rows = await db(env).select().from(positions).where(eq(positions.active, 1));
  const ok = new Set(entityIds);
  return rows.filter((r) => ok.has(r.entityId)).map((r) => ({ id: r.id, title: r.title, entityId: r.entityId, grade: r.grade })).sort((a, b) => a.title.localeCompare(b.title));
}

/** A job entry's position must be an open one of the same company. */
export async function checkPosition(env: Env, positionId: string | null | undefined, entityId: string) {
  if (!positionId) return;
  const [p] = await db(env).select().from(positions).where(eq(positions.id, positionId)).limit(1);
  if (!p) throw new InvoiceError("That position does not exist");
  if (p.entityId !== entityId) throw new InvoiceError(`${p.title} is a position of another company`);
  if (!p.active) throw new InvoiceError(`${p.title} is closed`);
}

// ---- setting lines --------------------------------------------------------------------------------

const lineWords = (line: Line, fn: string) => (line === "operational" ? "line manager" : `functional manager${fn ? ` for ${fn}` : ""}`);

/** The rows a new line replaces: the line manager, or the functional manager for the same function. */
const sameSlot = (w: Who, line: Line, fn: string): SQL => and(personIs(w), eq(RL.line, line), line === "functional" ? sql`lower(${RL.functionName}) = ${fn.toLowerCase()}` : undefined)!;

interface Applied {
  person: Staff;
  manager: Staff;
  before: ManagerRef[];
}

/**
 * Sets who someone reports to from a date. The line it replaces ends that day; lines that would
 * only have started later are dropped. Checks the person, the manager, the right to do it and loops.
 */
async function applyLine(env: Env, tree: Tree, actor: string, input: SetLineIn, opts: { quiet?: boolean; staff?: Map<string, Staff> } = {}): Promise<Applied> {
  const staff = opts.staff ?? (await staffBook(env, [input.employeeId, input.managerEmployeeId]));
  const person = staff.get(input.employeeId);
  const manager = staff.get(input.managerEmployeeId);
  if (!person) throw new InvoiceError("There is no employee with that staff ID", 404);
  if (!manager) throw new InvoiceError("There is no manager with that staff ID", 404);
  if (!keeps(await hrAccess(env, tree, actor), person.entityId)) throw new InvoiceError(`Changing ${person.name}'s reporting lines needs the HR officer or HR admin role where they work`, 403);
  if (person.status !== "active") throw new InvoiceError(`${person.name} has left`, 409);
  if (manager.status !== "active") throw new InvoiceError(`${manager.name} has left`, 409);
  if (person.id === manager.id) throw new InvoiceError("Nobody reports to themselves");
  const fn = input.line === "functional" ? input.functionName.trim() : "";
  if (input.line === "operational") {
    // No loops: the new manager must not already report up to the person on the operational line.
    const seen = new Set<string>();
    let cursor: string | null = manager.id;
    while (cursor && !seen.has(cursor)) {
      if (cursor === person.id) throw new InvoiceError(`That would make a loop: ${manager.name} already reports up to ${person.name}`, 409);
      seen.add(cursor);
      const [up] = await db(env).select({ id: RL.managerEmployeeId }).from(RL).where(and(eq(RL.employeeId, cursor), eq(RL.line, "operational"), activeOn(input.startsOn))).orderBy(desc(RL.startsOn)).limit(1);
      cursor = up?.id ?? null;
    }
  }
  const slot = sameSlot(person, input.line, fn);
  const current = await db(env).select().from(RL).where(and(slot, activeOn(input.startsOn)));
  if (current.some((r) => r.managerEmployeeId === manager.id)) throw new InvoiceError(`${person.name} already has ${manager.name} as ${lineWords(input.line, fn)} from that date`, 409);
  if (input.line === "functional") {
    const [dupe] = await db(env).select({ id: RL.id }).from(RL).where(and(personIs(person), eq(RL.line, "functional"), eq(RL.managerEmployeeId, manager.id), activeOn(input.startsOn))).limit(1);
    if (dupe) throw new InvoiceError(`${manager.name} is already one of ${person.name}'s functional managers`, 409);
  }
  const before = [...(await refsFor(env, current, input.startsOn)).values()];
  await db(env).batch([
    db(env).delete(RL).where(and(slot, gte(RL.startsOn, input.startsOn))),
    db(env).update(RL).set({ endsOn: input.startsOn }).where(and(slot, or(isNull(RL.endsOn), gt(RL.endsOn, input.startsOn)))),
    db(env).insert(RL).values({
      id: crypto.randomUUID(),
      employeeId: person.id,
      emailNorm: person.emailNorm,
      managerEmployeeId: manager.id,
      managerNorm: manager.emailNorm,
      line: input.line,
      functionName: fn,
      startsOn: input.startsOn,
      reason: input.reason,
      createdBy: actor,
      createdAt: nowIso(),
    }),
  ]);
  const what = input.line === "operational" ? `${person.name} reports to ${manager.name}` : `${manager.name} is ${person.name}'s ${lineWords("functional", fn)}`;
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "line", summary: `${what} from ${input.startsOn}${before.length ? ` (was ${before.map((b) => b.name).join(", ")})` : ""}: ${input.reason}`, actor });
  if (!opts.quiet) {
    const body = `From ${input.startsOn}. ${input.reason}`;
    const unit = person.entityId;
    if (person.email) await notify(env, [person.email], { unitId: unit, kind: "hr", recordId: person.id, title: input.line === "operational" ? `You now report to ${manager.name}` : `${manager.name} is your ${lineWords("functional", fn)}`, body, link: personPage(person.id) }, actor);
    if (manager.email) await notify(env, [manager.email], { unitId: unit, kind: "hr", recordId: person.id, title: input.line === "operational" ? `${person.name} now reports to you` : `You are ${person.name}'s ${lineWords("functional", fn)}`, body, link: TEAM_PAGE }, actor);
    const old = before.map((b) => b.email).filter(Boolean);
    if (old.length) await notify(env, old, { unitId: unit, kind: "hr", recordId: person.id, title: input.line === "operational" ? `${person.name} now reports to ${manager.name}` : `${manager.name} takes over as ${person.name}'s ${lineWords("functional", fn)}`, body, link: TEAM_PAGE }, actor);
  }
  return { person, manager, before };
}

export async function setLine(env: Env, tree: Tree, email: string, input: SetLineIn): Promise<LinePerson> {
  await applyLine(env, tree, email, input);
  return onePerson(env, tree, input.employeeId);
}

/** Ends one of someone's lines from a date: they no longer report to that manager. */
export async function endLine(env: Env, tree: Tree, email: string, input: EndLineIn): Promise<LinePerson> {
  const person = await staffOf(env, input.employeeId);
  if (!keeps(await hrAccess(env, tree, email), person.entityId)) throw new InvoiceError(`Changing ${person.name}'s reporting lines needs the HR officer or HR admin role where they work`, 403);
  const which = and(personIs(person), eq(RL.line, input.line), input.line === "functional" && input.managerEmployeeId ? eq(RL.managerEmployeeId, input.managerEmployeeId) : undefined)!;
  const current = await db(env).select().from(RL).where(and(which, activeOn(input.endsOn)));
  if (!current.length) throw new InvoiceError(`${person.name} has no ${input.line === "operational" ? "line manager" : "such functional manager"} on that date`, 404);
  const ended = [...(await refsFor(env, current, input.endsOn)).values()];
  await db(env).batch([db(env).delete(RL).where(and(which, gte(RL.startsOn, input.endsOn))), db(env).update(RL).set({ endsOn: input.endsOn }).where(and(which, or(isNull(RL.endsOn), gt(RL.endsOn, input.endsOn))))]);
  const names = ended.map((m) => m.name).join(", ");
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "line", summary: `Ended ${person.name}'s ${LINE_LABEL[input.line].toLowerCase()} line to ${names} from ${input.endsOn}: ${input.reason}`, actor: email });
  const body = `From ${input.endsOn}. ${input.reason}`;
  if (person.email) await notify(env, [person.email], { unitId: person.entityId, kind: "hr", recordId: person.id, title: `You no longer report to ${names}`, body, link: personPage(person.id) }, email);
  const old = ended.map((m) => m.email).filter(Boolean);
  if (old.length) await notify(env, old, { unitId: person.entityId, kind: "hr", recordId: person.id, title: `${person.name} no longer reports to you`, body, link: TEAM_PAGE }, email);
  return onePerson(env, tree, person.id);
}

/** Moves everyone who reports to one manager (operational line) to another, from one date. */
export async function moveTeam(env: Env, tree: Tree, email: string, input: MoveTeamIn) {
  if (input.fromEmployeeId === input.toEmployeeId) throw new InvoiceError("Choose a different new manager");
  const staff = await staffBook(env);
  const from = staff.get(input.fromEmployeeId);
  const to = staff.get(input.toEmployeeId);
  if (!from || !to) throw new InvoiceError("There is no employee with that staff ID", 404);
  if (!keeps(await hrAccess(env, tree, email), from.entityId)) throw new InvoiceError(`Moving ${from.name}'s team needs the HR officer or HR admin role where they work`, 403);
  const rows = await db(env).select().from(RL).where(and(managerIs(from), eq(RL.line, "operational"), activeOn(input.startsOn)));
  const team = [...new Set(rows.map((r) => r.employeeId).filter((x): x is string => Boolean(x)))].filter((id) => id !== to.id);
  if (!team.length) throw new InvoiceError(`Nobody reports to ${from.name} on that date`, 404);
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const id of team) {
    const name = staff.get(id)?.name ?? id;
    try {
      await applyLine(env, tree, email, { employeeId: id, line: "operational", managerEmployeeId: to.id, functionName: "", startsOn: input.startsOn, reason: input.reason }, { quiet: true, staff });
      moved.push(name);
      const p = staff.get(id);
      if (p?.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: p.id, title: `You now report to ${to.name}`, body: `From ${input.startsOn}, instead of ${from.name}. ${input.reason}`, link: personPage(p.id) }, email);
    } catch (e) {
      skipped.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (moved.length) {
    const body = `${moved.join(", ")}, from ${input.startsOn}. ${input.reason}`;
    if (to.email) await notify(env, [to.email], { unitId: to.entityId, kind: "hr", recordId: to.id, title: `${moved.length === 1 ? "1 person now reports" : `${moved.length} people now report`} to you`, body, link: TEAM_PAGE }, email);
    if (from.email) await notify(env, [from.email], { unitId: from.entityId, kind: "hr", recordId: from.id, title: `Your team moves to ${to.name}`, body, link: TEAM_PAGE }, email);
    await logActivity(env, { unitId: from.entityId, kind: "hr", recordId: from.id, action: "teamMove", summary: `Moved ${moved.length} from ${from.name} to ${to.name} from ${input.startsOn}: ${input.reason}`, actor: email });
  }
  return { moved, skipped };
}

// ---- acting managers ------------------------------------------------------------------------------

export async function setActing(env: Env, tree: Tree, email: string, input: ActingIn): Promise<ActingManager> {
  const staff = await staffBook(env, [input.managerEmployeeId, input.actingEmployeeId]);
  const manager = staff.get(input.managerEmployeeId);
  const acting = staff.get(input.actingEmployeeId);
  if (!manager || !acting) throw new InvoiceError("There is no employee with that staff ID", 404);
  const self = manager.emailNorm === normaliseEmail(email);
  if (!self && !keeps(await hrAccess(env, tree, email), manager.entityId)) throw new InvoiceError("Naming an acting manager needs the HR officer or HR admin role where the manager works, or to be that manager", 403);
  if (manager.id === acting.id) throw new InvoiceError("Choose someone else to stand in");
  if (!manager.email || !manager.emailNorm) throw new InvoiceError(`${manager.name} doesn't use Centra, so there is nothing for anyone to stand in for`);
  if (!acting.email || !acting.emailNorm || acting.status !== "active") throw new InvoiceError(`${acting.name} needs to use Centra to stand in`);
  if (input.lastDay < input.startsOn) throw new InvoiceError("The last day can't be before the first");
  if (input.lastDay < isoToday()) throw new InvoiceError("That period is already over");
  const [overlap] = await db(env)
    .select({ id: actingManagers.id })
    .from(actingManagers)
    .where(and(eq(actingManagers.managerNorm, manager.emailNorm), isNull(actingManagers.endedAt), lte(actingManagers.startsOn, input.lastDay), gte(actingManagers.lastDay, input.startsOn)))
    .limit(1);
  if (overlap) throw new InvoiceError(`Someone already stands in for ${manager.name} during that time. End that first.`, 409);
  const id = crypto.randomUUID();
  const row = { id, managerNorm: manager.emailNorm, actingNorm: acting.emailNorm, startsOn: input.startsOn, lastDay: input.lastDay, reason: input.reason, createdBy: email, createdAt: nowIso(), endedBy: null, endedAt: null };
  await db(env).insert(actingManagers).values(row);
  const when = `from ${input.startsOn} to ${input.lastDay}`;
  await logActivity(env, { unitId: manager.entityId, kind: "hr", recordId: manager.id, action: "acting", summary: `${acting.name} stands in for ${manager.name} ${when}${input.reason ? `: ${input.reason}` : ""}`, actor: email });
  await notify(env, [acting.email], { unitId: manager.entityId, kind: "hr", recordId: manager.id, title: `You stand in for ${manager.name}`, body: `${when[0].toUpperCase()}${when.slice(1)}. Approvals and steps for their team come to you.${input.reason ? ` ${input.reason}` : ""}`, link: TEAM_PAGE }, email);
  if (!self) await notify(env, [manager.email], { unitId: manager.entityId, kind: "hr", recordId: manager.id, title: `${acting.name} stands in for you`, body: `${when[0].toUpperCase()}${when.slice(1)}.`, link: TEAM_PAGE }, email);
  return (await actingOut(env, [row], () => true))[0];
}

export async function endActing(env: Env, tree: Tree, email: string, id: string): Promise<ActingManager> {
  const [row] = await db(env).select().from(actingManagers).where(eq(actingManagers.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such acting arrangement", 404);
  if (row.endedAt) throw new InvoiceError("It has already ended", 409);
  const [m] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, row.managerNorm)).limit(1);
  const manager = m ? await staffOf(env, m.id) : null;
  const self = row.managerNorm === normaliseEmail(email);
  if (!self && !(manager && keeps(await hrAccess(env, tree, email), manager.entityId))) throw new InvoiceError("Ending it needs the HR officer or HR admin role where the manager works, or to be that manager", 403);
  const now = nowIso();
  await db(env).update(actingManagers).set({ endedBy: email, endedAt: now }).where(eq(actingManagers.id, id));
  const [out] = await actingOut(env, [{ ...row, endedBy: email, endedAt: now }], () => false);
  await logActivity(env, { unitId: manager?.entityId ?? null, kind: "hr", recordId: manager?.id ?? null, action: "acting", summary: `Ended ${out.acting.name} standing in for ${out.manager.name}`, actor: email });
  await notify(env, [out.acting.email, out.manager.email], { unitId: manager?.entityId ?? null, kind: "hr", recordId: manager?.id ?? null, title: `${out.acting.name} no longer stands in for ${out.manager.name}`, body: "Approvals and steps go to the manager again.", link: TEAM_PAGE }, email);
  return out;
}

// ---- change requests ------------------------------------------------------------------------------

async function requestOf(env: Env, id: string) {
  const [row] = await db(env).select().from(lineRequests).where(eq(lineRequests.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such request", 404);
  return row;
}

/** A manager asks HR to change a line for someone in their team. */
export async function askLine(env: Env, tree: Tree, email: string, input: SetLineIn): Promise<LineRequest> {
  const staff = await staffBook(env, [input.employeeId, input.managerEmployeeId]);
  const person = staff.get(input.employeeId);
  const manager = staff.get(input.managerEmployeeId);
  if (!person || !manager) throw new InvoiceError("There is no employee with that staff ID", 404);
  if (!(await managesEmployee(env, email, person))) throw new InvoiceError("You can ask for a change only for people who report to you", 403);
  if (person.id === manager.id) throw new InvoiceError("Nobody reports to themselves");
  if (manager.status !== "active") throw new InvoiceError(`${manager.name} has left`, 409);
  const [waiting] = await db(env).select({ id: lineRequests.id }).from(lineRequests).where(and(eq(lineRequests.employeeId, person.id), eq(lineRequests.line, input.line), eq(lineRequests.status, "pending"))).limit(1);
  if (waiting) throw new InvoiceError(`A change to ${person.name}'s ${lineWords(input.line, "")} is already waiting for HR`, 409);
  const row: RequestRow = { id: crypto.randomUUID(), employeeId: person.id, line: input.line, managerEmployeeId: manager.id, functionName: input.line === "functional" ? input.functionName : "", startsOn: input.startsOn, reason: input.reason, status: "pending", requestedBy: email, requestedAt: nowIso(), decidedBy: null, decidedAt: null, decisionNote: "" };
  await db(env).insert(lineRequests).values(row);
  await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "lineRequest", summary: `Asked for ${manager.name} as ${person.name}'s ${lineWords(input.line, row.functionName)} from ${input.startsOn}: ${input.reason}`, actor: email });
  await notify(env, await keepersFor(env, tree, person.entityId), { unitId: person.entityId, kind: "hr", recordId: row.id, title: `Change ${person.name}'s ${lineWords(input.line, row.functionName)} to ${manager.name}?`, body: `From ${input.startsOn}. ${input.reason}`, link: LINES_PAGE }, email);
  return (await requestsOut(env, [row], email, () => false, staff))[0];
}

export async function decideLine(env: Env, tree: Tree, email: string, id: string, input: DecideIn): Promise<LineRequest> {
  const row = await requestOf(env, id);
  if (row.status !== "pending") throw new InvoiceError("That request has already been decided", 409);
  const staff = await staffBook(env, [row.employeeId, row.managerEmployeeId]);
  const person = staff.get(row.employeeId);
  if (!person || !keeps(await hrAccess(env, tree, email), person.entityId)) throw new InvoiceError("Deciding it needs the HR officer or HR admin role where the person works", 403);
  if (!input.approve && !input.note) throw new InvoiceError("Say why it is declined");
  if (input.approve) await applyLine(env, tree, email, { employeeId: row.employeeId, line: row.line, managerEmployeeId: row.managerEmployeeId, functionName: row.functionName, startsOn: row.startsOn, reason: row.reason }, { staff });
  const done: RequestRow = { ...row, status: input.approve ? "approved" : "declined", decidedBy: email, decidedAt: nowIso(), decisionNote: input.note };
  await db(env).update(lineRequests).set({ status: done.status, decidedBy: email, decidedAt: done.decidedAt, decisionNote: input.note }).where(eq(lineRequests.id, id));
  if (!input.approve) await logActivity(env, { unitId: person.entityId, kind: "hr", recordId: person.id, action: "lineRequest", summary: `Declined the change to ${person.name}'s ${lineWords(row.line, row.functionName)}: ${input.note}`, actor: email });
  await notify(env, [row.requestedBy], { unitId: person.entityId, kind: "hr", recordId: row.id, title: `${input.approve ? "Approved" : "Declined"}: ${person.name}'s ${lineWords(row.line, row.functionName)}`, body: input.note || (input.approve ? `${staff.get(row.managerEmployeeId)?.name ?? "The new manager"} from ${row.startsOn}.` : ""), link: TEAM_PAGE }, email);
  return (await requestsOut(env, [done], email, () => false, staff))[0];
}

export async function withdrawLine(env: Env, _tree: Tree, email: string, id: string): Promise<LineRequest> {
  const row = await requestOf(env, id);
  if (normaliseEmail(row.requestedBy) !== normaliseEmail(email)) throw new InvoiceError("Only the person who asked can withdraw it", 403);
  if (row.status !== "pending") throw new InvoiceError("That request has already been decided", 409);
  await db(env).update(lineRequests).set({ status: "withdrawn", decidedBy: email, decidedAt: nowIso() }).where(eq(lineRequests.id, id));
  return (await requestsOut(env, [{ ...row, status: "withdrawn", decidedBy: email, decidedAt: nowIso() }], email, () => false, await staffBook(env, [row.employeeId, row.managerEmployeeId])))[0];
}

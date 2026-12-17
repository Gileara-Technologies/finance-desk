// Centra HR 0.17, step 4: capacity development (docs/HR-0.17-PLAN.md, section D).
//
// Training needs are raised by the person, their line manager, HR, or from a review. One the person
// raises waits for their line manager (or HR, where there is none) to agree it; one a manager or HR
// raises is agreed already. HR plans agreed needs by booking people onto sessions of a course.
// People can put themselves forward for a session; their line manager agrees. HR marks attendance
// and the outcome, and a certificate goes into the personnel file linked to its course, with an
// expiry from the course's validity. Mandatory courses (for a company, a department or a position)
// are checked against what each person holds: held, lapsing within 60 days, lapsed, or not held.
import type { Booking, Certificate, ComplianceRow, ComplianceStatus, Course, MyTraining, Need, PersonTraining, Session, StudyReport, StudyView, TrainingBoard } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { departments, documents, employees, employment, positions, trainingBookings, trainingCourses, trainingNeeds, trainingSessions } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { keepersFor } from "./changes";
import { addMonths, daysBetween, uploadDocument } from "./files";
import { namesOf } from "./leave";
import { subjectsFor, type Subject } from "./lifecycle";
import { lineManagerOf, reportIdsOf, routeOf } from "./lines";
import { currentOf, hrAccess, keeps } from "./people";

type NeedIn = z.output<typeof import("@finance-desk/contracts").NeedInput>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideTraining>;
type CourseIn = z.output<typeof import("@finance-desk/contracts").CourseInput>;
type SessionIn = z.output<typeof import("@finance-desk/contracts").SessionInput>;
type BookIn = z.output<typeof import("@finance-desk/contracts").BookPeople>;
type NominateIn = z.output<typeof import("@finance-desk/contracts").Nominate>;
type CompleteIn = z.output<typeof import("@finance-desk/contracts").CompleteBooking>;
type CourseRow = typeof trainingCourses.$inferSelect;
type NeedRow = typeof trainingNeeds.$inferSelect;
type SessionRow = typeof trainingSessions.$inferSelect;
type BookingRow = typeof trainingBookings.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const MY_PAGE = "next/hr/training/me";
const HR_PAGE = "next/hr/training";
/** A certificate this close to lapsing counts as "expiring". */
export const EXPIRING_DAYS = 60;
/** Bookings that hold a seat. */
const SEATED: BookingRow["status"][] = ["booked", "attended"];

/** Run a query over ids in slices, as D1 takes at most 100 bound values. */
async function sliced<T>(ids: string[], run: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += 90) out.push(...(await run(unique.slice(i, i + 90))));
  return out;
}

interface Person extends Subject {
  departmentCode: string | null;
  positionId: string | null;
  /** The units and teams they belong to: their job record's, the one above it, and any they were added to. */
  unitIds: Set<string>;
}

/** People with their company, department and position today. No ids means everyone active. */
async function peopleOf(env: Env, ids?: string[], today = isoToday()): Promise<Map<string, Person>> {
  const list = ids ?? (await db(env).select({ id: employees.id }).from(employees).where(eq(employees.status, "active"))).map((r) => r.id);
  const subjects = new Map<string, Subject>();
  for (let i = 0; i < list.length; i += 90) for (const [k, v] of await subjectsFor(env, list.slice(i, i + 90))) subjects.set(k, v);
  const jobs = await sliced(list, (part) => db(env).select().from(employment).where(inArray(employment.employeeId, part)));
  const [parents, added] = await Promise.all([
    env.DB.prepare("SELECT id, parent_id FROM org_units").all<{ id: string; parent_id: string | null }>(),
    env.DB.prepare("SELECT org_unit_id, email_norm FROM org_unit_members").all<{ org_unit_id: string; email_norm: string }>(),
  ]);
  const parentOf = new Map(parents.results.map((r) => [r.id, r.parent_id]));
  const out = new Map<string, Person>();
  for (const s of subjects.values()) {
    const job = currentOf(jobs.filter((j) => j.employeeId === s.id), today);
    const unitIds = new Set<string>();
    const put = (id: string | null | undefined) => {
      for (let at = id ?? null; at && !unitIds.has(at); at = parentOf.get(at) ?? null) unitIds.add(at);
    };
    put(job?.orgUnitId);
    if (s.emailNorm) for (const a of added.results) if (a.email_norm === s.emailNorm) put(a.org_unit_id);
    out.set(s.id, { ...s, departmentCode: job?.departmentCode ?? null, positionId: job?.positionId ?? null, unitIds });
  }
  return out;
}

async function myId(env: Env, email: string) {
  const [row] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, normaliseEmail(email))).limit(1);
  return row?.id ?? null;
}

/** Who is looking: the companies they keep HR records for, and the people they manage. */
interface Viewer {
  email: string;
  norm: string;
  id: string | null;
  access: Map<string, string>;
  reports: Set<string>;
  rootId: string | null;
}

async function viewerOf(env: Env, tree: Tree, email: string): Promise<Viewer> {
  const [access, id, reports] = await Promise.all([hrAccess(env, tree, email), myId(env, email), reportIdsOf(env, email, isoToday(), { acting: true })]);
  const root = [...tree.byId.values()].find((u) => !u.parentId);
  return { email, norm: normaliseEmail(email), id, access, reports: new Set(reports), rootId: root?.id ?? null };
}

const keepsPerson = (v: Viewer, p: { entityId: string }) => keeps(v.access, p.entityId);
/** Keeping a course or its sessions: HR officer where the course belongs; the whole group's at the top. */
const keepsCourse = (v: Viewer, c: { entityId: string | null }) => Boolean(c.entityId ? keeps(v.access, c.entityId) : v.rootId && keeps(v.access, v.rootId));
/** A course is open to someone when it belongs to their company (or above it), or to the whole group. */
const courseReaches = (tree: Tree, c: { entityId: string | null; scopeUnitId?: string | null; scopeEmployeeId?: string | null }, p: { entityId: string; id?: string; unitIds?: Set<string> }) => {
  if (c.entityId && !tree.chain(p.entityId).some((u) => u.id === c.entityId)) return false;
  if (c.scopeEmployeeId && p.id !== c.scopeEmployeeId) return false;
  if (c.scopeUnitId && !p.unitIds?.has(c.scopeUnitId)) return false;
  return true;
};

function mandatoryFor(c: CourseRow, p: Person, tree: Tree) {
  if (!c.active || c.mandatoryFor === "none" || !courseReaches(tree, c, p)) return false;
  if (c.mandatoryFor === "company") return true;
  if (c.mandatoryFor === "department") return Boolean(p.departmentCode && p.departmentCode === c.mandatoryDepartment);
  return Boolean(p.positionId && p.positionId === c.mandatoryPositionId);
}

function statusOf(expiresOn: string | null, today: string): ComplianceStatus {
  if (!expiresOn) return "ok";
  const left = daysBetween(today, expiresOn);
  return left < 0 ? "lapsed" : left <= EXPIRING_DAYS ? "expiring" : "ok";
}

// ---- names for the screens ----

async function labels(env: Env) {
  const [deps, posts, units, people] = await Promise.all([
    db(env).select({ code: departments.code, name: departments.name }).from(departments),
    db(env).select({ id: positions.id, title: positions.title }).from(positions),
    env.DB.prepare("SELECT id, name, parent_id FROM org_units").all<{ id: string; name: string; parent_id: string | null }>(),
    db(env).select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName }).from(employees),
  ]);
  return {
    dep: new Map(deps.map((d) => [d.code, d.name])),
    pos: new Map(posts.map((p) => [p.id, p.title])),
    unit: new Map(units.results.map((u) => [u.id, { name: u.name, isTeam: Boolean(u.parent_id) }])),
    person: new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()])),
  };
}

type Scope = "group" | "company" | "unit" | "team" | "individual";
function scopeOf(c: Pick<CourseRow, "entityId" | "scopeUnitId" | "scopeEmployeeId">, l: Awaited<ReturnType<typeof labels>>): Scope {
  if (c.scopeEmployeeId) return "individual";
  if (c.scopeUnitId) return l.unit.get(c.scopeUnitId)?.isTeam ? "team" : "unit";
  return c.entityId ? "company" : "group";
}

const entityLabel = (tree: Tree, id: string | null) => (id ? (tree.byId.get(id)?.name ?? id) : "Whole group");

function courseOut(tree: Tree, v: Viewer, c: CourseRow, l: Awaited<ReturnType<typeof labels>>): Course {
  const where = entityLabel(tree, c.entityId);
  const mandatoryLabel =
    c.mandatoryFor === "company"
      ? `Everyone at ${where}`
      : c.mandatoryFor === "department"
        ? `The ${l.dep.get(c.mandatoryDepartment ?? "") ?? c.mandatoryDepartment} department${c.entityId ? ` at ${where}` : ""}`
        : c.mandatoryFor === "position"
          ? `Everyone in the position ${l.pos.get(c.mandatoryPositionId ?? "") ?? "named"}`
          : "Not mandatory";
  const scope = scopeOf(c, l);
  const scopeLabel =
    scope === "individual"
      ? `Only ${l.person.get(c.scopeEmployeeId ?? "") ?? "one person"}`
      : scope === "unit" || scope === "team"
        ? `The ${scope === "team" ? "team" : "unit"} ${l.unit.get(c.scopeUnitId ?? "")?.name ?? "named"} at ${where}`
        : scope === "company"
          ? `Everyone at ${where}`
          : "Everyone in the group";
  return {
    id: c.id,
    scope,
    scopeUnitId: c.scopeUnitId,
    scopeEmployeeId: c.scopeEmployeeId,
    scopeLabel,
    link: c.link,
    selfPaced: Boolean(c.selfPaced),
    entityId: c.entityId,
    entityName: where,
    title: c.title,
    provider: c.provider,
    providerName: c.providerName,
    description: c.description,
    mandatoryFor: c.mandatoryFor,
    mandatoryDepartment: c.mandatoryDepartment,
    mandatoryPositionId: c.mandatoryPositionId,
    mandatoryLabel,
    validMonths: c.validMonths,
    active: Boolean(c.active),
    can: { edit: keepsCourse(v, c) },
  };
}

async function needsOut(env: Env, tree: Tree, v: Viewer, rows: NeedRow[]): Promise<Need[]> {
  if (!rows.length) return [];
  const [people, names, courses] = await Promise.all([
    peopleOf(env, rows.map((r) => r.employeeId)),
    namesOf(env, rows.map((r) => r.raisedBy)),
    sliced(rows.map((r) => r.courseId).filter((x): x is string => Boolean(x)), (part) => db(env).select({ id: trainingCourses.id, title: trainingCourses.title }).from(trainingCourses).where(inArray(trainingCourses.id, part))),
  ]);
  return rows.flatMap((r) => {
    const p = people.get(r.employeeId);
    if (!p) return [];
    const self = v.id === r.employeeId;
    const manager = v.reports.has(r.employeeId);
    const keep = keepsPerson(v, p);
    return [
      {
        id: r.id,
        employeeId: r.employeeId,
        employeeName: p.name,
        title: r.title,
        kind: r.kind,
        priority: r.priority,
        targetOn: r.targetOn,
        detail: r.detail,
        courseId: r.courseId,
        courseTitle: courses.find((c) => c.id === r.courseId)?.title ?? null,
        source: r.source,
        status: r.status,
        raisedBy: r.raisedBy,
        raisedByName: names.get(normaliseEmail(r.raisedBy)) || r.raisedBy,
        decisionNote: r.decisionNote,
        createdAt: r.createdAt,
        can: {
          decide: r.status === "raised" && !self && (manager || keep),
          drop: (self && r.source === "self" && r.status === "raised") || (!self && (manager || keep) && (r.status === "raised" || r.status === "agreed" || r.status === "planned")),
        },
      },
    ];
  });
}

async function bookingsOut(env: Env, tree: Tree, v: Viewer, rows: BookingRow[], today = isoToday()): Promise<Booking[]> {
  if (!rows.length) return [];
  const sessions = await sliced(rows.map((r) => r.sessionId), (part) => db(env).select().from(trainingSessions).where(inArray(trainingSessions.id, part)));
  const courses = await sliced(sessions.map((s) => s.courseId), (part) => db(env).select().from(trainingCourses).where(inArray(trainingCourses.id, part)));
  const people = await peopleOf(env, rows.map((r) => r.employeeId));
  return rows.flatMap((r) => {
    const s = sessions.find((x) => x.id === r.sessionId);
    const c = s && courses.find((x) => x.id === s.courseId);
    const p = people.get(r.employeeId);
    if (!s || !c || !p) return [];
    const self = v.id === r.employeeId;
    const keep = keepsPerson(v, p) && !self;
    const manager = v.reports.has(r.employeeId) && !self;
    const open = r.status === "nominated" || r.status === "booked";
    return [
      {
        id: r.id,
        sessionId: r.sessionId,
        employeeId: r.employeeId,
        employeeName: p.name,
        needId: r.needId,
        status: r.status,
        outcome: r.outcome,
        outcomeNote: r.outcomeNote,
        completedOn: r.completedOn,
        certificateDocumentId: r.certificateDocumentId,
        note: r.note,
        courseId: c.id,
        courseTitle: c.title,
        startsOn: s.startsOn,
        endsOn: s.endsOn,
        times: s.times,
        place: s.place,
        link: s.link,
        can: {
          decide: r.status === "nominated" && (manager || keep),
          complete: keep && s.startsOn <= today && (r.status === "booked" || r.status === "attended" || r.status === "absent"),
          certificate: (keep || self) && r.status === "attended" && r.outcome !== "failed",
          cancel: open && (keep || (self && s.startsOn > today)),
        },
      },
    ];
  });
}

async function sessionsOut(env: Env, tree: Tree, v: Viewer, rows: SessionRow[], opts: { withBookings: boolean }): Promise<Session[]> {
  if (!rows.length) return [];
  const [courses, bookings] = await Promise.all([
    sliced(rows.map((s) => s.courseId), (part) => db(env).select().from(trainingCourses).where(inArray(trainingCourses.id, part))),
    sliced(rows.map((s) => s.id), (part) => db(env).select().from(trainingBookings).where(inArray(trainingBookings.sessionId, part))),
  ]);
  const shown = opts.withBookings ? await bookingsOut(env, tree, v, bookings.filter((b) => b.status !== "cancelled")) : [];
  return rows.flatMap((s) => {
    const c = courses.find((x) => x.id === s.courseId);
    if (!c) return [];
    const booked = bookings.filter((b) => b.sessionId === s.id && SEATED.includes(b.status)).length;
    const edit = keepsCourse(v, c);
    return [
      {
        id: s.id,
        courseId: c.id,
        courseTitle: c.title,
        entityName: entityLabel(tree, c.entityId),
        startsOn: s.startsOn,
        endsOn: s.endsOn,
        times: s.times,
        place: s.place,
        link: s.link,
        capacity: s.capacity,
        facilitator: s.facilitator,
        status: s.status,
        notes: s.notes,
        booked,
        seatsLeft: s.capacity === null ? null : Math.max(0, s.capacity - booked),
        bookings: shown.filter((b) => b.sessionId === s.id),
        can: { edit, book: edit && s.status === "scheduled" },
      },
    ];
  });
}

// ---- certificates and compliance ----

interface Held {
  employeeId: string;
  courseId: string;
  expiresOn: string | null;
}

/** What each person holds per course: certificates linked to it, and completed sessions of it. */
async function heldBy(env: Env, ids: string[], courses: CourseRow[]): Promise<Held[]> {
  if (!ids.length) return [];
  const certs = await sliced(ids, (part) =>
    db(env)
      .select({ employeeId: documents.employeeId, courseId: documents.courseId, expiresOn: documents.expiresOn })
      .from(documents)
      .where(and(inArray(documents.employeeId, part), isNull(documents.removedAt), isNotNull(documents.courseId))),
  );
  const done = await sliced(ids, (part) =>
    db(env)
      .select({ employeeId: trainingBookings.employeeId, courseId: trainingSessions.courseId, completedOn: trainingBookings.completedOn, endsOn: trainingSessions.endsOn })
      .from(trainingBookings)
      .innerJoin(trainingSessions, eq(trainingSessions.id, trainingBookings.sessionId))
      .where(and(inArray(trainingBookings.employeeId, part), eq(trainingBookings.status, "attended"), inArray(trainingBookings.outcome, ["passed", "completed"]))),
  );
  const months = new Map(courses.map((c) => [c.id, c.validMonths]));
  return [
    ...certs.map((c) => ({ employeeId: c.employeeId, courseId: c.courseId!, expiresOn: c.expiresOn })),
    ...done.map((d) => {
      const m = months.get(d.courseId);
      const on = d.completedOn ?? d.endsOn;
      return { employeeId: d.employeeId, courseId: d.courseId, expiresOn: m ? addMonths(on, m) : null };
    }),
  ];
}

/** The best of what someone holds for a course: one that never lapses, else the latest expiry. */
function best(held: Held[]): Held | null {
  if (!held.length) return null;
  return held.find((h) => !h.expiresOn) ?? [...held].sort((a, b) => b.expiresOn!.localeCompare(a.expiresOn!))[0];
}

/** For each person and each mandatory course that applies to them: held, lapsing, lapsed or not held. */
export async function complianceFor(env: Env, tree: Tree, people: Person[], today = isoToday()): Promise<ComplianceRow[]> {
  const courses = (await db(env).select().from(trainingCourses).where(and(eq(trainingCourses.active, 1), ne(trainingCourses.mandatoryFor, "none")))).sort((a, b) => a.title.localeCompare(b.title));
  if (!courses.length || !people.length) return [];
  const due = people.flatMap((p) => courses.filter((c) => mandatoryFor(c, p, tree)).map((c) => ({ p, c })));
  if (!due.length) return [];
  const [held, l] = await Promise.all([heldBy(env, [...new Set(due.map((d) => d.p.id))], courses), labels(env)]);
  return due
    .map(({ p, c }) => {
      const b = best(held.filter((h) => h.employeeId === p.id && h.courseId === c.id));
      return {
        employeeId: p.id,
        employeeName: p.name,
        entityName: entityLabel(tree, p.entityId),
        department: p.departmentCode ? (l.dep.get(p.departmentCode) ?? p.departmentCode) : null,
        courseId: c.id,
        courseTitle: c.title,
        status: b ? statusOf(b.expiresOn, today) : ("missing" as const),
        expiresOn: b?.expiresOn ?? null,
      };
    })
    .sort((a, b) => a.entityName.localeCompare(b.entityName) || a.employeeName.localeCompare(b.employeeName) || a.courseTitle.localeCompare(b.courseTitle));
}

/** Everyone active in the companies this person keeps records for. */
export async function keptPeople(env: Env, tree: Tree, email: string) {
  const v = await viewerOf(env, tree, email);
  return { v, people: [...(await peopleOf(env)).values()].filter((p) => p.status === "active" && keepsPerson(v, p)) };
}

async function certificatesOf(env: Env, employeeId: string, today = isoToday()): Promise<Certificate[]> {
  const rows = await db(env).select().from(documents).where(and(eq(documents.employeeId, employeeId), isNull(documents.removedAt), eq(documents.category, "certificate"))).orderBy(desc(documents.uploadedAt));
  const courses = await sliced(rows.map((r) => r.courseId).filter((x): x is string => Boolean(x)), (part) => db(env).select({ id: trainingCourses.id, title: trainingCourses.title }).from(trainingCourses).where(inArray(trainingCourses.id, part)));
  return rows.map((r) => ({ documentId: r.id, courseId: r.courseId, courseTitle: courses.find((c) => c.id === r.courseId)?.title ?? null, title: r.title, expiresOn: r.expiresOn, status: statusOf(r.expiresOn, today) }));
}

// ---- views ----

/** My training: my needs, bookings and certificates, what I must hold, sessions I can join, and what my team waits on me for. */
export async function myTraining(env: Env, tree: Tree, email: string, today = isoToday()): Promise<MyTraining> {
  const v = await viewerOf(env, tree, email);
  const me = v.id ? (await peopleOf(env, [v.id])).get(v.id) : undefined;
  const team = [...(await peopleOf(env, [...v.reports])).values()].filter((p) => p.status === "active");
  const teamIds = team.map((t) => t.id);
  const [needRows, bookingRows, teamNeeds, teamNominations, upcoming, courses] = await Promise.all([
    me ? db(env).select().from(trainingNeeds).where(eq(trainingNeeds.employeeId, me.id)).orderBy(desc(trainingNeeds.createdAt)) : [],
    me ? db(env).select().from(trainingBookings).where(and(eq(trainingBookings.employeeId, me.id), ne(trainingBookings.status, "cancelled"))).orderBy(desc(trainingBookings.createdAt)) : [],
    sliced(teamIds, (part) => db(env).select().from(trainingNeeds).where(and(inArray(trainingNeeds.employeeId, part), eq(trainingNeeds.status, "raised")))),
    sliced(teamIds, (part) => db(env).select().from(trainingBookings).where(and(inArray(trainingBookings.employeeId, part), eq(trainingBookings.status, "nominated")))),
    db(env).select().from(trainingSessions).where(and(eq(trainingSessions.status, "scheduled"), gte(trainingSessions.startsOn, today))).orderBy(trainingSessions.startsOn).limit(200),
    db(env).select().from(trainingCourses).where(eq(trainingCourses.active, 1)),
  ]);
  const open = me ? courses.filter((c) => courseReaches(tree, c, me)) : [];
  const mineSessions = new Set(bookingRows.map((b) => b.sessionId));
  const joinable = upcoming.filter((s) => open.some((c) => c.id === s.courseId) && !mineSessions.has(s.id));
  return {
    employeeId: me?.id ?? null,
    needs: await needsOut(env, tree, v, needRows),
    bookings: await bookingsOut(env, tree, v, bookingRows, today),
    certificates: me ? await certificatesOf(env, me.id, today) : [],
    mandatory: me ? await complianceFor(env, tree, [me], today) : [],
    sessions: await sessionsOut(env, tree, v, joinable, { withBookings: false }),
    toAgree: { needs: await needsOut(env, tree, v, teamNeeds), nominations: await bookingsOut(env, tree, v, teamNominations, today) },
    team: team.map((t) => ({ id: t.id, name: t.name })).sort((a, b) => a.name.localeCompare(b.name)),
    courses: open.map((c) => ({ id: c.id, title: c.title })).sort((a, b) => a.title.localeCompare(b.title)),
  };
}

/** HR's training board: needs to plan, courses, sessions with their places, and compliance. */
export async function trainingBoard(env: Env, tree: Tree, email: string, today = isoToday()): Promise<TrainingBoard> {
  const { v, people } = await keptPeople(env, tree, email);
  const kept = [...tree.byId.keys()].filter((id) => keeps(v.access, id));
  if (!kept.length) throw new InvoiceError("Training planning is for HR officers and admins", 403);
  const ids = people.map((p) => p.id);
  const visibleCourse = (c: CourseRow) => !c.entityId || kept.some((k) => tree.chain(k).some((u) => u.id === c.entityId)) || keepsCourse(v, c);
  const [needRows, courseRows, l] = await Promise.all([
    sliced(ids, (part) => db(env).select().from(trainingNeeds).where(and(inArray(trainingNeeds.employeeId, part), inArray(trainingNeeds.status, ["raised", "agreed", "planned"])))),
    db(env).select().from(trainingCourses),
    labels(env),
  ]);
  const courses = courseRows.filter(visibleCourse).sort((a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title));
  const since = addMonths(today, -3);
  const sessionRows = (await sliced(courses.map((c) => c.id), (part) => db(env).select().from(trainingSessions).where(and(inArray(trainingSessions.courseId, part), gte(trainingSessions.startsOn, since))))).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const order = { high: 0, medium: 1, low: 2 } as const;
  needRows.sort((a, b) => order[a.priority] - order[b.priority] || (a.targetOn ?? "9999").localeCompare(b.targetOn ?? "9999"));
  return {
    needs: await needsOut(env, tree, v, needRows),
    courses: courses.map((c) => courseOut(tree, v, c, l)),
    sessions: (await sessionsOut(env, tree, v, sessionRows, { withBookings: true })).map((s) => ({ ...s, bookings: s.bookings.filter((b) => ids.includes(b.employeeId)) })),
    compliance: await complianceFor(env, tree, people, today),
    // Someone else in HR books your own training, so you are not offered.
    people: people.filter((p) => p.id !== v.id).map((p) => ({ id: p.id, name: p.name, entityName: entityLabel(tree, p.entityId) })).sort((a, b) => a.name.localeCompare(b.name)),
    units: kept.map((id) => ({ id, name: entityLabel(tree, id) })),
    can: { group: Boolean(v.rootId && keeps(v.access, v.rootId)) },
  };
}

/** Training on someone's record: for the person, their managers and HR. */
export async function personTraining(env: Env, tree: Tree, email: string, employeeId: string, today = isoToday()): Promise<PersonTraining> {
  const v = await viewerOf(env, tree, email);
  const p = (await peopleOf(env, [employeeId])).get(employeeId);
  if (!p || !(v.id === p.id || v.reports.has(p.id) || keepsPerson(v, p))) throw new InvoiceError("There is no employee with that staff ID", 404);
  const [needRows, bookingRows] = await Promise.all([
    db(env).select().from(trainingNeeds).where(eq(trainingNeeds.employeeId, p.id)).orderBy(desc(trainingNeeds.createdAt)),
    db(env).select().from(trainingBookings).where(and(eq(trainingBookings.employeeId, p.id), ne(trainingBookings.status, "cancelled"))).orderBy(desc(trainingBookings.createdAt)),
  ]);
  return {
    needs: await needsOut(env, tree, v, needRows),
    bookings: await bookingsOut(env, tree, v, bookingRows, today),
    certificates: await certificatesOf(env, p.id, today),
    mandatory: await complianceFor(env, tree, [p], today),
  };
}

// ---- needs ----

async function personOrThrow(env: Env, id: string) {
  const p = (await peopleOf(env, [id])).get(id);
  if (!p) throw new InvoiceError("There is no employee with that staff ID", 404);
  return p;
}

async function needRow(env: Env, id: string) {
  const [row] = await db(env).select().from(trainingNeeds).where(eq(trainingNeeds.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such training need", 404);
  return row;
}

async function oneNeed(env: Env, tree: Tree, v: Viewer, id: string) {
  return (await needsOut(env, tree, v, [await needRow(env, id)]))[0];
}

async function courseRow(env: Env, id: string) {
  const [row] = await db(env).select().from(trainingCourses).where(eq(trainingCourses.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such course", 404);
  return row;
}

/** Who agrees what this person asks for: their line manager, or HR where there is none. */
async function agreersOf(env: Env, tree: Tree, p: Person) {
  const manager = routeOf(await lineManagerOf(env, p));
  return manager ? { emails: [manager], manager: true } : { emails: await keepersFor(env, tree, p.entityId), manager: false };
}

/** Raise a training need, for yourself or (as their manager or HR) for someone else. */
export async function raiseNeed(env: Env, tree: Tree, email: string, input: NeedIn) {
  const v = await viewerOf(env, tree, email);
  const employeeId = input.employeeId ?? v.id;
  if (!employeeId) throw new InvoiceError("Your sign-in is not linked to a staff record, so name who the training is for");
  const p = await personOrThrow(env, employeeId);
  if (p.status !== "active") throw new InvoiceError(`${p.name} has left`, 409);
  const self = p.id === v.id;
  const source = self ? "self" : v.reports.has(p.id) ? "manager" : keepsPerson(v, p) ? "hr" : null;
  if (!source) throw new InvoiceError("Training needs are raised by the person, their line manager or HR", 403);
  if (input.courseId && !courseReaches(tree, await courseRow(env, input.courseId), p)) throw new InvoiceError("That course is not offered where they work");
  const now = nowIso();
  const row: NeedRow = {
    id: crypto.randomUUID(),
    employeeId: p.id,
    title: input.title,
    kind: input.kind,
    priority: input.priority,
    targetOn: input.targetOn,
    detail: input.detail,
    courseId: input.courseId,
    source,
    reviewId: null,
    status: self ? "raised" : "agreed",
    raisedBy: email,
    decidedBy: self ? null : email,
    decidedAt: self ? null : now,
    decisionNote: "",
    createdAt: savedAt(),
    updatedAt: now,
  };
  await db(env).insert(trainingNeeds).values(row);
  if (self) {
    const to = await agreersOf(env, tree, p);
    await notify(env, to.emails, { unitId: p.entityId, kind: "hr", recordId: row.id, title: `${p.name} asks for training: ${row.title}`, body: "Agree it or say why not.", link: to.manager ? MY_PAGE : HR_PAGE }, email);
  } else {
    await notify(env, await keepersFor(env, tree, p.entityId), { unitId: p.entityId, kind: "hr", recordId: row.id, title: `Training to plan for ${p.name}: ${row.title}`, body: "Book them on a session.", link: HR_PAGE }, email);
    if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: row.id, title: `Training for you: ${row.title}`, body: "HR will book you on a session.", link: MY_PAGE }, email);
  }
  return { person: p, need: await oneNeed(env, tree, v, row.id) };
}

/** A need raised at a review: agreed already, for HR to plan. */
export async function needFromReview(env: Env, tree: Tree, email: string, reviewId: string, employeeId: string, text: string) {
  const p = await personOrThrow(env, employeeId);
  const now = nowIso();
  const row: NeedRow = { id: crypto.randomUUID(), employeeId, title: text.slice(0, 160), kind: "development", priority: "medium", targetOn: null, detail: text, courseId: null, source: "review", reviewId, status: "agreed", raisedBy: email, decidedBy: email, decidedAt: now, decisionNote: "", createdAt: savedAt(), updatedAt: now };
  await db(env).insert(trainingNeeds).values(row);
  await notify(env, await keepersFor(env, tree, p.entityId), { unitId: p.entityId, kind: "hr", recordId: row.id, title: `Training to plan for ${p.name}, from their review`, body: row.title, link: HR_PAGE }, email);
}

export async function decideNeed(env: Env, tree: Tree, email: string, id: string, input: DecideIn) {
  const v = await viewerOf(env, tree, email);
  const r = await needRow(env, id);
  const need = (await needsOut(env, tree, v, [r]))[0];
  if (!need?.can.decide) throw new InvoiceError(r.status !== "raised" ? "This need is already decided" : "Training needs are agreed by the person's line manager or HR", r.status !== "raised" ? 409 : 403);
  const p = await personOrThrow(env, r.employeeId);
  const status = input.decision === "agree" ? "agreed" : "declined";
  await db(env).update(trainingNeeds).set({ status, decidedBy: email, decidedAt: nowIso(), decisionNote: input.note, updatedAt: nowIso() }).where(and(eq(trainingNeeds.id, id), eq(trainingNeeds.status, "raised")));
  if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: status === "agreed" ? `Your training request is agreed: ${r.title}` : `Your training request was not agreed: ${r.title}`, body: input.note || (status === "agreed" ? "HR will book you on a session." : ""), link: MY_PAGE }, email);
  if (status === "agreed") await notify(env, await keepersFor(env, tree, p.entityId), { unitId: p.entityId, kind: "hr", recordId: id, title: `Training to plan for ${p.name}: ${r.title}`, body: "Agreed by their line manager. Book them on a session.", link: HR_PAGE }, email);
  return { person: p, need: await oneNeed(env, tree, v, id) };
}

export async function dropNeed(env: Env, tree: Tree, email: string, id: string) {
  const v = await viewerOf(env, tree, email);
  const r = await needRow(env, id);
  const need = (await needsOut(env, tree, v, [r]))[0];
  if (!need?.can.drop) throw new InvoiceError("You can't drop this training need", 403);
  await db(env).update(trainingNeeds).set({ status: "dropped", decidedBy: email, decidedAt: nowIso(), updatedAt: nowIso() }).where(eq(trainingNeeds.id, id));
  return oneNeed(env, tree, v, id);
}

// ---- courses ----

async function checkCourse(env: Env, tree: Tree, v: Viewer, input: CourseIn) {
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("There is no such company");
  if (!keepsCourse(v, { entityId: input.entityId })) throw new InvoiceError(input.entityId ? "Keeping courses needs the HR officer or HR admin role there" : "A course for the whole group needs the HR officer or HR admin role for the whole group", 403);
  if (input.scopeEmployeeId && input.scopeUnitId) throw new InvoiceError("Offer a course to a unit or team, or to one person, not both");
  if (input.scopeUnitId) {
    if (!input.entityId) throw new InvoiceError("Choose the company the unit or team belongs to");
    const u = await env.DB.prepare("SELECT entity_id FROM org_units WHERE id = ? AND active = 1").bind(input.scopeUnitId).first<{ entity_id: string }>();
    if (!u || !tree.byId.has(u.entity_id) || tree.resolve(u.entity_id) !== tree.resolve(input.entityId)) throw new InvoiceError("That unit or team is not part of the company");
  }
  if (input.scopeEmployeeId) {
    const p = (await peopleOf(env, [input.scopeEmployeeId])).get(input.scopeEmployeeId);
    if (!p) throw new InvoiceError("There is no such person", 404);
    if (!input.entityId || !courseReaches(tree, { entityId: input.entityId }, p)) throw new InvoiceError("Choose the company the person works in");
  }
  if (input.selfPaced && !input.link) throw new InvoiceError("A self-paced course needs the link people follow to take it");
  if (input.mandatoryFor === "department") {
    const [d] = await db(env).select({ code: departments.code }).from(departments).where(eq(departments.code, input.mandatoryDepartment!)).limit(1);
    if (!d) throw new InvoiceError("There is no such department");
  }
  if (input.mandatoryFor === "position") {
    const [p] = await db(env).select({ entityId: positions.entityId }).from(positions).where(eq(positions.id, input.mandatoryPositionId!)).limit(1);
    if (!p) throw new InvoiceError("There is no such position");
    if (!courseReaches(tree, { entityId: input.entityId }, p)) throw new InvoiceError("That position is outside the course's company");
  }
}

export async function saveCourse(env: Env, tree: Tree, email: string, id: string | null, input: CourseIn) {
  const v = await viewerOf(env, tree, email);
  await checkCourse(env, tree, v, input);
  const now = nowIso();
  const fields = {
    entityId: input.entityId,
    title: input.title,
    provider: input.provider,
    providerName: input.providerName,
    description: input.description,
    scopeUnitId: input.scopeEmployeeId ? null : input.scopeUnitId,
    scopeEmployeeId: input.scopeEmployeeId,
    link: input.link,
    selfPaced: input.selfPaced ? 1 : 0,
    mandatoryFor: input.mandatoryFor,
    mandatoryDepartment: input.mandatoryFor === "department" ? input.mandatoryDepartment : null,
    mandatoryPositionId: input.mandatoryFor === "position" ? input.mandatoryPositionId : null,
    validMonths: input.validMonths,
    active: input.active ? 1 : 0,
    updatedAt: now,
  };
  let row: CourseRow;
  if (id) {
    const old = await courseRow(env, id);
    if (!keepsCourse(v, old)) throw new InvoiceError("Changing this course needs the HR officer or HR admin role where it belongs", 403);
    row = { ...old, ...fields };
    await db(env).update(trainingCourses).set(fields).where(eq(trainingCourses.id, id));
  } else {
    row = { id: crypto.randomUUID(), ...fields, createdBy: email, createdAt: savedAt() };
    await db(env).insert(trainingCourses).values(row);
  }
  return courseOut(tree, v, row, await labels(env));
}

// ---- sessions and bookings ----

async function sessionRow(env: Env, id: string) {
  const [row] = await db(env).select().from(trainingSessions).where(eq(trainingSessions.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such session", 404);
  return row;
}

async function oneSession(env: Env, tree: Tree, v: Viewer, id: string) {
  return (await sessionsOut(env, tree, v, [await sessionRow(env, id)], { withBookings: true }))[0];
}

const when = (s: SessionRow) => (s.endsOn && s.endsOn !== s.startsOn ? `${s.startsOn} to ${s.endsOn}` : s.startsOn) + (s.times ? `, ${s.times}` : "");
const where = (s: SessionRow) => [s.place, s.link].filter(Boolean).join(" · ");

export async function saveSession(env: Env, tree: Tree, email: string, id: string | null, input: SessionIn) {
  const v = await viewerOf(env, tree, email);
  const course = await courseRow(env, input.courseId);
  if (!keepsCourse(v, course)) throw new InvoiceError("Scheduling sessions needs the HR officer or HR admin role where the course belongs", 403);
  const now = nowIso();
  const fields = { courseId: course.id, startsOn: input.startsOn, endsOn: input.endsOn ?? input.startsOn, times: input.times, place: input.place, link: input.link, capacity: input.capacity, facilitator: input.facilitator, notes: input.notes, status: input.status, updatedAt: now };
  if (!id) {
    if (!course.active) throw new InvoiceError("That course is no longer offered");
    const row: SessionRow = { id: crypto.randomUUID(), ...fields, status: "scheduled", createdBy: email, createdAt: savedAt() };
    await db(env).insert(trainingSessions).values(row);
    return oneSession(env, tree, v, row.id);
  }
  const old = await sessionRow(env, id);
  const oldCourse = await courseRow(env, old.courseId);
  if (!keepsCourse(v, oldCourse)) throw new InvoiceError("Changing this session needs the HR officer or HR admin role where the course belongs", 403);
  if (old.status === "cancelled") throw new InvoiceError("This session is cancelled", 409);
  const seated = await db(env).select().from(trainingBookings).where(and(eq(trainingBookings.sessionId, id), inArray(trainingBookings.status, ["nominated", "booked"])));
  if (fields.capacity !== null && seated.filter((b) => b.status === "booked").length > fields.capacity) throw new InvoiceError("More people are booked than that capacity allows");
  await db(env).update(trainingSessions).set(fields).where(eq(trainingSessions.id, id));
  const people = await peopleOf(env, seated.map((b) => b.employeeId));
  if (fields.status === "cancelled") {
    await db(env).update(trainingBookings).set({ status: "cancelled", updatedAt: now }).where(and(eq(trainingBookings.sessionId, id), inArray(trainingBookings.status, ["nominated", "booked"])));
    const needIds = seated.map((b) => b.needId).filter((x): x is string => Boolean(x));
    if (needIds.length) await db(env).update(trainingNeeds).set({ status: "agreed", updatedAt: now }).where(and(inArray(trainingNeeds.id, needIds), eq(trainingNeeds.status, "planned")));
    for (const b of seated) {
      const p = people.get(b.employeeId);
      if (p?.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: `Cancelled: ${course.title} on ${old.startsOn}`, body: "HR will book you on another session.", link: MY_PAGE }, email);
    }
  } else if (fields.startsOn !== old.startsOn || fields.endsOn !== old.endsOn || fields.times !== old.times || fields.place !== old.place || fields.link !== old.link) {
    const next = { ...old, ...fields };
    for (const b of seated.filter((x) => x.status === "booked")) {
      const p = people.get(b.employeeId);
      if (p?.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: `Changed: ${course.title}`, body: `Now ${when(next)}${where(next) ? ` at ${where(next)}` : ""}.`, link: MY_PAGE }, email);
    }
  }
  return oneSession(env, tree, v, id);
}

/** Put someone on a session, reusing a cancelled or declined place they had. */
async function place(env: Env, existing: BookingRow | undefined, row: BookingRow) {
  if (existing) {
    await db(env).update(trainingBookings).set({ status: row.status, needId: row.needId ?? existing.needId, note: row.note || existing.note, nominatedBy: row.nominatedBy, decidedBy: row.decidedBy, outcome: null, outcomeNote: "", completedOn: null, updatedAt: row.updatedAt }).where(eq(trainingBookings.id, existing.id));
    return existing.id;
  }
  await db(env).insert(trainingBookings).values(row);
  return row.id;
}

async function seatsLeft(env: Env, s: SessionRow) {
  if (s.capacity === null) return Infinity;
  const taken = await db(env).select({ id: trainingBookings.id }).from(trainingBookings).where(and(eq(trainingBookings.sessionId, s.id), inArray(trainingBookings.status, SEATED)));
  return s.capacity - taken.length;
}

/** HR books people on a session, from an agreed need or directly. */
export async function bookPeople(env: Env, tree: Tree, email: string, sessionId: string, input: BookIn) {
  const v = await viewerOf(env, tree, email);
  const s = await sessionRow(env, sessionId);
  const course = await courseRow(env, s.courseId);
  if (!keepsCourse(v, course)) throw new InvoiceError("Booking people needs the HR officer or HR admin role where the course belongs", 403);
  if (s.status !== "scheduled") throw new InvoiceError(`This session is ${s.status}`, 409);
  const ids = [...new Set(input.employeeIds)];
  const people = await peopleOf(env, ids);
  const need = input.needId ? await needRow(env, input.needId) : null;
  if (need && !ids.includes(need.employeeId)) throw new InvoiceError("That training need is for someone else");
  if (need && !["agreed", "planned"].includes(need.status)) throw new InvoiceError(need.status === "raised" ? "That need is not agreed yet" : `That need is ${need.status}`, 409);
  const existing = await db(env).select().from(trainingBookings).where(eq(trainingBookings.sessionId, sessionId));
  const toSeat = ids.filter((id) => !existing.some((b) => b.employeeId === id && SEATED.includes(b.status)));
  for (const id of ids) {
    const p = people.get(id);
    if (!p) throw new InvoiceError(`There is no employee with the staff ID ${id}`, 404);
    if (!keepsPerson(v, p)) throw new InvoiceError(`Booking ${p.name} needs the HR officer or HR admin role where they work`, 403);
    if (p.id === v.id) throw new InvoiceError("Someone else in HR books your own training", 403);
    if (p.status !== "active") throw new InvoiceError(`${p.name} has left`, 409);
    if (!courseReaches(tree, course, p)) throw new InvoiceError(`${course.title} is not offered where ${p.name} works`);
  }
  if (toSeat.length > (await seatsLeft(env, s))) throw new InvoiceError(`Only ${Math.max(0, await seatsLeft(env, s))} seats are left on this session`, 409);
  const now = nowIso();
  for (const id of toSeat) {
    const p = people.get(id)!;
    const needId = need?.employeeId === id ? need.id : null;
    await place(env, existing.find((b) => b.employeeId === id), { id: crypto.randomUUID(), sessionId, employeeId: id, needId, status: "booked", outcome: null, outcomeNote: "", completedOn: null, certificateDocumentId: null, note: "", nominatedBy: email, decidedBy: email, createdAt: savedAt(), updatedAt: now });
    if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: sessionId, title: `You are booked on ${course.title}`, body: `${when(s)}${where(s) ? ` at ${where(s)}` : ""}.`, link: MY_PAGE }, email);
  }
  if (need && toSeat.includes(need.employeeId)) await db(env).update(trainingNeeds).set({ status: "planned", courseId: need.courseId ?? course.id, updatedAt: now }).where(eq(trainingNeeds.id, need.id));
  return { course, booked: toSeat.map((id) => people.get(id)!.name), session: await oneSession(env, tree, v, sessionId) };
}

async function bookingRow(env: Env, id: string) {
  const [row] = await db(env).select().from(trainingBookings).where(eq(trainingBookings.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such booking", 404);
  return row;
}

async function oneBooking(env: Env, tree: Tree, v: Viewer, id: string) {
  return (await bookingsOut(env, tree, v, [await bookingRow(env, id)]))[0];
}

/** Put yourself forward for a session; your line manager (or HR, where there is none) agrees. */
export async function nominate(env: Env, tree: Tree, email: string, sessionId: string, input: NominateIn, today = isoToday()) {
  const v = await viewerOf(env, tree, email);
  if (!v.id) throw new InvoiceError("Your sign-in is not linked to a staff record", 403);
  const p = await personOrThrow(env, v.id);
  const s = await sessionRow(env, sessionId);
  const course = await courseRow(env, s.courseId);
  if (s.status !== "scheduled" || s.startsOn < today) throw new InvoiceError("This session is no longer open", 409);
  if (!courseReaches(tree, course, p)) throw new InvoiceError("This course is not offered where you work");
  const [existing] = await db(env).select().from(trainingBookings).where(and(eq(trainingBookings.sessionId, sessionId), eq(trainingBookings.employeeId, p.id))).limit(1);
  if (existing && ["nominated", "booked", "attended", "absent"].includes(existing.status)) throw new InvoiceError("You already have a place on this session", 409);
  const [need] = await db(env).select().from(trainingNeeds).where(and(eq(trainingNeeds.employeeId, p.id), eq(trainingNeeds.courseId, course.id), inArray(trainingNeeds.status, ["agreed"]))).limit(1);
  const id = await place(env, existing, { id: crypto.randomUUID(), sessionId, employeeId: p.id, needId: need?.id ?? null, status: "nominated", outcome: null, outcomeNote: "", completedOn: null, certificateDocumentId: null, note: input.note, nominatedBy: email, decidedBy: null, createdAt: savedAt(), updatedAt: nowIso() });
  const to = await agreersOf(env, tree, p);
  await notify(env, to.emails, { unitId: p.entityId, kind: "hr", recordId: id, title: `${p.name} would like to attend ${course.title}`, body: `${when(s)}.${input.note ? ` "${input.note}"` : ""} Agree it or say why not.`, link: to.manager ? MY_PAGE : HR_PAGE }, email);
  return oneBooking(env, tree, v, id);
}

export async function decideBooking(env: Env, tree: Tree, email: string, id: string, input: DecideIn) {
  const v = await viewerOf(env, tree, email);
  const b = await bookingRow(env, id);
  const out = await oneBooking(env, tree, v, id);
  if (!out?.can.decide) throw new InvoiceError(b.status !== "nominated" ? "This nomination is already decided" : "Nominations are agreed by the person's line manager or HR", b.status !== "nominated" ? 409 : 403);
  const s = await sessionRow(env, b.sessionId);
  const p = await personOrThrow(env, b.employeeId);
  const agree = input.decision === "agree";
  if (agree && (await seatsLeft(env, s)) < 1) throw new InvoiceError("The session is full", 409);
  await db(env).update(trainingBookings).set({ status: agree ? "booked" : "declined", decidedBy: email, outcomeNote: agree ? "" : input.note, updatedAt: nowIso() }).where(and(eq(trainingBookings.id, id), eq(trainingBookings.status, "nominated")));
  if (agree && b.needId) await db(env).update(trainingNeeds).set({ status: "planned", updatedAt: nowIso() }).where(and(eq(trainingNeeds.id, b.needId), eq(trainingNeeds.status, "agreed")));
  if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: agree ? `You are booked on ${out.courseTitle}` : `Your place on ${out.courseTitle} was not agreed`, body: agree ? `${when(s)}${where(s) ? ` at ${where(s)}` : ""}.` : input.note, link: MY_PAGE }, email);
  if (agree) await notify(env, await keepersFor(env, tree, p.entityId), { unitId: p.entityId, kind: "hr", recordId: id, title: `${p.name} is booked on ${out.courseTitle}`, body: `Agreed by their line manager. ${when(s)}.`, link: HR_PAGE }, email);
  return oneBooking(env, tree, v, id);
}

/** HR marks attendance and the outcome. A pass or completion closes the need it was for. */
export async function completeBooking(env: Env, tree: Tree, email: string, id: string, input: CompleteIn, today = isoToday()) {
  const v = await viewerOf(env, tree, email);
  const b = await bookingRow(env, id);
  const out = await oneBooking(env, tree, v, id);
  if (!out?.can.complete) throw new InvoiceError(b.status === "nominated" ? "The nomination is not agreed yet" : "Recording attendance needs the HR officer or HR admin role where the person works", b.status === "nominated" ? 409 : 403);
  const s = await sessionRow(env, b.sessionId);
  if (s.startsOn > today) throw new InvoiceError("The session has not started yet", 409);
  const completedOn = input.attended ? (input.completedOn ?? (s.endsOn <= today ? s.endsOn : today)) : null;
  const outcome = input.attended ? input.outcome! : null;
  await db(env).update(trainingBookings).set({ status: input.attended ? "attended" : "absent", outcome, outcomeNote: input.note, completedOn, decidedBy: b.decidedBy ?? email, updatedAt: nowIso() }).where(eq(trainingBookings.id, id));
  const passed = outcome === "passed" || outcome === "completed";
  const needs = b.needId ? [b.needId] : (await db(env).select({ id: trainingNeeds.id }).from(trainingNeeds).where(and(eq(trainingNeeds.employeeId, b.employeeId), eq(trainingNeeds.courseId, s.courseId), inArray(trainingNeeds.status, ["agreed", "planned"])))).map((n) => n.id);
  if (needs.length) await db(env).update(trainingNeeds).set({ status: passed ? "done" : "agreed", updatedAt: nowIso() }).where(inArray(trainingNeeds.id, needs));
  return { person: await personOrThrow(env, b.employeeId), booking: await oneBooking(env, tree, v, id) };
}

export async function cancelBooking(env: Env, tree: Tree, email: string, id: string) {
  const v = await viewerOf(env, tree, email);
  const b = await bookingRow(env, id);
  const out = await oneBooking(env, tree, v, id);
  if (!out?.can.cancel) throw new InvoiceError(b.status === "nominated" || b.status === "booked" ? "You can't cancel this place" : `This place is already ${b.status}`, b.status === "nominated" || b.status === "booked" ? 403 : 409);
  await db(env).update(trainingBookings).set({ status: "cancelled", updatedAt: nowIso() }).where(eq(trainingBookings.id, id));
  if (b.needId) await db(env).update(trainingNeeds).set({ status: "agreed", updatedAt: nowIso() }).where(and(eq(trainingNeeds.id, b.needId), eq(trainingNeeds.status, "planned")));
  const p = await personOrThrow(env, b.employeeId);
  if (p.id === v.id) await notify(env, await keepersFor(env, tree, p.entityId), { unitId: p.entityId, kind: "hr", recordId: id, title: `${p.name} cancelled their place on ${out.courseTitle}`, body: `${out.startsOn}.`, link: HR_PAGE }, email);
  else if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: `Your place on ${out.courseTitle} is cancelled`, body: `${out.startsOn}.`, link: MY_PAGE }, email);
  return oneBooking(env, tree, v, id);
}

/** A certificate for a completed session: filed in the personnel file, linked to the course, with an expiry from the course's validity. */
export async function addCertificate(env: Env, tree: Tree, email: string, id: string, file: { name: string; expiresOn: string | null }, bytes: Uint8Array) {
  const v = await viewerOf(env, tree, email);
  const b = await bookingRow(env, id);
  const out = await oneBooking(env, tree, v, id);
  if (!out?.can.certificate) throw new InvoiceError(b.status !== "attended" ? "A certificate is added once attendance is recorded" : "Certificates are added by the person or HR", b.status !== "attended" ? 409 : 403);
  const course = await courseRow(env, out.courseId);
  const from = b.completedOn ?? out.endsOn;
  const expiresOn = file.expiresOn ?? (course.validMonths ? addMonths(from, course.validMonths) : null);
  const { document, record } = await uploadDocument(env, tree, email, b.employeeId, { name: file.name, category: "certificate", title: `${course.title} certificate`.slice(0, 120), tier: "manager_hr", expiresOn, contractId: null, courseId: course.id }, bytes);
  await db(env).update(trainingBookings).set({ certificateDocumentId: document.id, updatedAt: nowIso() }).where(eq(trainingBookings.id, id));
  return { record, booking: await oneBooking(env, tree, v, id) };
}

// ---- self-paced courses (a free Udemy course, say) ----

interface ReportRow {
  id: string;
  employee_id: string;
  course_id: string;
  completed_on: string;
  document_id: string;
  note: string;
  status: StudyReport["status"];
  decided_by: string | null;
  decision_note: string;
  created_at: string;
}

const REPORT_COLUMNS = "id, employee_id, course_id, completed_on, document_id, note, status, decided_by, decision_note, created_at";

/** Who may verify a report: the person's line manager (or acting manager), or HR where they work. Never the person themselves. */
function mayVerify(v: Viewer, p: { id: string; entityId: string }) {
  return p.id !== v.id && (v.reports.has(p.id) || keepsPerson(v, p));
}

async function reportsOut(env: Env, v: Viewer, rows: ReportRow[]): Promise<StudyReport[]> {
  if (!rows.length) return [];
  const [people, courses] = await Promise.all([
    peopleOf(env, rows.map((r) => r.employee_id)),
    sliced(rows.map((r) => r.course_id), (part) => db(env).select({ id: trainingCourses.id, title: trainingCourses.title }).from(trainingCourses).where(inArray(trainingCourses.id, part))),
  ]);
  return rows.flatMap((r) => {
    const p = people.get(r.employee_id);
    if (!p) return [];
    return [
      {
        id: r.id,
        employeeId: r.employee_id,
        employeeName: p.name,
        courseId: r.course_id,
        courseTitle: courses.find((c) => c.id === r.course_id)?.title ?? "A course",
        completedOn: r.completed_on,
        documentId: r.document_id,
        note: r.note,
        status: r.status,
        decidedBy: r.decided_by,
        decisionNote: r.decision_note,
        createdAt: r.created_at,
        can: { decide: r.status === "reported" && mayVerify(v, p) },
      },
    ];
  });
}

/** Self-paced courses this person can take, their reports, and their team's reports waiting to be verified. */
export async function studyView(env: Env, tree: Tree, email: string, today = isoToday()): Promise<StudyView> {
  const v = await viewerOf(env, tree, email);
  const me = v.id ? (await peopleOf(env, [v.id])).get(v.id) : undefined;
  const [courses, mineRows, waiting] = await Promise.all([
    db(env).select().from(trainingCourses).where(and(eq(trainingCourses.active, 1), eq(trainingCourses.selfPaced, 1))),
    me ? env.DB.prepare(`SELECT ${REPORT_COLUMNS} FROM training_self_reports WHERE employee_id = ? ORDER BY created_at DESC`).bind(me.id).all<ReportRow>().then((r) => r.results) : [],
    env.DB.prepare(`SELECT ${REPORT_COLUMNS} FROM training_self_reports WHERE status = 'reported' ORDER BY created_at`).all<ReportRow>().then((r) => r.results),
  ]);
  const held = me ? await heldBy(env, [me.id], courses) : [];
  const open = me ? courses.filter((c) => courseReaches(tree, c, me)) : [];
  const owners = await peopleOf(env, [...new Set(waiting.map((r) => r.employee_id))]);
  const toVerify = waiting.filter((r) => {
    const p = owners.get(r.employee_id);
    return p && mayVerify(v, p);
  });
  return {
    canReport: Boolean(me),
    courses: open
      .map((c) => ({
        id: c.id,
        title: c.title,
        providerName: c.providerName,
        link: c.link,
        description: c.description,
        mandatory: me ? mandatoryFor(c, me, tree) : false,
        state: (held.some((h) => h.courseId === c.id) ? "done" : mineRows.some((r) => r.course_id === c.id && r.status === "reported") ? "waiting" : "open") as "open" | "waiting" | "done",
      }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    mine: await reportsOut(env, v, mineRows),
    toVerify: await reportsOut(env, v, toVerify),
  };
}

/** The person says they finished a self-paced course and files their certificate. It counts once it is verified. */
export async function reportStudy(env: Env, tree: Tree, email: string, courseId: string, input: { completedOn: string; note: string; fileName: string }, bytes: Uint8Array): Promise<StudyReport> {
  const v = await viewerOf(env, tree, email);
  const me = v.id ? (await peopleOf(env, [v.id])).get(v.id) : undefined;
  if (!me) throw new InvoiceError("Reporting a course needs a staff record linked to your sign-in", 403);
  const course = await courseRow(env, courseId);
  if (!course.active || !course.selfPaced) throw new InvoiceError("That is not a self-paced course", 409);
  if (!courseReaches(tree, course, me)) throw new InvoiceError("This course is not offered to you", 403);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.completedOn) || input.completedOn > isoToday()) throw new InvoiceError("Give the day you finished, not a day in the future");
  if (!bytes.length) throw new InvoiceError("Attach your certificate of completion", 400);
  const waiting = await env.DB.prepare("SELECT 1 AS x FROM training_self_reports WHERE employee_id = ? AND course_id = ? AND status = 'reported'").bind(me.id, courseId).first();
  if (waiting) throw new InvoiceError("You already reported this course. It is waiting to be verified.", 409);
  const expiresOn = course.validMonths ? addMonths(input.completedOn, course.validMonths) : null;
  // Filed without the course on it: it only counts once verified.
  const { document } = await uploadDocument(env, tree, email, me.id, { name: input.fileName, category: "certificate", title: `${course.title} certificate`.slice(0, 120), tier: "manager_hr", expiresOn, contractId: null, courseId: null }, bytes);
  const row: ReportRow = { id: crypto.randomUUID(), employee_id: me.id, course_id: courseId, completed_on: input.completedOn, document_id: document.id, note: input.note.slice(0, 300), status: "reported", decided_by: null, decision_note: "", created_at: nowIso() };
  await env.DB.prepare("INSERT INTO training_self_reports (id, employee_id, course_id, completed_on, document_id, note, status, decision_note, created_at) VALUES (?, ?, ?, ?, ?, ?, 'reported', '', ?)")
    .bind(row.id, row.employee_id, row.course_id, row.completed_on, row.document_id, row.note, row.created_at)
    .run();
  const who = (await agreersOf(env, tree, me)).emails;
  if (who.length) await notify(env, who, { unitId: me.entityId, kind: "hr", recordId: row.id, title: `${me.name} finished ${course.title}`, body: "They attached a certificate. Verify it so the course counts on their record.", link: MY_PAGE }, email);
  return (await reportsOut(env, v, [row]))[0];
}

export async function decideStudy(env: Env, tree: Tree, email: string, id: string, input: { decision: "verified" | "declined"; note: string }): Promise<StudyReport> {
  const v = await viewerOf(env, tree, email);
  const row = await env.DB.prepare(`SELECT ${REPORT_COLUMNS} FROM training_self_reports WHERE id = ?`).bind(id).first<ReportRow>();
  if (!row) throw new InvoiceError("There is no such report", 404);
  const p = (await peopleOf(env, [row.employee_id])).get(row.employee_id);
  if (!p) throw new InvoiceError("There is no such person", 404);
  if (row.status !== "reported") throw new InvoiceError("That report has already been decided", 409);
  if (!mayVerify(v, p)) throw new InvoiceError(p.id === v.id ? "Someone else must verify your own report" : "Verifying this needs their line manager or HR where they work", 403);
  if (input.decision === "declined" && !input.note.trim()) throw new InvoiceError("Say why it is not accepted", 400);
  const now = nowIso();
  await env.DB.prepare("UPDATE training_self_reports SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").bind(input.decision, email, now, input.note, id).run();
  if (input.decision === "verified") await db(env).update(documents).set({ courseId: row.course_id }).where(eq(documents.id, row.document_id));
  if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: id, title: input.decision === "verified" ? "Your course completion was verified" : "Your course completion was not accepted", body: input.note || "It now counts on your training record.", link: MY_PAGE }, email);
  const after = { ...row, status: input.decision, decided_by: email, decision_note: input.note };
  return (await reportsOut(env, v, [after]))[0];
}

// ---- for the dashboard, reports and alerts ----

/** Attended sessions in a period, for the "Training completed" report. */
export async function completedIn(env: Env, ids: string[], from: string, to: string) {
  return sliced(ids, (part) =>
    db(env)
      .select({ employeeId: trainingBookings.employeeId, courseTitle: trainingCourses.title, provider: trainingCourses.provider, outcome: trainingBookings.outcome, completedOn: trainingBookings.completedOn, startsOn: trainingSessions.startsOn })
      .from(trainingBookings)
      .innerJoin(trainingSessions, eq(trainingSessions.id, trainingBookings.sessionId))
      .innerJoin(trainingCourses, eq(trainingCourses.id, trainingSessions.courseId))
      .where(and(inArray(trainingBookings.employeeId, part), eq(trainingBookings.status, "attended"))),
  ).then((rows) => rows.filter((r) => (r.completedOn ?? r.startsOn) >= from && (r.completedOn ?? r.startsOn) <= to));
}

/** The course titles, for alerts that name the course a certificate proves. */
export async function courseTitles(env: Env, ids: string[]) {
  const rows = await sliced(ids, (part) => db(env).select({ id: trainingCourses.id, title: trainingCourses.title }).from(trainingCourses).where(inArray(trainingCourses.id, part)));
  return new Map(rows.map((r) => [r.id, r.title]));
}

export { peopleOf as trainingPeople };

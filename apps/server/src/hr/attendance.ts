// Centra HR, step 7: attendance (docs/HR-FRAMEWORK.md, 0.17 step 7).
//
// People clock in and out on their own record; the time is the server's (Ghana keeps UTC, so local
// time is UTC). Clocking in after the start of the working day plus the grace minutes is late. HR
// officers see everyone they keep records for on a day, alongside approved leave, correct a day's
// times (what was there before is kept), and import a time clock's export.
import type { AttendanceDay, AttendanceEntry, MyAttendance } from "@finance-desk/contracts";
import { addDays, InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { attendance, attendanceSettings, employees, leaveRequests, leaveTypes } from "../db/hr";
import type { Env } from "../env";
import { nowIso } from "../http";
import type { Tree } from "../units";
import { adminScope, entityName } from "./leave";
import { subjectOf, subjectsFor, type Subject } from "./lifecycle";
import { hrAccess, keeps } from "./people";

type ClockIn = z.output<typeof import("@finance-desk/contracts").Clock>;
type CorrectIn = z.output<typeof import("@finance-desk/contracts").CorrectAttendance>;
type SettingsIn = z.output<typeof import("@finance-desk/contracts").AttendanceSettingsInput>;
type Row = typeof attendance.$inferSelect;
type SettingsRow = typeof attendanceSettings.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const nowTime = () => new Date().toISOString().slice(11, 16);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

async function allSettings(env: Env) {
  return db(env).select().from(attendanceSettings);
}

/** The working hours for a unit: its own, else the nearest above it, else the group's. */
function hoursFor(tree: Tree, rows: SettingsRow[], entityId: string) {
  for (const u of tree.chain(entityId)) {
    const hit = rows.find((r) => r.entityId === u.id);
    if (hit) return hit;
  }
  return rows.find((r) => r.entityId === null) ?? { workStart: "08:00", workEnd: "17:00", graceMinutes: 15 };
}

const isLate = (clockIn: string | null, h: { workStart: string; graceMinutes: number }) => Boolean(clockIn && minutes(clockIn) > minutes(h.workStart) + h.graceMinutes);

function entryOut(r: Row, name: string): AttendanceEntry {
  const hours = r.clockIn && r.clockOut ? Math.round(((minutes(r.clockOut) - minutes(r.clockIn)) / 60) * 100) / 100 : null;
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName: name,
    day: r.day,
    clockIn: r.clockIn,
    clockOut: r.clockOut,
    late: Boolean(r.late),
    hours,
    source: r.source,
    note: r.note,
    corrected: r.correctedBy && r.correctedAt ? { by: r.correctedBy, at: r.correctedAt, original: r.original ?? "" } : null,
  };
}

async function me(env: Env, email: string): Promise<Subject | null> {
  const [row] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, normaliseEmail(email))).limit(1);
  return row ? subjectOf(env, row.id) : null;
}

export async function myAttendance(env: Env, tree: Tree, email: string, today = isoToday()): Promise<MyAttendance> {
  const s = await me(env, email);
  const settings = await allSettings(env);
  const h = hoursFor(tree, settings, s?.entityId ?? "");
  const hours = { workStart: h.workStart, workEnd: h.workEnd, graceMinutes: h.graceMinutes };
  if (!s) return { employeeId: null, today: null, recent: [], hours };
  const rows = await db(env).select().from(attendance).where(and(eq(attendance.employeeId, s.id), gte(attendance.day, addDays(today, -31)))).orderBy(desc(attendance.day));
  const t = rows.find((r) => r.day === today);
  return { employeeId: s.id, today: t ? entryOut(t, s.name) : null, recent: rows.filter((r) => r.day !== today).map((r) => entryOut(r, s.name)), hours };
}

export async function clock(env: Env, tree: Tree, email: string, input: ClockIn, today = isoToday(), at = nowTime()) {
  const s = await me(env, email);
  if (!s) throw new InvoiceError("Your sign-in is not linked to an employee record. Ask HR.", 404);
  if (s.status !== "active") throw new InvoiceError("Your record shows you have left", 409);
  const [row] = await db(env).select().from(attendance).where(and(eq(attendance.employeeId, s.id), eq(attendance.day, today))).limit(1);
  const now = nowIso();
  if (input.action === "in") {
    if (row?.clockIn) throw new InvoiceError(`You clocked in at ${row.clockIn} today`, 409);
    const late = isLate(at, hoursFor(tree, await allSettings(env), s.entityId)) ? 1 : 0;
    const next: Row = row ? { ...row, clockIn: at, late, note: input.note || row.note, updatedAt: now } : { id: crypto.randomUUID(), employeeId: s.id, day: today, clockIn: at, clockOut: null, late, source: "self", note: input.note, original: null, correctedBy: null, correctedAt: null, updatedAt: now };
    await db(env).insert(attendance).values(next).onConflictDoUpdate({ target: [attendance.employeeId, attendance.day], set: { clockIn: at, late, note: next.note, updatedAt: now } });
    return entryOut(next, s.name);
  }
  if (!row?.clockIn) throw new InvoiceError("Clock in first", 409);
  if (row.clockOut) throw new InvoiceError(`You clocked out at ${row.clockOut} today`, 409);
  const next = { ...row, clockOut: at, note: input.note || row.note, updatedAt: now };
  await db(env).update(attendance).set({ clockOut: at, note: next.note, updatedAt: now }).where(eq(attendance.id, row.id));
  return entryOut(next, s.name);
}

/** Everyone HR keeps records for, on one day: their times, or their leave. */
export async function attendanceDay(env: Env, tree: Tree, email: string, day: string): Promise<AttendanceDay> {
  const scope = await adminScope(env, tree, email);
  const people = await db(env).select({ id: employees.id }).from(employees).where(and(eq(employees.status, "active"), lte(employees.joinedOn, day)));
  const subjects = [...(await subjectsFor(env, people.map((p) => p.id))).values()].filter((s) => keeps(scope.access, s.entityId));
  if (!subjects.length && ![...tree.byId.keys()].some((id) => keeps(scope.access, id))) throw new InvoiceError("The attendance board is for HR officers and admins", 403);
  const ids = subjects.map((s) => s.id);
  const [rows, leave, settings] = await Promise.all([
    ids.length ? db(env).select().from(attendance).where(and(eq(attendance.day, day), inArray(attendance.employeeId, ids))) : [],
    ids.length
      ? db(env)
          .select({ employeeId: leaveRequests.employeeId, name: leaveTypes.name })
          .from(leaveRequests)
          .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
          .where(and(eq(leaveRequests.status, "approved"), lte(leaveRequests.startsOn, day), gte(leaveRequests.endsOn, day), inArray(leaveRequests.employeeId, ids)))
      : [],
    allSettings(env),
  ]);
  const weekend = [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  const out = subjects
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => {
      const r = rows.find((x) => x.employeeId === s.id);
      return { employeeId: s.id, name: s.name, entityName: tree.byId.get(s.entityId)?.name ?? s.entityId, entry: r ? entryOut(r, s.name) : null, onLeave: leave.find((l) => l.employeeId === s.id)?.name ?? null };
    });
  const present = out.filter((o) => o.entry?.clockIn).length;
  const onLeave = out.filter((o) => o.onLeave && !o.entry?.clockIn).length;
  return {
    day,
    rows: out,
    totals: { people: out.length, present, late: out.filter((o) => o.entry?.late).length, onLeave, absent: weekend ? 0 : out.length - present - onLeave },
    settings: settings.map((r) => ({ id: r.id, entityId: r.entityId, entityName: entityName(tree, r.entityId), workStart: r.workStart, workEnd: r.workEnd, graceMinutes: r.graceMinutes, can: { edit: scope.isAdmin(r.entityId) } })),
  };
}

async function keeperOf(env: Env, tree: Tree, email: string, employeeId: string) {
  const s = await subjectOf(env, employeeId);
  if (!keeps(await hrAccess(env, tree, email), s.entityId)) throw new InvoiceError("Correcting attendance needs the HR officer or HR admin role where the person works", 403);
  return s;
}

async function save(env: Env, tree: Tree, s: Subject, day: string, clockIn: string | null, clockOut: string | null, source: "hr" | "import", note: string, by: string, settings: SettingsRow[]) {
  const [row] = await db(env).select().from(attendance).where(and(eq(attendance.employeeId, s.id), eq(attendance.day, day))).limit(1);
  const now = nowIso();
  const late = isLate(clockIn, hoursFor(tree, settings, s.entityId)) ? 1 : 0;
  const original = row ? (row.original ?? JSON.stringify({ clockIn: row.clockIn, clockOut: row.clockOut, source: row.source })) : null;
  const next: Row = { id: row?.id ?? crypto.randomUUID(), employeeId: s.id, day, clockIn, clockOut, late, source, note, original: source === "hr" ? original : row?.original ?? null, correctedBy: source === "hr" ? by : row?.correctedBy ?? null, correctedAt: source === "hr" ? now : row?.correctedAt ?? null, updatedAt: now };
  await db(env).insert(attendance).values(next).onConflictDoUpdate({ target: [attendance.employeeId, attendance.day], set: { clockIn, clockOut, late, source, note, original: next.original, correctedBy: next.correctedBy, correctedAt: next.correctedAt, updatedAt: now } });
  return next;
}

export async function correctAttendance(env: Env, tree: Tree, email: string, input: CorrectIn) {
  const s = await keeperOf(env, tree, email, input.employeeId);
  const next = await save(env, tree, s, input.day, input.clockIn, input.clockOut, "hr", input.note, email, await allSettings(env));
  return { subject: s, entry: entryOut(next, s.name) };
}

const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const pad = (t: string) => (t.length === 4 ? `0${t}` : t);

/** Import a time clock's CSV: Staff ID, Date, In, Out. HR corrections already made are kept. */
export async function importAttendance(env: Env, tree: Tree, email: string, csv: string) {
  const access = await hrAccess(env, tree, email);
  if (![...tree.byId.keys()].some((id) => keeps(access, id))) throw new InvoiceError("Importing attendance needs the HR officer or HR admin role", 403);
  const lines = csv.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, ""))).filter((c) => c.some(Boolean));
  if (!lines.length) throw new InvoiceError("The file is empty");
  const head = lines[0].map((h) => h.toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iId = col("staff id", "staff_id", "employee id", "id");
  const iDay = col("date", "day");
  const iIn = col("in", "clock in", "time in");
  const iOut = col("out", "clock out", "time out");
  if (iId < 0 || iDay < 0 || iIn < 0) throw new InvoiceError("The file needs columns named Staff ID, Date, In and Out");
  const settings = await allSettings(env);
  const ids = [...new Set(lines.slice(1).map((l) => l[iId]))];
  const subjects = await subjectsFor(env, ids);
  const corrected = ids.length ? await db(env).select({ employeeId: attendance.employeeId, day: attendance.day }).from(attendance).where(and(inArray(attendance.employeeId, ids), eq(attendance.source, "hr"))) : [];
  let saved = 0;
  const skipped: string[] = [];
  for (const [n, l] of lines.slice(1).entries()) {
    const where = `Row ${n + 2}`;
    const s = subjects.get(l[iId]);
    if (!s) {
      skipped.push(`${where}: no employee ${l[iId]}`);
      continue;
    }
    if (!keeps(access, s.entityId)) {
      skipped.push(`${where}: ${s.name} is outside the companies you keep records for`);
      continue;
    }
    const day = l[iDay];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      skipped.push(`${where}: the date "${day}" is not like 2026-12-03`);
      continue;
    }
    const tIn = l[iIn] ? pad(l[iIn]) : null;
    const tOut = iOut >= 0 && l[iOut] ? pad(l[iOut]) : null;
    if ((tIn && !TIME.test(tIn)) || (tOut && !TIME.test(tOut))) {
      skipped.push(`${where}: times must be like 08:30`);
      continue;
    }
    if (corrected.some((c) => c.employeeId === s.id && c.day === day)) {
      skipped.push(`${where}: ${s.name} on ${day} was corrected by HR; left as it is`);
      continue;
    }
    await save(env, tree, s, day, tIn, tOut, "import", "", email, settings);
    saved += 1;
  }
  return { saved, skipped };
}

export async function saveAttendanceSettings(env: Env, tree: Tree, email: string, input: SettingsIn) {
  const scope = await adminScope(env, tree, email);
  if (!scope.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? "Working hours are set by HR admins there" : "Group working hours are set by group HR admins", 403);
  const now = nowIso();
  const [row] = await db(env)
    .select()
    .from(attendanceSettings)
    .where(input.entityId ? eq(attendanceSettings.entityId, input.entityId) : eq(attendanceSettings.id, "group"))
    .limit(1);
  if (row) await db(env).update(attendanceSettings).set({ workStart: input.workStart, workEnd: input.workEnd, graceMinutes: input.graceMinutes, updatedBy: email, updatedAt: now }).where(eq(attendanceSettings.id, row.id));
  else await db(env).insert(attendanceSettings).values({ id: input.entityId ? crypto.randomUUID() : "group", entityId: input.entityId, workStart: input.workStart, workEnd: input.workEnd, graceMinutes: input.graceMinutes, updatedBy: email, updatedAt: now });
  return { ok: true as const };
}

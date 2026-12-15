// Centra HR, step 3: leave (docs/HR-FRAMEWORK.md, 0.17 step 3).
//
// Balances are a ledger. Entitlement is written as entries (all at the start of the year, or a
// twelfth each month, prorated in the year someone joins); at the end of a year the balance left is
// carried over up to the policy's limit and the rest expires; approved leave is a "taken" entry and
// cancelled leave gives the days back. Nothing is a number someone overwrites. HR corrects a balance
// with an adjustment, which needs a reason.
//
// Requests run through the approvals engine's "leave" chain (line manager → HR checks the
// entitlement → department head or Company MD; other chains for unpaid leave over 14 days and for
// independent offices). The chain is worked out when the request is made. Nobody decides their own
// request: where a step would fall to the requester, or the office is vacant, HR officers for the
// company act instead, and the request says so.
//
// 0.17 plan step 5: while an acting manager covers someone (docs/HR-0.17-PLAN.md, section A), they
// decide leave waiting for that person, and the decision says it was made in their place. HR can
// record leave for someone, for staff without a sign-in or leave already taken; it is filed as
// approved.
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import type { Holiday, LeaveBalance, LeavePolicy, LeaveQuote, LeaveRequest, LeaveSettings, LeaveStep, LeaveType, LedgerEntry, PersonLeave } from "@finance-desk/contracts";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { resolveChain, resolveWho } from "../approvals";
import { employees, employment, holidays, leaveLedger, leavePolicies, leaveRequests, leaveTypes, orgUnits, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import { reportsOf } from "../org";
import type { Tree } from "../units";
import { actingOn } from "./lines";
import { currentOf, displayName, employeeRecord, hrAccess, keeps, myRecord } from "./people";

type QuoteIn = z.output<typeof import("@finance-desk/contracts").LeaveQuoteInput>;
type RequestIn = z.output<typeof import("@finance-desk/contracts").NewLeaveRequest>;
type RecordIn = z.output<typeof import("@finance-desk/contracts").RecordLeave>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideLeave>;
type AdjustIn = z.output<typeof import("@finance-desk/contracts").LeaveAdjustment>;
type TypeIn = z.output<typeof import("@finance-desk/contracts").LeaveTypeEdit>;
type PolicyIn = z.output<typeof import("@finance-desk/contracts").LeavePolicyInput>;
type HolidayIn = z.output<typeof import("@finance-desk/contracts").NewHoliday>;
type TypeRow = typeof leaveTypes.$inferSelect;
type RequestRow = typeof leaveRequests.$inferSelect;
type LedgerRow = typeof leaveLedger.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const round = (n: number) => Math.round(n * 100) / 100;
const toHalf = (n: number) => Math.round(n * 2) / 2;
const APPROVALS = "next/hr/leave/approvals";
const MINE = "next/hr/leave";

export function typeOut(t: TypeRow): LeaveType {
  return { id: t.id, name: t.name, paid: t.paid, tracked: t.tracked, needsDocument: t.needsDocument, countsWeekends: t.countsWeekends, days: t.days, active: t.active };
}

async function allTypes(env: Env) {
  return db(env).select().from(leaveTypes).orderBy(asc(leaveTypes.sort), asc(leaveTypes.name));
}

async function typeRow(env: Env, id: string) {
  const [t] = await db(env).select().from(leaveTypes).where(eq(leaveTypes.id, id)).limit(1);
  if (!t) throw new InvoiceError("There is no such kind of leave", 404);
  return t;
}

/** What Centra needs to know about an employee for leave. */
interface Person {
  id: string;
  name: string;
  joinedOn: string;
  emailNorm: string | null;
  email: string | null;
  entityId: string;
  entityName: string;
  category: string;
  independent: boolean;
  orgUnitId: string | null;
}

async function personOf(env: Env, tree: Tree, employeeId: string): Promise<Person> {
  const [row] = await db(env).select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!row) throw new InvoiceError("There is no employee with that staff ID", 404);
  const jobs = await db(env).select().from(employment).where(eq(employment.employeeId, employeeId));
  const cur = currentOf(jobs);
  if (!cur) throw new InvoiceError("This person has no job recorded, so their leave can't be worked out", 409);
  const [user] = row.emailNorm ? await db(env).select({ email: users.email }).from(users).where(eq(users.emailNorm, row.emailNorm)).limit(1) : [];
  const [unit] = cur.orgUnitId ? await db(env).select({ classification: orgUnits.classification }).from(orgUnits).where(eq(orgUnits.id, cur.orgUnitId)).limit(1) : [];
  return {
    id: row.id,
    name: displayName(row),
    joinedOn: row.joinedOn,
    emailNorm: row.emailNorm,
    email: user?.email ?? null,
    entityId: cur.entityId,
    entityName: tree.byId.get(cur.entityId)?.name ?? cur.entityId,
    category: cur.category,
    orgUnitId: cur.orgUnitId ?? null,
    independent: unit?.classification === "independent_office",
  };
}

/** The policy that applies: the nearest company's (or the group's), a matching category first; else the type's own days. */
export async function policyFor(env: Env, tree: Tree, type: TypeRow, entityId: string, category: string) {
  const rows = await db(env).select().from(leavePolicies).where(eq(leavePolicies.typeId, type.id));
  const chain = tree.chain(entityId).map((u) => u.id);
  let best: { row: (typeof rows)[number]; score: number } | null = null;
  for (const r of rows) {
    if (r.category && r.category !== category) continue;
    const distance = r.entityId === null ? chain.length : chain.indexOf(r.entityId);
    if (distance < 0) continue;
    const score = distance * 2 + (r.category ? 0 : 1);
    if (!best || score < best.score) best = { row: r, score };
  }
  return best ? { days: best.row.days, accrual: best.row.accrual, carryOverMax: best.row.carryOverMax } : { days: type.days, accrual: "yearly" as const, carryOverMax: 0 };
}

async function once(env: Env, entry: Omit<LedgerRow, "id" | "createdAt" | "createdBy"> & { createdBy?: string }) {
  await db(env)
    .insert(leaveLedger)
    .values({ id: crypto.randomUUID(), createdAt: savedAt(), createdBy: "Centra", ...entry })
    .onConflictDoNothing();
}

async function yearSum(env: Env, employeeId: string, typeId: string, year: number) {
  const rows = await db(env).select({ days: leaveLedger.days }).from(leaveLedger).where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.typeId, typeId), eq(leaveLedger.year, year)));
  return round(rows.reduce((s, r) => s + r.days, 0));
}

/**
 * Write the automatic entries for a year: entitlement so far, and (once the year before has ended)
 * its carry-over and expiry. Safe to call again: each entry has a key and is written once.
 */
export async function ensureYear(env: Env, tree: Tree, p: Person, type: TypeRow, year: number, today = isoToday()): Promise<void> {
  if (!type.tracked) return;
  const joinYear = Number(p.joinedOn.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  if (year < joinYear || year > thisYear + 1) return;
  if (year > joinYear) await ensureYear(env, tree, p, type, year - 1, today);
  const policy = await policyFor(env, tree, type, p.entityId, p.category);
  const base = `${p.id}:${type.id}`;
  const first = year === joinYear ? Number(p.joinedOn.slice(5, 7)) : 1;
  if (policy.accrual === "yearly") {
    const days = year === joinYear ? toHalf((policy.days * (13 - first)) / 12) : policy.days;
    await once(env, { employeeId: p.id, typeId: type.id, year, kind: "accrual", days, note: year === joinYear && first > 1 ? `Entitlement for ${year}, from joining in month ${first}` : `Entitlement for ${year}`, requestId: null, entryKey: `acc:${base}:${year}` });
  } else {
    const last = year < thisYear ? 12 : year === thisYear ? Number(today.slice(5, 7)) : 0;
    for (let m = first; m <= last; m++) {
      const mm = String(m).padStart(2, "0");
      await once(env, { employeeId: p.id, typeId: type.id, year, kind: "accrual", days: round(policy.days / 12), note: `Entitlement for ${year}-${mm}`, requestId: null, entryKey: `acc:${base}:${year}-${mm}` });
    }
  }
  // Close the year before, once it is over.
  const prev = year - 1;
  if (prev >= joinYear && prev < thisYear) {
    const [closed] = await db(env).select({ id: leaveLedger.id }).from(leaveLedger).where(eq(leaveLedger.entryKey, `cout:${base}:${prev}`)).limit(1);
    if (!closed) {
      const left = Math.max(await yearSum(env, p.id, type.id, prev), 0);
      const carry = Math.min(left, policy.carryOverMax);
      await once(env, { employeeId: p.id, typeId: type.id, year: prev, kind: "carry_out", days: -carry, note: `Carried to ${year} (at most ${policy.carryOverMax})`, requestId: null, entryKey: `cout:${base}:${prev}` });
      if (left - carry > 0) await once(env, { employeeId: p.id, typeId: type.id, year: prev, kind: "expiry", days: -round(left - carry), note: `Unused at the end of ${prev}`, requestId: null, entryKey: `exp:${base}:${prev}` });
      if (carry > 0) await once(env, { employeeId: p.id, typeId: type.id, year, kind: "carry_in", days: carry, note: `From ${prev}`, requestId: null, entryKey: `cin:${base}:${year}` });
    }
  }
}

async function pendingDays(env: Env, employeeId: string, typeId: string, year: number, except = "") {
  const rows = await db(env)
    .select({ id: leaveRequests.id, days: leaveRequests.days })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, employeeId), eq(leaveRequests.typeId, typeId), eq(leaveRequests.year, year), eq(leaveRequests.status, "pending")));
  return round(rows.filter((r) => r.id !== except).reduce((s, r) => s + r.days, 0));
}

export async function balanceOf(env: Env, tree: Tree, p: Person, type: TypeRow, year: number, today = isoToday()): Promise<LeaveBalance> {
  await ensureYear(env, tree, p, type, year, today);
  const policy = await policyFor(env, tree, type, p.entityId, p.category);
  const rows = await db(env).select().from(leaveLedger).where(and(eq(leaveLedger.employeeId, p.id), eq(leaveLedger.typeId, type.id), eq(leaveLedger.year, year)));
  const sum = (kinds: LedgerRow["kind"][]) => round(rows.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + r.days, 0));
  const balance = sum(["accrual", "adjustment", "carry_in", "carry_out", "expiry", "taken", "returned"]);
  const pending = await pendingDays(env, p.id, type.id, year);
  return {
    typeId: type.id,
    typeName: type.name,
    year,
    entitlement: sum(["accrual"]),
    carriedIn: sum(["carry_in"]),
    adjustments: sum(["adjustment"]),
    taken: -sum(["taken", "returned"]),
    balance,
    pending,
    available: round(balance - pending),
    accrual: policy.accrual,
    carryOverMax: policy.carryOverMax,
  };
}

async function balancesOf(env: Env, tree: Tree, p: Person, year: number) {
  const types = (await allTypes(env)).filter((t) => t.tracked && t.active);
  const out: LeaveBalance[] = [];
  for (const t of types) out.push(await balanceOf(env, tree, p, t, year));
  return out;
}

/** Public holidays and the company's own days off, for a company, between two dates. */
export async function holidaysFor(env: Env, tree: Tree, entityId: string, from: string, to: string) {
  const chain = tree.chain(entityId).map((u) => u.id);
  const rows = await db(env)
    .select()
    .from(holidays)
    .where(and(gte(holidays.day, from), lte(holidays.day, to), chain.length ? or(isNull(holidays.entityId), inArray(holidays.entityId, chain)) : isNull(holidays.entityId)))
    .orderBy(asc(holidays.day));
  return rows;
}

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Days of leave from `start` to `end`: working days (no weekends or holidays) unless the type counts every day. */
export function countDays(start: string, end: string, opts: { startHalf?: boolean; endHalf?: boolean; countsWeekends?: boolean; holidays?: Set<string> } = {}): number {
  let n = 0;
  for (let d = start; d <= end; d = nextDay(d)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (!opts.countsWeekends && (dow === 0 || dow === 6 || opts.holidays?.has(d))) continue;
    let v = 1;
    if (d === start && opts.startHalf) v -= 0.5;
    if (d === end && opts.endHalf) v -= 0.5;
    n += Math.max(v, 0);
  }
  return n;
}

export async function namesOf(env: Env, emails: string[]) {
  const norms = [...new Set(emails.map(normaliseEmail))];
  if (!norms.length) return new Map<string, string>();
  const rows = await db(env).select({ emailNorm: users.emailNorm, name: users.name }).from(users).where(inArray(users.emailNorm, norms));
  return new Map(rows.map((r) => [r.emailNorm, r.name]));
}

/** The leave chain for this person and request, with who acts at each step. */
async function planSteps(env: Env, tree: Tree, p: Person, type: TypeRow, days: number) {
  const subject = p.email ?? "";
  const resolved = await resolveChain(env, tree, "leave", p.entityId, subject, { category: p.category, days, flags: type.paid ? [] : ["unpaid"], independentOffice: p.independent }, { orgUnitId: p.orgUnitId });
  if (!resolved) throw new InvoiceError("No approval chain is set for leave. Ask an HR admin to set one on the Organisation page.", 409);
  const me = p.emailNorm ?? "";
  const officers = (await resolveWho(env, tree, p.entityId, "role:hr_officer", subject)).filter((x) => normaliseEmail(x) !== me);
  const steps: LeaveStep[] = [];
  const problems: string[] = [];
  const at = savedAt();
  for (const st of resolved.steps) {
    if (st.kind === "initiate") {
      steps.push({ label: st.label, kind: st.kind, groups: [{ label: "Employee", people: subject ? [subject] : [], names: [p.name], insteadOf: null }], decisions: subject ? [{ by: subject, name: p.name, decision: "approve", note: "Asked for it", at }] : [], done: true });
      continue;
    }
    const groups = st.groups.map((g) => {
      const people = g.people.filter((x) => normaliseEmail(x) !== me);
      return people.length ? { label: g.label, people, names: [] as string[], insteadOf: null } : { label: "HR officer", people: officers, names: [] as string[], insteadOf: g.label };
    });
    for (const g of groups) if (!g.people.length) problems.push(`Nobody can act for "${g.insteadOf ?? g.label}" yet, and the company has no HR officer to stand in. Ask HR to fill the office or set your line manager.`);
    steps.push({ label: st.label, kind: st.kind, groups, decisions: [], done: false });
  }
  const names = await namesOf(env, steps.flatMap((s) => s.groups.flatMap((g) => g.people)));
  for (const s of steps) for (const g of s.groups) if (!g.names.length) g.names = g.people.map((x) => names.get(normaliseEmail(x)) || x);
  return { title: resolved.chain.title, steps, problems };
}

/** Work out a request: its days, the balance it would draw on, who decides it, and what stops it. */
async function work(env: Env, tree: Tree, p: Person, input: QuoteIn, except = "", recorded = false) {
  const type = await typeRow(env, input.typeId);
  const today = isoToday();
  const year = Number(input.startsOn.slice(0, 4));
  const problems: string[] = [];
  if (!type.active) problems.push(`${type.name} is not offered at the moment`);
  if (input.endsOn.slice(0, 4) !== input.startsOn.slice(0, 4)) problems.push("Leave that runs into the new year is asked for in two parts, one for each year");
  if (!recorded && year < Number(today.slice(0, 4))) problems.push("Leave in an earlier year can't be asked for now. Ask HR to record it.");
  if (year > Number(today.slice(0, 4)) + 1) problems.push("Leave can be asked for this year and next year only");
  if (input.startsOn < p.joinedOn) problems.push(`That is before ${recorded ? `${p.name} joined` : "you joined"} (${p.joinedOn})`);
  const hols = await holidaysFor(env, tree, p.entityId, input.startsOn, input.endsOn);
  const days = countDays(input.startsOn, input.endsOn, { startHalf: input.startHalf, endHalf: input.endHalf, countsWeekends: type.countsWeekends, holidays: new Set(hols.map((h) => h.day)) });
  if (days <= 0) problems.push("Those dates come to no working days");
  let balance: LeaveBalance | null = null;
  if (type.tracked && !problems.length) {
    balance = await balanceOf(env, tree, p, type, year, today);
    const pending = await pendingDays(env, p.id, type.id, year, except);
    const available = round(balance.balance - pending);
    balance = { ...balance, pending, available };
    if (days > available) problems.push(`That is ${days} day${days === 1 ? "" : "s"} of ${type.name.toLowerCase()}, and ${available} ${available === 1 ? "is" : "are"} available for ${year}`);
  } else if (!type.tracked && type.days > 0 && days > type.days) {
    problems.push(`${type.name} is at most ${type.days} days at a time`);
  }
  const overlaps = await db(env)
    .select({ id: leaveRequests.id, startsOn: leaveRequests.startsOn, endsOn: leaveRequests.endsOn })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, p.id), inArray(leaveRequests.status, ["pending", "approved"]), lte(leaveRequests.startsOn, input.endsOn), gte(leaveRequests.endsOn, input.startsOn)));
  const clash = overlaps.find((o) => o.id !== except);
  if (clash) problems.push(`${recorded ? `${p.name} already has` : "You already have"} leave from ${clash.startsOn} to ${clash.endsOn}`);
  const plan = recorded ? { title: "Recorded by HR", steps: [] as LeaveStep[], problems: [] as string[] } : await planSteps(env, tree, p, type, days);
  problems.push(...plan.problems);
  return { type, year, days, hols, balance, plan, problems };
}

async function selfPerson(env: Env, tree: Tree, email: string) {
  const { record } = await myRecord(env, tree, email);
  if (!record) throw new InvoiceError("HR has not added your staff record yet, so leave can't be asked for", 404);
  return personOf(env, tree, record.id);
}

export async function quoteLeave(env: Env, tree: Tree, email: string, input: QuoteIn): Promise<LeaveQuote> {
  const p = await selfPerson(env, tree, email);
  const w = await work(env, tree, p, input);
  return {
    days: w.days,
    holidays: w.hols.map((h) => ({ day: h.day, name: h.name })),
    balance: w.balance,
    steps: w.plan.steps.filter((s) => s.kind !== "initiate").map((s) => ({ label: s.label, names: s.groups.flatMap((g) => g.names) })),
    chainTitle: w.plan.title,
    problems: w.problems,
  };
}

/** Employee names and companies, for showing requests. */
async function whoAre(env: Env, tree: Tree, ids: string[]) {
  const out = new Map<string, { name: string; entityId: string; entityName: string; emailNorm: string | null }>();
  if (!ids.length) return out;
  const [people, jobs] = await Promise.all([db(env).select().from(employees).where(inArray(employees.id, ids)), db(env).select().from(employment).where(inArray(employment.employeeId, ids))]);
  for (const p of people) {
    const cur = currentOf(jobs.filter((j) => j.employeeId === p.id));
    out.set(p.id, { name: displayName(p), entityId: cur?.entityId ?? "", entityName: cur ? (tree.byId.get(cur.entityId)?.name ?? cur.entityId) : "", emailNorm: p.emailNorm });
  }
  return out;
}

function parseSteps(raw: string): LeaveStep[] {
  try {
    return JSON.parse(raw) as LeaveStep[];
  } catch {
    return [];
  }
}

/** The managers this person stands in for today as their acting manager (sign-in, normalised). */
async function coverOf(env: Env, email: string) {
  const me = normaliseEmail(email);
  const out = new Set<string>();
  for (const [manager, acting] of await actingOn(env)) if (acting.norm === me) out.add(manager);
  return out;
}

/** Who decided for a group: the person, or the manager an acting manager stood in for. */
const decidedFor = (g: LeaveStep["groups"][number], d: LeaveStep["decisions"][number]) => g.people.some((x) => normaliseEmail(x) === normaliseEmail(d.for ?? d.by));

/** The groups on the waiting step this person may still decide for, themselves or in the place of a manager they cover. */
function myGroups(row: RequestRow, steps: LeaveStep[], email: string, covers: Set<string> = new Set()) {
  if (row.status !== "pending" || row.step === null) return [];
  const st = steps[row.step];
  if (!st) return [];
  const me = normaliseEmail(email);
  if (normaliseEmail(row.requestedBy) === me) return [];
  return st.groups.filter((g) => {
    if (!g.people.some((x) => normaliseEmail(x) === me || covers.has(normaliseEmail(x)))) return false;
    if (st.kind !== "dual") return true;
    return !st.decisions.some((d) => d.decision === "approve" && decidedFor(g, d));
  });
}

async function requestsOut(env: Env, tree: Tree, rows: RequestRow[], email: string): Promise<LeaveRequest[]> {
  const who = await whoAre(env, tree, [...new Set(rows.map((r) => r.employeeId))]);
  const types = new Map((await allTypes(env)).map((t) => [t.id, t]));
  const access = await hrAccess(env, tree, email);
  const covers = await coverOf(env, email);
  const me = normaliseEmail(email);
  const today = isoToday();
  return rows.map((r) => {
    const steps = parseSteps(r.steps);
    const w = who.get(r.employeeId);
    const t = types.get(r.typeId);
    const mine = normaliseEmail(r.requestedBy) === me;
    const keeper = Boolean(w && keeps(access, w.entityId)) && w?.emailNorm !== me;
    return {
      id: r.id,
      employeeId: r.employeeId,
      employeeName: w?.name ?? r.employeeId,
      entityName: w?.entityName ?? "",
      typeId: r.typeId,
      typeName: t?.name ?? r.typeId,
      paid: t?.paid ?? true,
      needsDocument: t?.needsDocument ?? false,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      startHalf: r.startHalf,
      endHalf: r.endHalf,
      days: r.days,
      note: r.note,
      covering: r.covering,
      status: r.status,
      chainTitle: r.chainTitle,
      steps,
      step: r.step,
      requestedBy: r.requestedBy,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      can: { decide: myGroups(r, steps, email, covers).length > 0, withdraw: mine && r.status === "pending", cancel: r.status === "approved" && r.startsOn > today && (mine || keeper) },
    };
  });
}

async function requestRow(env: Env, id: string) {
  const [row] = await db(env).select().from(leaveRequests).where(eq(leaveRequests.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such leave request", 404);
  return row;
}

const span = (r: { startsOn: string; endsOn: string }) => (r.startsOn === r.endsOn ? r.startsOn : `${r.startsOn} to ${r.endsOn}`);

async function tellStep(env: Env, row: RequestRow, steps: LeaveStep[], name: string, typeName: string, entityId: string) {
  if (row.step === null) return;
  const st = steps[row.step];
  const acting = await actingOn(env);
  const people = st.groups.flatMap((g) => g.people);
  const covering = people.map((x) => acting.get(normaliseEmail(x))?.email).filter((x): x is string => Boolean(x));
  await notify(env, [...new Set([...people, ...covering])], { unitId: entityId, kind: "hr", recordId: row.id, title: `${name} asked for ${row.days} day${row.days === 1 ? "" : "s"} of ${typeName.toLowerCase()}`, body: `${span(row)}. Waiting for you: ${st.label}.`, link: APPROVALS });
}

export async function askLeave(env: Env, tree: Tree, email: string, input: RequestIn) {
  const p = await selfPerson(env, tree, email);
  const w = await work(env, tree, p, input);
  if (w.problems.length) throw new InvoiceError(w.problems[0], 409);
  const step = w.plan.steps.findIndex((s) => !s.done);
  const row: RequestRow = {
    id: crypto.randomUUID(),
    employeeId: p.id,
    typeId: w.type.id,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    startHalf: input.startHalf,
    endHalf: input.endHalf,
    days: w.days,
    year: w.year,
    note: input.note,
    covering: input.covering,
    status: step < 0 ? "approved" : "pending",
    chainTitle: w.plan.title,
    steps: JSON.stringify(w.plan.steps),
    step: step < 0 ? null : step,
    requestedBy: email,
    createdAt: savedAt(),
    decidedAt: null,
    decisionNote: "",
  };
  await db(env).insert(leaveRequests).values(row);
  if (step < 0) await takeDays(env, row, email);
  else await tellStep(env, row, w.plan.steps, p.name, w.type.name, p.entityId);
  return { request: (await requestsOut(env, tree, [row], email))[0], person: p };
}

/** HR records leave for someone they keep records for: filed as approved, and the days come off the balance. */
export async function recordLeave(env: Env, tree: Tree, email: string, employeeId: string, input: RecordIn) {
  const p = await personOf(env, tree, employeeId);
  if (!keeps(await hrAccess(env, tree, email), p.entityId)) throw new InvoiceError("Recording leave needs the HR officer or HR admin role where the person works", 403);
  if (p.emailNorm && p.emailNorm === normaliseEmail(email)) throw new InvoiceError("Ask for your own leave from My leave, so it goes to your approvers", 403);
  const w = await work(env, tree, p, input, "", true);
  if (w.problems.length) throw new InvoiceError(w.problems[0], 409);
  const names = await namesOf(env, [email]);
  const name = names.get(normaliseEmail(email)) || email;
  const at = savedAt();
  const steps: LeaveStep[] = [{ label: "Recorded by HR", kind: "review", groups: [{ label: "HR officer", people: [email], names: [name], insteadOf: null }], decisions: [{ by: email, name, decision: "approve", note: input.note || "", at }], done: true }];
  const row: RequestRow = {
    id: crypto.randomUUID(),
    employeeId: p.id,
    typeId: w.type.id,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    startHalf: input.startHalf,
    endHalf: input.endHalf,
    days: w.days,
    year: w.year,
    note: input.note,
    covering: "",
    status: "approved",
    chainTitle: "Recorded by HR",
    steps: JSON.stringify(steps),
    step: null,
    requestedBy: email,
    createdAt: at,
    decidedAt: nowIso(),
    decisionNote: input.note || "",
  };
  await db(env).insert(leaveRequests).values(row);
  await takeDays(env, row, email);
  if (p.email) await notify(env, [p.email], { unitId: p.entityId, kind: "hr", recordId: row.id, title: `HR recorded ${w.days} day${w.days === 1 ? "" : "s"} of ${w.type.name.toLowerCase()} for you`, body: span(row), link: MINE }, email);
  return { request: (await requestsOut(env, tree, [row], email))[0], person: p, type: w.type };
}

async function takeDays(env: Env, row: RequestRow, by: string) {
  await once(env, { employeeId: row.employeeId, typeId: row.typeId, year: row.year, kind: "taken", days: -row.days, note: span(row), requestId: row.id, entryKey: `taken:${row.id}`, createdBy: by });
}

export async function decideLeave(env: Env, tree: Tree, email: string, id: string, input: DecideIn) {
  const row = await requestRow(env, id);
  if (row.status !== "pending") throw new InvoiceError(`That request is already ${row.status}`, 409);
  const steps = parseSteps(row.steps);
  if (normaliseEmail(row.requestedBy) === normaliseEmail(email)) throw new InvoiceError("Nobody decides their own leave", 403);
  const covers = await coverOf(env, email);
  const groups = myGroups(row, steps, email, covers);
  if (!groups.length) throw new InvoiceError(`This request is waiting for ${steps[row.step ?? 0]?.groups.map((g) => g.names.join(" or ")).join(" and ") || "someone else"}, not you`, 403);
  const p = await personOf(env, tree, row.employeeId);
  const type = await typeRow(env, row.typeId);
  const me = normaliseEmail(email);
  // Deciding in a covered manager's place, unless they are in the group in their own right.
  const forWhom = groups.some((g) => g.people.some((x) => normaliseEmail(x) === me)) ? undefined : groups.flatMap((g) => g.people).find((x) => covers.has(normaliseEmail(x)));
  const names = await namesOf(env, [email, ...(forWhom ? [forWhom] : [])]);
  const st = steps[row.step!];
  const myName = names.get(me) || email;
  st.decisions.push({ by: email, name: forWhom ? `${myName}, acting for ${names.get(normaliseEmail(forWhom)) || forWhom}` : myName, decision: input.decision, note: input.note, at: savedAt(), ...(forWhom ? { for: forWhom } : {}) });
  const now = nowIso();
  let next: RequestRow;
  if (input.decision === "decline") {
    next = { ...row, status: "declined", step: null, decidedAt: now, decisionNote: input.note, steps: JSON.stringify(steps) };
  } else {
    const approvedBy = (g: LeaveStep["groups"][number]) => st.decisions.some((d) => d.decision === "approve" && decidedFor(g, d));
    st.done = st.kind === "dual" ? st.groups.every(approvedBy) : true;
    const after = st.done ? steps.findIndex((s, i) => i > row.step! && !s.done) : row.step!;
    next = after < 0 ? { ...row, status: "approved", step: null, decidedAt: now, decisionNote: input.note, steps: JSON.stringify(steps) } : { ...row, step: after, steps: JSON.stringify(steps) };
  }
  // Only if still waiting at the same step, so two people deciding at once can't both move it.
  const changed = await db(env)
    .update(leaveRequests)
    .set({ status: next.status, step: next.step, steps: next.steps, decidedAt: next.decidedAt, decisionNote: next.decisionNote })
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.status, "pending"), eq(leaveRequests.step, row.step!)))
    .returning({ id: leaveRequests.id });
  if (!changed.length) throw new InvoiceError("Someone else decided this a moment ago. Look again.", 409);
  if (next.status === "approved") {
    await takeDays(env, next, email);
    await notify(env, [row.requestedBy], { unitId: p.entityId, kind: "hr", recordId: id, title: `Your ${type.name.toLowerCase()} is approved`, body: `${span(row)}, ${row.days} day${row.days === 1 ? "" : "s"}.`, link: MINE }, email);
  } else if (next.status === "declined") {
    await notify(env, [row.requestedBy], { unitId: p.entityId, kind: "hr", recordId: id, title: `Your ${type.name.toLowerCase()} was declined`, body: input.note, link: MINE }, email);
  } else if (next.step !== row.step) {
    await tellStep(env, next, steps, p.name, type.name, p.entityId);
  }
  return { request: (await requestsOut(env, tree, [next], email))[0], person: p, type };
}

export async function withdrawLeave(env: Env, tree: Tree, email: string, id: string) {
  const row = await requestRow(env, id);
  if (normaliseEmail(row.requestedBy) !== normaliseEmail(email)) throw new InvoiceError("There is no such request of yours", 404);
  if (row.status !== "pending") throw new InvoiceError("Only a request still waiting can be withdrawn; approved leave is cancelled instead", 409);
  const next = { ...row, status: "withdrawn" as const, step: null, decidedAt: nowIso() };
  await db(env).update(leaveRequests).set({ status: next.status, step: null, decidedAt: next.decidedAt }).where(eq(leaveRequests.id, id));
  return (await requestsOut(env, tree, [next], email))[0];
}

/** Cancel approved leave that has not started: the person, or HR where they work. The days come back. */
export async function cancelLeave(env: Env, tree: Tree, email: string, id: string) {
  const row = await requestRow(env, id);
  const [view] = await requestsOut(env, tree, [row], email);
  if (!view.can.cancel) {
    if (row.status !== "approved") throw new InvoiceError("Only approved leave can be cancelled", 409);
    if (row.startsOn <= isoToday()) throw new InvoiceError("This leave has started. Ask HR to correct the balance with an adjustment.", 409);
    throw new InvoiceError("Only the person or HR where they work can cancel this leave", 403);
  }
  const next = { ...row, status: "cancelled" as const, decidedAt: nowIso() };
  await db(env).update(leaveRequests).set({ status: "cancelled", decidedAt: next.decidedAt }).where(eq(leaveRequests.id, id));
  await once(env, { employeeId: row.employeeId, typeId: row.typeId, year: row.year, kind: "returned", days: row.days, note: `Cancelled: ${span(row)}`, requestId: row.id, entryKey: `returned:${row.id}`, createdBy: email });
  if (normaliseEmail(row.requestedBy) !== normaliseEmail(email)) {
    await notify(env, [row.requestedBy], { unitId: null, kind: "hr", recordId: id, title: "HR cancelled your leave", body: `${span(row)}. The days are back in your balance.`, link: MINE }, email);
  }
  return { request: (await requestsOut(env, tree, [next], email))[0], person: await personOf(env, tree, row.employeeId) };
}

export async function myLeave(env: Env, tree: Tree, email: string, year = Number(isoToday().slice(0, 4))) {
  const types = (await allTypes(env)).filter((t) => t.active).map(typeOut);
  const { record } = await myRecord(env, tree, email);
  if (!record || !record.current) return { employeeId: record?.id ?? null, year, types, balances: [], requests: [] };
  const p = await personOf(env, tree, record.id);
  const rows = await db(env).select().from(leaveRequests).where(eq(leaveRequests.employeeId, p.id)).orderBy(desc(leaveRequests.startsOn)).limit(50);
  return { employeeId: p.id, year, types, balances: await balancesOf(env, tree, p, year), requests: await requestsOut(env, tree, rows, email) };
}

/** Requests waiting for this person, and the ones they decided lately. */
export async function leaveApprovals(env: Env, tree: Tree, email: string) {
  const pending = await db(env).select().from(leaveRequests).where(eq(leaveRequests.status, "pending")).orderBy(asc(leaveRequests.startsOn));
  const covers = await coverOf(env, email);
  const waiting = pending.filter((r) => myGroups(r, parseSteps(r.steps), email, covers).length > 0);
  const me = normaliseEmail(email);
  const decided = await db(env).select().from(leaveRequests).where(inArray(leaveRequests.status, ["approved", "declined", "pending"])).orderBy(desc(leaveRequests.createdAt)).limit(300);
  const recent = decided.filter((r) => parseSteps(r.steps).some((s) => s.kind !== "initiate" && s.decisions.some((d) => normaliseEmail(d.by) === me))).slice(0, 20);
  return { waiting: await requestsOut(env, tree, waiting, email), recent: await requestsOut(env, tree, recent, email) };
}

/** Whose leave this person may see: their own, their reports', and everyone where they keep HR records. */
async function visibleStaff(env: Env, tree: Tree, email: string) {
  const access = await hrAccess(env, tree, email);
  const [people, jobs] = await Promise.all([db(env).select().from(employees).where(eq(employees.status, "active")), db(env).select().from(employment)]);
  const reports = new Set((await reportsOf(env, email)).map((r) => normaliseEmail(r.email)));
  const me = normaliseEmail(email);
  const out = new Map<string, string>();
  for (const p of people) {
    const cur = currentOf(jobs.filter((j) => j.employeeId === p.id));
    if (!cur) continue;
    if (p.emailNorm === me || (p.emailNorm && reports.has(p.emailNorm)) || keeps(access, cur.entityId)) out.set(p.id, displayName(p));
  }
  return out;
}

export async function leaveCalendar(env: Env, tree: Tree, email: string, month: string) {
  // "YYYY-MM" is one month; "YYYY" is the whole year, for the year view.
  if (!/^\d{4}(-\d{2})?$/.test(month)) month = isoToday().slice(0, 7);
  const whole = month.length === 4;
  const from = whole ? `${month}-01-01` : `${month}-01`;
  const to = whole ? `${month}-12-31` : new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const staff = await visibleStaff(env, tree, email);
  const ids = [...staff.keys()];
  const rows = ids.length
    ? await db(env)
        .select()
        .from(leaveRequests)
        .where(and(inArray(leaveRequests.employeeId, ids), inArray(leaveRequests.status, ["pending", "approved"]), lte(leaveRequests.startsOn, to), gte(leaveRequests.endsOn, from)))
        .orderBy(asc(leaveRequests.startsOn))
    : [];
  const types = new Map((await allTypes(env)).map((t) => [t.id, t.name]));
  const { record } = await myRecord(env, tree, email);
  const hols = record?.current ? await holidaysFor(env, tree, record.current.entityId, from, to) : await db(env).select().from(holidays).where(and(gte(holidays.day, from), lte(holidays.day, to), isNull(holidays.entityId))).orderBy(asc(holidays.day));
  return {
    month,
    holidays: hols.map((h) => ({ day: h.day, name: h.name })),
    absences: rows.map((r) => ({ requestId: r.id, employeeId: r.employeeId, employeeName: staff.get(r.employeeId) ?? r.employeeId, typeName: types.get(r.typeId) ?? r.typeId, startsOn: r.startsOn, endsOn: r.endsOn, status: r.status as "pending" | "approved" })),
  };
}

/** One employee's balances, ledger and requests, for the person, their managers and HR. */
export async function personLeave(env: Env, tree: Tree, email: string, employeeId: string, year = Number(isoToday().slice(0, 4))): Promise<PersonLeave> {
  const record = await employeeRecord(env, tree, email, employeeId);
  const self = record.email !== null && normaliseEmail(record.email) === normaliseEmail(email);
  const types = (await allTypes(env)).filter((t) => t.active).map(typeOut);
  if (!record.current) return { year, types, balances: [], ledger: [], requests: [], can: { adjust: false } };
  const p = await personOf(env, tree, employeeId);
  const balances = await balancesOf(env, tree, p, year);
  const ledger = await db(env).select().from(leaveLedger).where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.year, year))).orderBy(desc(leaveLedger.createdAt));
  const rows = await db(env).select().from(leaveRequests).where(eq(leaveRequests.employeeId, employeeId)).orderBy(desc(leaveRequests.startsOn)).limit(50);
  return {
    year,
    types,
    balances,
    ledger: ledger.map((l): LedgerEntry => ({ id: l.id, typeId: l.typeId, year: l.year, kind: l.kind, days: l.days, note: l.note, requestId: l.requestId, createdBy: l.createdBy, createdAt: l.createdAt })),
    requests: await requestsOut(env, tree, rows, email),
    can: { adjust: record.can.edit && !self },
  };
}

export async function adjustLeave(env: Env, tree: Tree, email: string, employeeId: string, input: AdjustIn) {
  const record = await employeeRecord(env, tree, email, employeeId);
  const self = record.email !== null && normaliseEmail(record.email) === normaliseEmail(email);
  if (!record.can.edit) throw new InvoiceError("Adjusting leave needs the HR officer or HR admin role where the person works", 403);
  if (self) throw new InvoiceError("Someone else in HR must adjust your own leave", 403);
  const type = await typeRow(env, input.typeId);
  if (!type.tracked) throw new InvoiceError(`${type.name} has no balance to adjust`);
  const p = await personOf(env, tree, employeeId);
  await ensureYear(env, tree, p, type, input.year);
  await db(env).insert(leaveLedger).values({ id: crypto.randomUUID(), employeeId, typeId: type.id, year: input.year, kind: "adjustment", days: input.days, note: input.note, requestId: null, entryKey: null, createdBy: email, createdAt: savedAt() });
  return { leave: await personLeave(env, tree, email, employeeId, input.year), record, type };
}

// Settings: leave types, policies and holidays.

export async function adminScope(env: Env, tree: Tree, email: string) {
  const access = await hrAccess(env, tree, email);
  const root = [...tree.byId.values()].find((u) => !u.parentId);
  return { access, groupAdmin: Boolean(root && access.get(root.id) === "admin"), isAdmin: (entityId: string | null) => (entityId === null ? Boolean(root && access.get(root.id) === "admin") : access.get(entityId) === "admin") };
}

export const entityName = (tree: Tree, id: string | null) => (id ? (tree.byId.get(id)?.name ?? id) : "Whole group");

function policyOut(tree: Tree, r: typeof leavePolicies.$inferSelect): LeavePolicy {
  return { id: r.id, typeId: r.typeId, entityId: r.entityId, entityName: entityName(tree, r.entityId), category: r.category as LeavePolicy["category"], days: r.days, accrual: r.accrual, carryOverMax: r.carryOverMax, updatedBy: r.updatedBy, updatedAt: r.updatedAt };
}

function holidayOut(tree: Tree, h: typeof holidays.$inferSelect): Holiday {
  return { id: h.id, day: h.day, name: h.name, entityId: h.entityId, entityName: entityName(tree, h.entityId) };
}

export async function leaveSettings(env: Env, tree: Tree, email: string, year = Number(isoToday().slice(0, 4))): Promise<LeaveSettings> {
  const s = await adminScope(env, tree, email);
  if (![...s.access.values()].some((r) => r === "officer" || r === "admin")) throw new InvoiceError("Leave settings are for HR officers and admins", 403);
  const [types, policies, hols] = await Promise.all([
    allTypes(env),
    db(env).select().from(leavePolicies),
    db(env).select().from(holidays).where(and(gte(holidays.day, `${year}-01-01`), lte(holidays.day, `${year}-12-31`))).orderBy(asc(holidays.day)),
  ]);
  return {
    types: types.map(typeOut),
    policies: policies.map((p) => policyOut(tree, p)).sort((a, b) => a.typeId.localeCompare(b.typeId) || a.entityName.localeCompare(b.entityName)),
    holidays: hols.filter((h) => h.entityId === null || s.access.has(h.entityId)).map((h) => holidayOut(tree, h)),
    year,
    adminUnits: [...tree.byId.values()].filter((u) => s.access.get(u.id) === "admin").map((u) => ({ id: u.id, name: u.name })),
    groupAdmin: s.groupAdmin,
  };
}

export async function editType(env: Env, tree: Tree, email: string, id: string, input: TypeIn) {
  const s = await adminScope(env, tree, email);
  if (!s.groupAdmin) throw new InvoiceError("Leave types are set by an HR admin for the whole group", 403);
  await typeRow(env, id);
  await db(env).update(leaveTypes).set({ ...input, updatedBy: email, updatedAt: nowIso() }).where(eq(leaveTypes.id, id));
  return typeOut(await typeRow(env, id));
}

async function checkPolicy(env: Env, tree: Tree, email: string, input: PolicyIn, except = "") {
  const s = await adminScope(env, tree, email);
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("That company does not exist");
  if (!s.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? `Setting leave for ${entityName(tree, input.entityId)} needs the HR admin role there` : "A group-wide policy needs the HR admin role on the group", 403);
  const type = await typeRow(env, input.typeId);
  if (!type.tracked) throw new InvoiceError(`Policies set yearly entitlements, and ${type.name.toLowerCase()} has no balance. Change its days on the leave type instead.`);
  const same = (await db(env).select().from(leavePolicies).where(eq(leavePolicies.typeId, input.typeId))).find((p) => p.id !== except && p.entityId === input.entityId && p.category === input.category);
  if (same) throw new InvoiceError("There is already a policy for that leave, company and category. Change that one.", 409);
}

export async function addPolicy(env: Env, tree: Tree, email: string, input: PolicyIn) {
  await checkPolicy(env, tree, email, input);
  const row = { id: crypto.randomUUID(), ...input, updatedBy: email, updatedAt: nowIso() };
  await db(env).insert(leavePolicies).values(row);
  return policyOut(tree, row);
}

export async function editPolicy(env: Env, tree: Tree, email: string, id: string, input: PolicyIn) {
  const [old] = await db(env).select().from(leavePolicies).where(eq(leavePolicies.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such policy", 404);
  const s = await adminScope(env, tree, email);
  if (!s.isAdmin(old.entityId)) throw new InvoiceError("Changing this policy needs the HR admin role where it applies", 403);
  await checkPolicy(env, tree, email, input, id);
  const row = { ...old, ...input, updatedBy: email, updatedAt: nowIso() };
  await db(env).update(leavePolicies).set(row).where(eq(leavePolicies.id, id));
  return policyOut(tree, row);
}

export async function removePolicy(env: Env, tree: Tree, email: string, id: string) {
  const [old] = await db(env).select().from(leavePolicies).where(eq(leavePolicies.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such policy", 404);
  if (!(await adminScope(env, tree, email)).isAdmin(old.entityId)) throw new InvoiceError("Removing this policy needs the HR admin role where it applies", 403);
  await db(env).delete(leavePolicies).where(eq(leavePolicies.id, id));
  return policyOut(tree, old);
}

export async function addHoliday(env: Env, tree: Tree, email: string, input: HolidayIn) {
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("That company does not exist");
  if (!(await adminScope(env, tree, email)).isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? "A company day off needs the HR admin role there" : "Public holidays are set by an HR admin for the whole group", 403);
  const clash = (await db(env).select().from(holidays).where(eq(holidays.day, input.day))).find((h) => h.entityId === input.entityId);
  if (clash) throw new InvoiceError(`${input.day} is already ${clash.name}`, 409);
  const row = { id: crypto.randomUUID(), ...input, createdBy: email, createdAt: nowIso() };
  await db(env).insert(holidays).values(row);
  return holidayOut(tree, row);
}

export async function removeHoliday(env: Env, tree: Tree, email: string, id: string) {
  const [old] = await db(env).select().from(holidays).where(eq(holidays.id, id)).limit(1);
  if (!old) throw new InvoiceError("There is no such holiday", 404);
  if (!(await adminScope(env, tree, email)).isAdmin(old.entityId)) throw new InvoiceError("Removing this needs the HR admin role where it applies", 403);
  await db(env).delete(holidays).where(eq(holidays.id, id));
  return holidayOut(tree, old);
}

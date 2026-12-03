// Centra HR, step 6: performance reviews, probation reviews and goals (docs/HR-FRAMEWORK.md,
// 0.17 step 6).
//
// A review cycle gives everyone in a company who has a line manager a review: their own view
// first, then their manager's with a rating, then their acknowledgement. Probation reviews at 30,
// 60 and 90 days from joining start with the line manager, who recommends confirming, extending or
// ending the appointment; the 90-day recommendation goes through the "Probation" chain, and an
// approved confirmation marks the contract's probation as confirmed.
import type { Goal, MyReviews, PerformanceBoard, Review, ReviewCycle } from "@finance-desk/contracts";
import { RECOMMENDATION_LABEL, REVIEW_KIND_LABEL } from "@finance-desk/contracts";
import { addDays, InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, gt, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { contracts, employees, goals, hrFlows, reportingLines, reviewCycles, reviews } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { onFlow, startFlow } from "./flow";
import { adminScope, entityName, namesOf } from "./leave";
import { subjectOf, subjectsFor, type Subject } from "./lifecycle";
import { hrAccess, keeps, lineManagerOf, manages } from "./people";

type CycleIn = z.output<typeof import("@finance-desk/contracts").NewCycle>;
type ProbationIn = z.output<typeof import("@finance-desk/contracts").StartProbationReviews>;
type SelfIn = z.output<typeof import("@finance-desk/contracts").SelfReview>;
type ManagerIn = z.output<typeof import("@finance-desk/contracts").ManagerReview>;
type AckIn = z.output<typeof import("@finance-desk/contracts").AcknowledgeReview>;
type GoalIn = z.output<typeof import("@finance-desk/contracts").GoalInput>;
type ReviewRow = typeof reviews.$inferSelect;
type CycleRow = typeof reviewCycles.$inferSelect;
type GoalRow = typeof goals.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const LINK = "next/hr/reviews";
const isProbation = (k: ReviewRow["kind"]) => k.startsWith("probation");
const isSelf = (s: Subject, email: string) => s.emailNorm === normaliseEmail(email);

async function reviewsOut(env: Env, tree: Tree, email: string, rows: ReviewRow[]): Promise<Review[]> {
  if (!rows.length) return [];
  const me = normaliseEmail(email);
  const access = await hrAccess(env, tree, email);
  const subjects = await subjectsFor(env, [...new Set(rows.map((r) => r.employeeId))]);
  const cycleIds = [...new Set(rows.map((r) => r.cycleId).filter((x): x is string => Boolean(x)))];
  const flowIds = rows.map((r) => r.flowId).filter((x): x is string => Boolean(x));
  const [cycles, flows, names] = await Promise.all([
    cycleIds.length ? db(env).select({ id: reviewCycles.id, title: reviewCycles.title }).from(reviewCycles).where(inArray(reviewCycles.id, cycleIds)) : [],
    flowIds.length ? db(env).select({ id: hrFlows.id, status: hrFlows.status }).from(hrFlows).where(inArray(hrFlows.id, flowIds)) : [],
    namesOf(env, rows.map((r) => r.reviewer)),
  ]);
  return rows.flatMap((r) => {
    const s = subjects.get(r.employeeId);
    if (!s) return [];
    const self = s.emailNorm === me;
    const reviewer = normaliseEmail(r.reviewer) === me;
    return [
      {
        id: r.id,
        kind: r.kind,
        cycleId: r.cycleId,
        cycleTitle: cycles.find((c) => c.id === r.cycleId)?.title ?? null,
        employeeId: r.employeeId,
        employeeName: s.name,
        entityName: tree.byId.get(s.entityId)?.name ?? s.entityId,
        reviewer: r.reviewer,
        reviewerName: names.get(normaliseEmail(r.reviewer)) || r.reviewer,
        status: r.status,
        dueOn: r.dueOn,
        selfComments: r.selfComments,
        selfRating: r.selfRating,
        // The reviewer's part is shown to the employee once it is handed to them.
        managerComments: self && r.status === "manager" ? "" : r.managerComments,
        rating: self && r.status === "manager" ? null : r.rating,
        recommendation: self && r.status === "manager" ? null : r.recommendation,
        employeeComment: r.employeeComment,
        selfAt: r.selfAt,
        managerAt: r.managerAt,
        acknowledgedAt: r.acknowledgedAt,
        flowId: r.flowId,
        flowStatus: flows.find((f) => f.id === r.flowId)?.status ?? null,
        can: {
          self: self && r.status === "self",
          manager: reviewer && !self && r.status === "manager",
          acknowledge: self && r.status === "acknowledge",
          cancel: keeps(access, s.entityId) && !self && (r.status === "self" || r.status === "manager" || r.status === "acknowledge"),
        },
      },
    ];
  });
}

async function myEmployeeId(env: Env, email: string) {
  const [row] = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.emailNorm, normaliseEmail(email))).limit(1);
  return row?.id ?? null;
}

/** The people this person manages today on the operational line, with their staff IDs. */
async function teamOf(env: Env, email: string, today = isoToday()) {
  const lines = await db(env)
    .select({ emailNorm: reportingLines.emailNorm })
    .from(reportingLines)
    .where(and(eq(reportingLines.managerNorm, normaliseEmail(email)), lte(reportingLines.startsOn, today), or(isNull(reportingLines.endsOn), gt(reportingLines.endsOn, today))));
  if (!lines.length) return [];
  const people = await db(env).select({ id: employees.id }).from(employees).where(and(inArray(employees.emailNorm, lines.map((l) => l.emailNorm)), eq(employees.status, "active")));
  const subjects = await subjectsFor(env, people.map((p) => p.id));
  return [...subjects.values()].map((s) => ({ id: s.id, name: s.name }));
}

async function goalsOut(env: Env, tree: Tree, email: string, rows: GoalRow[]): Promise<Goal[]> {
  if (!rows.length) return [];
  const subjects = await subjectsFor(env, [...new Set(rows.map((r) => r.employeeId))]);
  const out: Goal[] = [];
  const allowed = new Map<string, boolean>();
  for (const r of rows) {
    const s = subjects.get(r.employeeId);
    if (!s) continue;
    if (!allowed.has(s.id)) allowed.set(s.id, await mayEditGoals(env, tree, email, s));
    out.push({ id: r.id, employeeId: r.employeeId, employeeName: s.name, cycleId: r.cycleId, title: r.title, detail: r.detail, weight: r.weight, dueOn: r.dueOn, status: r.status, progress: r.progress, createdBy: r.createdBy, updatedAt: r.updatedAt, can: { edit: allowed.get(s.id)! } });
  }
  return out;
}

async function mayEditGoals(env: Env, tree: Tree, email: string, s: Subject) {
  if (isSelf(s, email)) return true;
  if (await manages(env, email, s.emailNorm)) return true;
  return keeps(await hrAccess(env, tree, email), s.entityId);
}

/** This person's own reviews and goals, the reviews they are to write, and their team's goals. */
export async function myReviews(env: Env, tree: Tree, email: string): Promise<MyReviews> {
  const employeeId = await myEmployeeId(env, email);
  const team = await teamOf(env, email);
  const [mine, toReview, goalRows] = await Promise.all([
    employeeId ? db(env).select().from(reviews).where(and(eq(reviews.employeeId, employeeId), ne(reviews.status, "cancelled"))).orderBy(desc(reviews.dueOn)) : [],
    db(env).select().from(reviews).where(inArray(reviews.status, ["self", "manager", "acknowledge"])).orderBy(reviews.dueOn).limit(1000),
    db(env).select().from(goals).where(inArray(goals.employeeId, [...(employeeId ? [employeeId] : []), ...team.map((t) => t.id), "-"])).orderBy(desc(goals.createdAt)),
  ]);
  const me = normaliseEmail(email);
  const forMe = toReview.filter((r) => normaliseEmail(r.reviewer) === me);
  return { mine: await reviewsOut(env, tree, email, mine), toReview: await reviewsOut(env, tree, email, forMe), goals: await goalsOut(env, tree, email, goalRows), team, employeeId };
}

async function cycleOut(env: Env, tree: Tree, c: CycleRow, canClose: boolean): Promise<ReviewCycle> {
  const rows = await db(env).select({ status: reviews.status, rating: reviews.rating }).from(reviews).where(and(eq(reviews.cycleId, c.id), ne(reviews.status, "cancelled")));
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const ratings: Record<string, number> = {};
  for (const r of rows) if (r.status === "done" && r.rating) ratings[r.rating] = (ratings[r.rating] ?? 0) + 1;
  return {
    id: c.id,
    entityId: c.entityId,
    entityName: entityName(tree, c.entityId),
    title: c.title,
    kind: c.kind,
    periodFrom: c.periodFrom,
    periodTo: c.periodTo,
    selfDue: c.selfDue,
    managerDue: c.managerDue,
    status: c.status,
    progress: { total: rows.length, self: count("self"), manager: count("manager"), acknowledge: count("acknowledge"), done: count("done") },
    ratings,
    can: { close: canClose && c.status === "open" },
  };
}

/** Review cycles and reviews in progress where this person keeps HR records. */
export async function performanceBoard(env: Env, tree: Tree, email: string): Promise<PerformanceBoard> {
  const scope = await adminScope(env, tree, email);
  const kept = [...tree.byId.keys()].filter((id) => keeps(scope.access, id));
  if (!kept.length) throw new InvoiceError("The performance board is for HR officers and admins", 403);
  const cycles = (await db(env).select().from(reviewCycles).orderBy(desc(reviewCycles.createdAt)).limit(50)).filter((c) => (c.entityId ? keeps(scope.access, c.entityId) : scope.groupAdmin || kept.length > 0));
  const open = await db(env).select().from(reviews).where(inArray(reviews.status, ["self", "manager", "acknowledge"])).orderBy(reviews.dueOn).limit(500);
  const subjects = await subjectsFor(env, [...new Set(open.map((r) => r.employeeId))]);
  const visible = open.filter((r) => {
    const s = subjects.get(r.employeeId);
    return s && keeps(scope.access, s.entityId);
  });
  return {
    cycles: await Promise.all(cycles.map((c) => cycleOut(env, tree, c, scope.isAdmin(c.entityId)))),
    open: await reviewsOut(env, tree, email, visible),
    adminUnits: [...tree.byId.values()].filter((u) => scope.isAdmin(u.id)).map((u) => ({ id: u.id, name: u.name })),
    groupAdmin: scope.groupAdmin,
  };
}

/** Start a review cycle: a review for everyone active in the company who has a line manager. */
export async function startCycle(env: Env, tree: Tree, email: string, input: CycleIn) {
  const scope = await adminScope(env, tree, email);
  if (!scope.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? "Starting a review cycle needs the HR admin role there" : "A group-wide cycle needs the HR admin role for the whole group", 403);
  const c: CycleRow = { id: crypto.randomUUID(), entityId: input.entityId, title: input.title, kind: input.kind, periodFrom: input.periodFrom, periodTo: input.periodTo, selfDue: input.selfDue, managerDue: input.managerDue, status: "open", createdBy: email, createdAt: savedAt() };
  await db(env).insert(reviewCycles).values(c);
  const people = await db(env).select({ id: employees.id }).from(employees).where(eq(employees.status, "active"));
  const subjects = await subjectsFor(env, people.map((p) => p.id));
  let started = 0;
  const skipped: string[] = [];
  for (const s of subjects.values()) {
    if (input.entityId && !tree.chain(s.entityId).some((u) => u.id === input.entityId)) continue;
    const manager = await lineManagerOf(env, s.emailNorm);
    if (!manager) {
      skipped.push(s.name);
      continue;
    }
    await db(env).insert(reviews).values({ id: crypto.randomUUID(), kind: input.kind, cycleId: c.id, employeeId: s.id, reviewer: manager.email, status: "self", dueOn: input.managerDue, createdBy: email, createdAt: savedAt() });
    if (s.email) await notify(env, [s.email], { unitId: s.entityId, kind: "hr", recordId: c.id, title: `${input.title}: your review`, body: `Write your own view of the period by ${input.selfDue}; ${manager.name || manager.email} reviews it after.`, link: LINK }, email);
    started += 1;
  }
  return { cycle: await cycleOut(env, tree, c, true), started, skipped };
}

export async function closeCycle(env: Env, tree: Tree, email: string, id: string) {
  const [c] = await db(env).select().from(reviewCycles).where(eq(reviewCycles.id, id)).limit(1);
  if (!c) throw new InvoiceError("There is no such review cycle", 404);
  const scope = await adminScope(env, tree, email);
  if (!scope.isAdmin(c.entityId)) throw new InvoiceError("Closing a review cycle needs the HR admin role there", 403);
  if (c.status === "closed") throw new InvoiceError("The cycle is already closed", 409);
  await db(env).update(reviewCycles).set({ status: "closed" }).where(eq(reviewCycles.id, id));
  return cycleOut(env, tree, { ...c, status: "closed" }, true);
}

/** Probation reviews at 30, 60 and 90 days from joining, written by the line manager. */
export async function startProbationReviews(env: Env, tree: Tree, email: string, employeeId: string, input: ProbationIn) {
  const s = await subjectOf(env, employeeId);
  if (!keeps(await hrAccess(env, tree, email), s.entityId)) throw new InvoiceError("Starting probation reviews needs the HR officer or HR admin role where the person works", 403);
  if (s.status !== "active") throw new InvoiceError(`${s.name} has left`, 409);
  const reviewer = input.reviewer || (await lineManagerOf(env, s.emailNorm))?.email;
  if (!reviewer) throw new InvoiceError(`${s.name} has no line manager on record. Name the reviewer, or add the reporting line first.`);
  if (s.emailNorm && normaliseEmail(reviewer) === s.emailNorm) throw new InvoiceError("Nobody reviews their own probation");
  const existing = await db(env).select({ kind: reviews.kind }).from(reviews).where(and(eq(reviews.employeeId, employeeId), ne(reviews.status, "cancelled")));
  const made: ReviewRow[] = [];
  for (const [kind, days] of [["probation_30", 30], ["probation_60", 60], ["probation_90", 90]] as const) {
    if (existing.some((e) => e.kind === kind)) continue;
    const row = { id: crypto.randomUUID(), kind, cycleId: null, employeeId, reviewer, status: "manager" as const, dueOn: addDays(s.joinedOn, days), createdBy: email, createdAt: savedAt() };
    await db(env).insert(reviews).values(row);
    made.push(row as ReviewRow);
  }
  if (!made.length) throw new InvoiceError(`${s.name}'s probation reviews are already set up`, 409);
  await notify(env, [reviewer], { unitId: s.entityId, kind: "hr", recordId: employeeId, title: `Probation reviews for ${s.name}`, body: `Due ${made.map((m) => m.dueOn).join(", ")}.`, link: LINK }, email);
  const rows = await db(env).select().from(reviews).where(inArray(reviews.id, made.map((m) => m.id))).orderBy(reviews.dueOn);
  return { subject: s, reviews: await reviewsOut(env, tree, email, rows) };
}

async function reviewRow(env: Env, id: string) {
  const [row] = await db(env).select().from(reviews).where(eq(reviews.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such review", 404);
  return row;
}

async function one(env: Env, tree: Tree, email: string, id: string) {
  return (await reviewsOut(env, tree, email, [await reviewRow(env, id)]))[0];
}

export async function submitSelf(env: Env, tree: Tree, email: string, id: string, input: SelfIn) {
  const r = await reviewRow(env, id);
  const s = await subjectOf(env, r.employeeId);
  if (!isSelf(s, email)) throw new InvoiceError("Only the person reviewed writes their own view", 403);
  if (r.status !== "self") throw new InvoiceError("Your part of this review is already handed in", 409);
  await db(env).update(reviews).set({ selfComments: input.comments, selfRating: input.rating ?? null, selfAt: nowIso(), status: "manager" }).where(and(eq(reviews.id, id), eq(reviews.status, "self")));
  await notify(env, [r.reviewer], { unitId: s.entityId, kind: "hr", recordId: id, title: `${s.name} handed in their review`, body: `${REVIEW_KIND_LABEL[r.kind]}: your part is next.`, link: LINK }, email);
  return one(env, tree, email, id);
}

export async function submitManager(env: Env, tree: Tree, email: string, id: string, input: ManagerIn) {
  const r = await reviewRow(env, id);
  const s = await subjectOf(env, r.employeeId);
  if (isSelf(s, email)) throw new InvoiceError("Nobody writes the reviewer's part of their own review", 403);
  if (normaliseEmail(r.reviewer) !== normaliseEmail(email)) throw new InvoiceError("Only the named reviewer writes this part", 403);
  if (r.status !== "manager") throw new InvoiceError(r.status === "self" ? "The employee has not handed in their part yet" : "Your part is already handed in", 409);
  if (isProbation(r.kind) && !input.recommendation) throw new InvoiceError("Say whether to confirm, extend or end the appointment");
  let flowId: string | null = null;
  if (r.kind === "probation_90") {
    const names = await namesOf(env, [email]);
    const flow = await startFlow(env, tree, {
      kind: "probation",
      recordId: r.id,
      entityId: s.entityId,
      employeeId: s.id,
      subject: s.email,
      requester: email,
      requesterName: names.get(normaliseEmail(email)) || email,
      title: `Probation outcome for ${s.name}`,
      details: [
        { label: "Recommendation", value: RECOMMENDATION_LABEL[input.recommendation!] },
        { label: "Joined", value: s.joinedOn },
        { label: "Rating", value: `${input.rating} of 5` },
        { label: "Review", value: input.comments.slice(0, 600) },
      ],
    });
    flowId = flow.id;
  }
  await db(env).update(reviews).set({ managerComments: input.comments, rating: input.rating, recommendation: input.recommendation ?? null, managerAt: nowIso(), status: "acknowledge", flowId }).where(eq(reviews.id, id));
  if (s.email) await notify(env, [s.email], { unitId: s.entityId, kind: "hr", recordId: id, title: `Your ${REVIEW_KIND_LABEL[r.kind].toLowerCase()} is ready`, body: "Read it and acknowledge it, with a comment if you wish.", link: LINK }, email);
  return { subject: s, review: await one(env, tree, email, id) };
}

onFlow("probation", {
  async approved(env, _tree, flow, by) {
    const r = await reviewRow(env, flow.recordId);
    const s = await subjectOf(env, r.employeeId);
    if (r.recommendation === "confirm") {
      const [c] = await db(env)
        .select()
        .from(contracts)
        .where(and(eq(contracts.employeeId, r.employeeId), gt(contracts.probationMonths, 0), isNull(contracts.probationConfirmedOn)))
        .orderBy(desc(contracts.startsOn))
        .limit(1);
      if (c) await db(env).update(contracts).set({ probationConfirmedOn: isoToday(), probationConfirmedBy: by, updatedAt: nowIso() }).where(eq(contracts.id, c.id));
    }
    if (s.email) await notify(env, [s.email], { unitId: s.entityId, kind: "hr", recordId: r.id, title: "Your probation", body: r.recommendation === "confirm" ? "Your appointment is confirmed." : r.recommendation === "extend" ? "Your probation is extended. HR will tell you the new date." : "HR will contact you about the outcome of your probation.", link: LINK }, by);
  },
  link: (flow) => (flow.employeeId ? `/hr/people/${flow.employeeId}` : null),
});

export async function acknowledge(env: Env, tree: Tree, email: string, id: string, input: AckIn) {
  const r = await reviewRow(env, id);
  const s = await subjectOf(env, r.employeeId);
  if (!isSelf(s, email)) throw new InvoiceError("Only the person reviewed acknowledges it", 403);
  if (r.status !== "acknowledge") throw new InvoiceError("This review is not waiting for your acknowledgement", 409);
  await db(env).update(reviews).set({ employeeComment: input.comment, acknowledgedAt: nowIso(), status: "done" }).where(eq(reviews.id, id));
  await notify(env, [r.reviewer], { unitId: s.entityId, kind: "hr", recordId: id, title: `${s.name} acknowledged their review`, body: input.comment || REVIEW_KIND_LABEL[r.kind], link: LINK }, email);
  return one(env, tree, email, id);
}

export async function cancelReview(env: Env, tree: Tree, email: string, id: string) {
  const r = await reviewRow(env, id);
  const s = await subjectOf(env, r.employeeId);
  if (!keeps(await hrAccess(env, tree, email), s.entityId) || isSelf(s, email)) throw new InvoiceError("Cancelling a review needs the HR officer or HR admin role where the person works", 403);
  if (r.status === "done" || r.status === "cancelled") throw new InvoiceError(`This review is already ${r.status}`, 409);
  await db(env).update(reviews).set({ status: "cancelled" }).where(eq(reviews.id, id));
  return { subject: s, review: await one(env, tree, email, id) };
}

/** Reviews and goals on someone's record: for the person, their managers and HR. */
export async function personReviews(env: Env, tree: Tree, email: string, employeeId: string) {
  const s = await subjectOf(env, employeeId);
  const keep = keeps(await hrAccess(env, tree, email), s.entityId);
  if (!isSelf(s, email) && !keep && !(await manages(env, email, s.emailNorm))) throw new InvoiceError("There is no employee with that staff ID", 404);
  const [rows, goalRows] = await Promise.all([
    db(env).select().from(reviews).where(and(eq(reviews.employeeId, employeeId), ne(reviews.status, "cancelled"))).orderBy(desc(reviews.dueOn)),
    db(env).select().from(goals).where(eq(goals.employeeId, employeeId)).orderBy(desc(goals.createdAt)),
  ]);
  return { reviews: await reviewsOut(env, tree, email, rows), goals: await goalsOut(env, tree, email, goalRows), can: { startProbation: keep && !isSelf(s, email) && s.status === "active" } };
}

export async function addGoal(env: Env, tree: Tree, email: string, input: GoalIn) {
  const s = await subjectOf(env, input.employeeId);
  if (!(await mayEditGoals(env, tree, email, s))) throw new InvoiceError("Goals are set by the person, their manager or HR", 403);
  const now = nowIso();
  const row: GoalRow = { id: crypto.randomUUID(), employeeId: s.id, cycleId: input.cycleId, title: input.title, detail: input.detail, weight: input.weight, dueOn: input.dueOn, status: input.status, progress: input.progress, createdBy: email, createdAt: savedAt(), updatedAt: now };
  await db(env).insert(goals).values(row);
  return (await goalsOut(env, tree, email, [row]))[0];
}

export async function editGoal(env: Env, tree: Tree, email: string, id: string, input: GoalIn) {
  const [row] = await db(env).select().from(goals).where(eq(goals.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such goal", 404);
  const s = await subjectOf(env, row.employeeId);
  if (!(await mayEditGoals(env, tree, email, s))) throw new InvoiceError("Goals are changed by the person, their manager or HR", 403);
  const next: GoalRow = { ...row, cycleId: input.cycleId, title: input.title, detail: input.detail, weight: input.weight, dueOn: input.dueOn, status: input.status, progress: input.progress, updatedAt: nowIso() };
  await db(env).update(goals).set(next).where(eq(goals.id, id));
  return (await goalsOut(env, tree, email, [next]))[0];
}

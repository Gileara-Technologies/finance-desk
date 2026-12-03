// Centra HR: people ask for changes to their own details; an HR officer verifies them
// (docs/HR-FRAMEWORK.md, "Details change"). The request keeps the values before and after.
// Someone who keeps HR records cannot approve their own request.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { SELF_FIELDS, type DetailChange, type SelfField } from "@finance-desk/contracts";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { detailChanges, employees, employment, moduleRoles, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { currentOf, displayName, hrAccess, keeps, myRecord } from "./people";

type AskIn = z.output<typeof import("@finance-desk/contracts").AskDetailChange>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideDetailChange>;
type ChangeRow = typeof detailChanges.$inferSelect;
type Values = Record<SelfField, string>;

const db = (env: Env) => drizzle(env.DB);
const LINK = "next/hr/changes";

function parse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Each employee's name and the company they work for today. */
async function whereTheyWork(env: Env, tree: Tree, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; entityId: string; entityName: string }>();
  const [people, jobs] = await Promise.all([
    db(env).select().from(employees).where(inArray(employees.id, ids)),
    db(env).select().from(employment).where(inArray(employment.employeeId, ids)),
  ]);
  const out = new Map<string, { name: string; entityId: string; entityName: string }>();
  for (const p of people) {
    const cur = currentOf(jobs.filter((j) => j.employeeId === p.id));
    out.set(p.id, { name: displayName(p), entityId: cur?.entityId ?? "", entityName: cur ? (tree.byId.get(cur.entityId)?.name ?? cur.entityId) : "" });
  }
  return out;
}

async function out(env: Env, tree: Tree, rows: ChangeRow[]): Promise<DetailChange[]> {
  const where = await whereTheyWork(env, tree, [...new Set(rows.map((r) => r.employeeId))]);
  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    employeeName: where.get(r.employeeId)?.name ?? r.employeeId,
    entityName: where.get(r.employeeId)?.entityName ?? "",
    requestedBy: r.requestedBy,
    before: parse<Values>(r.beforeValues, { firstName: "", lastName: "", otherNames: "", preferredName: "", workPhone: "" }),
    proposed: parse<Partial<Values>>(r.proposed, {}),
    note: r.note,
    status: r.status,
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    createdAt: r.createdAt,
  }));
}

/** HR officers and admins for a company: those with the role there or on a company above it. */
export async function keepersFor(env: Env, tree: Tree, entityId: string) {
  const chain = tree.chain(entityId).map((u) => u.id);
  const rows = await db(env)
    .select({ email: users.email })
    .from(moduleRoles)
    .innerJoin(users, eq(users.emailNorm, moduleRoles.emailNorm))
    .where(and(eq(moduleRoles.module, "hr"), inArray(moduleRoles.role, ["officer", "admin"]), inArray(moduleRoles.entityId, chain), eq(users.active, 1)));
  return [...new Set(rows.map((r) => r.email))];
}

/** Ask HR to change some of one's own details. One request may wait at a time. */
export async function askChange(env: Env, tree: Tree, email: string, input: AskIn): Promise<DetailChange> {
  const { record } = await myRecord(env, tree, email);
  if (!record) throw new InvoiceError("HR has not added your staff record yet, so there is nothing to change", 404);
  const waiting = await db(env).select({ id: detailChanges.id }).from(detailChanges).where(and(eq(detailChanges.employeeId, record.id), eq(detailChanges.status, "pending"))).limit(1);
  if (waiting.length) throw new InvoiceError("You already have a change waiting for HR. Withdraw it first to ask for a different one.", 409);
  const before: Values = { firstName: record.firstName, lastName: record.lastName, otherNames: record.otherNames, preferredName: record.preferredName, workPhone: record.workPhone };
  const proposed: Partial<Values> = {};
  for (const f of SELF_FIELDS) if (input[f] !== undefined && input[f] !== before[f]) proposed[f] = input[f];
  if (!Object.keys(proposed).length) throw new InvoiceError("Nothing would change: the new details are the same as your record");
  const row: ChangeRow = {
    id: crypto.randomUUID(),
    employeeId: record.id,
    requestedBy: email,
    beforeValues: JSON.stringify(before),
    proposed: JSON.stringify(proposed),
    note: input.note,
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    decisionNote: "",
    createdAt: savedAt(),
  };
  await db(env).insert(detailChanges).values(row);
  if (record.current) {
    await notify(env, await keepersFor(env, tree, record.current.entityId), { unitId: record.current.entityId, kind: "hr", recordId: row.id, title: `${record.name} asked for their details to be changed`, body: "Check the change against their documents, then approve or decline it.", link: LINK }, email);
  }
  return (await out(env, tree, [row]))[0];
}

export async function myChanges(env: Env, tree: Tree, email: string) {
  const { record } = await myRecord(env, tree, email);
  if (!record) return { changes: [] };
  const rows = await db(env).select().from(detailChanges).where(eq(detailChanges.employeeId, record.id)).orderBy(desc(detailChanges.createdAt)).limit(20);
  return { changes: await out(env, tree, rows) };
}

export async function withdrawChange(env: Env, tree: Tree, email: string, id: string): Promise<DetailChange> {
  const [row] = await db(env).select().from(detailChanges).where(eq(detailChanges.id, id)).limit(1);
  if (!row || normaliseEmail(row.requestedBy) !== normaliseEmail(email)) throw new InvoiceError("There is no such request of yours", 404);
  if (row.status !== "pending") throw new InvoiceError("Only a request still waiting can be withdrawn", 409);
  await db(env).update(detailChanges).set({ status: "withdrawn", decidedAt: nowIso() }).where(eq(detailChanges.id, id));
  return (await out(env, tree, [{ ...row, status: "withdrawn" }]))[0];
}

/** Requests waiting for this person as HR officer, and recent decisions, for the companies they keep. */
export async function listForHr(env: Env, tree: Tree, email: string) {
  const access = await hrAccess(env, tree, email);
  const [pending, decided] = await Promise.all([
    db(env).select().from(detailChanges).where(eq(detailChanges.status, "pending")).orderBy(desc(detailChanges.createdAt)),
    db(env).select().from(detailChanges).where(ne(detailChanges.status, "pending")).orderBy(desc(detailChanges.decidedAt)).limit(100),
  ]);
  const where = await whereTheyWork(env, tree, [...new Set([...pending, ...decided].map((r) => r.employeeId))]);
  const mine = (r: ChangeRow) => keeps(access, where.get(r.employeeId)?.entityId ?? "");
  return { pending: await out(env, tree, pending.filter(mine)), recent: await out(env, tree, decided.filter((r) => r.status !== "withdrawn").filter(mine).slice(0, 20)) };
}

/** Approve (the record takes the new values) or decline (with a reason) a request. */
export async function decideChange(env: Env, tree: Tree, email: string, id: string, input: DecideIn): Promise<DetailChange> {
  const [row] = await db(env).select().from(detailChanges).where(eq(detailChanges.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such request", 404);
  if (row.status !== "pending") throw new InvoiceError(`That request was already ${row.status}`, 409);
  const where = (await whereTheyWork(env, tree, [row.employeeId])).get(row.employeeId);
  const access = await hrAccess(env, tree, email);
  if (!where || !keeps(access, where.entityId)) throw new InvoiceError("Deciding this needs the HR officer or HR admin role where the person works", 403);
  if (normaliseEmail(row.requestedBy) === normaliseEmail(email)) throw new InvoiceError("Someone else in HR must verify a change to your own details", 403);
  const now = nowIso();
  const status = input.decision === "approve" ? "approved" : "declined";
  const mark = db(env).update(detailChanges).set({ status, decidedBy: email, decidedAt: now, decisionNote: input.note }).where(eq(detailChanges.id, id));
  if (status === "approved") {
    // Both in one batch: the record changes only if the request is marked approved.
    const proposed = parse<Partial<Values>>(row.proposed, {});
    const set: Partial<Values> & { updatedAt: string } = { updatedAt: now };
    for (const f of SELF_FIELDS) if (proposed[f] !== undefined) set[f] = proposed[f];
    await db(env).batch([mark, db(env).update(employees).set(set).where(eq(employees.id, row.employeeId))]);
  } else {
    await mark;
  }
  const saved = (await out(env, tree, [{ ...row, status, decidedBy: email, decidedAt: now, decisionNote: input.note }]))[0];
  await notify(
    env,
    [row.requestedBy],
    { unitId: where.entityId, kind: "hr", recordId: id, title: status === "approved" ? "HR approved the change to your details" : "HR declined the change to your details", body: status === "approved" ? "Your record now shows the new details." : input.note, link: "next/hr/me" },
    email,
  );
  return saved;
}

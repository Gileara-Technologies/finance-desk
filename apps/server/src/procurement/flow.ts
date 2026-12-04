// Requisitions and awards on their approval chains, from the shared approvals engine (approvals.ts).
// The same rules as HR's runner: the chain is copied onto the request when it starts; nobody
// decides a request they made; the Procurement team stands in where an office is vacant; and if
// nobody at all can act for a step, the request is refused before it starts.
//
// Procurement adds one rule (plan 1.3): people who scored the bids are kept off the award's chain.
import type { LeaveStep, ProcApproval, ProcApprovalKind, ProcApprovals } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { resolveChain, resolveWho, type ChainFacts } from "../approvals";
import { procFlows } from "../db/procurement";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { db, isTeam, nameMap, nameOf, procAccess } from "./common";

export type FlowRow = typeof procFlows.$inferSelect;

export interface FlowHandler {
  approved(env: Env, tree: Tree, flow: FlowRow, by: string): Promise<void>;
  closed(env: Env, tree: Tree, flow: FlowRow, status: "declined" | "withdrawn", by: string): Promise<void>;
}
const handlers = new Map<ProcApprovalKind, FlowHandler>();
export function onProcFlow(kind: ProcApprovalKind, h: FlowHandler) {
  handlers.set(kind, h);
}

const linkOf = (row: Pick<FlowRow, "kind" | "recordId">) => (row.kind === "requisition" ? `next/procurement/requisitions/${row.recordId}` : `next/procurement/sourcing/${row.recordId}`);

const parseSteps = (raw: string): LeaveStep[] => {
  try {
    return JSON.parse(raw) as LeaveStep[];
  } catch {
    return [];
  }
};

export interface StartProcFlow {
  kind: ProcApprovalKind;
  area: "requisition" | "award" | "award_direct";
  recordId: string;
  entityId: string;
  requester: string;
  title: string;
  details: { label: string; value: string }[];
  facts: ChainFacts;
  /** Kept off every step (the bid scorers, for an award). */
  exclude?: string[];
}

async function plan(env: Env, tree: Tree, f: StartProcFlow) {
  const resolved = await resolveChain(env, tree, f.area, f.entityId, f.requester, f.facts);
  if (!resolved) throw new InvoiceError("No approval chain is set for this. Ask the Procurement team to set one on the Organisation page.", 409);
  const out = new Set([normaliseEmail(f.requester), ...(f.exclude ?? []).map(normaliseEmail)]);
  const keep = (list: string[]) => list.filter((x) => !out.has(normaliseEmail(x)));
  const team = keep(await resolveWho(env, tree, f.entityId, "role:procurement_admin", f.requester));
  const names = await nameMap(env, [f.requester]);
  const at = savedAt();
  const steps: LeaveStep[] = [];
  const problems: string[] = [];
  for (const st of resolved.steps) {
    if (st.kind === "initiate") {
      steps.push({ label: st.label, kind: st.kind, groups: [{ label: "Raised by", people: [f.requester], names: [names.get(normaliseEmail(f.requester)) || f.requester], insteadOf: null }], decisions: [{ by: f.requester, name: names.get(normaliseEmail(f.requester)) || f.requester, decision: "approve", note: "Raised it", at }], done: true });
      continue;
    }
    const groups = st.groups.map((g) => {
      const people = keep(g.people);
      return people.length ? { label: g.label, people, names: [] as string[], insteadOf: null } : { label: "Procurement team", people: team, names: [] as string[], insteadOf: g.label };
    });
    for (const g of groups) if (!g.people.length) problems.push(`Nobody can act for "${g.insteadOf ?? g.label}" yet, and there is nobody on the Procurement team to stand in. Fill the office on the Organisation page first.`);
    steps.push({ label: st.label, kind: st.kind, groups, decisions: [], done: false });
  }
  const all = await nameMap(env, steps.flatMap((s) => s.groups.flatMap((g) => g.people)));
  for (const s of steps) for (const g of s.groups) if (!g.names.length) g.names = g.people.map((x) => all.get(normaliseEmail(x)) || x);
  return { title: resolved.chain.title, steps, problems };
}

async function tellStep(env: Env, row: FlowRow, steps: LeaveStep[]) {
  if (row.step === null) return;
  const st = steps[row.step];
  await notify(env, st.groups.flatMap((g) => g.people), { unitId: row.entityId, kind: "procurement", recordId: row.recordId, title: row.title, body: `Waiting for you: ${st.label}.`, link: "next/procurement/approvals" });
}

/** Start a request on its chain. Approved at once if the chain has nobody to ask. */
export async function startProcFlow(env: Env, tree: Tree, f: StartProcFlow): Promise<FlowRow> {
  const p = await plan(env, tree, f);
  if (p.problems.length) throw new InvoiceError(p.problems[0], 409);
  const step = p.steps.findIndex((s) => !s.done);
  const row: FlowRow = {
    id: crypto.randomUUID(),
    kind: f.kind,
    recordId: f.recordId,
    entityId: f.entityId,
    title: f.title,
    details: JSON.stringify(f.details),
    chainTitle: p.title,
    steps: JSON.stringify(p.steps),
    step: step < 0 ? null : step,
    status: step < 0 ? "approved" : "pending",
    requestedBy: f.requester,
    createdAt: savedAt(),
    decidedAt: step < 0 ? nowIso() : null,
    decisionNote: "",
  };
  await db(env).insert(procFlows).values(row);
  if (step < 0) await handlers.get(f.kind)?.approved(env, tree, row, f.requester);
  else await tellStep(env, row, p.steps);
  return row;
}

function myGroups(row: FlowRow, steps: LeaveStep[], email: string) {
  if (row.status !== "pending" || row.step === null) return [];
  const st = steps[row.step];
  if (!st) return [];
  const me = normaliseEmail(email);
  if (normaliseEmail(row.requestedBy) === me) return [];
  return st.groups.filter((g) => {
    if (!g.people.some((x) => normaliseEmail(x) === me)) return false;
    if (st.kind !== "dual") return true;
    return !st.decisions.some((d) => d.decision === "approve" && g.people.some((x) => normaliseEmail(x) === normaliseEmail(d.by)));
  });
}

export const onChain = (row: FlowRow, email: string) => parseSteps(row.steps).some((s) => s.groups.some((g) => g.people.some((x) => normaliseEmail(x) === normaliseEmail(email))));

export function flowOut(tree: Tree, row: FlowRow, email: string, names?: Map<string, string>): ProcApproval {
  const steps = parseSteps(row.steps);
  let details: ProcApproval["details"] = [];
  try {
    details = JSON.parse(row.details);
  } catch {
    details = [];
  }
  return {
    id: row.id,
    kind: row.kind,
    recordId: row.recordId,
    title: row.title,
    entityName: tree.byId.get(row.entityId)?.name ?? row.entityId,
    details,
    chainTitle: row.chainTitle,
    steps,
    step: row.step,
    status: row.status,
    requestedBy: row.requestedBy,
    requestedByName: names ? nameOf(names, row.requestedBy) : (steps.find((s) => s.kind === "initiate")?.decisions[0]?.name ?? row.requestedBy),
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    link: linkOf(row),
    can: { decide: myGroups(row, steps, email).length > 0, withdraw: row.status === "pending" && normaliseEmail(row.requestedBy) === normaliseEmail(email) },
  };
}

/** The latest request on a chain for a record. */
export async function latestFlow(env: Env, kind: ProcApprovalKind, recordId: string): Promise<FlowRow | null> {
  const [row] = await db(env).select().from(procFlows).where(and(eq(procFlows.kind, kind), eq(procFlows.recordId, recordId))).orderBy(desc(procFlows.createdAt)).limit(1);
  return row ?? null;
}
export async function flowsOn(env: Env, kind: ProcApprovalKind, recordIds: string[]) {
  if (!recordIds.length) return [];
  return db(env).select().from(procFlows).where(and(eq(procFlows.kind, kind), inArray(procFlows.recordId, recordIds)));
}

async function flowRow(env: Env, id: string) {
  const [row] = await db(env).select().from(procFlows).where(eq(procFlows.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such request", 404);
  return row;
}

export async function decideProcFlow(env: Env, tree: Tree, email: string, id: string, input: { decision: "approve" | "decline"; note: string }) {
  const row = await flowRow(env, id);
  if (row.status !== "pending") throw new InvoiceError(`That request is already ${row.status}`, 409);
  if (normaliseEmail(row.requestedBy) === normaliseEmail(email)) throw new InvoiceError("Nobody decides a request they made", 403);
  const steps = parseSteps(row.steps);
  if (!myGroups(row, steps, email).length) throw new InvoiceError(`This request is waiting for ${steps[row.step ?? 0]?.groups.map((g) => g.names.join(" or ")).join(" and ") || "someone else"}, not you`, 403);
  if (input.decision === "decline" && !input.note) throw new InvoiceError("Say why it is declined");
  const names = await nameMap(env, [email]);
  const st = steps[row.step!];
  st.decisions.push({ by: email, name: names.get(normaliseEmail(email)) || email, decision: input.decision, note: input.note, at: savedAt() });
  const now = nowIso();
  let next: FlowRow;
  if (input.decision === "decline") {
    next = { ...row, status: "declined", step: null, decidedAt: now, decisionNote: input.note, steps: JSON.stringify(steps) };
  } else {
    const approvedBy = (g: LeaveStep["groups"][number]) => st.decisions.some((d) => d.decision === "approve" && g.people.some((x) => normaliseEmail(x) === normaliseEmail(d.by)));
    st.done = st.kind === "dual" ? st.groups.every(approvedBy) : true;
    const after = st.done ? steps.findIndex((s, i) => i > row.step! && !s.done) : row.step!;
    next = after < 0 ? { ...row, status: "approved", step: null, decidedAt: now, decisionNote: input.note, steps: JSON.stringify(steps) } : { ...row, step: after, steps: JSON.stringify(steps) };
  }
  const changed = await db(env)
    .update(procFlows)
    .set({ status: next.status, step: next.step, steps: next.steps, decidedAt: next.decidedAt, decisionNote: next.decisionNote })
    .where(and(eq(procFlows.id, id), eq(procFlows.status, "pending"), eq(procFlows.step, row.step!)))
    .returning({ id: procFlows.id });
  if (!changed.length) throw new InvoiceError("Someone else decided this a moment ago. Look again.", 409);
  const h = handlers.get(row.kind);
  if (next.status === "approved") {
    await h?.approved(env, tree, next, email);
    await notify(env, [row.requestedBy], { unitId: row.entityId, kind: "procurement", recordId: row.recordId, title: `Approved: ${row.title}`, body: input.note || "Every step has approved it.", link: linkOf(row) }, email);
  } else if (next.status === "declined") {
    await h?.closed(env, tree, next, "declined", email);
    await notify(env, [row.requestedBy], { unitId: row.entityId, kind: "procurement", recordId: row.recordId, title: `Declined: ${row.title}`, body: input.note, link: linkOf(row) }, email);
  } else if (next.step !== row.step) {
    await tellStep(env, next, steps);
  }
  return flowOut(tree, next, email);
}

export async function withdrawProcFlow(env: Env, tree: Tree, email: string, id: string) {
  const row = await flowRow(env, id);
  if (normaliseEmail(row.requestedBy) !== normaliseEmail(email)) throw new InvoiceError("Only the person who raised it can withdraw it", 403);
  if (row.status !== "pending") throw new InvoiceError(`That request is already ${row.status}`, 409);
  const next: FlowRow = { ...row, status: "withdrawn", step: null, decidedAt: nowIso() };
  await db(env).update(procFlows).set({ status: "withdrawn", step: null, decidedAt: next.decidedAt }).where(eq(procFlows.id, id));
  await handlers.get(row.kind)?.closed(env, tree, next, "withdrawn", email);
  return flowOut(tree, next, email);
}

/** Requests waiting for this person, the ones they raised, and the ones they decided lately. */
export async function procApprovals(env: Env, tree: Tree, email: string): Promise<ProcApprovals> {
  const me = normaliseEmail(email);
  const rows = await db(env).select().from(procFlows).orderBy(desc(procFlows.createdAt)).limit(500);
  const waiting: ProcApproval[] = [];
  const mine: ProcApproval[] = [];
  const recent: ProcApproval[] = [];
  const names = await nameMap(env, rows.map((r) => r.requestedBy));
  for (const r of rows) {
    const steps = parseSteps(r.steps);
    if (myGroups(r, steps, email).length) waiting.push(flowOut(tree, r, email, names));
    if (normaliseEmail(r.requestedBy) === me && mine.length < 30) mine.push(flowOut(tree, r, email, names));
    else if (steps.some((s) => s.kind !== "initiate" && s.decisions.some((d) => normaliseEmail(d.by) === me)) && recent.length < 30) recent.push(flowOut(tree, r, email, names));
  }
  return { waiting, mine, recent };
}

/** May this person see a record behind a flow: raised it, on its chain, or the Procurement team there. */
export async function mayOpenFlowRecord(env: Env, tree: Tree, email: string, entityId: string, flows: FlowRow[]) {
  if (flows.some((f) => onChain(f, email))) return true;
  return isTeam(await procAccess(env, tree, email), entityId);
}

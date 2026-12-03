// HR requests that run through the approvals engine: pay changes, vacancies, offers, probation
// outcomes, disciplinary action and contract documents. Leave runs
// its own copy of the same rules (hr/leave.ts) because its balances are tied to each step.
//
// When a request starts, the chain for its area is worked out and copied onto it, with the people
// at each step. Nobody acts on a request they made, or on one about themselves. Where a step has
// nobody (a vacant office), HR officers for the company stand in, shown as such. If nobody at all
// can act for a step, the request is refused before it starts, saying who is missing.
//
// Each kind of request registers what happens when it is approved, declined or withdrawn.
import { APPROVAL_KIND_LABEL, type ApprovalKind, type HrApproval, type HrApprovals, type LeaveStep } from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { resolveChain, resolveWho, type ChainFacts } from "../approvals";
import { employment, hrFlows } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { reach } from "../vault";
import { namesOf } from "./leave";
import { currentOf } from "./people";

type FlowRow = typeof hrFlows.$inferSelect;
const db = (env: Env) => drizzle(env.DB);
const INBOX = "next/hr/approvals";

export interface FlowHandler {
  approved(env: Env, tree: Tree, flow: FlowRow, by: string): Promise<void>;
  closed?(env: Env, tree: Tree, flow: FlowRow, status: "declined" | "withdrawn", by: string): Promise<void>;
  link?(flow: FlowRow): string | null;
}
const handlers = new Map<ApprovalKind, FlowHandler>();
export function onFlow(kind: ApprovalKind, h: FlowHandler) {
  handlers.set(kind, h);
}

const AREA: Record<ApprovalKind, string> = { pay_change: "pay_change", vacancy: "vacancy", offer: "offer", probation: "probation", disciplinary: "disciplinary", contract: "contract" };

function parseSteps(raw: string): LeaveStep[] {
  try {
    return JSON.parse(raw) as LeaveStep[];
  } catch {
    return [];
  }
}

export interface StartFlow {
  kind: ApprovalKind;
  recordId: string;
  entityId: string;
  employeeId: string | null;
  /** The person the chain is about, for line-manager steps; also kept from deciding. */
  subject: string | null;
  requester: string;
  requesterName: string;
  title: string;
  details: { label: string; value: string }[];
  facts?: ChainFacts;
  /** The chain area, when it is not the kind's own (a contract amendment that changes pay follows the pay chain). */
  area?: string;
}

/** The person's group unit today, for a Company MD step at the holding company. */
export async function hrSubject(env: Env, employeeId: string | null) {
  if (!employeeId) return { orgUnitId: null };
  const jobs = await drizzle(env.DB).select().from(employment).where(eq(employment.employeeId, employeeId));
  return { orgUnitId: currentOf(jobs)?.orgUnitId ?? null };
}

/** The chain for a request, with who acts at each step, and what stops it starting. */
export async function planFlow(env: Env, tree: Tree, f: StartFlow) {
  const resolved = await resolveChain(env, tree, f.area ?? AREA[f.kind], f.entityId, f.subject ?? "", f.facts ?? {}, await hrSubject(env, f.employeeId));
  if (!resolved) throw new InvoiceError(`No approval chain is set for ${APPROVAL_KIND_LABEL[f.kind].toLowerCase()}s. Ask an HR admin to set one on the Organisation page.`, 409);
  const out = new Set([normaliseEmail(f.requester), ...(f.subject ? [normaliseEmail(f.subject)] : [])]);
  const keep = (list: string[]) => list.filter((x) => !out.has(normaliseEmail(x)));
  const officers = keep(await resolveWho(env, tree, f.entityId, "role:hr_officer", f.subject ?? ""));
  const steps: LeaveStep[] = [];
  const problems: string[] = [];
  const at = savedAt();
  for (const st of resolved.steps) {
    if (st.kind === "initiate") {
      steps.push({ label: st.label, kind: st.kind, groups: [{ label: "Requested by", people: [f.requester], names: [f.requesterName], insteadOf: null }], decisions: [{ by: f.requester, name: f.requesterName, decision: "approve", note: "Asked for it", at }], done: true });
      continue;
    }
    const groups = st.groups.map((g) => {
      const people = keep(g.people);
      return people.length ? { label: g.label, people, names: [] as string[], insteadOf: null } : { label: "HR officer", people: officers, names: [] as string[], insteadOf: g.label };
    });
    for (const g of groups) if (!g.people.length) problems.push(`Nobody can act for "${g.insteadOf ?? g.label}" yet, and there is no HR officer to stand in. Fill the office on the Organisation page first.`);
    steps.push({ label: st.label, kind: st.kind, groups, decisions: [], done: false });
  }
  const names = await namesOf(env, steps.flatMap((s) => s.groups.flatMap((g) => g.people)));
  for (const s of steps) for (const g of s.groups) if (!g.names.length) g.names = g.people.map((x) => names.get(normaliseEmail(x)) || x);
  return { title: resolved.chain.title, steps, problems };
}

async function tellStep(env: Env, row: FlowRow, steps: LeaveStep[]) {
  if (row.step === null) return;
  const st = steps[row.step];
  await notify(env, st.groups.flatMap((g) => g.people), { unitId: row.entityId, kind: "hr", recordId: row.id, title: row.title, body: `Waiting for you: ${st.label}.`, link: INBOX });
}

/** Start a request on its chain. Approved at once if the chain has nobody to ask. */
export async function startFlow(env: Env, tree: Tree, f: StartFlow): Promise<FlowRow> {
  const plan = await planFlow(env, tree, f);
  if (plan.problems.length) throw new InvoiceError(plan.problems[0], 409);
  const step = plan.steps.findIndex((s) => !s.done);
  const row: FlowRow = {
    id: crypto.randomUUID(),
    kind: f.kind,
    recordId: f.recordId,
    entityId: f.entityId,
    employeeId: f.employeeId,
    title: f.title,
    details: JSON.stringify(f.details),
    chainTitle: plan.title,
    steps: JSON.stringify(plan.steps),
    step: step < 0 ? null : step,
    status: step < 0 ? "approved" : "pending",
    requestedBy: f.requester,
    createdAt: savedAt(),
    decidedAt: step < 0 ? nowIso() : null,
    decisionNote: "",
  };
  await db(env).insert(hrFlows).values(row);
  if (step < 0) await handlers.get(f.kind)?.approved(env, tree, row, f.requester);
  else await tellStep(env, row, plan.steps);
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

const onChain = (steps: LeaveStep[], me: string) => steps.some((s) => s.groups.some((g) => g.people.some((x) => normaliseEmail(x) === me)));

function flowOut(tree: Tree, row: FlowRow, email: string): HrApproval {
  const steps = parseSteps(row.steps);
  let details: HrApproval["details"] = [];
  try {
    details = JSON.parse(row.details);
  } catch {
    details = [];
  }
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    employeeId: row.employeeId,
    entityName: tree.byId.get(row.entityId)?.name ?? row.entityId,
    details,
    chainTitle: row.chainTitle,
    steps,
    step: row.step,
    status: row.status,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    link: handlers.get(row.kind)?.link?.(row) ?? null,
    can: { decide: myGroups(row, steps, email).length > 0, withdraw: row.status === "pending" && normaliseEmail(row.requestedBy) === normaliseEmail(email) },
  };
}

/** Whether this person may see the request: they asked for it, they are on its chain, or they hold a vault grant. */
async function mayOpen(env: Env, tree: Tree, row: FlowRow, email: string) {
  const me = normaliseEmail(email);
  if (normaliseEmail(row.requestedBy) === me || onChain(parseSteps(row.steps), me)) return true;
  return (await reach(env, tree, email)) === "all";
}

export async function flowRow(env: Env, id: string) {
  const [row] = await db(env).select().from(hrFlows).where(eq(hrFlows.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such request", 404);
  return row;
}

export async function flowView(env: Env, tree: Tree, email: string, id: string) {
  const row = await flowRow(env, id);
  if (!(await mayOpen(env, tree, row, email))) throw new InvoiceError("There is no such request", 404);
  return flowOut(tree, row, email);
}

export async function flowsFor(env: Env, tree: Tree, email: string, kind: ApprovalKind, recordIds: string[]) {
  if (!recordIds.length) return [];
  const rows = await db(env).select().from(hrFlows).where(and(eq(hrFlows.kind, kind), inArray(hrFlows.recordId, recordIds)));
  return rows.map((r) => flowOut(tree, r, email));
}

export async function decideFlow(env: Env, tree: Tree, email: string, id: string, input: { decision: "approve" | "decline"; note: string }) {
  const row = await flowRow(env, id);
  if (row.status !== "pending") throw new InvoiceError(`That request is already ${row.status}`, 409);
  if (normaliseEmail(row.requestedBy) === normaliseEmail(email)) throw new InvoiceError("Nobody decides a request they made", 403);
  const steps = parseSteps(row.steps);
  if (!myGroups(row, steps, email).length) throw new InvoiceError(`This request is waiting for ${steps[row.step ?? 0]?.groups.map((g) => g.names.join(" or ")).join(" and ") || "someone else"}, not you`, 403);
  if (input.decision === "decline" && !input.note) throw new InvoiceError("Say why it is declined");
  const names = await namesOf(env, [email]);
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
    .update(hrFlows)
    .set({ status: next.status, step: next.step, steps: next.steps, decidedAt: next.decidedAt, decisionNote: next.decisionNote })
    .where(and(eq(hrFlows.id, id), eq(hrFlows.status, "pending"), eq(hrFlows.step, row.step!)))
    .returning({ id: hrFlows.id });
  if (!changed.length) throw new InvoiceError("Someone else decided this a moment ago. Look again.", 409);
  const h = handlers.get(row.kind);
  if (next.status === "approved") {
    await h?.approved(env, tree, next, email);
    await notify(env, [row.requestedBy], { unitId: row.entityId, kind: "hr", recordId: id, title: `Approved: ${row.title}`, body: input.note || "Every step has approved it.", link: INBOX }, email);
  } else if (next.status === "declined") {
    await h?.closed?.(env, tree, next, "declined", email);
    await notify(env, [row.requestedBy], { unitId: row.entityId, kind: "hr", recordId: id, title: `Declined: ${row.title}`, body: input.note, link: INBOX }, email);
  } else if (next.step !== row.step) {
    await tellStep(env, next, steps);
  }
  return flowOut(tree, next, email);
}

export async function withdrawFlow(env: Env, tree: Tree, email: string, id: string) {
  const row = await flowRow(env, id);
  if (normaliseEmail(row.requestedBy) !== normaliseEmail(email)) throw new InvoiceError("Only the person who asked can withdraw it", 403);
  if (row.status !== "pending") throw new InvoiceError(`That request is already ${row.status}`, 409);
  const next: FlowRow = { ...row, status: "withdrawn", step: null, decidedAt: nowIso() };
  await db(env).update(hrFlows).set({ status: "withdrawn", step: null, decidedAt: next.decidedAt }).where(eq(hrFlows.id, id));
  await handlers.get(row.kind)?.closed?.(env, tree, next, "withdrawn", email);
  return flowOut(tree, next, email);
}

/** Requests waiting for this person, the ones they made, and the ones they decided lately. */
export async function hrApprovals(env: Env, tree: Tree, email: string): Promise<HrApprovals> {
  const me = normaliseEmail(email);
  const rows = await db(env).select().from(hrFlows).orderBy(desc(hrFlows.createdAt)).limit(500);
  const waiting: HrApproval[] = [];
  const mine: HrApproval[] = [];
  const recent: HrApproval[] = [];
  for (const r of rows) {
    const steps = parseSteps(r.steps);
    if (myGroups(r, steps, email).length) waiting.push(flowOut(tree, r, email));
    if (normaliseEmail(r.requestedBy) === me && mine.length < 30) mine.push(flowOut(tree, r, email));
    else if (steps.some((s) => s.kind !== "initiate" && s.decisions.some((d) => normaliseEmail(d.by) === me)) && recent.length < 30) recent.push(flowOut(tree, r, email));
  }
  return { waiting, mine, recent };
}

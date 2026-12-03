// Centra HR, step 7: employee relations cases (docs/HR-FRAMEWORK.md, 0.17 step 7).
//
// Anyone can raise a grievance, a harassment complaint or a whistleblowing report; a disciplinary
// case is raised by the person's manager or HR. Cases are restricted: the person who raised it, the
// investigator, and vault holders (who open it with a reason that is logged unless they are on the
// case). Notes are for the investigator and vault holders. Disciplinary action (a warning, final
// warning, suspension or dismissal) runs through the disciplinary chain before it stands; the
// person it is about is then told the outcome and can read it.
import type { CaseDetail, CaseList, CaseSummary } from "@finance-desk/contracts";
import { ACTION_OUTCOMES, CASE_KIND_LABEL, OUTCOME_LABEL } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, desc, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { hrCaseNotes, hrCases, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { notify } from "../notify";
import type { Tree } from "../units";
import { logRead, reach } from "../vault";
import { onFlow, startFlow } from "./flow";
import { namesOf } from "./leave";
import { subjectOf, subjectsFor } from "./lifecycle";
import { hrAccess, keeps } from "./people";
import { managesEmployee } from "./lines";

type NewCaseIn = z.output<typeof import("@finance-desk/contracts").NewCase>;
type AssignIn = z.output<typeof import("@finance-desk/contracts").AssignInvestigator>;
type NoteIn = z.output<typeof import("@finance-desk/contracts").CaseNote>;
type DecideIn = z.output<typeof import("@finance-desk/contracts").DecideCase>;
type CaseRow = typeof hrCases.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const LINK = (id: string) => `next/hr/cases/${id}`;
const same = (a: string | null | undefined, b: string) => Boolean(a) && normaliseEmail(a!) === normaliseEmail(b);

async function vaultHolders(env: Env) {
  const rows = await env.DB.prepare("SELECT u.email FROM vault_grants g JOIN users u ON u.email_norm = g.email_norm WHERE u.active = 1").all<{ email: string }>();
  return rows.results.map((r) => r.email);
}

/** How this person stands to a case, if at all. */
async function standing(env: Env, tree: Tree, email: string, row: CaseRow, subjectNorm: string | null) {
  const vault = (await reach(env, tree, email)) === "all";
  if (same(row.investigator, email)) return { as: "investigator" as const, vault };
  if (same(row.raisedBy, email)) return { as: "raiser" as const, vault };
  if (row.kind === "disciplinary" && subjectNorm === normaliseEmail(email) && (row.status === "decided" || row.status === "closed")) return { as: "subject" as const, vault };
  if (vault) return { as: "vault" as const, vault };
  return null;
}

async function summariesOf(env: Env, tree: Tree, rows: CaseRow[], email: string, vault: boolean): Promise<(CaseSummary & { row: CaseRow })[]> {
  const subjects = await subjectsFor(env, rows.map((r) => r.subjectEmployeeId).filter((x): x is string => Boolean(x)));
  const names = await namesOf(env, rows.flatMap((r) => [r.raisedBy, r.investigator ?? ""]).filter(Boolean));
  const out: (CaseSummary & { row: CaseRow })[] = [];
  for (const r of rows) {
    const s = r.subjectEmployeeId ? subjects.get(r.subjectEmployeeId) : undefined;
    const st = await standing(env, tree, email, r, s?.emailNorm ?? null);
    if (!st) continue;
    const showRaiser = !r.anonymous || vault || st.as === "raiser";
    out.push({
      row: r,
      id: r.id,
      ref: r.ref,
      kind: r.kind,
      entityName: tree.byId.get(r.entityId)?.name ?? r.entityId,
      subjectName: s?.name ?? null,
      raisedBy: showRaiser ? names.get(normaliseEmail(r.raisedBy)) || r.raisedBy : "Anonymous",
      title: r.title,
      status: r.status,
      investigator: r.investigator ? names.get(normaliseEmail(r.investigator)) || r.investigator : null,
      outcomeKind: r.outcomeKind,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      as: st.as,
    });
  }
  return out;
}

export async function listCases(env: Env, tree: Tree, email: string): Promise<CaseList> {
  const vault = (await reach(env, tree, email)) === "all";
  const rows = await db(env).select().from(hrCases).orderBy(desc(hrCases.createdAt)).limit(500);
  const list = await summariesOf(env, tree, rows, email, vault);
  return { cases: list.map(({ row: _row, ...c }) => c), vault };
}

async function caseRow(env: Env, id: string) {
  const [row] = await db(env).select().from(hrCases).where(eq(hrCases.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such case", 404);
  return row;
}

/** A case in full, for someone who may see it. A vault holder not on the case gives a reason. */
export async function caseView(env: Env, tree: Tree, email: string, id: string, reason = "", alreadyLogged = false): Promise<CaseDetail> {
  const row = await caseRow(env, id);
  const vault = (await reach(env, tree, email)) === "all";
  const [summary] = await summariesOf(env, tree, [row], email, vault);
  if (!summary) throw new InvoiceError("There is no such case", 404);
  let logged = alreadyLogged;
  if (summary.as === "vault" && !alreadyLogged) {
    if (!reason.trim()) throw new InvoiceError("Cases are restricted. Say why you are opening this one; it is logged.", 400);
    await logRead(env, email, `case:${row.ref}`, "read", ["case"], reason.trim().slice(0, 200));
    logged = true;
  }
  const insider = summary.as === "investigator" || summary.as === "vault";
  const notes = insider ? await db(env).select().from(hrCaseNotes).where(eq(hrCaseNotes.caseId, id)).orderBy(hrCaseNotes.at) : [];
  const names = await namesOf(env, notes.map((n) => n.byEmail));
  const live = row.status === "open" || row.status === "investigating";
  const { row: _row, ...rest } = summary;
  return {
    ...rest,
    summary: row.summary,
    subjectEmployeeId: insider ? row.subjectEmployeeId : null,
    outcome: row.status === "decided" || row.status === "closed" || insider ? row.outcome : "",
    flowId: row.flowId,
    notes: notes.map((n) => ({ id: n.id, note: n.note, by: names.get(normaliseEmail(n.byEmail)) || n.byEmail, at: n.at })),
    logged,
    can: { assign: vault && live, note: insider && row.status !== "closed", decide: insider && live, close: insider && row.status === "decided" },
  };
}

async function nextRef(env: Env) {
  const year = isoToday().slice(0, 4);
  const rows = await db(env).select({ ref: hrCases.ref }).from(hrCases).where(like(hrCases.ref, `CASE-${year}-%`));
  const last = rows.reduce((m, r) => Math.max(m, Number(r.ref.split("-")[2]) || 0), 0);
  return `CASE-${year}-${String(last + 1).padStart(4, "0")}`;
}

export async function raiseCase(env: Env, tree: Tree, email: string, input: NewCaseIn) {
  if (!tree.byId.has(input.entityId)) throw new InvoiceError("Choose the company");
  let subject: { id: string; emailNorm: string | null } | null = null;
  if (input.subjectEmployeeId) {
    const s = await subjectOf(env, input.subjectEmployeeId);
    subject = s;
    if (s.emailNorm === normaliseEmail(email)) throw new InvoiceError("A case can't be about the person raising it");
  }
  if (input.kind === "disciplinary") {
    const keep = keeps(await hrAccess(env, tree, email), input.entityId);
    if (!keep && !(subject && (await managesEmployee(env, email, subject)))) throw new InvoiceError("A disciplinary case is raised by the person's manager or HR", 403);
  }
  const now = nowIso();
  const row: CaseRow = {
    id: crypto.randomUUID(),
    ref: await nextRef(env),
    kind: input.kind,
    entityId: input.entityId,
    subjectEmployeeId: input.subjectEmployeeId,
    raisedBy: email,
    anonymous: input.anonymous ? 1 : 0,
    title: input.title,
    summary: input.summary,
    investigator: null,
    status: "open",
    outcomeKind: null,
    outcome: "",
    flowId: null,
    decidedAt: null,
    closedAt: null,
    createdAt: savedAt(),
    updatedAt: now,
  };
  await db(env).insert(hrCases).values(row);
  await notify(env, await vaultHolders(env), { unitId: row.entityId, kind: "hr", recordId: row.id, title: `New ${CASE_KIND_LABEL[row.kind].toLowerCase()} case ${row.ref}`, body: "Name an investigator.", link: LINK(row.id) }, email);
  return row;
}

export async function assignInvestigator(env: Env, tree: Tree, email: string, id: string, input: AssignIn) {
  const row = await caseRow(env, id);
  if ((await reach(env, tree, email)) !== "all") throw new InvoiceError("Investigators are named by people with a vault grant", 403);
  if (row.status !== "open" && row.status !== "investigating") throw new InvoiceError(`This case is ${row.status.replace("_", " ")}`, 409);
  const [u] = await db(env).select({ email: users.email }).from(users).where(eq(users.emailNorm, normaliseEmail(input.email))).limit(1);
  if (!u) throw new InvoiceError(`${input.email} has no Centra sign-in`);
  if (same(row.raisedBy, u.email)) throw new InvoiceError("The person who raised the case can't investigate it");
  if (row.subjectEmployeeId) {
    const s = await subjectOf(env, row.subjectEmployeeId);
    if (s.emailNorm === normaliseEmail(u.email)) throw new InvoiceError("The person the case is about can't investigate it");
  }
  await db(env).update(hrCases).set({ investigator: u.email, status: "investigating", updatedAt: nowIso() }).where(eq(hrCases.id, id));
  await notify(env, [u.email], { unitId: row.entityId, kind: "hr", recordId: id, title: `You are investigating ${row.ref}`, body: row.title, link: LINK(id) }, email);
  return row;
}

async function insider(env: Env, tree: Tree, email: string, row: CaseRow) {
  if (same(row.investigator, email)) return true;
  return (await reach(env, tree, email)) === "all";
}

export async function addCaseNote(env: Env, tree: Tree, email: string, id: string, input: NoteIn) {
  const row = await caseRow(env, id);
  if (!(await insider(env, tree, email, row))) throw new InvoiceError("Notes are for the investigator and vault holders", 403);
  if (row.status === "closed") throw new InvoiceError("This case is closed", 409);
  await db(env).insert(hrCaseNotes).values({ id: crypto.randomUUID(), caseId: id, note: input.note, byEmail: email, at: savedAt() });
  await db(env).update(hrCases).set({ updatedAt: nowIso() }).where(eq(hrCases.id, id));
  if (!same(row.investigator, email)) await logRead(env, email, `case:${row.ref}`, "update", ["case"], "Added a note");
  return row;
}

async function tellOutcome(env: Env, row: CaseRow, by: string) {
  const to = [row.raisedBy];
  if (row.kind === "disciplinary" && row.subjectEmployeeId) {
    const s = await subjectOf(env, row.subjectEmployeeId);
    if (s.email) to.push(s.email);
  }
  await notify(env, to, { unitId: row.entityId, kind: "hr", recordId: row.id, title: `Outcome of ${row.ref}`, body: row.outcomeKind ? OUTCOME_LABEL[row.outcomeKind] : "Decided", link: LINK(row.id) }, by);
}

export async function decideCase(env: Env, tree: Tree, email: string, id: string, input: DecideIn) {
  const row = await caseRow(env, id);
  if (!(await insider(env, tree, email, row))) throw new InvoiceError("The outcome is decided by the investigator or a vault holder", 403);
  if (row.status !== "open" && row.status !== "investigating") throw new InvoiceError(`This case is ${row.status.replace("_", " ")}`, 409);
  const action = ACTION_OUTCOMES.includes(input.outcomeKind);
  if (action && row.kind !== "disciplinary") throw new InvoiceError("Disciplinary action follows a disciplinary case. Raise one about the person first.");
  const now = nowIso();
  if (action) {
    const s = await subjectOf(env, row.subjectEmployeeId!);
    const names = await namesOf(env, [email]);
    const flow = await startFlow(env, tree, {
      kind: "disciplinary",
      recordId: row.id,
      entityId: row.entityId,
      employeeId: s.id,
      subject: s.email,
      requester: email,
      requesterName: names.get(normaliseEmail(email)) || email,
      title: `${OUTCOME_LABEL[input.outcomeKind]} for ${s.name} (${row.ref})`,
      details: [
        { label: "Case", value: `${row.ref}: ${row.title}` },
        { label: "Proposed action", value: OUTCOME_LABEL[input.outcomeKind] },
        { label: "Findings", value: input.outcome.slice(0, 800) },
      ],
      facts: { flags: input.outcomeKind === "suspension" ? ["suspension"] : [] },
    });
    const next = { outcomeKind: input.outcomeKind, outcome: input.outcome, flowId: flow.id, status: flow.status === "approved" ? ("decided" as const) : ("awaiting_approval" as const), decidedAt: flow.status === "approved" ? now : null, updatedAt: now };
    await db(env).update(hrCases).set(next).where(eq(hrCases.id, id));
    if (next.status === "decided") await tellOutcome(env, { ...row, ...next }, email);
  } else {
    const next = { outcomeKind: input.outcomeKind, outcome: input.outcome, status: "decided" as const, decidedAt: now, updatedAt: now };
    await db(env).update(hrCases).set(next).where(eq(hrCases.id, id));
    await tellOutcome(env, { ...row, ...next }, email);
  }
  return row;
}

onFlow("disciplinary", {
  async approved(env, _tree, flow, by) {
    const [row] = await db(env).update(hrCases).set({ status: "decided", decidedAt: nowIso(), updatedAt: nowIso() }).where(and(eq(hrCases.id, flow.recordId), eq(hrCases.status, "awaiting_approval"))).returning();
    if (row) await tellOutcome(env, row, by);
  },
  async closed(env, _tree, flow, status) {
    const [row] = await db(env).update(hrCases).set({ status: "investigating", outcomeKind: null, flowId: null, updatedAt: nowIso() }).where(and(eq(hrCases.id, flow.recordId), eq(hrCases.status, "awaiting_approval"))).returning();
    if (row?.investigator) await notify(env, [row.investigator], { unitId: row.entityId, kind: "hr", recordId: row.id, title: `${row.ref}: action ${status}`, body: status === "declined" ? flow.decisionNote : "Withdrawn. The case is back with you.", link: LINK(row.id) });
  },
  link: (flow) => `/hr/cases/${flow.recordId}`,
});

export async function closeCase(env: Env, tree: Tree, email: string, id: string) {
  const row = await caseRow(env, id);
  if (!(await insider(env, tree, email, row))) throw new InvoiceError("Cases are closed by the investigator or a vault holder", 403);
  if (row.status !== "decided") throw new InvoiceError("A case is closed once its outcome is decided", 409);
  await db(env).update(hrCases).set({ status: "closed", closedAt: nowIso(), updatedAt: nowIso() }).where(eq(hrCases.id, id));
  return row;
}

// Centra HR, step 4: onboarding and exit checklists, and the assets each person holds
// (docs/HR-FRAMEWORK.md, 0.17 step 4).
//
// A checklist copies its steps from the templates (the group's, then the person's company's) when it
// starts, each due a number of days from the start date or the leaving date. Each step has an owner:
// HR officers, the employee, their line manager, or an office such as Head of IT. Where the owner
// has nobody, HR officers do it. HR may hand any step to a named person.
//
// Who may do what:
//   the step's people          move their own steps along (not started, in progress, done, blocked)
//   HR officers where they work start and close checklists, waive and hand over steps, and issue
//                               and settle assets; never on their own record
//   the person and their manager see the checklists and the assets
//
// Onboarding starts by itself when HR adds someone who joins within the last 30 days or later.
// Completing an exit needs every step done or waived, every item returned or settled, and the
// leaving date to have come; it marks the person as left from that date.
// It also closes their Centra sign-in (ending any sessions), ends their reporting lines and the
// offices they hold from the day after their last day, and tells HR who is left without a manager.
import { CHECKLIST_KIND_LABEL, EXIT_REASON_LABEL, type AssetAssignment, type Checklist, type ChecklistKind, type ChecklistSettings, type ChecklistTask, type ChecklistTemplate, type LifecycleBoard, type MyTask, type MyTasks, type PersonLifecycle } from "@finance-desk/contracts";
import { InvoiceError, isoToday, normaliseEmail } from "@finance-desk/core";
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";
import { whoLabel } from "../approvals";
import { assetAssignments, checklists, checklistTasks, checklistTemplates, employees, employment, fixedAssets, reportingLines, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso, savedAt } from "../http";
import { logActivity } from "../activity";
import { notify } from "../notify";
import { companyMdFor, officeHolderFor, OFFICE_KINDS } from "../org";
import type { Tree } from "../units";
import { keepersFor } from "./changes";
import { addMonths, daysBetween } from "./files";
import { adminScope, entityName } from "./leave";
import { currentOf, displayName, employeeRecord, hrAccess, keeps } from "./people";
import { lineManagerOf, routeOf } from "./lines";

type StartExitIn = z.output<typeof import("@finance-desk/contracts").StartExit>;
type StartOnboardingIn = z.output<typeof import("@finance-desk/contracts").StartOnboarding>;
type CloseIn = z.output<typeof import("@finance-desk/contracts").CloseChecklist>;
type TaskUpdateIn = z.output<typeof import("@finance-desk/contracts").TaskUpdate>;
type AssignIn = z.output<typeof import("@finance-desk/contracts").AssignTask>;
type IssueIn = z.output<typeof import("@finance-desk/contracts").IssueAsset>;
type SettleIn = z.output<typeof import("@finance-desk/contracts").SettleAsset>;
type TemplateIn = z.output<typeof import("@finance-desk/contracts").TemplateInput>;
type ChecklistRow = typeof checklists.$inferSelect;
type TaskRow = typeof checklistTasks.$inferSelect;
type AssetRow = typeof assetAssignments.$inferSelect;
type TemplateRow = typeof checklistTemplates.$inferSelect;

const db = (env: Env) => drizzle(env.DB);
const TASKS_PAGE = "next/hr/tasks";
const settled = (s: TaskRow["status"]) => s === "completed" || s === "waived";
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The person a checklist is about, read without an access check (the callers check). */
export interface Subject {
  id: string;
  name: string;
  status: "active" | "left";
  joinedOn: string;
  entityId: string;
  emailNorm: string | null;
  /** Their Centra sign-in, when linked and active. */
  email: string | null;
  /** Their group unit today (for a Company MD step at the holding company). */
  orgUnitId: string | null;
}

export async function subjectsFor(env: Env, ids: string[]): Promise<Map<string, Subject>> {
  if (!ids.length) return new Map();
  const [people, jobs] = await Promise.all([db(env).select().from(employees).where(inArray(employees.id, ids)), db(env).select().from(employment).where(inArray(employment.employeeId, ids))]);
  const norms = people.map((p) => p.emailNorm).filter((x): x is string => Boolean(x));
  const signIns = norms.length ? new Map((await db(env).select().from(users).where(and(inArray(users.emailNorm, norms), eq(users.active, 1)))).map((u) => [u.emailNorm, u.email])) : new Map<string, string>();
  const out = new Map<string, Subject>();
  for (const p of people) {
    const cur = currentOf(jobs.filter((j) => j.employeeId === p.id));
    if (!cur) continue;
    out.set(p.id, { id: p.id, name: displayName(p), status: p.status, joinedOn: p.joinedOn, entityId: cur.entityId, emailNorm: p.emailNorm, email: p.emailNorm ? (signIns.get(p.emailNorm) ?? null) : null, orgUnitId: cur.orgUnitId ?? null });
  }
  return out;
}

export async function subjectOf(env: Env, id: string) {
  const s = (await subjectsFor(env, [id])).get(id);
  if (!s) throw new InvoiceError("There is no employee with that staff ID", 404);
  return s;
}

export function ownerLabel(owner: string) {
  if (owner === "hr") return "HR officers";
  if (owner === "employee") return "The employee";
  return whoLabel(owner);
}

/** Works out who does each step, once per owner for each person. */
export class Actors {
  private cache = new Map<string, Promise<string[]>>();
  constructor(
    private env: Env,
    private tree: Tree,
  ) {}

  private people(owner: string, s: Subject): Promise<string[]> {
    const key = `${s.id}|${owner}`;
    let hit = this.cache.get(key);
    if (!hit) {
      hit = (async () => {
        if (owner === "hr") return keepersFor(this.env, this.tree, s.entityId);
        if (owner === "employee") return s.email ? [s.email] : [];
        if (owner === "rel:operational") {
          const m = routeOf(await lineManagerOf(this.env, s));
          return m ? [m] : [];
        }
        if (owner.startsWith("office:")) {
          const h = owner === "office:company_md" ? await companyMdFor(this.env, this.tree, s.entityId, { orgUnitId: s.orgUnitId, subject: s.email }) : await officeHolderFor(this.env, this.tree, s.entityId, owner.slice(7));
          return h ? [h.email] : [];
        }
        return [];
      })();
      this.cache.set(key, hit);
    }
    return hit;
  }

  /** The emails that can do a step now, and whether HR stands in for an empty owner. */
  async of(t: Pick<TaskRow, "owner" | "assignee">, s: Subject): Promise<{ emails: string[]; hrStandsIn: boolean }> {
    if (t.assignee) return { emails: [t.assignee], hrStandsIn: false };
    const emails = await this.people(t.owner, s);
    if (emails.length || t.owner === "hr") return { emails, hrStandsIn: false };
    return { emails: await this.people("hr", s), hrStandsIn: true };
  }
}

async function namesOf(env: Env, emails: string[]) {
  const norms = [...new Set(emails.map(normaliseEmail))];
  if (!norms.length) return new Map<string, string>();
  const rows = await db(env).select({ emailNorm: users.emailNorm, name: users.name }).from(users).where(inArray(users.emailNorm, norms));
  return new Map(rows.map((r) => [r.emailNorm, r.name || r.emailNorm]));
}

/** Who is looking: their HR roles, so each checklist knows whether they keep the person's record. */
interface Viewer {
  email: string;
  norm: string;
  access: Map<string, string>;
}

async function viewerOf(env: Env, tree: Tree, email: string): Promise<Viewer> {
  return { email, norm: normaliseEmail(email), access: await hrAccess(env, tree, email) };
}

const standing = (v: Viewer, s: Subject) => {
  const self = Boolean(s.emailNorm && s.emailNorm === v.norm);
  return { self, keep: keeps(v.access, s.entityId) && !self };
};

async function taskOut(env: Env, actors: Actors, v: Viewer, s: Subject, c: ChecklistRow, t: TaskRow, names: Map<string, string>, today: string): Promise<ChecklistTask> {
  const who = await actors.of(t, s);
  const { keep } = standing(v, s);
  const open = c.status === "open";
  const mine = who.emails.some((e) => normaliseEmail(e) === v.norm);
  return {
    id: t.id,
    checklistId: t.checklistId,
    title: t.title,
    detail: t.detail,
    owner: t.owner,
    ownerLabel: ownerLabel(t.owner),
    actors: who.emails.map((e) => names.get(normaliseEmail(e)) ?? e),
    hrStandsIn: who.hrStandsIn,
    assignee: t.assignee,
    dueOn: t.dueOn,
    overdue: open && !settled(t.status) && t.dueOn < today,
    status: t.status,
    note: t.note,
    doneBy: t.doneBy,
    doneAt: t.doneAt,
    can: { update: open && (keep || (mine && t.status !== "waived")), waive: open && keep, assign: open && keep },
  };
}

async function heldCount(env: Env, employeeId: string) {
  const rows = await db(env).select({ id: assetAssignments.id }).from(assetAssignments).where(and(eq(assetAssignments.employeeId, employeeId), eq(assetAssignments.status, "held")));
  return rows.length;
}

/** A checklist with its steps, for this viewer. */
async function checklistOut(env: Env, tree: Tree, actors: Actors, v: Viewer, s: Subject, c: ChecklistRow, today = isoToday()): Promise<Checklist> {
  const rows = await db(env).select().from(checklistTasks).where(eq(checklistTasks.checklistId, c.id)).orderBy(asc(checklistTasks.dueOn), asc(checklistTasks.sort));
  const emails: string[] = [];
  for (const t of rows) emails.push(...(await actors.of(t, s)).emails);
  const names = await namesOf(env, emails);
  const tasks = await Promise.all(rows.map((t) => taskOut(env, actors, v, s, c, t, names, today)));
  const open = c.status === "open";
  const blockers: string[] = [];
  if (open) {
    const left = rows.filter((t) => !settled(t.status)).length;
    if (left) blockers.push(`${left} step${left === 1 ? " is" : "s are"} not done or waived`);
    if (c.kind === "exit") {
      const held = await heldCount(env, s.id);
      if (held) blockers.push(`${held} item${held === 1 ? " is" : "s are"} still held: record ${held === 1 ? "it" : "each"} as returned, lost or written off`);
      if (c.anchorOn > today) blockers.push(`The leaving date, ${c.anchorOn}, hasn't come yet`);
    }
  }
  const { keep } = standing(v, s);
  const onComplete = open && c.kind === "exit" ? leavingSentences(await leavingPlan(env, s, c.anchorOn)) : [];
  return {
    id: c.id,
    employeeId: c.employeeId,
    employeeName: s.name,
    entityName: tree.byId.get(c.entityId)?.name ?? c.entityId,
    kind: c.kind,
    anchorOn: c.anchorOn,
    reason: c.reason,
    note: c.note,
    status: c.status,
    startedBy: c.startedBy,
    startedAt: c.startedAt,
    closedBy: c.closedBy,
    closedAt: c.closedAt,
    closeNote: c.closeNote,
    tasks,
    progress: { done: rows.filter((t) => settled(t.status)).length, total: rows.length, overdue: tasks.filter((t) => t.overdue).length },
    blockers,
    onComplete,
    can: { complete: open && keep && blockers.length === 0, cancel: open && keep },
  };
}

function assetOut(r: AssetRow, canSettle: boolean, today = isoToday()): AssetAssignment {
  return {
    id: r.id,
    employeeId: r.employeeId,
    fixedAssetId: r.fixedAssetId,
    item: r.item,
    serial: r.serial,
    issuedOn: r.issuedOn,
    conditionOut: r.conditionOut,
    expectedReturnOn: r.expectedReturnOn,
    overdue: r.status === "held" && Boolean(r.expectedReturnOn && r.expectedReturnOn < today),
    status: r.status,
    settledOn: r.settledOn,
    conditionIn: r.conditionIn,
    settleNote: r.settleNote,
    issuedBy: r.issuedBy,
    settledBy: r.settledBy,
    can: { settle: canSettle && r.status === "held" },
  };
}

/** Fixed assets this person's company may issue: in its company chain, not disposed, not held. */
async function freeAssetsFor(env: Env, tree: Tree, s: Subject) {
  const chain = tree.chain(s.entityId).map((u) => u.id);
  const [rows, held] = await Promise.all([
    db(env).select().from(fixedAssets).where(and(inArray(fixedAssets.entityId, chain), isNull(fixedAssets.disposedOn))),
    db(env).select({ id: assetAssignments.fixedAssetId }).from(assetAssignments).where(eq(assetAssignments.status, "held")),
  ]);
  const taken = new Set(held.map((h) => h.id));
  return rows.filter((r) => !taken.has(r.id)).map((r) => ({ id: r.id, name: r.name, serial: r.serial, entityName: tree.byId.get(r.entityId)?.name ?? r.entityId }));
}

async function reportsOf(env: Env, s: Subject, today = isoToday()) {
  const rows = await db(env)
    .select({ id: reportingLines.id })
    .from(reportingLines)
    .where(
      and(
        s.emailNorm ? or(eq(reportingLines.managerEmployeeId, s.id), eq(reportingLines.managerNorm, s.emailNorm)) : eq(reportingLines.managerEmployeeId, s.id),
        lte(reportingLines.startsOn, today),
        or(isNull(reportingLines.endsOn), gt(reportingLines.endsOn, today)),
      ),
    );
  return rows.length;
}

/** Checklists and assets on one employee's record, for anyone who can open it. */
export async function personLifecycle(env: Env, tree: Tree, email: string, employeeId: string): Promise<PersonLifecycle> {
  await employeeRecord(env, tree, email, employeeId); // throws if they can't see the record
  const s = await subjectOf(env, employeeId);
  const v = await viewerOf(env, tree, email);
  const { keep } = standing(v, s);
  const actors = new Actors(env, tree);
  const [rows, assets] = await Promise.all([
    db(env).select().from(checklists).where(eq(checklists.employeeId, employeeId)).orderBy(desc(checklists.startedAt)),
    db(env).select().from(assetAssignments).where(eq(assetAssignments.employeeId, employeeId)).orderBy(desc(assetAssignments.issuedOn), desc(assetAssignments.issuedAt)),
  ]);
  const open = (k: ChecklistKind) => rows.some((r) => r.kind === k && r.status === "open");
  const active = s.status === "active";
  return {
    checklists: await Promise.all(rows.map((r) => checklistOut(env, tree, actors, v, s, r))),
    assets: assets.map((a) => assetOut(a, keep)),
    freeAssets: keep && active ? await freeAssetsFor(env, tree, s) : [],
    reports: await reportsOf(env, s),
    can: { startOnboarding: keep && active && !open("onboarding"), startExit: keep && active && !open("exit"), issue: keep && active },
  };
}

/** HR officers where the person works may act, never on their own record. */
async function keeperOf(env: Env, tree: Tree, email: string, s: Subject, what: string) {
  const v = await viewerOf(env, tree, email);
  const st = standing(v, s);
  if (st.self) throw new InvoiceError(`Someone else in HR must ${what} on your own record`, 403);
  if (!st.keep) throw new InvoiceError(`You need the HR officer or HR admin role where ${s.name} works to ${what}`, 403);
  return v;
}

/** The templates that apply to a company: the group's, then those on its companies and units. */
async function templatesFor(env: Env, tree: Tree, kind: ChecklistKind, entityId: string) {
  const chain = new Set(tree.chain(entityId).map((u) => u.id));
  const rows = await db(env).select().from(checklistTemplates).where(and(eq(checklistTemplates.kind, kind), eq(checklistTemplates.active, true)));
  return rows.filter((t) => t.entityId === null || chain.has(t.entityId)).sort((a, b) => a.dueDays - b.dueDays || a.sort - b.sort);
}

/** Tell each person with steps on a new checklist, once each. */
async function tellActors(env: Env, tree: Tree, s: Subject, c: ChecklistRow, rows: TaskRow[], by: string) {
  const actors = new Actors(env, tree);
  const counts = new Map<string, { email: string; n: number }>();
  for (const t of rows) {
    for (const e of (await actors.of(t, s)).emails) {
      const k = normaliseEmail(e);
      counts.set(k, { email: e, n: (counts.get(k)?.n ?? 0) + 1 });
    }
  }
  const what = c.kind === "exit" ? `${s.name}'s exit` : `${s.name}'s onboarding`;
  for (const { email, n } of counts.values()) {
    const own = s.emailNorm === normaliseEmail(email);
    await notify(
      env,
      [email],
      {
        unitId: c.entityId,
        kind: "hr",
        recordId: c.id,
        title: own ? `${n} step${n === 1 ? "" : "s"} for your ${c.kind === "exit" ? "exit" : "onboarding"}` : `${n} step${n === 1 ? "" : "s"} for ${what}`,
        body: c.kind === "exit" ? `Leaving on ${c.anchorOn}.` : `Starting on ${c.anchorOn}.`,
        link: TASKS_PAGE,
      },
      by,
    );
  }
}

async function startChecklist(env: Env, tree: Tree, by: string, s: Subject, kind: ChecklistKind, anchorOn: string, reason: string, note: string) {
  const [already] = await db(env).select({ id: checklists.id }).from(checklists).where(and(eq(checklists.employeeId, s.id), eq(checklists.kind, kind), eq(checklists.status, "open"))).limit(1);
  if (already) throw new InvoiceError(`${s.name} already has ${kind === "exit" ? "an exit" : "an onboarding"} under way`, 409);
  const templates = await templatesFor(env, tree, kind, s.entityId);
  const now = nowIso();
  const c: ChecklistRow = { id: crypto.randomUUID(), employeeId: s.id, kind, entityId: s.entityId, anchorOn, reason, note, status: "open", startedBy: by, startedAt: savedAt(), closedBy: null, closedAt: null, closeNote: "" };
  const tasks: TaskRow[] = templates.map((t: TemplateRow, i) => ({
    id: crypto.randomUUID(),
    checklistId: c.id,
    templateId: t.id,
    title: t.title,
    detail: t.detail,
    owner: t.owner,
    assignee: null,
    dueOn: plusDays(anchorOn, t.dueDays),
    status: "not_started",
    note: "",
    sort: i,
    doneBy: null,
    doneAt: null,
    updatedBy: by,
    updatedAt: now,
  }));
  await db(env).batch([db(env).insert(checklists).values(c), ...tasks.map((t) => db(env).insert(checklistTasks).values(t))]);
  await tellActors(env, tree, s, c, tasks, by);
  return c;
}

export async function startOnboarding(env: Env, tree: Tree, email: string, employeeId: string, input: StartOnboardingIn) {
  const s = await subjectOf(env, employeeId);
  const v = await keeperOf(env, tree, email, s, "start an onboarding");
  if (s.status !== "active") throw new InvoiceError(`${s.name} has left`, 409);
  const c = await startChecklist(env, tree, email, s, "onboarding", input.startsOn ?? s.joinedOn, "", input.note);
  return checklistOut(env, tree, new Actors(env, tree), v, s, c);
}

/**
 * Start onboarding for someone HR has just added, if they join within the last 30 days or later.
 * People added for the record long after they joined don't need one. Returns null if none started.
 */
export async function autoOnboard(env: Env, tree: Tree, email: string, employeeId: string, today = isoToday()) {
  const s = await subjectOf(env, employeeId);
  if (daysBetween(s.joinedOn, today) > 30) return null;
  if (!(await templatesFor(env, tree, "onboarding", s.entityId)).length) return null;
  return startChecklist(env, tree, email, s, "onboarding", s.joinedOn, "", "");
}

export async function startExit(env: Env, tree: Tree, email: string, employeeId: string, input: StartExitIn) {
  const s = await subjectOf(env, employeeId);
  const v = await keeperOf(env, tree, email, s, "start an exit");
  if (s.status !== "active") throw new InvoiceError(`${s.name} has already left`, 409);
  if (input.leavingOn < s.joinedOn) throw new InvoiceError(`The leaving date can't be before they joined (${s.joinedOn})`);
  if (input.leavingOn > addMonths(isoToday(), 12)) throw new InvoiceError("The leaving date is more than a year away");
  const c = await startChecklist(env, tree, email, s, "exit", input.leavingOn, input.reason, input.note);
  return checklistOut(env, tree, new Actors(env, tree), v, s, c);
}

async function checklistRow(env: Env, id: string) {
  const [row] = await db(env).select().from(checklists).where(eq(checklists.id, id)).limit(1);
  if (!row) throw new InvoiceError("There is no such checklist", 404);
  return row;
}

/** What completing an exit does to the leaver's access and lines, worked out before it happens. */
interface LeavingPlan {
  signIn: boolean;
  ownLines: number;
  reports: { employeeId: string | null; name: string }[];
  offices: { id: string; title: string; entityId: string }[];
  endsOn: string;
}

async function leavingPlan(env: Env, s: Subject, lastDay: string): Promise<LeavingPlan> {
  const endsOn = plusDays(lastDay, 1);
  const norm = s.emailNorm ?? "";
  const open = (col: string) => `${col} IS NULL OR ${col} > ?`;
  // Lines are theirs by staff record, or by sign-in on lines not yet tied to a record.
  const own = "(r.employee_id = ? OR (r.employee_id IS NULL AND r.email_norm = ?))";
  const theirs = "(r.manager_employee_id = ? OR (r.manager_employee_id IS NULL AND r.manager_norm = ?))";
  const [user, mine, reports, offices] = await Promise.all([
    norm ? env.DB.prepare("SELECT active FROM users WHERE email_norm = ?").bind(norm).first<{ active: number }>() : null,
    env.DB.prepare(`SELECT COUNT(*) AS n FROM reporting_lines r WHERE ${own} AND (${open("r.ends_on")})`).bind(s.id, norm, endsOn).first<{ n: number }>(),
    env.DB.prepare(
      `SELECT DISTINCT r.employee_id, COALESCE(NULLIF(TRIM(COALESCE(NULLIF(e.preferred_name, ''), e.first_name) || ' ' || e.last_name), ''), NULLIF(u.name, ''), r.email_norm) AS name
       FROM reporting_lines r LEFT JOIN employees e ON e.id = r.employee_id LEFT JOIN users u ON u.email_norm = r.email_norm
       WHERE ${theirs} AND r.line = 'operational' AND (${open("r.ends_on")}) ORDER BY name`,
    )
      .bind(s.id, norm, endsOn)
      .all<{ employee_id: string | null; name: string }>(),
    norm
      ? env.DB.prepare(`SELECT DISTINCT o.id, o.title, o.entity_id FROM office_holders h JOIN offices o ON o.id = h.office_id WHERE h.email_norm = ? AND (${open("h.ends_on")}) ORDER BY o.title`).bind(norm, endsOn).all<{ id: string; title: string; entity_id: string }>()
      : { results: [] as { id: string; title: string; entity_id: string }[] },
  ]);
  return {
    signIn: Boolean(user?.active),
    ownLines: mine?.n ?? 0,
    reports: reports.results.map((r) => ({ employeeId: r.employee_id, name: r.name })),
    offices: offices.results.map((o) => ({ id: o.id, title: o.title, entityId: o.entity_id })),
    endsOn,
  };
}

const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function leavingSentences(p: LeavingPlan): string[] {
  const out: string[] = [];
  if (p.signIn) out.push("Their Centra sign-in is closed and any open sessions end.");
  if (p.ownLines) out.push(`Their own reporting line${p.ownLines === 1 ? "" : "s"} end${p.ownLines === 1 ? "s" : ""}.`);
  if (p.reports.length) out.push(`${listOf(p.reports.map((r) => r.name))} ${p.reports.length === 1 ? "reports" : "report"} to them and will have no line manager until you set a new one in Reporting lines.`);
  if (p.offices.length) out.push(`They stop holding ${listOf(p.offices.map((o) => o.title))}; approvals go to whoever stands in until a new holder is named.`);
  return out;
}

/** Closes a leaver's access once their exit completes: sign-in, sessions, reporting lines, offices. */
async function closeLeaver(env: Env, tree: Tree, by: string, s: Subject, lastDay: string) {
  const p = await leavingPlan(env, s, lastDay);
  const norm = s.emailNorm ?? "";
  const now = nowIso();
  const end = p.endsOn;
  const mine = "(employee_id = ? OR manager_employee_id = ? OR (employee_id IS NULL AND email_norm = ?) OR (manager_employee_id IS NULL AND manager_norm = ?))";
  await env.DB.batch([
    // Lines that would only start after they leave are dropped; the rest end the day after.
    env.DB.prepare(`DELETE FROM reporting_lines WHERE ${mine} AND starts_on >= ?`).bind(s.id, s.id, norm, norm, end),
    env.DB.prepare(`UPDATE reporting_lines SET ends_on = ? WHERE ${mine} AND (ends_on IS NULL OR ends_on > ?)`).bind(end, s.id, s.id, norm, norm, end),
    ...(norm
      ? [
          env.DB.prepare("UPDATE users SET active = 0, updated_at = ? WHERE email_norm = ?").bind(now, norm),
          env.DB.prepare("DELETE FROM sessions WHERE email IN (SELECT email FROM users WHERE email_norm = ?)").bind(norm),
          env.DB.prepare("DELETE FROM office_holders WHERE email_norm = ? AND starts_on >= ?").bind(norm, end),
          env.DB.prepare("UPDATE office_holders SET ends_on = ? WHERE email_norm = ? AND (ends_on IS NULL OR ends_on > ?)").bind(end, norm, end),
          // Nobody stands in for them, and they stand in for nobody, once they have gone.
          env.DB.prepare("UPDATE acting_managers SET ended_by = ?, ended_at = ? WHERE (manager_norm = ? OR acting_norm = ?) AND ended_at IS NULL AND last_day >= ?").bind(by, now, norm, norm, end),
        ]
      : []),
  ]);
  const what = leavingSentences(p);
  if (what.length) await logActivity(env, { unitId: s.entityId, kind: "hr", recordId: s.id, action: "leaver", summary: `Closed ${s.name}'s access on leaving: ${what.join(" ")}`, actor: by });
  if (p.reports.length) {
    await notify(env, await keepersFor(env, tree, s.entityId), { unitId: s.entityId, kind: "hr", recordId: s.id, title: `${p.reports.length === 1 ? "1 person needs" : `${p.reports.length} people need`} a new line manager`, body: `${s.name} has left. ${listOf(p.reports.map((r) => r.name))} reported to them. Set a new line manager in Reporting lines.`, link: "next/hr/lines" }, by);
  }
  return p;
}

export async function completeChecklist(env: Env, tree: Tree, email: string, id: string, input: CloseIn) {
  const c = await checklistRow(env, id);
  const s = await subjectOf(env, c.employeeId);
  const v = await keeperOf(env, tree, email, s, `complete ${c.kind === "exit" ? "an exit" : "an onboarding"}`);
  if (c.status !== "open") throw new InvoiceError(`This ${c.kind} is already ${c.status}`, 409);
  const actors = new Actors(env, tree);
  const before = await checklistOut(env, tree, actors, v, s, c);
  if (before.blockers.length) throw new InvoiceError(`Not yet: ${before.blockers.join("; ")}.`, 409);
  const set = { status: "completed" as const, closedBy: email, closedAt: nowIso(), closeNote: input.note };
  const done = await db(env)
    .update(checklists)
    .set(set)
    .where(and(eq(checklists.id, id), eq(checklists.status, "open")))
    .returning({ id: checklists.id });
  if (!done.length) throw new InvoiceError("Someone else closed this checklist just now", 409);
  if (c.kind === "exit") {
    await db(env).update(employees).set({ status: "left", leftOn: c.anchorOn, updatedAt: nowIso() }).where(eq(employees.id, s.id));
    await closeLeaver(env, tree, email, s, c.anchorOn);
  }
  return checklistOut(env, tree, actors, v, { ...s, status: c.kind === "exit" ? "left" : s.status }, { ...c, ...set });
}

export async function cancelChecklist(env: Env, tree: Tree, email: string, id: string, input: CloseIn) {
  const c = await checklistRow(env, id);
  const s = await subjectOf(env, c.employeeId);
  const v = await keeperOf(env, tree, email, s, `cancel ${c.kind === "exit" ? "an exit" : "an onboarding"}`);
  if (c.status !== "open") throw new InvoiceError(`This ${c.kind} is already ${c.status}`, 409);
  if (!input.note) throw new InvoiceError(c.kind === "exit" ? "Say why the exit is cancelled, for example that the resignation was withdrawn" : "Say why the onboarding is cancelled");
  const set = { status: "cancelled" as const, closedBy: email, closedAt: nowIso(), closeNote: input.note };
  await db(env).update(checklists).set(set).where(eq(checklists.id, id));
  return checklistOut(env, tree, new Actors(env, tree), v, s, { ...c, ...set });
}

async function taskContext(env: Env, tree: Tree, email: string, id: string) {
  const [t] = await db(env).select().from(checklistTasks).where(eq(checklistTasks.id, id)).limit(1);
  if (!t) throw new InvoiceError("There is no such step", 404);
  const c = await checklistRow(env, t.checklistId);
  const s = await subjectOf(env, c.employeeId);
  const v = await viewerOf(env, tree, email);
  const actors = new Actors(env, tree);
  return { t, c, s, v, actors };
}

async function oneTask(env: Env, tree: Tree, x: { t: TaskRow; c: ChecklistRow; s: Subject; v: Viewer; actors: Actors }) {
  const who = await x.actors.of(x.t, x.s);
  return taskOut(env, x.actors, x.v, x.s, x.c, x.t, await namesOf(env, who.emails), isoToday());
}

export async function updateTask(env: Env, tree: Tree, email: string, id: string, input: TaskUpdateIn) {
  const x = await taskContext(env, tree, email, id);
  const out = await oneTask(env, tree, x);
  if (x.c.status !== "open") throw new InvoiceError(`This ${x.c.kind} is ${x.c.status}, so its steps can't change`, 409);
  if (input.status === "waived" && !out.can.waive) throw new InvoiceError("Only HR officers where the person works can waive a step", 403);
  if (!out.can.update) throw new InvoiceError(x.t.status === "waived" ? "HR waived this step; only HR can bring it back" : "This step is for someone else", 403);
  const done = input.status === "completed";
  const set = { status: input.status, note: input.note, doneBy: done ? (x.t.status === "completed" ? x.t.doneBy : email) : null, doneAt: done ? (x.t.status === "completed" ? x.t.doneAt : nowIso()) : null, updatedBy: email, updatedAt: nowIso() };
  await db(env).update(checklistTasks).set(set).where(eq(checklistTasks.id, id));
  const t = { ...x.t, ...set };
  // The last step settled: tell HR, who complete the checklist.
  if (settled(t.status) && !settled(x.t.status)) {
    const rest = await db(env).select({ status: checklistTasks.status }).from(checklistTasks).where(eq(checklistTasks.checklistId, x.c.id));
    if (rest.every((r) => settled(r.status))) {
      await notify(
        env,
        await keepersFor(env, tree, x.c.entityId),
        { unitId: x.c.entityId, kind: "hr", recordId: x.c.id, title: `Every step of ${x.s.name}'s ${x.c.kind === "exit" ? "exit" : "onboarding"} is done`, body: "Complete it on their record.", link: `next/hr/people/${x.s.id}` },
        email,
      );
    }
  }
  return { task: await oneTask(env, tree, { ...x, t }), checklist: x.c, subject: x.s };
}

export async function assignTask(env: Env, tree: Tree, email: string, id: string, input: AssignIn) {
  const x = await taskContext(env, tree, email, id);
  const out = await oneTask(env, tree, x);
  if (!out.can.assign) throw new InvoiceError(x.c.status !== "open" ? `This ${x.c.kind} is ${x.c.status}` : "Only HR officers where the person works can hand a step to someone", 403);
  let assignee: string | null = null;
  if (input.email) {
    const [u] = await db(env).select().from(users).where(eq(users.emailNorm, normaliseEmail(input.email))).limit(1);
    if (!u || !u.active) throw new InvoiceError(`${input.email} has no active Centra sign-in`);
    assignee = u.email;
  }
  await db(env).update(checklistTasks).set({ assignee, updatedBy: email, updatedAt: nowIso() }).where(eq(checklistTasks.id, id));
  if (assignee) {
    await notify(env, [assignee], { unitId: x.c.entityId, kind: "hr", recordId: x.c.id, title: `A step for ${x.s.name}'s ${x.c.kind === "exit" ? "exit" : "onboarding"}`, body: `${x.t.title}, due ${x.t.dueOn}.`, link: TASKS_PAGE }, email);
  }
  return { task: await oneTask(env, tree, { ...x, t: { ...x.t, assignee } }), checklist: x.c, subject: x.s };
}

/** The open steps waiting for this person on anyone's checklist, and their own open checklists. */
export async function myTasks(env: Env, tree: Tree, email: string, today = isoToday()): Promise<MyTasks> {
  const v = await viewerOf(env, tree, email);
  const open = await db(env).select().from(checklists).where(eq(checklists.status, "open"));
  const subjects = await subjectsFor(env, [...new Set(open.map((c) => c.employeeId))]);
  const actors = new Actors(env, tree);
  const tasks: MyTask[] = [];
  const mine: Checklist[] = [];
  for (const c of open) {
    const s = subjects.get(c.employeeId);
    if (!s) continue;
    if (s.emailNorm === v.norm) mine.push(await checklistOut(env, tree, actors, v, s, c, today));
    const rows = await db(env).select().from(checklistTasks).where(eq(checklistTasks.checklistId, c.id));
    for (const t of rows) {
      if (settled(t.status)) continue;
      const who = await actors.of(t, s);
      if (!who.emails.some((e) => normaliseEmail(e) === v.norm)) continue;
      const out = await taskOut(env, actors, v, s, c, t, await namesOf(env, who.emails), today);
      tasks.push({ ...out, employeeId: s.id, employeeName: s.name, kind: c.kind, anchorOn: c.anchorOn });
    }
  }
  tasks.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.employeeName.localeCompare(b.employeeName));
  return { tasks, mine };
}

/** Open checklists, and items overdue for return, where this person keeps HR records. */
export async function lifecycleBoard(env: Env, tree: Tree, email: string, today = isoToday()): Promise<LifecycleBoard> {
  const v = await viewerOf(env, tree, email);
  if (![...v.access.values()].some((r) => r === "officer" || r === "admin")) throw new InvoiceError("Onboarding and exits are for HR officers and admins", 403);
  const [open, held] = await Promise.all([db(env).select().from(checklists).where(eq(checklists.status, "open")).orderBy(asc(checklists.anchorOn)), db(env).select().from(assetAssignments).where(eq(assetAssignments.status, "held"))]);
  const subjects = await subjectsFor(env, [...new Set([...open.map((c) => c.employeeId), ...held.map((a) => a.employeeId)])]);
  const kept = (id: string) => {
    const s = subjects.get(id);
    return s && keeps(v.access, s.entityId) ? s : null;
  };
  const actors = new Actors(env, tree);
  const out: LifecycleBoard["open"] = [];
  for (const c of open) {
    const s = kept(c.employeeId);
    if (!s) continue;
    const { tasks, ...rest } = await checklistOut(env, tree, actors, v, s, c, today);
    const next = tasks.find((t) => !settled(t.status));
    out.push({ ...rest, nextDue: next ? { title: next.title, dueOn: next.dueOn } : null });
  }
  const mineHeld = held.filter((a) => kept(a.employeeId));
  return {
    open: out,
    assetsOverdue: mineHeld
      .filter((a) => a.expectedReturnOn && a.expectedReturnOn < today)
      .map((a) => ({ ...assetOut(a, !standing(v, subjects.get(a.employeeId)!).self, today), employeeName: subjects.get(a.employeeId)!.name })),
    assetsHeld: mineHeld.length,
  };
}

export async function issueAsset(env: Env, tree: Tree, email: string, employeeId: string, input: IssueIn) {
  const s = await subjectOf(env, employeeId);
  await keeperOf(env, tree, email, s, "issue equipment");
  if (s.status !== "active") throw new InvoiceError(`${s.name} has left`, 409);
  let item = input.item;
  let serial = input.serial;
  if (input.fixedAssetId) {
    const [a] = await db(env).select().from(fixedAssets).where(eq(fixedAssets.id, input.fixedAssetId)).limit(1);
    if (!a) throw new InvoiceError("That asset isn't in the register", 404);
    if (a.disposedOn) throw new InvoiceError(`${a.name} was disposed of on ${a.disposedOn}`, 409);
    if (!tree.chain(s.entityId).some((u) => u.id === a.entityId)) throw new InvoiceError(`${a.name} belongs to ${tree.byId.get(a.entityId)?.name ?? a.entityId}, not ${s.name}'s company`);
    const [holder] = await db(env).select().from(assetAssignments).where(and(eq(assetAssignments.fixedAssetId, a.id), eq(assetAssignments.status, "held"))).limit(1);
    if (holder) {
      const other = (await subjectsFor(env, [holder.employeeId])).get(holder.employeeId);
      throw new InvoiceError(`${a.name} is held by ${other?.name ?? holder.employeeId}. Record it as returned first.`, 409);
    }
    item = item || a.name;
    serial = serial || a.serial;
  }
  if (input.expectedReturnOn && input.expectedReturnOn < input.issuedOn) throw new InvoiceError("The return date must be after the issue date");
  const row: AssetRow = {
    id: crypto.randomUUID(),
    employeeId,
    fixedAssetId: input.fixedAssetId,
    item,
    serial,
    issuedOn: input.issuedOn,
    conditionOut: input.conditionOut,
    expectedReturnOn: input.expectedReturnOn,
    status: "held",
    settledOn: null,
    conditionIn: "",
    settleNote: "",
    issuedBy: email,
    issuedAt: savedAt(),
    settledBy: null,
    settledAt: null,
  };
  await db(env).insert(assetAssignments).values(row);
  return { asset: assetOut(row, true), subject: s };
}

export async function settleAsset(env: Env, tree: Tree, email: string, id: string, input: SettleIn) {
  const [r] = await db(env).select().from(assetAssignments).where(eq(assetAssignments.id, id)).limit(1);
  if (!r) throw new InvoiceError("There is no such item", 404);
  const s = await subjectOf(env, r.employeeId);
  await keeperOf(env, tree, email, s, "record equipment coming back");
  if (r.status !== "held") throw new InvoiceError(`This was already recorded as ${r.status.replace("_", " ")}`, 409);
  if (input.on < r.issuedOn) throw new InvoiceError(`That is before it was issued (${r.issuedOn})`);
  if (input.on > isoToday()) throw new InvoiceError("That date is in the future");
  const set = { status: input.status, settledOn: input.on, conditionIn: input.conditionIn, settleNote: input.note, settledBy: email, settledAt: nowIso() };
  const done = await db(env)
    .update(assetAssignments)
    .set(set)
    .where(and(eq(assetAssignments.id, id), eq(assetAssignments.status, "held")))
    .returning({ id: assetAssignments.id });
  if (!done.length) throw new InvoiceError("Someone else recorded this just now", 409);
  return { asset: assetOut({ ...r, ...set }, true), subject: s };
}

// Checklist settings: the group's steps are set by an HR admin on the group; a company's own steps
// by an HR admin there. HR officers can read them.

const OWNERS = (): { id: string; label: string }[] => [
  { id: "hr", label: "HR officers" },
  { id: "employee", label: "The employee" },
  { id: "rel:operational", label: "Their line manager" },
  ...Object.entries(OFFICE_KINDS).map(([k, t]) => ({ id: `office:${k}`, label: t })),
];

function templateOut(tree: Tree, t: TemplateRow, canEdit: boolean): ChecklistTemplate {
  return { id: t.id, kind: t.kind, entityId: t.entityId, entityName: entityName(tree, t.entityId), title: t.title, detail: t.detail, owner: t.owner, ownerLabel: ownerLabel(t.owner), dueDays: t.dueDays, sort: t.sort, can: { edit: canEdit } };
}

export async function checklistSettings(env: Env, tree: Tree, email: string): Promise<ChecklistSettings> {
  const s = await adminScope(env, tree, email);
  if (![...s.access.values()].some((r) => r === "officer" || r === "admin")) throw new InvoiceError("Checklist settings are for HR officers and admins", 403);
  const rows = await db(env).select().from(checklistTemplates).where(eq(checklistTemplates.active, true));
  return {
    templates: rows
      .filter((t) => t.entityId === null || s.access.has(t.entityId))
      .sort((a, b) => a.kind.localeCompare(b.kind) || (a.entityId ?? "").localeCompare(b.entityId ?? "") || a.dueDays - b.dueDays || a.sort - b.sort)
      .map((t) => templateOut(tree, t, s.isAdmin(t.entityId))),
    owners: OWNERS(),
    adminUnits: [...tree.byId.values()].filter((u) => s.access.get(u.id) === "admin").map((u) => ({ id: u.id, name: u.name })),
    groupAdmin: s.groupAdmin,
  };
}

async function checkTemplate(env: Env, tree: Tree, email: string, input: TemplateIn) {
  if (input.entityId && !tree.byId.has(input.entityId)) throw new InvoiceError("That company does not exist");
  if (input.owner.startsWith("office:") && !OFFICE_KINDS[input.owner.slice(7)]) throw new InvoiceError("There is no such office");
  const s = await adminScope(env, tree, email);
  if (!s.isAdmin(input.entityId)) throw new InvoiceError(input.entityId ? `Steps for ${entityName(tree, input.entityId)} need the HR admin role there` : "Group steps are set by an HR admin for the whole group", 403);
  return s;
}

export async function addTemplate(env: Env, tree: Tree, email: string, input: TemplateIn) {
  await checkTemplate(env, tree, email, input);
  const row: TemplateRow = { id: crypto.randomUUID(), ...input, active: true, updatedBy: email, updatedAt: nowIso() };
  await db(env).insert(checklistTemplates).values(row);
  return templateOut(tree, row, true);
}

async function templateRow(env: Env, id: string) {
  const [row] = await db(env).select().from(checklistTemplates).where(and(eq(checklistTemplates.id, id), eq(checklistTemplates.active, true))).limit(1);
  if (!row) throw new InvoiceError("There is no such step", 404);
  return row;
}

export async function editTemplate(env: Env, tree: Tree, email: string, id: string, input: TemplateIn) {
  const old = await templateRow(env, id);
  const s = await checkTemplate(env, tree, email, input);
  if (!s.isAdmin(old.entityId)) throw new InvoiceError("Changing this step needs the HR admin role where it applies", 403);
  const row = { ...old, ...input, updatedBy: email, updatedAt: nowIso() };
  await db(env).update(checklistTemplates).set(row).where(eq(checklistTemplates.id, id));
  return templateOut(tree, row, true);
}

/** Checklists already started keep their copy of the step. */
export async function removeTemplate(env: Env, tree: Tree, email: string, id: string) {
  const old = await templateRow(env, id);
  if (!(await adminScope(env, tree, email)).isAdmin(old.entityId)) throw new InvoiceError("Removing this step needs the HR admin role where it applies", 403);
  await db(env).update(checklistTemplates).set({ active: false, updatedBy: email, updatedAt: nowIso() }).where(eq(checklistTemplates.id, id));
  return templateOut(tree, old, true);
}

export const kindWord = (k: ChecklistKind) => CHECKLIST_KIND_LABEL[k].toLowerCase();
export const reasonWord = (r: string) => EXIT_REASON_LABEL[r as keyof typeof EXIT_REASON_LABEL]?.toLowerCase() ?? r;

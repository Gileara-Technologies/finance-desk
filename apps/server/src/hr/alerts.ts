// Centra HR's expiry alerts, sent each morning before the digest (docs/HR-FRAMEWORK.md, step 2).
//
//   A contract ending, while its renewal is undecided: 60, 30 and 7 days before, to HR, and to the
//   line manager until they have recommended renewing it or not.
//   A probation ending unconfirmed: 14 days before and on the day, to HR and the line manager.
//   A document expiring: 30 days before and once expired, to HR and the person; a training
//   certificate also 60 days before.
//   A checklist step overdue (step 4): the day after it was due, to whoever does it.
//   An item not back by its return date: the day after, to HR and the person.
//
// Each stage goes out once (hr_alerts_sent). Extending a contract or replacing a document's expiry
// date sets new keys, so the alerts start again for the new date.
import { DOCUMENT_CATEGORY_LABEL } from "@finance-desk/contracts";
import { isoToday, normaliseEmail } from "@finance-desk/core";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { alertsSent, assetAssignments, checklists, checklistTasks, contracts, documents, users } from "../db/hr";
import type { Env } from "../env";
import { nowIso } from "../http";
import { notify } from "../notify";
import { Tree } from "../units";
import { keepersFor } from "./changes";
import { activeStaff, contractOut, daysBetween } from "./files";
import { Actors, subjectsFor } from "./lifecycle";
import { lineManagerOf, routeOf } from "./lines";
import { courseTitles } from "./training";

const db = (env: Env) => drizzle(env.DB);
const DUE_PAGE = "next/hr/contracts";

/** The stage an alert is at: the smallest threshold not yet passed, or null if none applies. */
export function stageOf(daysLeft: number, thresholds: number[], keepAfter = 0): number | null {
  if (daysLeft < -keepAfter) return null;
  const sorted = [...thresholds].sort((a, b) => a - b);
  return sorted.find((t) => daysLeft <= t) ?? null;
}

/** Claim an alert key; false if it was sent before. */
async function claim(env: Env, key: string): Promise<boolean> {
  const rows = await db(env).insert(alertsSent).values({ key, sentAt: nowIso() }).onConflictDoNothing().returning({ key: alertsSent.key });
  return rows.length > 0;
}

const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : n < 0 ? `${-n} day${n === -1 ? "" : "s"} ago` : `in ${n} days`);

export async function sendHrAlerts(env: Env, today = isoToday()): Promise<number> {
  const tree = await Tree.load(env);
  const staff = await activeStaff(env, tree);
  if (!staff.size) return 0;
  const ids = [...staff.keys()];
  let sent = 0;

  const rows = await db(env).select().from(contracts).where(inArray(contracts.employeeId, ids));
  for (const r of rows) {
    const c = contractOut(r, today);
    const who = staff.get(r.employeeId)!;
    if (c.status === "ended") continue;
    if (c.endsOn && c.daysLeft !== null && c.renewal === "undecided") {
      const stage = stageOf(c.daysLeft, [60, 30, 7]);
      if (stage !== null && (await claim(env, `contract:${r.id}:${c.endsOn}:${stage}`))) {
        await notify(env, await keepersFor(env, tree, who.entityId), {
          unitId: who.entityId,
          kind: "hr",
          recordId: r.id,
          title: `${who.name}'s contract ends ${inDays(c.daysLeft)}`,
          body: `Ends ${c.endsOn}. Decide whether it is renewed.${c.recommendation ? ` The line manager recommends ${c.recommendation === "renew" ? "renewing it" : "not renewing it"}.` : ""}`,
          link: DUE_PAGE,
        });
        if (!c.recommendation) {
          const manager = routeOf(await lineManagerOf(env, { id: r.employeeId, emailNorm: who.emailNorm }, today));
          if (manager) await notify(env, [manager], { unitId: who.entityId, kind: "hr", recordId: r.id, title: `${who.name}'s contract ends ${inDays(c.daysLeft)}`, body: "Tell HR whether you recommend renewing it.", link: "next/hr/documents" });
        }
        sent++;
      }
    }
    if (c.probationEndsOn && !c.probationConfirmedOn) {
      const left = daysBetween(today, c.probationEndsOn);
      const stage = stageOf(left, [0, 14], 30);
      if (stage !== null && (await claim(env, `probation:${r.id}:${c.probationEndsOn}:${stage}`))) {
        const title = `${who.name}'s probation ${left < 0 ? "ended" : "ends"} ${inDays(left)}`;
        await notify(env, await keepersFor(env, tree, who.entityId), { unitId: who.entityId, kind: "hr", recordId: r.id, title, body: "Confirm it, or decide what happens next.", link: DUE_PAGE });
        const manager = routeOf(await lineManagerOf(env, { id: r.employeeId, emailNorm: who.emailNorm }, today));
        if (manager) await notify(env, [manager], { unitId: who.entityId, kind: "hr", recordId: r.id, title, body: "Let HR know whether to confirm it.", link: `next/hr/people/${r.employeeId}` });
        sent++;
      }
    }
  }

  const docs = await db(env)
    .select()
    .from(documents)
    .where(and(inArray(documents.employeeId, ids), isNull(documents.removedAt), isNotNull(documents.expiresOn)));
  const courses = await courseTitles(env, docs.map((d) => d.courseId).filter((x): x is string => Boolean(x)));
  const norms = [...new Set([...staff.values()].map((w) => w.emailNorm).filter((x): x is string => Boolean(x)))];
  const signIns = norms.length ? new Map((await db(env).select().from(users).where(and(inArray(users.emailNorm, norms), eq(users.active, 1)))).map((u) => [u.emailNorm, u.email])) : new Map<string, string>();
  for (const d of docs) {
    const who = staff.get(d.employeeId)!;
    const left = daysBetween(today, d.expiresOn!);
    // A certificate that proves a training course is reminded 60 and 30 days ahead (0.17 step 4).
    const stage = stageOf(left, d.courseId ? [0, 30, 60] : [0, 30], 7);
    if (stage === null || !(await claim(env, `document:${d.id}:${d.expiresOn}:${stage}`))) continue;
    // The category, not the title, so a notice never says more than the tier allows.
    const course = d.courseId ? courses.get(d.courseId) : undefined;
    const what = course ? `${course} certificate` : DOCUMENT_CATEGORY_LABEL[d.category].toLowerCase();
    const verb = left < 0 ? "expired" : "expires";
    await notify(env, await keepersFor(env, tree, who.entityId), { unitId: who.entityId, kind: "hr", recordId: d.id, title: `${who.name}'s ${what} ${verb} ${inDays(left)}`, body: "Ask them for a current one.", link: DUE_PAGE });
    const own = who.emailNorm ? signIns.get(who.emailNorm) : undefined;
    if (own) await notify(env, [own], { unitId: who.entityId, kind: "hr", recordId: d.id, title: `Your ${what} ${verb} ${inDays(left)}`, body: "Add the new one to your file in Centra HR.", link: "next/hr/me" });
    sent++;
  }

  // Checklist steps overdue, once per step and due date.
  const open = await db(env).select().from(checklists).where(eq(checklists.status, "open"));
  const subjects = await subjectsFor(env, [...new Set(open.map((c) => c.employeeId))]);
  const actors = new Actors(env, tree);
  for (const c of open) {
    const s = subjects.get(c.employeeId);
    if (!s) continue;
    const late = (await db(env).select().from(checklistTasks).where(eq(checklistTasks.checklistId, c.id))).filter((t) => t.dueOn < today && t.status !== "completed" && t.status !== "waived");
    for (const t of late) {
      if (!(await claim(env, `task:${t.id}:${t.dueOn}`))) continue;
      const who = await actors.of(t, s);
      const own = (e: string) => s.emailNorm === normaliseEmail(e);
      for (const e of who.emails) {
        await notify(env, [e], {
          unitId: c.entityId,
          kind: "hr",
          recordId: c.id,
          title: own(e) ? `Overdue for your ${c.kind}: ${t.title}` : `Overdue for ${s.name}'s ${c.kind}: ${t.title}`,
          body: `It was due ${t.dueOn}.`,
          link: "next/hr/tasks",
        });
      }
      sent++;
    }
  }

  // Items not back by their return date, once per item and date.
  const held = (await db(env).select().from(assetAssignments).where(eq(assetAssignments.status, "held"))).filter((a) => a.expectedReturnOn && a.expectedReturnOn < today);
  const holders = await subjectsFor(env, [...new Set(held.map((a) => a.employeeId))]);
  for (const a of held) {
    const s = holders.get(a.employeeId);
    if (!s || !(await claim(env, `asset:${a.id}:${a.expectedReturnOn}`))) continue;
    await notify(env, await keepersFor(env, tree, s.entityId), { unitId: s.entityId, kind: "hr", recordId: a.id, title: `${a.item} is not back from ${s.name}`, body: `It was due back ${a.expectedReturnOn}.`, link: `next/hr/people/${s.id}` });
    if (s.email) await notify(env, [s.email], { unitId: s.entityId, kind: "hr", recordId: a.id, title: `Please return ${a.item}`, body: `It was due back ${a.expectedReturnOn}. HR records it when it comes back.`, link: "next/hr/me" });
    sent++;
  }
  return sent;
}

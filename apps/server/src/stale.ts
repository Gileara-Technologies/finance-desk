// Reminders when something has waited too long at one step. Runs each morning before the digest.
//
// - An expenditure request waiting for endorsement, review, verification, sign-off,
//   authorisation or payment: after 3 working days the people who can take the step are
//   reminded; after 7, the unit's admins are told it is stuck.
// - A request sent back to its author: after 5 working days the author is reminded.
// - An invoice request waiting for finance: after 2 working days finance is reminded; after 5,
//   the admins.
// Each reminder is sent once per record, step and level. Like every notice, it carries only the
// reference and the step, never an amount or a name.
import { isoToday, normaliseEmail, normalise, pendingSignoffs } from "@finance-desk/core";
import type { Env } from "./env";
import { rulesFor } from "./controls";
import { nowIso } from "./http";
import { notify, peopleWithRoles } from "./notify";
import { mdFor } from "./workflow";
import { Tree, type Role } from "./units";

const STEP_SAID: Record<string, string> = {
  endorsement: "endorsement",
  ops: "operational review",
  verification: "finance verification",
  authorisation: "authorisation",
  payment: "payment",
  returned: "correction by its author",
  waiting: "finance",
};

/** Whole working days (Monday to Friday) from `from` to `to`. */
export function workingDaysBetween(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) n += 1;
  }
  return n;
}

async function once(env: Env, kind: string, id: string, step: string, level: number): Promise<boolean> {
  const r = await env.DB.prepare("INSERT INTO stale_nudges (record_kind, record_id, step, level, sent_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(kind, id, step, level, nowIso()).run();
  return Boolean(r.meta.changes);
}

export async function sendStaleReminders(env: Env, today = isoToday()) {
  const tree = await Tree.load(env);
  let sent = 0;
  const { results: expenses } = await env.DB.prepare(
    "SELECT id, entity_id, number, status, data, requested_by FROM expenditures WHERE status IN ('endorsement', 'ops', 'verification', 'authorisation', 'payment', 'returned')",
  ).all<{ id: string; entity_id: string; number: string | null; status: string; data: string; requested_by: string }>();
  for (const r of expenses) {
    if (!tree.byId.has(r.entity_id)) continue;
    const d = JSON.parse(r.data);
    const history: { on: string }[] = Array.isArray(d.history) ? d.history : [];
    const since = history.length ? history[history.length - 1].on : String(d.updatedAt || "").slice(0, 10);
    if (!since) continue;
    const waited = workingDaysBetween(since, today);
    const step = `${r.status}#${history.length}`;
    const ref = r.number || "An expenditure request";
    const base = { unitId: r.entity_id, kind: "expense", recordId: r.id, link: "/next/finance/expenditure" };
    if (r.status === "returned") {
      if (waited >= 5 && (await once(env, "expense", r.id, step, 1))) {
        sent += await notify(env, [r.requested_by], { ...base, title: `${ref} is still waiting for your corrections`, body: `It was sent back ${waited} working days ago. Correct it and submit it again, or cancel it.` });
      }
      continue;
    }
    if (waited >= 3 && (await once(env, "expense", r.id, step, 1))) {
      let people: string[];
      let body = `It has waited ${waited} working days for ${STEP_SAID[r.status]}.`;
      const pending = r.status === "authorisation" ? pendingSignoffs(normalise(d), (await rulesFor(env, tree, r.entity_id)).tiers) : [];
      if (pending.length) {
        people = pending.flatMap((t) => t.approvers);
        body = `It has waited ${waited} working days for sign-off (${pending.map((t) => t.label).join(", ")}).`;
      } else {
        const roles: Role[] = r.status === "endorsement" || r.status === "ops" ? ["approver", "finance", "admin"] : ["finance", "admin"];
        const named = r.status === "endorsement" ? String(d.lineManagerEmail || "") : r.status === "ops" ? await mdFor(env, tree, r.entity_id) : "";
        people = named ? [named] : await peopleWithRoles(env, tree, r.entity_id, roles);
      }
      people = people.filter((p) => r.status === "verification" || r.status === "authorisation" || r.status === "payment" || normaliseEmail(p) !== normaliseEmail(r.requested_by));
      sent += await notify(env, people, { ...base, title: `Reminder: ${ref} is waiting for ${pending.length ? "sign-off" : STEP_SAID[r.status]}`, body });
    }
    if (waited >= 7 && (await once(env, "expense", r.id, step, 2))) {
      const admins = await peopleWithRoles(env, tree, r.entity_id, ["admin"]);
      sent += await notify(env, admins, { ...base, title: `${ref} has been stuck at ${STEP_SAID[r.status]} for ${waited} working days`, body: "Check who should take this step, or set a stand-in if they are away." });
    }
  }
  const { results: requests } = await env.DB.prepare("SELECT id, entity_id, number, updated_at FROM invoice_requests WHERE status = 'waiting'").all<{ id: string; entity_id: string; number: string | null; updated_at: string }>();
  for (const r of requests) {
    if (!tree.byId.has(r.entity_id)) continue;
    const waited = workingDaysBetween(r.updated_at.slice(0, 10), today);
    const step = `waiting#${r.updated_at}`;
    const ref = r.number || "An invoice request";
    const base = { unitId: r.entity_id, kind: "request", recordId: r.id, link: "/next/finance/request" };
    if (waited >= 2 && (await once(env, "request", r.id, step, 1))) {
      sent += await notify(env, await peopleWithRoles(env, tree, r.entity_id, ["finance", "admin"]), { ...base, title: `Reminder: ${ref} is waiting for finance`, body: `It has waited ${waited} working days. Accept it and draft the invoice, or send it back.` });
    }
    if (waited >= 5 && (await once(env, "request", r.id, step, 2))) {
      sent += await notify(env, await peopleWithRoles(env, tree, r.entity_id, ["admin"]), { ...base, title: `${ref} has waited ${waited} working days for finance`, body: "Check who should answer it, or set a stand-in if they are away." });
    }
  }
  return { sent };
}

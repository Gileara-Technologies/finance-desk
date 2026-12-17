// Notices for people: one row each in their in-app inbox, and an email copy. The inbox row is
// written first; a failed email never removes it, and neither ever undoes the action itself.
import { normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { pushTo } from "./push";
import { nowIso } from "./http";
import { standInsFor } from "./controls";
import { sendNotice, type MailModule } from "./mail";
import type { Role, Tree } from "./units";

export interface Notice {
  unitId: string | null;
  kind: string;
  recordId?: string | null;
  /** A short line, e.g. "EXP-GMK-2026-004 is waiting for your endorsement". No amounts or account numbers. */
  title: string;
  body?: string;
  /** A page in the app, e.g. "/next/finance/expenditure". */
  link?: string;
  /** Optional Centra module identity for the email notice; inferred from `link` when omitted. */
  module?: MailModule;
}

const MAX_RECIPIENTS = 12;

/** Active people with one of these roles on the unit or any unit above it (a role covers the units beneath it). */
export async function peopleWithRoles(env: Env, tree: Tree, unitId: string, roles: Role[]): Promise<string[]> {
  const chain = tree.chain(unitId).map((u) => u.id);
  if (!chain.length || !roles.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm
      WHERE m.entity_id IN (${chain.map(() => "?").join(",")}) AND m.role IN (${roles.map(() => "?").join(",")}) AND u.active = 1`,
  )
    .bind(...chain, ...roles)
    .all<{ email: string }>();
  return results.map((r) => r.email);
}

/** The kinds of notice people choose about, with the words the app shows. */
export const NOTICE_CATEGORIES = {
  approvals: "Requests waiting for your step",
  requests: "Invoice requests",
  invoices: "Invoices and payments",
  mentions: "When someone mentions you",
  comments: "Comments on things you raised",
  reminders: "Reminders about waiting requests",
  other: "Everything else",
} as const;
export type NoticeCategory = keyof typeof NOTICE_CATEGORIES;

/** Which kind a notice is, from its record kind and wording. */
export function categoryOf(notice: { kind: string; title: string }): NoticeCategory {
  const t = notice.title || "";
  if (/mentioned you/i.test(t)) return "mentions";
  if (/commented on/i.test(t)) return "comments";
  if (/^Reminder:/i.test(t)) return "reminders";
  if (notice.kind === "expense") return "approvals";
  if (notice.kind === "request") return "requests";
  if (notice.kind === "invoice") return "invoices";
  return "other";
}

/** A person's choices, cleaned: only known kinds, each "email" or "app". */
export function cleanNoticePrefs(raw: unknown): Record<NoticeCategory, "email" | "app"> {
  let src: Record<string, unknown> = {};
  try {
    src = typeof raw === "string" ? JSON.parse(raw || "{}") : (raw as Record<string, unknown>) || {};
  } catch {
    src = {};
  }
  const out = {} as Record<NoticeCategory, "email" | "app">;
  for (const k of Object.keys(NOTICE_CATEGORIES) as NoticeCategory[]) out[k] = src[k] === "app" ? "app" : "email";
  return out;
}

/** Notify each person once, leaving out whoever caused it. Never throws. */
export async function notify(env: Env, recipients: string[], notice: Notice, exceptEmail = "", opts: { awaitDelivery?: boolean } = {}): Promise<number> {
  try {
    const skip = exceptEmail ? normaliseEmail(exceptEmail) : "";
    const seen = new Set<string>();
    const people: { email: string; norm: string }[] = [];
    for (const email of recipients) {
      if (!email) continue;
      const norm = normaliseEmail(email);
      if (norm === skip || seen.has(norm)) continue;
      seen.add(norm);
      people.push({ email, norm });
    }
    // Someone away today: their stand-in hears too.
    const covering = await standInsFor(env, people.map((p) => p.email));
    for (const [awayNorm, standIn] of covering) {
      const norm = normaliseEmail(standIn);
      if (norm === skip || seen.has(norm) || !seen.has(awayNorm)) continue;
      seen.add(norm);
      people.push({ email: standIn, norm });
    }
    const chosen = people.slice(0, MAX_RECIPIENTS);
    if (!chosen.length) return 0;
    const now = nowIso();
    await env.DB.batch(
      chosen.map((p) =>
        env.DB.prepare("INSERT INTO notifications (id, email_norm, entity_id, kind, record_id, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
          crypto.randomUUID(),
          p.norm,
          notice.unitId,
          notice.kind,
          notice.recordId ?? null,
          notice.title.slice(0, 200),
          (notice.body || "").slice(0, 500),
          notice.link || "",
          now,
        ),
      ),
    );
    // People on the daily digest get it in tomorrow's email instead; people who chose
    // "in Centra only" for this kind get no email at all.
    const { results: prefs } = await env.DB.prepare(`SELECT email_norm, digest, notice_prefs FROM users WHERE email_norm IN (${chosen.map(() => "?").join(",")})`)
      .bind(...chosen.map((p) => p.norm))
      .all<{ email_norm: string; digest: string; notice_prefs: string }>();
    const category = categoryOf(notice);
    // Security alerts go out at once, whatever the person chose for ordinary notices.
    const noEmail = new Set(notice.kind === "security" ? [] : prefs.filter((r) => r.digest === "daily" || cleanNoticePrefs(r.notice_prefs)[category] === "app").map((r) => r.email_norm));
    // The in-app notices are already saved; emailing and pushing them is slow external I/O
    // (Resend, web push), so on the request path it runs after the answer (env.defer). The
    // nightly jobs have no answer to hold up, so there it is awaited; and a caller whose whole
    // purpose is the delivery (the "send a test notice" button) asks to wait for it too.
    const fanOut = Promise.allSettled([
      ...chosen.filter((p) => !noEmail.has(p.norm)).map((p) => sendNotice(env, p.email, notice, notice.module)),
      // Lock-screen notices on the devices that turned them on.
      pushTo(env, chosen.map((p) => p.norm)),
    ]);
    if (env.defer && !opts.awaitDelivery) env.defer(fanOut);
    else await fanOut;
    return chosen.length;
  } catch (error) {
    console.error("notify failed", error);
    return 0;
  }
}

export async function listNotifications(env: Env, email: string) {
  const norm = normaliseEmail(email);
  const [list, unread] = await Promise.all([
    env.DB.prepare("SELECT id, entity_id, kind, record_id, title, body, link, created_at, read_at FROM notifications WHERE email_norm = ? ORDER BY created_at DESC LIMIT 50")
      .bind(norm)
      .all<{ id: string; entity_id: string | null; kind: string; record_id: string | null; title: string; body: string; link: string; created_at: string; read_at: string | null }>(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email_norm = ? AND read_at IS NULL").bind(norm).first<{ n: number }>(),
  ]);
  return {
    unread: unread?.n ?? 0,
    notifications: list.results.map((n) => ({
      id: n.id,
      unitId: n.entity_id,
      kind: n.kind,
      recordId: n.record_id,
      title: n.title,
      body: n.body,
      link: n.link,
      createdAt: n.created_at,
      read: Boolean(n.read_at),
    })),
  };
}

/** Mark some (or, with no ids, all) of a person's notices read. Only their own. */
export async function markRead(env: Env, email: string, ids: unknown) {
  const norm = normaliseEmail(email);
  const now = nowIso();
  const list = Array.isArray(ids) ? ids.map(String).filter(Boolean).slice(0, 100) : [];
  if (list.length) {
    await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE email_norm = ? AND read_at IS NULL AND id IN (${list.map(() => "?").join(",")})`)
      .bind(now, norm, ...list)
      .run();
  } else {
    await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE email_norm = ? AND read_at IS NULL").bind(now, norm).run();
  }
  return listNotifications(env, email);
}

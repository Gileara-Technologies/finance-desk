// Error reporting: problems on people's screens (sent by the app) and on the server (a request
// that failed unexpectedly) are kept, one row per distinct problem, counted each time it recurs.
// The group's top admin sees the list in Settings and marks each one dealt with. A problem that
// comes back after being marked dealt with opens again.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { allow } from "./ratelimit";
import { atLeast, type Role, type Tree } from "./units";

export interface ErrorInput {
  source: "screen" | "server";
  message: string;
  detail?: string;
  page?: string;
  version?: string;
  email?: string;
  userAgent?: string;
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, n);

/** The page without ids and queries, so the same problem on different records is one row. */
export function placeOf(page: string): string {
  return clip(page, 300)
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/[?#].*$/, "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:n");
}

async function fingerprint(parts: string[]): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("\u0001")));
  return [...new Uint8Array(bytes)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Keep a problem. Never throws: reporting must not cause a second failure. */
export async function recordError(env: Env, input: ErrorInput): Promise<void> {
  try {
    const message = clip(input.message, 300) || "Unknown error";
    const page = placeOf(input.page || "");
    const version = clip(input.version, 20);
    // Numbers and quoted text change between occurrences of the same problem.
    const shape = message.replace(/\d+/g, "#").replace(/"[^"]*"/g, '"…"');
    const fp = await fingerprint([input.source, shape, page, version]);
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO error_reports (id, fingerprint, source, message, detail, page, version, last_email, user_agent, count, first_at, last_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (fingerprint) DO UPDATE SET count = count + 1, last_at = excluded.last_at, detail = excluded.detail,
         last_email = excluded.last_email, user_agent = excluded.user_agent, message = excluded.message, resolved_at = NULL, resolved_by = NULL`,
    )
      .bind(crypto.randomUUID(), fp, input.source, message, clip(input.detail, 3000), page, version, clip(input.email, 120), clip(input.userAgent, 200), now, now)
      .run();
  } catch (e) {
    console.error("could not record an error", e);
  }
}

/** The app sends a problem from someone's screen. At most 20 in ten minutes per person. */
export async function reportFromScreen(env: Env, email: string, body: Record<string, unknown>, userAgent: string) {
  if (!allow(`errors:${email.toLowerCase()}`, 20, 600_000)) return { kept: false };
  const message = clip(body.message, 300);
  if (!message) throw new InvoiceError("Say what went wrong");
  await recordError(env, { source: "screen", message, detail: clip(body.detail, 3000), page: clip(body.page, 300), version: clip(body.version, 20), email, userAgent });
  return { kept: true };
}

function requireTop(tree: Tree, access: Map<string, Role>) {
  const top = [...tree.byId.values()].find((u) => u.kind === "holding" && !u.parentId);
  if (!top || !atLeast(access.get(top.id), "admin")) throw new InvoiceError("Reported problems are for the group's top admin", 403);
}

export async function listErrors(env: Env, tree: Tree, access: Map<string, Role>, show: string) {
  requireTop(tree, access);
  const open = show !== "all";
  const { results } = await env.DB.prepare(
    `SELECT id, source, message, detail, page, version, last_email, user_agent, count, first_at, last_at, resolved_at, resolved_by FROM error_reports
     ${open ? "WHERE resolved_at IS NULL" : ""} ORDER BY last_at DESC LIMIT 200`,
  ).all<{ id: string; source: string; message: string; detail: string; page: string; version: string; last_email: string; user_agent: string; count: number; first_at: string; last_at: string; resolved_at: string | null; resolved_by: string | null }>();
  const counts = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(count), 0) AS times FROM error_reports WHERE resolved_at IS NULL").first<{ n: number; times: number }>();
  return {
    open: counts?.n ?? 0,
    times: counts?.times ?? 0,
    errors: results.map((r) => ({ id: r.id, source: r.source, message: r.message, detail: r.detail, page: r.page, version: r.version, lastEmail: r.last_email, userAgent: r.user_agent, count: r.count, firstAt: r.first_at, lastAt: r.last_at, resolvedAt: r.resolved_at, resolvedBy: r.resolved_by })),
  };
}

export async function resolveError(env: Env, tree: Tree, access: Map<string, Role>, email: string, id: string) {
  requireTop(tree, access);
  const r = await env.DB.prepare("UPDATE error_reports SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL").bind(nowIso(), email, id).run();
  if (!r.meta.changes) throw new InvoiceError("That problem is not open", 404);
  return { resolved: id };
}

/** Nightly: dealt-with problems go after 90 days; anything not seen for 180 days goes too. */
export async function pruneErrors(env: Env, now = new Date()): Promise<number> {
  const day = 86_400_000;
  const r = await env.DB.prepare("DELETE FROM error_reports WHERE (resolved_at IS NOT NULL AND resolved_at < ?) OR last_at < ?")
    .bind(new Date(now.getTime() - 90 * day).toISOString(), new Date(now.getTime() - 180 * day).toISOString())
    .run();
  return r.meta.changes ?? 0;
}

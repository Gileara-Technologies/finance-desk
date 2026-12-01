// "Someone else has this open": each open record tells the server every 20 seconds who is looking
// at it and whether they are editing. Anyone seen in the last 45 seconds is shown to the others,
// so two people do not change the same draft at once. Old rows are cleared each night.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { namesFor } from "./people";

const KINDS = new Set(["invoice", "expense", "request", "quote", "purchase"]);
const FRESH_MS = 45_000;

export async function heartbeat(env: Env, email: string, body: Record<string, unknown>) {
  const kind = String(body.kind || "");
  const id = String(body.id || "");
  if (!KINDS.has(kind) || !/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new InvoiceError("Unknown record");
  const me = normaliseEmail(email);
  const now = new Date();
  if (body.leaving) {
    await env.DB.prepare("DELETE FROM presence WHERE record_kind = ? AND record_id = ? AND email_norm = ?").bind(kind, id, me).run();
    return { others: [] };
  }
  await env.DB.prepare("INSERT INTO presence (record_kind, record_id, email_norm, editing, seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (record_kind, record_id, email_norm) DO UPDATE SET editing = excluded.editing, seen_at = excluded.seen_at")
    .bind(kind, id, me, body.editing ? 1 : 0, now.toISOString())
    .run();
  const { results } = await env.DB.prepare("SELECT email_norm, editing, seen_at FROM presence WHERE record_kind = ? AND record_id = ? AND email_norm <> ? AND seen_at > ?")
    .bind(kind, id, me, new Date(now.getTime() - FRESH_MS).toISOString())
    .all<{ email_norm: string; editing: number; seen_at: string }>();
  const names = await namesFor(env, results.map((r) => r.email_norm));
  return { others: results.map((r) => ({ name: names.get(r.email_norm) || r.email_norm, editing: Boolean(r.editing), seenAt: r.seen_at })) };
}

export async function clearPresence(env: Env) {
  await env.DB.prepare("DELETE FROM presence WHERE seen_at < ?").bind(new Date(Date.now() - 3600_000).toISOString()).run();
}

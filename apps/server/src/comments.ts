// Comments on a record (an expenditure request, an invoice or an invoice request), with mentions.
// Anyone who can see the record can read and add comments. Mentioning someone notifies them,
// and the person who raised the record hears about comments from others. A comment is removed
// only by its author, and stays in the history marked removed.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { notify, peopleWithRoles } from "./notify";
import { namesFor } from "./people";
import type { Tree } from "./units";

export const COMMENT_KINDS = { expense: "expenditures", invoice: "invoices", request: "invoice_requests" } as const;
export type CommentKind = keyof typeof COMMENT_KINDS;
const LINK: Record<CommentKind, string> = { expense: "/next/finance/expenditure", invoice: "/next/finance/invoices", request: "/next/finance/request" };
const ALL_ROLES = ["viewer", "staff", "approver", "finance", "admin"] as const;

export function parseCommentKind(v: unknown): CommentKind {
  const k = String(v || "") as CommentKind;
  if (!(k in COMMENT_KINDS)) throw new InvoiceError("Say which kind of record the comment is on");
  return k;
}

async function recordOf(env: Env, unitId: string, kind: CommentKind, id: string) {
  const row = await env.DB.prepare(`SELECT id, number, ${kind === "invoice" ? "issued_by" : "requested_by"} AS owner FROM ${COMMENT_KINDS[kind]} WHERE id = ? AND entity_id = ?`)
    .bind(id, unitId)
    .first<{ id: string; number: string | null; owner: string | null }>();
  if (!row) throw new InvoiceError("That record is not on this unit", 404);
  return row;
}

/** People who can see the unit, for the mention list. */
export async function mentionable(env: Env, tree: Tree, unitId: string) {
  const emails = await peopleWithRoles(env, tree, unitId, [...ALL_ROLES]);
  const names = await namesFor(env, emails);
  return { people: emails.map((e) => ({ email: e, name: names.get(normaliseEmail(e)) || "" })).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)) };
}

interface Row {
  id: string;
  author: string;
  body: string;
  mentions: string;
  created_at: string;
  removed_at: string | null;
}

export async function listComments(env: Env, unitId: string, kind: CommentKind, recordId: string) {
  await recordOf(env, unitId, kind, recordId);
  const { results } = await env.DB.prepare("SELECT id, author, body, mentions, created_at, removed_at FROM comments WHERE entity_id = ? AND record_kind = ? AND record_id = ? ORDER BY created_at")
    .bind(unitId, kind, recordId)
    .all<Row>();
  const names = await namesFor(env, results.map((r) => r.author));
  return {
    comments: results.map((r) => ({
      id: r.id,
      author: r.author,
      authorName: names.get(normaliseEmail(r.author)) || "",
      body: r.removed_at ? "" : r.body,
      mentions: r.removed_at ? [] : (JSON.parse(r.mentions) as string[]),
      createdAt: r.created_at,
      removed: Boolean(r.removed_at),
    })),
  };
}

export async function addComment(env: Env, tree: Tree, unitId: string, kind: CommentKind, recordId: string, payload: Record<string, unknown>, by: string) {
  const record = await recordOf(env, unitId, kind, recordId);
  const text = String(payload.body || "").replace(/\r\n/g, "\n").trim();
  if (!text) throw new InvoiceError("Write the comment first");
  if (text.length > 2000) throw new InvoiceError("Keep a comment under 2,000 characters");
  const can = new Map((await peopleWithRoles(env, tree, unitId, [...ALL_ROLES])).map((e) => [normaliseEmail(e), e]));
  const wanted = Array.isArray(payload.mentions) ? payload.mentions.map((m) => normaliseEmail(String(m))) : [];
  const mentions = [...new Set(wanted)].slice(0, 10).map((m) => {
    const e = can.get(m);
    if (!e) throw new InvoiceError("You can only mention people who can see this record");
    return e;
  });
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO comments (id, entity_id, record_kind, record_id, author, body, mentions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, unitId, kind, recordId, by, text, JSON.stringify(mentions), nowIso())
    .run();
  const ref = record.number || (kind === "expense" ? "a draft expenditure request" : kind === "invoice" ? "a draft invoice" : "a draft invoice request");
  const names = await namesFor(env, [by]);
  const who = names.get(normaliseEmail(by)) || by;
  const base = { unitId, kind, recordId, link: LINK[kind] };
  // Notices name the record and the person, never what the comment says.
  if (mentions.length) await notify(env, mentions, { ...base, title: `${who} mentioned you on ${ref}`, body: "Open it to read the comment and reply." }, by);
  if (record.owner && !mentions.some((m) => normaliseEmail(m) === normaliseEmail(record.owner!))) {
    await notify(env, [record.owner], { ...base, title: `${who} commented on ${ref}`, body: "Open it to read the comment." }, by);
  }
  return (await listComments(env, unitId, kind, recordId)).comments.find((c) => c.id === id)!;
}

export async function removeComment(env: Env, unitId: string, id: string, by: string) {
  const row = await env.DB.prepare("SELECT author, removed_at FROM comments WHERE id = ? AND entity_id = ?").bind(id, unitId).first<{ author: string; removed_at: string | null }>();
  if (!row || row.removed_at) throw new InvoiceError("No such comment", 404);
  if (normaliseEmail(row.author) !== normaliseEmail(by)) throw new InvoiceError("Only the person who wrote a comment can remove it", 403);
  await env.DB.prepare("UPDATE comments SET removed_at = ? WHERE id = ?").bind(nowIso(), id).run();
  return { id, removed: true };
}

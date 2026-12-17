// Invoice tickets (page 22) and the remaining core/shared routes moved out of legacy.ts onto Hono:
// invoice requests, attachments, comments, activity, search, live changes, FX rates, presence,
// receipt reading, credit notes register, and recurring invoices.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { listActivity, logActivity } from "../activity";
import { MAX_FILE_BYTES, downloadAttachment, listAttachments, parseKind, removeAttachment, uploadAttachment } from "../attachments";
import { addComment, listComments, mentionable, parseCommentKind, removeComment } from "../comments";
import { listCreditNotes } from "../credits";
import type { Env } from "../env";
import { Expenses } from "../expenditure";
import { latestRates } from "../fx";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { notify, peopleWithRoles } from "../notify";
import { heartbeat } from "../presence";
import { readReceipt } from "../reader";
import { addRecurring, listRecurring, runRecurringNow, updateRecurring } from "../recurring";
import { InvoiceRequests } from "../requests";
import { search } from "../search";
import { requireRole, type Role, type Tree } from "../units";
import { changesSince } from "../workflow";

export const ticketsCoreApi = new Hono<AppEnv>();

/** The unit from X-Unit, the person's role there (viewer at least, or refused), and a role guard. */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

/** Who hears about an invoice ticket as it moves. */
export async function requestNotices(
  env: Env,
  tree: Tree,
  unitId: string,
  saved: { id: string; number?: string | null; status: string; requestedBy?: string; documentNumber?: string | null },
  actor: string,
) {
  const ref = saved.number || "An invoice request";
  const base = { unitId, kind: "request", recordId: saved.id, link: "/next/finance/request" };
  if (saved.status === "waiting") {
    await notify(env, await peopleWithRoles(env, tree, unitId, ["finance", "admin"]), { ...base, title: `${ref} is waiting for finance`, body: "Accept it and draft the invoice, or send it back." }, actor);
    return;
  }
  if (saved.status === "delivered") {
    await notify(env, await peopleWithRoles(env, tree, unitId, ["finance", "admin"]), { ...base, title: `The work on ${ref} was delivered`, body: "Close the ticket once the invoice is paid." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    accepted: `Finance accepted ${ref}`,
    invoiced: `Finance is drafting the invoice for ${ref}`,
    closed: `${ref} is closed`,
    returned: `${ref} was sent back to you`,
    declined: `${ref} was declined`,
    issued: `Invoice ${saved.documentNumber || ""} was issued for ${ref}`.replace("  ", " "),
  };
  if (toRequester[saved.status] && saved.requestedBy) await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status] }, actor);
}

// ---- Cross-unit / shared core routes (no X-Unit required, except receipts/read) ----

ticketsCoreApi.get("/activity", async (c) => {
  const { env, tree, access } = c.get("ctx");
  const q = c.req.query();
  return json(await listActivity(env, tree, access, { unitId: q.unit || undefined, recordId: q.record || undefined, limit: Number(q.limit) || 30, business: q.scope === "business" }));
});

ticketsCoreApi.get("/search", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await search(env, tree, access, email, c.req.query("q") || ""));
});

ticketsCoreApi.get("/changes", async (c) => {
  const { env, access } = c.get("ctx");
  return json(await changesSince(env, access, c.req.query("since") || ""));
});

ticketsCoreApi.get("/rates", async (c) => {
  const { env } = c.get("ctx");
  return json(await latestRates(env));
});

ticketsCoreApi.post("/receipts/read", async (c) => {
  const { request, env, access, email } = c.get("ctx");
  const payload = await body(request);
  requireRole(access, String(payload.unitId || request.headers.get("X-Unit") || ""), "staff");
  return json(await readReceipt(env, email, payload));
});

// ---- Presence ----

ticketsCoreApi.post("/presence", async (c) => {
  const { env, email, request } = unitOf(c);
  return json(await heartbeat(env, email, await body(request)));
});

// ---- Invoice tickets (/invoice-requests*) ----

ticketsCoreApi.get("/invoice-requests", async (c) => {
  const { env, tree, unitId, email, role } = unitOf(c);
  return json(await new InvoiceRequests(env, tree, unitId, email, role).list());
});

ticketsCoreApi.post("/invoice-requests", async (c) => {
  const { env, tree, unitId, email, role, need } = unitOf(c);
  need("staff");
  return json(await new InvoiceRequests(env, tree, unitId, email, role).create(), 201);
});

ticketsCoreApi.get("/invoice-requests/:id", async (c) => {
  const { env, tree, unitId, email, role } = unitOf(c);
  return json(await new InvoiceRequests(env, tree, unitId, email, role).get(c.req.param("id")));
});

ticketsCoreApi.put("/invoice-requests/:id", async (c) => {
  const { env, tree, unitId, email, role, need, request } = unitOf(c);
  need("staff");
  return json(await new InvoiceRequests(env, tree, unitId, email, role).update(c.req.param("id"), await body(request)));
});

ticketsCoreApi.post("/invoice-requests/:id/submit", async (c) => {
  const { env, tree, unitId, email, role, need } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  const saved = await new InvoiceRequests(env, tree, unitId, email, role).submit(id);
  await logActivity(env, { unitId, kind: "request", recordId: id, action: "submit", summary: `Sent ${saved.number} to finance`, actor: email });
  await requestNotices(env, tree, unitId, saved, email);
  return json(saved);
});

ticketsCoreApi.post("/invoice-requests/:id/act", async (c) => {
  const { env, tree, unitId, email, role, need, request } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  const payload = await body(request);
  const action = String(payload.action || "");
  const saved = await new InvoiceRequests(env, tree, unitId, email, role).act(id, action, payload);
  const said: Record<string, string> = {
    accept: "Accepted",
    return: "Sent back",
    decline: "Declined",
    draftInvoice: "Drafted the invoice for",
    delivered: "Marked the work delivered on",
    close: "Closed",
    reopen: "Reopened",
  };
  await logActivity(env, { unitId, kind: "request", recordId: id, action, summary: `${said[action] || "Answered"} ${saved.number}`, actor: email });
  await requestNotices(env, tree, unitId, saved, email);
  return json(saved);
});

// ---- Attachments (/attachments*) ----

ticketsCoreApi.get("/attachments", async (c) => {
  const { env, unitId } = unitOf(c);
  const kind = parseKind(c.req.query("kind"));
  const recordId = c.req.query("record") || "";
  return json(await listAttachments(env, unitId, kind, recordId));
});

ticketsCoreApi.post("/attachments", async (c) => {
  const { request, env, tree, unitId, email, role, need } = unitOf(c);
  need("staff");
  const kind = parseKind(c.req.query("kind"));
  const recordId = c.req.query("record") || "";
  const declared = Number(request.headers.get("Content-Length") || "0");
  if (declared > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  const asEvidence =
    kind === "expense"
      ? (name: string) => new Expenses(env, tree, unitId, email, role).act(recordId, { action: "addEvidence", evidence: { name, note: "Uploaded file" } })
      : undefined;
  const saved = await uploadAttachment(env, unitId, { kind, recordId, fileName: c.req.query("name"), bytes, by: email, asEvidence });
  await logActivity(env, { unitId, kind, recordId, action: "attach", summary: "Added a file", actor: email });
  return json(saved, 201);
});

ticketsCoreApi.get("/attachments/:id", async (c) => {
  const { env, unitId } = unitOf(c);
  return downloadAttachment(env, unitId, c.req.param("id"));
});

ticketsCoreApi.post("/attachments/:id/remove", async (c) => {
  const { env, unitId, email, role, need } = unitOf(c);
  need("staff");
  const removed = await removeAttachment(env, unitId, c.req.param("id"), email, ["finance", "admin"].includes(role));
  await logActivity(env, { unitId, kind: removed.recordKind, recordId: removed.recordId, action: "remove-file", summary: "Removed a file", actor: email });
  return json(removed);
});

// ---- Comments (/comments*) — register /comments/people BEFORE any param route ----

ticketsCoreApi.get("/comments/people", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await mentionable(env, tree, unitId));
});

ticketsCoreApi.get("/comments", async (c) => {
  const { env, unitId } = unitOf(c);
  return json(await listComments(env, unitId, parseCommentKind(c.req.query("kind")), c.req.query("record") || ""));
});

ticketsCoreApi.post("/comments", async (c) => {
  const { env, tree, unitId, email, request } = unitOf(c);
  const kind = parseCommentKind(c.req.query("kind"));
  const recordId = c.req.query("record") || "";
  const saved = await addComment(env, tree, unitId, kind, recordId, await body(request), email);
  await logActivity(env, { unitId, kind, recordId, action: "comment", summary: saved.mentions.length ? `Commented and mentioned ${saved.mentions.length} person(s)` : "Commented", actor: email });
  return json(saved, 201);
});

ticketsCoreApi.post("/comments/:id/remove", async (c) => {
  const { env, unitId, email } = unitOf(c);
  return json(await removeComment(env, unitId, c.req.param("id"), email));
});

// ---- Credit notes register (/credit-notes) ----

ticketsCoreApi.get("/credit-notes", async (c) => {
  const { env, unitId } = unitOf(c);
  const year = new Date().getUTCFullYear();
  const iso = (v: string | undefined, f: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : f);
  return json(await listCreditNotes(env, unitId, iso(c.req.query("from"), `${year}-01-01`), iso(c.req.query("to"), `${year}-12-31`)));
});

// ---- Recurring invoices (/recurring*) ----

ticketsCoreApi.get("/recurring", async (c) => {
  const { env, unitId } = unitOf(c);
  return json(await listRecurring(env, unitId));
});

ticketsCoreApi.post("/recurring", async (c) => {
  const { env, unitId, email, need, request } = unitOf(c);
  need("finance");
  const made = await addRecurring(env, unitId, await body(request), email);
  await logActivity(env, { unitId, kind: "invoice", recordId: made.sourceInvoiceId, action: "recurring", summary: `Set ${made.sourceNumber || "an invoice"} to repeat ${made.everyLabel.toLowerCase()}${made.autoIssue ? ", issued automatically" : ", as drafts"}`, actor: email });
  return json(made, 201);
});

ticketsCoreApi.put("/recurring/:id", async (c) => {
  const { env, unitId, email, need, request } = unitOf(c);
  need("finance");
  const saved = await updateRecurring(env, unitId, c.req.param("id"), await body(request));
  await logActivity(env, { unitId, kind: "invoice", recordId: saved.sourceInvoiceId, action: "recurring", summary: `${saved.active ? "Changed" : "Stopped"} the repeat of ${saved.sourceNumber || "an invoice"}`, actor: email });
  return json(saved);
});

ticketsCoreApi.post("/recurring/:id/run", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const done = await runRecurringNow(env, tree, unitId, c.req.param("id"));
  await logActivity(env, { unitId, kind: "invoice", recordId: done.schedule.sourceInvoiceId, action: "recurring", summary: `Made the next invoice from the repeat of ${done.schedule.sourceNumber}${done.numbers.length ? ` (${done.numbers.join(", ")})` : " as a draft"}`, actor: email });
  return json(done);
});

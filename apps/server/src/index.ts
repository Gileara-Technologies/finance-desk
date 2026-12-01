import { InvoiceError } from "@finance-desk/core";
import { devSignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import { cleanup } from "./cleanup";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { InvoiceRequests } from "./requests";
import { groupSummary } from "./group";
import { body, json } from "./http";
import { addUnit, grant, listPeople, listUnits, profileOf, putAsset, renameUnit, revoke, updatePerson, updateProfile } from "./people";
import { MAX_FILE_BYTES, downloadAttachment, listAttachments, parseKind, removeAttachment, uploadAttachment } from "./attachments";
import { listForUnit } from "./receipts";
import { Store } from "./store";
import { Tree, accessFor, requireRole, resolveAsset, type Role } from "./units";
import { recordVatPayment, vatPosition } from "./vat";
import { insights } from "./insights";
import { readBudget, saveBudget } from "./budget";
import { latestRates } from "./fx";
import { listActivity, logActivity, type ActivityInput } from "./activity";
import { listNotifications, markRead, notify, peopleWithRoles } from "./notify";
import { tracker } from "./tracker";

const DEFAULT_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

/** Record what happened. Never undoes or fails the step it describes. */
async function record(env: Env, input: ActivityInput): Promise<void> {
  await logActivity(env, input);
}

/** Step names as a notice says them. */
const EXPENSE_STEP: Record<string, string> = {
  endorsement: "endorsement",
  ops: "operational review",
  verification: "finance verification",
  authorisation: "authorisation",
  payment: "payment",
};

/** Who hears about an expenditure request now, and what they are told. No amounts or names of payees. */
async function expenseNotices(env: Env, tree: Tree, unitId: string, saved: { id: string; number?: string | null; status: string; requestedBy?: string }, actor: string) {
  const ref = saved.number || "An expenditure request";
  const base = { unitId, kind: "expense", recordId: saved.id, link: "expenditure.html" };
  const step = EXPENSE_STEP[saved.status];
  if (step) {
    const roles: Role[] = saved.status === "endorsement" || saved.status === "ops" ? ["approver", "finance", "admin"] : ["finance", "admin"];
    // The requester is never asked to endorse their own request.
    const people = (await peopleWithRoles(env, tree, unitId, roles)).filter((p) => p.toLowerCase() !== String(saved.requestedBy || "").toLowerCase());
    await notify(env, people, { ...base, title: `${ref} is waiting for ${step}`, body: "It needs someone with your role to take the next step." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    returned: `${ref} was sent back to you`,
    rejected: `${ref} was rejected`,
    paid: `${ref} has been paid`,
    cancelled: `${ref} was cancelled`,
  };
  if (toRequester[saved.status] && saved.requestedBy) {
    const body = saved.status === "returned" ? "Open it to see what needs correcting, then submit it again. The reference stays the same." : "";
    await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status], body }, actor);
  }
}

/** Who hears about an invoice request now. */
async function requestNotices(env: Env, tree: Tree, unitId: string, saved: { id: string; number?: string | null; status: string; requestedBy?: string; documentNumber?: string | null }, actor: string) {
  const ref = saved.number || "An invoice request";
  const base = { unitId, kind: "request", recordId: saved.id, link: "request.html" };
  if (saved.status === "waiting") {
    await notify(env, await peopleWithRoles(env, tree, unitId, ["finance", "admin"]), { ...base, title: `${ref} is waiting for finance`, body: "Prepare a proforma, issue the invoice, or send it back." }, actor);
    return;
  }
  const toRequester: Record<string, string> = {
    returned: `${ref} was sent back to you`,
    declined: `${ref} was declined`,
    proforma: `Proforma ${saved.documentNumber || ""} is ready for ${ref}`.replace("  ", " "),
    issued: `Invoice ${saved.documentNumber || ""} was issued for ${ref}`.replace("  ", " "),
  };
  if (toRequester[saved.status] && saved.requestedBy) await notify(env, [saved.requestedBy], { ...base, title: toRequester[saved.status] }, actor);
}

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Unit",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function image(row: { content_type: string; data: string } | null): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=300" } });
}

interface Ctx {
  request: Request;
  env: Env;
  email: string;
  tree: Tree;
  access: Map<string, Role>;
}

/** Routes that are not tied to one unit: me, units, people, group. */
async function groupRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response | null> {
  const { request, env, tree, access, email } = ctx;
  const [, area, id, sub, name] = parts;
  const query = new URL(request.url).searchParams;
  if (area === "me" && !id && method === "GET") return json({ ...(await profileOf(env, email)), units: listUnits(tree, access) });
  if (area === "me" && !id && method === "PUT") return json({ ...(await updateProfile(env, email, await body(request))), units: listUnits(tree, access) });
  if (area === "group" && method === "GET") return json(await groupSummary(env, tree, access));
  if (area === "insights" && method === "GET") {
    const unitId = query.get("unit") || request.headers.get("X-Unit") || "";
    return json(await insights(env, tree, access, { scope: query.get("scope") === "unit" ? "unit" : "all", unitId, year: Number(query.get("year")) || undefined }));
  }
  if (area === "tracker" && method === "GET") return json(await tracker(env, tree, access, email));
  if (area === "activity" && method === "GET") {
    return json(await listActivity(env, tree, access, { unitId: query.get("unit") || undefined, recordId: query.get("record") || undefined, limit: Number(query.get("limit")) || 30 }));
  }
  if (area === "notifications" && !id && method === "GET") return json(await listNotifications(env, email));
  if (area === "notifications" && id === "read" && method === "POST") return json(await markRead(env, email, (await body(request)).ids));
  if (area === "rates" && method === "GET") return json(await latestRates(env));
  if (area === "units") {
    if (!id && method === "GET") return json({ units: listUnits(tree, access) });
    if (!id && method === "POST") return json(await addUnit(env, tree, access, await body(request)), 201);
    if (id && !sub && method === "PUT") return json(await renameUnit(env, tree, access, id, await body(request)));
    if (id && sub === "assets" && name && method === "PUT") return json(await putAsset(env, access, id, name, await body(request)));
    if (id && sub === "assets" && name && method === "GET") {
      requireRole(access, id, "viewer");
      return image(await resolveAsset(env, tree, id, name));
    }
  }
  if (area === "people") {
    if (!id && method === "GET") return json(await listPeople(env, access));
    if (!id && method === "PUT") {
      const done = await grant(env, access, await body(request));
      await record(env, { unitId: done.granted.unitId, kind: "people", action: "grant", summary: `Gave ${done.granted.name || done.granted.email} the ${done.granted.role} role`, actor: email });
      await notify(env, [done.granted.email], { unitId: done.granted.unitId, kind: "people", title: `You now have the ${done.granted.role} role on ${tree.get(done.granted.unitId).name}`, link: "dashboard.html" }, email);
      return json(done);
    }
    if (id === "revoke" && method === "POST") {
      const payload = await body(request);
      const done = await revoke(env, access, email, payload);
      await record(env, { unitId: done.revoked.unitId, kind: "people", action: "revoke", summary: `Removed a role from ${String(payload.email || "")}`, actor: email });
      return json(done);
    }
    if (id === "update" && method === "POST") {
      const done = await updatePerson(env, access, email, await body(request));
      const scope = [...access].find(([, r]) => r === "admin")?.[0] ?? null;
      await record(env, { unitId: scope, kind: "people", action: "update", summary: `Updated ${done.person.name || done.person.email}${done.person.active ? "" : " (switched off)"}`, actor: email });
      return json(done);
    }
  }
  return null;
}

/** Routes that act on the unit named in the X-Unit header. */
async function unitRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response> {
  const { request, env, tree, access, email } = ctx;
  const unitId = request.headers.get("X-Unit") || "";
  const role = requireRole(access, unitId, "viewer");
  const need = (r: Role) => requireRole(access, unitId, r);
  const store = new Store(env, tree, unitId);

  if (parts.length === 2) {
    const [, area] = parts;
    if (area === "bootstrap" && method === "GET") {
      const [settings, catalogue, clients, listing] = await Promise.all([store.settings(), store.catalogue(), store.listClients(), store.listInvoices()]);
      return json({
        settings,
        catalogue: catalogue.items,
        catalogueSource: catalogue.source,
        clients,
        invoices: listing.invoices,
        nextNumber: listing.nextNumber,
        user: { email, role },
        unit: tree.get(unitId),
        units: listUnits(tree, access),
      });
    }
    if (area === "settings" && method === "GET") return json(await store.settings());
    if (area === "settings" && method === "PUT") {
      need("finance");
      const saved = await store.saveSettings(await body(request));
      await record(env, { unitId, kind: "settings", action: "save", summary: "Changed the unit's details", actor: email });
      return json(saved);
    }
    if (area === "quote" && method === "POST") return json(await store.preview(await body(request)));
    if (area === "invoices" && method === "GET") return json(await store.listInvoices());
    if (area === "attachments") {
      const q = new URL(request.url).searchParams;
      const kind = parseKind(q.get("kind"));
      const recordId = q.get("record") || "";
      if (method === "GET") return json(await listAttachments(env, unitId, kind, recordId));
      if (method === "POST") {
        need("staff");
        const declared = Number(request.headers.get("Content-Length") || "0");
        if (declared > MAX_FILE_BYTES) throw new InvoiceError("Files can be up to 10 MB. Scan at a lower resolution or split the file.", 413);
        const bytes = new Uint8Array(await request.arrayBuffer());
        const asEvidence = kind === "expense"
          ? (name: string) => new Expenses(env, tree, unitId, email, role).act(recordId, { action: "addEvidence", evidence: { name, note: "Uploaded file" } })
          : undefined;
        const saved = await uploadAttachment(env, unitId, { kind, recordId, fileName: q.get("name"), bytes, by: email, asEvidence });
        await record(env, { unitId, kind, recordId, action: "attach", summary: "Added a file", actor: email });
        return json(saved, 201);
      }
    }
    if (area === "receipts" && method === "GET") {
      const q = new URL(request.url).searchParams;
      const year = new Date().getUTCFullYear();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get("from") || "") ? q.get("from")! : `${year}-01-01`;
      const to = /^\d{4}-\d{2}-\d{2}$/.test(q.get("to") || "") ? q.get("to")! : `${year}-12-31`;
      return json(await listForUnit(env, unitId, from, to));
    }
    if (area === "invoices" && method === "POST") {
      need("staff");
      return json(await store.create(), 201);
    }
    if (area === "clients" && method === "GET") return json({ clients: await store.listClients() });
    if (area === "clients" && method === "PUT") {
      need("staff");
      return json(await store.saveClient(await body(request)));
    }
    if (area === "icon" && method === "GET") return image(await resolveAsset(env, tree, unitId, "icon"));
    if (area === "logo" && method === "GET") return image(await resolveAsset(env, tree, unitId, "logo"));
    if (area === "vat" && method === "GET") {
      need("finance");
      const settings = await store.settings();
      if (!settings.onlineVatPayments) return json({ enabled: false });
      return json({ enabled: true, ...(await vatPosition(env, tree, unitId)) });
    }
    if (area === "invoice-requests" && method === "GET") return json(await new InvoiceRequests(env, tree, unitId, email).list());
    if (area === "invoice-requests" && method === "POST") {
      need("staff");
      return json(await new InvoiceRequests(env, tree, unitId, email).create(), 201);
    }
    if (area === "budget" && method === "GET") return json(await readBudget(env, tree, unitId));
    if (area === "budget" && method === "PUT") {
      need("finance");
      const saved = await saveBudget(env, unitId, email, await body(request));
      await record(env, { unitId, kind: "budget", action: "save", summary: `Changed the ${saved.year} budget`, actor: email });
      return json(saved);
    }
    if (area === "expenses" && method === "GET") return json(await new Expenses(env, tree, unitId, email, role).list());
    if (area === "expenses" && method === "POST") {
      need("staff");
      return json(await new Expenses(env, tree, unitId, email, role).create(), 201);
    }
  }
  if (parts.length === 3 && parts[1] === "vat" && parts[2] === "payments" && method === "POST") {
    need("finance");
    const settings = await store.settings();
    if (!settings.onlineVatPayments) throw new InvoiceError("Online VAT payment is turned off", 403);
    if (!settings.vatRegistered) throw new InvoiceError("Turn on VAT registration before recording a VAT payment", 409);
    const legal = tree.legalUnit(unitId);
    await recordVatPayment(env, legal.id, email, await body(request));
    return json(await vatPosition(env, tree, unitId), 201);
  }
  if (parts[1] === "attachments" && parts.length === 3 && method === "GET") return downloadAttachment(env, unitId, parts[2]);
  if (parts[1] === "attachments" && parts.length === 4 && parts[3] === "remove" && method === "POST") {
    need("staff");
    const removed = await removeAttachment(env, unitId, parts[2], email, ["finance", "admin"].includes(role));
    await record(env, { unitId, kind: removed.recordKind, recordId: removed.recordId, action: "remove-file", summary: "Removed a file", actor: email });
    return json(removed);
  }
  if (parts.length === 3 && parts[1] === "clients" && method === "DELETE") {
    need("staff");
    return json(await store.deleteClient(parts[2]));
  }
  if (parts.length >= 3 && parts[1] === "invoices") {
    const id = parts[2];
    const action = parts[3];
    if (!action) {
      if (method === "GET") return json(await store.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await store.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await store.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "issue") {
        need("finance");
        const issued = await store.issue(id, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "issue", summary: `Issued ${issued.number}`, actor: email });
        return json(issued);
      }
      if (action === "copy") {
        need("staff");
        return json(await store.copy(id), 201);
      }
      if (action === "payments" && !parts[4]) {
        need("finance");
        const got = await store.addPayment(id, await body(request), email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "payment", summary: `Recorded a payment on ${got.number}${got.status === "paid" ? ", now paid in full" : ""}`, actor: email });
        return json(got, 201);
      }
      if (action === "payments" && parts[4] && parts[5] === "reverse") {
        need("finance");
        const got = await store.reversePayment(id, parts[4], (await body(request)).reason, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "reverse-payment", summary: `Reversed a payment on ${got.number}`, actor: email });
        return json(got);
      }
      if (action === "pay") {
        need("finance");
        const paid = await store.markPaid(id, await body(request), email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "pay", summary: `Marked ${paid.number} paid`, actor: email });
        return json(paid);
      }
      if (action === "void") {
        need("finance");
        const voided = await store.void(id);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "void", summary: `Voided ${voided.number}`, actor: email });
        return json(voided);
      }
      if (action === "receipt") {
        need("finance");
        const got = await store.recordReceipt(id, (await body(request)).amountReceived, email);
        await record(env, { unitId, kind: "invoice", recordId: id, action: "receipt", summary: `Recorded a receipt on ${got.number}`, actor: email });
        return json(got);
      }
    }
  }
  if (parts.length >= 3 && parts[1] === "invoice-requests") {
    const requests = new InvoiceRequests(env, tree, unitId, email);
    const id = parts[2];
    const action = parts[3];
    if (!action && method === "PUT") {
      need("staff");
      return json(await requests.update(id, await body(request)));
    }
    if (method === "POST" && action === "submit") {
      need("staff");
      const saved = await requests.submit(id);
      await record(env, { unitId, kind: "request", recordId: id, action: "submit", summary: `Sent ${saved.number} to finance`, actor: email });
      await requestNotices(env, tree, unitId, saved, email);
      return json(saved);
    }
    if (method === "POST" && action === "act") {
      need("finance");
      const payload = await body(request);
      const saved = await requests.act(id, String(payload.action || ""), payload);
      const said: Record<string, string> = { return: "Sent back", decline: "Declined", proforma: "Prepared a proforma for", issue: "Issued an invoice for" };
      await record(env, { unitId, kind: "request", recordId: id, action: String(payload.action || ""), summary: `${said[String(payload.action)] || "Answered"} ${saved.number}`, actor: email });
      await requestNotices(env, tree, unitId, saved, email);
      return json(saved);
    }
  }
  if (parts.length >= 3 && parts[1] === "expenses") {
    const id = parts[2];
    const action = parts[3];
    const expenses = new Expenses(env, tree, unitId, email, role);
    if (!action) {
      if (method === "GET") return json(await expenses.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await expenses.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await expenses.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "submit") {
        need("staff");
        const saved = await expenses.submit(id, { opsRequired: Boolean((await body(request)).opsRequired) });
        await record(env, { unitId, kind: "expense", recordId: id, action: "submit", summary: `Submitted ${saved.number}`, actor: email });
        await expenseNotices(env, tree, unitId, saved, email);
        return json(saved);
      }
      if (action === "duplicate") {
        need("staff");
        return json(await expenses.duplicate(id), 201);
      }
      if (action === "act") {
        need("staff");
        const payload = await body(request);
        const saved = await expenses.act(id, payload);
        const said: Record<string, string> = { submit: "Submitted", endorse: "Endorsed", review: "Reviewed", verify: "Verified", authorise: "Authorised", pay: "Paid", reconcile: "Reconciled", sendBack: "Sent back", reject: "Rejected", cancel: "Cancelled", addEvidence: "Added evidence to", fileEvidence: "Filed evidence on", awaitingEvidence: "Asked for evidence on" };
        await record(env, { unitId, kind: "expense", recordId: id, action: String(payload.action || ""), summary: `${said[String(payload.action)] || "Updated"} ${saved.number || "a draft"}`, actor: email });
        if (!["addEvidence", "fileEvidence"].includes(String(payload.action))) await expenseNotices(env, tree, unitId, saved, email);
        return json(saved);
      }
      if (action === "status") {
        need("staff");
        return json(await expenses.setStatus(id, String((await body(request)).status || "")));
      }
    }
  }
  return json({ error: "That address is not part of Centra" }, 404);
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === "/health" && request.method === "GET") return json({ ok: true });
    // The web app (centra.gileara.org): its home is the Home page; every other file is a static asset.
    if (env.ASSETS && path === "/" && request.method === "GET") return Response.redirect(new URL("/dashboard.html", request.url).toString(), 302);
    if (path === "/auth/code" && request.method === "POST") return await requestCode(request, env);
    if (path === "/auth/verify" && request.method === "POST") return await verifyCode(request, env);
    if (path === "/auth/dev" && request.method === "POST") return await devSignIn(request, env);
    if (path === "/auth/signout" && request.method === "POST") return await signOut(request, env);
    if (path === "/auth/me" && request.method === "GET") {
      const session = await sessionOf(request, env);
      return session ? json({ email: session.email }) : json({ error: "Sign in first" }, 401);
    }
    if (path.startsWith("/api/")) {
      const session = await sessionOf(request, env);
      if (!session) return json({ error: "Sign in first" }, 401);
      const tree = await Tree.load(env);
      const access = await accessFor(env, tree, session.email);
      const ctx: Ctx = { request, env, email: session.email, tree, access };
      const parts = path.split("/").filter(Boolean);
      const method = request.method;
      const grouped = await groupRoutes(ctx, parts, method);
      if (grouped) return grouped;
      return await unitRoutes(ctx, parts, method);
    }
    if (env.ASSETS && (request.method === "GET" || request.method === "HEAD")) return env.ASSETS.fetch(request);
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof InvoiceError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Centra could not do that. Try again." }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const response = await route(request, env);
    for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
    return response;
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await cleanup(env);
    await latestRates(env).catch(() => undefined);
  },
} satisfies ExportedHandler<Env>;

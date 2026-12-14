// Invoices on Hono (docs/UPGRADE-PLAN.md, Phase 3, page 24): the list, drafts, issue, payments,
// credit notes, email, pay links and project tags, for the unit in the X-Unit header. Moved out of
// legacy.ts with the same role rules: viewer to read, then staff or finance per action.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { addCreditNote, creditNotesFor } from "../credits";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import { createLink, linkState, revokeLinks } from "../online";
import { composeEmail, emailsFor, sendInvoiceEmail } from "../outbound";
import { listUnits } from "../people";
import { invoiceProject, tagInvoice } from "../projects";
import { listForUnit } from "../receipts";
import { Store } from "../store";
import { requireRole, type Role } from "../units";

export const invoicesApi = new Hono<AppEnv>();

/** The unit, the person's role there (viewer at least, or refused), and its invoice store. */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need, store: new Store(ctx.env, ctx.tree, unitId) };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The page's first load: company details, catalogue, saved clients and the first page of invoices.
invoicesApi.get("/bootstrap", async (c) => {
  const { store, email, role, tree, access, unitId } = unitOf(c);
  const [settings, catalogue, clients, listing] = await Promise.all([store.settings(), store.catalogue(), store.listClients(), store.listInvoices()]);
  return json({
    settings,
    catalogue: catalogue.items,
    catalogueSource: catalogue.source,
    clients,
    invoices: listing.invoices,
    nextNumber: listing.nextNumber,
    invoicesTotal: listing.total,
    invoicesMore: listing.more,
    invoicesNext: listing.next,
    user: { email, role },
    unit: tree.get(unitId),
    units: listUnits(tree, access),
  });
});

// The figures for a draft as it is typed, worked out by @finance-desk/core on the server.
invoicesApi.post("/quote", async (c) => {
  const { store, request } = unitOf(c);
  return json(await store.preview(await body(request)));
});

invoicesApi.get("/invoices", async (c) => {
  const { store } = unitOf(c);
  const q = c.req.query();
  return json(await store.listInvoices({ limit: Number(q.limit) || undefined, before: q.before || "", q: q.q || "", status: q.status || "", from: q.from || "", to: q.to || "", all: q.all === "1" }));
});

invoicesApi.post("/invoices", async (c) => {
  const { store, need } = unitOf(c);
  need("staff");
  return json(await store.create(), 201);
});

// Payments received in a period (the year by default), for the export.
invoicesApi.get("/receipts", async (c) => {
  const { env, unitId } = unitOf(c);
  const q = c.req.query();
  const year = new Date().getUTCFullYear();
  const from = DAY.test(q.from || "") ? q.from! : `${year}-01-01`;
  const to = DAY.test(q.to || "") ? q.to! : `${year}-12-31`;
  return json(await listForUnit(env, unitId, from, to));
});

invoicesApi.get("/clients", async (c) => {
  const { store } = unitOf(c);
  return json({ clients: await store.listClients() });
});
invoicesApi.put("/clients", async (c) => {
  const { store, need, request } = unitOf(c);
  need("staff");
  return json(await store.saveClient(await body(request)));
});
invoicesApi.delete("/clients/:id", async (c) => {
  const { store, need } = unitOf(c);
  need("staff");
  return json(await store.deleteClient(c.req.param("id")));
});

invoicesApi.get("/invoices/:id", async (c) => {
  const { store } = unitOf(c);
  return json(await store.get(c.req.param("id")));
});
invoicesApi.put("/invoices/:id", async (c) => {
  const { store, need, request } = unitOf(c);
  need("staff");
  return json(await store.update(c.req.param("id"), await body(request)));
});
invoicesApi.delete("/invoices/:id", async (c) => {
  const { store, need } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  await store.delete(id);
  return json({ deleted: id });
});

invoicesApi.post("/invoices/:id/issue", async (c) => {
  const { store, need, env, tree, unitId, email } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const issued = await store.issue(id, email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "issue", summary: `Issued ${issued.number}`, actor: email });
  const companyName = tree.byId.get(unitId)?.name ?? unitId;
  const currency = issued.currency || "GHS";
  const amount = issued.totals?.gross || "0.00";
  const clientName = issued.client?.name || "Client";
  await dispatchIntegrationEvent(
    env,
    {
      entityId: unitId,
      event: "invoice.issued",
      title: `Invoice ${issued.number} issued`,
      description: `A new invoice was issued to **${clientName}** for **${currency} ${amount}**.`,
      fields: [
        { name: "Invoice #", value: String(issued.number || id), inline: true },
        { name: "Client", value: clientName, inline: true },
        { name: "Amount", value: `${currency} ${amount}`, inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Issued by", value: email, inline: true },
      ],
      url: "/next/finance/invoices",
    },
    ctxWaitUntil(c),
  );
  return json(issued);
});
invoicesApi.post("/invoices/:id/copy", async (c) => {
  const { store, need } = unitOf(c);
  need("staff");
  return json(await store.copy(c.req.param("id")), 201);
});
invoicesApi.post("/invoices/:id/payments", async (c) => {
  const { store, need, env, tree, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const got = await store.addPayment(id, await body(request), email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "payment", summary: `Recorded a payment on ${got.number}${got.status === "paid" ? ", now paid in full" : ""}`, actor: email });
  if (got.status === "paid") {
    const companyName = tree.byId.get(unitId)?.name ?? unitId;
    const currency = got.currency || "GHS";
    const amount = got.totals?.gross || "0.00";
    const clientName = got.client?.name || "Client";
    await dispatchIntegrationEvent(
      env,
      {
        entityId: unitId,
        event: "invoice.paid",
        title: `Invoice ${got.number} paid in full`,
        description: `Payment recorded for **${clientName}** — invoice **${got.number}** is now settled.`,
        fields: [
          { name: "Invoice #", value: String(got.number || id), inline: true },
          { name: "Client", value: clientName, inline: true },
          { name: "Amount", value: `${currency} ${amount}`, inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Recorded by", value: email, inline: true },
        ],
        url: "/next/finance/invoices",
      },
      ctxWaitUntil(c),
    );
  }
  return json(got, 201);
});
invoicesApi.post("/invoices/:id/payments/:rid/reverse", async (c) => {
  const { store, need, env, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const got = await store.reversePayment(id, c.req.param("rid"), (await body(request)).reason, email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "reverse-payment", summary: `Reversed a payment on ${got.number}`, actor: email });
  return json(got);
});
// Older ways to settle an invoice, kept for callers that still use them.
invoicesApi.post("/invoices/:id/pay", async (c) => {
  const { store, need, env, tree, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const paid = await store.markPaid(id, await body(request), email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "pay", summary: `Marked ${paid.number} paid`, actor: email });
  const companyName = tree.byId.get(unitId)?.name ?? unitId;
  const currency = paid.currency || "GHS";
  const amount = paid.totals?.gross || "0.00";
  const clientName = paid.client?.name || "Client";
  await dispatchIntegrationEvent(
    env,
    {
      entityId: unitId,
      event: "invoice.paid",
      title: `Invoice ${paid.number} marked paid`,
      description: `Invoice **${paid.number}** for **${clientName}** has been marked paid in full.`,
      fields: [
        { name: "Invoice #", value: String(paid.number || id), inline: true },
        { name: "Client", value: clientName, inline: true },
        { name: "Amount", value: `${currency} ${amount}`, inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Recorded by", value: email, inline: true },
      ],
      url: "/next/finance/invoices",
    },
    ctxWaitUntil(c),
  );
  return json(paid);
});
invoicesApi.post("/invoices/:id/receipt", async (c) => {
  const { store, need, env, tree, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const got = await store.recordReceipt(id, (await body(request)).amountReceived, email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "receipt", summary: `Recorded a receipt on ${got.number}`, actor: email });
  if (got.status === "paid") {
    const companyName = tree.byId.get(unitId)?.name ?? unitId;
    const currency = got.currency || "GHS";
    const amount = got.totals?.gross || "0.00";
    const clientName = got.client?.name || "Client";
    await dispatchIntegrationEvent(
      env,
      {
        entityId: unitId,
        event: "invoice.paid",
        title: `Invoice ${got.number} paid in full`,
        description: `Receipt recorded for **${clientName}** — invoice **${got.number}** is now settled.`,
        fields: [
          { name: "Invoice #", value: String(got.number || id), inline: true },
          { name: "Client", value: clientName, inline: true },
          { name: "Amount", value: `${currency} ${amount}`, inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Recorded by", value: email, inline: true },
        ],
        url: "/next/finance/invoices",
      },
      ctxWaitUntil(c),
    );
  }
  return json(got);
});
invoicesApi.post("/invoices/:id/void", async (c) => {
  const { store, need, env, unitId, email } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const voided = await store.void(id);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "void", summary: `Voided ${voided.number}`, actor: email });
  return json(voided);
});

// Email to the client: the drafted message and earlier sends, then sending it (with copies and Pay online).
invoicesApi.get("/invoices/:id/email", async (c) => {
  const { need, env, tree, unitId } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const kind = c.req.query("kind") === "reminder" ? "reminder" : "invoice";
  return json({ draft: await composeEmail(env, tree, unitId, id, kind), ...(await emailsFor(env, unitId, id)) });
});
invoicesApi.post("/invoices/:id/email", async (c) => {
  const { need, env, tree, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const sent = await sendInvoiceEmail(env, tree, unitId, id, await body(request), email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "email", summary: `Emailed ${sent.kind === "reminder" ? "a reminder about" : ""} ${sent.number} to the client`.replace("  ", " "), actor: email });
  return json(sent, 201);
});

invoicesApi.get("/invoices/:id/project", async (c) => {
  const { env, unitId } = unitOf(c);
  const id = c.req.param("id");
  const found = await env.DB.prepare("SELECT 1 FROM invoices WHERE id = ? AND entity_id = ?").bind(id, unitId).first();
  if (!found) throw new InvoiceError("Invoice not found", 404);
  return json({ projectId: await invoiceProject(env, id) });
});
invoicesApi.put("/invoices/:id/project", async (c) => {
  const { need, env, tree, unitId, request } = unitOf(c);
  need("staff");
  return json(await tagInvoice(env, tree, unitId, c.req.param("id"), String((await body(request)).projectId || "")));
});

// A payment link the client can pay by mobile money or card; a new link stops the old one.
invoicesApi.get("/invoices/:id/pay-link", async (c) => {
  const { need, env, unitId } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const found = await env.DB.prepare("SELECT 1 FROM invoices WHERE id = ? AND entity_id = ?").bind(id, unitId).first();
  if (!found) throw new InvoiceError("Invoice not found", 404);
  return json(await linkState(env, id));
});
invoicesApi.post("/invoices/:id/pay-link", async (c) => {
  const { need, env, tree, unitId, email } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const made = await createLink(env, tree, unitId, id, email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "payLink", summary: `Made a payment link for ${made.number}`, actor: email });
  return json(made, 201);
});
invoicesApi.post("/invoices/:id/pay-link/revoke", async (c) => {
  const { need, env, unitId, email } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const done = await revokeLinks(env, unitId, id, email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "payLink", summary: "Withdrew the payment link", actor: email });
  return json(done);
});

invoicesApi.get("/invoices/:id/credit-notes", async (c) => {
  const { env, unitId } = unitOf(c);
  return json(await creditNotesFor(env, unitId, c.req.param("id")));
});
invoicesApi.post("/invoices/:id/credit-notes", async (c) => {
  const { need, env, tree, unitId, email, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const made = await addCreditNote(env, tree, unitId, id, await body(request), email);
  await logActivity(env, { unitId, kind: "invoice", recordId: id, action: "credit", summary: `Raised credit note ${made.number} on ${made.invoiceNumber}${Number(made.refund) > 0 ? `, with a refund to the client` : ""}`, actor: email });
  return json(made, 201);
});

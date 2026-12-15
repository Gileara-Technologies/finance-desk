// Purchase orders (page #14) and Quotes (page #21) on Hono, for the unit in the X-Unit header.
// Moved out of legacy.ts with the exact same role checks, status codes and activity logging.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import { actOnOrder, getOrder, listOrders, requestFromOrder, saveOrder } from "../purchase-orders";
import { actOnQuote, createQuote, deleteQuote, getQuote, listQuotes, updateQuote } from "../quotes";
import { requireRole, type Role } from "../units";

export const ordersQuotesApi = new Hono<AppEnv>();

/** The unit and the person's role there (viewer at least, or refused). */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

// ---- Purchase orders ----

ordersQuotesApi.get("/purchase-orders", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await listOrders(env, tree, unitId));
});

ordersQuotesApi.post("/purchase-orders", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("staff");
  return json(await saveOrder(env, tree, unitId, await body(request), email), 201);
});

ordersQuotesApi.get("/purchase-orders/:id", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("staff");
  return json(await getOrder(env, tree, unitId, c.req.param("id")));
});

ordersQuotesApi.put("/purchase-orders/:id", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("staff");
  return json(await saveOrder(env, tree, unitId, await body(request), email, c.req.param("id")));
});

// Registered before /:action so Hono matches /request first.
ordersQuotesApi.post("/purchase-orders/:id/request", async (c) => {
  const { env, tree, unitId, email, role, need } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  const done = await requestFromOrder(env, tree, unitId, id, email, role);
  await logActivity(env, {
    unitId,
    kind: "expense",
    recordId: done.requestId,
    action: "fromOrder",
    summary: `Raised a payment request from purchase order ${done.order.number}`,
    actor: email,
  });
  return json(done, 201);
});

ordersQuotesApi.post("/purchase-orders/:id/:action", async (c) => {
  const { env, tree, access, unitId, email, request, need } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  const action = c.req.param("action");
  const saved = await actOnOrder(env, tree, access, unitId, id, action, await body(request), email);
  const said: Record<string, string> = {
    submit: "Sent a purchase order for approval",
    approve: `Approved purchase order ${saved.number}`,
    receive: `Marked ${saved.number} received`,
    close: `Closed ${saved.number}`,
    cancel: `Cancelled ${saved.number || "a draft purchase order"}`,
  };
  await logActivity(env, {
    unitId,
    kind: "purchase",
    recordId: id,
    action,
    summary: said[action] || "Updated a purchase order",
    actor: email,
  });
  if (action === "approve") {
    const companyName = tree.byId.get(unitId)?.name ?? unitId;
    await dispatchIntegrationEvent(
      env,
      {
        entityId: unitId,
        event: "procurement.po_issued",
        title: `Purchase order ${saved.number} issued`,
        description: `Purchase order **${saved.number}** was approved and issued to **${saved.supplier?.name || "Supplier"}**.`,
        fields: [
          { name: "PO #", value: String(saved.number || id), inline: true },
          { name: "Supplier", value: saved.supplier?.name || "–", inline: true },
          { name: "Total", value: `GHS ${saved.total}`, inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Approved by", value: email, inline: true },
        ],
        url: "/next/procurement/orders",
      },
      ctxWaitUntil(c),
    );
  }
  return json(saved);
});

// ---- Quotes ----

ordersQuotesApi.get("/quotes", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await listQuotes(env, tree, unitId));
});

ordersQuotesApi.post("/quotes", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("staff");
  return json(await createQuote(env, tree, unitId, email, await body(request)), 201);
});

ordersQuotesApi.get("/quotes/:id", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("staff");
  return json(await getQuote(env, tree, unitId, c.req.param("id")));
});

ordersQuotesApi.put("/quotes/:id", async (c) => {
  const { env, tree, unitId, request, need } = unitOf(c);
  need("staff");
  return json(await updateQuote(env, tree, unitId, c.req.param("id"), await body(request)));
});

ordersQuotesApi.delete("/quotes/:id", async (c) => {
  const { env, unitId, need } = unitOf(c);
  need("staff");
  return json(await deleteQuote(env, unitId, c.req.param("id")));
});

ordersQuotesApi.post("/quotes/:id/:action", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("staff");
  const id = c.req.param("id");
  const action = c.req.param("action");
  const saved = await actOnQuote(env, tree, unitId, id, action, await body(request), email);
  const said: Record<string, string> = {
    send: `Sent quote ${saved.number}`,
    accept: `Marked quote ${saved.number} accepted`,
    decline: `Marked quote ${saved.number} declined`,
    invoice: `Made a draft invoice from quote ${saved.number}`,
  };
  await logActivity(env, {
    unitId,
    kind: "invoice",
    recordId: action === "invoice" && saved.invoice ? saved.invoice.id : id,
    action: `quote-${action}`,
    summary: said[action] || "Updated a quote",
    actor: email,
  });
  return json(saved);
});

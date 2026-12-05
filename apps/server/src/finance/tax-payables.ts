// Tax (VAT & WHT returns, VAT position) and Payables (suppliers, withholding register,
// staff advances, payment batches) on Hono, for the unit in the X-Unit header.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { batchFile, cancelBatch, createBatch, getBatch, listBatches, markBatchPaid } from "../batches";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { certificateFor, listAdvances, listSuppliers, saveSupplier, withholdingRegister } from "../payables";
import { Store } from "../store";
import { vatReturn } from "../tax";
import { requireRole, type Role } from "../units";
import { recordVatPayment, vatPosition } from "../vat";
import { recordWhtPayment, whtReturn } from "../wht";
import { expenseNotices } from "./notices";

export const taxPayablesApi = new Hono<AppEnv>();

/** The unit, the person's role there (viewer at least, or refused), and a role checker. */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

// ---- Tax returns & VAT position ----

taxPayablesApi.get("/tax/vat-return", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  const month = c.req.query("month") || new Date().toISOString().slice(0, 7);
  return json(await vatReturn(env, tree, unitId, month));
});

taxPayablesApi.get("/tax/wht-return", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  const month = c.req.query("month") || new Date().toISOString().slice(0, 7);
  return json(await whtReturn(env, tree, unitId, month));
});

taxPayablesApi.post("/tax/wht-payments", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("finance");
  const payload = await body(request);
  const done = await recordWhtPayment(env, tree, unitId, payload, email);
  await logActivity(env, {
    unitId: tree.legalUnit(unitId).id,
    kind: "ledger",
    action: "wht",
    summary: `Recorded withholding tax paid to the GRA for ${done.month} (${String(payload.reference || "")})`,
    actor: email,
  });
  return json(done, 201);
});

taxPayablesApi.get("/vat", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  const settings = await new Store(env, tree, unitId).settings();
  if (!settings.onlineVatPayments) return json({ enabled: false });
  return json({ enabled: true, ...(await vatPosition(env, tree, unitId)) });
});

taxPayablesApi.post("/vat/payments", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("finance");
  const settings = await new Store(env, tree, unitId).settings();
  if (!settings.onlineVatPayments) throw new InvoiceError("Online VAT payment is turned off", 403);
  if (!settings.vatRegistered) throw new InvoiceError("Turn on VAT registration before recording a VAT payment", 409);
  const legal = tree.legalUnit(unitId);
  await recordVatPayment(env, legal.id, email, await body(request));
  return json(await vatPosition(env, tree, unitId), 201);
});

// ---- Suppliers ----

taxPayablesApi.get("/suppliers", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await listSuppliers(env, tree, unitId, c.req.query("all") === "1"));
});

taxPayablesApi.post("/suppliers", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("finance");
  const payload = await body(request);
  const saved = await saveSupplier(env, tree, unitId, { ...payload, id: "" }, email);
  await logActivity(env, {
    unitId,
    kind: "supplier",
    recordId: saved.id,
    action: "add",
    summary: `Added supplier ${saved.name}${saved.active ? "" : " (inactive)"}`,
    actor: email,
  });
  return json(saved, 201);
});

taxPayablesApi.put("/suppliers/:id", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const payload = await body(request);
  const saved = await saveSupplier(env, tree, unitId, { ...payload, id }, email);
  await logActivity(env, {
    unitId,
    kind: "supplier",
    recordId: saved.id,
    action: "update",
    summary: `Updated supplier ${saved.name}${saved.active ? "" : " (inactive)"}`,
    actor: email,
  });
  return json(saved);
});

// ---- Withholding register & certificate ----

taxPayablesApi.get("/withholding", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  const month = c.req.query("month") || new Date().toISOString().slice(0, 7);
  return json(await withholdingRegister(env, tree, unitId, month));
});

taxPayablesApi.get("/withholding/:id/certificate", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await certificateFor(env, tree, unitId, c.req.param("id")));
});

// ---- Staff advances ----

taxPayablesApi.get("/advances", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await listAdvances(env, tree, unitId));
});

// ---- Payment batches ----

taxPayablesApi.get("/batches", async (c) => {
  const { env, tree, access, unitId, need } = unitOf(c);
  need("finance");
  return json(await listBatches(env, tree, access, unitId));
});

taxPayablesApi.post("/batches", async (c) => {
  const { env, tree, access, unitId, email, request, need } = unitOf(c);
  need("finance");
  const made = await createBatch(env, tree, access, unitId, await body(request), email);
  await logActivity(env, {
    unitId,
    kind: "expense",
    recordId: made.id,
    action: "batch",
    summary: `Prepared payment batch ${made.number}: ${made.count} payment(s)`,
    actor: email,
  });
  return json(made, 201);
});

taxPayablesApi.get("/batches/:id", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await getBatch(env, tree, unitId, c.req.param("id")));
});

taxPayablesApi.get("/batches/:id/file", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const f = await batchFile(env, tree, unitId, id);
  await logActivity(env, {
    unitId,
    kind: "expense",
    recordId: id,
    action: "batch",
    summary: `Downloaded the upload file for ${f.name.replace(/\.csv$/, "")}`,
    actor: email,
  });
  return new Response(f.text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${f.name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

taxPayablesApi.post("/batches/:id/paid", async (c) => {
  const { env, tree, access, unitId, email, need } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const done = await markBatchPaid(env, tree, access, unitId, id, email);
  await logActivity(env, {
    unitId,
    kind: "expense",
    recordId: id,
    action: "batch",
    summary: `Marked payment batch ${done.number} paid: ${done.paid} paid${done.failed.length ? `, ${done.failed.length} could not be` : ""}`,
    actor: email,
  });
  for (const item of done.items.filter((i) => i.result === "paid")) {
    const row = await env.DB.prepare("SELECT entity_id, number, requested_by FROM expenditures WHERE id = ?")
      .bind(item.expenseId)
      .first<{ entity_id: string; number: string | null; requested_by: string }>();
    if (!row) continue;
    await logActivity(env, {
      unitId: row.entity_id,
      kind: "expense",
      recordId: item.expenseId,
      action: "pay",
      summary: `Paid ${row.number} in batch ${done.number}`,
      actor: email,
    });
    await expenseNotices(env, tree, row.entity_id, { id: item.expenseId, number: row.number, status: "paid", requestedBy: row.requested_by }, email);
  }
  return json(done);
});

taxPayablesApi.post("/batches/:id/cancel", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const done = await cancelBatch(env, tree, unitId, id, email);
  await logActivity(env, {
    unitId,
    kind: "expense",
    recordId: id,
    action: "batch",
    summary: `Cancelled payment batch ${done.number}`,
    actor: email,
  });
  return json(done);
});

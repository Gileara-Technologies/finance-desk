// Petty cash and Payroll on Hono (docs/UPGRADE-PLAN.md, Phase 3, pages 10 & 11): imprest boxes,
// top-ups, payments, cash counts, monthly payroll CSV imports, statutory payments, and reversals.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { importPayroll, payrollMonth, recordPayrollPayment, reversePayroll } from "../payroll";
import { addEntry, listBoxes, saveBox } from "../petty";
import { requireRole, type Role } from "../units";

export const pettyPayrollApi = new Hono<AppEnv>();

/** The unit and the person's role there (viewer at least, or refused). */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

// ---- Petty cash (/api/petty…) ----

pettyPayrollApi.get("/petty", async (c) => {
  const { env, tree, access, unitId, email } = unitOf(c);
  return json(await listBoxes(env, tree, access, unitId, email));
});

pettyPayrollApi.post("/petty", async (c) => {
  const { env, tree, access, unitId, email, request } = unitOf(c);
  const saved = await saveBox(env, tree, access, unitId, await body(request), email, "");
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "bank", recordId: saved.id, action: "petty", summary: "Set up a petty cash box", actor: email });
  return json(saved, 201);
});

pettyPayrollApi.put("/petty/:id", async (c) => {
  const { env, tree, access, unitId, email, request } = unitOf(c);
  const id = c.req.param("id");
  const saved = await saveBox(env, tree, access, unitId, await body(request), email, id);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "bank", recordId: saved.id, action: "petty", summary: "Changed a petty cash box", actor: email });
  return json(saved);
});

pettyPayrollApi.post("/petty/:id/entries", async (c) => {
  const { env, tree, access, unitId, email, request } = unitOf(c);
  const id = c.req.param("id");
  const payload = await body(request);
  const done = await addEntry(env, tree, access, unitId, id, payload, email);
  const said: Record<string, string> = {
    topup: "Topped up petty cash",
    spend: "Recorded a petty cash payment",
    count: `Counted petty cash${done.variance && Number(done.variance) ? ` (difference ${done.variance})` : ""}`,
  };
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "bank", recordId: id, action: "petty", summary: said[String(payload.kind)] || "Petty cash", actor: email });
  return json(done, 201);
});

// ---- Payroll (/api/payroll…) ----

pettyPayrollApi.get("/payroll", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  const month = c.req.query("month") || new Date().toISOString().slice(0, 7);
  return json(await payrollMonth(env, tree, unitId, month));
});

pettyPayrollApi.post("/payroll", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const done = await importPayroll(env, tree, unitId, await body(request), email);
  await logActivity(env, {
    unitId: tree.legalUnit(unitId).id,
    kind: "ledger",
    recordId: done.id,
    action: "payroll",
    summary: `Imported the payroll for ${done.month}: ${done.totals.employees} employees (${done.journal})`,
    actor: email,
  });
  return json(done, 201);
});

pettyPayrollApi.post("/payroll/payments", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const payload = await body(request);
  const done = await recordPayrollPayment(env, tree, unitId, payload, email);
  await logActivity(env, {
    unitId: tree.legalUnit(unitId).id,
    kind: "ledger",
    action: "payroll",
    summary: `Recorded ${String(payload.kind).replace("_", " ")} paid for ${done.month} (${String(payload.reference || "")})`,
    actor: email,
  });
  return json(done, 201);
});

pettyPayrollApi.post("/payroll/:id/reverse", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const done = await reversePayroll(env, tree, unitId, id, email);
  await logActivity(env, {
    unitId: tree.legalUnit(unitId).id,
    kind: "ledger",
    recordId: id,
    action: "payroll",
    summary: `Reversed the payroll for ${done.month}`,
    actor: email,
  });
  return json(done);
});

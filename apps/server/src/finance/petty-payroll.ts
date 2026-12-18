// Petty cash and Payroll on Hono (docs/UPGRADE-PLAN.md, Phase 3, pages 10 & 11): imprest boxes,
// top-ups, payments, cash counts, monthly payroll CSV imports, statutory payments, and reversals.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { importPayroll, payrollMonth, postDraft, recordPayrollPayment, reversePayroll } from "../payroll";
import { approveFinance, approveHr, cancelRun, createPayRun, isHr, listBanks, listPayoutAccounts, payRunForMonth, refreshRun, savePayoutAccount, sendRun, skipLine, viewRun } from "../payruns";
import { addEntry, listBoxes, saveBox } from "../petty";
import { InvoiceError } from "@finance-desk/core";
import { atLeast, requireRole, type Role } from "../units";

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

// ---- Posting HR's payroll, payout accounts and pay runs (docs/PAYROLL-PAYSTACK.md) ----

pettyPayrollApi.post("/payroll/post", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const done = await postDraft(env, tree, unitId, await body(request), email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Posted the payroll for ${done.month}: ${done.totals.employees} employees (${done.journal})`, actor: email });
  return json(done, 201);
});

/** The unit named in X-Unit, for people whose right comes from an HR role and not a company role. */
function looseUnit(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  if (!ctx.tree.byId.has(unitId)) throw new InvoiceError("No such company", 404);
  return { ...ctx, unitId };
}

/** Finance, or an HR officer, looks after payout accounts and sees the pay run. */
async function accountsGate(c: Context<AppEnv>) {
  const u = looseUnit(c);
  if (u.access.get(u.unitId) && atLeast(u.access.get(u.unitId)!, "finance")) return u;
  if (await isHr(u.env, u.tree, u.unitId, u.email)) return u;
  throw new InvoiceError("Payroll payouts are for finance and HR officers", 403);
}

pettyPayrollApi.get("/payroll/payouts", async (c) => {
  const { env, tree, unitId } = await accountsGate(c);
  return json(await listPayoutAccounts(env, tree, unitId));
});

pettyPayrollApi.get("/payroll/banks", async (c) => {
  const { env, tree, unitId } = await accountsGate(c);
  return json(await listBanks(env, tree, unitId));
});

pettyPayrollApi.put("/payroll/payouts/:staffId", async (c) => {
  const { env, tree, unitId, email, request } = await accountsGate(c);
  const saved = await savePayoutAccount(env, tree, unitId, c.req.param("staffId"), await body(request), email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", action: "payroll", summary: `Saved a payout account for ${c.req.param("staffId")}`, actor: email });
  return json(saved);
});

pettyPayrollApi.get("/payroll/pay-run", async (c) => {
  const { env, tree, unitId } = await accountsGate(c);
  return json(await payRunForMonth(env, tree, unitId, c.req.query("month") || new Date().toISOString().slice(0, 7)));
});

pettyPayrollApi.post("/payroll/pay-run", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const month = String((await body(request)).month || "");
  const made = await createPayRun(env, tree, unitId, month, email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: made.id, action: "payroll", summary: `Made the salary pay run for ${month}`, actor: email });
  return json(made, 201);
});

pettyPayrollApi.get("/payroll/pay-run/:id", async (c) => {
  const { env, tree, unitId } = await accountsGate(c);
  return json(await viewRun(env, tree, unitId, c.req.param("id")));
});

pettyPayrollApi.post("/payroll/pay-run/:id/skip", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const b = await body(request);
  const done = await skipLine(env, tree, unitId, c.req.param("id"), Number(b.seq), b.skip !== false);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Changed a line of the ${done.month} pay run; approvals start again`, actor: email });
  return json(done);
});

pettyPayrollApi.post("/payroll/pay-run/:id/approve-hr", async (c) => {
  const { env, tree, unitId, email } = looseUnit(c);
  const done = await approveHr(env, tree, unitId, c.req.param("id"), email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `HR approved the ${done.month} pay run`, actor: email });
  return json(done);
});

pettyPayrollApi.post("/payroll/pay-run/:id/approve-finance", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const done = await approveFinance(env, tree, unitId, c.req.param("id"), email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Finance approved the ${done.month} pay run`, actor: email });
  return json(done);
});

pettyPayrollApi.post("/payroll/pay-run/:id/send", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const b = await body(request);
  const done = await sendRun(env, tree, unitId, c.req.param("id"), b, email);
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Sent salaries for ${done.month} through Paystack (${b.mode === "single" ? "one by one" : "one batch"})`, actor: email });
  return json(done);
});

pettyPayrollApi.post("/payroll/pay-run/:id/refresh", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await refreshRun(env, tree, unitId, c.req.param("id")));
});

pettyPayrollApi.post("/payroll/pay-run/:id/cancel", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const done = await cancelRun(env, tree, unitId, c.req.param("id"));
  await logActivity(env, { unitId: tree.legalUnit(unitId).id, kind: "ledger", recordId: done.id, action: "payroll", summary: `Cancelled the ${done.month} pay run`, actor: email });
  return json(done);
});

// Receivables & online payments on Hono (docs/UPGRADE-PLAN.md, Phase 3, pages #8 and #9):
// client balances, client statements, overdue reminders, and Paystack online payments/settlements/refunds,
// for the unit in the X-Unit header.
import { Hono, type Context } from "hono";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { listOnlinePayments, listSettlements, refundPayment } from "../online";
import { overdueForReminders } from "../outbound";
import { clientBalances, clientStatement } from "../statements";
import { requireRole, type Role } from "../units";

export const receivablesApi = new Hono<AppEnv>();

/** The unit and the person's role there (viewer at least, or refused). */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

receivablesApi.get("/clients/balances", async (c) => {
  const { env, unitId } = unitOf(c);
  return json(await clientBalances(env, unitId));
});

receivablesApi.get("/clients/statement", async (c) => {
  const { env, unitId } = unitOf(c);
  const q = c.req.query();
  const year = new Date().getUTCFullYear();
  return json(await clientStatement(env, unitId, q.client || "", q.from || `${year}-01-01`, q.to || new Date().toISOString().slice(0, 10)));
});

receivablesApi.get("/online-payments", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await listOnlinePayments(env, tree, unitId));
});

receivablesApi.get("/online-payments/settlements", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await listSettlements(env, tree, unitId));
});

receivablesApi.post("/online-payments/:ref/refund", async (c) => {
  const { env, tree, unitId, email, request, need } = unitOf(c);
  need("finance");
  const ref = decodeURIComponent(c.req.param("ref"));
  const payload = await body(request);
  return json(await refundPayment(env, tree, unitId, ref, payload.reason, email));
});

receivablesApi.get("/reminders", async (c) => {
  const { env, unitId, need } = unitOf(c);
  need("finance");
  return json(await overdueForReminders(env, unitId));
});

// Expenditure requests on Hono (docs/UPGRADE-PLAN.md, page 23), moved from legacy.ts with the same
// rules: anyone with a role on the unit reads; staff and above write; who may take each step is
// decided in expenditure.ts. Every request acts on the unit in the X-Unit header.
import { ExpenseAct, ExpenseFields, ExpenseSubmit } from "@finance-desk/contracts";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { Expenses } from "../expenditure";
import { valid, type AppEnv, type Ctx } from "../hono";
import { json } from "../http";
import { ctxWaitUntil, dispatchIntegrationEvent } from "../integrations";
import { requireRole, type Role } from "../units";
import { expenseNotices } from "./notices";

export const expensesApi = new Hono<AppEnv>();

/** The unit the request acts on, the person's role there, and the request book for it. */
function book(ctx: Ctx) {
  const { request, env, tree, access, email } = ctx;
  const unitId = request.headers.get("X-Unit") || "";
  const role = requireRole(access, unitId, "viewer");
  const need = (r: Role) => requireRole(access, unitId, r);
  return { env, tree, email, unitId, need, expenses: new Expenses(env, tree, unitId, email, role) };
}

/** What a step is called in the activity log. */
const SAID: Record<string, string> = {
  submit: "Submitted",
  endorse: "Endorsed",
  review: "Reviewed",
  verify: "Verified",
  authorise: "Authorised",
  retire: "Recorded a retirement on",
  pay: "Paid",
  reconcile: "Reconciled",
  sendBack: "Sent back",
  reject: "Rejected",
  cancel: "Cancelled",
  addEvidence: "Added evidence to",
  fileEvidence: "Filed evidence on",
  awaitingEvidence: "Asked for evidence on",
};

expensesApi.get("/expenses", async (c) => json(await book(c.get("ctx")).expenses.list()));

expensesApi.post("/expenses", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  return json(await b.expenses.create(), 201);
});

expensesApi.get("/expenses/:id", async (c) => json(await book(c.get("ctx")).expenses.get(c.req.param("id"))));

expensesApi.put("/expenses/:id", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  return json(await b.expenses.update(c.req.param("id"), await valid(c.req.raw, ExpenseFields)));
});

expensesApi.delete("/expenses/:id", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  const id = c.req.param("id");
  await b.expenses.delete(id);
  return json({ deleted: id });
});

expensesApi.post("/expenses/:id/submit", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  const id = c.req.param("id");
  const saved = await b.expenses.submit(id, { opsRequired: Boolean((await valid(c.req.raw, ExpenseSubmit)).opsRequired) });
  await logActivity(b.env, { unitId: b.unitId, kind: "expense", recordId: id, action: "submit", summary: `Submitted ${saved.number}`, actor: b.email });
  await expenseNotices(b.env, b.tree, b.unitId, saved, b.email);
  const companyName = b.tree.byId.get(b.unitId)?.name ?? b.unitId;
  const purpose = saved.items.find((i) => i.description)?.description || "Expenditure request";
  await dispatchIntegrationEvent(
    b.env,
    {
      entityId: b.unitId,
      event: "expense.submitted",
      title: `Expense ${saved.number} submitted`,
      description: `**${b.email}** submitted an expenditure request for **GHS ${saved.totals.requested}** (${purpose}).`,
      fields: [
        { name: "Request #", value: String(saved.number || id), inline: true },
        { name: "Payee", value: saved.payee || "—", inline: true },
        { name: "Amount", value: `GHS ${saved.totals.requested}`, inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Requested by", value: b.email, inline: true },
      ],
      url: `/next/finance/expenditure?open=${encodeURIComponent(id)}`,
    },
    ctxWaitUntil(c),
  );
  return json(saved);
});

expensesApi.post("/expenses/:id/duplicate", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  return json(await b.expenses.duplicate(c.req.param("id")), 201);
});

expensesApi.post("/expenses/:id/act", async (c) => {
  const b = book(c.get("ctx"));
  const id = c.req.param("id");
  const payload = await valid(c.req.raw, ExpenseAct);
  // A sign-off is checked against the named signers instead of the role on the unit.
  if (payload.action !== "signOff") b.need("staff");
  const saved = await b.expenses.act(id, payload);
  const summary = payload.action === "signOff" ? `Signed off (${String(payload.tier || "")})` : SAID[payload.action] || "Updated";
  await logActivity(b.env, { unitId: b.unitId, kind: "expense", recordId: id, action: payload.action, summary: `${summary} ${saved.number || "a draft"}`, actor: b.email });
  if (!["addEvidence", "fileEvidence", "retire"].includes(payload.action)) await expenseNotices(b.env, b.tree, b.unitId, saved, b.email);
  if (payload.action === "authorise" && saved.status === "payment") {
    const companyName = b.tree.byId.get(b.unitId)?.name ?? b.unitId;
    const purpose = saved.items.find((i) => i.description)?.description || "Expenditure request";
    await dispatchIntegrationEvent(
      b.env,
      {
        entityId: b.unitId,
        event: "expense.approved",
        title: `Expense ${saved.number} approved`,
        description: `Final approval granted for **${saved.number}** (**GHS ${saved.totals.requested}**) — ready for payment.`,
        fields: [
          { name: "Request #", value: String(saved.number || id), inline: true },
          { name: "Payee", value: saved.payee || "—", inline: true },
          { name: "Amount", value: `GHS ${saved.totals.requested}`, inline: true },
          { name: "Company", value: companyName, inline: true },
          { name: "Purpose", value: purpose.slice(0, 200), inline: false },
          { name: "Approved by", value: b.email, inline: true },
        ],
        url: `/next/finance/expenditure?open=${encodeURIComponent(id)}`,
      },
      ctxWaitUntil(c),
    );
  }
  return json(saved);
});

// Statuses never jump: the request answers that it moves one step at a time.
expensesApi.post("/expenses/:id/status", async (c) => {
  const b = book(c.get("ctx"));
  b.need("staff");
  return json(await b.expenses.setStatus(c.req.param("id"), ""));
});

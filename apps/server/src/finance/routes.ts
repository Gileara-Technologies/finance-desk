// Centra Finance's routes on Hono (docs/UPGRADE-PLAN.md, Phase 3), moved out of legacy.ts one page
// at a time and checked against @finance-desk/contracts. Mounted at /api before the old table, so a
// path not answered here still falls through to legacy.ts.
import { InsightsQuery, PutSignature } from "@finance-desk/contracts";
import { Hono } from "hono";
import { json } from "../http";
import { valid, validValue, type AppEnv } from "../hono";
import { insights } from "../insights";
import { putSignature, signatureOf } from "../people";
import { tracker } from "../tracker";
import { expensesApi } from "./expenses";
import { financeHome } from "./home";
import { invoicesApi } from "./invoices";

export const financeApi = new Hono<AppEnv>();

// Expenditure requests (page 23).
financeApi.route("/", expensesApi);

// The Tracker: every request the person can see, across their units, and whose step is next.
financeApi.get("/tracker", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await tracker(env, tree, access, email));
});

// Your saved signature, stamped on the steps you sign.
financeApi.get("/me/signature", async (c) => {
  const { env, email } = c.get("ctx");
  return json({ signature: await signatureOf(env, email) });
});
financeApi.put("/me/signature", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await putSignature(env, email, await valid(c.req.raw, PutSignature)));
});

// Insights: reporting from the register, for every unit the person can see or one unit and below.
// The unit comes from ?unit=, else the X-Unit header; a unit outside the person's reach is ignored.
financeApi.get("/insights", async (c) => {
  const { env, tree, access, request } = c.get("ctx");
  const q = validValue(c.req.query(), InsightsQuery);
  return json(await insights(env, tree, access, { scope: q.scope, unitId: q.unit || request.headers.get("X-Unit") || "", year: q.year }));
});

// Finance home: each role's figures, what waits on you, and recent activity, for the unit in X-Unit.
financeApi.get("/finance/home", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  return json(await financeHome(env, tree, access, email, request.headers.get("X-Unit") || ""));
});

// Invoices: the list, drafts, issue, payments, credit notes, email and pay links (finance/invoices.ts).
financeApi.route("/", invoicesApi);

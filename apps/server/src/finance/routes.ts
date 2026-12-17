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
import { groupBudgetApi } from "./group-budget";
import { receivablesApi } from "./receivables";
import { pettyPayrollApi } from "./petty-payroll";
import { taxPayablesApi } from "./tax-payables";
import { ordersQuotesApi } from "./orders-quotes";
import { bankApi } from "./bank";
import { booksApi } from "./books";
import { settingsApi } from "./settings";
import { companyUnitsApi } from "../departments";
import { peopleApi } from "./people";
import { profileApi } from "./profile";
import { orgApi } from "./org";
import { ticketsCoreApi } from "./tickets-core";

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
// Group, budget and projects (pages 6-7).
financeApi.route("/", groupBudgetApi);
// Client statements, reminders and online payments (pages 8-9).
financeApi.route("/", receivablesApi);
// Petty cash and payroll (pages 10-11).
financeApi.route("/", pettyPayrollApi);
// Tax, VAT, withholding, suppliers, advances and payment batches (pages 12-13).
financeApi.route("/", taxPayablesApi);
// Purchase orders and quotes (pages 14, 21).
financeApi.route("/", ordersQuotesApi);
// Bank accounts, statement imports and reconciliation (page 15).
financeApi.route("/", bankApi);
// Books, journals, adjustments, fixed assets, periods, cash, scenarios, duties and reports (page 16).
financeApi.route("/", booksApi);
// Company settings, approval rules, icon/logo, backups and error reports (page 17).
financeApi.route("/", settingsApi);
// People and access, units, colleagues and stand-ins (page 18).
financeApi.route("/", peopleApi);

// Departments and teams.
financeApi.route("/", companyUnitsApi);
// Profile, /me/* and sessions (page 19).
financeApi.route("/", profileApi);
// Organisation, offices, reporting lines, approval chains and restricted vault (page 20).
financeApi.route("/", orgApi);
// Invoice tickets, attachments, comments, activity, search, changes, rates, presence, credit notes and recurring (page 22).
financeApi.route("/", ticketsCoreApi);

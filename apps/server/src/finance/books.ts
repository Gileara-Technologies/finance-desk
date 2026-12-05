// Books, cash forecast, scenarios, segregation of duties, and scheduled reports on Hono
// (docs/UPGRADE-PLAN.md, Phase 3, page 16). Moved out of legacy.ts with the same role rules,
// status codes, activity logging and binary/CSV download headers.
import { InvoiceError } from "@finance-desk/core";
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { addAdjustment, listAdjustments, stopPrepayment } from "../adjustments";
import { addAsset, disposeAsset, listAssets, runDepreciation } from "../assets";
import { auditPack } from "../auditpack";
import { cashView, listScenarios, parseWhatIf, removeScenario, saveScenario } from "../cash";
import { exportBooks } from "../exporting";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import {
  accountLedger,
  addJournal,
  balanceSheet,
  chartFor,
  entriesFor,
  financeCompanies,
  groupEntries,
  listJournals,
  listPeriods,
  profitAndLoss,
  reverseJournal,
  setPeriod,
  trialBalance,
} from "../ledger";
import { mySubscriptions, sendReportNow, setSubscription } from "../reports";
import { dutiesReport } from "../sod";
import { requireRole, type Role } from "../units";

export const booksApi = new Hono<AppEnv>();

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dateOr = (v: string | undefined, fallback: string) => (v && DAY.test(v) ? v : fallback);

/** The unit from X-Unit, viewer check (matching legacy.ts unitRoutes), and role helper. */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

/** Finance-gated context for /books/*, with company vs consolidated group loader. */
function booksCtx(c: Context<AppEnv>) {
  const u = unitOf(c);
  u.need("finance");
  const legalId = u.tree.legalUnit(u.unitId).id;
  const today = new Date().toISOString().slice(0, 10);
  const group = c.req.query("scope") === "group";
  const name = group ? "The group, consolidated" : u.tree.get(legalId).legalName || u.tree.get(legalId).name;
  const loadBooks = async (to: string) => {
    if (!group) return entriesFor(u.env, u.tree, legalId, to);
    const companies = financeCompanies(u.tree, u.access);
    if (!companies.length) throw new InvoiceError("The group view needs the finance role on at least one company", 403);
    return groupEntries(u.env, u.tree, companies, to);
  };
  return { ...u, legalId, today, group, name, loadBooks };
}

// ---- Chart of accounts & financial statements ----

booksApi.get("/books/accounts", async (c) => {
  const { env, legalId, name } = booksCtx(c);
  const chart = await chartFor(env, legalId);
  return json({ company: name, accounts: chart.accounts });
});

booksApi.get("/books/trial-balance", async (c) => {
  const { today, name, loadBooks } = booksCtx(c);
  const to = dateOr(c.req.query("to"), today);
  const { entries, accounts } = await loadBooks(to);
  return json({ company: name, ...trialBalance(entries, accounts, to) });
});

booksApi.get("/books/pl", async (c) => {
  const { today, name, loadBooks } = booksCtx(c);
  const to = dateOr(c.req.query("to"), today);
  const from = dateOr(c.req.query("from"), `${to.slice(0, 4)}-01-01`);
  const { entries, accounts } = await loadBooks(to);
  return json({ company: name, ...profitAndLoss(entries, accounts, from, to) });
});

booksApi.get("/books/balance-sheet", async (c) => {
  const { today, name, loadBooks } = booksCtx(c);
  const at = dateOr(c.req.query("at"), today);
  const { entries, accounts } = await loadBooks(at);
  return json({ company: name, ...balanceSheet(entries, accounts, at) });
});

booksApi.get("/books/ledger", async (c) => {
  const { today, name, loadBooks } = booksCtx(c);
  const to = dateOr(c.req.query("to"), today);
  const from = dateOr(c.req.query("from"), `${to.slice(0, 4)}-01-01`);
  const { entries, accounts } = await loadBooks(to);
  return json({ company: name, ...accountLedger(entries, accounts, c.req.query("code") || "", from, to) });
});

// ---- Manual journals ----

booksApi.get("/books/journals", async (c) => {
  const { env, legalId } = booksCtx(c);
  return json(await listJournals(env, legalId));
});

booksApi.post("/books/journals", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const made = await addJournal(env, tree, unitId, await body(request), email);
  await logActivity(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "journal", summary: `Posted journal ${made.number}: ${made.memo}`, actor: email });
  return json(made, 201);
});

booksApi.post("/books/journals/:id/reverse", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const made = await reverseJournal(env, tree, unitId, c.req.param("id"), await body(request), email);
  await logActivity(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "journal", summary: `Posted ${made.number}, ${made.memo}`, actor: email });
  return json(made, 201);
});

// ---- Audit pack ZIP & accounting software CSV export ----

booksApi.get("/books/audit-pack", async (c) => {
  const { env, tree, unitId, legalId, today, email } = booksCtx(c);
  const pack = await auditPack(env, tree, unitId, dateOr(c.req.query("from"), `${today.slice(0, 4)}-01-01`), dateOr(c.req.query("to"), today), email);
  await logActivity(env, { unitId: legalId, kind: "ledger", action: "auditPack", summary: `Downloaded the audit pack ${pack.name}`, actor: email });
  return new Response(pack.bytes, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${pack.name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

booksApi.get("/books/export", async (c) => {
  const { env, tree, legalId, today, email } = booksCtx(c);
  const f = await exportBooks(env, tree, legalId, c.req.query("format") || "generic", dateOr(c.req.query("from"), `${today.slice(0, 4)}-01-01`), dateOr(c.req.query("to"), today));
  await logActivity(env, { unitId: legalId, kind: "ledger", action: "export", summary: `Exported the books for accounting software (${f.name})`, actor: email });
  return new Response(f.text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${f.name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

// ---- Accruals & prepayments ----

booksApi.get("/books/adjustments", async (c) => {
  const { env, tree, unitId } = booksCtx(c);
  return json(await listAdjustments(env, tree, unitId));
});

booksApi.post("/books/adjustments", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const made = await addAdjustment(env, tree, unitId, await body(request), email);
  await logActivity(env, {
    unitId: legalId,
    kind: "ledger",
    recordId: made.id,
    action: made.kind,
    summary: `Added ${made.kind === "accrual" ? "an accrual" : `a prepayment over ${made.months} months`}: ${made.memo}`,
    actor: email,
  });
  return json(made, 201);
});

booksApi.post("/books/adjustments/:id/stop", async (c) => {
  const { env, tree, unitId, legalId, email } = booksCtx(c);
  const id = c.req.param("id");
  const done = await stopPrepayment(env, tree, unitId, id, email);
  await logActivity(env, { unitId: legalId, kind: "ledger", recordId: id, action: "prepayment", summary: `Stopped the prepayment ${done.memo} and released the rest`, actor: email });
  return json(done);
});

// ---- Fixed assets (static /depreciate BEFORE parameterised /:id/dispose) ----

booksApi.get("/books/assets", async (c) => {
  const { env, tree, unitId } = booksCtx(c);
  return json(await listAssets(env, tree, unitId));
});

booksApi.post("/books/assets", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const made = await addAsset(env, tree, unitId, await body(request), email);
  await logActivity(env, { unitId: legalId, kind: "ledger", recordId: made.id, action: "asset", summary: `Added a fixed asset (${made.journal})`, actor: email });
  return json(made, 201);
});

booksApi.post("/books/assets/depreciate", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const done = await runDepreciation(env, tree, unitId, String((await body(request)).month || ""), email);
  await logActivity(env, {
    unitId: legalId,
    kind: "ledger",
    action: "depreciation",
    summary: `Charged depreciation for ${done.month}: ${done.total} on ${done.assets} asset(s) (${done.journal})`,
    actor: email,
  });
  return json(done, 201);
});

booksApi.post("/books/assets/:id/dispose", async (c) => {
  const { env, tree, unitId, legalId, email, request } = booksCtx(c);
  const id = c.req.param("id");
  const done = await disposeAsset(env, tree, unitId, id, await body(request), email);
  await logActivity(env, { unitId: legalId, kind: "ledger", recordId: id, action: "asset", summary: `Disposed of a fixed asset (${done.journal})`, actor: email });
  return json(done);
});

// ---- Closing months / periods ----

booksApi.get("/books/periods", async (c) => {
  const { env, tree, unitId, today } = booksCtx(c);
  return json(await listPeriods(env, tree, unitId, Number(c.req.query("year")) || Number(today.slice(0, 4))));
});

booksApi.post("/books/periods", async (c) => {
  const { env, tree, access, unitId, legalId, email, request } = booksCtx(c);
  const payload = await body(request);
  const done = await setPeriod(env, tree, access, unitId, payload, email);
  await logActivity(env, {
    unitId: legalId,
    kind: "period",
    action: String(payload.action),
    summary: `${payload.action === "close" ? "Closed" : "Reopened"} ${String(payload.month)}${payload.note ? `: ${String(payload.note).slice(0, 120)}` : ""}`,
    actor: email,
  });
  return json(done);
});

// ---- Cash forecast & what-if scenarios ----

booksApi.get("/cash", async (c) => {
  const { env, tree, access, unitId, need } = unitOf(c);
  need("finance");
  return json(await cashView(env, tree, access, unitId, c.req.query("scope") === "group" ? "group" : "company"));
});

booksApi.post("/cash/what-if", async (c) => {
  const { env, tree, access, unitId, need, request } = unitOf(c);
  need("finance");
  const payload = await body(request);
  return json(await cashView(env, tree, access, unitId, payload.scope === "group" ? "group" : "company", parseWhatIf(payload.items)));
});

booksApi.get("/scenarios", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await listScenarios(env, tree, unitId));
});

booksApi.post("/scenarios", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  return json(await saveScenario(env, tree, unitId, await body(request), email), 201);
});

booksApi.put("/scenarios/:id", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  return json(await saveScenario(env, tree, unitId, await body(request), email, c.req.param("id")));
});

booksApi.delete("/scenarios/:id", async (c) => {
  const { env, tree, unitId, need } = unitOf(c);
  need("finance");
  return json(await removeScenario(env, tree, unitId, c.req.param("id")));
});

// ---- Segregation of duties ----

booksApi.get("/duties", async (c) => {
  const { env, tree, access, unitId } = unitOf(c);
  const year = new Date().getUTCFullYear();
  return json(
    await dutiesReport(
      env,
      tree,
      access,
      unitId,
      c.req.query("from") || `${year}-01-01`,
      c.req.query("to") || new Date().toISOString().slice(0, 10),
    ),
  );
});

// ---- Scheduled email reports ----

booksApi.get("/reports/subscriptions", async (c) => {
  const { env, tree, access, email, unitId } = unitOf(c);
  return json(await mySubscriptions(env, tree, access, email, unitId));
});

booksApi.put("/reports/subscriptions", async (c) => {
  const { env, tree, access, email, unitId, request } = unitOf(c);
  return json(await setSubscription(env, tree, access, email, unitId, await body(request)));
});

booksApi.post("/reports/send", async (c) => {
  const { env, tree, access, email, unitId, request } = unitOf(c);
  const done = await sendReportNow(env, tree, access, email, unitId, (await body(request)).report);
  await logActivity(env, {
    unitId: tree.legalUnit(unitId).id,
    kind: "ledger",
    action: "report",
    summary: `Sent themselves the ${String(done.report).replace("_", " ")} report`,
    actor: email,
  });
  return json(done);
});

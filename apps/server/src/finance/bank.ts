// Bank and MoMo accounts, statement import and reconciliation on Hono (docs/UPGRADE-PLAN.md,
// Phase 3, page 15). Moved out of legacy.ts with the same finance role rule, activity logging,
// and automatic reconciliation of matched paid expenditure requests.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { autoMatch, importStatement, listAccounts, listLines, matchLine, saveAccount, unmatchLine } from "../bank";
import { Expenses } from "../expenditure";
import type { AppEnv, Ctx } from "../hono";
import { body, json } from "../http";
import { requireRole } from "../units";

export const bankApi = new Hono<AppEnv>();

/** The unit in X-Unit, verified for the finance role. */
function financeUnit(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  requireRole(ctx.access, unitId, "finance");
  return { ctx, unitId };
}

/** A matched payment out marks the expenditure request reconciled. Never fails the match. */
async function reconcileExpenses(ctx: Ctx, ids: string[]) {
  for (const id of ids) {
    const row = await ctx.env.DB.prepare("SELECT entity_id, status, number FROM expenditures WHERE id = ?").bind(id).first<{ entity_id: string; status: string; number: string | null }>();
    if (!row || row.status !== "paid") continue;
    const role = ctx.access.get(row.entity_id);
    if (!role) continue;
    await new Expenses(ctx.env, ctx.tree, row.entity_id, ctx.email, role)
      .act(id, { action: "reconcile" })
      .then(() => logActivity(ctx.env, { unitId: row.entity_id, kind: "expense", recordId: id, action: "reconcile", summary: `Reconciled ${row.number} to the bank statement`, actor: ctx.email }))
      .catch(() => undefined);
  }
}

bankApi.get("/bank/accounts", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  return json(await listAccounts(ctx.env, ctx.tree, unitId));
});

bankApi.post("/bank/accounts", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const saved = await saveAccount(ctx.env, ctx.tree, unitId, await body(ctx.request), ctx.email);
  await logActivity(ctx.env, { unitId, kind: "bank", recordId: saved.id, action: "add", summary: `Added the account ${saved.name}`, actor: ctx.email });
  return json(saved, 201);
});

bankApi.put("/bank/accounts/:id", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const id = c.req.param("id");
  const saved = await saveAccount(ctx.env, ctx.tree, unitId, await body(ctx.request), ctx.email, id);
  await logActivity(ctx.env, { unitId, kind: "bank", recordId: id, action: "update", summary: `Updated the account ${saved.name}`, actor: ctx.email });
  return json(saved);
});

bankApi.get("/bank/accounts/:id/lines", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const q = c.req.query();
  return json(await listLines(ctx.env, ctx.tree, unitId, c.req.param("id"), { show: q.show || "", from: q.from || "", to: q.to || "" }));
});

bankApi.post("/bank/accounts/:id/import", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const id = c.req.param("id");
  const done = await importStatement(ctx.env, ctx.tree, unitId, id, await body(ctx.request), ctx.email);
  if ("added" in done) {
    await logActivity(ctx.env, { unitId, kind: "bank", recordId: id, action: "import", summary: `Imported a statement: ${done.added} new lines, ${done.matched} matched`, actor: ctx.email });
    await reconcileExpenses(ctx, done.matchedExpenses || []);
  }
  return json(done);
});

bankApi.post("/bank/accounts/:id/auto-match", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const done = await autoMatch(ctx.env, ctx.tree, unitId, c.req.param("id"), ctx.email);
  await reconcileExpenses(ctx, done.expenses);
  return json(done);
});

bankApi.post("/bank/lines/:id/match", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  const done = await matchLine(ctx.env, ctx.tree, unitId, c.req.param("id"), await body(ctx.request), ctx.email);
  if (done.kind === "expense" && done.matchId) await reconcileExpenses(ctx, [done.matchId]);
  return json(done);
});

bankApi.post("/bank/lines/:id/unmatch", async (c) => {
  const { ctx, unitId } = financeUnit(c);
  return json(await unmatchLine(ctx.env, ctx.tree, unitId, c.req.param("id")));
});

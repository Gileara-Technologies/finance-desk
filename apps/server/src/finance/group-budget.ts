// Group view, annual budget and cost centres/projects on Hono (docs/UPGRADE-PLAN.md, Phase 3).
// Moved out of legacy.ts with the same role rules, status codes and activity logs.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { budgetMoves, moveBudget, readBudget, saveBudget } from "../budget";
import { groupSummary } from "../group";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { listProjects, saveProject } from "../projects";
import { requireRole, type Role } from "../units";
import { seedCostCentres } from "../workflow";

export const groupBudgetApi = new Hono<AppEnv>();

/** The unit named in X-Unit and the person's role there (viewer at least, or refused). */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need };
}

// Group view: this year's income and spending for every unit the person can see (no X-Unit needed).
groupBudgetApi.get("/group", async (c) => {
  const { env, tree, access } = c.get("ctx");
  return json(await groupSummary(env, tree, access));
});

// Annual budget for one unit, phased by month.
groupBudgetApi.get("/budget", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  const y = Number(c.req.query("year"));
  return json(await readBudget(env, tree, unitId, Number.isInteger(y) && y >= 2020 && y <= 2100 ? y : undefined));
});

groupBudgetApi.put("/budget", async (c) => {
  const { env, unitId, email, need, request } = unitOf(c);
  need("finance");
  const saved = await saveBudget(env, unitId, email, await body(request));
  await logActivity(env, { unitId, kind: "budget", action: "save", summary: `Changed the ${saved.year} budget`, actor: email });
  return json(saved);
});

// Top-ups, reallocations, cuts and carry-overs, with the reason kept in a ledger.
groupBudgetApi.get("/budget/moves", async (c) => {
  const { env, unitId } = unitOf(c);
  const y = Number(c.req.query("year"));
  return json(await budgetMoves(env, unitId, Number.isInteger(y) && y >= 2020 && y <= 2100 ? y : Number(new Date().getFullYear())));
});

groupBudgetApi.post("/budget/moves", async (c) => {
  const { env, unitId, email, need, request } = unitOf(c);
  need("finance");
  const input = await body(request);
  const saved = await moveBudget(env, unitId, email, input);
  const made = saved.moves[0];
  await logActivity(env, { unitId, kind: "budget", action: "move", summary: `Budget ${made?.kind.replace("_", "-")}: GHS ${made?.amount}${made?.fromLine ? ` from ${made.fromLine}` : ""}${made?.toLine ? ` to ${made.toLine}` : ""}`, actor: email });
  return json(saved, 201);
});

// Cost centres and projects for the unit's legal company.
groupBudgetApi.get("/projects", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await listProjects(env, tree, unitId));
});

groupBudgetApi.post("/projects/standard", async (c) => {
  const { env, tree, unitId, email, need } = unitOf(c);
  need("finance");
  const made = await seedCostCentres(env, tree, unitId, email);
  await logActivity(env, { unitId, kind: "budget", action: "project", summary: `Set up ${made.made} standard cost centres`, actor: email });
  return json({ ...made, ...(await listProjects(env, tree, unitId)) });
});

groupBudgetApi.post("/projects", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const saved = await saveProject(env, tree, unitId, await body(request), email, "");
  await logActivity(env, {
    unitId,
    kind: "budget",
    recordId: saved.id,
    action: "project",
    summary: `Added ${saved.kind === "project" ? "project" : "cost centre"} ${saved.code}`,
    actor: email,
  });
  return json(saved, 201);
});

groupBudgetApi.put("/projects/:id", async (c) => {
  const { env, tree, unitId, email, need, request } = unitOf(c);
  need("finance");
  const id = c.req.param("id");
  const saved = await saveProject(env, tree, unitId, await body(request), email, id);
  await logActivity(env, {
    unitId,
    kind: "budget",
    recordId: saved.id,
    action: "project",
    summary: `Updated ${saved.kind === "project" ? "project" : "cost centre"} ${saved.code}`,
    actor: email,
  });
  return json(saved, 200);
});

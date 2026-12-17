// Company settings, approval rules by amount, unit icon/logo, backups and reported problems on
// Hono (docs/UPGRADE-PLAN.md, Phase 3, page 17). Moved out of legacy.ts with the exact same role
// rules, binary image headers and activity logs.
import { Hono, type Context } from "hono";
import { logActivity } from "../activity";
import { downloadBackup, listBackups, requireTopAdmin, runBackup } from "../backups";
import { readRules, saveRules } from "../controls";
import { listErrors, reportFromScreen, resolveError } from "../errors";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { alertSecurity } from "../security";
import { Store } from "../store";
import { requireRole, resolveAsset, type Role } from "../units";

export const settingsApi = new Hono<AppEnv>();

/** The unit, the person's role there (viewer at least, or refused), and its store. */
function unitOf(c: Context<AppEnv>) {
  const ctx = c.get("ctx");
  const unitId = ctx.request.headers.get("X-Unit") || "";
  const role = requireRole(ctx.access, unitId, "viewer");
  const need = (r: Role) => requireRole(ctx.access, unitId, r);
  return { ...ctx, unitId, role, need, store: new Store(ctx.env, ctx.tree, unitId) };
}

function image(row: { content_type: string; data: string } | null): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=300" } });
}

// ---- Company settings (unit-level) ----

settingsApi.get("/settings", async (c) => {
  const { store } = unitOf(c);
  return json(await store.settings());
});

/** The settings that say where money is paid to. */
const BANK_FIELDS = ["bankName", "bankAccountName", "bankAccountNumber", "bankBranch", "momoNetwork", "momoNumber", "momoName"];

settingsApi.put("/settings", async (c) => {
  const { store, need, env, unitId, email, request, tree } = unitOf(c);
  need("finance");
  const before = (await store.settings()) as unknown as Record<string, unknown>;
  const saved = await store.saveSettings(await body(request), email);
  const after = saved as unknown as Record<string, unknown>;
  // A bank or MoMo detail is where money goes: the company's admins and the person who changed it are told.
  if (BANK_FIELDS.some((f) => String(before[f] ?? "") !== String(after[f] ?? ""))) {
    await alertSecurity(env, { email, unitId, title: `Bank or MoMo details were changed for ${tree.get(unitId).name}`, body: `${email} changed them. Check that this was expected.` }, tree);
  }
  await logActivity(env, { unitId, kind: "settings", action: "save", summary: "Changed the unit's details", actor: email });
  return json(saved);
});

// ---- Approval rules by amount (unit-level) ----

settingsApi.get("/approval-rules", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return json(await readRules(env, tree, unitId));
});

settingsApi.put("/approval-rules", async (c) => {
  const { env, tree, access, unitId, email, request } = unitOf(c);
  const saved = await saveRules(env, tree, access, unitId, await body(request), email);
  await logActivity(env, {
    unitId,
    kind: "settings",
    action: "rules",
    summary: saved.own ? `Set approval rules by amount (${saved.tiers.length} tier${saved.tiers.length === 1 ? "" : "s"})` : "Removed this unit's own approval rules",
    actor: email,
  });
  return json(saved);
});

// ---- Unit branding assets (unit-level) ----

settingsApi.get("/icon", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return image(await resolveAsset(env, tree, unitId, "icon"));
});

settingsApi.get("/logo", async (c) => {
  const { env, tree, unitId } = unitOf(c);
  return image(await resolveAsset(env, tree, unitId, "logo"));
});

// ---- Backups (group-level, holding company admins only) ----

settingsApi.get("/backups", async (c) => {
  const { env, tree, access } = c.get("ctx");
  requireTopAdmin(tree, access);
  return json(await listBackups(env));
});

settingsApi.post("/backups/run", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  requireTopAdmin(tree, access);
  const done = await runBackup(env);
  await logActivity(env, {
    unitId: null,
    kind: "settings",
    action: "backup",
    summary: `Made a backup now (${done.tables} tables, ${done.rows} rows)`,
    actor: email,
  });
  return json(done, 201);
});

settingsApi.get("/backups/:id/download", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  requireTopAdmin(tree, access);
  await logActivity(env, {
    unitId: null,
    kind: "settings",
    action: "backup",
    summary: "Downloaded a backup of the register",
    actor: email,
  });
  return downloadBackup(env, c.req.param("id"));
});

// ---- Reported problems (group-level) ----

settingsApi.post("/errors", async (c) => {
  const { env, email, request } = c.get("ctx");
  return json(await reportFromScreen(env, email, await body(request), request.headers.get("User-Agent") || ""), 202);
});

settingsApi.get("/errors", async (c) => {
  const { env, tree, access } = c.get("ctx");
  return json(await listErrors(env, tree, access, c.req.query("show") || "open"));
});

settingsApi.post("/errors/:id/resolve", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await resolveError(env, tree, access, email, c.req.param("id")));
});

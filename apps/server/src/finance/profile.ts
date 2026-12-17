// Profile and sessions on Hono (page 19): /me, /me/photo, /me/onboarded, /me/reports, /me/vault,
// /me/passkeys*, /me/push*, /me/templates*, /me/second-factor*, and /sessions*.
// Note: /me/signature is already registered in finance/routes.ts.
import { normaliseEmail } from "@finance-desk/core";
import { Hono } from "hono";
import { accessView } from "../access";
import { logActivity } from "../activity";
import { deviceOf } from "../auth";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { moduleReach, moduleViewFor } from "../modules";
import { NOTICE_CATEGORIES, notify } from "../notify";
import { managerOf, reportsOf } from "../org";
import { listPasskeys, registerPasskey, registrationOptions, removePasskey } from "../passkeys";
import { finishOnboarding, listUnits, profileOf, putPhoto, updateProfile } from "../people";
import { keepsPettyCash } from "../petty";
import { devices, subscribe, unsubscribe } from "../push";
import { readerReady } from "../reader";
import { endMine, listSessions } from "../sessions";
import { listTemplates, removeTemplate, saveTemplate } from "../templates";
import { confirmFactor, factorState, removeOwnFactor, startFactor, setOwnBoth } from "../totp";
import { myVault, saveMyVault, vaultReach } from "../vault";

export const profileApi = new Hono<AppEnv>();

// ---- Profile, photo, onboarding, direct reports ----

profileApi.get("/me", async (c) => {
  const { env, tree, access, email, sessionEndsAt } = c.get("ctx");
  // Units with a Finance role, and those reached only through an HR or Procurement role
  // (listed with role null: the Finance pages leave them out).
  const units = listUnits(tree, access, await moduleReach(env, tree, email));
  const [modules, manager, functional, reports, vault, centra, developer, homeJob] = await Promise.all([
    moduleViewFor(env, tree, email, units.map((u: { id: string }) => u.id)),
    managerOf(env, email, "operational"),
    managerOf(env, email, "functional"),
    reportsOf(env, email),
    vaultReach(env, tree, access, email),
    accessView(env, tree, email),
    env.DB.prepare("SELECT developer FROM users WHERE email_norm = ?").bind(normaliseEmail(email)).first<{ developer: number }>(),
    env.DB.prepare(
      `SELECT emp.entity_id
       FROM employees e
       JOIN employment emp ON emp.employee_id = e.id
       WHERE e.email_norm = ? AND e.status = 'active'
       ORDER BY emp.effective_from DESC, emp.recorded_at DESC
       LIMIT 1`,
    )
      .bind(normaliseEmail(email))
      .first<{ entity_id: string }>(),
  ]);
  return json({
    ...(await profileOf(env, email)),
    // access: the one role model (Staff, Manager or Admin, and teams); role, hr and procurement
    // are the older per-module roles it gives, still read by the older pages.
    units: units.map((u: { id: string }) => ({ ...u, ...modules[u.id], access: centra.get(u.id) ?? null })),
    homeUnitId: homeJob?.entity_id ?? null,
    developer: Boolean(developer?.developer),
    pettyCustodian: await keepsPettyCash(env, email),
    sessionEndsAt,
    noticeCategories: NOTICE_CATEGORIES,
    lineManager: manager,
    functionalSupervisor: functional,
    reportsCount: reports.length,
    vault,
    receiptReading: readerReady(env),
  });
});

profileApi.put("/me", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  return json({ ...(await updateProfile(env, email, await body(request))), units: listUnits(tree, access) });
});

profileApi.put("/me/photo", async (c) => {
  const { env, email, request } = c.get("ctx");
  return json(await putPhoto(env, email, await body(request)));
});

profileApi.post("/me/onboarded", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await finishOnboarding(env, email));
});

profileApi.get("/me/reports", async (c) => {
  const { env, email } = c.get("ctx");
  return json({ reports: await reportsOf(env, email) });
});

// ---- Restricted vault (own record) ----

profileApi.get("/me/vault", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await myVault(env, email));
});

profileApi.put("/me/vault", async (c) => {
  const { env, email, request } = c.get("ctx");
  const saved = await saveMyVault(env, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "vault", summary: "Updated their own private details", actor: email });
  return json(saved);
});

// ---- Passkeys (/me/passkeys/options registered before any :id param route) ----

profileApi.get("/me/passkeys", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await listPasskeys(env, email));
});

profileApi.post("/me/passkeys/options", async (c) => {
  const { env, request, email } = c.get("ctx");
  return json(await registrationOptions(env, request, email));
});

profileApi.post("/me/passkeys", async (c) => {
  const { env, request, email } = c.get("ctx");
  const done = await registerPasskey(env, request, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "passkey", summary: "Added a passkey for signing in", actor: email });
  return json(done, 201);
});

profileApi.delete("/me/passkeys/:id", async (c) => {
  const { env, email } = c.get("ctx");
  const done = await removePasskey(env, email, c.req.param("id"));
  await logActivity(env, { unitId: null, kind: "people", action: "passkey", summary: "Removed a passkey", actor: email });
  return json(done);
});

// ---- Lock-screen push notices ----

profileApi.get("/me/push", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await devices(env, email));
});

profileApi.post("/me/push/test", async (c) => {
  const { env, email } = c.get("ctx");
  // The point of this button is the push itself, so wait for it rather than deferring it.
  await notify(env, [email], { unitId: null, kind: "people", title: "Lock-screen notices are on", body: "This is how notices from Centra arrive on this device.", link: "/next/profile" }, "", { awaitDelivery: true });
  return json({ sent: true });
});

profileApi.post("/me/push", async (c) => {
  const { env, request, email } = c.get("ctx");
  return json(await subscribe(env, email, await body(request), deviceOf(request, true)), 201);
});

profileApi.delete("/me/push", async (c) => {
  const { env, request, email } = c.get("ctx");
  return json(await unsubscribe(env, email, await body(request)));
});

// ---- Expenditure request templates ----

profileApi.get("/me/templates", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await listTemplates(env, email, c.req.query("unit") || ""));
});

profileApi.post("/me/templates", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  return json(await saveTemplate(env, tree, access, email, await body(request)), 201);
});

profileApi.delete("/me/templates/:id", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await removeTemplate(env, email, c.req.param("id")));
});

// ---- Authenticator app (2FA / TOTP) ----

profileApi.get("/me/second-factor", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await factorState(env, email));
});

profileApi.post("/me/second-factor/start", async (c) => {
  const { env, email } = c.get("ctx");
  return json(await startFactor(env, email));
});

profileApi.post("/me/second-factor/confirm", async (c) => {
  const { env, email, request } = c.get("ctx");
  const done = await confirmFactor(env, email, (await body(request)).code);
  await logActivity(env, { unitId: null, kind: "people", action: "secondFactor", summary: "Turned on an authenticator app for signing in", actor: email });
  return json(done);
});

profileApi.post("/me/second-factor/both", async (c) => {
  const { env, email, request } = c.get("ctx");
  const input = await body(request);
  const done = await setOwnBoth(env, email, input.on, input.code);
  await logActivity(env, { unitId: null, kind: "people", action: "secondFactor", summary: done.both ? "Sign-in now asks for both codes" : "Sign-in no longer asks for both codes", actor: email });
  return json(done);
});

profileApi.post("/me/second-factor/remove", async (c) => {
  const { env, email, request } = c.get("ctx");
  const done = await removeOwnFactor(env, email, (await body(request)).code);
  await logActivity(env, { unitId: null, kind: "people", action: "secondFactor", summary: "Removed their authenticator app", actor: email });
  return json(done);
});

// ---- Active sessions ----

profileApi.get("/sessions", async (c) => {
  const { env, email, sessionId } = c.get("ctx");
  return json(await listSessions(env, email, sessionId));
});

profileApi.post("/sessions/:id/end", async (c) => {
  const { env, email, sessionId } = c.get("ctx");
  const id = c.req.param("id");
  const done = await endMine(env, email, id, sessionId);
  await logActivity(env, { unitId: null, kind: "people", action: "session", summary: id === "others" ? `Signed out ${done.ended} other session(s)` : "Ended a session", actor: email });
  return json(done);
});

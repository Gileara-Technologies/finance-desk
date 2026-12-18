// People and access, units, colleagues and stand-ins on Hono (page #18).
// Moved out of legacy.ts with the same role rules, status codes, notifications and activity logs.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { Hono } from "hono";
import { ACCESS_GUIDE, accessOf, adjustAccess, fromFinanceRole, giveAccess, realTopAdmin, removeAccess, setDeveloper } from "../access";
import { logActivity } from "../activity";
import { addStandIn, cancelStandIn, colleagues, listStandIns } from "../controls";
import type { Env } from "../env";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { MODULE_ROLE_GUIDE, moduleRoleChange, moduleRolesFor, modulesOf, setModule } from "../modules";
import { notify } from "../notify";
import { addUnit, listPeople, listUnits, photoOf, photosFor, putAsset, removedUnits, renameUnit, updatePerson } from "../people";
import { endAllOfPerson, sessionsOfPerson } from "../sessions";
import { factorsOf, removeFactorFor, requireBothFor } from "../totp";
import { alertSecurity } from "../security";
import { requireRole, resolveAsset, type Tree } from "../units";

export const peopleApi = new Hono<AppEnv>();

function image(row: { content_type: string; data: string } | null): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=300" } });
}

async function granted(env: Env, tree: Tree, email: string, done: Awaited<ReturnType<typeof giveAccess>>) {
  const where = tree.get(done.granted.unitId).name;
  await logActivity(env, { unitId: done.granted.unitId, kind: "people", action: "grant", summary: `Gave ${done.granted.name || done.granted.email} ${done.granted.label} on ${where}`, actor: email });
  await notify(env, [done.granted.email], { unitId: done.granted.unitId, kind: "people", title: `You are now ${done.granted.label} on ${where}`, link: "/next/" }, email);
  return json(done);
}

// ---- People photos, sessions, and second factor ----

peopleApi.get("/people/photos", async (c) => {
  const { env, access } = c.get("ctx");
  return json({ photos: await photosFor(env, access) });
});

peopleApi.get("/people/photo", async (c) => {
  const { env, email } = c.get("ctx");
  return image(await photoOf(env, c.req.query("email") || email));
});

peopleApi.get("/people/sessions", async (c) => {
  const { env, access } = c.get("ctx");
  return json(await sessionsOfPerson(env, access, c.req.query("email") || ""));
});

peopleApi.post("/people/sessions/end", async (c) => {
  const { env, access, email, request } = c.get("ctx");
  const target = String((await body(request)).email || "");
  const done = await endAllOfPerson(env, access, email, target);
  await logActivity(env, { unitId: null, kind: "people", action: "session", summary: `Signed ${target} out everywhere (${done.ended} session(s))`, actor: email });
  return json(done);
});

peopleApi.post("/people/second-factor/require", async (c) => {
  const { env, access, email, request } = c.get("ctx");
  const input = await body(request);
  const target = String(input.email || "");
  const done = await requireBothFor(env, access, target, Boolean(input.required));
  await logActivity(env, { unitId: null, kind: "people", action: "secondFactor", summary: `${done.required ? "Required" : "Stopped requiring"} both sign-in codes for ${target}`, actor: email });
  return json(done);
});

peopleApi.post("/people/second-factor/remove", async (c) => {
  const { env, access, email, request } = c.get("ctx");
  const target = String((await body(request)).email || "");
  const done = await removeFactorFor(env, access, email, target);
  await logActivity(env, { unitId: null, kind: "people", action: "secondFactor", summary: `Removed the authenticator app of ${target}`, actor: email });
  if (done.removed) {
    await notify(
      env,
      [target],
      {
        unitId: null,
        kind: "people",
        title: "Your authenticator app was removed from Centra",
        body: "An admin removed it, for example after a lost phone. Sign in with the emailed code, then set it up again under Profile.",
        link: "/next/profile",
      },
      email,
    );
  }
  return json(done);
});

// ---- People and access ----

peopleApi.get("/people", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  const listed = await listPeople(env, access);
  const emails = listed.people.map((p: { email: string }) => p.email);
  const on = await factorsOf(env, emails);
  const mods = await moduleRolesFor(env, emails);
  const given = await accessOf(env, emails);
  const allUnits = [...tree.byId.values()];
  const resolvedModules = await Promise.all(allUnits.map((u) => modulesOf(env, tree, u.id)));
  const unitModules: Record<string, { finance: boolean; hr: boolean; procurement: boolean; inventory: boolean; projects: boolean }> = {};
  for (let i = 0; i < allUnits.length; i++) {
    unitModules[allUnits[i]!.id] = resolvedModules[i]!;
  }
  return json({
    ...listed,
    moduleRoles: MODULE_ROLE_GUIDE,
    access: ACCESS_GUIDE,
    canDeveloper: await realTopAdmin(env, tree, email),
    unitModules,
    people: listed.people.map((p: { email: string }) => {
      const n = normaliseEmail(p.email);
      return { ...p, secondFactor: on.has(n), secondFactorBoth: Boolean(on.get(n)), moduleRoles: mods.get(n) || [], access: given.access.get(n) || [], developer: given.developers.has(n) };
    }),
  });
});

peopleApi.put("/people", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const role = String(payload.role || "");
  if (payload.teams !== undefined || role === "manager") return granted(env, tree, email, await giveAccess(env, tree, access, email, payload));
  // Older apps send a Finance role: viewer, staff, approver, finance or admin.
  const old = fromFinanceRole(role);
  if (!old) throw new InvoiceError("Choose a role: Staff, Manager or Admin");
  return granted(env, tree, email, await giveAccess(env, tree, access, email, { ...payload, role: old.role, teams: { finance: old.financeTeam } }));
});

peopleApi.post("/people/revoke", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const done = await removeAccess(env, tree, access, email, payload);
  await logActivity(env, { unitId: done.revoked.unitId, kind: "people", action: "revoke", summary: `Removed ${String(payload.email || "")} from ${tree.get(done.revoked.unitId).name}`, actor: email });
  return json(done);
});

peopleApi.put("/people/modules", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const change = moduleRoleChange(payload);
  return granted(env, tree, email, await adjustAccess(env, tree, access, email, payload, change));
});

peopleApi.post("/people/modules/revoke", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const team = payload.module === "hr" ? "hr" : payload.module === "procurement" ? "procurement" : null;
  if (!team) throw new InvoiceError("Choose the HR or Procurement module");
  const done = await adjustAccess(env, tree, access, email, payload, { teams: { [team]: false } });
  await logActivity(env, {
    unitId: done.granted.unitId,
    kind: "people",
    action: "revoke",
    summary: `Took ${done.granted.name || done.granted.email} off the ${team === "hr" ? "HR" : "Procurement"} team on ${tree.get(done.granted.unitId).name}`,
    actor: email,
  });
  return json({ revoked: { email: done.granted.email, unitId: done.granted.unitId, module: team }, remainingRoles: 1 });
});

peopleApi.post("/people/developer", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const done = await setDeveloper(env, tree, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "developer", summary: `${done.developer ? "Switched on" : "Switched off"} the Developer role for ${done.email}`, actor: email });
  await alertSecurity(env, { email: done.email, title: `The Developer role was switched ${done.developer ? "on" : "off"} for ${done.email}`, body: `${email} changed it.` }, tree);
  return json(done);
});

peopleApi.post("/people/update", async (c) => {
  const { env, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const done = await updatePerson(env, access, email, payload);
  const oldEmail = String(payload.email || "").trim().toLowerCase();
  const emailChanged = Boolean(oldEmail) && oldEmail !== done.person.email.toLowerCase();
  const scope = [...access].find(([, r]) => r === "admin")?.[0] ?? null;
  await logActivity(env, {
    unitId: scope,
    kind: "people",
    action: "update",
    summary: emailChanged
      ? `Updated ${done.person.name || done.person.email} (email changed from ${oldEmail} to ${done.person.email})${done.person.active ? "" : " (switched off)"}`
      : `Updated ${done.person.name || done.person.email}${done.person.active ? "" : " (switched off)"}`,
    actor: email,
  });
  return json(done);
});

// ---- Units ----

peopleApi.get("/units", async (c) => {
  const { tree, access } = c.get("ctx");
  return json({ units: listUnits(tree, access) });
});

peopleApi.get("/units/removed", async (c) => {
  const { tree, access } = c.get("ctx");
  return json({ units: removedUnits(tree, access) });
});

peopleApi.post("/units", async (c) => {
  const { env, tree, access, request } = c.get("ctx");
  return json(await addUnit(env, tree, access, await body(request)), 201);
});

peopleApi.put("/units/:id", async (c) => {
  const { env, tree, access, request } = c.get("ctx");
  return json(await renameUnit(env, tree, access, c.req.param("id"), await body(request)));
});

peopleApi.put("/units/:id/modules", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const id = c.req.param("id");
  const done = await setModule(env, access, email, id, await body(request));
  await logActivity(env, { unitId: id, kind: "settings", action: "module", summary: `Switched ${done.module} ${done.enabled ? "on" : "off"} for ${tree.get(id).name}`, actor: email });
  return json(done);
});

peopleApi.put("/units/:id/assets/:name", async (c) => {
  const { env, access, request } = c.get("ctx");
  return json(await putAsset(env, access, c.req.param("id"), c.req.param("name"), await body(request)));
});

peopleApi.get("/units/:id/assets/:name", async (c) => {
  const { env, tree, access } = c.get("ctx");
  const id = c.req.param("id");
  requireRole(access, tree.resolve(id), "viewer");
  return image(await resolveAsset(env, tree, id, c.req.param("name")));
});

// ---- Colleagues and stand-ins ----

peopleApi.get("/colleagues", async (c) => {
  const { env, tree, access } = c.get("ctx");
  return json(await colleagues(env, tree, access));
});

peopleApi.get("/stand-ins", async (c) => {
  const { env, access, email } = c.get("ctx");
  return json(await listStandIns(env, access, email));
});

peopleApi.post("/stand-ins", async (c) => {
  const { env, access, email, request } = c.get("ctx");
  const saved = await addStandIn(env, access, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "standIn", summary: `Set ${saved.standInName || saved.standIn} to stand in for ${saved.personName || saved.person} from ${saved.startsOn} to ${saved.endsOn}`, actor: email });
  await notify(
    env,
    [saved.standIn],
    {
      unitId: null,
      kind: "people",
      title: `You are standing in for ${saved.personName || saved.person} from ${saved.startsOn} to ${saved.endsOn}`,
      body: "You will receive their notices and can act with their roles on those days.",
      link: "/next/finance/tracker",
    },
    email,
  );
  return json(saved, 201);
});

peopleApi.post("/stand-ins/:id/cancel", async (c) => {
  const { env, access, email } = c.get("ctx");
  const saved = await cancelStandIn(env, access, email, c.req.param("id"));
  await logActivity(env, { unitId: null, kind: "people", action: "standIn", summary: `Cancelled the stand-in for ${saved.personName || saved.person}`, actor: email });
  return json(saved);
});

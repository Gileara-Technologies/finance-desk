// Organisation, approval chains and restricted vault on Hono (docs/UPGRADE-PLAN.md, Phase 3, page 20).
// Moved out of legacy.ts with the exact same role rules, Company MD sync, notifications and activity log.
import { Hono } from "hono";
import { logActivity } from "../activity";
import { chainHistory, listChains, resolveChain, saveChain } from "../approvals";
import type { AppEnv } from "../hono";
import { body, json } from "../http";
import { notify } from "../notify";
import { addOffice, assignOffice, endLine, orgView, removeOffice, saveOrgUnit, setLine, syncMdSetting, vacateOffice } from "../org";
import { requireRole } from "../units";
import { accessAudit, grantVault, listGrants, readVault, revokeVault, updateVault } from "../vault";

export const orgApi = new Hono<AppEnv>();

// ---- Organisation (/api/org*) ----

orgApi.get("/org", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await orgView(env, tree, access, email));
});

orgApi.post("/org/units", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const saved = await saveOrgUnit(env, tree, access, email, await body(request));
  await logActivity(env, { unitId: saved.unitId, kind: "org", action: "unit", summary: `Saved the org unit ${saved.code} ${saved.name}`, actor: email });
  return json(saved, 201);
});

orgApi.post("/org/offices", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const saved = await addOffice(env, tree, access, email, await body(request));
  await logActivity(env, { unitId: saved.unitId, kind: "org", action: "office", summary: `Added the office ${saved.title} to ${tree.get(saved.unitId).name}`, actor: email });
  return json(saved, 201);
});

orgApi.delete("/org/offices/:id", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  const done = await removeOffice(env, tree, access, email, decodeURIComponent(c.req.param("id")));
  await logActivity(env, { unitId: done.office.unitId, kind: "org", action: "office", summary: `Removed the office ${done.office.title} from ${tree.get(done.office.unitId).name}`, actor: email });
  return json(done);
});

orgApi.put("/org/offices/:id/holder", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const officeId = decodeURIComponent(c.req.param("id"));
  const done = await assignOffice(env, tree, access, email, officeId, await body(request));
  if (done.office.kind === "company_md") await syncMdSetting(env, done.office.unitId, done.holder.email);
  await logActivity(env, {
    unitId: done.office.unitId,
    kind: "org",
    action: "office",
    summary: `Appointed ${done.holder.name || done.holder.email} as ${done.office.title} of ${tree.get(done.office.unitId).name} from ${done.startsOn}`,
    actor: email,
  });
  await notify(
    env,
    [done.holder.email],
    {
      unitId: done.office.unitId,
      kind: "org",
      title: `You hold the office of ${done.office.title} (${tree.get(done.office.unitId).name}) from ${done.startsOn}`,
      body: "Approvals that name this office now come to you.",
      link: "/next/hr/offices",
    },
    email,
  );
  return json(done);
});

orgApi.post("/org/offices/:id/vacate", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  const officeId = decodeURIComponent(c.req.param("id"));
  const done = await vacateOffice(env, tree, access, email, officeId);
  if (done.office.kind === "company_md") await syncMdSetting(env, done.office.unitId, "");
  await logActivity(env, {
    unitId: done.office.unitId,
    kind: "org",
    action: "office",
    summary: `Left the office of ${done.office.title} of ${tree.get(done.office.unitId).name} empty`,
    actor: email,
  });
  return json(done);
});

orgApi.put("/org/lines", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const done = await setLine(env, tree, access, email, await body(request));
  await logActivity(env, {
    unitId: null,
    kind: "org",
    action: "line",
    summary: `${done.person.name || done.person.email} reports to ${done.manager.name || done.manager.email} (${done.line}) from ${done.startsOn}`,
    actor: email,
  });
  await notify(
    env,
    [done.person.email],
    {
      unitId: null,
      kind: "org",
      title: `Your ${done.line === "operational" ? "line manager" : "functional supervisor"} is ${done.manager.name || done.manager.email} from ${done.startsOn}`,
      link: "/next/hr/organogram",
    },
    email,
  );
  return json(done);
});

orgApi.post("/org/lines/end", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const done = await endLine(env, tree, access, email, payload);
  await logActivity(env, { unitId: null, kind: "org", action: "line", summary: `Ended the ${done.line} line of ${String(payload.email || "")}`, actor: email });
  return json(done);
});

// ---- Approval chains (/api/approvals*) ----

orgApi.get("/approvals", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await listChains(env, tree, access, email));
});

// Register /approvals/resolve before /approvals/:id so "resolve" is never treated as a chain id.
orgApi.post("/approvals/resolve", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const payload = await body(request);
  const unitId = String(payload.unitId || "");
  requireRole(access, unitId, "viewer");
  return json(await resolveChain(env, tree, String(payload.area || ""), unitId, String(payload.subject || email), (payload.facts || {}) as Record<string, unknown>));
});

orgApi.post("/approvals", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const saved = await saveChain(env, tree, access, email, null, await body(request));
  await logActivity(env, { unitId: null, kind: "settings", action: "chain", summary: `Added the approval chain "${saved.title}"`, actor: email });
  return json(saved, 201);
});

orgApi.put("/approvals/:id", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const id = decodeURIComponent(c.req.param("id"));
  const saved = await saveChain(env, tree, access, email, id, await body(request));
  await logActivity(env, { unitId: null, kind: "settings", action: "chain", summary: `Changed the approval chain "${saved.title}"`, actor: email });
  return json(saved);
});

orgApi.get("/approvals/:id/history", async (c) => {
  const { env } = c.get("ctx");
  const id = decodeURIComponent(c.req.param("id"));
  return json(await chainHistory(env, id));
});

// ---- Restricted vault (/api/vault*) ----

orgApi.post("/vault/open", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const payload = await body(request);
  return json(await readVault(env, tree, email, String(payload.email || ""), payload.reason));
});

orgApi.put("/vault/record", async (c) => {
  const { env, tree, email, request } = c.get("ctx");
  const payload = await body(request);
  return json(await updateVault(env, tree, email, String(payload.email || ""), payload));
});

orgApi.get("/vault/grants", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await listGrants(env, tree, access, email));
});

orgApi.post("/vault/grants", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const done = await grantVault(env, tree, access, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "vault", summary: `Gave ${done.granted.name || done.granted.email} access to restricted records`, actor: email });
  await notify(
    env,
    [done.granted.email],
    {
      unitId: null,
      kind: "people",
      title: "You can now open restricted records",
      body: "Each time you open one you give a reason, and it is logged for the access audit.",
      link: "/next/org#vault",
    },
    email,
  );
  return json(done, 201);
});

orgApi.post("/vault/grants/revoke", async (c) => {
  const { env, tree, access, email, request } = c.get("ctx");
  const done = await revokeVault(env, tree, access, email, await body(request));
  await logActivity(env, { unitId: null, kind: "people", action: "vault", summary: `Removed restricted-record access from ${done.revoked}`, actor: email });
  return json(done);
});

orgApi.get("/vault/audit", async (c) => {
  const { env, tree, access, email } = c.get("ctx");
  return json(await accessAudit(env, tree, access, email, c.req.query("from") || "", c.req.query("to") || ""));
});

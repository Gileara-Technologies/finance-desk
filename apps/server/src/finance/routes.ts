// Centra Finance's routes on Hono (docs/UPGRADE-PLAN.md, Phase 3), moved out of legacy.ts one page
// at a time and checked against @finance-desk/contracts. Mounted at /api before the old table, so a
// path not answered here still falls through to legacy.ts.
import { PutSignature } from "@finance-desk/contracts";
import { Hono } from "hono";
import { json } from "../http";
import { valid, type AppEnv } from "../hono";
import { putSignature, signatureOf } from "../people";
import { tracker } from "../tracker";

export const financeApi = new Hono<AppEnv>();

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

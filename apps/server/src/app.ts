// The Worker's front door, on Hono (docs/UPGRADE-PLAN.md). Everything every request needs is
// middleware here, written once: CORS for the desktop app, errors, sign-in and rate limits.
// New routes are Hono routes checked against @finance-desk/contracts; /api routes not moved yet
// fall through to the old route table in legacy.ts.
import { InvoiceError } from "@finance-desk/core";
import { MarkRead } from "@finance-desk/contracts";
import { Hono, type Context } from "hono";
import type { z } from "zod";
import { devSignIn, passkeySignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import type { Env } from "./env";
import { recordError } from "./errors";
import { body, json } from "./http";
import { listNotifications, markRead } from "./notify";
import { openPixel } from "./outbound";
import { paystackWebhook, publicView, startPayment, verifyPayment } from "./online";
import { loginOptions } from "./passkeys";
import { allow, limitsFrom } from "./ratelimit";
import { Tree, accessFor } from "./units";
import { cors, legacyApi, type Ctx } from "./legacy";

type App = { Bindings: Env; Variables: { ctx: Ctx } };

/** A request body checked against its contract; a refusal says what was wrong. */
async function valid<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await body(request));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    throw new InvoiceError(`That request is not in the expected form${where}: ${issue?.message || "check it"}`);
  }
  return parsed.data;
}

/** The signed-in person's context, set by the /api middleware. */
const ctxOf = (c: Context<App>) => c.get("ctx");

// Centra's hub is the front door; each module has its own address.
const MODULE_HOMES: Record<string, string> = { "/": "/hub.html", "/finance": "/dashboard.html", "/hr": "/hr.html", "/procurement": "/procurement.html" };

export const app = new Hono<App>();

// CORS for the desktop app's origins, on every answer.
app.use("*", async (c, next) => {
  const headers = cors(c.req.raw, c.env);
  if (c.req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  await next();
  if (Object.keys(headers).length) {
    // Some answers (redirects, static files) have fixed headers, so copy before adding.
    c.res = new Response(c.res.body, c.res);
    for (const [k, v] of Object.entries(headers)) c.res.headers.set(k, v);
  }
});

app.onError(async (error, c) => {
  if (error instanceof InvoiceError) return json({ error: error.message }, error.status);
  console.error(error);
  const e = error as Error;
  await recordError(c.env, { source: "server", message: e?.message || String(error), detail: e?.stack || "", page: `${c.req.method} ${new URL(c.req.url).pathname}` });
  return json({ error: "Centra could not do that. Try again." }, 500);
});

app.get("/health", () => json({ ok: true }));

for (const [path, home] of Object.entries(MODULE_HOMES)) {
  app.get(path, (c) => (c.env.ASSETS ? Response.redirect(new URL(home, c.req.url).toString(), 302) : c.notFound()));
  if (path !== "/") app.get(`${path}/`, (c) => (c.env.ASSETS ? Response.redirect(new URL(home, c.req.url).toString(), 302) : c.notFound()));
}

// Signing in and out.
app.post("/auth/code", (c) => requestCode(c.req.raw, c.env));
app.post("/auth/verify", (c) => verifyCode(c.req.raw, c.env));
app.post("/auth/dev", (c) => devSignIn(c.req.raw, c.env));
app.post("/auth/signout", (c) => signOut(c.req.raw, c.env));
app.post("/auth/passkey/options", async (c) => json(await loginOptions(c.env, c.req.raw)));
app.post("/auth/passkey/verify", (c) => passkeySignIn(c.req.raw, c.env));
app.get("/auth/me", async (c) => {
  const session = await sessionOf(c.req.raw, c.env);
  return session ? json({ email: session.email }) : json({ error: "Sign in first" }, 401);
});

// Public: a client paying an invoice from a payment link, Paystack's webhook, the email-open pixel.
app.post("/webhooks/paystack", async (c) => paystackWebhook(c.req.raw, c.env, await Tree.load(c.env)));
app.get("/o/:pixel", (c) => {
  const m = /^([0-9a-f]+)\.gif$/.exec(c.req.param("pixel"));
  return m ? openPixel(c.env, m[1]) : json({ error: "That address is not part of Centra" }, 404);
});
app.use("/pay/api/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`pay:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.get("/pay/api/:token", async (c) => json(await publicView(c.env, await Tree.load(c.env), c.req.param("token"))));
app.post("/pay/api/:token/start", async (c) => json(await startPayment(c.env, await Tree.load(c.env), c.req.param("token"), await body(c.req.raw))));
app.get("/pay/api/:token/verify", async (c) => json(await verifyPayment(c.env, await Tree.load(c.env), c.req.param("token"), c.req.query("ref") || "")));
app.all("/pay/api/*", () => json({ error: "Not found" }, 404));

// Everything under /api needs a session, within the per-session rate limits.
app.use("/api/*", async (c, next) => {
  const session = await sessionOf(c.req.raw, c.env);
  if (!session) return json({ error: "Sign in first" }, 401);
  const limits = limitsFrom(c.env);
  const write = c.req.method !== "GET" && c.req.method !== "HEAD";
  if (!allow(`r:${session.id}`, limits.reads, 60_000) || (write && !allow(`w:${session.id}`, limits.writes, 60_000))) {
    return json({ error: "Too many requests at once. Wait a minute and try again." }, 429);
  }
  const tree = await Tree.load(c.env);
  const access = await accessFor(c.env, tree, session.email);
  c.set("ctx", { request: c.req.raw, env: c.env, email: session.email, sessionId: session.id, sessionEndsAt: session.expiresAt, tree, access });
  await next();
});

// Routes moved to Hono, checked against the contracts.
app.get("/api/notifications", async (c) => json(await listNotifications(c.env, ctxOf(c).email)));
app.post("/api/notifications/read", async (c) => {
  const { ids } = await valid(c.req.raw, MarkRead);
  return json(await markRead(c.env, ctxOf(c).email, ids));
});

// Not moved yet: the old route table.
app.all("/api/*", (c) => legacyApi(ctxOf(c)));

// The new React app (docs/UPGRADE-PLAN.md): its files are static; any other address under /next/
// is one of its pages, so it gets the app's index.html and the app's router shows the page.
app.get("/next", (c) => Response.redirect(new URL("/next/", c.req.url).toString(), 302));
app.get("/next/*", async (c) => {
  if (!c.env.ASSETS) return json({ error: "Not found" }, 404);
  const file = await c.env.ASSETS.fetch(c.req.raw);
  if (file.status !== 404 || /\/assets\//.test(c.req.path)) return file;
  return c.env.ASSETS.fetch(new Request(new URL("/next/index.html", c.req.url), { headers: c.req.raw.headers }));
});

// The web app's pages and files.
app.all("*", (c) => {
  if (c.env.ASSETS && (c.req.method === "GET" || c.req.method === "HEAD")) return c.env.ASSETS.fetch(c.req.raw);
  return json({ error: "Not found" }, 404);
});

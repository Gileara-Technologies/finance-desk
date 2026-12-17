// The Worker's front door, on Hono (docs/UPGRADE-PLAN.md). Everything every request needs is
// middleware here, written once: CORS for the desktop app, errors, sign-in and rate limits.
// New routes are Hono routes checked against @finance-desk/contracts; /api routes not moved yet
// fall through to the old route table in legacy.ts.
import { InvoiceError } from "@finance-desk/core";
import { MarkRead } from "@finance-desk/contracts";
import { Hono, type Context } from "hono";
import { allowedBeforePasskey } from "./security";
import { devSignIn, passkeySignIn, requestCode, sessionOf, signOut, totpSignIn, verifyCode } from "./auth";
import { recordError } from "./errors";
import { body, json } from "./http";
import { listNotifications, markRead } from "./notify";
import { openPixel } from "./outbound";
import { paystackWebhook, publicView, startPayment, verifyPayment } from "./online";
import { loginOptions } from "./passkeys";
import { allow, limitsFrom } from "./ratelimit";
import { Tree } from "./units";
import type { Env } from "./env";
import { signedIn } from "./gate";
import { valid, type AppEnv } from "./hono";
import { hr } from "./hr/routes";
import { registerHrIdCardRoutes, registerPublicIdCardRoutes } from "./hr/id-cards";
import { timesheetsApi } from "./hr/timesheets-routes";
import { registerIntegrationRoutes } from "./integrations";
import { registerAiRoutes } from "./ai";
import { procurement } from "./procurement/routes";
import { portalPublicRoutes } from "./procurement/portal";
import { inventoryApi } from "./inventory";
import { projectsApi } from "./projects/index";
import { financeApi } from "./finance/routes";
import { linkView, publicAttachment, signByLink } from "./hr/contractdocs";
import { publicCompanyIntakeLogo, publicCompanyIntakeView, publicIntakeView, submitPublicCompanyIntake, submitPublicIntake } from "./hr/intake";
import { careersApply, careersPage, careersRole } from "./hr/hiring";
import { CAREERS_EMBED } from "./hr/careers-embed";
import { SignContractDoc, SubmitCompanyIntake, SubmitIntake } from "@finance-desk/contracts";

type App = AppEnv;

/** The signed-in person's context, set by the /api middleware. */
const ctxOf = (c: Context<App>) => c.get("ctx");

/** Work that need not hold up the answer (bookkeeping writes): finished after it has gone. */
function later(c: Context<App>, work: Promise<unknown>): void {
  const logged = work.catch((e) => console.error("background work failed", e));
  try {
    c.executionCtx.waitUntil(logged);
  } catch {
    // No execution context (a direct call in tests): the promise still runs on its own.
  }
}

const DEFAULT_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  if (new URL(request.url).pathname.startsWith("/careers/api/")) {
    return origin ? { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Accept", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Max-Age": "600" } : {};
  }
  const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Unit",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

// The new React app (apps/web) serves every module and page (docs/UPGRADE-PLAN.md).
const MODULE_HOMES: Record<string, string> = { "/": "/next/", "/finance": "/next/finance", "/hr": "/next/hr", "/procurement": "/next/procurement", "/inventory": "/next/inventory", "/projects": "/next/projects" };

// Legacy .html addresses redirect to the React app so bookmarks and emailed links keep working.
const LEGACY_DOORS: Record<string, string> = {
  "/hub.html": "/next/",
  "/hr.html": "/next/hr",
  "/procurement.html": "/next/procurement",
  "/dashboard.html": "/next/finance",
  "/tracker.html": "/next/finance/tracker",
  "/insights.html": "/next/finance/insights",
  "/group.html": "/next/finance/group",
  "/budget.html": "/next/finance/budget",
  "/statements.html": "/next/finance/statements",
  "/online.html": "/next/finance/online",
  "/petty.html": "/next/finance/petty",
  "/payroll.html": "/next/finance/payroll",
  "/tax.html": "/next/finance/tax",
  "/payables.html": "/next/finance/payables",
  "/orders.html": "/next/procurement/orders",
  "/bank.html": "/next/finance/bank",
  "/books.html": "/next/finance/books",
  "/settings.html": "/next/finance/settings",
  "/quotes.html": "/next/finance/quotes",
  "/request.html": "/next/finance/request",
  "/expenditure.html": "/next/finance/expenditure",
  "/index.html": "/next/finance/invoices",
  "/people.html": "/next/people",
  "/profile.html": "/next/profile",
  "/org.html": "/next/org",
  "/changes.html": "/next/changes",
  "/help.html": "/next/help",
};

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export const app = new Hono<App>();

// Security headers on every Worker-generated response.
app.use("*", async (c, next) => {
  await next();
  // Some answers (redirects, static files) have immutable headers, so copy before adding.
  c.res = new Response(c.res.body, c.res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!c.res.headers.has(k)) c.res.headers.set(k, v);
  }
  const path = c.req.path;
  if ((path.startsWith("/api/") || path.startsWith("/auth/")) && !c.res.headers.has("Content-Security-Policy")) {
    c.res.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  }
});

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

app.get("/health", (c) => json({ ok: true, environment: c.env.ENVIRONMENT || "production" }));

for (const [path, home] of Object.entries(MODULE_HOMES)) {
  app.get(path, (c) => (c.env.ASSETS ? Response.redirect(new URL(home, c.req.url).toString(), 302) : c.notFound()));
  if (path !== "/") app.get(`${path}/`, (c) => (c.env.ASSETS ? Response.redirect(new URL(home, c.req.url).toString(), 302) : c.notFound()));
}
for (const [oldPath, target] of Object.entries(LEGACY_DOORS)) {
  app.get(oldPath, (c) => {
    const dest = new URL(target, c.req.url);
    dest.search = new URL(c.req.url).search;
    return Response.redirect(dest.toString(), 302);
  });
}
app.get("/pay.html", (c) => {
  const url = new URL(c.req.url);
  const token = url.searchParams.get("t") || url.searchParams.get("token") || "";
  if (!token) return c.notFound();
  url.searchParams.delete("t");
  url.searchParams.delete("token");
  const dest = new URL(`/next/pay/${encodeURIComponent(token)}`, c.req.url);
  dest.search = url.search;
  return Response.redirect(dest.toString(), 302);
});
app.get("/pay/:token", (c) => {
  const dest = new URL(`/next/pay/${encodeURIComponent(c.req.param("token"))}`, c.req.url);
  dest.search = new URL(c.req.url).search;
  return Response.redirect(dest.toString(), 302);
});

// Signing in and out.
app.use("/auth/code", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`auth-code:${ip}`, 30, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.use("/auth/verify", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`auth-verify:${ip}`, 30, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.use("/auth/totp", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`auth-totp:${ip}`, 30, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.use("/auth/passkey/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`auth-passkey:${ip}`, 30, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.post("/auth/code", (c) => requestCode(c.req.raw, c.env));
app.post("/auth/verify", (c) => verifyCode(c.req.raw, c.env));
app.post("/auth/totp", (c) => totpSignIn(c.req.raw, c.env));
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

// Public: someone with no Centra sign-in signing a contract document through its one-time link.
app.use("/sign/api/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`sign:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.get("/sign/api/:token", async (c) => json(await linkView(c.env, await Tree.load(c.env), c.req.param("token"))));
app.get("/sign/api/:token/attachment", async (c) => {
  const file = await publicAttachment(c.env, c.req.param("token"));
  return new Response(file.bytes, {
    headers: {
      "Content-Type": file.type,
      "Content-Disposition": `inline; filename="${file.name.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
    },
  });
});
app.post("/sign/api/:token", async (c) => json(await signByLink(c.env, await Tree.load(c.env), c.req.param("token"), await valid(c.req.raw, SignContractDoc))));
app.all("/sign/api/*", () => json({ error: "Not found" }, 404));

// Public: someone invited by HR filling in their own onboarding & vault details.
app.use("/intake/api/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`intake:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.get("/intake/api/:token", async (c) => json(await publicIntakeView(c.env, await Tree.load(c.env), c.req.param("token"))));
app.post("/intake/api/:token", async (c) => json(await submitPublicIntake(c.env, await Tree.load(c.env), c.req.param("token"), await valid(c.req.raw, SubmitIntake))));
app.all("/intake/api/*", () => json({ error: "Not found" }, 404));

// Public: reusable company-level staff onboarding links (parent & subsidiaries).
app.use("/api/intake/company/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`company-intake:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.get("/api/intake/company/:token", async (c) => json(await publicCompanyIntakeView(c.env, await Tree.load(c.env), c.req.param("token"))));
app.get("/api/intake/company/:token/logo", async (c) => publicCompanyIntakeLogo(c.env, await Tree.load(c.env), c.req.param("token")));
app.post("/api/intake/company/:token", async (c) => json(await submitPublicCompanyIntake(c.env, await Tree.load(c.env), c.req.param("token"), await valid(c.req.raw, SubmitCompanyIntake)), 201));
app.all("/api/intake/company/*", () => json({ error: "Not found" }, 404));
app.get("/intake/company/:token", (c) => Response.redirect(new URL(`/next/intake/company/${encodeURIComponent(c.req.param("token"))}`, c.req.url).toString(), 302));

// Public: invited suppliers viewing a sourcing event and submitting a quote via their portal link.
app.use("/api/supplier-portal/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`portal:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  await next();
});
app.route("/api/supplier-portal", portalPublicRoutes);
app.all("/api/supplier-portal/*", () => json({ error: "Not found" }, 404));
app.get("/portal/:token", (c) => Response.redirect(new URL(`/next/portal/${encodeURIComponent(c.req.param("token"))}`, c.req.url).toString(), 302));

// Public: token-gated Virtual Staff ID Card verification (no session auth).
registerPublicIdCardRoutes(app);

// Public: each company's careers page and its application form (docs/HR-0.17-PLAN.md, section C).
// Reading is limited like the other public routes; applying is held to a few a quarter-hour per
// address, and the form's hidden field catches most robots.
app.use("/careers/api/*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (!allow(`careers:${ip}`, limitsFrom(c.env).publicPerIp, 60_000)) return json({ error: "Too many requests. Wait a minute and try again." }, 429);
  if (c.req.method === "POST" && !allow(`careers-apply:${ip}`, 10, 15 * 60_000)) return json({ error: "Too many applications from this connection. Try again later." }, 429);
  await next();
});
app.get("/careers/api/:company", async (c) => json(await careersPage(c.env, await Tree.load(c.env), c.req.param("company"))));
app.get("/careers/api/:company/:id", async (c) => json(await careersRole(c.env, await Tree.load(c.env), c.req.param("company"), c.req.param("id"))));
app.post("/careers/api/:company/:id/apply", async (c) => {
  const length = Number(c.req.header("Content-Length") || 0);
  if (length > 6 * 1024 * 1024) return json({ error: "CVs can be up to 5 MB" }, 413);
  let form: FormData;
  try {
    form = await c.req.raw.formData();
  } catch {
    return json({ error: "Send the application form" }, 400);
  }
  const { ok, message } = await careersApply(c.env, await Tree.load(c.env), c.req.param("company"), c.req.param("id"), form);
  return json({ ok, message }, 201);
});
app.all("/careers/api/*", () => json({ error: "Not found" }, 404));
// The script a company's own careers page loads to show its roles and take applications.
app.get("/careers/embed.js", () => new Response(CAREERS_EMBED, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } }));
// The short address a company's website links to: centra.gileara.org/careers/<company>.
app.get("/careers/:company", (c) => Response.redirect(new URL(`/next/careers/${encodeURIComponent(c.req.param("company"))}`, c.req.url).toString(), 302));
app.get("/careers/:company/:id", (c) => Response.redirect(new URL(`/next/careers/${encodeURIComponent(c.req.param("company"))}/${encodeURIComponent(c.req.param("id"))}`, c.req.url).toString(), 302));

// Everything under /api needs a session, within the per-session rate limits.
// The session, the approved list, the units and the person's roles come in one database trip (gate.ts).
app.use("/api/*", async (c, next) => {
  const gate = await signedIn(c.req.raw, c.env);
  if (!gate) return json({ error: "Sign in first" }, 401);
  const { session, tree, access, afterwards, passkeyOwed } = gate;
  if (afterwards) later(c, afterwards());
  // A role that must use a passkey, signed in another way: only adding a passkey is open to it.
  if (passkeyOwed && !allowedBeforePasskey(new URL(c.req.url).pathname)) {
    return json({ error: passkeyOwed === "enroll" ? "Your role needs a passkey. Add one to carry on." : "Your role needs a passkey. Sign in again with it.", passkey: passkeyOwed }, 403);
  }
  const limits = limitsFrom(c.env);
  const write = c.req.method !== "GET" && c.req.method !== "HEAD";
  if (!allow(`r:${session.id}`, limits.reads, 60_000) || (write && !allow(`w:${session.id}`, limits.writes, 60_000))) {
    return json({ error: "Too many requests at once. Wait a minute and try again." }, 429);
  }
  c.set("ctx", { request: c.req.raw, env: c.env, email: session.email, sessionId: session.id, sessionEndsAt: session.expiresAt, tree, access });
  await next();
});

// Routes moved to Hono, checked against the contracts.
app.get("/api/notifications", async (c) => json(await listNotifications(c.env, ctxOf(c).email)));
app.post("/api/notifications/read", async (c) => {
  const { ids } = await valid(c.req.raw, MarkRead);
  return json(await markRead(c.env, ctxOf(c).email, ids));
});

// Centra HR (0.17), written on Hono from the start.
app.route("/api/hr", hr);
registerHrIdCardRoutes(app);

// Centra Procurement (0.18), on Hono.
app.route("/api/procurement", procurement);

// Centra Inventory (0.19), on Hono.
app.route("/api/inventory", inventoryApi);

// Centra Projects (Package 6), on Hono.
app.route("/api/projects", projectsApi);

// Staff Timesheets & Cross-Subsidiary Internal Billing, on Hono.
app.route("/api/timesheets", timesheetsApi);

// Discord-First Integrations Hub (Admin-only).
registerIntegrationRoutes(app);

// Private Centra AI Assistant (Cloudflare Workers AI).
registerAiRoutes(app);

// Centra Finance & Centra shared routes, all on Hono (docs/UPGRADE-PLAN.md).
app.route("/api", financeApi);

// Any unknown /api path returns 404.
app.all("/api/*", () => json({ error: "That address is not part of Centra" }, 404));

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

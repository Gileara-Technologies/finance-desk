import { InvoiceError } from "@finance-desk/core";
import { devSignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import { cleanup } from "./cleanup";
import type { Env } from "./env";
import { body, json } from "./http";
import { Store } from "./store";

const DEFAULT_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

async function api(request: Request, env: Env, path: string, email: string): Promise<Response> {
  const method = request.method;
  const parts = path.split("/").filter(Boolean); // ["api", ...]
  const store = new Store(env);

  if (parts.length === 2) {
    const [, name] = parts;
    if (name === "bootstrap" && method === "GET") {
      const [settings, catalogue, clients, listing] = await Promise.all([store.settings(), store.catalogue(), store.listClients(), store.listInvoices()]);
      return json({
        settings,
        catalogue: catalogue.items,
        catalogueSource: catalogue.source,
        clients,
        invoices: listing.invoices,
        nextNumber: listing.nextNumber,
        user: { email },
      });
    }
    if (name === "settings" && method === "GET") return json(await store.settings());
    if (name === "settings" && method === "PUT") return json(await store.saveSettings(await body(request)));
    if (name === "quote" && method === "POST") return json(await store.preview(await body(request)));
    if (name === "invoices" && method === "GET") return json(await store.listInvoices());
    if (name === "invoices" && method === "POST") return json(await store.create(), 201);
    if (name === "clients" && method === "GET") return json({ clients: await store.listClients() });
    if (name === "clients" && method === "PUT") return json(await store.saveClient(await body(request)));
    if (name === "icon" && method === "GET") {
      const row = await env.DB.prepare("SELECT content_type, data FROM assets WHERE company = 'gileara' AND name = 'icon'").first<{ content_type: string; data: string }>();
      if (!row) return json({ error: "No icon" }, 404);
      const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=3600" } });
    }
  }
  if (parts.length === 3 && parts[1] === "clients" && method === "DELETE") return json(await store.deleteClient(parts[2]));
  if (parts.length === 3 && parts[1] === "invoices") {
    const id = parts[2];
    if (method === "GET") return json(await store.get(id));
    if (method === "PUT") return json(await store.update(id, await body(request)));
    if (method === "DELETE") {
      await store.delete(id);
      return json({ deleted: id });
    }
  }
  if (parts.length === 4 && parts[1] === "invoices") {
    const [, , id, action] = parts;
    if (method === "POST") {
      if (action === "issue") return json(await store.issue(id, email));
      if (action === "pay") return json(await store.markPaid(id, (await body(request)).paidOn));
      if (action === "void") return json(await store.void(id));
      if (action === "copy") return json(await store.copy(id), 201);
      if (action === "receipt") return json(await store.recordReceipt(id, (await body(request)).amountReceived));
    }
  }
  return json({ error: "That address is not part of Finance Desk" }, 404);
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === "/health" && request.method === "GET") return json({ ok: true });
    if (path === "/auth/code" && request.method === "POST") return await requestCode(request, env);
    if (path === "/auth/verify" && request.method === "POST") return await verifyCode(request, env);
    if (path === "/auth/dev" && request.method === "POST") return await devSignIn(request, env);
    if (path === "/auth/signout" && request.method === "POST") return await signOut(request, env);
    if (path === "/auth/me" && request.method === "GET") {
      const session = await sessionOf(request, env);
      return session ? json({ email: session.email }) : json({ error: "Sign in first" }, 401);
    }
    if (path.startsWith("/api/")) {
      const session = await sessionOf(request, env);
      if (!session) return json({ error: "Sign in first" }, 401);
      return await api(request, env, path, session.email);
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof InvoiceError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Finance Desk could not do that. Try again." }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const response = await route(request, env);
    for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
    return response;
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await cleanup(env);
  },
} satisfies ExportedHandler<Env>;

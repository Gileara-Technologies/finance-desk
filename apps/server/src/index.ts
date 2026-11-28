import { InvoiceError, type ExpenseStatus } from "@finance-desk/core";
import { devSignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import { cleanup } from "./cleanup";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { groupSummary } from "./group";
import { body, json } from "./http";
import { addUnit, grant, listPeople, listUnits, putAsset, renameUnit, revoke } from "./people";
import { Store } from "./store";
import { Tree, accessFor, requireRole, resolveAsset, type Role } from "./units";

const DEFAULT_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

function cors(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Unit",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function image(row: { content_type: string; data: string } | null): Response {
  if (!row) return json({ error: "No image" }, 404);
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": row.content_type, "Cache-Control": "private, max-age=300" } });
}

interface Ctx {
  request: Request;
  env: Env;
  email: string;
  tree: Tree;
  access: Map<string, Role>;
}

/** Routes that are not tied to one unit: me, units, people, group. */
async function groupRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response | null> {
  const { request, env, tree, access, email } = ctx;
  const [, area, id, sub, name] = parts;
  if (area === "me" && method === "GET") return json({ email, units: listUnits(tree, access) });
  if (area === "group" && method === "GET") return json(await groupSummary(env, tree, access));
  if (area === "units") {
    if (!id && method === "GET") return json({ units: listUnits(tree, access) });
    if (!id && method === "POST") return json(await addUnit(env, tree, access, await body(request)), 201);
    if (id && !sub && method === "PUT") return json(await renameUnit(env, tree, access, id, await body(request)));
    if (id && sub === "assets" && name && method === "PUT") return json(await putAsset(env, access, id, name, await body(request)));
    if (id && sub === "assets" && name && method === "GET") {
      requireRole(access, id, "viewer");
      return image(await resolveAsset(env, tree, id, name));
    }
  }
  if (area === "people") {
    if (!id && method === "GET") return json(await listPeople(env, access));
    if (!id && method === "PUT") return json(await grant(env, access, await body(request)));
    if (id === "revoke" && method === "POST") return json(await revoke(env, access, email, await body(request)));
  }
  return null;
}

/** Routes that act on the unit named in the X-Unit header. */
async function unitRoutes(ctx: Ctx, parts: string[], method: string): Promise<Response> {
  const { request, env, tree, access, email } = ctx;
  const unitId = request.headers.get("X-Unit") || "";
  const role = requireRole(access, unitId, "viewer");
  const need = (r: Role) => requireRole(access, unitId, r);
  const store = new Store(env, tree, unitId);

  if (parts.length === 2) {
    const [, area] = parts;
    if (area === "bootstrap" && method === "GET") {
      const [settings, catalogue, clients, listing] = await Promise.all([store.settings(), store.catalogue(), store.listClients(), store.listInvoices()]);
      return json({
        settings,
        catalogue: catalogue.items,
        catalogueSource: catalogue.source,
        clients,
        invoices: listing.invoices,
        nextNumber: listing.nextNumber,
        user: { email, role },
        unit: tree.get(unitId),
        units: listUnits(tree, access),
      });
    }
    if (area === "settings" && method === "GET") return json(await store.settings());
    if (area === "settings" && method === "PUT") {
      need("finance");
      return json(await store.saveSettings(await body(request)));
    }
    if (area === "quote" && method === "POST") return json(await store.preview(await body(request)));
    if (area === "invoices" && method === "GET") return json(await store.listInvoices());
    if (area === "invoices" && method === "POST") {
      need("staff");
      return json(await store.create(), 201);
    }
    if (area === "clients" && method === "GET") return json({ clients: await store.listClients() });
    if (area === "clients" && method === "PUT") {
      need("staff");
      return json(await store.saveClient(await body(request)));
    }
    if (area === "icon" && method === "GET") return image(await resolveAsset(env, tree, unitId, "icon"));
    if (area === "logo" && method === "GET") return image(await resolveAsset(env, tree, unitId, "logo"));
    if (area === "expenses" && method === "GET") return json(await new Expenses(env, tree, unitId, email, role).list());
    if (area === "expenses" && method === "POST") {
      need("staff");
      return json(await new Expenses(env, tree, unitId, email, role).create(), 201);
    }
  }
  if (parts.length === 3 && parts[1] === "clients" && method === "DELETE") {
    need("staff");
    return json(await store.deleteClient(parts[2]));
  }
  if (parts.length >= 3 && parts[1] === "invoices") {
    const id = parts[2];
    const action = parts[3];
    if (!action) {
      if (method === "GET") return json(await store.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await store.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await store.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "issue") {
        need("staff");
        return json(await store.issue(id, email));
      }
      if (action === "copy") {
        need("staff");
        return json(await store.copy(id), 201);
      }
      if (action === "pay") {
        need("finance");
        return json(await store.markPaid(id, (await body(request)).paidOn));
      }
      if (action === "void") {
        need("finance");
        return json(await store.void(id));
      }
      if (action === "receipt") {
        need("finance");
        return json(await store.recordReceipt(id, (await body(request)).amountReceived));
      }
    }
  }
  if (parts.length >= 3 && parts[1] === "expenses") {
    const id = parts[2];
    const action = parts[3];
    const expenses = new Expenses(env, tree, unitId, email, role);
    if (!action) {
      if (method === "GET") return json(await expenses.get(id));
      if (method === "PUT") {
        need("staff");
        return json(await expenses.update(id, await body(request)));
      }
      if (method === "DELETE") {
        need("staff");
        await expenses.delete(id);
        return json({ deleted: id });
      }
    } else if (method === "POST") {
      if (action === "submit") {
        need("staff");
        return json(await expenses.submit(id));
      }
      if (action === "duplicate") {
        need("staff");
        return json(await expenses.duplicate(id), 201);
      }
      if (action === "status") {
        need("staff");
        return json(await expenses.setStatus(id, String((await body(request)).status || "") as ExpenseStatus));
      }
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
      const tree = await Tree.load(env);
      const access = await accessFor(env, tree, session.email);
      const ctx: Ctx = { request, env, email: session.email, tree, access };
      const parts = path.split("/").filter(Boolean);
      const method = request.method;
      const grouped = await groupRoutes(ctx, parts, method);
      if (grouped) return grouped;
      return await unitRoutes(ctx, parts, method);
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

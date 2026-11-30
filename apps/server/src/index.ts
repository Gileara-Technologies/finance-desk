import { InvoiceError } from "@finance-desk/core";
import { devSignIn, requestCode, sessionOf, signOut, verifyCode } from "./auth";
import { cleanup } from "./cleanup";
import type { Env } from "./env";
import { Expenses } from "./expenditure";
import { InvoiceRequests } from "./requests";
import { groupSummary } from "./group";
import { body, json } from "./http";
import { addUnit, grant, listPeople, listUnits, putAsset, renameUnit, revoke } from "./people";
import { Store } from "./store";
import { Tree, accessFor, requireRole, resolveAsset, type Role } from "./units";
import { recordVatPayment, vatPosition } from "./vat";
import { insights } from "./insights";
import { readBudget, saveBudget } from "./budget";
import { latestRates } from "./fx";
import { sendNotice } from "./mail";
import { waitingEmail } from "@finance-desk/core";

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
  if (area === "insights" && method === "GET") return json(await insights(env, tree, access));
  if (area === "rates" && method === "GET") return json(await latestRates(env));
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
    if (area === "vat" && method === "GET") {
      need("finance");
      const settings = await store.settings();
      if (!settings.onlineVatPayments) return json({ enabled: false });
      return json({ enabled: true, ...(await vatPosition(env, tree, unitId)) });
    }
    if (area === "invoice-requests" && method === "GET") return json(await new InvoiceRequests(env, tree, unitId, email).list());
    if (area === "invoice-requests" && method === "POST") {
      need("staff");
      return json(await new InvoiceRequests(env, tree, unitId, email).create(), 201);
    }
    if (area === "budget" && method === "GET") return json(await readBudget(env, tree, unitId));
    if (area === "budget" && method === "PUT") {
      need("finance");
      return json(await saveBudget(env, unitId, email, await body(request)));
    }
    if (area === "expenses" && method === "GET") return json(await new Expenses(env, tree, unitId, email, role).list());
    if (area === "expenses" && method === "POST") {
      need("staff");
      return json(await new Expenses(env, tree, unitId, email, role).create(), 201);
    }
  }
  if (parts.length === 3 && parts[1] === "vat" && parts[2] === "payments" && method === "POST") {
    need("finance");
    const settings = await store.settings();
    if (!settings.onlineVatPayments) throw new InvoiceError("Online VAT payment is turned off", 403);
    if (!settings.vatRegistered) throw new InvoiceError("Turn on VAT registration before recording a VAT payment", 409);
    const legal = tree.legalUnit(unitId);
    await recordVatPayment(env, legal.id, email, await body(request));
    return json(await vatPosition(env, tree, unitId), 201);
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
        need("finance");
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
  if (parts.length >= 3 && parts[1] === "invoice-requests") {
    const requests = new InvoiceRequests(env, tree, unitId, email);
    const id = parts[2];
    const action = parts[3];
    if (!action && method === "PUT") {
      need("staff");
      return json(await requests.update(id, await body(request)));
    }
    if (method === "POST" && action === "submit") {
      need("staff");
      return json(await requests.submit(id));
    }
    if (method === "POST" && action === "act") {
      need("finance");
      const payload = await body(request);
      return json(await requests.act(id, String(payload.action || ""), payload));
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
        const saved = await expenses.submit(id, { opsRequired: Boolean((await body(request)).opsRequired) });
        await notifyExpense(env, tree, unitId, saved);
        return json(saved);
      }
      if (action === "duplicate") {
        need("staff");
        return json(await expenses.duplicate(id), 201);
      }
      if (action === "act") {
        need("staff");
        const saved = await expenses.act(id, await body(request));
        await notifyExpense(env, tree, unitId, saved);
        return json(saved);
      }
      if (action === "status") {
        need("staff");
        return json(await expenses.setStatus(id, String((await body(request)).status || "")));
      }
    }
  }
  return json({ error: "That address is not part of Centra" }, 404);
}

/** The step is already saved. A notice that cannot be sent must not turn it into an error. */
async function notifyExpense(env: Env, tree: Tree, unitId: string, record: { number?: string | null; status: string; requestedBy?: string }) {
  try {
    await sendExpenseNotices(env, tree, unitId, record);
  } catch (error) {
    console.error("expense notice failed", error);
  }
}

async function sendExpenseNotices(env: Env, tree: Tree, unitId: string, record: { number?: string | null; status: string; requestedBy?: string }) {
  const text = waitingEmail(record.number || null, record as { status: "endorsement" });
  if (!text) return;
  const waiting = record.status;
  const roles = waiting === "returned" ? [] : waiting === "endorsement" || waiting === "ops" ? ["approver", "finance", "admin"] : ["finance", "admin"];
  const chain = tree.chain(unitId).map((u) => u.id);
  const marks = chain.map(() => "?").join(",");
  const people = waiting === "returned"
    ? [{ email: record.requestedBy || "" }]
    : (await env.DB.prepare(`SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.email_norm = m.email_norm WHERE m.entity_id IN (${marks}) AND m.role IN (${roles.map(() => "?").join(",")}) AND u.active = 1`)
        .bind(...chain, ...roles)
        .all<{ email: string }>()).results.filter((p) => p.email !== record.requestedBy);
  await Promise.all(people.filter((p) => p.email).slice(0, 8).map((p) => sendNotice(env, p.email, text)));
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
    return json({ error: "Centra could not do that. Try again." }, 500);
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
    await latestRates(env).catch(() => undefined);
  },
} satisfies ExportedHandler<Env>;

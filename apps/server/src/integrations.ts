// Discord-First Integrations Hub: Discord channel webhooks, generic HMAC-SHA256
// outgoing webhooks, module-scoped API keys, and the fire-and-forget event dispatcher.
import { InvoiceError } from "@finance-desk/core";
import {
  CreateApiKeyInput,
  CreateWebhookInput,
  INTEGRATION_EVENT_META,
  INTEGRATION_SCOPE_LABEL,
  UpdateWebhookInput,
  type IntegrationApiKey,
  type IntegrationEvent,
  type IntegrationScope,
  type IntegrationWebhook,
  type WebhookKind,
  type WebhookTestResult,
} from "@finance-desk/contracts";
import type { Context, Hono } from "hono";
import { logActivity } from "./activity";
import type { Env } from "./env";
import { valid, type AppEnv } from "./hono";
import { json, nowIso } from "./http";
import { requireRole, type Role, type Tree } from "./units";

// ---- Database row shapes ----

interface WebhookRow {
  id: string;
  entity_id: string;
  kind: WebhookKind;
  name: string;
  url: string;
  secret: string | null;
  events: string;
  active: number;
  last_status: number | null;
  last_error: string | null;
  last_sent_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ApiKeyRow {
  id: string;
  entity_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes: string;
  active: number;
  last_used_at: string | null;
  created_by: string;
  created_at: string;
  revoked_at: string | null;
}

// ---- Constants & Embed styling ----

const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com",
]);

const DISCORD_PATH_RE = /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+(?:\/.*)?$/;

const BLOCKED_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
  "169.254.169.254",
]);

const MODULE_COLORS: Record<IntegrationScope, number> = {
  finance: 0x10b981, // emerald
  hr: 0x6366f1, // indigo
  procurement: 0xf59e0b, // amber
  inventory: 0x06b6d4, // cyan
  projects: 0x8b5cf6, // violet
};

const DISCORD_BLURPLE = 0x5865f2;
const WEBHOOK_TIMEOUT_MS = 10_000;
const EVENT_TIMEOUT_MS = 4_000;
const HOLDING_ENTITY_ID = "afh";

const EVENT_META_BY_ID = new Map(
  INTEGRATION_EVENT_META.map((m) => [m.event, m] as const),
);

// ---- Crypto & ID helpers ----

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

function randomHex(bytes = 24): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Access & Validation helpers ----

function adminUnitsOf(access: Map<string, Role>): string[] {
  return [...access].filter(([, role]) => role === "admin").map(([id]) => id);
}

function requireAnyAdmin(access: Map<string, Role>): string[] {
  const units = adminUnitsOf(access);
  if (!units.length) {
    throw new InvoiceError("Only an administrator can manage integrations", 403);
  }
  return units;
}

/** Resolves the list of unit IDs to query based on ?entityId / ?unit / X-Unit, enforcing admin access. */
function resolveReadUnits(c: Context<AppEnv>): string[] {
  const { access, request } = c.get("ctx");
  const allAdmin = requireAnyAdmin(access);
  const requested = (c.req.query("entityId") || c.req.query("unit") || "").trim();
  if (requested === "all") return allAdmin;
  if (requested) {
    requireRole(access, requested, "admin");
    return [requested];
  }
  const headerUnit = (request.headers.get("X-Unit") || "").trim();
  if (headerUnit && access.get(headerUnit) === "admin") {
    return [headerUnit];
  }
  return allAdmin;
}

function resolveWriteUnit(c: Context<AppEnv>, explicitEntityId?: string): string {
  const { access, tree, request } = c.get("ctx");
  const entityId = (explicitEntityId || request.headers.get("X-Unit") || "").trim();
  if (!entityId) throw new InvoiceError("Choose a company or unit for this integration", 400);
  requireRole(access, entityId, "admin");
  tree.get(entityId);
  return entityId;
}

function validateWebhookUrl(kind: WebhookKind, rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvoiceError("Enter a valid HTTPS URL", 400);
  }
  if (parsed.protocol !== "https:") {
    throw new InvoiceError(
      kind === "discord"
        ? "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...)"
        : "Generic webhook URLs must use HTTPS",
      400,
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (kind === "discord") {
    if (!DISCORD_HOSTS.has(host) || !DISCORD_PATH_RE.test(parsed.pathname)) {
      throw new InvoiceError(
        "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...)",
        400,
      );
    }
    return parsed.toString();
  }
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new InvoiceError("Generic webhook URLs must point to a public HTTPS endpoint", 400);
  }
  return parsed.toString();
}

function parseJsonArray<T extends string>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapWebhook(row: WebhookRow, tree?: Tree): IntegrationWebhook {
  return {
    id: row.id,
    entityId: row.entity_id,
    entityName: tree?.byId.get(row.entity_id)?.name,
    kind: row.kind,
    name: row.name,
    url: row.url,
    secret: row.secret,
    events: parseJsonArray<IntegrationEvent>(row.events),
    active: Boolean(row.active),
    lastStatus: row.last_status,
    lastError: row.last_error,
    lastSentAt: row.last_sent_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapApiKey(row: ApiKeyRow, tree?: Tree): IntegrationApiKey {
  return {
    id: row.id,
    entityId: row.entity_id,
    entityName: tree?.byId.get(row.entity_id)?.name,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: parseJsonArray<IntegrationScope>(row.scopes),
    active: Boolean(row.active),
    lastUsedAt: row.last_used_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}

// ---- Delivery Engine (Discord Embed + Generic HMAC-SHA256) ----

export interface DispatchEventInput {
  entityId: string;
  event: IntegrationEvent;
  title: string;
  description: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  url?: string;
}

interface DeliveryPayload {
  event: string;
  entityId: string;
  title: string;
  description: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  url?: string;
  color: number;
  footer: string;
}

function resolveAppUrl(env: Env, url?: string): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  const base = (env.APP_URL || "https://centra.gileara.org").replace(/\/+$/, "");
  return `${base}${url.startsWith("/") ? url : `/${url}`}`;
}

async function deliverToWebhook(
  env: Env,
  webhook: WebhookRow,
  payload: DeliveryPayload,
  timeoutMs = WEBHOOK_TIMEOUT_MS,
): Promise<WebhookTestResult> {
  const started = Date.now();
  const sentAt = nowIso();
  const resolvedUrl = resolveAppUrl(env, payload.url);
  const deliveryId = newId("dlv");

  let bodyStr: string;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Centra-Integrations/1.0",
  };

  if (webhook.kind === "discord") {
    bodyStr = JSON.stringify({
      username: "Centra",
      embeds: [
        {
          title: payload.title.slice(0, 256),
          description: payload.description.slice(0, 4096),
          ...(resolvedUrl ? { url: resolvedUrl } : {}),
          color: payload.color,
          fields: (payload.fields ?? []).slice(0, 25).map((f) => ({
            name: String(f.name || "—").slice(0, 256),
            value: String(f.value || "—").slice(0, 1024),
            inline: Boolean(f.inline),
          })),
          footer: { text: payload.footer.slice(0, 2048) },
          timestamp: sentAt,
        },
      ],
    });
  } else {
    bodyStr = JSON.stringify({
      id: deliveryId,
      event: payload.event,
      entityId: payload.entityId,
      timestamp: sentAt,
      data: {
        title: payload.title,
        description: payload.description,
        fields: payload.fields ?? [],
        url: resolvedUrl ?? null,
      },
    });
    const tsSeconds = String(Math.floor(started / 1000));
    headers["X-Centra-Event"] = payload.event;
    headers["X-Centra-Delivery"] = deliveryId;
    headers["X-Centra-Timestamp"] = tsSeconds;
    if (webhook.secret) {
      const sig = await hmacSha256Hex(webhook.secret, bodyStr);
      headers["X-Centra-Signature"] = `sha256=${sig}`;
    }
  }

  let status: number | null = null;
  let error: string | null = null;
  let ok = false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(webhook.url, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    status = res.status;
    ok = res.ok;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      error = text ? `HTTP ${res.status}: ${text.slice(0, 240)}` : `HTTP ${res.status}`;
    }
  } catch (err) {
    const e = err as Error;
    error =
      e?.name === "AbortError"
        ? `Request timed out after ${Math.round(timeoutMs / 1000)}s`
        : e?.message || "Network error";
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Math.max(0, Date.now() - started);

  await env.DB.prepare(
    `UPDATE integrations_webhooks
        SET last_status = ?1, last_error = ?2, last_sent_at = ?3, updated_at = ?4
      WHERE id = ?5`,
  )
    .bind(status, error, sentAt, sentAt, webhook.id)
    .run()
    .catch((e) => console.error("Failed to record webhook delivery status", e));

  return { ok, status, error, sentAt, durationMs };
}

/**
 * Safely extracts Cloudflare Workers `executionCtx.waitUntil` from a Hono context.
 * Returns undefined in environments without an ExecutionContext (e.g. local unit tests),
 * in which case `dispatchIntegrationEvent` falls back to awaiting delivery directly.
 */
export function ctxWaitUntil(
  c: Pick<Context<AppEnv>, "executionCtx"> | undefined,
): ((p: Promise<unknown>) => void) | undefined {
  if (!c) return undefined;
  try {
    const ec = c.executionCtx;
    if (ec && typeof ec.waitUntil === "function") {
      return (p) => ec.waitUntil(p);
    }
  } catch {
    // Hono throws "This context has no ExecutionContext" outside a Workers fetch event
  }
  return undefined;
}

/**
 * Fire-and-forget integration event dispatcher.
 * Looks up active webhooks subscribed to `input.event` for `input.entityId` OR the group
 * holding company ('afh'), deduplicated by webhook id. Builds rich Discord Embeds or
 * HMAC-SHA256 signed JSON payloads, and records delivery status on each webhook.
 *
 * When `waitUntil` is supplied (Cloudflare Workers `executionCtx.waitUntil`), delivery runs
 * in the background without blocking the HTTP response and without Cloudflare cancelling
 * the in-flight `fetch()`. Otherwise it awaits delivery directly with a fast 4s timeout.
 * Never throws.
 */
export async function dispatchIntegrationEvent(
  env: Env,
  input: DispatchEventInput,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<void> {
  const run = async (): Promise<void> => {
    try {
      const { results } = await env.DB.prepare(
        `SELECT * FROM integrations_webhooks
          WHERE active = 1
            AND (entity_id = ?1 OR entity_id = ?2)`,
      )
        .bind(input.entityId, HOLDING_ENTITY_ID)
        .all<WebhookRow>();

      if (!results.length) return;

      // Deduplicate by webhook id and keep only webhooks subscribed to this event.
      const deduped = new Map<string, WebhookRow>();
      for (const row of results) {
        if (!deduped.has(row.id) && parseJsonArray<IntegrationEvent>(row.events).includes(input.event)) {
          deduped.set(row.id, row);
        }
      }
      const matching = [...deduped.values()];
      if (!matching.length) return;

      const meta = EVENT_META_BY_ID.get(input.event);
      const mod = meta?.module ?? "finance";
      const moduleLabel = INTEGRATION_SCOPE_LABEL[mod];
      const color = MODULE_COLORS[mod] ?? DISCORD_BLURPLE;

      const payload: DeliveryPayload = {
        event: input.event,
        entityId: input.entityId,
        title: input.title,
        description: input.description,
        fields: input.fields,
        url: input.url,
        color,
        footer: `Centra • ${moduleLabel} • ${input.event}`,
      };

      await Promise.allSettled(
        matching.map((row) => deliverToWebhook(env, row, payload, EVENT_TIMEOUT_MS)),
      );
    } catch (err) {
      console.error("dispatchIntegrationEvent failed", err);
    }
  };

  if (waitUntil) {
    waitUntil(run());
    return;
  }
  await run();
}

// ---- Hono Routes (Admin-only) ----

export function registerIntegrationRoutes(app: Hono<AppEnv>): void {
  // List webhooks (Discord channels + generic outgoing webhooks)
  app.get("/api/integrations/webhooks", async (c) => {
    const { env, tree } = c.get("ctx");
    const units = resolveReadUnits(c);
    const placeholders = units.map((_, i) => `?${i + 1}`).join(",");
    const { results } = await env.DB.prepare(
      `SELECT * FROM integrations_webhooks
        WHERE entity_id IN (${placeholders})
        ORDER BY kind ASC, created_at DESC`,
    )
      .bind(...units)
      .all<WebhookRow>();
    return json({ webhooks: results.map((r) => mapWebhook(r, tree)) });
  });

  // Create webhook
  app.post("/api/integrations/webhooks", async (c) => {
    const { env, tree, email } = c.get("ctx");
    const input = await valid(c.req.raw, CreateWebhookInput);
    const entityId = resolveWriteUnit(c, input.entityId);
    const cleanUrl = validateWebhookUrl(input.kind, input.url);
    const events = [...new Set(input.events)];
    const id = newId(input.kind === "discord" ? "dsc" : "whk");
    const secret = input.kind === "webhook" ? `whsec_${randomHex(24)}` : null;
    const now = nowIso();
    const active = input.active === undefined ? 1 : input.active ? 1 : 0;

    await env.DB.prepare(
      `INSERT INTO integrations_webhooks
        (id, entity_id, kind, name, url, secret, events, active, created_by, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    )
      .bind(id, entityId, input.kind, input.name, cleanUrl, secret, JSON.stringify(events), active, email, now, now)
      .run();

    await logActivity(env, {
      unitId: entityId,
      kind: "settings",
      action: "create_webhook",
      summary: `Connected ${input.kind === "discord" ? "Discord channel" : "webhook"} "${input.name}"`,
      actor: email,
    });

    const row = await env.DB.prepare("SELECT * FROM integrations_webhooks WHERE id = ?1")
      .bind(id)
      .first<WebhookRow>();
    if (!row) throw new InvoiceError("Could not load the saved webhook", 500);
    return json(mapWebhook(row, tree), 201);
  });

  // Update webhook (toggle active, rename, change events/url/scope)
  app.patch("/api/integrations/webhooks/:id", async (c) => {
    const { env, tree, access, email } = c.get("ctx");
    const id = c.req.param("id");
    const existing = await env.DB.prepare("SELECT * FROM integrations_webhooks WHERE id = ?1")
      .bind(id)
      .first<WebhookRow>();
    if (!existing) throw new InvoiceError("That webhook does not exist", 404);
    requireRole(access, existing.entity_id, "admin");

    const input = await valid(c.req.raw, UpdateWebhookInput);
    let nextEntityId = existing.entity_id;
    if (input.entityId && input.entityId !== existing.entity_id) {
      requireRole(access, input.entityId, "admin");
      tree.get(input.entityId);
      nextEntityId = input.entityId;
    }

    const nextName = input.name ?? existing.name;
    const nextUrl = input.url ? validateWebhookUrl(existing.kind, input.url) : existing.url;
    const nextEvents = input.events ? JSON.stringify([...new Set(input.events)]) : existing.events;
    const nextActive = input.active === undefined ? existing.active : input.active ? 1 : 0;
    const now = nowIso();

    await env.DB.prepare(
      `UPDATE integrations_webhooks
          SET entity_id = ?1, name = ?2, url = ?3, events = ?4, active = ?5, updated_at = ?6
        WHERE id = ?7`,
    )
      .bind(nextEntityId, nextName, nextUrl, nextEvents, nextActive, now, id)
      .run();

    await logActivity(env, {
      unitId: nextEntityId,
      kind: "settings",
      action: "update_webhook",
      summary: `Updated ${existing.kind === "discord" ? "Discord channel" : "webhook"} "${nextName}"`,
      actor: email,
    });

    const updated = await env.DB.prepare("SELECT * FROM integrations_webhooks WHERE id = ?1")
      .bind(id)
      .first<WebhookRow>();
    if (!updated) throw new InvoiceError("That webhook does not exist", 404);
    return json(mapWebhook(updated, tree));
  });

  // Delete webhook
  app.delete("/api/integrations/webhooks/:id", async (c) => {
    const { env, access, email } = c.get("ctx");
    const id = c.req.param("id");
    const existing = await env.DB.prepare("SELECT * FROM integrations_webhooks WHERE id = ?1")
      .bind(id)
      .first<WebhookRow>();
    if (!existing) throw new InvoiceError("That webhook does not exist", 404);
    requireRole(access, existing.entity_id, "admin");

    await env.DB.prepare("DELETE FROM integrations_webhooks WHERE id = ?1").bind(id).run();

    await logActivity(env, {
      unitId: existing.entity_id,
      kind: "settings",
      action: "delete_webhook",
      summary: `Removed ${existing.kind === "discord" ? "Discord channel" : "webhook"} "${existing.name}"`,
      actor: email,
    });

    return json({ ok: true });
  });

  // Send live test message to a webhook (Discord Embed or HMAC-signed JSON)
  app.post("/api/integrations/webhooks/:id/test", async (c) => {
    const { env, tree, access, email } = c.get("ctx");
    const id = c.req.param("id");
    const existing = await env.DB.prepare("SELECT * FROM integrations_webhooks WHERE id = ?1")
      .bind(id)
      .first<WebhookRow>();
    if (!existing) throw new InvoiceError("That webhook does not exist", 404);
    requireRole(access, existing.entity_id, "admin");

    const unitName = tree.byId.get(existing.entity_id)?.name ?? existing.entity_id;
    const events = parseJsonArray<IntegrationEvent>(existing.events);
    const eventSummary =
      events.length > 0
        ? events.map((ev) => `\`${ev}\``).join(", ")
        : "No events selected";

    const result = await deliverToWebhook(env, existing, {
      event: "integration.test",
      entityId: existing.entity_id,
      title:
        existing.kind === "discord"
          ? `Centra connected to ${existing.name}`
          : `Centra test webhook for ${existing.name}`,
      description:
        existing.kind === "discord"
          ? `This is a live test notification from **Centra** for **${unitName}**. Subscribed events will arrive here automatically.`
          : `Live test delivery from Centra for ${unitName}.`,
      fields: [
        { name: "Company / Unit", value: unitName, inline: true },
        { name: "Triggered by", value: email, inline: true },
        { name: "Subscribed events", value: eventSummary, inline: false },
      ],
      url: "/next/integrations",
      color: DISCORD_BLURPLE,
      footer: `Centra • Integrations Test • ${env.ENVIRONMENT === "sandbox" ? "Sandbox" : "Live"}`,
    });

    return json(result);
  });

  // List API keys
  app.get("/api/integrations/api-keys", async (c) => {
    const { env, tree } = c.get("ctx");
    const units = resolveReadUnits(c);
    const placeholders = units.map((_, i) => `?${i + 1}`).join(",");
    const { results } = await env.DB.prepare(
      `SELECT * FROM integrations_api_keys
        WHERE entity_id IN (${placeholders})
        ORDER BY active DESC, created_at DESC`,
    )
      .bind(...units)
      .all<ApiKeyRow>();
    return json({ apiKeys: results.map((r) => mapApiKey(r, tree)) });
  });

  // Create API key (returns raw token ONCE)
  app.post("/api/integrations/api-keys", async (c) => {
    const { env, tree, email } = c.get("ctx");
    const input = await valid(c.req.raw, CreateApiKeyInput);
    const entityId = resolveWriteUnit(c, input.entityId);
    const scopes = [...new Set(input.scopes)];
    const id = newId("key");
    const envPrefix = env.ENVIRONMENT === "sandbox" ? "cnt_sbx_" : "cnt_live_";
    const rawToken = `${envPrefix}${randomToken(32)}`;
    const keyPrefix = rawToken.slice(0, 16);
    const keyHash = await sha256Hex(rawToken);
    const now = nowIso();

    await env.DB.prepare(
      `INSERT INTO integrations_api_keys
        (id, entity_id, name, key_prefix, key_hash, scopes, active, created_by, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8)`,
    )
      .bind(id, entityId, input.name, keyPrefix, keyHash, JSON.stringify(scopes), email, now)
      .run();

    await logActivity(env, {
      unitId: entityId,
      kind: "settings",
      action: "create_api_key",
      summary: `Generated API key "${input.name}" (${keyPrefix}...)`,
      actor: email,
    });

    const row = await env.DB.prepare("SELECT * FROM integrations_api_keys WHERE id = ?1")
      .bind(id)
      .first<ApiKeyRow>();
    if (!row) throw new InvoiceError("Could not load the saved API key", 500);
    return json({ apiKey: mapApiKey(row, tree), token: rawToken }, 201);
  });

  // Revoke API key
  app.post("/api/integrations/api-keys/:id/revoke", async (c) => {
    const { env, tree, access, email } = c.get("ctx");
    const id = c.req.param("id");
    const existing = await env.DB.prepare("SELECT * FROM integrations_api_keys WHERE id = ?1")
      .bind(id)
      .first<ApiKeyRow>();
    if (!existing) throw new InvoiceError("That API key does not exist", 404);
    requireRole(access, existing.entity_id, "admin");

    if (existing.active) {
      const now = nowIso();
      await env.DB.prepare(
        `UPDATE integrations_api_keys
            SET active = 0, revoked_at = ?1
          WHERE id = ?2`,
      )
        .bind(now, id)
        .run();

      await logActivity(env, {
        unitId: existing.entity_id,
        kind: "settings",
        action: "revoke_api_key",
        summary: `Revoked API key "${existing.name}" (${existing.key_prefix}...)`,
        actor: email,
      });
    }

    const updated = await env.DB.prepare("SELECT * FROM integrations_api_keys WHERE id = ?1")
      .bind(id)
      .first<ApiKeyRow>();
    if (!updated) throw new InvoiceError("That API key does not exist", 404);
    return json(mapApiKey(updated, tree));
  });
}

// 0.16: lock-screen notices (Web Push), passkeys, reading receipts, and the invoice list a page
// at a time.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const unit = "gileara-technologies";
const fin = "dev.finance@gmail.com";
const other = "dev.other@gmail.com";
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const pushes: { url: string; auth: string; ttl: string }[] = [];
let publicKey: CryptoKey;
let publicRaw = "";

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: res.status, data };
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, SIGNATURE).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  publicKey = pair.publicKey;
  publicRaw = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-devices-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test", VAPID_PUBLIC_KEY: publicRaw, VAPID_PRIVATE_KEY: jwk.d as string, VAPID_SUBJECT: "mailto:test@example.test" },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname.endsWith("push.example.googleapis.com")) {
        pushes.push({ url: req.url, auth: req.headers.get("Authorization") || "", ttl: req.headers.get("TTL") || "" });
        return new Response(null, { status: url.pathname.includes("gone") ? 410 : 201 });
      }
      return new Response("blocked", { status: 599 });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(fin, "gileara", "finance");
  await person(other, unit, "staff");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("lock-screen notices", () => {
  it("a device turns them on; only real push services are accepted", async () => {
    const state = (await call("GET", "/api/me/push", { as: fin })).data;
    expect(state).toMatchObject({ enabled: true, key: publicRaw, devices: [] });
    expect((await call("POST", "/api/me/push", { as: fin, body: { endpoint: "https://evil.example.com/x" } })).status).toBe(400);
    expect((await call("POST", "/api/me/push", { as: fin, body: { endpoint: "http://fcm.googleapis.com/x" } })).status).toBe(400);
    const on = await call("POST", "/api/me/push", { as: fin, body: { endpoint: "https://push.example.googleapis.com/fcm/send/abc" } });
    expect(on.status).toBe(201);
    expect(on.data.devices).toHaveLength(1);
  });

  it("a notice wakes the device with a push signed by the group's key, and nothing in it", async () => {
    pushes.length = 0;
    expect((await call("POST", "/api/me/push/test", { as: fin })).status).toBe(200);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].ttl).toBe("86400");
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(pushes[0].auth);
    expect(m?.[2]).toBe(publicRaw);
    const [head, claims, sig] = m![1].split(".");
    const payload = JSON.parse(Buffer.from(claims, "base64url").toString("utf8"));
    expect(payload).toMatchObject({ aud: "https://push.example.googleapis.com", sub: "mailto:test@example.test" });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${head}.${claims}`));
    expect(ok).toBe(true);
  });

  it("a device the push service says is gone is forgotten; a person turns a device off", async () => {
    await call("POST", "/api/me/push", { as: fin, body: { endpoint: "https://push.example.googleapis.com/fcm/send/gone" } });
    await call("POST", "/api/me/push/test", { as: fin });
    const left = (await call("GET", "/api/me/push", { as: fin })).data.devices;
    expect(left).toHaveLength(1);
    expect((await call("DELETE", "/api/me/push", { as: fin, body: { id: left[0].id } })).data.devices).toEqual([]);
  });
});

describe("passkeys", () => {
  it("adding one starts with options for this site; a made-up answer is refused", async () => {
    const opts = await call("POST", "/api/me/passkeys/options", { as: fin, headers: { Origin: "https://centra.example.test" } });
    expect(opts.status).toBe(200);
    expect(opts.data.options).toMatchObject({ rp: { name: "Centra", id: "centra.example.test" }, authenticatorSelection: { userVerification: "required" } });
    const bad = await call("POST", "/api/me/passkeys", { as: fin, headers: { Origin: "https://centra.example.test" }, body: { challengeId: opts.data.challengeId, response: { id: "x", rawId: "x", type: "public-key", response: {} } } });
    expect(bad.status).toBe(400);
    // The challenge was used up by that try.
    expect((await call("POST", "/api/me/passkeys", { as: fin, body: { challengeId: opts.data.challengeId, response: {} } })).status).toBe(400);
    expect((await call("GET", "/api/me/passkeys", { as: fin })).data.passkeys).toEqual([]);
  });

  it("signing in with an unknown passkey is refused without a session", async () => {
    const opts = await call("POST", "/auth/passkey/options", { headers: { Origin: "https://centra.example.test" } });
    expect(opts.status).toBe(200);
    expect(opts.data.options.userVerification).toBe("required");
    const res = await call("POST", "/auth/passkey/verify", { body: { challengeId: opts.data.challengeId, response: { id: "unknown", rawId: "unknown", type: "public-key", response: {} } } });
    expect(res.status).toBe(401);
    expect(res.data.token).toBeUndefined();
  });
});

describe("reading receipts", () => {
  it("says plainly when Workers AI is not switched on", async () => {
    expect((await call("GET", "/api/me", { as: fin })).data.receiptReading).toBe(false);
    const r = await call("POST", "/api/receipts/read", { as: other, unit, body: { image: "aGVsbG8=", contentType: "image/jpeg", unitId: unit } });
    expect(r.status).toBe(503);
    expect(r.data.error).toMatch(/Workers AI/);
  });
});

describe("the invoice list, a page at a time", () => {
  it("pages, searches and counts on the server", async () => {
    for (let i = 0; i < 5; i += 1) {
      const made = (await call("POST", "/api/invoices", { as: fin, unit })).data;
      await call("PUT", `/api/invoices/${made.id}`, { as: fin, unit, body: { expectedUpdatedAt: made.updatedAt, client: { name: i === 3 ? "Volta Traders" : `Client ${i}` }, lines: [], discountRate: "0", withholdingAgent: false, supplyDate: "2026-12-01", supplyTime: "09:00", dueDate: "2026-12-15", paymentTermsDays: 14, notes: "" } });
    }
    const first = (await call("GET", "/api/invoices?limit=2", { as: fin, unit })).data;
    expect(first).toMatchObject({ total: 5, more: true });
    expect(first.invoices).toHaveLength(2);
    const second = (await call("GET", `/api/invoices?limit=2&before=${encodeURIComponent(first.next)}`, { as: fin, unit })).data;
    expect(second.invoices.map((i: any) => i.id)).not.toContain(first.invoices[0].id);
    const found = (await call("GET", "/api/invoices?q=volta", { as: fin, unit })).data;
    expect(found).toMatchObject({ total: 1, more: false });
    expect(found.invoices[0].clientName).toBe("Volta Traders");
    expect((await call("GET", "/api/invoices?q=100%25_", { as: fin, unit })).data.total).toBe(0);
    expect((await call("GET", "/api/invoices?all=1", { as: fin, unit })).data.invoices).toHaveLength(5);
  });
});

describe("the Hono front door", () => {
  it("checks moved routes against the contracts", async () => {
    const bad = await call("POST", "/api/notifications/read", { as: fin, body: { ids: "all" } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/expected form \(ids\)/);
    const ok = await call("POST", "/api/notifications/read", { as: fin, body: {} });
    expect(ok.status).toBe(200);
    expect(ok.data.unread).toBe(0);
  });

  it("still needs a session for /api, and still reaches the old routes", async () => {
    expect((await call("GET", "/api/notifications")).status).toBe(401);
    expect((await call("GET", "/api/me", { as: fin })).data.email).toBe(fin);
    expect((await call("GET", "/health")).data).toEqual({ ok: true, environment: "production" });
  });
});

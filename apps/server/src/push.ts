// Lock-screen notices (Web Push). A phone or computer that turned them on in Profile gets a push
// whenever a notice arrives in Centra. The push carries no content: the service worker on the
// device fetches the newest notice itself, signed in as the person, so nothing about the notice
// passes through the browser maker's push service. Each push is signed with the group's VAPID key.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export function pushReady(env: Env): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

export function pushKey(env: Env) {
  if (!pushReady(env)) return { enabled: false, key: "" };
  return { enabled: true, key: env.VAPID_PUBLIC_KEY as string };
}

/** Only real push services, never an address someone typed. */
const PUSH_HOSTS = [/\.googleapis\.com$/, /\.push\.apple\.com$/, /\.mozilla\.com$/, /\.mozaws\.net$/, /\.notify\.windows\.com$/, /^wns2-[a-z0-9-]+\.notify\.windows\.com$/];

function cleanSubscription(body: Record<string, unknown>) {
  const endpoint = String(body.endpoint || "");
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new InvoiceError("That device's notice address is not valid");
  }
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((re) => re.test(url.hostname))) throw new InvoiceError("That device's notice service is not one Centra knows");
  return { endpoint: endpoint.slice(0, 1000) };
}

export async function subscribe(env: Env, email: string, body: Record<string, unknown>, device: string) {
  if (!pushReady(env)) throw new InvoiceError("Lock-screen notices are not switched on yet (the server needs its VAPID keys).", 503);
  const { endpoint } = cleanSubscription(body);
  const norm = normaliseEmail(email);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE email_norm = ?").bind(norm).first<{ n: number }>();
  if ((count?.n ?? 0) >= 10) await env.DB.prepare("DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE email_norm = ? ORDER BY created_at LIMIT 1)").bind(norm).run();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, email_norm, endpoint, device, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET email_norm = excluded.email_norm, device = excluded.device, failures = 0`,
  )
    .bind(crypto.randomUUID(), norm, endpoint, device.slice(0, 60), nowIso())
    .run();
  return devices(env, email);
}

export async function unsubscribe(env: Env, email: string, body: Record<string, unknown>) {
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE email_norm = ? AND (endpoint = ? OR id = ?)").bind(normaliseEmail(email), String(body.endpoint || ""), String(body.id || "")).run();
  return devices(env, email);
}

export async function devices(env: Env, email: string) {
  const { results } = await env.DB.prepare("SELECT id, device, created_at, last_ok_at FROM push_subscriptions WHERE email_norm = ? ORDER BY created_at").bind(normaliseEmail(email)).all<{ id: string; device: string; created_at: string; last_ok_at: string | null }>();
  return { ...pushKey(env), devices: results.map((r) => ({ id: r.id, device: r.device, createdAt: r.created_at, lastOkAt: r.last_ok_at })) };
}

let keyCache: { pub: string; key: CryptoKey } | null = null;

async function signingKey(env: Env): Promise<CryptoKey> {
  const pub = env.VAPID_PUBLIC_KEY as string;
  if (keyCache && keyCache.pub === pub) return keyCache.key;
  const raw = fromB64url(pub);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("VAPID_PUBLIC_KEY is not an uncompressed P-256 key");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE_KEY as string, x: b64url(raw.slice(1, 33)), y: b64url(raw.slice(33, 65)), ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  keyCache = { pub, key };
  return key;
}

/** The VAPID token for one push service (RFC 8292). */
export async function vapidToken(env: Env, endpoint: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ typ: "JWT", alg: "ES256" });
  const claims = enc({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT || "mailto:no-reply@gileara.org" });
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(env), new TextEncoder().encode(`${head}.${claims}`));
  return `${head}.${claims}.${b64url(new Uint8Array(sig))}`;
}

/** Wake each device of these people. Never throws; gone devices are forgotten. */
export async function pushTo(env: Env, emailNorms: string[]): Promise<number> {
  if (!pushReady(env) || !emailNorms.length) return 0;
  try {
    const { results } = await env.DB.prepare(`SELECT id, endpoint, failures FROM push_subscriptions WHERE email_norm IN (${emailNorms.map(() => "?").join(",")}) LIMIT 200`).bind(...emailNorms).all<{ id: string; endpoint: string; failures: number }>();
    let sent = 0;
    await Promise.allSettled(
      results.map(async (s) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch(s.endpoint, {
            method: "POST",
            headers: { TTL: "86400", Urgency: "high", Topic: "centra", "Content-Length": "0", Authorization: `vapid t=${await vapidToken(env, s.endpoint)}, k=${env.VAPID_PUBLIC_KEY}` },
            signal: controller.signal,
          });
          if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(s.id).run();
          else if (res.ok) {
            sent += 1;
            await env.DB.prepare("UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE id = ?").bind(nowIso(), s.id).run();
          } else if (s.failures >= 9) await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(s.id).run();
          else await env.DB.prepare("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?").bind(s.id).run();
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    return sent;
  } catch (e) {
    console.error("push failed", e);
    return 0;
  }
}

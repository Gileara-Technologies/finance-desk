// Google sign-in, the approved list, sessions, and the sign-in log.
//
// The desktop app runs the browser part of OAuth (PKCE, loopback redirect) and hands
// the authorization code to this Worker. The Worker exchanges it with Google using the
// client secret, which never leaves Cloudflare. The ID token comes straight from
// Google's token endpoint over TLS, so its claims are checked but its signature is not
// (OpenID Connect Core 3.1.3.7).
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { SESSION_HOURS, type Env } from "./env";
import { body, json, nowIso } from "./http";

export interface Session {
  email: string;
}

const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

function b64urlDecode(text: string): string {
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export interface IdClaims {
  email: string;
  sub: string;
}

/** Check the claims of an ID token received directly from Google's token endpoint. */
export function checkIdToken(idToken: string, clientId: string, nowSeconds = Math.floor(Date.now() / 1000)): IdClaims {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new InvoiceError("Google returned an unreadable sign-in", 401);
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(b64urlDecode(parts[1]));
  } catch {
    throw new InvoiceError("Google returned an unreadable sign-in", 401);
  }
  if (!GOOGLE_ISSUERS.has(String(claims.iss))) throw new InvoiceError("That sign-in did not come from Google", 401);
  const aud = claims.aud;
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) throw new InvoiceError("That sign-in was for another app", 401);
  if (typeof claims.exp !== "number" || claims.exp < nowSeconds - 60) throw new InvoiceError("That sign-in has expired", 401);
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new InvoiceError("That Google account has no verified email", 401);
  const email = String(claims.email || "").trim().toLowerCase();
  if (!email) throw new InvoiceError("That Google account has no email", 401);
  return { email, sub: String(claims.sub || "") };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function isApproved(env: Env, email: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 FROM approved_emails WHERE email_norm = ?").bind(normaliseEmail(email)).first();
  return Boolean(row);
}

async function logSignIn(env: Env, email: string, result: "allowed" | "refused", appVersion: unknown): Promise<void> {
  const version = String(appVersion ?? "").slice(0, 32) || null;
  await env.DB.prepare("INSERT INTO sign_ins (email, at, result, app_version) VALUES (?, ?, ?, ?)")
    .bind(email.slice(0, 254), nowIso(), result, version)
    .run();
}

async function startSession(env: Env, claims: IdClaims, appVersion: unknown): Promise<Response> {
  if (!(await isApproved(env, claims.email))) {
    await logSignIn(env, claims.email, "refused", appVersion);
    return json({ error: "This Google account is not approved for Finance Desk", email: claims.email }, 403);
  }
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600_000);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash, email, google_sub, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").bind(
      await sha256Hex(token),
      claims.email,
      claims.sub || null,
      now.toISOString(),
      expires.toISOString(),
    ),
    env.DB.prepare("INSERT INTO sign_ins (email, at, result, app_version) VALUES (?, ?, 'allowed', ?)").bind(
      claims.email,
      nowIso(),
      String(appVersion ?? "").slice(0, 32) || null,
    ),
  ]);
  return json({ token, email: claims.email, expiresAt: expires.toISOString() });
}

/** POST /auth/google {code, codeVerifier, redirectUri, appVersion} */
export async function googleSignIn(request: Request, env: Env): Promise<Response> {
  const p = await body(request);
  const code = String(p.code || "");
  const verifier = String(p.codeVerifier || "");
  const redirectUri = String(p.redirectUri || "");
  if (!code || !verifier || !/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}(\/[\w\-/]*)?$/.test(redirectUri)) {
    throw new InvoiceError("The sign-in request is incomplete", 400);
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new InvoiceError("Google sign-in is not set up on the server yet", 503);
  const response = await fetch(env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) throw new InvoiceError("Google did not accept that sign-in. Try again.", 401);
  const tokens = (await response.json()) as { id_token?: string };
  if (!tokens.id_token) throw new InvoiceError("Google did not return an identity", 401);
  const claims = checkIdToken(tokens.id_token, env.GOOGLE_CLIENT_ID);
  return startSession(env, claims, p.appVersion);
}

function isLocal(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

/** POST /auth/dev {email} — local development only. */
export async function devSignIn(request: Request, env: Env): Promise<Response> {
  if (env.DEV_AUTH !== "1" || !isLocal(request)) return json({ error: "Not found" }, 404);
  const p = await body(request);
  const email = String(p.email || "").trim().toLowerCase();
  if (!email) throw new InvoiceError("Email is required");
  return startSession(env, { email, sub: "dev" }, p.appVersion);
}

export async function sessionOf(request: Request, env: Env): Promise<Session | null> {
  const header = request.headers.get("Authorization") || "";
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT email, expires_at FROM sessions WHERE token_hash = ?")
    .bind(await sha256Hex(m[1]))
    .first<{ email: string; expires_at: string }>();
  if (!row || row.expires_at <= new Date().toISOString()) return null;
  // Removing someone from the list ends their access at once.
  if (!(await isApproved(env, row.email))) return null;
  return { email: row.email };
}

export async function signOut(request: Request, env: Env): Promise<Response> {
  const header = request.headers.get("Authorization") || "";
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header);
  if (m) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(m[1])).run();
  return json({ signedOut: true });
}

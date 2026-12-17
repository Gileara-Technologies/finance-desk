// Sign-in by a one-time code sent by email (Resend), the approved list, sessions, and
// the sign-in log.
//
// 1. POST /auth/code {email}: if the address is on the approved list, a 6-digit code is
//    mailed to it. Only a salted hash is stored. At most one code a minute and five an
//    hour per address; a new code retires the previous one.
// 2. POST /auth/verify {email, code}: five tries per code, ten minutes, one use. A
//    correct code starts a 12-hour session; only the session's hash is stored.
// Or, for someone with an authenticator app on: POST /auth/totp {email, code}, the app's
// code alone. The person chooses either at sign-in (decided 2026-12-16).
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import { CODE_MAX_ATTEMPTS, CODE_MIN_GAP_SECONDS, CODE_MINUTES, CODES_PER_HOUR, SESSION_HOURS, type Env } from "./env";
import { body, json, nowIso } from "./http";
import { sendCode } from "./mail";
import { hasSecondFactor, needsBoth, useCode } from "./totp";
import { verifyLogin } from "./passkeys";
import { alertSecurity, idleLapsed, noteDevice, passkeyOwed, type SignInMethod } from "./security";

export interface Session {
  email: string;
  /** The first 16 characters of the token's hash: safe to show, enough to name the session. */
  id: string;
  /** When this sign-in ends; the app warns a few minutes before. */
  expiresAt: string;
}

/** "Chrome on Windows", "Centra desktop app", from the request. Never the full user-agent. */
export function deviceOf(request: Request, web: boolean): string {
  const ua = request.headers.get("User-Agent") || "";
  if (!web) return "Centra desktop app";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "A browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** The web app keeps its session in this cookie; the desktop app sends a Bearer token instead. */
export const SESSION_COOKIE = "centra_session";

function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

function cookieToken(request: Request): string | null {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const value = rest.join("=");
      return /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : null;
    }
  }
  return null;
}

const NOT_APPROVED = "This email is not approved for Centra";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Uniform 6-digit code. */
export function randomCode(): string {
  const limit = 4_294_000_000; // largest multiple of 1,000,000 below 2^32
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(6, "0");
  }
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cleanEmailInput(raw: unknown): string {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!/^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(email)) throw new InvoiceError("Enter a complete email address");
  return email;
}

/**
 * The address of an active person with at least one role (where codes are sent), or null. A role
 * in any module counts: someone with only an HR role signs in and works in Centra HR.
 */
export async function approvedAddress(env: Env, email: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT u.email FROM users u WHERE u.email_norm = ?1 AND u.active = 1 AND (EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm) OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm))",
  )
    .bind(normaliseEmail(email))
    .first<{ email: string }>();
  return row?.email ?? null;
}

async function logSignIn(env: Env, email: string, result: "allowed" | "refused", appVersion: unknown): Promise<void> {
  const cleanEmail = email.slice(0, 254);
  const now = new Date();
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const ver = String(appVersion ?? "").slice(0, 32) || null;
  if (result === "refused") {
    const cutoff = new Date(now.getTime() - 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    await env.DB.prepare(
      `INSERT INTO sign_ins (email, at, result, app_version)
       SELECT ?, ?, 'refused', ?
       WHERE NOT EXISTS (SELECT 1 FROM sign_ins WHERE email = ? AND result = 'refused' AND at > ?)`,
    )
      .bind(cleanEmail, at, ver, cleanEmail, cutoff)
      .run();
    return;
  }
  await env.DB.prepare("INSERT INTO sign_ins (email, at, result, app_version) VALUES (?, ?, ?, ?)")
    .bind(cleanEmail, at, result, ver)
    .run();
}

async function startSession(env: Env, email: string, appVersion: unknown, web: boolean, request: Request | undefined, method: SignInMethod): Promise<Response> {
  // A role that must use a passkey, signing in by a code while it has one: turned back, so a stolen
  // mailbox is not enough. With no passkey yet, the session starts but only lets them add one.
  const owed = await passkeyOwed(env, normaliseEmail(email), method);
  if (owed === "signin") {
    await logSignIn(env, email, "refused", appVersion);
    return json({ error: "Your role needs a passkey to sign in. Use Sign in with a passkey instead.", passkey: "signin" }, 403);
  }
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600_000);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash, email, email_norm, google_sub, created_at, expires_at, kind, agent, app_version, last_seen_at, method) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)").bind(
      await sha256Hex(token),
      email,
      normaliseEmail(email),
      now.toISOString(),
      expires.toISOString(),
      web ? "web" : "desktop",
      request ? deviceOf(request, web) : "",
      String(appVersion ?? "").slice(0, 32),
      now.toISOString(),
      method,
    ),
    env.DB.prepare("INSERT INTO sign_ins (email, at, result, app_version) VALUES (?, ?, 'allowed', ?)").bind(email, nowIso(), String(appVersion ?? "").slice(0, 32) || null),
  ]);
  // A device this person has not used before: tell them and their admins.
  const device = request ? deviceOf(request, web) : "an unknown device";
  const fresh = noteDevice(env, normaliseEmail(email), device).then((isNew) =>
    isNew ? alertSecurity(env, { email, title: `New sign-in to Centra from ${device}`, body: `${email} signed in from a device not used before. If this was not them, end the session under Profile and tell an admin.` }) : undefined,
  );
  if (env.defer) env.defer(fresh);
  else await fresh;
  const passkey = owed === "enroll" ? { passkey: "enroll" } : {};
  // The web app gets the session as an HttpOnly cookie and never sees the token itself.
  if (web) return json({ email, expiresAt: expires.toISOString(), web: true, ...passkey }, 200, { "Set-Cookie": sessionCookie(token, SESSION_HOURS * 3600) });
  return json({ token, email, expiresAt: expires.toISOString(), ...passkey });
}

/**
 * POST /auth/passkey/verify: a passkey stands in for the emailed code and the authenticator app
 * (the device has checked the person). The address must still be approved.
 */
export async function passkeySignIn(request: Request, env: Env): Promise<Response> {
  const p = await body(request);
  const email = await verifyLogin(env, request, p);
  const address = await approvedAddress(env, email);
  if (!address) {
    await logSignIn(env, email, "refused", p.appVersion);
    return json({ error: NOT_APPROVED }, 403);
  }
  return startSession(env, address, p.appVersion, p.web === true, request, "passkey");
}

/** POST /auth/code {email, appVersion} */
export async function requestCode(request: Request, env: Env): Promise<Response> {
  const p = await body(request);
  const email = cleanEmailInput(p.email);
  const address = await approvedAddress(env, email);
  if (!address) {
    await logSignIn(env, email, "refused", p.appVersion);
    return json({ error: NOT_APPROVED }, 403);
  }
  const norm = normaliseEmail(address);
  const now = new Date();
  const code = randomCode();
  const salt = randomToken(16);
  const id = crypto.randomUUID();
  const gapCutoff = new Date(now.getTime() - CODE_MIN_GAP_SECONDS * 1000).toISOString();
  const hourCutoff = new Date(now.getTime() - 3600_000).toISOString();
  // Insert only if the rate limits allow it, in one statement, so two requests at once
  // cannot both slip through.
  const inserted = await env.DB.prepare(
    `INSERT INTO login_codes (id, email_norm, salt, code_hash, created_at, expires_at)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM login_codes WHERE email_norm = ? AND created_at > ?)
       AND (SELECT COUNT(*) FROM login_codes WHERE email_norm = ? AND created_at > ?) < ?`,
  )
    .bind(
      id,
      norm,
      salt,
      await sha256Hex(`${salt}:${norm}:${code}`),
      now.toISOString(),
      new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(),
      norm,
      gapCutoff,
      norm,
      hourCutoff,
      CODES_PER_HOUR,
    )
    .run();
  if (!inserted.meta.changes) {
    return json({ error: "A code was sent a moment ago. Wait a minute, then ask again (at most five an hour)." }, 429);
  }
  // A new code retires any earlier one.
  await env.DB.prepare("UPDATE login_codes SET used_at = ? WHERE email_norm = ? AND id <> ? AND used_at IS NULL").bind(now.toISOString(), norm, id).run();
  try {
    if (env.DEV_AUTH === "1" && isLocal(request) && !env.RESEND_API_KEY) {
      // Local development without a Resend key: print the code to the wrangler console.
      console.log(`[dev] sign-in code for ${address}: ${code}`);
    } else {
      await sendCode(env, address, code, CODE_MINUTES);
    }
  } catch (error) {
    await env.DB.prepare("DELETE FROM login_codes WHERE id = ?").bind(id).run();
    throw error;
  }
  return json({ sent: true, to: address, expiresInMinutes: CODE_MINUTES });
}

/** POST /auth/verify {email, code, appVersion} */
export async function verifyCode(request: Request, env: Env): Promise<Response> {
  const p = await body(request);
  const email = cleanEmailInput(p.email);
  const code = String(p.code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) throw new InvoiceError("Enter the 6-digit code from the email");
  const address = await approvedAddress(env, email);
  if (!address) {
    await logSignIn(env, email, "refused", p.appVersion);
    return json({ error: NOT_APPROVED }, 403);
  }
  const norm = normaliseEmail(address);
  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    "SELECT id, salt, code_hash FROM login_codes WHERE email_norm = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(norm, now)
    .first<{ id: string; salt: string; code_hash: string }>();
  if (!row) return json({ error: "That code has expired or was already used. Ask for a new one." }, 401);
  // Count the try before checking it, atomically, so parallel guesses share the limit.
  const counted = await env.DB.prepare(
    "UPDATE login_codes SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL AND attempts < ? RETURNING attempts",
  )
    .bind(row.id, CODE_MAX_ATTEMPTS)
    .first<{ attempts: number }>();
  if (!counted) return json({ error: "Too many wrong codes. Ask for a new one." }, 401);
  const matches = sameHex(await sha256Hex(`${row.salt}:${norm}:${code}`), row.code_hash);
  if (!matches) {
    if (counted.attempts >= CODE_MAX_ATTEMPTS) {
      await env.DB.prepare("UPDATE login_codes SET used_at = ? WHERE id = ?").bind(now, row.id).run();
      await logSignIn(env, address, "refused", p.appVersion);
      await alertWrongCodes(env, address);
      return json({ error: "Too many wrong codes. Ask for a new one." }, 401);
    }
    return json({ error: `That code is not right. ${CODE_MAX_ATTEMPTS - counted.attempts} tries left.` }, 401);
  }
  // An account that asks for both: the emailed code stays unused until the app's code is right.
  // A missing or wrong app code has already used up one of the emailed code's tries.
  if (await needsBoth(env, address)) {
    const totp = String(p.totp ?? "").replace(/\s+/g, "");
    if (!totp) return json({ error: "Enter the 6-digit code from your authenticator app", needTotp: true }, 401);
    if (!(await useCode(env, address, totp))) {
      if (counted.attempts >= CODE_MAX_ATTEMPTS) {
        await env.DB.prepare("UPDATE login_codes SET used_at = ? WHERE id = ?").bind(now, row.id).run();
        await logSignIn(env, address, "refused", p.appVersion);
        await alertWrongCodes(env, address);
        return json({ error: "Too many wrong codes. Ask for a new one." }, 401);
      }
      return json({ error: `That authenticator code is not right, or was already used. ${CODE_MAX_ATTEMPTS - counted.attempts} tries left.`, needTotp: true }, 401);
    }
  }
  const used = await env.DB.prepare("UPDATE login_codes SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, row.id).run();
  if (!used.meta.changes) return json({ error: "That code was already used. Ask for a new one." }, 401);
  return startSession(env, address, p.appVersion, p.web === true, request, "code");
}

/** Said to the person and their admins when a sign-in code is guessed wrong until it is spent. */
function alertWrongCodes(env: Env, address: string): Promise<void> {
  const work = alertSecurity(env, { email: address, title: `Several wrong sign-in codes for ${address}`, body: "Someone entered the wrong code until it was used up. If this was not you, tell an admin." });
  if (env.defer) {
    env.defer(work);
    return Promise.resolve();
  }
  return work;
}

/** Wrong authenticator codes allowed per address in TOTP_WINDOW_MINUTES, before it has to wait. */
const TOTP_MAX_FAILS = 5;
const TOTP_WINDOW_MINUTES = 15;

/**
 * POST /auth/totp {email, code, appVersion}: sign in with the authenticator app's code alone, as
 * an alternative to the emailed code. Only for people who have turned the app on; the answer is
 * the same for a wrong code and for no app, so it does not say who has one.
 */
export async function totpSignIn(request: Request, env: Env): Promise<Response> {
  const p = await body(request);
  const email = cleanEmailInput(p.email);
  const code = String(p.code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) throw new InvoiceError("Enter the 6-digit code from your authenticator app");
  const address = await approvedAddress(env, email);
  if (!address) {
    await logSignIn(env, email, "refused", p.appVersion);
    return json({ error: NOT_APPROVED }, 403);
  }
  const norm = normaliseEmail(address);
  const now = Date.now();
  const since = new Date(now - TOTP_WINDOW_MINUTES * 60_000).toISOString();
  // Count the try before checking it, in one statement, so parallel guesses share the limit.
  const attempt = crypto.randomUUID();
  const counted = await env.DB.prepare(
    "INSERT INTO totp_attempts (id, email_norm, at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM totp_attempts WHERE email_norm = ?2 AND at > ?4) < ?5",
  )
    .bind(attempt, norm, new Date(now).toISOString(), since, TOTP_MAX_FAILS)
    .run();
  if (!counted.meta.changes) return json({ error: `Too many wrong codes. Wait ${TOTP_WINDOW_MINUTES} minutes, or use an emailed code.` }, 429);
  if (!(await hasSecondFactor(env, address)) || !(await useCode(env, address, code))) {
    await logSignIn(env, address, "refused", p.appVersion);
    return json({ error: "That code is not right, or this account has no authenticator app. You can use an emailed code instead." }, 401);
  }
  await env.DB.prepare("DELETE FROM totp_attempts WHERE email_norm = ?").bind(norm).run();
  // Said only after a right code, so it tells a stranger nothing.
  if (await needsBoth(env, address)) return json({ error: "This account asks for both. Use an emailed code, then your authenticator app." }, 401);
  return startSession(env, address, p.appVersion, p.web === true, request, "totp");
}

function isLocal(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

/** POST /auth/dev {email} — local development only. */
export async function devSignIn(request: Request, env: Env): Promise<Response> {
  if (env.DEV_AUTH !== "1" || !isLocal(request)) return json({ error: "Not found" }, 404);
  const p = await body(request);
  const email = cleanEmailInput(p.email);
  const address = await approvedAddress(env, email);
  if (!address) {
    await logSignIn(env, email, "refused", p.appVersion);
    return json({ error: NOT_APPROVED }, 403);
  }
  return startSession(env, address, p.appVersion, p.web === true, request, "dev");
}

function bearer(request: Request): string | null {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("Authorization") || "");
  return m ? m[1] : null;
}

/**
 * The hash of the session token the request carries, from a Bearer token (desktop) or the
 * session cookie (web); null when there is none, or a cookie arrives from another site's page.
 */
export async function sessionHash(request: Request): Promise<string | null> {
  let token = bearer(request);
  if (!token) {
    token = cookieToken(request);
    if (token && !["GET", "HEAD"].includes(request.method)) {
      const origin = request.headers.get("Origin");
      if (origin && origin !== new URL(request.url).origin) return null;
    }
  }
  return token ? sha256Hex(token) : null;
}

/**
 * The signed-in person, from a Bearer token (desktop) or the session cookie (web).
 * A cookie may only change data when the request comes from the app's own page, so another
 * site cannot use it (SameSite=Strict already blocks that in browsers; this is a second lock).
 */
export async function sessionOf(request: Request, env: Env): Promise<Session | null> {
  const hash = await sessionHash(request);
  if (!hash) return null;
  const row = await env.DB.prepare("SELECT email, expires_at, last_seen_at FROM sessions WHERE token_hash = ?")
    .bind(hash)
    .first<{ email: string; expires_at: string; last_seen_at: string | null }>();
  if (!row || row.expires_at <= new Date().toISOString()) return null;
  // Removing someone from the list ends their access at once.
  if (!(await approvedAddress(env, row.email))) return null;
  // A role that must use a passkey is signed out sooner when the session sits unused.
  if (await idleLapsed(env, normaliseEmail(row.email), row.last_seen_at)) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
    return null;
  }
  // When it was last used, at most every five minutes, so the list of sessions is honest.
  const now = Date.now();
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > 300_000) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").bind(new Date(now).toISOString(), hash).run();
  }
  return { email: row.email, id: hash.slice(0, 16), expiresAt: row.expires_at };
}

export async function signOut(request: Request, env: Env): Promise<Response> {
  const token = bearer(request) || cookieToken(request);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  return json({ signedOut: true }, 200, cookieToken(request) ? { "Set-Cookie": sessionCookie("", 0) } : {});
}

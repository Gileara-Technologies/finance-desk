// Passkeys: sign in with the device's fingerprint, face or PIN. A passkey belongs to one person
// and one website (centra.gileara.org): it is added from Profile while signed in, and used on the
// sign-in page instead of the emailed code. The device checks the person (user verification), so
// a passkey also stands in for the authenticator app. Only the public key is kept here.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
} from "@simplewebauthn/server";
import type { Env } from "./env";
import { nowIso } from "./http";
import { allow } from "./ratelimit";

const CHALLENGE_MINUTES = 5;

const DEFAULT_APP_URL = "https://centra.gileara.org";

function isDevLocalOrigin(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && u.origin === raw) {
      return u;
    }
  } catch {
    /* ignore malformed Origin */
  }
  return null;
}

/** The website a passkey belongs to, pinned to APP_URL (with localhost allowed only in DEV_AUTH). */
function relyingParty(env: Env, request: Request): { rpID: string; origin: string } {
  const appUrl = new URL(env.APP_URL || DEFAULT_APP_URL);
  if (env.DEV_AUTH === "1") {
    const reqOrigin = request.headers.get("Origin");
    const local = reqOrigin ? isDevLocalOrigin(reqOrigin) : null;
    if (local) return { rpID: local.hostname, origin: local.origin };
  }
  return { rpID: appUrl.hostname, origin: appUrl.origin };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function keepChallenge(env: Env, kind: "register" | "login", challenge: string, emailNorm: string | null): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM passkey_challenges WHERE expires_at < ?").bind(now.toISOString()),
    env.DB.prepare("INSERT INTO passkey_challenges (id, email_norm, kind, challenge, expires_at) VALUES (?, ?, ?, ?, ?)").bind(id, emailNorm, kind, challenge, new Date(now.getTime() + CHALLENGE_MINUTES * 60_000).toISOString()),
  ]);
  return id;
}

/** Take a challenge once: it is deleted as it is read. */
async function takeChallenge(env: Env, id: string, kind: "register" | "login"): Promise<{ challenge: string; email_norm: string | null } | null> {
  const row = await env.DB.prepare("DELETE FROM passkey_challenges WHERE id = ? AND kind = ? AND expires_at > ? RETURNING challenge, email_norm").bind(String(id || ""), kind, nowIso()).first<{ challenge: string; email_norm: string | null }>();
  return row ?? null;
}

export async function listPasskeys(env: Env, email: string) {
  const { results } = await env.DB.prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE email_norm = ? ORDER BY created_at").bind(normaliseEmail(email)).all<{ id: string; name: string; created_at: string; last_used_at: string | null }>();
  return { passkeys: results.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at })) };
}

/** Step 1 of adding a passkey: what the browser needs to make one. */
export async function registrationOptions(env: Env, request: Request, email: string) {
  const norm = normaliseEmail(email);
  const { rpID } = relyingParty(env, request);
  const existing = await env.DB.prepare("SELECT id, transports FROM passkeys WHERE email_norm = ?").bind(norm).all<{ id: string; transports: string }>();
  if (existing.results.length >= 10) throw new InvoiceError("You have 10 passkeys already. Remove one you no longer use first.", 409);
  const name = await env.DB.prepare("SELECT name FROM users WHERE email_norm = ?").bind(norm).first<{ name: string }>();
  const options = await generateRegistrationOptions({
    rpName: "Centra",
    rpID,
    userName: email,
    userDisplayName: name?.name || email,
    userID: new TextEncoder().encode(norm),
    attestationType: "none",
    excludeCredentials: existing.results.map((c) => ({ id: c.id, transports: (c.transports ? c.transports.split(",") : undefined) as AuthenticatorTransportFuture[] | undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const challengeId = await keepChallenge(env, "register", options.challenge, norm);
  return { options, challengeId };
}

/** Step 2: check what the browser made and keep its public key. */
export async function registerPasskey(env: Env, request: Request, email: string, body: Record<string, unknown>) {
  const norm = normaliseEmail(email);
  const saved = await takeChallenge(env, String(body.challengeId || ""), "register");
  if (!saved || saved.email_norm !== norm) throw new InvoiceError("That took too long. Try adding the passkey again.", 400);
  const { rpID, origin } = relyingParty(env, request);
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response: body.response as Parameters<typeof verifyRegistrationResponse>[0]["response"],
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (e) {
    console.error("passkey registration verification failed", e);
    throw new InvoiceError("Passkey registration failed. Please try again.", 400);
  }
  if (!verified.verified || !verified.registrationInfo) throw new InvoiceError("The passkey could not be checked. Try again.", 400);
  const cred = verified.registrationInfo.credential;
  const label = String(body.name || "").trim().slice(0, 60) || "Passkey";
  await env.DB.prepare("INSERT INTO passkeys (id, email_norm, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
    .bind(cred.id, norm, b64url(cred.publicKey), cred.counter, (cred.transports || []).join(","), label, nowIso())
    .run();
  return listPasskeys(env, email);
}

export async function removePasskey(env: Env, email: string, id: string) {
  const r = await env.DB.prepare("DELETE FROM passkeys WHERE id = ? AND email_norm = ?").bind(id, normaliseEmail(email)).run();
  if (!r.meta.changes) throw new InvoiceError("That passkey is not yours, or was already removed", 404);
  return listPasskeys(env, email);
}

function ipOf(request: Request) {
  return request.headers.get("CF-Connecting-IP") || "local";
}

/** Sign-in, step 1: a challenge for any passkey on this device (the device offers its own). */
export async function loginOptions(env: Env, request: Request) {
  if (!allow(`pk:${ipOf(request)}`, 30, 600_000)) throw new InvoiceError("Too many tries. Wait a few minutes.", 429);
  const { rpID } = relyingParty(env, request);
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: [] });
  const challengeId = await keepChallenge(env, "login", options.challenge, null);
  return { options, challengeId };
}

/**
 * Sign-in, step 2: check the device's answer. Returns the address to start a session for; the
 * caller checks it is still approved.
 */
export async function verifyLogin(env: Env, request: Request, body: Record<string, unknown>): Promise<string> {
  if (!allow(`pk:${ipOf(request)}`, 30, 600_000)) throw new InvoiceError("Too many tries. Wait a few minutes.", 429);
  const saved = await takeChallenge(env, String(body.challengeId || ""), "login");
  if (!saved) throw new InvoiceError("That took too long. Try the passkey again.", 400);
  const response = body.response as Parameters<typeof verifyAuthenticationResponse>[0]["response"];
  const credId = String((response as { id?: string } | undefined)?.id || "");
  const row = await env.DB.prepare("SELECT p.id, p.email_norm, p.public_key, p.counter, p.transports, u.email FROM passkeys p JOIN users u ON u.email_norm = p.email_norm WHERE p.id = ?").bind(credId).first<{ id: string; email_norm: string; public_key: string; counter: number; transports: string; email: string }>();
  if (!row) throw new InvoiceError("Centra does not know this passkey. Sign in with the emailed code, then add it again under Profile.", 401);
  const { rpID, origin } = relyingParty(env, request);
  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: row.id, publicKey: fromB64url(row.public_key), counter: row.counter, transports: (row.transports ? row.transports.split(",") : undefined) as AuthenticatorTransportFuture[] | undefined },
    });
  } catch (e) {
    console.error("passkey authentication verification failed", e);
    throw new InvoiceError("Passkey sign-in failed. Please try again.", 401);
  }
  if (!verified.verified) throw new InvoiceError("The passkey could not be checked. Try again or use the emailed code.", 401);
  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(verified.authenticationInfo.newCounter, nowIso(), row.id).run();
  return row.email;
}

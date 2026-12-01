// A second sign-in factor: an authenticator app (Google Authenticator, Microsoft Authenticator,
// 1Password and others), using time-based codes (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds).
//
// - Turning it on: Centra makes a secret, the person adds it to their app (scan the link or type
//   the key), and confirms with a code. Until confirmed, sign-in is unchanged.
// - Once on, signing in needs the emailed code and then a code from the app. A wrong app code
//   uses up one of the emailed code's five tries, so guessing is no easier than before.
// - A code works once (the last time step used is kept), and the one before or after is accepted
//   for clocks that are a little out.
// - Lost phone: an admin of a unit the person belongs to can remove it, and they set it up again.
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { atLeast, type Role } from "./units";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP = 30;
const WINDOW = 1;

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function unbase32(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** The 6-digit code for a secret at a time step. */
export async function codeAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", unbase32(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = new Uint8Array(8);
  let n = step;
  for (let i = 7; i >= 0; i--) {
    counter[i] = n & 255;
    n = Math.floor(n / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = mac[mac.length - 1] & 15;
  const bin = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

/** The time step a code matches (within the window), or null. */
export async function matchStep(secret: string, code: string, now = Date.now()): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / STEP);
  for (let d = -WINDOW; d <= WINDOW; d++) if ((await codeAt(secret, current + d)) === code) return current + d;
  return null;
}

interface FactorRow {
  email_norm: string;
  secret: string;
  confirmed_at: string | null;
  last_step: number;
}

async function factorOf(env: Env, email: string): Promise<FactorRow | null> {
  return env.DB.prepare("SELECT email_norm, secret, confirmed_at, last_step FROM totp_factors WHERE email_norm = ?").bind(normaliseEmail(email)).first<FactorRow>();
}

/** True when the person has an authenticator app turned on. */
export async function hasSecondFactor(env: Env, email: string): Promise<boolean> {
  return Boolean((await factorOf(env, email))?.confirmed_at);
}

/** Check a code and use it up. False for a wrong, old or already used code. */
export async function useCode(env: Env, email: string, code: string): Promise<boolean> {
  const f = await factorOf(env, email);
  if (!f) return false;
  const step = await matchStep(f.secret, code.replace(/\s+/g, ""));
  if (step === null || step <= f.last_step) return false;
  const r = await env.DB.prepare("UPDATE totp_factors SET last_step = ? WHERE email_norm = ? AND last_step < ?").bind(step, f.email_norm, step).run();
  return Boolean(r.meta.changes);
}

export async function factorState(env: Env, email: string) {
  const f = await factorOf(env, email);
  return { enabled: Boolean(f?.confirmed_at), since: f?.confirmed_at || null, pending: Boolean(f && !f.confirmed_at) };
}

/** Start setting it up: a new secret, and the link authenticator apps understand. */
export async function startFactor(env: Env, email: string) {
  const f = await factorOf(env, email);
  if (f?.confirmed_at) throw new InvoiceError("An authenticator app is already on. Remove it first to set up a new one.", 409);
  const secret = base32(crypto.getRandomValues(new Uint8Array(20)));
  await env.DB.prepare("INSERT INTO totp_factors (email_norm, secret, created_at) VALUES (?, ?, ?) ON CONFLICT (email_norm) DO UPDATE SET secret = excluded.secret, created_at = excluded.created_at, last_step = 0, confirmed_at = NULL")
    .bind(normaliseEmail(email), secret, nowIso())
    .run();
  const label = encodeURIComponent(`Centra:${email}`);
  return {
    secret: secret.replace(/(.{4})/g, "$1 ").trim(),
    uri: `otpauth://totp/${label}?secret=${secret}&issuer=Centra&algorithm=SHA1&digits=6&period=${STEP}`,
  };
}

export async function confirmFactor(env: Env, email: string, code: unknown) {
  const f = await factorOf(env, email);
  if (!f) throw new InvoiceError("Start setting up the authenticator app first", 409);
  if (f.confirmed_at) throw new InvoiceError("It is already on", 409);
  if (!(await useCode(env, email, String(code ?? "")))) throw new InvoiceError("That code is not right. Check the app shows Centra with your email, and type the code it shows now.");
  await env.DB.prepare("UPDATE totp_factors SET confirmed_at = ? WHERE email_norm = ?").bind(nowIso(), f.email_norm).run();
  return factorState(env, email);
}

export async function removeOwnFactor(env: Env, email: string, code: unknown) {
  const f = await factorOf(env, email);
  if (!f) return factorState(env, email);
  if (f.confirmed_at && !(await useCode(env, email, String(code ?? "")))) throw new InvoiceError("Type the code from your authenticator app to remove it");
  await env.DB.prepare("DELETE FROM totp_factors WHERE email_norm = ?").bind(f.email_norm).run();
  return factorState(env, email);
}

/** An admin removes someone's app (a lost phone). Only for people on a unit they administer. */
export async function removeFactorFor(env: Env, access: Map<string, Role>, caller: string, target: string) {
  const norm = normaliseEmail(target);
  if (!norm) throw new InvoiceError("Choose the person");
  if (norm === normaliseEmail(caller)) throw new InvoiceError("Remove your own from Profile, with a code from the app", 409);
  const { results } = await env.DB.prepare("SELECT entity_id FROM memberships WHERE email_norm = ?").bind(norm).all<{ entity_id: string }>();
  if (!results.some((m) => atLeast(access.get(m.entity_id), "admin"))) throw new InvoiceError("You can only do this for people on a unit you administer", 403);
  const r = await env.DB.prepare("DELETE FROM totp_factors WHERE email_norm = ?").bind(norm).run();
  return { removed: Boolean(r.meta.changes) };
}

/** Who has it on, for the People page. */
export async function factorsOf(env: Env, emails: string[]): Promise<Set<string>> {
  const norms = [...new Set(emails.map((e) => normaliseEmail(e)))];
  if (!norms.length) return new Set();
  const { results } = await env.DB.prepare(`SELECT email_norm FROM totp_factors WHERE confirmed_at IS NOT NULL AND email_norm IN (${norms.map(() => "?").join(",")})`).bind(...norms).all<{ email_norm: string }>();
  return new Set(results.map((r) => r.email_norm));
}

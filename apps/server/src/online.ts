// Paying invoices online through Paystack (card and mobile money).
//
// - Finance makes a payment link for an issued invoice and sends it to the client however they
//   like. The link opens a public page with the invoice number, the amount due and a Pay button.
//   Only a hash of the link's token is stored. Making a new link retires the old one.
// - Paying starts a Paystack transaction for the balance due, with our own reference.
// - Paystack tells us when it is paid (a signed webhook), and the page asks again when the client
//   comes back. Either way the payment is recorded once, as a receipt on the invoice, guarded so
//   it never takes the invoice past its total. A payment that cannot be recorded (the invoice was
//   paid another way or voided meanwhile) is kept as "refused" and finance is told to refund it.
// - Each legal company can have its own Paystack account: PAYSTACK_SECRET_KEY_<COMPANY ID>
//   (e.g. PAYSTACK_SECRET_KEY_GILEARA), falling back to PAYSTACK_SECRET_KEY.
import { Dec, InvoiceError, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { appUrl } from "./mail";
import { notify, peopleWithRoles } from "./notify";
import { fromPesewas, insertReceipt, resync, toPesewas } from "./receipts";
import type { Tree } from "./units";
import { logActivity } from "./activity";

const PAYSTACK = "https://api.paystack.co";

function keyName(unitId: string): string {
  return `PAYSTACK_SECRET_KEY_${unitId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** The Paystack secret for a unit's legal company, or null when online payment is not set up. */
export function secretFor(env: Env, tree: Tree, unitId: string): string | null {
  const legal = tree.legalUnit(unitId);
  const own = (env as unknown as Record<string, unknown>)[keyName(legal.id)];
  return typeof own === "string" && own ? own : env.PAYSTACK_SECRET_KEY || null;
}

function allSecrets(env: Env): string[] {
  return Object.entries(env as unknown as Record<string, unknown>)
    .filter(([k, v]) => k.startsWith("PAYSTACK_SECRET_KEY") && typeof v === "string" && v)
    .map(([, v]) => v as string);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 24): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface InvoiceRow {
  id: string;
  entity_id: string;
  number: string | null;
  status: string;
  data: string;
}

async function invoiceRow(env: Env, id: string): Promise<InvoiceRow | null> {
  return env.DB.prepare("SELECT id, entity_id, number, status, data FROM invoices WHERE id = ?").bind(id).first<InvoiceRow>();
}

async function received(env: Env, invoiceId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas), 0) AS t FROM receipts WHERE invoice_id = ? AND reversed_at IS NULL").bind(invoiceId).first<{ t: number }>();
  return Number(row?.t || 0);
}

function grossOf(row: InvoiceRow): number {
  return toPesewas(String(JSON.parse(row.data).totals?.gross || "0"));
}

/** Make (or remake) the payment link for an issued invoice on this unit. */
export async function createLink(env: Env, tree: Tree, unitId: string, invoiceId: string, by: string) {
  const row = await invoiceRow(env, invoiceId);
  if (!row || row.entity_id !== unitId) throw new InvoiceError("No such invoice", 404);
  if (row.status !== "issued") throw new InvoiceError(row.status === "paid" ? "This invoice is already paid" : "Only an issued invoice can be paid online", 409);
  if (!secretFor(env, tree, unitId)) throw new InvoiceError("Online payment is not set up for this company yet. Ask the administrator to add its Paystack key.", 503);
  const token = randomToken();
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare("UPDATE payment_links SET revoked_at = ?, revoked_by = ? WHERE invoice_id = ? AND revoked_at IS NULL").bind(now, by, invoiceId),
    env.DB.prepare("INSERT INTO payment_links (token_hash, entity_id, invoice_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)").bind(await sha256(token), unitId, invoiceId, by, now),
  ]);
  return { url: `${appUrl(env)}/pay.html?t=${token}`, number: row.number };
}

export async function revokeLinks(env: Env, unitId: string, invoiceId: string, by: string) {
  const r = await env.DB.prepare("UPDATE payment_links SET revoked_at = ?, revoked_by = ? WHERE invoice_id = ? AND entity_id = ? AND revoked_at IS NULL").bind(nowIso(), by, invoiceId, unitId).run();
  return { revoked: r.meta.changes || 0 };
}

export async function linkState(env: Env, invoiceId: string) {
  const row = await env.DB.prepare("SELECT created_at, created_by FROM payment_links WHERE invoice_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1").bind(invoiceId).first<{ created_at: string; created_by: string }>();
  const { results } = await env.DB.prepare("SELECT reference, amount_pesewas, status, channel, created_at, settled_at, note FROM payment_attempts WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 20")
    .bind(invoiceId)
    .all<{ reference: string; amount_pesewas: number; status: string; channel: string; created_at: string; settled_at: string | null; note: string }>();
  return {
    active: Boolean(row),
    createdAt: row?.created_at || null,
    attempts: results.map((a) => ({ reference: a.reference, amount: fromPesewas(a.amount_pesewas), status: a.status, channel: a.channel, at: a.settled_at || a.created_at, note: a.note })),
  };
}

async function linkOf(env: Env, token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new InvoiceError("This payment link is not valid", 404);
  const hash = await sha256(token);
  const link = await env.DB.prepare("SELECT token_hash, entity_id, invoice_id, revoked_at FROM payment_links WHERE token_hash = ?").bind(hash).first<{ token_hash: string; entity_id: string; invoice_id: string; revoked_at: string | null }>();
  if (!link || link.revoked_at) throw new InvoiceError("This payment link has been replaced or withdrawn. Ask for a new one.", 404);
  const row = await invoiceRow(env, link.invoice_id);
  if (!row) throw new InvoiceError("This payment link is not valid", 404);
  return { link, row };
}

/** What the public page shows. No TIN, address, line items or anything beyond what is due. */
export async function publicView(env: Env, tree: Tree, token: string) {
  const { row } = await linkOf(env, token);
  const data = JSON.parse(row.data);
  const balance = grossOf(row) - (await received(env, row.id));
  const legal = tree.legalUnit(row.entity_id);
  const unit = tree.get(row.entity_id);
  return {
    company: legal.legalName || legal.name,
    brand: unit.name,
    unitId: unit.id,
    number: row.number,
    client: data.client?.name || "",
    issuedOn: data.issuedOn || null,
    dueDate: data.dueDate || null,
    total: fromPesewas(grossOf(row)),
    balance: fromPesewas(Math.max(0, balance)),
    status: row.status === "void" ? "void" : balance <= 0 || row.status === "paid" ? "paid" : "due",
    online: Boolean(secretFor(env, tree, row.entity_id)),
  };
}

async function paystack(env: Env, secret: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${env.PAYSTACK_API_URL || PAYSTACK}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: Record<string, unknown> };
  if (!res.ok || !body.status) {
    console.error("paystack", path, res.status, body.message);
    throw new InvoiceError("The payment service did not answer. Try again in a minute.", 502);
  }
  return body.data || {};
}

/** Start paying the balance due. Returns Paystack's checkout address for the page to open. */
export async function startPayment(env: Env, tree: Tree, token: string, body: Record<string, unknown>) {
  const { link, row } = await linkOf(env, token);
  const email = String(body.email || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) throw new InvoiceError("Enter an email address for the receipt");
  if (row.status !== "issued") throw new InvoiceError(row.status === "paid" ? "This invoice is already paid. Thank you." : "This invoice can no longer be paid online", 409);
  const balance = grossOf(row) - (await received(env, row.id));
  if (balance <= 0) throw new InvoiceError("This invoice is already paid. Thank you.", 409);
  const secret = secretFor(env, tree, row.entity_id);
  if (!secret) throw new InvoiceError("Online payment is not available for this invoice. Pay by bank transfer or mobile money as shown on the invoice.", 503);
  const reference = `CN-${(row.number || "INV").replace(/[^A-Za-z0-9]/g, "")}-${randomToken(6)}`;
  await env.DB.prepare("INSERT INTO payment_attempts (reference, token_hash, entity_id, invoice_id, amount_pesewas, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(reference, link.token_hash, row.entity_id, row.id, balance, email, nowIso())
    .run();
  const data = await paystack(env, secret, "/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email,
      amount: balance,
      currency: "GHS",
      reference,
      channels: ["card", "mobile_money"],
      callback_url: `${appUrl(env)}/pay.html?t=${token}&ref=${encodeURIComponent(reference)}`,
      metadata: { invoice: row.number, custom_fields: [{ display_name: "Invoice", variable_name: "invoice", value: row.number }] },
    }),
  });
  return { url: String(data.authorization_url || ""), reference };
}

interface Charge {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  channel?: string;
  paid_at?: string;
}

/** Record a successful Paystack charge once. Safe to call again for the same reference. */
export async function settle(env: Env, tree: Tree, charge: Charge): Promise<{ status: string }> {
  const attempt = await env.DB.prepare("SELECT reference, entity_id, invoice_id, amount_pesewas, status FROM payment_attempts WHERE reference = ?").bind(charge.reference).first<{
    reference: string;
    entity_id: string;
    invoice_id: string;
    amount_pesewas: number;
    status: string;
  }>();
  if (!attempt) return { status: "unknown" };
  if (attempt.status !== "pending") return { status: attempt.status };
  if (charge.status !== "success") {
    if (charge.status === "failed" || charge.status === "abandoned") {
      await env.DB.prepare("UPDATE payment_attempts SET status = 'failed', note = ?, settled_at = ? WHERE reference = ? AND status = 'pending'").bind(charge.status, nowIso(), attempt.reference).run();
      return { status: "failed" };
    }
    return { status: "pending" };
  }
  const row = await invoiceRow(env, attempt.invoice_id);
  const channel = String(charge.channel || "");
  const method = channel === "mobile_money" ? "momo" : channel === "card" ? "card" : "other";
  const paidOn = charge.paid_at ? new Date(charge.paid_at).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) : isoToday();
  const refuse = async (why: string) => {
    const r = await env.DB.prepare("UPDATE payment_attempts SET status = 'refused', channel = ?, note = ?, settled_at = ? WHERE reference = ? AND status = 'pending'").bind(channel, why, nowIso(), attempt.reference).run();
    if (r.meta.changes) {
      const finance = await peopleWithRoles(env, tree, attempt.entity_id, ["finance", "admin"]);
      await notify(env, finance, { unitId: attempt.entity_id, kind: "invoice", recordId: attempt.invoice_id, title: `An online payment on ${row?.number || "an invoice"} could not be recorded`, body: `${why} Refund it in Paystack (reference ${attempt.reference}).`, link: "index.html" });
    }
    return { status: "refused" };
  };
  if (charge.currency !== "GHS" || charge.amount !== attempt.amount_pesewas) return refuse("The amount paid does not match the amount asked for.");
  if (!row) return refuse("The invoice no longer exists.");
  const gross = grossOf(row);
  const receiptId = crypto.randomUUID();
  const [ins] = await env.DB.batch([
    insertReceipt(env, row.entity_id, row.id, gross, { receivedOn: paidOn, amount: Dec.parse(fromPesewas(charge.amount)) as Dec, method: method as "momo" | "card" | "other", reference: attempt.reference, note: "Paid online (Paystack)" }, "Paystack", receiptId),
    resync(env, row.entity_id, row.id, gross),
  ]);
  if (!ins.meta.changes) return refuse("The invoice was already paid, or voided, before this payment arrived.");
  await env.DB.prepare("UPDATE payment_attempts SET status = 'paid', channel = ?, receipt_id = ?, settled_at = ? WHERE reference = ?").bind(channel, receiptId, nowIso(), attempt.reference).run();
  await logActivity(env, { unitId: row.entity_id, kind: "invoice", recordId: row.id, action: "payment", summary: `Received a payment online on ${row.number} (${method === "momo" ? "mobile money" : method})`, actor: "Paystack" });
  const finance = await peopleWithRoles(env, tree, row.entity_id, ["finance", "admin"]);
  const full = (await received(env, row.id)) >= gross;
  await notify(env, finance, { unitId: row.entity_id, kind: "invoice", recordId: row.id, title: `${row.number} was paid online${full ? " in full" : ""}`, body: "The payment is recorded on the invoice.", link: "index.html" });
  return { status: "paid" };
}

/** The client came back from Paystack: ask Paystack how it went and record it if paid. */
export async function verifyPayment(env: Env, tree: Tree, token: string, reference: string) {
  const { row } = await linkOf(env, token);
  const attempt = await env.DB.prepare("SELECT reference, status FROM payment_attempts WHERE reference = ? AND invoice_id = ?").bind(reference, row.id).first<{ reference: string; status: string }>();
  if (!attempt) throw new InvoiceError("That payment was not started from this link", 404);
  if (attempt.status !== "pending") return { status: attempt.status, view: await publicView(env, tree, token) };
  const secret = secretFor(env, tree, row.entity_id);
  if (!secret) throw new InvoiceError("Online payment is not available", 503);
  const data = await paystack(env, secret, `/transaction/verify/${encodeURIComponent(reference)}`);
  const result = await settle(env, tree, { reference, status: String(data.status || ""), amount: Number(data.amount || 0), currency: String(data.currency || ""), channel: String(data.channel || ""), paid_at: String(data.paid_at || "") });
  return { status: result.status, view: await publicView(env, tree, token) };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmac512(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Paystack's webhook. Answers 200 quickly for anything signed; 401 for anything not. */
export async function paystackWebhook(request: Request, env: Env, tree: Tree): Promise<Response> {
  const raw = await request.text();
  if (raw.length > 200_000) return new Response("Too large", { status: 413 });
  const signature = request.headers.get("x-paystack-signature") || "";
  const secrets = allSecrets(env);
  let signed = false;
  for (const s of secrets) if (timingSafeEqual(await hmac512(s, raw), signature)) signed = true;
  if (!signed) return new Response("Not signed", { status: 401 });
  const event = JSON.parse(raw) as { event?: string; data?: Record<string, unknown> };
  if (event.event === "charge.success" && event.data) {
    const d = event.data;
    await settle(env, tree, { reference: String(d.reference || ""), status: String(d.status || ""), amount: Number(d.amount || 0), currency: String(d.currency || ""), channel: String(d.channel || ""), paid_at: String(d.paid_at || "") });
  }
  return new Response("ok", { status: 200 });
}


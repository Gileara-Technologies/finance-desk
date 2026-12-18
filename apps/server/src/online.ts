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
import { dispatchIntegrationEvent } from "./integrations";
import { appUrl } from "./mail";
import { notify, peopleWithRoles } from "./notify";
import { settleTransfer } from "./payruns";
import { fromPesewas, insertReceipt, resync, reverseReceipt, settledPesewas, toPesewas } from "./receipts";
import type { Tree } from "./units";
import { logActivity } from "./activity";

const PAYSTACK = "https://api.paystack.co";

function keyName(unitId: string): string {
  return `PAYSTACK_SECRET_KEY_${unitId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** The Paystack secret for a unit's legal company, or null when online payment is not set up. */
export function secretFor(env: Env, tree: Tree, unitId: string): string | null {
  const legal = tree.legalUnit(unitId);
  const vars = env as unknown as Record<string, unknown>;
  const own = vars[keyName(legal.id)];
  if (typeof own === "string" && own) return own;
  if (env.PAYSTACK_SECRET_KEY) return env.PAYSTACK_SECRET_KEY;
  // A demo company (id starts with "demo-") borrows Gileara's key, and only when that key is a test key.
  const shared = vars[keyName("gileara")];
  return legal.id.startsWith("demo-") && typeof shared === "string" && shared.startsWith("sk_test_") ? shared : null;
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

/** Received plus credit notes applied: what the client no longer owes. */
async function received(env: Env, invoiceId: string): Promise<number> {
  return settledPesewas(env, invoiceId);
}

function grossOf(row: InvoiceRow): number {
  return toPesewas(String(JSON.parse(row.data).totals?.gross || "0"));
}

/** Paystack takes cedis: a foreign-currency invoice is paid by bank transfer instead. */
function requireCedis(row: InvoiceRow) {
  const c = JSON.parse(row.data).currency;
  if (c && c !== "GHS") throw new InvoiceError(`This invoice is in ${c}. Pay online takes cedis only: the client pays it by bank transfer.`, 409);
}

/** Make (or remake) the payment link for an issued invoice on this unit. */
export async function createLink(env: Env, tree: Tree, unitId: string, invoiceId: string, by: string) {
  const row = await invoiceRow(env, invoiceId);
  if (!row || row.entity_id !== unitId) throw new InvoiceError("No such invoice", 404);
  if (row.status !== "issued") throw new InvoiceError(row.status === "paid" ? "This invoice is already paid" : "Only an issued invoice can be paid online", 409);
  requireCedis(row);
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
      // Card, mobile money, and bank transfer or USSD where the account has them turned on.
      channels: ["card", "mobile_money", "bank_transfer", "ussd", "bank"],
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
  /** Paystack's fee, in pesewas. The bank receives the amount less this. */
  fees?: number;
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
      await notify(env, finance, { unitId: attempt.entity_id, kind: "invoice", recordId: attempt.invoice_id, title: `An online payment on ${row?.number || "an invoice"} could not be recorded`, body: `${why} Refund it in Paystack (reference ${attempt.reference}).`, link: "/next/finance/invoices" });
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
  await env.DB.prepare("UPDATE payment_attempts SET status = 'paid', channel = ?, receipt_id = ?, fee_pesewas = ?, settled_at = ? WHERE reference = ?").bind(channel, receiptId, Math.max(0, Math.round(Number(charge.fees || 0))), nowIso(), attempt.reference).run();
  await logActivity(env, { unitId: row.entity_id, kind: "invoice", recordId: row.id, action: "payment", summary: `Received a payment online on ${row.number} (${method === "momo" ? "mobile money" : method})`, actor: "Paystack" });
  const finance = await peopleWithRoles(env, tree, row.entity_id, ["finance", "admin"]);
  const full = (await received(env, row.id)) >= gross;
  await notify(env, finance, { unitId: row.entity_id, kind: "invoice", recordId: row.id, title: `${row.number} was paid online${full ? " in full" : ""}`, body: "The payment is recorded on the invoice.", link: "/next/finance/invoices" });
  if (full) {
    const invData = JSON.parse(row.data) as { client?: { name?: string }; currency?: string };
    const companyName = tree.byId.get(row.entity_id)?.name ?? row.entity_id;
    const currency = invData.currency || "GHS";
    const clientName = invData.client?.name || "Client";
    await dispatchIntegrationEvent(env, {
      entityId: row.entity_id,
      event: "invoice.paid",
      title: `Invoice ${row.number} paid online`,
      description: `Online payment (${method === "momo" ? "Mobile Money" : method}) settled **${row.number}** for **${clientName}**.`,
      fields: [
        { name: "Invoice #", value: String(row.number || row.id), inline: true },
        { name: "Client", value: clientName, inline: true },
        { name: "Amount", value: `${currency} ${fromPesewas(charge.amount)}`, inline: true },
        { name: "Company", value: companyName, inline: true },
        { name: "Channel", value: method === "momo" ? "Mobile Money (Paystack)" : `${method} (Paystack)`, inline: true },
      ],
      url: "/next/finance/invoices",
    });
  }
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
  const result = await settle(env, tree, { reference, status: String(data.status || ""), amount: Number(data.amount || 0), currency: String(data.currency || ""), channel: String(data.channel || ""), paid_at: String(data.paid_at || ""), fees: Number(data.fees || 0) });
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
    await settle(env, tree, { reference: String(d.reference || ""), status: String(d.status || ""), amount: Number(d.amount || 0), currency: String(d.currency || ""), channel: String(d.channel || ""), paid_at: String(d.paid_at || ""), fees: Number(d.fees || 0) });
  }
  // Salary transfers started from a pay run.
  if ((event.event === "transfer.success" || event.event === "transfer.failed" || event.event === "transfer.reversed") && event.data) {
    await settleTransfer(env, tree, event.event, event.data);
  }
  // Refunds started from Centra: Paystack says when they are done, or if they failed.
  if ((event.event === "refund.processed" || event.event === "refund.failed" || event.event === "refund.pending") && event.data) {
    const d = event.data as { transaction_reference?: string; transaction?: { reference?: string }; status?: string };
    const ref = String(d.transaction_reference || d.transaction?.reference || "");
    const state = event.event === "refund.processed" ? "processed" : event.event === "refund.failed" ? "failed" : "pending";
    if (ref) await env.DB.prepare("UPDATE payment_attempts SET refund_status = ? WHERE reference = ? AND refund_status <> ''").bind(state, ref).run();
  }
  return new Response("ok", { status: 200 });
}



// ---- For finance: every online payment, refunds, and Paystack's payouts to the bank ----

/** Online payments on the unit's legal company: paid, failed, refused, refunded; with fees. */
export async function listOnlinePayments(env: Env, tree: Tree, unitId: string) {
  const legal = tree.legalUnit(unitId);
  const ids = [...tree.byId.values()].filter((u) => tree.legalUnit(u.id).id === legal.id).map((u) => u.id);
  const { results } = await env.DB.prepare(`SELECT a.reference, a.entity_id, a.invoice_id, a.amount_pesewas, a.fee_pesewas, a.email, a.status, a.channel, a.note, a.created_at, a.settled_at, a.refund_status, a.refund_reference, a.refunded_by, a.refunded_at, i.number AS invoice_number, json_extract(i.data, '$.client.name') AS client
    FROM payment_attempts a LEFT JOIN invoices i ON i.id = a.invoice_id WHERE a.entity_id IN (${ids.map(() => "?").join(",")}) AND a.status <> 'pending' ORDER BY COALESCE(a.settled_at, a.created_at) DESC LIMIT 300`)
    .bind(...ids)
    .all<Record<string, string | number | null>>();
  let gross = 0;
  let fees = 0;
  const payments = results.map((r) => {
    const amount = Number(r.amount_pesewas || 0);
    const fee = Number(r.fee_pesewas || 0);
    if (r.status === "paid" && !r.refund_status) {
      gross += amount;
      fees += fee;
    }
    return {
      reference: r.reference,
      unitId: r.entity_id,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      client: r.client || "",
      payer: r.email,
      amount: fromPesewas(amount),
      fee: fromPesewas(fee),
      net: fromPesewas(amount - fee),
      status: r.status,
      channel: r.channel,
      note: r.note,
      at: r.settled_at || r.created_at,
      refund: r.refund_status || "",
      refundedBy: r.refunded_by || "",
      refundedAt: r.refunded_at || "",
      canRefund: (r.status === "paid" || r.status === "refused") && !r.refund_status,
    };
  });
  return { enabled: Boolean(secretFor(env, tree, unitId)), company: legal.legalName || legal.name, payments, totals: { gross: fromPesewas(gross), fees: fromPesewas(fees), net: fromPesewas(gross - fees) } };
}

/**
 * Refund an online payment through Paystack, in full. A recorded payment's receipt is reversed, so
 * the invoice shows the balance as owed again. Finance only; the reason is kept with it.
 */
export async function refundPayment(env: Env, tree: Tree, unitId: string, reference: string, reason: unknown, by: string) {
  const why = String(reason || "").trim().slice(0, 300);
  if (!why) throw new InvoiceError("Say why the payment is being refunded");
  const legal = tree.legalUnit(unitId);
  const a = await env.DB.prepare("SELECT reference, entity_id, invoice_id, amount_pesewas, status, receipt_id, refund_status FROM payment_attempts WHERE reference = ?").bind(reference).first<{ reference: string; entity_id: string; invoice_id: string; amount_pesewas: number; status: string; receipt_id: string | null; refund_status: string }>();
  if (!a || tree.legalUnit(a.entity_id).id !== legal.id) throw new InvoiceError("No such online payment for this company", 404);
  if (a.refund_status) throw new InvoiceError("This payment is already being refunded", 409);
  if (a.status !== "paid" && a.status !== "refused") throw new InvoiceError("Only a payment that went through can be refunded", 409);
  const secret = secretFor(env, tree, a.entity_id);
  if (!secret) throw new InvoiceError("Online payment is not set up for this company", 503);
  // Claim it first, so two clicks cannot send two refunds.
  const claim = await env.DB.prepare("UPDATE payment_attempts SET refund_status = 'starting', refunded_by = ?, refunded_at = ? WHERE reference = ? AND refund_status = ''").bind(by, nowIso(), reference).run();
  if (!claim.meta.changes) throw new InvoiceError("This payment is already being refunded", 409);
  let data: Record<string, unknown>;
  try {
    data = await paystack(env, secret, "/refund", { method: "POST", body: JSON.stringify({ transaction: reference, merchant_note: why.slice(0, 200), customer_note: "Refund from the company you paid" }) });
  } catch (error) {
    await env.DB.prepare("UPDATE payment_attempts SET refund_status = '', refunded_by = NULL, refunded_at = NULL WHERE reference = ?").bind(reference).run();
    throw error;
  }
  await env.DB.prepare("UPDATE payment_attempts SET refund_status = ?, refund_reference = ? WHERE reference = ?").bind(String(data.status || "pending") === "processed" ? "processed" : "pending", String(data.id || ""), reference).run();
  if (a.status === "paid" && a.receipt_id) {
    const row = await invoiceRow(env, a.invoice_id);
    if (row) await reverseReceipt(env, row.entity_id, row.id, grossOf(row), a.receipt_id, `Refunded through Paystack: ${why}`, by).catch(() => undefined);
  }
  await logActivity(env, { unitId: a.entity_id, kind: "invoice", recordId: a.invoice_id, action: "refund", summary: `Refunded an online payment (${reference}): ${why}`, actor: by });
  return { reference, refund: "pending" };
}

/** Paystack's payouts to the company's bank, to match on the Bank page. */
export async function listSettlements(env: Env, tree: Tree, unitId: string) {
  const secret = secretFor(env, tree, unitId);
  if (!secret) return { enabled: false, settlements: [] };
  const res = await fetch(`${env.PAYSTACK_API_URL || PAYSTACK}/settlement?perPage=50`, { headers: { Authorization: `Bearer ${secret}` } }).catch(() => null);
  const body = res ? ((await res.json().catch(() => ({}))) as { status?: boolean; data?: Record<string, unknown>[] }) : {};
  if (!res || !res.ok || !body.status) return { enabled: true, settlements: [], error: "Paystack did not answer. Try again in a minute." };
  return {
    enabled: true,
    settlements: (body.data || []).map((s) => ({
      id: String(s.id || ""),
      status: String(s.status || ""),
      total: fromPesewas(Number(s.total_amount || 0)),
      fees: fromPesewas(Number(s.total_fees || 0)),
      net: fromPesewas(Number(s.effective_amount || s.settlement_amount || 0)),
      settledOn: String(s.settlement_date || s.settled_by || s.createdAt || "").slice(0, 10),
    })),
  };
}

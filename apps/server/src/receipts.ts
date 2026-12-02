// The receipts ledger. Each payment against an invoice is its own row with a date, amount,
// method and reference. A receipt is never deleted: a mistake is reversed, with a reason.
//
// The invoice keeps an `amountReceived` figure because the reports, the PDF and older copies
// of the app read it. It is always rewritten from the receipts in the same D1 batch as the
// change, so the two cannot disagree. When the receipts reach the amount payable the invoice
// becomes paid, dated by the last payment; reversing one makes it issued again.
import { Dec, InvoiceError, isoToday, money, normaliseEmail, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso, savedAt } from "./http";
import { namesFor } from "./people";

export const METHODS = ["bank", "momo", "cash", "cheque", "card", "other"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = {
  bank: "Bank transfer",
  momo: "Mobile money",
  cash: "Cash",
  cheque: "Cheque",
  card: "Card",
  other: "Other",
};

export interface Receipt {
  id: string;
  invoiceId: string;
  receivedOn: string;
  amount: string;
  /** Foreign-currency invoices: cedis for 1 unit on the day, and the cedis received. */
  rate: string | null;
  ghsAmount: string | null;
  method: Method;
  methodLabel: string;
  reference: string;
  note: string;
  recordedBy: string;
  recordedByName: string;
  createdAt: string;
  reversed: boolean;
  reversedAt: string | null;
  reversedBy: string | null;
  reversedByName: string;
  reversalReason: string;
}

interface ReceiptRow {
  id: string;
  invoice_id: string;
  received_on: string;
  amount_pesewas: number;
  method: Method;
  reference: string;
  note: string;
  recorded_by: string;
  created_at: string;
  reversed_at: string | null;
  reversed_by: string | null;
  reversal_reason: string;
  rate?: string | null;
  ghs_pesewas?: number | null;
}

/** "1234.50" → 123450. Amounts are already validated to two places. */
export function toPesewas(amount: string | Dec): number {
  const d = typeof amount === "string" ? Dec.parse(amount) ?? Dec.zero() : amount;
  return Number(d.round(2).v);
}

/** 123450 → "1234.50", exactly. */
export function fromPesewas(p: number): string {
  const neg = p < 0;
  const abs = Math.abs(Math.trunc(p));
  return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * The SQL that rewrites an invoice's amountReceived, amountCredited, status and paidOn from its
 * receipts and credit notes. Only the part of a credit note that reduced what the client owed
 * counts here; the part refunded to them does not.
 */
const RESYNC = `
WITH s AS (
  SELECT COALESCE(SUM(amount_pesewas), 0) AS t, MAX(received_on) AS last
  FROM receipts WHERE invoice_id = ?1 AND reversed_at IS NULL
), c AS (
  SELECT COALESCE(SUM(amount_pesewas - refund_pesewas), 0) AS t, MAX(issued_on) AS last
  FROM credit_notes WHERE invoice_id = ?1
)
UPDATE invoices SET
  status = CASE WHEN (SELECT t FROM s) + (SELECT t FROM c) >= ?3 AND ?3 > 0 THEN 'paid' ELSE 'issued' END,
  data = CASE WHEN (SELECT t FROM s) + (SELECT t FROM c) >= ?3 AND ?3 > 0
    THEN json_set(data,
      '$.amountReceived', ((SELECT t FROM s) / 100) || '.' || printf('%02d', (SELECT t FROM s) % 100),
      '$.amountCredited', ((SELECT t FROM c) / 100) || '.' || printf('%02d', (SELECT t FROM c) % 100),
      '$.paidOn', CASE WHEN (SELECT last FROM s) IS NULL THEN (SELECT last FROM c)
                       WHEN (SELECT last FROM c) IS NULL OR (SELECT last FROM s) >= (SELECT last FROM c) THEN (SELECT last FROM s)
                       ELSE (SELECT last FROM c) END,
      '$.updatedAt', ?4)
    ELSE json_remove(json_set(data,
      '$.amountReceived', ((SELECT t FROM s) / 100) || '.' || printf('%02d', (SELECT t FROM s) % 100),
      '$.amountCredited', ((SELECT t FROM c) / 100) || '.' || printf('%02d', (SELECT t FROM c) % 100),
      '$.updatedAt', ?4), '$.paidOn')
  END,
  updated_at = ?4
WHERE id = ?1 AND entity_id = ?2 AND status IN ('issued', 'paid')`;

export function resync(env: Env, unitId: string, invoiceId: string, grossPesewas: number, at = savedAt()) {
  return env.DB.prepare(RESYNC).bind(invoiceId, unitId, grossPesewas, at);
}

export interface NewReceipt {
  receivedOn: string;
  amount: Dec;
  method: Method;
  reference: string;
  note: string;
  /** For a foreign-currency invoice: cedis for 1 unit on the day it was received. */
  rate?: string;
}

/** Check what someone typed into the Record a payment dialog. */
export function parseReceipt(body: Record<string, unknown>, today = isoToday()): NewReceipt {
  const receivedOn = parseDate(body.receivedOn, "Date received");
  if (receivedOn > today) throw new InvoiceError("The date received cannot be in the future");
  const amount = money(body.amount, "Amount");
  if (amount.cmp(Dec.zero()) <= 0) throw new InvoiceError("Enter the amount received");
  const method = String(body.method || "bank") as Method;
  if (!METHODS.includes(method)) throw new InvoiceError("Choose how it was paid");
  const reference = String(body.reference ?? "").trim();
  if (reference.length > 80) throw new InvoiceError("Keep the reference under 80 characters");
  const note = String(body.note ?? "").trim();
  if (note.length > 200) throw new InvoiceError("Keep the note under 200 characters");
  return { receivedOn, amount, method, reference, note };
}

/**
 * The insert, guarded so it only lands while the invoice is issued or paid and the receipts
 * stay within the amount payable, even if two people record payments at the same moment.
 */
export function insertReceipt(env: Env, unitId: string, invoiceId: string, grossPesewas: number, r: NewReceipt, by: string, id = crypto.randomUUID()) {
  return env.DB.prepare(
    `INSERT INTO receipts (id, entity_id, invoice_id, received_on, amount_pesewas, method, reference, note, recorded_by, created_at, rate, ghs_pesewas)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?12, ?13
     WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ?3 AND entity_id = ?2 AND status IN ('issued', 'paid'))
       AND (SELECT COALESCE(SUM(amount_pesewas), 0) FROM receipts WHERE invoice_id = ?3 AND reversed_at IS NULL)
         + (SELECT COALESCE(SUM(amount_pesewas - refund_pesewas), 0) FROM credit_notes WHERE invoice_id = ?3) + ?5 <= ?11`,
  ).bind(id, unitId, invoiceId, r.receivedOn, toPesewas(r.amount), r.method, r.reference, r.note, by, nowIso(), grossPesewas, r.rate && r.rate !== "1" ? r.rate : null, r.rate && r.rate !== "1" ? toPesewas(r.amount.mul(Dec.parse(r.rate) ?? Dec.zero())) : null);
}

export async function receivedPesewas(env: Env, invoiceId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas), 0) AS t FROM receipts WHERE invoice_id = ? AND reversed_at IS NULL").bind(invoiceId).first<{ t: number }>();
  return Number(row?.t || 0);
}

/** What credit notes took off the amount the client owes (refunded parts are left out). */
export async function creditedPesewas(env: Env, invoiceId: string, to = "9999-12-31"): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount_pesewas - refund_pesewas), 0) AS t FROM credit_notes WHERE invoice_id = ? AND issued_on <= ?").bind(invoiceId, to).first<{ t: number }>();
  return Number(row?.t || 0);
}

/** Payments received plus credit notes applied: what is no longer owed on the invoice. */
export async function settledPesewas(env: Env, invoiceId: string, to = "9999-12-31"): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT (SELECT COALESCE(SUM(amount_pesewas), 0) FROM receipts WHERE invoice_id = ?1 AND reversed_at IS NULL AND received_on <= ?2)
          + (SELECT COALESCE(SUM(amount_pesewas - refund_pesewas), 0) FROM credit_notes WHERE invoice_id = ?1 AND issued_on <= ?2) AS t`,
  ).bind(invoiceId, to).first<{ t: number }>();
  return Number(row?.t || 0);
}

/** Record one payment and bring the invoice in line, in one batch. */
export async function addReceipt(env: Env, unitId: string, invoiceId: string, grossPesewas: number, r: NewReceipt, by: string, currency = "GHS"): Promise<void> {
  const balance = grossPesewas - (await settledPesewas(env, invoiceId));
  if (balance <= 0) throw new InvoiceError("This invoice is already paid in full", 409);
  if (toPesewas(r.amount) > balance) throw new InvoiceError(`That is more than the balance due of ${currency} ${fromPesewas(balance)}`);
  const [ins] = await env.DB.batch([insertReceipt(env, unitId, invoiceId, grossPesewas, r, by), resync(env, unitId, invoiceId, grossPesewas)]);
  if (!ins.meta.changes) throw new InvoiceError("Someone else recorded a payment on this invoice just now. Reload it and check the balance.", 409);
}

/** Reverse a receipt that was recorded in error. The row stays, marked reversed. */
export async function reverseReceipt(env: Env, unitId: string, invoiceId: string, grossPesewas: number, receiptId: string, reason: unknown, by: string): Promise<void> {
  const why = String(reason ?? "").trim();
  if (!why) throw new InvoiceError("Say why this payment is being reversed");
  if (why.length > 200) throw new InvoiceError("Keep the reason under 200 characters");
  const [upd] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE receipts SET reversed_at = ?, reversed_by = ?, reversal_reason = ?
       WHERE id = ? AND invoice_id = ? AND entity_id = ? AND reversed_at IS NULL
         AND EXISTS (SELECT 1 FROM invoices WHERE id = ? AND entity_id = ? AND status IN ('issued', 'paid'))`,
    ).bind(nowIso(), by, why, receiptId, invoiceId, unitId, invoiceId, unitId),
    resync(env, unitId, invoiceId, grossPesewas),
  ]);
  if (!upd.meta.changes) throw new InvoiceError("That payment is not on this invoice, or it was already reversed", 409);
}

function shape(rows: ReceiptRow[], names: Map<string, string>): Receipt[] {
  const name = (e: string | null) => (e ? names.get(normaliseEmail(e)) || "" : "");
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoice_id,
    receivedOn: r.received_on,
    amount: fromPesewas(r.amount_pesewas),
    rate: r.rate || null,
    ghsAmount: r.ghs_pesewas === null || r.ghs_pesewas === undefined ? null : fromPesewas(r.ghs_pesewas),
    method: r.method,
    methodLabel: METHOD_LABEL[r.method] || r.method,
    reference: r.reference,
    note: r.note,
    recordedBy: r.recorded_by,
    recordedByName: name(r.recorded_by),
    createdAt: r.created_at,
    reversed: Boolean(r.reversed_at),
    reversedAt: r.reversed_at,
    reversedBy: r.reversed_by,
    reversedByName: name(r.reversed_by),
    reversalReason: r.reversal_reason,
  }));
}

const COLUMNS = "id, invoice_id, received_on, amount_pesewas, method, reference, note, recorded_by, created_at, reversed_at, reversed_by, reversal_reason, rate, ghs_pesewas";

export async function listForInvoice(env: Env, unitId: string, invoiceId: string): Promise<Receipt[]> {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM receipts WHERE invoice_id = ? AND entity_id = ? ORDER BY received_on, created_at`)
    .bind(invoiceId, unitId)
    .all<ReceiptRow>();
  const names = await namesFor(env, results.flatMap((r) => [r.recorded_by, r.reversed_by || ""]));
  return shape(results, names);
}

/** Every receipt on one unit between two dates (inclusive), with the invoice it settles. */
export async function listForUnit(env: Env, unitId: string, from: string, to: string) {
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.invoice_id, r.received_on, r.amount_pesewas, r.method, r.reference, r.note, r.recorded_by, r.created_at,
            r.reversed_at, r.reversed_by, r.reversal_reason, r.rate, r.ghs_pesewas, i.number AS number, json_extract(i.data, '$.client.name') AS client,
            COALESCE(json_extract(i.data, '$.currency'), 'GHS') AS currency
     FROM receipts r JOIN invoices i ON i.id = r.invoice_id
     WHERE r.entity_id = ? AND r.received_on BETWEEN ? AND ?
     ORDER BY r.received_on DESC, r.created_at DESC`,
  )
    .bind(unitId, from, to)
    .all<ReceiptRow & { number: string | null; client: string | null; currency: string }>();
  const names = await namesFor(env, results.flatMap((r) => [r.recorded_by, r.reversed_by || ""]));
  const shaped = shape(results, names);
  let total = 0;
  const receipts = shaped.map((r, i) => {
    // The total is in cedis: what arrived for a foreign-currency payment.
    if (!r.reversed) total += results[i].ghs_pesewas ?? results[i].amount_pesewas;
    return { ...r, invoiceNumber: results[i].number, client: results[i].client || "", currency: results[i].currency || "GHS" };
  });
  return { from, to, receipts, total: fromPesewas(total) };
}

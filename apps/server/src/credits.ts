// Credit notes: take back all or part of an issued invoice, instead of voiding it.
//
// - A credit note has its own number (CN-<PREFIX>-YYYY-NNN), a date, a reason and an amount
//   including tax. Its VAT, NHIL and GETFund are the invoice's in proportion; the last credit
//   that takes the invoice to nothing takes exactly what is left, so the pesewas always agree.
// - It first reduces what the client still owes. Anything above that is a refund to the client,
//   and finance says how it was paid back.
// - It is never edited or deleted. The books post it as Dr Sales and the taxes, Cr Trade
//   receivables, and a refund as Dr Trade receivables, Cr cash and bank not yet reconciled.
//   The VAT return takes its tax off the month it is dated in.
import { InvoiceError, isoToday, money, parseDate } from "@finance-desk/core";
import type { Env } from "./env";
import { pesewasAt, rateOf } from "./currency";
import { nowIso } from "./http";
import { assertOpenFor } from "./ledger";
import { fromPesewas, METHODS, receivedPesewas, resync, toPesewas, type Method } from "./receipts";
import type { Tree } from "./units";

interface InvoiceRow {
  id: string;
  entity_id: string;
  number: string | null;
  status: string;
  data: string;
}

export interface CreditRow {
  id: string;
  entity_id: string;
  invoice_id: string;
  number: string;
  issued_on: string;
  reason: string;
  amount_pesewas: number;
  taxable_pesewas: number;
  nhil_pesewas: number;
  getfund_pesewas: number;
  vat_pesewas: number;
  refund_pesewas: number;
  refund_method: string;
  refund_reference: string;
  created_by: string;
  created_at: string;
}

export const CREDIT_COLUMNS = "id, entity_id, invoice_id, number, issued_on, reason, amount_pesewas, taxable_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas, refund_pesewas, refund_method, refund_reference, created_by, created_at";

export function shapeCredit(c: CreditRow, invoiceNumber = "", client = "") {
  return {
    id: c.id,
    invoiceId: c.invoice_id,
    invoiceNumber,
    client,
    number: c.number,
    issuedOn: c.issued_on,
    reason: c.reason,
    amount: fromPesewas(c.amount_pesewas),
    taxable: fromPesewas(c.taxable_pesewas),
    nhil: fromPesewas(c.nhil_pesewas),
    getfund: fromPesewas(c.getfund_pesewas),
    vat: fromPesewas(c.vat_pesewas),
    tax: fromPesewas(c.nhil_pesewas + c.getfund_pesewas + c.vat_pesewas),
    applied: fromPesewas(c.amount_pesewas - c.refund_pesewas),
    refund: fromPesewas(c.refund_pesewas),
    refundMethod: c.refund_method,
    refundReference: c.refund_reference,
    createdBy: c.created_by,
    createdAt: c.created_at,
  };
}

async function invoiceOf(env: Env, unitId: string, id: string) {
  const row = await env.DB.prepare("SELECT id, entity_id, number, status, data FROM invoices WHERE id = ? AND entity_id = ?").bind(id, unitId).first<InvoiceRow>();
  if (!row) throw new InvoiceError("Invoice not found", 404);
  return { row, d: JSON.parse(row.data) };
}

async function creditsOn(env: Env, invoiceId: string): Promise<CreditRow[]> {
  const { results } = await env.DB.prepare(`SELECT ${CREDIT_COLUMNS} FROM credit_notes WHERE invoice_id = ? ORDER BY issued_on, created_at`).bind(invoiceId).all<CreditRow>();
  return results;
}

/** What can still be credited on the invoice, and what the client still owes on it. */
async function position(env: Env, row: InvoiceRow, d: Record<string, any>) {
  const t = d.totals || {};
  const gross = toPesewas(String(t.gross || "0"));
  const credits = await creditsOn(env, row.id);
  const credited = credits.reduce((s, c) => s + c.amount_pesewas, 0);
  const applied = credits.reduce((s, c) => s + c.amount_pesewas - c.refund_pesewas, 0);
  const received = await receivedPesewas(env, row.id);
  return {
    gross,
    credits,
    creditable: gross - credited,
    outstanding: Math.max(0, gross - received - applied),
    left: {
      nhil: toPesewas(String(t.nhil || "0")) - credits.reduce((s, c) => s + c.nhil_pesewas, 0),
      getfund: toPesewas(String(t.getfund || "0")) - credits.reduce((s, c) => s + c.getfund_pesewas, 0),
      vat: toPesewas(String(t.vat || "0")) - credits.reduce((s, c) => s + c.vat_pesewas, 0),
    },
    tax: { nhil: toPesewas(String(t.nhil || "0")), getfund: toPesewas(String(t.getfund || "0")), vat: toPesewas(String(t.vat || "0")) },
  };
}

/** Split a credit of `amount` (tax included) into its taxes, in the invoice's proportions. */
export function splitCredit(amount: number, gross: number, creditable: number, tax: { nhil: number; getfund: number; vat: number }, left: { nhil: number; getfund: number; vat: number }) {
  if (amount === creditable) return { ...left, taxable: amount - left.nhil - left.getfund - left.vat };
  const part = (x: number) => Math.min(Math.round((x * amount) / gross), x);
  const nhil = Math.min(part(tax.nhil), left.nhil);
  const getfund = Math.min(part(tax.getfund), left.getfund);
  const vat = Math.min(part(tax.vat), left.vat);
  return { nhil, getfund, vat, taxable: amount - nhil - getfund - vat };
}

export async function creditNotesFor(env: Env, unitId: string, invoiceId: string) {
  const { row, d } = await invoiceOf(env, unitId, invoiceId);
  const pos = await position(env, row, d);
  return {
    invoiceNumber: row.number,
    status: row.status,
    creditNotes: pos.credits.map((c) => shapeCredit(c, row.number || "", d.client?.name || "")),
    creditable: fromPesewas(row.status === "issued" || row.status === "paid" ? pos.creditable : 0),
    outstanding: fromPesewas(pos.outstanding),
  };
}

export async function addCreditNote(env: Env, tree: Tree, unitId: string, invoiceId: string, body: Record<string, unknown>, by: string) {
  const { row, d } = await invoiceOf(env, unitId, invoiceId);
  if (row.status !== "issued" && row.status !== "paid") throw new InvoiceError("A credit note is raised on an issued or paid invoice", 409);
  const today = isoToday();
  const issuedOn = body.date ? parseDate(body.date, "Credit note date") : today;
  if (issuedOn > today) throw new InvoiceError("The credit note date cannot be in the future");
  if (issuedOn < String(d.issuedOn || "")) throw new InvoiceError("The credit note cannot be dated before the invoice");
  await assertOpenFor(env, tree, unitId, issuedOn, "This credit note");
  const reason = String(body.reason ?? "").replace(/\s+/g, " ").trim();
  if (!reason) throw new InvoiceError("Say why the invoice is being credited, e.g. goods returned or a price agreed down");
  if (reason.length > 300) throw new InvoiceError("Keep the reason under 300 characters");
  const pos = await position(env, row, d);
  if (pos.creditable <= 0) throw new InvoiceError("This invoice has already been credited in full", 409);
  const full = body.full === true || String(body.full) === "true";
  const amount = full ? pos.creditable : toPesewas(money(body.amount, "Amount to credit"));
  if (amount <= 0) throw new InvoiceError("Enter the amount to credit, including tax");
  if (amount > pos.creditable) throw new InvoiceError(`That is more than can still be credited on this invoice (GHS ${fromPesewas(pos.creditable)})`);
  const refund = Math.max(0, amount - pos.outstanding);
  let method = "";
  let reference = "";
  if (refund > 0) {
    method = String(body.refundMethod || "");
    if (!METHODS.includes(method as Method)) throw new InvoiceError(`GHS ${fromPesewas(refund)} of this was already paid, so it is refunded to the client. Say how it was paid back.`);
    reference = String(body.refundReference ?? "").trim();
    if (reference.length > 80) throw new InvoiceError("Keep the refund reference under 80 characters");
  }
  const split = splitCredit(amount, pos.gross, pos.creditable, pos.tax, pos.left);
  const id = crypto.randomUUID();
  const year = issuedOn.slice(0, 4);
  const prefix = tree.get(unitId).prefix;
  const now = nowIso();
  const [ins] = await env.DB.batch([
    // Numbered per unit and year in the same statement, and only while the amount still fits.
    env.DB.prepare(
      `INSERT INTO credit_notes (id, entity_id, invoice_id, number, issued_on, reason, amount_pesewas, taxable_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas, refund_pesewas, refund_method, refund_reference, created_by, created_at)
       SELECT ?1, ?2, ?3, 'CN-' || ?4 || '-' || ?5 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM credit_notes WHERE entity_id = ?2 AND substr(issued_on, 1, 4) = ?5)),
              ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17
       WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ?3 AND entity_id = ?2 AND status IN ('issued', 'paid'))
         AND (SELECT COALESCE(SUM(amount_pesewas), 0) FROM credit_notes WHERE invoice_id = ?3) + ?8 <= ?18`,
    ).bind(id, unitId, invoiceId, prefix, year, issuedOn, reason, amount, split.taxable, split.nhil, split.getfund, split.vat, refund, method, reference, by, now, pos.gross),
    resync(env, unitId, invoiceId, pos.gross, now),
  ]);
  if (!ins.meta.changes) throw new InvoiceError("Someone else changed this invoice just now. Reload it and try again.", 409);
  const made = await env.DB.prepare(`SELECT ${CREDIT_COLUMNS} FROM credit_notes WHERE id = ?`).bind(id).first<CreditRow>();
  return { ...shapeCredit(made!, row.number || "", d.client?.name || ""), invoiceNumber: row.number || "" };
}

/** Every credit note on a unit between two dates, for the register and the exports. */
export async function listCreditNotes(env: Env, unitId: string, from: string, to: string) {
  const { results } = await env.DB.prepare(
    `SELECT c.${CREDIT_COLUMNS.split(", ").join(", c.")}, i.number AS inv_number, json_extract(i.data, '$.client.name') AS client
       FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id WHERE c.entity_id = ? AND c.issued_on BETWEEN ? AND ? ORDER BY c.issued_on DESC, c.number DESC`,
  )
    .bind(unitId, from, to)
    .all<CreditRow & { inv_number: string | null; client: string | null }>();
  const notes = results.map((r) => shapeCredit(r, r.inv_number || "", r.client || ""));
  return { from, to, creditNotes: notes, total: fromPesewas(results.reduce((s, r) => s + r.amount_pesewas, 0)) };
}

/** Credit notes of several units up to a date, for the books, statements and the VAT return. */
/**
 * The same credit notes with every amount in cedis: a credit note on a foreign-currency invoice is
 * in that currency, and converts at the invoice's rate.
 */
export async function creditsInGhs(env: Env, unitIds: string[], to = "9999-12-31"): Promise<CreditRow[]> {
  if (!unitIds.length) return [];
  const rows = await creditsForUnits(env, unitIds, to);
  const ids = [...new Set(rows.map((r) => r.invoice_id))];
  const rates = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const { results } = await env.DB.prepare(`SELECT id, data FROM invoices WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all<{ id: string; data: string }>();
    for (const r of results) rates.set(r.id, rateOf(JSON.parse(r.data)));
  }
  return rows.map((c) => {
    const rate = rates.get(c.invoice_id) || "1";
    if (rate === "1") return c;
    const at = (n: number) => pesewasAt(n, rate);
    return { ...c, amount_pesewas: at(c.amount_pesewas), taxable_pesewas: at(c.taxable_pesewas), nhil_pesewas: at(c.nhil_pesewas), getfund_pesewas: at(c.getfund_pesewas), vat_pesewas: at(c.vat_pesewas), refund_pesewas: at(c.refund_pesewas) };
  });
}

export async function creditsForUnits(env: Env, unitIds: string[], to = "9999-12-31"): Promise<CreditRow[]> {
  if (!unitIds.length) return [];
  const { results } = await env.DB.prepare(`SELECT ${CREDIT_COLUMNS} FROM credit_notes WHERE entity_id IN (${unitIds.map(() => "?").join(",")}) AND issued_on <= ?`).bind(...unitIds, to).all<CreditRow>();
  return results;
}


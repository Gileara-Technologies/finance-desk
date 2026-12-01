// Quotes: what a client would pay, before any invoice. A quote is drafted, sent (it takes its
// number, Q-<PREFIX>-YYYY-NNN, only then), and accepted or declined. "Make the invoice" turns it
// into a draft invoice with the same client, lines, discount and withholding, and the two stay
// linked both ways. The invoice series is used only when that invoice is issued.
import { InvoiceError, isoToday, parseClient, parseDate, parseLines, quote, type Line } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { Store } from "./store";
import { effectiveSettings, type Tree } from "./units";

type Status = "draft" | "sent" | "accepted" | "declined" | "invoiced";

interface QuoteData {
  client: ReturnType<typeof parseClient>;
  lines: Line[];
  discountRate: string;
  withholdingAgent: boolean;
  validUntil: string;
  notes: string;
  sentOn?: string;
  answeredOn?: string;
  answerNote?: string;
}

interface Row {
  id: string;
  entity_id: string;
  number: string | null;
  status: Status;
  data: string;
  invoice_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS = "id, entity_id, number, status, data, invoice_id, created_by, created_at, updated_at";

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function shape(env: Env, tree: Tree, r: Row) {
  const d = JSON.parse(r.data) as QuoteData;
  const registered = (await effectiveSettings(env, tree, r.entity_id)).vatRegistered;
  const priced = quote(d.lines, d.discountRate || "0", Boolean(d.withholdingAgent), registered, "0");
  let invoice: { id: string; number: string | null; status: string } | null = null;
  if (r.invoice_id) invoice = await env.DB.prepare("SELECT id, number, status FROM invoices WHERE id = ?").bind(r.invoice_id).first();
  const today = isoToday();
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    expired: r.status === "sent" && Boolean(d.validUntil) && d.validUntil < today,
    ...d,
    lines: priced.lines,
    totals: priced.totals,
    invoice,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function rowOf(env: Env, unitId: string, id: string): Promise<Row> {
  const r = await env.DB.prepare(`SELECT ${COLUMNS} FROM quotes WHERE id = ? AND entity_id = ?`).bind(id, unitId).first<Row>();
  if (!r) throw new InvoiceError("No such quote", 404);
  return r;
}

export async function listQuotes(env: Env, tree: Tree, unitId: string) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM quotes WHERE entity_id = ? ORDER BY updated_at DESC LIMIT 300`).bind(unitId).all<Row>();
  const quotes = [];
  for (const r of results) {
    const q = await shape(env, tree, r);
    quotes.push({ id: q.id, number: q.number, status: q.status, expired: q.expired, client: q.client.name, validUntil: q.validUntil, gross: q.totals.gross, invoiceNumber: q.invoice?.number || null, updatedAt: q.updatedAt });
  }
  return { quotes };
}

export async function getQuote(env: Env, tree: Tree, unitId: string, id: string) {
  return shape(env, tree, await rowOf(env, unitId, id));
}

export async function createQuote(env: Env, tree: Tree, unitId: string, by: string, body: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  const now = nowIso();
  const data: QuoteData = { client: parseClient(body.client ?? {}), lines: body.lines ? parseLines(body.lines) : [], discountRate: "0", withholdingAgent: false, validUntil: addDays(isoToday(), 30), notes: "" };
  await env.DB.prepare(`INSERT INTO quotes (id, entity_id, number, status, data, created_by, created_at, updated_at) VALUES (?, ?, NULL, 'draft', ?, ?, ?, ?)`).bind(id, unitId, JSON.stringify(data), by, now, now).run();
  return getQuote(env, tree, unitId, id);
}

export async function updateQuote(env: Env, tree: Tree, unitId: string, id: string, body: Record<string, unknown>) {
  const r = await rowOf(env, unitId, id);
  if (r.status !== "draft" && r.status !== "sent") throw new InvoiceError("Only a draft or a sent quote can be changed", 409);
  const current = JSON.parse(r.data) as QuoteData;
  const discount = String(body.discountRate ?? current.discountRate ?? "0").replace("%", "").trim() || "0";
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(discount)) throw new InvoiceError("Discount must be a percentage from 0 to 99");
  const next: QuoteData = {
    ...current,
    client: "client" in body ? parseClient(body.client) : current.client,
    lines: "lines" in body ? parseLines(body.lines) : current.lines,
    discountRate: discount,
    withholdingAgent: "withholdingAgent" in body ? Boolean(body.withholdingAgent) : current.withholdingAgent,
    validUntil: "validUntil" in body ? parseDate(body.validUntil, "Valid until") : current.validUntil,
    notes: "notes" in body ? String(body.notes ?? "").trim().slice(0, 1500) : current.notes,
  };
  await env.DB.prepare("UPDATE quotes SET data = ?, updated_at = ? WHERE id = ? AND status IN ('draft', 'sent')").bind(JSON.stringify(next), nowIso(), id).run();
  return getQuote(env, tree, unitId, id);
}

export async function deleteQuote(env: Env, unitId: string, id: string) {
  const r = await rowOf(env, unitId, id);
  if (r.status !== "draft") throw new InvoiceError("A quote that was sent keeps its number. Decline it instead.", 409);
  await env.DB.prepare("DELETE FROM quotes WHERE id = ? AND status = 'draft'").bind(id).run();
  return { deleted: id };
}

/** Sent, accepted, declined, or turned into an invoice. */
export async function actOnQuote(env: Env, tree: Tree, unitId: string, id: string, action: string, body: Record<string, unknown>, by: string) {
  const r = await rowOf(env, unitId, id);
  const d = JSON.parse(r.data) as QuoteData;
  const today = isoToday();
  if (action === "send") {
    if (r.status !== "draft") throw new InvoiceError("Only a draft is sent", 409);
    if (!d.client.name) throw new InvoiceError("Add the client's name");
    if (!d.lines.length || d.lines.some((l) => !l.description || !l.unitPrice)) throw new InvoiceError("Every line needs a description and a price");
    const year = today.slice(0, 4);
    const prefix = tree.get(unitId).prefix;
    const next = { ...d, sentOn: today };
    const u = await env.DB.prepare(
      `UPDATE quotes SET status = 'sent', data = ?1, updated_at = ?2,
         number = 'Q-' || ?3 || '-' || ?4 || '-' || printf('%03d', (SELECT COUNT(*) + 1 FROM quotes WHERE entity_id = ?5 AND number LIKE 'Q-' || ?3 || '-' || ?4 || '-%'))
       WHERE id = ?6 AND status = 'draft'`,
    ).bind(JSON.stringify(next), nowIso(), prefix, year, unitId, id).run();
    if (!u.meta.changes) throw new InvoiceError("Someone else changed this quote. Reload it.", 409);
  } else if (action === "accept" || action === "decline") {
    if (r.status !== "sent") throw new InvoiceError("Only a sent quote is accepted or declined", 409);
    const next = { ...d, answeredOn: today, answerNote: String(body.note ?? "").trim().slice(0, 300) };
    await env.DB.prepare("UPDATE quotes SET status = ?, data = ?, updated_at = ? WHERE id = ? AND status = 'sent'").bind(action === "accept" ? "accepted" : "declined", JSON.stringify(next), nowIso(), id).run();
  } else if (action === "invoice") {
    if (r.status !== "sent" && r.status !== "accepted") throw new InvoiceError("Make the invoice from a sent or accepted quote", 409);
    const claimed = await env.DB.prepare("UPDATE quotes SET status = 'invoiced', updated_at = ? WHERE id = ? AND status IN ('sent', 'accepted')").bind(nowIso(), id).run();
    if (!claimed.meta.changes) throw new InvoiceError("Someone else made the invoice for this quote just now", 409);
    const notes = [d.notes, `As quoted in ${r.number}.`].filter(Boolean).join("\n");
    const inv = await new Store(env, tree, unitId).createFrom({ client: d.client, lines: d.lines, discountRate: d.discountRate || "0", withholdingAgent: Boolean(d.withholdingAgent), notes }, { quoteId: id, quoteNumber: r.number || "" });
    await env.DB.prepare("UPDATE quotes SET invoice_id = ?, data = ? WHERE id = ?").bind(inv.id, JSON.stringify({ ...d, answeredOn: d.answeredOn || today }), id).run();
  } else throw new InvoiceError("Send, accept, decline, or make the invoice");
  void by;
  return getQuote(env, tree, unitId, id);
}

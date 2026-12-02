// Client statements: what each client was invoiced, what they paid, and what they owe.
// A client is matched by name (ignoring case and spaces at the ends), the way invoices hold it.
// Void invoices and reversed payments are left out; drafts are never on a statement.
import { InvoiceError, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { creditsInGhs } from "./credits";
import { ghsTotalsOf, pesewasAt, rateOf } from "./currency";
import { fromPesewas, toPesewas } from "./receipts";

interface InvoiceRow {
  id: string;
  number: string | null;
  status: string;
  data: string;
}

interface ReceiptRow {
  invoice_id: string;
  received_on: string;
  amount_pesewas: number;
  method: string;
  reference: string;
}

const key = (name: string) => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();

async function load(env: Env, unitId: string) {
  const [{ results: invoices }, { results: paid }, credits] = await Promise.all([
    env.DB.prepare("SELECT id, number, status, data FROM invoices WHERE entity_id = ? AND status IN ('issued', 'paid')").bind(unitId).all<InvoiceRow>(),
    env.DB.prepare("SELECT invoice_id, received_on, amount_pesewas, method, reference FROM receipts WHERE entity_id = ? AND reversed_at IS NULL").bind(unitId).all<ReceiptRow>(),
    creditsInGhs(env, [unitId]),
  ]);
  // Statements are in cedis: a foreign-currency invoice and its payments at the invoice's rate.
  const rates = new Map(invoices.map((r) => [r.id, rateOf(JSON.parse(r.data))]));
  for (const r of paid) r.amount_pesewas = pesewasAt(r.amount_pesewas, rates.get(r.invoice_id) || "1");
  // A credit note lowers what is owed like a payment; a refund paid back raises it again.
  const receipts: (ReceiptRow & { credit?: string })[] = [...paid];
  for (const c of credits) {
    receipts.push({ invoice_id: c.invoice_id, received_on: c.issued_on, amount_pesewas: c.amount_pesewas, method: "credit", reference: c.number, credit: c.reason });
    if (c.refund_pesewas) receipts.push({ invoice_id: c.invoice_id, received_on: c.issued_on, amount_pesewas: -c.refund_pesewas, method: "refund", reference: c.number, credit: "Refund" });
  }
  const shaped = invoices.map((r) => {
    const d = JSON.parse(r.data);
    return {
      id: r.id,
      number: r.number || "",
      client: String(d.client?.name || ""),
      clientEmail: String(d.client?.email || ""),
      issuedOn: String(d.issuedOn || d.supplyDate || ""),
      dueDate: String(d.dueDate || ""),
      gross: toPesewas(String(ghsTotalsOf(d).gross || "0")),
    };
  });
  return { invoices: shaped, receipts };
}

function daysBetween(a: string, b: string): number {
  return Math.floor((Date.parse(b) - Date.parse(a)) / 86400000);
}

/** Every client with an issued invoice, with what they owe today and how much of it is overdue. */
export async function clientBalances(env: Env, unitId: string, today = isoToday()) {
  const { invoices, receipts } = await load(env, unitId);
  const paid = new Map<string, number>();
  for (const r of receipts) if (r.method !== "credit" && r.method !== "refund") paid.set(r.invoice_id, (paid.get(r.invoice_id) || 0) + r.amount_pesewas);
  const settled = new Map<string, number>();
  for (const r of receipts) settled.set(r.invoice_id, (settled.get(r.invoice_id) || 0) + r.amount_pesewas);
  const clients = new Map<string, { name: string; invoiced: number; received: number; owed: number; overdue: number; open: number; oldest: string | null }>();
  for (const inv of invoices) {
    const k = key(inv.client);
    const c = clients.get(k) || { name: inv.client, invoiced: 0, received: 0, owed: 0, overdue: 0, open: 0, oldest: null };
    const got = paid.get(inv.id) || 0;
    const due = inv.gross - (settled.get(inv.id) || 0);
    c.invoiced += inv.gross;
    c.received += got;
    if (due > 0) {
      c.owed += due;
      c.open += 1;
      if (inv.dueDate && inv.dueDate < today) c.overdue += due;
      if (!c.oldest || inv.dueDate < c.oldest) c.oldest = inv.dueDate;
    }
    clients.set(k, c);
  }
  return {
    clients: [...clients.values()]
      .map((c) => ({ name: c.name, invoiced: fromPesewas(c.invoiced), received: fromPesewas(c.received), owed: fromPesewas(c.owed), overdue: fromPesewas(c.overdue), openInvoices: c.open, oldestDue: c.oldest }))
      .sort((a, b) => toPesewas(b.owed) - toPesewas(a.owed) || a.name.localeCompare(b.name)),
  };
}

/** A statement for one client between two dates: opening balance, each invoice and payment, closing balance and ageing. */
export async function clientStatement(env: Env, unitId: string, client: string, from: string, to: string) {
  if (!key(client)) throw new InvoiceError("Choose a client");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new InvoiceError("Choose the start and end dates of the statement");
  const { invoices, receipts } = await load(env, unitId);
  const mine = invoices.filter((i) => key(i.client) === key(client));
  if (!mine.length) throw new InvoiceError("That client has no issued invoices on this unit", 404);
  const ids = new Map(mine.map((i) => [i.id, i]));
  const theirs = receipts.filter((r) => ids.has(r.invoice_id));
  let opening = 0;
  for (const i of mine) if (i.issuedOn < from) opening += i.gross;
  for (const r of theirs) if (r.received_on < from) opening -= r.amount_pesewas;
  const entries = [
    ...mine.filter((i) => i.issuedOn >= from && i.issuedOn <= to).map((i) => ({ date: i.issuedOn, kind: "invoice" as const, reference: i.number, detail: i.dueDate ? `Due ${i.dueDate}` : "", debit: i.gross, credit: 0 })),
    ...theirs.filter((r) => r.received_on >= from && r.received_on <= to).map((r) => ({
      date: r.received_on,
      kind: (r.method === "credit" ? "credit" : r.method === "refund" ? "refund" : "payment") as "payment",
      reference: ids.get(r.invoice_id)!.number,
      detail: r.method === "credit" ? `Credit note ${r.reference}: ${r.credit}` : r.method === "refund" ? `Refund on credit note ${r.reference}` : [r.method === "momo" ? "Mobile money" : r.method.charAt(0).toUpperCase() + r.method.slice(1), r.reference].filter(Boolean).join(" · "),
      debit: r.amount_pesewas < 0 ? -r.amount_pesewas : 0,
      credit: r.amount_pesewas > 0 ? r.amount_pesewas : 0,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? a.reference.localeCompare(b.reference) : a.kind === "invoice" ? -1 : 1));
  let running = opening;
  const lines = entries.map((e) => {
    running += e.debit - e.credit;
    return { ...e, debit: e.debit ? fromPesewas(e.debit) : "", credit: e.credit ? fromPesewas(e.credit) : "", balance: fromPesewas(running) };
  });
  // Ageing of what is still owed at the end date, by days past due.
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0, older: 0 };
  const open: { number: string; issuedOn: string; dueDate: string; owed: string; daysOverdue: number }[] = [];
  for (const i of mine) {
    if (i.issuedOn > to) continue;
    const got = theirs.filter((r) => r.invoice_id === i.id && r.received_on <= to).reduce((s, r) => s + r.amount_pesewas, 0);
    const owed = i.gross - got;
    if (owed <= 0) continue;
    const late = i.dueDate ? daysBetween(i.dueDate, to) : 0;
    if (late <= 0) buckets.current += owed;
    else if (late <= 30) buckets.d30 += owed;
    else if (late <= 60) buckets.d60 += owed;
    else if (late <= 90) buckets.d90 += owed;
    else buckets.older += owed;
    open.push({ number: i.number, issuedOn: i.issuedOn, dueDate: i.dueDate, owed: fromPesewas(owed), daysOverdue: Math.max(0, late) });
  }
  return {
    client: mine[0].client,
    clientEmail: mine.find((i) => i.clientEmail)?.clientEmail || "",
    from,
    to,
    opening: fromPesewas(opening),
    closing: fromPesewas(running),
    invoiced: fromPesewas(entries.reduce((s, e) => s + e.debit, 0)),
    paid: fromPesewas(entries.reduce((s, e) => s + e.credit, 0)),
    lines,
    open,
    ageing: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, fromPesewas(v)])),
  };
}

// Emailing clients: an invoice (with its PDF), and polite reminders when one is overdue.
//
// - Nothing goes to a client on its own: finance presses Send on each email, after seeing it.
// - Replies go to the company's own email address, not to Centra.
// - The email may carry the invoice's payment link, made fresh when it is sent.
// - "Opened" comes from a tiny image in the email. Many email apps load images through a proxy
//   or not at all, so it shows that the email was opened at least once, never that it was not.
import { InvoiceError, isoToday } from "@finance-desk/core";
import type { Env } from "./env";
import { nowIso } from "./http";
import { appUrl, layout, resolveSender } from "./mail";
import { createLink, secretFor } from "./online";
import { fromPesewas, settledPesewas, toPesewas } from "./receipts";
import { effectiveSettings, type Tree } from "./units";

const MAX_PDF = 3_000_000;

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const ghs = (p: number) => `GHS ${Number(fromPesewas(p)).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nice = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");

interface InvoiceRow {
  id: string;
  entity_id: string;
  number: string | null;
  status: string;
  data: string;
}

async function invoiceOf(env: Env, unitId: string, id: string) {
  const row = await env.DB.prepare("SELECT id, entity_id, number, status, data FROM invoices WHERE id = ? AND entity_id = ?").bind(id, unitId).first<InvoiceRow>();
  if (!row) throw new InvoiceError("No such invoice", 404);
  const d = JSON.parse(row.data);
  const gross = toPesewas(String(d.totals?.gross || "0"));
  return { row, d, gross, balance: gross - (await settledPesewas(env, id)) };
}

export interface Draft {
  kind: "invoice" | "reminder";
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** What would be sent, so finance can read it first. `payUrl` is only known when sending. */
export async function composeEmail(env: Env, tree: Tree, unitId: string, invoiceId: string, kind: "invoice" | "reminder", note = "", payUrl = "") {
  const { row, d, gross, balance } = await invoiceOf(env, unitId, invoiceId);
  if (row.status !== "issued" && row.status !== "paid") throw new InvoiceError("Only an issued invoice can be emailed", 409);
  // Amounts in the invoice's own currency; Pay online only for invoices in cedis.
  const currency = String(d.currency || "GHS");
  const ghs = (p: number) => `${currency} ${Number(fromPesewas(p)).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (currency !== "GHS") payUrl = "";
  if (kind === "reminder" && (row.status !== "issued" || balance <= 0)) throw new InvoiceError("This invoice is paid; there is nothing to remind about", 409);
  const s = await effectiveSettings(env, tree, unitId);
  const company = s.brandName && s.brandName !== s.legalName ? `${s.brandName} (${s.legalName})` : s.legalName;
  const client = String(d.client?.name || "");
  const due = String(d.dueDate || "");
  const late = due ? Math.floor((Date.parse(isoToday()) - Date.parse(due)) / 86400000) : 0;
  const app = appUrl(env);
  const pay = payUrl || (secretFor(env, tree, unitId) && currency === "GHS" ? "(a payment link is added when it is sent)" : "");
  const bank = [s.bankName && s.bankAccountNumber ? `${s.bankName}, ${s.bankAccountName || s.legalName}, account ${s.bankAccountNumber}` : "", s.momoNumber ? `${s.momoNetwork || "Mobile money"} ${s.momoNumber} (${s.momoName || s.legalName})` : ""].filter(Boolean);
  const greeting = `Dear ${client || "customer"},`;
  const lines =
    kind === "invoice"
      ? [`Please find attached invoice ${row.number} for ${ghs(gross)}${due ? `, due on ${nice(due)}` : ""}.`]
      : [
          late > 0
            ? `This is a friendly reminder that invoice ${row.number} was due on ${nice(due)} and ${ghs(balance)} is still outstanding.`
            : `This is a friendly reminder that invoice ${row.number} for ${ghs(balance)} is due on ${nice(due)}.`,
          "If you have already paid, thank you, and please ignore this message or reply with the payment reference so we can match it.",
        ];
  const subject = kind === "invoice" ? `Invoice ${row.number} from ${s.brandName || s.legalName}` : `Reminder: invoice ${row.number} from ${s.brandName || s.legalName}`;
  const payText = pay ? [`Pay online with mobile money or a card: ${pay}`] : [];
  const bankText = bank.length ? ["Or pay by transfer, quoting the invoice number:", ...bank.map((b) => `  ${b}`)] : [];
  const text = [greeting, "", ...lines, ...(note ? ["", note] : []), "", ...payText, ...bankText, "", "Kind regards,", company, s.email || ""].filter((l, i, all) => l !== "" || all[i - 1] !== "").join("\n");
  const para = (h: string) => `<tr><td style="padding:0 0 12px">${h}</td></tr>`;
  const html = layout({
    app,
    module: "finance",
    preheader: lines[0],
    heading: kind === "invoice" ? `Invoice ${row.number}` : `A reminder about invoice ${row.number}`,
    body:
      para(esc(greeting)) +
      lines.map((l) => para(esc(l))).join("") +
      (note ? para(esc(note).replace(/\n/g, "<br>")) : "") +
      para(`<strong>${kind === "invoice" ? "Amount" : "Outstanding"}: ${esc(ghs(kind === "invoice" ? gross : balance))}</strong>${due ? `<br>Due: ${esc(nice(due))}` : ""}`) +
      (bank.length ? para(`Pay by transfer, quoting the invoice number:<br>${bank.map(esc).join("<br>")}`) : "") +
      para(`Kind regards,<br>${esc(company)}${s.email ? `<br>${esc(s.email)}` : ""}`),
    cta: payUrl ? { label: `Pay ${ghs(kind === "invoice" ? gross : balance)} online`, href: payUrl } : undefined,
    footnote: `Sent by ${s.legalName} using Centra. Reply to this email to reach ${s.brandName || s.legalName}.`,
  });
  return { kind, to: String(d.client?.email || ""), subject, text, html, number: row.number, client, replyTo: s.email || "", balance: fromPesewas(balance), canPayOnline: Boolean(secretFor(env, tree, unitId)) };
}

/** Send it. Finance chooses the address, may add a note, and for an invoice attaches the PDF. */
export async function sendInvoiceEmail(env: Env, tree: Tree, unitId: string, invoiceId: string, body: Record<string, unknown>, by: string) {
  const from = resolveSender(env, "finance");
  if (!env.RESEND_API_KEY || !from) throw new InvoiceError("Email is not set up on the server yet", 503);
  const kind = body.kind === "reminder" ? "reminder" : "invoice";
  const to = String(body.to || "").trim();
  if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to) || to.length > 160) throw new InvoiceError("Enter one email address for the client");
  // People copied in: up to five, each a real address, none the same as the client's.
  const cc = [...new Set(String(body.cc || "").split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean))];
  if (cc.length > 5) throw new InvoiceError("Copy in up to five people");
  for (const c of cc) if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(c) || c.length > 160) throw new InvoiceError(`${c} is not a complete email address`);
  const copied = cc.filter((c) => c.toLowerCase() !== to.toLowerCase());
  const note = String(body.note || "").trim().slice(0, 1000);
  let attachment: { filename: string; content: string } | null = null;
  if (body.pdf) {
    const b64 = String(body.pdf);
    if (b64.length > (MAX_PDF * 4) / 3) throw new InvoiceError("The PDF is too large to email", 413);
    const head = atob(b64.slice(0, 8));
    if (!head.startsWith("%PDF-")) throw new InvoiceError("The attachment is not a PDF");
    attachment = { filename: `${String(body.fileName || "invoice.pdf").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 80)}`, content: b64 };
  }
  if (kind === "invoice" && !attachment) throw new InvoiceError("Attach the invoice PDF");
  const { row } = await invoiceOf(env, unitId, invoiceId);
  let payUrl = "";
  if (body.payLink && secretFor(env, tree, unitId) && row.status === "issued" && (!JSON.parse(row.data).currency || JSON.parse(row.data).currency === "GHS")) payUrl = (await createLink(env, tree, unitId, invoiceId, by)).url;
  const mail = await composeEmail(env, tree, unitId, invoiceId, kind, note, payUrl);
  const token = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const pixel = `<img src="${appUrl(env)}/o/${token}.gif" width="1" height="1" alt="" style="display:block;border:0">`;
  const id = crypto.randomUUID();
  const res = await fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      ...(copied.length ? { cc: copied } : {}),
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mail.html.replace("</body>", `${pixel}</body>`),
      ...(attachment ? { attachments: [attachment] } : {}),
    }),
  }).catch(() => null);
  const ok = Boolean(res && res.ok);
  await env.DB.prepare("INSERT INTO invoice_emails (id, entity_id, invoice_id, kind, to_email, cc, subject, sent_by, sent_at, token_hash, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, unitId, invoiceId, kind, to, copied.join(", "), mail.subject, by, nowIso(), await sha256(token), ok ? "sent" : "failed")
    .run();
  if (!ok) throw new InvoiceError("The email service did not take the message. Try again in a minute.", 502);
  return { id, kind, to, cc: copied, subject: mail.subject, payLink: Boolean(payUrl), number: mail.number };
}

export async function emailsFor(env: Env, unitId: string, invoiceId: string) {
  const { results } = await env.DB.prepare("SELECT id, kind, to_email, subject, sent_by, sent_at, status, opened_at, open_count FROM invoice_emails WHERE entity_id = ? AND invoice_id = ? ORDER BY sent_at DESC LIMIT 50")
    .bind(unitId, invoiceId)
    .all<{ id: string; kind: string; to_email: string; subject: string; sent_by: string; sent_at: string; status: string; opened_at: string | null; open_count: number }>();
  return { emails: results.map((e) => ({ id: e.id, kind: e.kind, to: e.to_email, subject: e.subject, sentBy: e.sent_by, sentAt: e.sent_at, status: e.status, openedAt: e.opened_at, opens: e.open_count })) };
}

const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));

/** The open-tracking image. Always answers with the image, whatever the token. */
export async function openPixel(env: Env, token: string): Promise<Response> {
  if (/^[0-9a-f]{36}$/.test(token)) {
    await env.DB.prepare("UPDATE invoice_emails SET opened_at = COALESCE(opened_at, ?), open_count = open_count + 1 WHERE token_hash = ?").bind(nowIso(), await sha256(token)).run().catch(() => undefined);
  }
  return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

/** Issued invoices past their due date with something still owed, and when each was last chased. */
export async function overdueForReminders(env: Env, unitId: string) {
  const today = isoToday();
  const { results } = await env.DB.prepare("SELECT id, number, data FROM invoices WHERE entity_id = ? AND status = 'issued'").bind(unitId).all<{ id: string; number: string | null; data: string }>();
  const out = [];
  for (const r of results) {
    const d = JSON.parse(r.data);
    const due = String(d.dueDate || "");
    if (!due || due >= today) continue;
    const balance = toPesewas(String(d.totals?.gross || "0")) - (await settledPesewas(env, r.id));
    if (balance <= 0) continue;
    const last = await env.DB.prepare("SELECT sent_at, opened_at FROM invoice_emails WHERE invoice_id = ? AND status = 'sent' ORDER BY sent_at DESC LIMIT 1").bind(r.id).first<{ sent_at: string; opened_at: string | null }>();
    out.push({
      id: r.id,
      number: r.number,
      client: d.client?.name || "",
      email: d.client?.email || "",
      dueDate: due,
      daysLate: Math.floor((Date.parse(today) - Date.parse(due)) / 86400000),
      balance: fromPesewas(balance),
      lastSentAt: last?.sent_at || null,
      lastOpenedAt: last?.opened_at || null,
    });
  }
  return { invoices: out.sort((a, b) => b.daysLate - a.daysLate) };
}

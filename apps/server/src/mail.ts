// Email through Resend: the sign-in code and short notices. Every message has a plain-text
// part and a branded HTML part built with tables and inline styles, which is what Gmail,
// Outlook and Apple Mail all render the same way.
//
// Notices never carry a client's name, an amount, a TIN or an account number: only the
// record's reference and what is waiting. The details stay behind sign-in.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import type { Notice } from "./notify";

const BRAND = { navy: "#0c1d31", ink: "#0f1b2d", text: "#44546a", muted: "#6b7a90", line: "#e3e8ef", accent: "#2198b0", bg: "#f4f6f9" };

export function appUrl(env: Env): string {
  return (env.APP_URL || "https://centra.gileara.org").replace(/\/$/, "");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** The shared frame: header bar with the wordmark, a white card, and a quiet footer. */
export function layout(opts: { preheader: string; heading: string; body: string; cta?: { label: string; href: string }; footnote: string; app: string }): string {
  const button = opts.cta
    ? `<tr><td style="padding:8px 0 4px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-radius:8px;background:${BRAND.navy}">
<a href="${escapeHtml(opts.cta.href)}" style="display:inline-block;padding:12px 22px;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(opts.cta.label)}</a>
</td></tr></table></td></tr>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(opts.heading)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${BRAND.bg}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px">
  <tr><td style="padding:0 4px 16px">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
      <td style="vertical-align:middle;padding-right:10px"><img src="${opts.app}/icon.png" width="32" height="32" alt="" style="display:block;border:0"></td>
      <td style="vertical-align:middle;font-family:Segoe UI,Helvetica,Arial,sans-serif">
        <div style="font-size:15px;font-weight:700;letter-spacing:2px;color:${BRAND.ink}">CENTRA</div>
        <div style="font-size:10px;letter-spacing:2px;color:${BRAND.muted}">HOLDINGS FINANCE</div>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="background:#ffffff;border:1px solid ${BRAND.line};border-radius:14px;border-top:4px solid ${BRAND.accent}">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:30px 32px 28px;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:${BRAND.text};font-size:15px;line-height:1.55">
      <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:${BRAND.ink};font-weight:700">${escapeHtml(opts.heading)}</h1>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${opts.body}${button}</table>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:18px 8px 0;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:${BRAND.muted};text-align:center">
    ${escapeHtml(opts.footnote)}<br>Centra, holdings finance for the AFH group &middot; <a href="${opts.app}" style="color:${BRAND.muted}">${opts.app.replace(/^https?:\/\//, "")}</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

const para = (html: string) => `<tr><td style="padding:0 0 14px">${html}</td></tr>`;

/** The sign-in code email: subject, plain text and HTML. */
export function codeEmail(env: Env, code: string, minutes: number) {
  const app = appUrl(env);
  const digits = code.split("").map((d) => `<td style="width:44px;height:54px;border:1px solid ${BRAND.line};border-radius:8px;background:#f8fafc;text-align:center;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:28px;font-weight:700;color:${BRAND.ink}">${d}</td><td style="width:6px"></td>`).join("");
  const html = layout({
    app,
    preheader: `Your Centra sign-in code is ${code}. It expires in ${minutes} minutes.`,
    heading: "Your sign-in code",
    body:
      para("Enter this code in Centra to finish signing in.") +
      `<tr><td style="padding:4px 0 18px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>${digits}</tr></table></td></tr>` +
      para(`It works once and expires in <strong style="color:${BRAND.ink}">${minutes} minutes</strong>.`) +
      `<tr><td style="padding:14px 16px;background:#f8fafc;border-radius:8px;font-size:13px;color:${BRAND.muted}">Did not ask for this? Ignore this email. Nobody can sign in without the code, and Centra staff will never ask you for it.</td></tr>`,
    footnote: "You are receiving this because someone asked to sign in to Centra with this address.",
  });
  const text = [
    `Your Centra sign-in code is ${code}.`,
    "",
    `It works once and expires in ${minutes} minutes.`,
    "If you did not ask for it, ignore this email. Nobody can sign in without the code.",
    "",
    app,
  ].join("\n");
  return { subject: `${code} is your Centra sign-in code`, text, html };
}

/** A notice email: subject, plain text and HTML, with a button into the app. */
export function noticeEmail(env: Env, notice: Pick<Notice, "title" | "body" | "link">) {
  const app = appUrl(env);
  const href = `${app}/${(notice.link || "dashboard.html").replace(/^\//, "")}`;
  const html = layout({
    app,
    preheader: notice.title,
    heading: notice.title,
    body: (notice.body ? para(escapeHtml(notice.body)) : "") + para(`Open Centra to see the details.`),
    cta: { label: "Open in Centra", href },
    footnote: "Centra sends these when something needs you. The details stay in Centra, behind sign-in.",
  });
  const text = [notice.title, "", notice.body || "", "", `Open Centra: ${href}`].filter((line, i, all) => line || all[i - 1]).join("\n");
  return { subject: notice.title.slice(0, 120), text, html };
}

export type Attachment = { filename: string; content: string };

async function send(env: Env, to: string, message: { subject: string; text: string; html: string; attachments?: Attachment[] }): Promise<Response> {
  return fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], ...message }),
  });
}

/** Send the sign-in code through Resend. */
export async function sendCode(env: Env, to: string, code: string, minutes = 10): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new InvoiceError("Email sign-in is not set up on the server yet", 503);
  const res = await send(env, to, codeEmail(env, code, minutes));
  if (!res.ok) {
    console.error("resend failed", res.status, await res.text().catch(() => ""));
    throw new InvoiceError("The code could not be emailed. Try again in a minute.", 502);
  }
}

/** Any prepared message. True when Resend took it; failures are logged, never thrown. */
export async function sendMail(env: Env, to: string, message: { subject: string; text: string; html: string; attachments?: Attachment[] }): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !to) return false;
  try {
    const res = await send(env, to, message);
    if (!res.ok) console.error("mail failed", res.status);
    return res.ok;
  } catch (error) {
    console.error("mail failed", error);
    return false;
  }
}

/** A notice. Failure is logged and never undoes the step that caused it. */
export async function sendNotice(env: Env, to: string, notice: Pick<Notice, "title" | "body" | "link">): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !to) return;
  try {
    const res = await send(env, to, noticeEmail(env, notice));
    if (!res.ok) console.error("notice failed", res.status);
  } catch (error) {
    console.error("notice failed", error);
  }
}

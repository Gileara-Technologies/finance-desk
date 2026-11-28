import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";

/** Send the sign-in code through Resend. */
export async function sendCode(env: Env, to: string, code: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new InvoiceError("Email sign-in is not set up on the server yet", 503);
  const text = [
    `Your Finance Desk sign-in code is ${code}.`,
    "",
    "It works once and expires in 10 minutes.",
    "If you did not ask for it, ignore this email. Nobody can sign in without the code.",
  ].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1a1a">
<p>Your Finance Desk sign-in code is</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#0a1628">${code}</p>
<p>It works once and expires in 10 minutes.</p>
<p style="color:#6f6f6f">If you did not ask for it, ignore this email. Nobody can sign in without the code.</p>
</div>`;
  const res = await fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: `Finance Desk code: ${code}`, text, html }),
  });
  if (!res.ok) {
    console.error("resend failed", res.status, await res.text().catch(() => ""));
    throw new InvoiceError("The code could not be emailed. Try again in a minute.", 502);
  }
}

/** A short waiting notice. No client, amount, or account number. Failure must not undo the step. */
export async function sendNotice(env: Env, to: string, text: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !to) return;
  const res = await fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: text.slice(0, 80), text }),
  });
  if (!res.ok) console.error("notice failed", res.status);
}

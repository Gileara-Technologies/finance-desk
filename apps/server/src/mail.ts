// Email through Resend: sign-in codes, notices, digests, and module correspondence.
// Every message has a plain-text part and a branded HTML part built with tables and inline
// styles, which Gmail, Outlook and Apple Mail render consistently.
//
// Notices never carry a client's name, an amount, a TIN or an account number: only the
// record's reference and what is waiting. The details stay behind sign-in.
import { InvoiceError } from "@finance-desk/core";
import type { Env } from "./env";
import type { Notice } from "./notify";

export type MailModule = "centra" | "finance" | "hr" | "procurement" | "inventory" | "projects";

export interface MailModuleConfig {
  name: string;
  subtitle: string;
  primary: string;
  accent: string;
  tint: string;
  logoPath: string;
}

/** Single canonical registry of Centra module identities for email branding and senders. */
export const MAIL_MODULES: Record<MailModule, MailModuleConfig> = {
  centra: {
    name: "Centra",
    subtitle: "BUSINESS SUITE",
    primary: "#0b3457",
    accent: "#2198b0",
    tint: "#edf5fa",
    logoPath: "/brand/centra-mark.svg",
  },
  finance: {
    name: "Centra Finance",
    subtitle: "FINANCE",
    primary: "#146c47",
    accent: "#1f9d68",
    tint: "#edf7f2",
    logoPath: "/brand/finance-mark.svg",
  },
  hr: {
    name: "Centra HR",
    subtitle: "HUMAN RESOURCES",
    primary: "#b24a23",
    accent: "#d9693e",
    tint: "#fdf2ed",
    logoPath: "/brand/hr-mark.svg",
  },
  procurement: {
    name: "Centra Procurement",
    subtitle: "PROCUREMENT",
    primary: "#5643d6",
    accent: "#6d5ce8",
    tint: "#f2f0fd",
    logoPath: "/brand/procurement-mark.svg",
  },
  inventory: {
    name: "Centra Inventory",
    subtitle: "INVENTORY",
    primary: "#9c5612",
    accent: "#d9822b",
    tint: "#fdf5eb",
    logoPath: "/brand/inventory-mark.svg",
  },
  projects: {
    name: "Centra Projects",
    subtitle: "PROJECTS",
    primary: "#1d4ed8",
    accent: "#2563eb",
    tint: "#eff6ff",
    logoPath: "/brand/projects-mark.svg",
  },
};

const BRAND = {
  ink: "#0f1b2d",
  text: "#334155",
  muted: "#64748b",
  line: "#e2e8f0",
  bg: "#f4f6f9",
  font: "Segoe UI,-apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif",
};

const LEGACY_LINKS: Record<string, string> = {
  "/hub.html": "/next/",
  "/hr.html": "/next/hr",
  "/procurement.html": "/next/procurement",
  "/dashboard.html": "/next/finance",
  "/tracker.html": "/next/finance/tracker",
  "/insights.html": "/next/finance/insights",
  "/group.html": "/next/finance/group",
  "/budget.html": "/next/finance/budget",
  "/statements.html": "/next/finance/statements",
  "/online.html": "/next/finance/online",
  "/petty.html": "/next/finance/petty",
  "/payroll.html": "/next/finance/payroll",
  "/tax.html": "/next/finance/tax",
  "/payables.html": "/next/finance/payables",
  "/orders.html": "/next/procurement/orders",
  "/bank.html": "/next/finance/bank",
  "/books.html": "/next/finance/books",
  "/settings.html": "/next/finance/settings",
  "/quotes.html": "/next/finance/quotes",
  "/request.html": "/next/finance/request",
  "/expenditure.html": "/next/finance/expenditure",
  "/index.html": "/next/finance/invoices",
  "/people.html": "/next/people",
  "/profile.html": "/next/profile",
  "/org.html": "/next/org",
  "/changes.html": "/next/changes",
  "/help.html": "/next/help",
};

export function appUrl(env: Env): string {
  return (env.APP_URL || "https://centra.gileara.org").replace(/\/$/, "");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/**
 * Resolve the Resend `from` header for a module.
 * Uses an explicit per-module override (`MAIL_FROM_FINANCE`, etc.) when configured;
 * otherwise derives `"<Module Name> <<address>>"` from `MAIL_FROM`.
 */
export function resolveSender(env: Env, module: MailModule = "centra"): string | undefined {
  const override =
    module === "finance"
      ? env.MAIL_FROM_FINANCE
      : module === "hr"
        ? env.MAIL_FROM_HR
        : module === "procurement"
          ? env.MAIL_FROM_PROCUREMENT
          : module === "inventory"
            ? env.MAIL_FROM_INVENTORY
            : module === "projects"
              ? env.MAIL_FROM_PROJECTS
              : undefined;
  if (override && override.trim()) return override.trim();

  const base = env.MAIL_FROM?.trim();
  if (!base) return undefined;

  const angleMatch = /<([^>]+)>/.exec(base);
  const address = (angleMatch ? angleMatch[1] : base).trim();
  if (!address) return undefined;

  if (module === "centra" && angleMatch) return base;
  return `${MAIL_MODULES[module].name} <${address}>`;
}

/** Normalise an in-app link, upgrading any legacy `.html` page to its `/next/...` route. */
export function normaliseMailLink(link?: string): string {
  const raw = (link || "").trim();
  if (!raw) return "/next/";
  const suffixIndex = raw.search(/[?#]/);
  const pathPart = suffixIndex === -1 ? raw : raw.slice(0, suffixIndex);
  const suffix = suffixIndex === -1 ? "" : raw.slice(suffixIndex);
  const withSlash = pathPart.startsWith("/") ? pathPart : `/${pathPart}`;
  const mapped = LEGACY_LINKS[withSlash.toLowerCase()];
  if (mapped) return `${mapped}${suffix}`;
  return `${withSlash}${suffix}`;
}

/** Infer which Centra module owns a notice based on its destination link. */
export function inferMailModule(link?: string): MailModule {
  const norm = normaliseMailLink(link).toLowerCase();
  if (/^\/(?:next\/)?hr(?:\/|$|\?|#)/.test(norm)) return "hr";
  if (/^\/(?:next\/)?procurement(?:\/|$|\?|#)/.test(norm)) return "procurement";
  if (/^\/(?:next\/)?inventory(?:\/|$|\?|#)/.test(norm)) return "inventory";
  if (/^\/(?:next\/)?projects(?:\/|$|\?|#)/.test(norm)) return "projects";
  if (
    /^\/(?:next\/)?finance(?:\/|$|\?|#)/.test(norm) ||
    /\b(invoice|invoices|expenditure|books|payroll|tax|bank|budget|petty|payables|quotes|statements|tracker|insights|group|online|request)\b/.test(norm)
  ) {
    return "finance";
  }
  return "centra";
}

/** The shared executive email frame: tinted module header, white card with accent rule, and clean footer. */
export function layout(opts: {
  preheader: string;
  heading: string;
  body: string;
  cta?: { label: string; href: string };
  footnote: string;
  app: string;
  module?: MailModule;
}): string {
  const m = MAIL_MODULES[opts.module || "centra"];
  const host = opts.app.replace(/^https?:\/\//, "");
  const button = opts.cta
    ? `<tr><td style="padding:10px 0 4px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-radius:8px;background:${m.primary}">
<a href="${escapeHtml(opts.cta.href)}" style="display:inline-block;padding:12px 24px;font-family:${BRAND.font};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(opts.cta.label)}</a>
</td></tr></table></td></tr>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(opts.heading)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${BRAND.bg}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px">
  <tr><td style="background:#ffffff;border:1px solid ${BRAND.line};border-radius:14px;border-top:4px solid ${m.accent};overflow:hidden">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
      <tr><td style="background:${m.tint};padding:16px 28px;border-bottom:1px solid ${BRAND.line}">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
          <td style="vertical-align:middle;width:36px;padding-right:12px"><img src="${opts.app}${m.logoPath}" width="32" height="32" alt="${escapeHtml(m.name)}" style="display:block;border:0;border-radius:6px"></td>
          <td style="vertical-align:middle;font-family:${BRAND.font}">
            <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em;color:${BRAND.ink};line-height:1.2">${escapeHtml(m.name)}</div>
          </td>
          <td align="right" style="vertical-align:middle;font-family:${BRAND.font}">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#ffffff;border:1px solid ${BRAND.line};font-size:10px;font-weight:700;letter-spacing:1.2px;color:${m.primary};text-transform:uppercase">${escapeHtml(m.subtitle)}</span>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:30px 28px 28px;font-family:${BRAND.font};color:${BRAND.text};font-size:15px;line-height:1.6">
        <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:${BRAND.ink};font-weight:700;letter-spacing:-0.01em">${escapeHtml(opts.heading)}</h1>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${opts.body}${button}</table>
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:18px 8px 0;font-family:${BRAND.font};font-size:12px;line-height:1.55;color:${BRAND.muted};text-align:center">
    ${escapeHtml(opts.footnote)}<br>Centra &middot; Unified Business Suite &middot; <a href="${opts.app}" style="color:${BRAND.muted};text-decoration:none">${escapeHtml(host)}</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

const para = (html: string) => `<tr><td style="padding:0 0 14px">${html}</td></tr>`;

/** The sign-in code email: subject, plain text and HTML. */
export function codeEmail(env: Env, code: string, minutes: number) {
  const app = appUrl(env);
  const m = MAIL_MODULES.centra;
  const digits = code
    .split("")
    .map(
      (d) =>
        `<td style="width:46px;height:56px;border:1px solid #cbd5e1;border-radius:10px;background:${m.tint};text-align:center;font-family:${BRAND.font};font-size:28px;font-weight:700;color:${m.primary}">${escapeHtml(d)}</td><td style="width:8px"></td>`,
    )
    .join("");
  const html = layout({
    app,
    module: "centra",
    preheader: `Your Centra sign-in code is ${code}. It expires in ${minutes} minutes.`,
    heading: "Your sign-in code",
    body:
      para("Enter this 6-digit code in Centra to complete your sign-in.") +
      `<tr><td style="padding:6px 0 20px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>${digits}</tr></table></td></tr>` +
      para(`This code works once and expires in <strong style="color:${BRAND.ink}">${minutes} minutes</strong>.`) +
      `<tr><td style="padding:14px 16px;background:${m.tint};border:1px solid ${BRAND.line};border-radius:10px;font-size:13px;color:${BRAND.muted}">Did not request this code? You can safely ignore this email. Nobody can sign in without this code, and Centra staff will never ask you for it.</td></tr>`,
    footnote: "You are receiving this because a sign-in was requested for this email address.",
  });
  const text = [
    `Your Centra sign-in code is ${code}.`,
    "",
    `It works once and expires in ${minutes} minutes.`,
    "If you did not request this code, ignore this email. Nobody can sign in without it.",
    "",
    app,
  ].join("\n");
  return { subject: `${code} is your Centra sign-in code`, text, html };
}

/** A notice email: subject, plain text and HTML, with a button into the app. */
export function noticeEmail(env: Env, notice: Pick<Notice, "title" | "body" | "link">, module?: MailModule) {
  const app = appUrl(env);
  const mod = module ?? inferMailModule(notice.link);
  const m = MAIL_MODULES[mod];
  const path = normaliseMailLink(notice.link);
  const href = `${app}${path}`;
  const html = layout({
    app,
    module: mod,
    preheader: notice.title,
    heading: notice.title,
    body: (notice.body ? para(escapeHtml(notice.body)) : "") + para(`Open ${escapeHtml(m.name)} to see the details.`),
    cta: { label: `Open in ${m.name}`, href },
    footnote: "Centra sends these when something needs your attention. Record details stay behind sign-in.",
  });
  const text = [notice.title, "", notice.body || "", "", `Open ${m.name}: ${href}`].filter((line, i, all) => line || all[i - 1]).join("\n");
  return { subject: notice.title.slice(0, 120), text, html };
}

export type Attachment = { filename: string; content: string };

export type MailMessage = {
  subject: string;
  text: string;
  html: string;
  attachments?: Attachment[];
  module?: MailModule;
};

async function send(env: Env, from: string, to: string, message: { subject: string; text: string; html: string; attachments?: Attachment[] }): Promise<Response> {
  return fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], ...message }),
  });
}

/** Send the sign-in code through Resend. */
export async function sendCode(env: Env, to: string, code: string, minutes = 10): Promise<void> {
  const from = resolveSender(env, "centra");
  if (!env.RESEND_API_KEY || !from) throw new InvoiceError("Email sign-in is not set up on the server yet", 503);
  const res = await send(env, from, to, codeEmail(env, code, minutes));
  if (!res.ok) {
    console.error("resend failed", res.status, await res.text().catch(() => ""));
    throw new InvoiceError("The code could not be emailed. Try again in a minute.", 502);
  }
}

/** Any prepared message. True when Resend took it; failures are logged, never thrown. */
export async function sendMail(env: Env, to: string, message: MailMessage, module?: MailModule): Promise<boolean> {
  const mod = module ?? message.module ?? "centra";
  const from = resolveSender(env, mod);
  if (!env.RESEND_API_KEY || !from || !to) return false;
  const { module: _ignored, ...payload } = message;
  try {
    const res = await send(env, from, to, payload);
    if (!res.ok) console.error("mail failed", res.status);
    return res.ok;
  } catch (error) {
    console.error("mail failed", error);
    return false;
  }
}

/** A notice. Failure is logged and never undoes the step that caused it. */
export async function sendNotice(env: Env, to: string, notice: Pick<Notice, "title" | "body" | "link">, module?: MailModule): Promise<void> {
  const mod = module ?? inferMailModule(notice.link);
  const from = resolveSender(env, mod);
  if (!env.RESEND_API_KEY || !from || !to) return;
  try {
    const res = await send(env, from, to, noticeEmail(env, notice, mod));
    if (!res.ok) console.error("notice failed", res.status);
  } catch (error) {
    console.error("notice failed", error);
  }
}

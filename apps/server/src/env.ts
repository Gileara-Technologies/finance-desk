export interface Env {
  DB: D1Database;
  /** Deployment environment name ("production" when unset; "sandbox" for [env.sandbox]). */
  ENVIRONMENT?: string;
  /** Resend API key (Worker secret). */
  RESEND_API_KEY?: string;
  /** Default Resend sender, e.g. "Centra <no-reply@gileara.org>". Must be on a domain verified in Resend. */
  MAIL_FROM?: string;
  /** Optional per-module Resend sender overrides (fall back to "<Module Name> <<address from MAIL_FROM>>"). */
  MAIL_FROM_FINANCE?: string;
  MAIL_FROM_HR?: string;
  MAIL_FROM_PROCUREMENT?: string;
  MAIL_FROM_INVENTORY?: string;
  MAIL_FROM_PROJECTS?: string;
  /** Comma-separated origins allowed to call the API from a webview. */
  ALLOWED_ORIGINS?: string;
  /** "1" only in local .dev.vars. Never set in production. */
  DEV_AUTH?: string;
  /** "0" switches off the rule that Admin, Finance, HR and Procurement roles sign in with a passkey (an emergency lever). */
  PASSKEY_REQUIRED?: string;
  /** Where the web app lives; links in emails point here. Default https://centra.gileara.org. */
  APP_URL?: string;
  /** Attachments (R2 bucket "centra-files"). Optional: without it, file uploads answer 503. */
  FILES?: R2Bucket;
  /**
   * Nightly backups (R2 bucket "centra-backups"), kept apart from the files. Optional: without it,
   * backups go to the files bucket under backups/.
   */
  BACKUPS?: R2Bucket;
  /** Static web app files (Workers static assets), when deployed with them. */
  ASSETS?: Fetcher;
  /** Overridable for tests. */
  RESEND_API_URL?: string;
  /**
   * Paystack secret key (Worker secret) for paying invoices online. A legal company can have its
   * own account with PAYSTACK_SECRET_KEY_<COMPANY ID>, e.g. PAYSTACK_SECRET_KEY_GILEARA.
   */
  PAYSTACK_SECRET_KEY?: string;
  /** Overridable for tests. */
  PAYSTACK_API_URL?: string;
  /** Request limits per session per minute (defaults 1200 reads, 300 writes) and per address on public pages (60). */
  RATE_READS_PER_MIN?: string;
  RATE_WRITES_PER_MIN?: string;
  RATE_PUBLIC_PER_MIN?: string;
  /** Workers AI, for reading receipts from photos. Optional: without it, reading answers 503. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  /** The vision model that reads receipts (default Llama 4 Scout). */
  RECEIPT_MODEL?: string;
  /** Model for the Centra AI agent; falls back to RECEIPT_MODEL. Workers AI models only. */
  AI_AGENT_MODEL?: string;
  /** Faster, lower-Neuron Workers AI model for simple single-module English lookups. */
  AI_FAST_MODEL?: string;
  /** Global monthly Workers AI spend ceiling in USD across the whole group (default 5). */
  AI_MONTHLY_BUDGET_USD?: string;
  /** Override for the global daily Neuron ceiling (default derived from AI_MONTHLY_BUDGET_USD / 30). */
  AI_DAILY_NEURON_LIMIT?: string;
  /** Optional per-company daily Neuron ceiling (default equals AI_DAILY_NEURON_LIMIT). */
  AI_COMPANY_DAILY_NEURON_LIMIT?: string;
  /** Optional per-company daily AI run cap (default 200). */
  AI_COMPANY_DAILY_RUN_LIMIT?: string;
  /** Web push (lock-screen notices): the public and private VAPID keys, and who to contact. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** Requests slower than this many milliseconds are logged with their database time (default 1000). */
  SLOW_REQUEST_MS?: string;
  /**
   * Set on the request path (index.ts): run side work — the email and push fan-out behind a
   * notice — after the answer has gone, instead of making the caller wait for it. Absent on the
   * cron path, where there is no answer to hold up, so that work is awaited there.
   */
  defer?: (work: Promise<unknown>) => void;
}

export const COMPANY = "gileara";
export const SESSION_HOURS = 12;
/** Roles that must use a passkey are signed out after this long unused (others keep the full session). */
export const SENSITIVE_IDLE_HOURS = 6;
export const SIGN_IN_RETENTION_MONTHS = 6;
export const CODE_MINUTES = 10;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_MIN_GAP_SECONDS = 60;
export const CODES_PER_HOUR = 5;

export interface Env {
  DB: D1Database;
  /** Resend API key (Worker secret). */
  RESEND_API_KEY?: string;
  /** Sender, e.g. "Finance Desk <no-reply@gileara.org>". Must be on a domain verified in Resend. */
  MAIL_FROM?: string;
  /** Comma-separated origins allowed to call the API from a webview. */
  ALLOWED_ORIGINS?: string;
  /** "1" only in local .dev.vars. Never set in production. */
  DEV_AUTH?: string;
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
}

export const COMPANY = "gileara";
export const SESSION_HOURS = 12;
export const SIGN_IN_RETENTION_MONTHS = 6;
export const CODE_MINUTES = 10;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_MIN_GAP_SECONDS = 60;
export const CODES_PER_HOUR = 5;

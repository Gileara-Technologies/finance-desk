export interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Comma-separated origins allowed to call the API from a webview. */
  ALLOWED_ORIGINS?: string;
  /** "1" only in local .dev.vars. Never set in production. */
  DEV_AUTH?: string;
  /** Overridable for tests. */
  GOOGLE_TOKEN_URL?: string;
}

export const COMPANY = "gileara";
export const SESSION_HOURS = 12;
export const SIGN_IN_RETENTION_MONTHS = 6;

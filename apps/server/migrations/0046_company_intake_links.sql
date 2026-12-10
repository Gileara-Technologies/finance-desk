-- Reusable company-level staff onboarding invite links (legal companies only: parent & subsidiaries).
CREATE TABLE IF NOT EXISTS staff_company_intake_links (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  default_category TEXT NOT NULL DEFAULT 'probation',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE staff_intake_invites ADD COLUMN company_link_id TEXT;

CREATE INDEX IF NOT EXISTS idx_intake_company_link ON staff_intake_invites (company_link_id, status);
CREATE INDEX IF NOT EXISTS idx_intake_entity_email ON staff_intake_invites (entity_id, email_norm, status);

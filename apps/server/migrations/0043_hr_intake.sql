-- Self-service staff data intake invites: HR sends a one-time link, the person fills in
-- their own personal and vault details, and HR approves it into the employee register.
CREATE TABLE IF NOT EXISTS staff_intake_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  entity_id TEXT NOT NULL,
  email TEXT NOT NULL,
  email_norm TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'probation',
  joined_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at TEXT NOT NULL,
  submitted_at TEXT,
  payload TEXT,
  employee_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_intake_status ON staff_intake_invites (status, entity_id, created_at);

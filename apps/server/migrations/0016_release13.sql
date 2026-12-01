-- Sessions you can see: which device, which app, when last used.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN agent TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN app_version TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
CREATE INDEX sessions_by_email ON sessions (email);

-- Comments on records, with the people mentioned. A removed comment keeps its row.
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  record_kind TEXT NOT NULL CHECK (record_kind IN ('expense', 'invoice', 'request')),
  record_id TEXT NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  mentions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX comments_by_record ON comments (record_kind, record_id, created_at);

-- Invoices and reminders emailed to clients, and whether the email was seen opened.
CREATE TABLE invoice_emails (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice', 'reminder')),
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  opened_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX invoice_emails_by_invoice ON invoice_emails (invoice_id, sent_at);
CREATE UNIQUE INDEX invoice_emails_token ON invoice_emails (token_hash);

-- Fixed assets, the depreciation charged on each by month, and each month's run.
CREATE TABLE fixed_assets (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Equipment',
  acquired_on TEXT NOT NULL,
  cost_pesewas INTEGER NOT NULL CHECK (cost_pesewas > 0),
  residual_pesewas INTEGER NOT NULL DEFAULT 0 CHECK (residual_pesewas >= 0),
  life_months INTEGER NOT NULL CHECK (life_months > 0),
  location TEXT NOT NULL DEFAULT '',
  serial TEXT NOT NULL DEFAULT '',
  journal_id TEXT,
  disposed_on TEXT,
  proceeds_pesewas INTEGER,
  disposal_journal_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX fixed_assets_by_company ON fixed_assets (entity_id);
CREATE TABLE asset_charges (
  asset_id TEXT NOT NULL REFERENCES fixed_assets (id),
  month TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL,
  journal_id TEXT NOT NULL,
  PRIMARY KEY (asset_id, month)
);
CREATE TABLE asset_runs (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  month TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  total_pesewas INTEGER NOT NULL,
  run_by TEXT NOT NULL,
  run_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, month)
);

-- Projects and cost centres on a legal company; invoices tagged with one.
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'cost_centre')),
  budget_pesewas INTEGER NOT NULL DEFAULT 0,
  starts_on TEXT,
  ends_on TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX projects_code ON projects (entity_id, code);
CREATE TABLE invoice_projects (
  invoice_id TEXT PRIMARY KEY REFERENCES invoices (id),
  project_id TEXT NOT NULL REFERENCES projects (id)
);

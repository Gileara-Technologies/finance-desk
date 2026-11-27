-- Finance Desk register. One database for the AFH group; every row carries its company.

CREATE TABLE settings (
  company TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE catalogue (
  company TEXT PRIMARY KEY,
  items TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX clients_company ON clients (company);

-- number, status, year and seq are authoritative columns; data holds the rest of the record.
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  number TEXT UNIQUE,
  year INTEGER,
  seq INTEGER,
  status TEXT NOT NULL CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  data TEXT NOT NULL,
  issued_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company, year, seq)
);
CREATE INDEX invoices_company_updated ON invoices (company, updated_at);

CREATE TABLE series (
  company TEXT NOT NULL,
  year INTEGER NOT NULL,
  last INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company, year)
);

CREATE TABLE approved_emails (
  email_norm TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  added_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  google_sub TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires_at);

CREATE TABLE sign_ins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('allowed', 'refused')),
  app_version TEXT
);
CREATE INDEX sign_ins_at ON sign_ins (at);

CREATE TABLE assets (
  company TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  data TEXT NOT NULL, -- base64
  PRIMARY KEY (company, name)
);

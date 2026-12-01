-- Suppliers belong to a legal company and are shared by the units beneath it.
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  tin TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX suppliers_by_company ON suppliers (entity_id, name);

-- Bank, MoMo and cash accounts of a legal company.
CREATE TABLE bank_accounts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('bank', 'momo', 'cash')),
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  number TEXT NOT NULL DEFAULT '',
  opening_on TEXT NOT NULL,
  opening_pesewas INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX bank_accounts_by_company ON bank_accounts (entity_id);

-- Lines imported from a statement. amount is signed: money in positive. A line is matched to a
-- receipt, a paid expenditure request, or marked as something else (bank charges, a transfer).
CREATE TABLE bank_lines (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES bank_accounts (id),
  entity_id TEXT NOT NULL,
  on_date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas <> 0),
  fingerprint TEXT NOT NULL,
  import_id TEXT NOT NULL,
  match_kind TEXT CHECK (match_kind IN ('receipt', 'expense', 'other')),
  match_id TEXT,
  match_note TEXT NOT NULL DEFAULT '',
  matched_by TEXT,
  matched_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX bank_lines_once ON bank_lines (account_id, fingerprint);
CREATE INDEX bank_lines_by_account ON bank_lines (account_id, on_date);
CREATE UNIQUE INDEX bank_lines_match_once ON bank_lines (match_kind, match_id) WHERE match_kind IN ('receipt', 'expense');

CREATE TABLE bank_imports (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES bank_accounts (id),
  file_name TEXT NOT NULL DEFAULT '',
  added INTEGER NOT NULL,
  duplicates INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  first_on TEXT,
  last_on TEXT,
  imported_by TEXT NOT NULL,
  imported_at TEXT NOT NULL
);

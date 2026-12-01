-- Quotes: an offer to a client that becomes an invoice when accepted, keeping the link.
CREATE TABLE quotes (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'invoiced')),
  data TEXT NOT NULL,
  invoice_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX quotes_by_unit ON quotes (entity_id, updated_at);
CREATE UNIQUE INDEX quotes_number ON quotes (entity_id, number) WHERE number IS NOT NULL;

-- Purchase orders: what was ordered from a supplier, approved before it is placed, then linked to
-- the expenditure requests that pay for it.
CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'received', 'closed', 'cancelled')),
  supplier_id TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  total_pesewas INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  approved_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX purchase_orders_by_unit ON purchase_orders (entity_id, updated_at);
CREATE UNIQUE INDEX purchase_orders_number ON purchase_orders (entity_id, number) WHERE number IS NOT NULL;

-- Petty cash boxes (an imprest float) and what goes in and out of them, and counts.
CREATE TABLE petty_boxes (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  custodian TEXT NOT NULL,
  float_pesewas INTEGER NOT NULL CHECK (float_pesewas > 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE petty_entries (
  id TEXT PRIMARY KEY,
  box_id TEXT NOT NULL REFERENCES petty_boxes (id),
  kind TEXT NOT NULL CHECK (kind IN ('topup', 'spend', 'count')),
  on_date TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas >= 0),
  -- For a count: what the books said the box held at that moment.
  expected_pesewas INTEGER,
  account TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX petty_entries_by_box ON petty_entries (box_id, on_date);

-- Payroll imported from the payroll system, one run per company and month, and the PAYE and
-- SSNIT paid over.
CREATE TABLE payroll_runs (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  month TEXT NOT NULL,
  pay_on TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  reversed_journal_id TEXT,
  totals TEXT NOT NULL,
  warnings TEXT NOT NULL DEFAULT '[]',
  imported_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX payroll_runs_by_month ON payroll_runs (entity_id, month);
CREATE TABLE payroll_lines (
  run_id TEXT NOT NULL REFERENCES payroll_runs (id),
  seq INTEGER NOT NULL,
  employee TEXT NOT NULL,
  staff_id TEXT NOT NULL DEFAULT '',
  tin TEXT NOT NULL DEFAULT '',
  ssnit_no TEXT NOT NULL DEFAULT '',
  basic_pesewas INTEGER NOT NULL,
  allowances_pesewas INTEGER NOT NULL DEFAULT 0,
  gross_pesewas INTEGER NOT NULL,
  ssnit_employee_pesewas INTEGER NOT NULL DEFAULT 0,
  ssnit_employer_pesewas INTEGER NOT NULL DEFAULT 0,
  paye_pesewas INTEGER NOT NULL DEFAULT 0,
  other_pesewas INTEGER NOT NULL DEFAULT 0,
  net_pesewas INTEGER NOT NULL,
  PRIMARY KEY (run_id, seq)
);
CREATE TABLE statutory_payments (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('net_pay', 'paye', 'tier1', 'tier2')),
  month TEXT NOT NULL,
  paid_on TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  reference TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX statutory_payments_by_month ON statutory_payments (entity_id, month, kind);

-- Nightly backups of the register to storage, and whether each worked.
CREATE TABLE backups (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  object_key TEXT NOT NULL,
  bucket TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  tables INTEGER NOT NULL DEFAULT 0,
  rows_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX backups_at ON backups (at);

-- Who has a record open right now, so two people do not edit the same draft at once.
CREATE TABLE presence (
  record_kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  email_norm TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (record_kind, record_id, email_norm)
);
CREATE INDEX presence_seen ON presence (seen_at);

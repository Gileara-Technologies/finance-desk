-- Credit notes: all or part of an issued invoice taken back. The part above what the client still
-- owed is refunded to them (refund_pesewas, with how it was paid back). Never edited or deleted.
CREATE TABLE credit_notes (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  number TEXT NOT NULL,
  issued_on TEXT NOT NULL,
  reason TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  taxable_pesewas INTEGER NOT NULL DEFAULT 0,
  nhil_pesewas INTEGER NOT NULL DEFAULT 0,
  getfund_pesewas INTEGER NOT NULL DEFAULT 0,
  vat_pesewas INTEGER NOT NULL DEFAULT 0,
  refund_pesewas INTEGER NOT NULL DEFAULT 0 CHECK (refund_pesewas >= 0 AND refund_pesewas <= amount_pesewas),
  refund_method TEXT NOT NULL DEFAULT '',
  refund_reference TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX credit_notes_by_invoice ON credit_notes (invoice_id);
CREATE INDEX credit_notes_by_unit ON credit_notes (entity_id, issued_on);
CREATE UNIQUE INDEX credit_notes_number ON credit_notes (entity_id, number);

-- Recurring invoices: an issued invoice used as the pattern for a new one on a schedule.
CREATE TABLE recurring_invoices (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  source_invoice_id TEXT NOT NULL REFERENCES invoices (id),
  every TEXT NOT NULL CHECK (every IN ('month', 'quarter', 'year')),
  starts_on TEXT NOT NULL,
  next_on TEXT NOT NULL,
  ends_on TEXT,
  auto_issue INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_run_on TEXT,
  last_invoice_id TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  runs INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX recurring_due ON recurring_invoices (active, next_on);

-- Payment batches: approved requests paid together in one bank or mobile money upload.
CREATE TABLE payment_batches (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('bank', 'momo')),
  status TEXT NOT NULL CHECK (status IN ('prepared', 'paid', 'cancelled')),
  pay_on TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  total_pesewas INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_by TEXT,
  closed_at TEXT
);
CREATE UNIQUE INDEX payment_batches_number ON payment_batches (entity_id, number);
CREATE TABLE batch_items (
  batch_id TEXT NOT NULL REFERENCES payment_batches (id),
  expense_id TEXT NOT NULL REFERENCES expenditures (id),
  unit_id TEXT NOT NULL,
  payee TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  gross_pesewas INTEGER NOT NULL,
  wht_rate TEXT NOT NULL DEFAULT '0.00',
  withheld_pesewas INTEGER NOT NULL DEFAULT 0,
  net_pesewas INTEGER NOT NULL,
  result TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (batch_id, expense_id)
);
CREATE INDEX batch_items_by_expense ON batch_items (expense_id);

-- Withholding tax paid over to the GRA, per company and month withheld.
CREATE TABLE wht_remittances (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  month TEXT NOT NULL,
  paid_on TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  reference TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX wht_remittances_by_month ON wht_remittances (entity_id, month);

-- Accruals (reversed on the first of the next month) and prepayments (released month by month).
-- Each posts ordinary journals; adjustment_posts says which belong to which.
CREATE TABLE adjustments (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('accrual', 'prepayment')),
  memo TEXT NOT NULL,
  account TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  on_date TEXT NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  stopped_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX adjustments_by_company ON adjustments (entity_id, on_date);
CREATE TABLE adjustment_posts (
  adjustment_id TEXT NOT NULL REFERENCES adjustments (id),
  seq INTEGER NOT NULL,
  journal_id TEXT NOT NULL,
  on_date TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL,
  PRIMARY KEY (adjustment_id, seq)
);
CREATE UNIQUE INDEX adjustment_posts_journal ON adjustment_posts (journal_id);

-- What-if scenarios on the cash forecast, kept per company.
CREATE TABLE scenarios (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  items TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX scenarios_by_company ON scenarios (entity_id);

-- A second sign-in factor: an authenticator app (TOTP, RFC 6238). The secret is kept until the
-- person or an admin removes it; last_step stops one code being used twice.
CREATE TABLE totp_factors (
  email_norm TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  confirmed_at TEXT,
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Reminders when something has waited too long at one step: one per record, step and level.
CREATE TABLE stale_nudges (
  record_kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  step TEXT NOT NULL,
  level INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (record_kind, record_id, step, level)
);

-- Reports emailed on a schedule to people with the finance role on the company.
CREATE TABLE report_subscriptions (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  email_norm TEXT NOT NULL,
  report TEXT NOT NULL CHECK (report IN ('cash_weekly', 'pl_monthly', 'board_monthly')),
  created_at TEXT NOT NULL,
  last_sent_at TEXT
);
CREATE UNIQUE INDEX report_subscriptions_one ON report_subscriptions (entity_id, email_norm, report);

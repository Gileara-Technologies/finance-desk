-- Paying net salaries through Paystack Transfers.
-- A payout account is where one person is paid (mobile money or bank), with the recipient code
-- Paystack gave it. A pay run freezes one month's net pay per person, needs an HR approval then a
-- finance approval, and is sent in one batch or one by one. Each line follows its own transfer.
CREATE TABLE payout_accounts (
  entity_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  kind TEXT NOT NULL,            -- momo | bank
  provider TEXT NOT NULL,        -- MTN, VOD, ATL for momo; a bank code for bank
  number TEXT NOT NULL,
  account_name TEXT NOT NULL DEFAULT '',
  recipient_code TEXT NOT NULL DEFAULT '',
  saved_by TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, staff_id)
);

CREATE TABLE pay_runs (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  payroll_run_id TEXT NOT NULL,
  month TEXT NOT NULL,
  status TEXT NOT NULL,          -- draft | hr_approved | approved | sending | done | cancelled
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hr_approved_by TEXT,
  hr_approved_at TEXT,
  fin_approved_by TEXT,
  fin_approved_at TEXT,
  last_mode TEXT NOT NULL DEFAULT ''
);
CREATE INDEX pay_runs_entity ON pay_runs (entity_id, month);

CREATE TABLE pay_run_lines (
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  staff_id TEXT NOT NULL,
  employee TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL,
  status TEXT NOT NULL,          -- ready | skipped | queued | sent | paid | failed
  attempt INTEGER NOT NULL DEFAULT 0,
  reference TEXT NOT NULL DEFAULT '',
  transfer_code TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  posted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);
CREATE INDEX pay_run_lines_ref ON pay_run_lines (reference);

-- Centra HR, step 5: pay, salary bands, pay changes and payroll worked out from HR
-- (docs/HR-FRAMEWORK.md, 0.17 step 5). Pay is restricted: the person sees their own; anyone else
-- needs a vault grant, and every read of someone else's pay is logged in restricted_reads.

-- HR requests that run through the approvals engine (pay changes, vacancies, offers, probation
-- outcomes, disciplinary action): a copy of the
-- chain's steps when it started, the step waiting, and what was decided. `details` holds the lines
-- shown to the people on the chain.
CREATE TABLE hr_flows (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('pay_change', 'vacancy', 'offer', 'probation', 'disciplinary')),
  record_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  employee_id TEXT,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '[]',
  chain_title TEXT NOT NULL,
  steps TEXT NOT NULL,
  step INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX hr_flows_status ON hr_flows (status, created_at);
CREATE INDEX hr_flows_record ON hr_flows (kind, record_id);

-- Salary bands per grade, for the group or one company. Amounts in pesewas a month.
CREATE TABLE salary_bands (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id),
  grade TEXT NOT NULL,
  min_pesewas INTEGER NOT NULL CHECK (min_pesewas >= 0),
  mid_pesewas INTEGER NOT NULL,
  max_pesewas INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (min_pesewas <= mid_pesewas AND mid_pesewas <= max_pesewas)
);

-- Each person's pay from a date. Never overwritten: a change is a new entry.
CREATE TABLE compensation (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  effective_from TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  basic_pesewas INTEGER NOT NULL CHECK (basic_pesewas >= 0),
  allowances TEXT NOT NULL DEFAULT '[]',
  currency TEXT NOT NULL DEFAULT 'GHS',
  frequency TEXT NOT NULL DEFAULT 'monthly',
  reason TEXT NOT NULL DEFAULT '',
  pay_change_id TEXT,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX compensation_person ON compensation (employee_id, effective_from);

-- A proposed change of pay, decided through the "Salary change" chain. `payroll_month` is the
-- first payroll HR prepared that includes it.
CREATE TABLE pay_changes (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('increase', 'promotion', 'adjustment', 'correction')),
  before TEXT,
  grade TEXT NOT NULL DEFAULT '',
  basic_pesewas INTEGER NOT NULL CHECK (basic_pesewas >= 0),
  allowances TEXT NOT NULL DEFAULT '[]',
  effective_from TEXT NOT NULL,
  reason TEXT NOT NULL,
  outside_band INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  flow_id TEXT,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  payroll_month TEXT
);
CREATE INDEX pay_changes_person ON pay_changes (employee_id, created_at);

-- PAYE bands on monthly taxable pay, from a date. Each band: its width in pesewas (null for the
-- rest) and the rate in per cent. Seeded with GRA's monthly bands from 1 January 2024; HR and
-- Finance must check them against GRA's current table.
CREATE TABLE paye_bands (
  id TEXT PRIMARY KEY,
  effective_from TEXT NOT NULL UNIQUE,
  bands TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO paye_bands (id, effective_from, bands, note, updated_by, updated_at) VALUES
  ('gra-2024', '2024-01-01', '[{"width":49000,"rate":0},{"width":11000,"rate":5},{"width":13000,"rate":10},{"width":316667,"rate":17.5},{"width":1600000,"rate":25},{"width":3052000,"rate":30},{"width":null,"rate":35}]', 'GRA monthly bands from 1 January 2024. Check against GRA''s current table.', 'migration', datetime('now'));

-- Each payroll HR prepared for Finance: who worked it out, when, and the figures.
CREATE TABLE payroll_drafts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  month TEXT NOT NULL,
  lines TEXT NOT NULL,
  totals TEXT NOT NULL,
  warnings TEXT NOT NULL DEFAULT '[]',
  prepared_by TEXT NOT NULL,
  prepared_at TEXT NOT NULL
);
CREATE INDEX payroll_drafts_month ON payroll_drafts (entity_id, month, prepared_at);

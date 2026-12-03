-- 0.17 Centra HR, step 3: leave (docs/HR-FRAMEWORK.md, sections 4 and 5). Leave types and policies
-- are settings HR changes; balances are a ledger, the sum of its entries, never a number someone
-- overwrites; requests run through the approvals engine's "leave" chains.

-- days: for a tracked type, the yearly entitlement when no policy says otherwise; for one that is
-- not tracked, the most a single request may take (0: no limit).
CREATE TABLE leave_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  paid INTEGER NOT NULL DEFAULT 1,
  tracked INTEGER NOT NULL DEFAULT 1,
  needs_document INTEGER NOT NULL DEFAULT 0,
  counts_weekends INTEGER NOT NULL DEFAULT 0,
  days REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT ''
);
-- Ghana defaults (Labour Act, 2003): at least 15 working days' annual leave; 12 weeks' maternity.
INSERT INTO leave_types (id, name, paid, tracked, needs_document, counts_weekends, days, sort) VALUES
  ('annual', 'Annual leave', 1, 1, 0, 0, 15, 1),
  ('sick', 'Sick leave', 1, 0, 1, 0, 0, 2),
  ('maternity', 'Maternity leave', 1, 0, 1, 1, 84, 3),
  ('paternity', 'Paternity leave', 1, 0, 0, 0, 5, 4),
  ('compassionate', 'Compassionate leave', 1, 0, 0, 0, 5, 5),
  ('study', 'Study or exam leave', 1, 0, 1, 0, 0, 6),
  ('unpaid', 'Unpaid leave', 0, 0, 0, 0, 0, 7);

-- Per company (or the whole group, entity_id NULL) and employment category (NULL: every category).
-- The most specific policy applies: the nearest company, then a matching category.
CREATE TABLE leave_policies (
  id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL REFERENCES leave_types (id),
  entity_id TEXT REFERENCES entities (id),
  category TEXT,
  days REAL NOT NULL,
  accrual TEXT NOT NULL DEFAULT 'yearly' CHECK (accrual IN ('yearly', 'monthly')),
  carry_over_max REAL NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX leave_policies_type ON leave_policies (type_id);

-- Every accrual, adjustment, carry-over, expiry and leave taken. entry_key makes the automatic
-- entries (accruals, year-end carry-over) happen once.
CREATE TABLE leave_ledger (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  type_id TEXT NOT NULL REFERENCES leave_types (id),
  year INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('accrual', 'adjustment', 'carry_in', 'carry_out', 'expiry', 'taken', 'returned')),
  days REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  request_id TEXT,
  entry_key TEXT UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX leave_ledger_balance ON leave_ledger (employee_id, type_id, year);

-- Public holidays (entity_id NULL) and company days off.
CREATE TABLE holidays (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  entity_id TEXT REFERENCES entities (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX holidays_day ON holidays (day);
-- Ghana's 2026 statutory public holidays, with the days they are observed. HR checks these against
-- the government's notices and adds the Eid dates and next year's list as they are announced.
INSERT INTO holidays (id, day, name, entity_id, created_by, created_at) VALUES
  ('gh-2026-01-01', '2026-01-01', 'New Year''s Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-01-09', '2026-01-09', 'Constitution Day (observed)', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-03-06', '2026-03-06', 'Independence Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-03-20', '2026-03-20', 'Eid al-Fitr', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-03-23', '2026-03-23', 'Shaqq Day (observed)', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-04-03', '2026-04-03', 'Good Friday', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-04-06', '2026-04-06', 'Easter Monday', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-05-01', '2026-05-01', 'May Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-05-27', '2026-05-27', 'Eid al-Adha', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-07-03', '2026-07-03', 'Republic Day (observed)', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-09-21', '2026-09-21', 'Founders'' Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-12-04', '2026-12-04', 'Farmers'' Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-12-25', '2026-12-25', 'Christmas Day', NULL, 'system', '2026-12-03T00:00:00Z'),
  ('gh-2026-12-26', '2026-12-26', 'Boxing Day', NULL, 'system', '2026-12-03T00:00:00Z');

-- steps: the leave chain worked out when the request was made (who acts at each step) and what
-- each person decided. step: the index of the step waiting, or NULL once decided.
CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  type_id TEXT NOT NULL REFERENCES leave_types (id),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  start_half INTEGER NOT NULL DEFAULT 0,
  end_half INTEGER NOT NULL DEFAULT 0,
  days REAL NOT NULL,
  year INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  covering TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn', 'cancelled')),
  chain_title TEXT NOT NULL,
  steps TEXT NOT NULL,
  step INTEGER,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX leave_requests_employee ON leave_requests (employee_id, starts_on);
CREATE INDEX leave_requests_status ON leave_requests (status, starts_on);

-- Slice 3: Staff Timesheets & Cross-Subsidiary Internal Billing (% of Monthly Salary).
-- Staff log weekly hours against their home company or any active subsidiary/cost center.
-- Cross-subsidiary entries require dual approval (borrowing entity, then home entity; or single-step
-- for a group manager/admin with authority on both). Finance generates monthly internal recharges
-- calculated as (hours / standard_monthly_hours) * employee basic monthly salary, without ever
-- exposing raw salary figures on recharge records or API responses.

CREATE TABLE timesheet_settings (
  entity_id TEXT PRIMARY KEY REFERENCES entities (id),
  standard_monthly_hours REAL NOT NULL DEFAULT 160 CHECK (standard_monthly_hours > 0),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE internal_recharges (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  month TEXT NOT NULL,
  lending_entity_id TEXT NOT NULL REFERENCES entities (id),
  borrowing_entity_id TEXT NOT NULL REFERENCES entities (id),
  standard_monthly_hours REAL NOT NULL DEFAULT 160,
  total_hours REAL NOT NULL DEFAULT 0,
  total_pesewas INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'GHS',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'settled')),
  notes TEXT NOT NULL DEFAULT '',
  line_items TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  issued_at TEXT,
  settled_at TEXT
);

CREATE INDEX idx_internal_recharges_pair_month
  ON internal_recharges (lending_entity_id, borrowing_entity_id, month);

CREATE TABLE timesheet_entries (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  home_entity_id TEXT NOT NULL REFERENCES entities (id),
  target_entity_id TEXT NOT NULL REFERENCES entities (id),
  cost_center TEXT NOT NULL DEFAULT '',
  project_id TEXT,
  work_date TEXT NOT NULL,
  week_start TEXT NOT NULL,
  hours REAL NOT NULL CHECK (hours > 0 AND hours <= 24),
  description TEXT NOT NULL DEFAULT '',
  is_cross_subsidiary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'borrowing_approved', 'approved', 'billed', 'rejected')),
  borrowing_approved_by TEXT,
  borrowing_approved_at TEXT,
  home_approved_by TEXT,
  home_approved_at TEXT,
  rejected_by TEXT,
  rejected_reason TEXT NOT NULL DEFAULT '',
  recharge_id TEXT REFERENCES internal_recharges (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_timesheet_entries_emp_week
  ON timesheet_entries (employee_id, week_start);

CREATE INDEX idx_timesheet_entries_status_date
  ON timesheet_entries (status, work_date);

CREATE INDEX idx_timesheet_entries_recharge
  ON timesheet_entries (recharge_id);

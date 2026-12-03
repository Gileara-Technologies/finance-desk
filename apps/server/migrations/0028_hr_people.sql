-- 0.17 Centra HR, step 1: the employee register (docs/HR-FRAMEWORK.md section 4, "People").
-- An employee is a person employed by the group, with a staff ID that is never reused. Their job is
-- kept as dated employment entries: a change (new job, transfer, new department) adds an entry from
-- its effective date, so the history is never overwritten. Reporting lines stay in reporting_lines.
-- Restricted details (date of birth, IDs, bank, pay) stay in the restricted vault.

-- The group-wide counter for staff IDs (AFH-YY-NNNN), one row per two-digit year.
CREATE TABLE employee_ids (
  year TEXT PRIMARY KEY,
  last INTEGER NOT NULL
);

CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  email_norm TEXT UNIQUE REFERENCES users (email_norm),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  other_names TEXT NOT NULL DEFAULT '',
  preferred_name TEXT NOT NULL DEFAULT '',
  work_email TEXT NOT NULL DEFAULT '',
  work_phone TEXT NOT NULL DEFAULT '',
  former_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  joined_on TEXT NOT NULL,
  left_on TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX employees_status ON employees (status);

CREATE TABLE employment (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  effective_from TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  org_unit_id TEXT REFERENCES org_units (id),
  department_code TEXT REFERENCES departments (code),
  job_title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('permanent', 'fixed_term', 'probation', 'contract', 'intern', 'national_service', 'casual')),
  work_location TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX employment_employee ON employment (employee_id, effective_from);
CREATE INDEX employment_entity ON employment (entity_id);

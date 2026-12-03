-- Centra HR 0.17, area 4 (docs/HR-0.17-PLAN.md, section A): positions, and reporting lines that
-- belong to staff records.
--
-- Until now a reporting line joined two Centra sign-ins, so staff without a sign-in could have no
-- line manager. A line now names the staff record (employee_id) where there is one, and keeps the
-- sign-in (email_norm) beside it where there is one. Finance's approvals keep finding a manager by
-- sign-in; HR finds lines by staff record. At least one of the two is always set, on each side.

-- Each company's positions: the jobs it has, who each reports to, and the job description.
CREATE TABLE positions (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  title TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  department_code TEXT,
  org_unit_id TEXT REFERENCES org_units (id),
  reports_to TEXT REFERENCES positions (id),
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX positions_entity ON positions (entity_id, active);

-- The position a job entry is for (optional: older entries have a title only).
ALTER TABLE employment ADD COLUMN position_id TEXT REFERENCES positions (id);

CREATE TABLE reporting_lines_v2 (
  id TEXT PRIMARY KEY,
  employee_id TEXT REFERENCES employees (id),
  email_norm TEXT,
  manager_employee_id TEXT REFERENCES employees (id),
  manager_norm TEXT,
  line TEXT NOT NULL CHECK (line IN ('operational', 'functional')),
  function_name TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (employee_id IS NOT NULL OR email_norm IS NOT NULL),
  CHECK (manager_employee_id IS NOT NULL OR manager_norm IS NOT NULL)
);
INSERT INTO reporting_lines_v2 (id, employee_id, email_norm, manager_employee_id, manager_norm, line, function_name, starts_on, ends_on, created_by, created_at)
  SELECT r.id,
         (SELECT e.id FROM employees e WHERE e.email_norm = r.email_norm),
         r.email_norm,
         (SELECT e.id FROM employees e WHERE e.email_norm = r.manager_norm),
         r.manager_norm,
         r.line, r.function_name, r.starts_on, r.ends_on, r.created_by, r.created_at
  FROM reporting_lines r;
DROP TABLE reporting_lines;
ALTER TABLE reporting_lines_v2 RENAME TO reporting_lines;
CREATE INDEX reporting_lines_person ON reporting_lines (email_norm, line, ends_on);
CREATE INDEX reporting_lines_employee ON reporting_lines (employee_id, line, ends_on);
CREATE INDEX reporting_lines_manager ON reporting_lines (manager_norm, ends_on);
CREATE INDEX reporting_lines_manager_employee ON reporting_lines (manager_employee_id, ends_on);

-- Someone standing in for a manager for a period (leave, a vacancy). Approvals and steps that would
-- go to the manager go to them instead, from starts_on to last_day inclusive. Both use Centra.
CREATE TABLE acting_managers (
  id TEXT PRIMARY KEY,
  manager_norm TEXT NOT NULL REFERENCES users (email_norm),
  acting_norm TEXT NOT NULL REFERENCES users (email_norm),
  starts_on TEXT NOT NULL,
  last_day TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ended_by TEXT,
  ended_at TEXT,
  CHECK (manager_norm <> acting_norm),
  CHECK (last_day >= starts_on)
);
CREATE INDEX acting_managers_manager ON acting_managers (manager_norm, starts_on);

-- A manager asks HR to change a line for someone in their team; HR approves or declines it.
CREATE TABLE line_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  line TEXT NOT NULL CHECK (line IN ('operational', 'functional')),
  manager_employee_id TEXT NOT NULL REFERENCES employees (id),
  function_name TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX line_requests_status ON line_requests (status, requested_at);

-- 0.17 Centra HR, step 1 continued: people ask for changes to their own details, and an HR officer
-- verifies them (docs/HR-FRAMEWORK.md, "Details change"). The request keeps the values before and
-- after, so the record's earlier values are never lost.
CREATE TABLE employee_detail_changes (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  requested_by TEXT NOT NULL,
  before_values TEXT NOT NULL,
  proposed TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX employee_detail_changes_employee ON employee_detail_changes (employee_id, status);
CREATE INDEX employee_detail_changes_status ON employee_detail_changes (status, created_at);

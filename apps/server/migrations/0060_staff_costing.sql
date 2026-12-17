-- Which cost centres a person's time is charged to (Release B). A person has one arrangement at a
-- time: one or more cost centres whose percentages total 100. A cost centre of another company is a
-- loan; the split says how much of them it is. A new arrangement from a date replaces the one before,
-- and the earlier ones stay as history. Rows of one arrangement share an arrangement_id.
CREATE TABLE staff_cost_splits (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  arrangement_id TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 100),
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX staff_cost_splits_employee ON staff_cost_splits (employee_id, effective_from);

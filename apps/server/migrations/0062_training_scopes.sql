-- Training scopes and self-paced courses (Release B).
-- A course is offered to: the whole group (no company), a company, one unit, one team, or one person.
-- scope_unit_id names the unit or team; scope_employee_id names the person.
ALTER TABLE training_courses ADD COLUMN scope_unit_id TEXT REFERENCES org_units (id);
ALTER TABLE training_courses ADD COLUMN scope_employee_id TEXT REFERENCES employees (id);
-- A self-paced course (a free Udemy course, say) has a link and no sessions. People report finishing
-- it with their certificate, and their line manager or HR verifies it.
ALTER TABLE training_courses ADD COLUMN link TEXT NOT NULL DEFAULT '';
ALTER TABLE training_courses ADD COLUMN self_paced INTEGER NOT NULL DEFAULT 0;

CREATE TABLE training_self_reports (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  course_id TEXT NOT NULL REFERENCES training_courses (id),
  completed_on TEXT NOT NULL,
  document_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'verified', 'declined')),
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX training_self_reports_employee ON training_self_reports (employee_id, status);
CREATE INDEX training_self_reports_status ON training_self_reports (status, created_at);

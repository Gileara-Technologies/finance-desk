-- Centra HR, step 4: onboarding and exit checklists, and the assets each person holds
-- (docs/HR-FRAMEWORK.md, 0.17 step 4).

-- The steps of each checklist. Group steps (no company) apply everywhere; a company's own steps are
-- added to them. `owner` says who does the step: hr (HR officers where the person works), employee,
-- rel:operational (their line manager) or office:<kind> (that office's holder for their company).
-- `due_days` counts from the start date (onboarding) or the leaving date (exit); a minus is before.
CREATE TABLE hr_checklist_templates (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('onboarding', 'exit')),
  entity_id TEXT REFERENCES entities (id),
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL,
  due_days INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One person's onboarding or exit. `anchor_on` is the start date or the leaving date.
CREATE TABLE hr_checklists (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  kind TEXT NOT NULL CHECK (kind IN ('onboarding', 'exit')),
  entity_id TEXT NOT NULL,
  anchor_on TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled')),
  started_by TEXT NOT NULL,
  started_at TEXT NOT NULL,
  closed_by TEXT,
  closed_at TEXT,
  close_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX hr_checklists_person ON hr_checklists (employee_id, started_at);
CREATE UNIQUE INDEX hr_checklists_one_open ON hr_checklists (employee_id, kind) WHERE status = 'open';

-- The steps copied onto a checklist when it starts, so later template changes don't rewrite it.
CREATE TABLE hr_checklist_tasks (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL REFERENCES hr_checklists (id),
  template_id TEXT,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL,
  assignee TEXT,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed', 'blocked', 'waived')),
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  done_by TEXT,
  done_at TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX hr_checklist_tasks_list ON hr_checklist_tasks (checklist_id, sort);

-- Equipment and other items issued to a person: from Finance's fixed asset register, or an item
-- that isn't on it (a key, an ID card). A fixed asset is held by one person at a time.
CREATE TABLE hr_asset_assignments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  fixed_asset_id TEXT REFERENCES fixed_assets (id),
  item TEXT NOT NULL,
  serial TEXT NOT NULL DEFAULT '',
  issued_on TEXT NOT NULL,
  condition_out TEXT NOT NULL DEFAULT '',
  expected_return_on TEXT,
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'returned', 'lost', 'written_off')),
  settled_on TEXT,
  condition_in TEXT NOT NULL DEFAULT '',
  settle_note TEXT NOT NULL DEFAULT '',
  issued_by TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  settled_by TEXT,
  settled_at TEXT
);
CREATE INDEX hr_asset_assignments_person ON hr_asset_assignments (employee_id, issued_on);
CREATE UNIQUE INDEX hr_asset_assignments_one_holder ON hr_asset_assignments (fixed_asset_id) WHERE status = 'held' AND fixed_asset_id IS NOT NULL;

-- The starting steps, for the whole group. HR admins change them in Checklist settings.
INSERT INTO hr_checklist_templates (id, kind, entity_id, title, detail, owner, due_days, sort, updated_by, updated_at) VALUES
  ('on-contract', 'onboarding', NULL, 'Prepare and sign the contract and offer letter', 'Add the signed copies to their personnel file.', 'hr', -3, 1, 'migration', datetime('now')),
  ('on-signin', 'onboarding', NULL, 'Open the Centra sign-in and work email', '', 'office:head_it', -1, 2, 'migration', datetime('now')),
  ('on-ready', 'onboarding', NULL, 'Get the desk, equipment and access ready', 'Issue equipment on their record so it is tracked.', 'rel:operational', -1, 3, 'migration', datetime('now')),
  ('on-welcome', 'onboarding', NULL, 'Welcome them, introduce the team and show them round', '', 'rel:operational', 0, 4, 'migration', datetime('now')),
  ('on-papers', 'onboarding', NULL, 'Give HR your identification, certificates and SSNIT number', 'Add them to your file in Centra HR.', 'employee', 3, 5, 'migration', datetime('now')),
  ('on-handbook', 'onboarding', NULL, 'Read the staff handbook and policies', '', 'employee', 5, 6, 'migration', datetime('now')),
  ('on-payroll', 'onboarding', NULL, 'Register with SSNIT and add to payroll', '', 'hr', 7, 7, 'migration', datetime('now')),
  ('on-objectives', 'onboarding', NULL, 'Agree the first objectives', '', 'rel:operational', 14, 8, 'migration', datetime('now')),
  ('on-checkin', 'onboarding', NULL, 'Hold the 30-day check-in', '', 'rel:operational', 30, 9, 'migration', datetime('now')),
  ('ex-letter', 'exit', NULL, 'File the resignation or termination letter', 'Add it to their personnel file.', 'hr', -14, 1, 'migration', datetime('now')),
  ('ex-plan', 'exit', NULL, 'Plan the handover and who covers the work', '', 'rel:operational', -10, 2, 'migration', datetime('now')),
  ('ex-handover', 'exit', NULL, 'Hand over work, files and passwords', '', 'employee', -3, 3, 'migration', datetime('now')),
  ('ex-finance', 'exit', NULL, 'Clear advances, petty cash and expenses', 'Before the final pay is worked out.', 'office:head_finance', -2, 4, 'migration', datetime('now')),
  ('ex-interview', 'exit', NULL, 'Hold the exit interview', '', 'hr', -2, 5, 'migration', datetime('now')),
  ('ex-return', 'exit', NULL, 'Return equipment, keys and the ID card', 'HR records each item as returned on their record.', 'employee', 0, 6, 'migration', datetime('now')),
  ('ex-pay', 'exit', NULL, 'Work out the final pay', 'Outstanding leave, deductions and anything owed.', 'hr', 0, 7, 'migration', datetime('now')),
  ('ex-letters', 'exit', NULL, 'Issue the relieving letter and certificate of service', '', 'hr', 0, 8, 'migration', datetime('now')),
  ('ex-signin', 'exit', NULL, 'Close the Centra sign-in and work email', 'On the leaving date.', 'office:head_it', 0, 9, 'migration', datetime('now'));

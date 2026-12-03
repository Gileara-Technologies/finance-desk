-- Centra HR, step 7: employee relations cases, attendance, and the settings attendance uses
-- (docs/HR-FRAMEWORK.md, 0.17 step 7). The HR dashboard and reports read existing tables.

-- A case: disciplinary, grievance, harassment or whistleblowing. Restricted: the person who raised
-- it, the investigator, and people with a vault grant (every opening by them logged). The person a
-- disciplinary case is about sees its outcome once decided. A whistleblower may stay anonymous:
-- their name is then shown only to vault holders.
CREATE TABLE hr_cases (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('disciplinary', 'grievance', 'harassment', 'whistleblower')),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  subject_employee_id TEXT REFERENCES employees (id),
  raised_by TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  investigator TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'awaiting_approval', 'decided', 'closed')),
  outcome_kind TEXT CHECK (outcome_kind IN ('no_case', 'resolved', 'advice', 'warning', 'final_warning', 'suspension', 'dismissal')),
  outcome TEXT NOT NULL DEFAULT '',
  flow_id TEXT,
  decided_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX hr_cases_status ON hr_cases (status, created_at);

CREATE TABLE hr_case_notes (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES hr_cases (id),
  note TEXT NOT NULL,
  by_email TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX hr_case_notes_case ON hr_case_notes (case_id, at);

-- Working hours used to mark someone late, for the group or one company (the nearest wins).
CREATE TABLE attendance_settings (
  id TEXT PRIMARY KEY,
  entity_id TEXT UNIQUE REFERENCES entities (id),
  work_start TEXT NOT NULL DEFAULT '08:00',
  work_end TEXT NOT NULL DEFAULT '17:00',
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes BETWEEN 0 AND 120),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO attendance_settings (id, entity_id, work_start, work_end, grace_minutes, updated_by, updated_at) VALUES ('group', NULL, '08:00', '17:00', 15, 'migration', datetime('now'));

-- One day's attendance for one person: clock-in and clock-out in local time (Ghana keeps UTC).
-- An HR correction keeps what was there before in `original`.
CREATE TABLE attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  day TEXT NOT NULL,
  clock_in TEXT,
  clock_out TEXT,
  late INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'hr', 'import')),
  note TEXT NOT NULL DEFAULT '',
  original TEXT,
  corrected_by TEXT,
  corrected_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (employee_id, day)
);
CREATE INDEX attendance_day ON attendance (day);

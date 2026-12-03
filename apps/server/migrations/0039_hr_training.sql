-- Centra HR 0.17, step 4: capacity development (docs/HR-0.17-PLAN.md, section D).
--
-- Training needs are raised by the person, their manager, HR, or from a review; the line manager
-- agrees them and HR plans them. HR keeps courses (some mandatory for a company, department or
-- position, some with a certificate that lapses) and sessions of those courses. People are booked
-- by HR or nominate themselves with their manager's agreement; attendance and the outcome are
-- recorded, and a certificate goes into the personnel file linked to its course.

-- A course. No entity means the whole group. `mandatory_for` says who must hold it: everyone in the
-- course's company (or the group), one department, or one position.
CREATE TABLE training_courses (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id),
  title TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'internal' CHECK (provider IN ('internal', 'external')),
  provider_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  mandatory_for TEXT NOT NULL DEFAULT 'none' CHECK (mandatory_for IN ('none', 'company', 'department', 'position')),
  mandatory_department TEXT,
  mandatory_position_id TEXT REFERENCES positions (id),
  -- How long its certificate stays valid; none means it does not lapse.
  valid_months INTEGER CHECK (valid_months BETWEEN 1 AND 120),
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE training_needs (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('skill', 'compliance', 'development')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  target_on TEXT,
  detail TEXT NOT NULL DEFAULT '',
  course_id TEXT REFERENCES training_courses (id),
  source TEXT NOT NULL CHECK (source IN ('self', 'manager', 'hr', 'review')),
  review_id TEXT,
  status TEXT NOT NULL DEFAULT 'raised' CHECK (status IN ('raised', 'agreed', 'declined', 'planned', 'done', 'dropped')),
  raised_by TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX training_needs_employee ON training_needs (employee_id, status);
CREATE INDEX training_needs_status ON training_needs (status, created_at);

CREATE TABLE training_sessions (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES training_courses (id),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  times TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  capacity INTEGER CHECK (capacity BETWEEN 1 AND 500),
  facilitator TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX training_sessions_course ON training_sessions (course_id, starts_on);

-- A place on a session. 'nominated' waits for the line manager; 'booked' holds a seat.
CREATE TABLE training_bookings (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES training_sessions (id),
  employee_id TEXT NOT NULL REFERENCES employees (id),
  need_id TEXT REFERENCES training_needs (id),
  status TEXT NOT NULL CHECK (status IN ('nominated', 'booked', 'declined', 'cancelled', 'attended', 'absent')),
  outcome TEXT CHECK (outcome IN ('passed', 'failed', 'completed')),
  outcome_note TEXT NOT NULL DEFAULT '',
  completed_on TEXT,
  certificate_document_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  nominated_by TEXT NOT NULL,
  decided_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, employee_id)
);
CREATE INDEX training_bookings_employee ON training_bookings (employee_id, status);

-- A certificate in the personnel file can name the course it proves.
ALTER TABLE employee_documents ADD COLUMN course_id TEXT REFERENCES training_courses (id);

-- A reviewer can name the training the person needs; it becomes an agreed need.
ALTER TABLE reviews ADD COLUMN training_need TEXT NOT NULL DEFAULT '';

-- Centra HR, step 6: recruitment (vacancies, candidates, applications, offers) and performance
-- (review cycles, reviews, probation reviews at 30, 60 and 90 days, and goals)
-- (docs/HR-FRAMEWORK.md, 0.17 step 6).

-- A vacancy is asked for by a manager and approved through the "Vacancy creation" chain before it
-- opens. Salary range in pesewas a month, if given.
CREATE TABLE vacancies (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  department_code TEXT,
  job_title TEXT NOT NULL,
  category TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  headcount INTEGER NOT NULL DEFAULT 1 CHECK (headcount BETWEEN 1 AND 50),
  budgeted INTEGER NOT NULL DEFAULT 1,
  salary_min_pesewas INTEGER,
  salary_max_pesewas INTEGER,
  description TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  hiring_manager TEXT NOT NULL,
  closes_on TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'on_hold', 'filled', 'cancelled', 'declined')),
  filled INTEGER NOT NULL DEFAULT 0,
  flow_id TEXT,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX vacancies_status ON vacancies (status, created_at);

-- People who applied. Kept apart from employees until hired.
CREATE TABLE candidates (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- A candidate's application to one vacancy, and the stage it has reached.
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  vacancy_id TEXT NOT NULL REFERENCES vacancies (id),
  candidate_id TEXT NOT NULL REFERENCES candidates (id),
  stage TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied', 'screening', 'interview', 'assessment', 'offer', 'hired', 'rejected', 'withdrawn')),
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  employee_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (vacancy_id, candidate_id)
);

-- Every move of an application and every note on it.
CREATE TABLE application_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications (id),
  stage TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  by_email TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX application_events_app ON application_events (application_id, at);

-- An offer of pay and a start date, approved through the "Offers" chain, then answered by the
-- candidate. On acceptance HR hires them: the employee record, starting pay and onboarding follow.
CREATE TABLE offers (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications (id),
  grade TEXT NOT NULL DEFAULT '',
  basic_pesewas INTEGER NOT NULL CHECK (basic_pesewas >= 0),
  allowances TEXT NOT NULL DEFAULT '[]',
  starts_on TEXT NOT NULL,
  outside_band INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn', 'accepted', 'rejected')),
  flow_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX offers_application ON offers (application_id, created_at);

-- A round of reviews for a company (or the group): mid-year or annual.
CREATE TABLE review_cycles (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mid_year', 'annual')),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  self_due TEXT NOT NULL,
  manager_due TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One review of one person: their own view, then their reviewer's with a rating, then their
-- acknowledgement. Probation reviews carry the reviewer's recommendation; at 90 days a
-- recommendation goes through the "Probation" chain.
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('mid_year', 'annual', 'probation_30', 'probation_60', 'probation_90')),
  cycle_id TEXT REFERENCES review_cycles (id),
  employee_id TEXT NOT NULL REFERENCES employees (id),
  reviewer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'self' CHECK (status IN ('self', 'manager', 'acknowledge', 'done', 'cancelled')),
  due_on TEXT NOT NULL,
  self_comments TEXT NOT NULL DEFAULT '',
  self_rating INTEGER CHECK (self_rating BETWEEN 1 AND 5),
  manager_comments TEXT NOT NULL DEFAULT '',
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  recommendation TEXT CHECK (recommendation IN ('confirm', 'extend', 'end')),
  employee_comment TEXT NOT NULL DEFAULT '',
  self_at TEXT,
  manager_at TEXT,
  acknowledged_at TEXT,
  flow_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (employee_id, kind, cycle_id)
);
CREATE INDEX reviews_reviewer ON reviews (reviewer, status);
CREATE INDEX reviews_employee ON reviews (employee_id, due_on);

-- Goals agreed between a person and their manager, optionally for a cycle.
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  cycle_id TEXT REFERENCES review_cycles (id),
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  weight INTEGER NOT NULL DEFAULT 0 CHECK (weight BETWEEN 0 AND 100),
  due_on TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'met', 'partly_met', 'missed', 'dropped')),
  progress TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX goals_employee ON goals (employee_id, created_at);

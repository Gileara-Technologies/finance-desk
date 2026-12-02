-- 0.16: the suite's shared core. Roles per module, modules per company, the organisation
-- (org units, departments, offices and their holders, reporting lines), approval chains
-- taken from the authority matrix, and the restricted vault with its read log.

-- Finance roles stay in memberships. HR and Procurement roles live here, per company or component.
CREATE TABLE module_roles (
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('hr', 'procurement')),
  role TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (email_norm, entity_id, module)
);
CREATE INDEX module_roles_entity ON module_roles (entity_id, module);

-- A company can switch a module off. No row means on.
CREATE TABLE entity_modules (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement')),
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, module)
);

-- Group functions, independent offices and business units that sit inside a Centra unit.
CREATE TABLE org_units (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  parent_id TEXT REFERENCES org_units (id),
  classification TEXT NOT NULL CHECK (classification IN ('independent_office', 'group_function', 'business_unit', 'department')),
  reports_to TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX org_units_entity ON org_units (entity_id);

-- The shared department list. Each department's code is also its cost centre suffix (GIL-FIN).
CREATE TABLE departments (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
INSERT INTO departments (code, name, sort) VALUES
  ('EXE', 'Executive Office', 1),
  ('HR', 'Human Resources', 2),
  ('FIN', 'Finance & Accounting', 3),
  ('LEG', 'Legal & Compliance', 4),
  ('ADM', 'Administration & Facilities', 5),
  ('PRC', 'Procurement & Supply Chain', 6),
  ('IT', 'Information Technology', 7),
  ('MKC', 'Marketing & Communications', 8),
  ('PDV', 'Product Development', 9),
  ('ENG', 'Engineering & Infrastructure', 10),
  ('LGF', 'Logistics & Fleet', 11),
  ('AUD', 'Internal Audit & Security', 12);

-- Leadership offices. Group offices sit on the holding company; Company MD and HR lead on each
-- subsidiary; Component Manager on each component. Approvals name offices, not people.
CREATE TABLE offices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  org_unit_id TEXT REFERENCES org_units (id),
  independent INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (kind, entity_id)
);

-- Who holds an office, from and to. The current holder has no end date (or one in the future).
CREATE TABLE office_holders (
  id TEXT PRIMARY KEY,
  office_id TEXT NOT NULL REFERENCES offices (id),
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX office_holders_office ON office_holders (office_id, ends_on);
CREATE INDEX office_holders_person ON office_holders (email_norm);

-- Two lines per person: the operational manager, and a functional supervisor where dual-hatted.
CREATE TABLE reporting_lines (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  manager_norm TEXT NOT NULL REFERENCES users (email_norm),
  line TEXT NOT NULL CHECK (line IN ('operational', 'functional')),
  function_name TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX reporting_lines_person ON reporting_lines (email_norm, line, ends_on);
CREATE INDEX reporting_lines_manager ON reporting_lines (manager_norm, ends_on);

-- Approval chains: who initiates, reviews, recommends and approves, per governance area.
CREATE TABLE approval_chains (
  id TEXT PRIMARY KEY,
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement')),
  area TEXT NOT NULL,
  title TEXT NOT NULL,
  conditions TEXT NOT NULL DEFAULT '{}',
  steps TEXT NOT NULL,
  record_keeper TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX approval_chains_area ON approval_chains (area, sort);

-- Every change to a chain, with what it was before.
CREATE TABLE approval_chain_changes (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL,
  before TEXT,
  after TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL
);
CREATE INDEX approval_chain_changes_chain ON approval_chain_changes (chain_id, changed_at);

-- The restricted vault: personal and pay details, apart from the ordinary record.
CREATE TABLE restricted_records (
  email_norm TEXT PRIMARY KEY REFERENCES users (email_norm),
  data TEXT NOT NULL DEFAULT '{}',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Named people who may open other people's restricted records.
CREATE TABLE vault_grants (
  email_norm TEXT PRIMARY KEY REFERENCES users (email_norm),
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL
);

-- Every read or change of someone else's restricted record, with the reason given.
CREATE TABLE restricted_reads (
  id TEXT PRIMARY KEY,
  reader TEXT NOT NULL,
  subject TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('read', 'update')),
  fields TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE INDEX restricted_reads_at ON restricted_reads (at);
CREATE INDEX restricted_reads_subject ON restricted_reads (subject, at);

-- Today's "Company MD" setting becomes the first holder of each company's MD office.
INSERT INTO offices (id, kind, title, entity_id, sort)
  SELECT 'company_md@' || id, 'company_md', 'Company MD', id, 20 FROM entities WHERE kind = 'subsidiary';
INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at)
  SELECT lower(hex(randomblob(16))), 'company_md@' || s.entity_id, u.email_norm, substr(datetime('now'), 1, 10), 'migration', datetime('now')
  FROM settings s
  JOIN entities e ON e.id = s.entity_id AND e.kind = 'subsidiary'
  JOIN users u ON lower(u.email) = lower(trim(json_extract(s.data, '$.mdEmail')))
  WHERE trim(COALESCE(json_extract(s.data, '$.mdEmail'), '')) <> '';

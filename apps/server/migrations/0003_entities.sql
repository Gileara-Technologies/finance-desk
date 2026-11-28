-- The AFH group as a tree of units: holding -> subsidiaries -> component services.
-- Every record now belongs to a unit (entity_id). People get roles on units, and a role
-- covers every unit beneath it.

CREATE TABLE entities (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('holding', 'subsidiary', 'component')),
  name TEXT NOT NULL,
  legal_name TEXT,
  prefix TEXT NOT NULL UNIQUE,
  settings TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX entities_parent ON entities (parent_id);

INSERT INTO entities (id, parent_id, kind, name, legal_name, prefix, sort, created_at) VALUES
  ('afh', NULL, 'holding', 'AFH Global Holdings', 'AFH Global Holdings Limited', 'AFH', 0, '2026-11-28T00:00:00Z'),
  ('gileara', 'afh', 'subsidiary', 'Gileara', COALESCE((SELECT json_extract(data, '$.legalName') FROM settings WHERE company = 'gileara'), 'Gileara Technologies Limited'), 'GIL', 1, '2026-11-28T00:00:00Z'),
  ('gileara-technologies', 'gileara', 'component', 'Gileara Technologies', NULL, 'GTC', 1, '2026-11-28T00:00:00Z'),
  ('gileara-marketing', 'gileara', 'component', 'Gileara Marketing', NULL, 'GMK', 2, '2026-11-28T00:00:00Z'),
  ('fortitier', 'afh', 'subsidiary', 'Fortitier', 'Fortitier Logistics Limited', 'FOR', 2, '2026-11-28T00:00:00Z'),
  ('salvation', 'afh', 'subsidiary', 'Salvation', 'Salvation Inc Limited', 'SAL', 3, '2026-11-28T00:00:00Z');

-- Records move from "company" to "entity_id".
ALTER TABLE settings RENAME COLUMN company TO entity_id;
ALTER TABLE catalogue RENAME COLUMN company TO entity_id;
ALTER TABLE clients RENAME COLUMN company TO entity_id;
ALTER TABLE invoices RENAME COLUMN company TO entity_id;
ALTER TABLE assets RENAME COLUMN company TO entity_id;

-- Gileara's settings and catalogue stay on Gileara (components inherit them).
-- Its invoices and clients belong to Gileara Technologies.
UPDATE clients SET entity_id = 'gileara-technologies' WHERE entity_id = 'gileara';
UPDATE invoices SET entity_id = 'gileara-technologies' WHERE entity_id = 'gileara';

-- One series per unit, per kind (invoice or expense), per year.
CREATE TABLE series_v2 (
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('invoice', 'expense')),
  year INTEGER NOT NULL,
  last INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (entity_id, kind, year)
);
INSERT INTO series_v2 (entity_id, kind, year, last)
  SELECT 'gileara-technologies', 'invoice', year, last FROM series WHERE company = 'gileara';
DROP TABLE series;
ALTER TABLE series_v2 RENAME TO series;

-- People and their roles on units.
CREATE TABLE users (
  email_norm TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE memberships (
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'staff', 'approver', 'finance', 'admin')),
  PRIMARY KEY (email_norm, entity_id)
);
INSERT INTO users (email_norm, email, created_at) SELECT email_norm, email, added_at FROM approved_emails;
INSERT INTO memberships (email_norm, entity_id, role)
  SELECT email_norm, CASE WHEN email_norm = 'rodneygileara@gmail.com' THEN 'afh' ELSE 'gileara' END, 'admin' FROM approved_emails;
DROP TABLE approved_emails;

-- Expenditure requests. The number is assigned on submit.
CREATE TABLE expenditures (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT UNIQUE,
  year INTEGER,
  seq INTEGER,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'cancelled', 'paid')),
  data TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (entity_id, year, seq)
);
CREATE INDEX expenditures_entity_updated ON expenditures (entity_id, updated_at);

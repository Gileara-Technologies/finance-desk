-- Departments and teams (decided 2026-12-16). A company has Service Units (Finance, HR,
-- Procurement...) and Component Units (the parts that serve clients, such as Gileara
-- Technologies), each with teams. A component is a department of its company, not a company.
--
-- They are org_units rows: unit_type says which kind, and a team's parent_id names its department.
-- An older component "company" is turned into a department by the app (an admin presses the
-- button in HR, Departments and teams), which sets entities.merged_into and moves its records.
--
-- Each CREATE TRIGGER body is kept on a single line (see 0047).

ALTER TABLE org_units ADD COLUMN unit_type TEXT NOT NULL DEFAULT '';
ALTER TABLE org_units ADD COLUMN head_norm TEXT;
UPDATE org_units SET unit_type = 'service' WHERE classification IN ('group_function', 'independent_office', 'department');
UPDATE org_units SET unit_type = 'component' WHERE classification = 'business_unit';

-- Members a Projects department got from HR, so the sync never removes one added in Projects.
ALTER TABLE pm_department_members ADD COLUMN source TEXT NOT NULL DEFAULT '';

CREATE TABLE org_unit_members (
  org_unit_id TEXT NOT NULL REFERENCES org_units (id) ON DELETE CASCADE,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (org_unit_id, email_norm)
);
CREATE INDEX org_unit_members_person ON org_unit_members (email_norm);

ALTER TABLE entities ADD COLUMN merged_into TEXT REFERENCES entities (id);

-- Which department raised a document.
ALTER TABLE invoices ADD COLUMN department_id TEXT;
ALTER TABLE quotes ADD COLUMN department_id TEXT;
ALTER TABLE clients ADD COLUMN department_id TEXT;
ALTER TABLE invoice_requests ADD COLUMN department_id TEXT;
ALTER TABLE expenditures ADD COLUMN department_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN department_id TEXT;

-- Projects departments that mirror an HR department or team.
ALTER TABLE pm_departments ADD COLUMN org_unit_id TEXT;
CREATE UNIQUE INDEX pm_departments_org_unit ON pm_departments (org_unit_id) WHERE org_unit_id IS NOT NULL;

-- The append-only records may move in one case only: from a unit to the company it was merged
-- into, with nothing else changed.
DROP TRIGGER trg_activity_no_update;
CREATE TRIGGER trg_activity_no_update
BEFORE UPDATE ON activity
WHEN NOT COALESCE(NEW.entity_id = (SELECT merged_into FROM entities WHERE id = OLD.entity_id), 0)
BEGIN SELECT RAISE(ABORT, 'activity audit log is immutable and cannot be updated'); END;

DROP TRIGGER trg_inv_stock_movements_no_update;
CREATE TRIGGER trg_inv_stock_movements_no_update
BEFORE UPDATE ON inv_stock_movements
WHEN NOT COALESCE(NEW.entity_id = (SELECT merged_into FROM entities WHERE id = OLD.entity_id), 0)
BEGIN SELECT RAISE(ABORT, 'inv_stock_movements is immutable and cannot be updated'); END;

DROP TRIGGER trg_journals_no_update;
CREATE TRIGGER trg_journals_no_update
BEFORE UPDATE ON journals
WHEN NOT (
  OLD.reversed_by IS NULL
  AND NEW.reversed_by IS NOT NULL
  AND NEW.id IS OLD.id
  AND NEW.entity_id IS OLD.entity_id
  AND NEW.number IS OLD.number
  AND NEW.on_date IS OLD.on_date
  AND NEW.memo IS OLD.memo
  AND NEW.lines IS OLD.lines
  AND NEW.reverses IS OLD.reverses
  AND NEW.created_by IS OLD.created_by
  AND NEW.created_at IS OLD.created_at
)
AND NOT (
  NEW.entity_id IS (SELECT merged_into FROM entities WHERE id = OLD.entity_id)
  AND NEW.id IS OLD.id
  AND NEW.number IS OLD.number
  AND NEW.on_date IS OLD.on_date
  AND NEW.memo IS OLD.memo
  AND NEW.lines IS OLD.lines
  AND NEW.reverses IS OLD.reverses
  AND NEW.reversed_by IS OLD.reversed_by
  AND NEW.created_by IS OLD.created_by
  AND NEW.created_at IS OLD.created_at
)
BEGIN SELECT RAISE(ABORT, 'journals is immutable except setting reversed_by once'); END;

-- Failed tries at signing in with the authenticator app alone, to limit guessing.
CREATE TABLE totp_attempts (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX totp_attempts_person ON totp_attempts (email_norm, at);

-- One role model for every module (decided 2026-12-04). A person holds one role per unit (Staff,
-- Manager or Admin) and may be on a module's team (Finance, HR, Procurement). A role covers the
-- unit and every unit beneath it. memberships (Finance) and module_roles (HR, Procurement) are
-- now written from this table only, so the existing permission checks keep working.
-- Developer: reaches every part of Centra on every company, but not the private vault.

CREATE TABLE access_roles (
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  role TEXT NOT NULL CHECK (role IN ('staff', 'manager', 'admin')),
  finance_team INTEGER NOT NULL DEFAULT 0,
  hr_team INTEGER NOT NULL DEFAULT 0,
  procurement_team INTEGER NOT NULL DEFAULT 0,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (email_norm, entity_id)
);
CREATE INDEX access_roles_entity ON access_roles (entity_id);

ALTER TABLE users ADD COLUMN developer INTEGER NOT NULL DEFAULT 0;

-- Carry every current role over. Finance Viewer, Approver and Finance become Manager (Finance also
-- joins the Finance team); HR Manager and Procurement Approver become Manager; HR officers and HR
-- admins join the HR team; buyers and Procurement admins join the Procurement team.
INSERT INTO access_roles (email_norm, entity_id, role, finance_team, hr_team, procurement_team, granted_by, granted_at)
SELECT k.email_norm, k.entity_id,
  CASE
    WHEN f.role = 'admin' THEN 'admin'
    WHEN f.role IN ('viewer', 'approver', 'finance') OR h.role = 'manager' OR p.role = 'approver' THEN 'manager'
    ELSE 'staff'
  END,
  CASE WHEN f.role = 'finance' THEN 1 ELSE 0 END,
  CASE WHEN h.role IN ('officer', 'admin') THEN 1 ELSE 0 END,
  CASE WHEN p.role IN ('buyer', 'admin') THEN 1 ELSE 0 END,
  'migration 0040', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT email_norm, entity_id FROM memberships UNION SELECT email_norm, entity_id FROM module_roles) k
LEFT JOIN memberships f ON f.email_norm = k.email_norm AND f.entity_id = k.entity_id
LEFT JOIN module_roles h ON h.email_norm = k.email_norm AND h.entity_id = k.entity_id AND h.module = 'hr'
LEFT JOIN module_roles p ON p.email_norm = k.email_norm AND p.entity_id = k.entity_id AND p.module = 'procurement';

-- Write the module roles from the new table (the same rules as deriveRoles in src/access.ts).
DELETE FROM memberships;
INSERT INTO memberships (email_norm, entity_id, role)
SELECT email_norm, entity_id,
  CASE WHEN role = 'admin' THEN 'admin' WHEN finance_team = 1 THEN 'finance' WHEN role = 'manager' THEN 'approver' ELSE 'staff' END
FROM access_roles;

DELETE FROM module_roles;
INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at)
SELECT email_norm, entity_id, 'hr',
  CASE WHEN role = 'admin' OR hr_team = 1 THEN 'admin' WHEN role = 'manager' THEN 'manager' ELSE 'employee' END,
  granted_by, granted_at
FROM access_roles;
INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at)
SELECT email_norm, entity_id, 'procurement',
  CASE WHEN role = 'admin' OR procurement_team = 1 THEN 'admin' WHEN role = 'manager' THEN 'approver' ELSE 'requester' END,
  granted_by, granted_at
FROM access_roles;

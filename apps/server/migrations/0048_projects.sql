-- Centra Projects (Package 6 migration):
-- Project, department, and task management domain with per-department workflows,
-- cross-department assignments, comments, R2 attachments, immutable activity logs,
-- and suite module/role registration for "projects".

-- ---- 1. Register "projects" in suite access and module tables ----

ALTER TABLE access_roles ADD COLUMN projects_team INTEGER NOT NULL DEFAULT 0;

-- Recreate module_roles to allow module = 'projects' in CHECK constraint.
CREATE TABLE module_roles_new (
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('hr', 'procurement', 'inventory', 'projects')),
  role TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (email_norm, entity_id, module)
);
INSERT INTO module_roles_new (email_norm, entity_id, module, role, granted_by, granted_at)
  SELECT email_norm, entity_id, module, role, granted_by, granted_at FROM module_roles;
DROP TABLE module_roles;
ALTER TABLE module_roles_new RENAME TO module_roles;
CREATE INDEX module_roles_entity ON module_roles (entity_id, module);

-- Backfill projects module_roles from access_roles (mirrors deriveRoles in src/access.ts).
INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at)
SELECT email_norm, entity_id, 'projects',
  CASE
    WHEN role = 'admin' THEN 'admin'
    WHEN role = 'manager' THEN 'manager'
    WHEN projects_team = 1 THEN 'lead'
    ELSE 'staff'
  END,
  granted_by, granted_at
FROM access_roles;

-- Recreate entity_modules to allow module = 'projects' in CHECK constraint.
CREATE TABLE entity_modules_new (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement', 'inventory', 'projects')),
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, module)
);
INSERT INTO entity_modules_new (entity_id, module, enabled, updated_by, updated_at)
  SELECT entity_id, module, enabled, updated_by, updated_at FROM entity_modules;
DROP TABLE entity_modules;
ALTER TABLE entity_modules_new RENAME TO entity_modules;

-- Recreate approval_chains to allow module = 'projects' in CHECK constraint.
CREATE TABLE approval_chains_new (
  id TEXT PRIMARY KEY,
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement', 'inventory', 'projects')),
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
INSERT INTO approval_chains_new (id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at)
  SELECT id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at FROM approval_chains;
DROP TABLE approval_chains;
ALTER TABLE approval_chains_new RENAME TO approval_chains;
CREATE INDEX approval_chains_area ON approval_chains (area, sort);

-- ---- 2. Departments & Department Members ----

CREATE TABLE pm_departments (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  head_user_id TEXT,
  workflow_statuses TEXT NOT NULL DEFAULT '[{"id":"BACKLOG","label":"Backlog"},{"id":"TODO","label":"To do"},{"id":"IN_PROGRESS","label":"In progress"},{"id":"IN_REVIEW","label":"In review"},{"id":"TESTING","label":"Testing"},{"id":"BLOCKED","label":"Blocked"},{"id":"COMPLETED","label":"Completed"}]',
  created_at TEXT NOT NULL,
  UNIQUE (entity_id, name)
);
CREATE INDEX pm_departments_entity ON pm_departments (entity_id, name);

CREATE TABLE pm_department_members (
  department_id TEXT NOT NULL REFERENCES pm_departments (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (department_id, user_id)
);
CREATE INDEX pm_department_members_user ON pm_department_members (user_id, department_id);

-- ---- 3. Projects, Project Members & Immutable Project Activity ----

CREATE TABLE pm_projects (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  manager_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED')),
  start_date TEXT,
  due_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX pm_projects_entity ON pm_projects (entity_id, status, updated_at);
CREATE INDEX pm_projects_manager ON pm_projects (manager_user_id);

CREATE TABLE pm_project_members (
  project_id TEXT NOT NULL REFERENCES pm_projects (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX pm_project_members_user ON pm_project_members (user_id, project_id);

CREATE TABLE pm_project_activity (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX pm_project_activity_project ON pm_project_activity (project_id, created_at);

-- ---- 4. Tasks, Cross-Department Links, Assignments, Comments, Attachments & Activity ----

CREATE TABLE pm_tasks (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 240),
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('INDIVIDUAL', 'DEPARTMENT', 'CROSS_DEPARTMENT')),
  visibility TEXT NOT NULL CHECK (visibility IN ('PUBLIC', 'DEPARTMENT', 'PRIVATE')),
  status TEXT NOT NULL DEFAULT 'TODO' CHECK (status IN (
    'BACKLOG', 'NEW', 'TODO', 'IN_PROGRESS', 'IN_REVIEW',
    'TESTING', 'BUSINESS_ACCEPTANCE', 'COMPLETED', 'BLOCKED', 'CLOSED'
  )),
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
  creator_user_id TEXT NOT NULL,
  department_id TEXT REFERENCES pm_departments (id) ON DELETE SET NULL,
  project_id TEXT REFERENCES pm_projects (id) ON DELETE SET NULL,
  primary_assignee_id TEXT,
  start_date TEXT,
  due_date TEXT,
  labels TEXT NOT NULL DEFAULT '[]',
  completed_at TEXT,
  closed_at TEXT,
  closed_by_id TEXT,
  closure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date),
  CHECK ((category = 'DEPARTMENT' AND department_id IS NOT NULL) OR category <> 'DEPARTMENT')
);
CREATE INDEX pm_tasks_entity_status ON pm_tasks (entity_id, status, priority, updated_at);
CREATE INDEX pm_tasks_creator ON pm_tasks (creator_user_id, created_at);
CREATE INDEX pm_tasks_department ON pm_tasks (department_id, status) WHERE department_id IS NOT NULL;
CREATE INDEX pm_tasks_project ON pm_tasks (project_id, status) WHERE project_id IS NOT NULL;
CREATE INDEX pm_tasks_active_due ON pm_tasks (due_date) WHERE status NOT IN ('COMPLETED', 'CLOSED');
CREATE INDEX pm_tasks_completed_archive ON pm_tasks (completed_at) WHERE status = 'COMPLETED';

CREATE TABLE pm_task_departments (
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES pm_departments (id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, department_id)
);
CREATE INDEX pm_task_departments_dept ON pm_task_departments (department_id, task_id);

CREATE TABLE pm_task_assignments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  responsibility TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED')),
  assigned_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, user_id)
);
CREATE INDEX pm_task_assignments_user ON pm_task_assignments (user_id, task_id);
CREATE INDEX pm_task_assignments_task ON pm_task_assignments (task_id, created_at);

CREATE TABLE pm_assignment_activity (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL,
  actor_user_id TEXT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX pm_assignment_activity_assignment ON pm_assignment_activity (assignment_id, created_at);

CREATE TABLE pm_task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  created_at TEXT NOT NULL
);
CREATE INDEX pm_task_comments_task ON pm_task_comments (task_id, created_at);

CREATE TABLE pm_task_activity (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX pm_task_activity_task ON pm_task_activity (task_id, created_at);

CREATE TABLE pm_task_attachments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  added_by_id TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  r2_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX pm_task_attachments_task ON pm_task_attachments (task_id, created_at);

-- ---- 5. Immutability triggers on audit / activity tables ----
-- Each trigger body is kept on a single line so migration splitters matching /;\s*$/m
-- execute each CREATE TRIGGER as a single statement.

CREATE TRIGGER trg_pm_project_activity_no_update
BEFORE UPDATE ON pm_project_activity
BEGIN SELECT RAISE(ABORT, 'pm_project_activity is immutable and cannot be updated'); END;

CREATE TRIGGER trg_pm_project_activity_no_delete
BEFORE DELETE ON pm_project_activity
BEGIN SELECT RAISE(ABORT, 'pm_project_activity is immutable and cannot be deleted'); END;

CREATE TRIGGER trg_pm_task_activity_no_update
BEFORE UPDATE ON pm_task_activity
BEGIN SELECT RAISE(ABORT, 'pm_task_activity is immutable and cannot be updated'); END;

CREATE TRIGGER trg_pm_task_activity_no_delete
BEFORE DELETE ON pm_task_activity
BEGIN SELECT RAISE(ABORT, 'pm_task_activity is immutable and cannot be deleted'); END;

CREATE TRIGGER trg_pm_assignment_activity_no_update
BEFORE UPDATE ON pm_assignment_activity
BEGIN SELECT RAISE(ABORT, 'pm_assignment_activity is immutable and cannot be updated'); END;

CREATE TRIGGER trg_pm_assignment_activity_no_delete
BEFORE DELETE ON pm_assignment_activity
BEGIN SELECT RAISE(ABORT, 'pm_assignment_activity is immutable and cannot be deleted'); END;

-- Centra Projects v1.0 upgrades:
-- 1. Subtasks / checklists (`pm_task_subtasks`)
-- 2. Task dependencies (`pm_task_dependencies`)
-- 3. Recurring operational tasks (`pm_tasks.recurrence_rule`, `pm_tasks.recurrence_parent_id`)

CREATE TABLE pm_task_subtasks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  completed_by TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX pm_task_subtasks_task ON pm_task_subtasks (task_id, position, created_at);

CREATE TABLE pm_task_dependencies (
  task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES pm_tasks (id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX pm_task_dependencies_depends_on ON pm_task_dependencies (depends_on_task_id);

ALTER TABLE pm_tasks ADD COLUMN recurrence_rule TEXT NOT NULL DEFAULT 'none';
ALTER TABLE pm_tasks ADD COLUMN recurrence_parent_id TEXT;
CREATE INDEX pm_tasks_recurrence_parent ON pm_tasks (recurrence_parent_id) WHERE recurrence_parent_id IS NOT NULL;

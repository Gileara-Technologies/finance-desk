-- Centra Projects (Package 6 parity): Product feedback & bug reports inbox.

CREATE TABLE IF NOT EXISTS pm_feedback (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'feature', 'ux', 'other')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  page_path TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'triaged', 'resolved', 'closed')),
  submitted_by TEXT NOT NULL,
  resolved_by TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS pm_feedback_entity_created_idx
  ON pm_feedback (entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS pm_feedback_entity_status_idx
  ON pm_feedback (entity_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS pm_feedback_submitted_by_idx
  ON pm_feedback (submitted_by, created_at DESC);

-- Files attached to a record: receipts, quotes, contracts, delivery notes. The bytes live in R2
-- (binding FILES) under `key`; this row says what the file is, whose record it belongs to and
-- who added it. Removing a file hides it and keeps it (removed_at, removed_by), so the record's
-- history stays complete.
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  record_kind TEXT NOT NULL CHECK (record_kind IN ('expense', 'invoice', 'request')),
  record_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0),
  sha256 TEXT NOT NULL,
  object_key TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  removed_at TEXT,
  removed_by TEXT
);
CREATE INDEX attachments_record ON attachments (record_kind, record_id, uploaded_at);

-- People: a display name and a job title (their role in the company, not their Centra role).
ALTER TABLE users ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN updated_at TEXT;

-- Who did what, when. One row per action; the summary never holds an amount or account number.
CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  entity_id TEXT,
  kind TEXT NOT NULL,
  record_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX activity_entity_at ON activity (entity_id, at);
CREATE INDEX activity_record ON activity (record_id, at);

-- In-app notices for one person. Email copies are sent separately and may fail; these do not.
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL,
  entity_id TEXT,
  kind TEXT NOT NULL,
  record_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_person ON notifications (email_norm, created_at);

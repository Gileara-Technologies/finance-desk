-- 0.16: lock-screen notices. One row per device that turned them on (its push service address).
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  endpoint TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_ok_at TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_person ON push_subscriptions (email_norm);

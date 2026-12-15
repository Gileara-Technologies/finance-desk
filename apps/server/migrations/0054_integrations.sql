-- Discord-First Integrations Hub: Discord channel webhooks, generic HMAC-signed
-- outgoing webhooks, and module-scoped revocable API keys.

CREATE TABLE IF NOT EXISTS integrations_webhooks (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('discord', 'webhook')),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT,
  events TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  last_status INTEGER,
  last_error TEXT,
  last_sent_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_integrations_webhooks_entity
  ON integrations_webhooks (entity_id, active);

CREATE TABLE IF NOT EXISTS integrations_api_keys (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_integrations_api_keys_entity
  ON integrations_api_keys (entity_id, active);

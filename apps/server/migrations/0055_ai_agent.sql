-- Centra AI agent (stage 0): a run log, a tool-call log and server-held proposals.
-- Metadata only (decision 7): no prompts, no replies, no free text. Arguments are stored redacted.
-- Kept 12 months, then removed by the daily cleanup.

CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  model TEXT NOT NULL,
  level TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ms INTEGER NOT NULL DEFAULT 0,
  steps INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL DEFAULT 'started'
);
CREATE INDEX idx_ai_runs_person ON ai_runs (email_norm, started_at);
CREATE INDEX idx_ai_runs_unit ON ai_runs (unit_id, started_at);

CREATE TABLE ai_tool_calls (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  tool TEXT NOT NULL,
  tier TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  args TEXT NOT NULL DEFAULT '{}',
  rows INTEGER,
  ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ai_tool_calls_run ON ai_tool_calls (run_id);

CREATE TABLE ai_proposals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  email_norm TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  tier TEXT NOT NULL,
  args TEXT NOT NULL,
  preview TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  record_id TEXT,
  message TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_ai_proposals_person ON ai_proposals (email_norm, created_at);
CREATE INDEX idx_ai_proposals_run ON ai_proposals (run_id);

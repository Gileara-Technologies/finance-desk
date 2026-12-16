-- Track token and Neuron usage per Centra AI run for daily/monthly spend-ceiling enforcement.
ALTER TABLE ai_runs ADD COLUMN tokens_in INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_runs ADD COLUMN tokens_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_runs ADD COLUMN neurons INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_ai_runs_started ON ai_runs (started_at);

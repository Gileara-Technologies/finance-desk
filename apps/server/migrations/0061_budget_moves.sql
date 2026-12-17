-- Changes to a budget after it was set (Release B): top-ups, reallocations between lines, cuts, and
-- carry-overs of what a line left unspent last year. The line amounts themselves change when a move
-- is applied; this ledger says why, by whom and when.
CREATE TABLE budget_moves (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  year INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('top_up', 'reallocate', 'cut', 'carry_over')),
  from_line TEXT NOT NULL DEFAULT '',
  to_line TEXT NOT NULL DEFAULT '',
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  reason TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX budget_moves_unit ON budget_moves (entity_id, year, recorded_at);

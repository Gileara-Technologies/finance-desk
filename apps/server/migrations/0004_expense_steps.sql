-- Expenditure moves one named step at a time. The old short statuses fold in:
-- submitted was waiting for endorsement; approved was waiting for payment.
CREATE TABLE expenditures_v2 (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT UNIQUE,
  year INTEGER,
  seq INTEGER,
  status TEXT NOT NULL CHECK (status IN (
    'draft', 'returned', 'endorsement', 'ops', 'verification', 'authorisation',
    'payment', 'paid', 'reconciled', 'rejected', 'cancelled'
  )),
  data TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (entity_id, year, seq)
);

INSERT INTO expenditures_v2 (id, entity_id, number, year, seq, status, data, requested_by, created_at, updated_at)
SELECT id, entity_id, number, year, seq,
  CASE status
    WHEN 'submitted' THEN 'endorsement'
    WHEN 'approved' THEN 'payment'
    ELSE status
  END,
  data, requested_by, created_at, updated_at
FROM expenditures;

DROP TABLE expenditures;
ALTER TABLE expenditures_v2 RENAME TO expenditures;
CREATE INDEX expenditures_entity_updated ON expenditures (entity_id, updated_at);

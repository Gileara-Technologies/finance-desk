-- Manual journals: adjustments the register cannot make by itself (depreciation, accruals,
-- paying withholding to the GRA, reclassifying a bank line). Never edited or deleted: a mistake
-- is reversed by another journal.
CREATE TABLE journals (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT NOT NULL,
  on_date TEXT NOT NULL,
  memo TEXT NOT NULL,
  lines TEXT NOT NULL,
  reverses TEXT,
  reversed_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX journals_by_company ON journals (entity_id, on_date);
CREATE UNIQUE INDEX journals_number ON journals (entity_id, number);

-- Closed months, per legal company. Nothing dated in a closed month can be added or changed.
CREATE TABLE periods (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  month TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entity_id, month)
);

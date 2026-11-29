-- One budget per unit per year. Lines are annual. A missing month does not invent a twelfth.
CREATE TABLE budgets (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  year INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, year)
);

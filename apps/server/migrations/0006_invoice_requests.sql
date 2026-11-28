-- A request for an invoice. IRQ- is not an invoice number. PF- is a proforma, not a tax invoice.
-- The series table also has to accept those two kinds.
CREATE TABLE series_v2 (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice', 'expense', 'invoice-request', 'proforma')),
  year INTEGER NOT NULL,
  last INTEGER NOT NULL,
  PRIMARY KEY (entity_id, kind, year)
);
INSERT INTO series_v2 SELECT * FROM series;
DROP TABLE series;
ALTER TABLE series_v2 RENAME TO series;
CREATE TABLE invoice_requests (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT UNIQUE,
  year INTEGER,
  seq INTEGER,
  status TEXT NOT NULL CHECK (status IN ('draft', 'waiting', 'returned', 'declined', 'proforma', 'issued')),
  data TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  document_number TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (entity_id, year, seq)
);
CREATE INDEX invoice_requests_entity ON invoice_requests (entity_id, updated_at);

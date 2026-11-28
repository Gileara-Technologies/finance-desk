-- Online VAT remittances for a legal company. The GRA clearance API is not called.
CREATE TABLE vat_remittances (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  paid_on TEXT NOT NULL,
  amount TEXT NOT NULL,
  reference TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX vat_remittances_entity ON vat_remittances (entity_id, paid_on);

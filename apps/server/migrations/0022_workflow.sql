-- Invoice requests become tickets that follow the invoice to payment, delivery and closing.
-- SQLite cannot change a CHECK, so the table is rebuilt with the new steps and a link to its invoice.
CREATE TABLE invoice_requests_new (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT UNIQUE,
  year INTEGER,
  seq INTEGER,
  status TEXT NOT NULL CHECK (status IN ('draft', 'waiting', 'returned', 'declined', 'accepted', 'invoiced', 'delivered', 'closed', 'proforma', 'issued')),
  data TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  document_number TEXT,
  invoice_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (entity_id, year, seq)
);
INSERT INTO invoice_requests_new (id, entity_id, number, year, seq, status, data, requested_by, document_number, invoice_id, created_at, updated_at)
  SELECT id, entity_id, number, year, seq, status, data, requested_by, document_number, NULL, created_at, updated_at FROM invoice_requests;
DROP TABLE invoice_requests;
ALTER TABLE invoice_requests_new RENAME TO invoice_requests;
CREATE INDEX invoice_requests_entity ON invoice_requests (entity_id, updated_at);
CREATE INDEX invoice_requests_invoice ON invoice_requests (invoice_id);

-- Cost centres: Company → department or service component → optional project.
ALTER TABLE projects ADD COLUMN category TEXT NOT NULL DEFAULT 'project';
ALTER TABLE projects ADD COLUMN parent_id TEXT;
ALTER TABLE projects ADD COLUMN unit_id TEXT;
UPDATE projects SET category = 'department' WHERE kind = 'cost_centre';

-- Paystack: the fee on each payment, and refunds made from Centra.
ALTER TABLE payment_attempts ADD COLUMN fee_pesewas INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payment_attempts ADD COLUMN refund_status TEXT NOT NULL DEFAULT '';
ALTER TABLE payment_attempts ADD COLUMN refund_reference TEXT;
ALTER TABLE payment_attempts ADD COLUMN refunded_by TEXT;
ALTER TABLE payment_attempts ADD COLUMN refunded_at TEXT;

-- Invoice emails: people copied in.
ALTER TABLE invoice_emails ADD COLUMN cc TEXT NOT NULL DEFAULT '';

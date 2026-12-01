-- The receipts ledger: one row per payment received against an invoice.
-- Amounts are whole pesewas so sums in SQL are exact. A receipt is never deleted; a mistake
-- is reversed (reversed_at, reversed_by, reversal_reason), and the invoice's amountReceived is
-- always the sum of the receipts that are not reversed.
CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  received_on TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  method TEXT NOT NULL CHECK (method IN ('bank', 'momo', 'cash', 'cheque', 'card', 'other')),
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reversed_at TEXT,
  reversed_by TEXT,
  reversal_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX receipts_invoice ON receipts (invoice_id, received_on);
CREATE INDEX receipts_entity_date ON receipts (entity_id, received_on);

-- Bring forward what was recorded before the ledger: one receipt per invoice for its single
-- "amount received" figure (the full amount for a paid invoice), dated as well as we know.
INSERT INTO receipts (id, entity_id, invoice_id, received_on, amount_pesewas, method, note, recorded_by, created_at)
SELECT
  lower(hex(randomblob(16))),
  entity_id,
  id,
  CASE
    WHEN status = 'paid' AND json_extract(data, '$.paidOn') IS NOT NULL THEN json_extract(data, '$.paidOn')
    ELSE substr(updated_at, 1, 10)
  END,
  CAST(ROUND(CAST(CASE WHEN status = 'paid' THEN json_extract(data, '$.totals.gross') ELSE json_extract(data, '$.amountReceived') END AS REAL) * 100) AS INTEGER),
  'other',
  'Brought forward from before the receipts ledger',
  COALESCE(issued_by, 'centra'),
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM invoices
WHERE status IN ('issued', 'paid', 'void')
  AND CAST(ROUND(CAST(CASE WHEN status = 'paid' THEN json_extract(data, '$.totals.gross') ELSE json_extract(data, '$.amountReceived') END AS REAL) * 100) AS INTEGER) > 0;

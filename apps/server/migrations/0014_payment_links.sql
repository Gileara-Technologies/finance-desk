-- A link a client opens to pay an invoice online (Paystack: card or mobile money). Only a hash of
-- the link's token is kept, so the table cannot be used to rebuild a link.
CREATE TABLE payment_links (
  token_hash TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
);
CREATE INDEX payment_links_by_invoice ON payment_links (invoice_id);

-- Each time a client starts paying. Paystack's reference is ours, so a payment is recorded once.
CREATE TABLE payment_attempts (
  reference TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refused')),
  channel TEXT NOT NULL DEFAULT '',
  receipt_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  settled_at TEXT
);
CREATE INDEX payment_attempts_by_invoice ON payment_attempts (invoice_id);

-- Centra Procurement 0.18 completion (docs/PROCUREMENT-0.18-PLAN.md, Part 3 Steps 2-4):
-- Step 2: PO receipts & service completion certificates (proc_receipts, proc_receipt_lines),
--         three-way match support, and supplier performance ratings (proc_supplier_ratings).
-- Step 3: Idempotent scheduled reminder log (proc_reminder_log).
-- Step 4: Supplier self-service quotation portal invitations (proc_portal_invites).
-- Note: purchase_orders already has requisition_id, event_id, and framework_id from 0041_procurement.sql.

-- Goods receipts and service completion certificates against a purchase order.
CREATE TABLE proc_receipts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  po_id TEXT NOT NULL REFERENCES purchase_orders (id),
  receipt_no TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('goods', 'service')),
  received_by TEXT NOT NULL,
  received_on TEXT NOT NULL,
  delivery_note_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  evidence_key TEXT NOT NULL DEFAULT '',
  inv_grn_id TEXT REFERENCES inv_grns (id),
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'void')),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX proc_receipts_no ON proc_receipts (entity_id, receipt_no);
CREATE INDEX proc_receipts_po ON proc_receipts (po_id, status, received_on);
CREATE INDEX proc_receipts_entity ON proc_receipts (entity_id, received_on);

-- Per-line received and rejected quantities for a PO receipt or service completion certificate.
CREATE TABLE proc_receipt_lines (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES proc_receipts (id) ON DELETE CASCADE,
  po_line_index INTEGER NOT NULL,
  description TEXT NOT NULL,
  qty_ordered REAL NOT NULL DEFAULT 0,
  qty_received REAL NOT NULL DEFAULT 0,
  qty_rejected REAL NOT NULL DEFAULT 0,
  unit_price_pesewas INTEGER NOT NULL DEFAULT 0,
  amount_pesewas INTEGER NOT NULL DEFAULT 0,
  reject_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX proc_receipt_lines_receipt ON proc_receipt_lines (receipt_id, po_line_index);

-- Post-delivery supplier performance ratings (quality, timeliness, service on 1-5 scale).
CREATE TABLE proc_supplier_ratings (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  po_id TEXT NOT NULL REFERENCES purchase_orders (id),
  receipt_id TEXT REFERENCES proc_receipts (id),
  quality INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 5),
  timeliness INTEGER NOT NULL CHECK (timeliness BETWEEN 1 AND 5),
  service INTEGER NOT NULL CHECK (service BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  rated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (po_id, rated_by)
);
CREATE INDEX proc_supplier_ratings_supplier ON proc_supplier_ratings (entity_id, supplier_id, created_at);
CREATE INDEX proc_supplier_ratings_po ON proc_supplier_ratings (po_id);

-- Tokenised supplier portal invitations allowing invited suppliers to view an event and submit a quote.
CREATE TABLE proc_portal_invites (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  event_id TEXT NOT NULL REFERENCES proc_events (id),
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'expired', 'revoked')),
  expires_at TEXT NOT NULL,
  submitted_at TEXT,
  bid_id TEXT REFERENCES proc_bids (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX proc_portal_invites_event ON proc_portal_invites (event_id, supplier_id);
CREATE INDEX proc_portal_invites_entity ON proc_portal_invites (entity_id, status);

-- Idempotent log of scheduled procurement reminders (expiring clearances, frameworks, overdue deliveries).
CREATE TABLE proc_reminder_log (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  UNIQUE (kind, target_id, period_key)
);
CREATE INDEX proc_reminder_log_entity ON proc_reminder_log (entity_id, kind, sent_at);

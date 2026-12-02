-- 0.16: errors on people's screens and on the server are reported and listed for admins;
-- purchase order approvals are signed; indexes for the lists that grow fastest.

-- One row per distinct problem (same place, same message, same version), counted each time it recurs.
CREATE TABLE error_reports (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('screen', 'server')),
  message TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  page TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  last_email TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);
CREATE INDEX error_reports_open ON error_reports (resolved_at, last_at);

-- The approver's signature on a purchase order, printed on the order.
ALTER TABLE purchase_orders ADD COLUMN approval_signature TEXT;

-- The Tracker and the live-changes check read these by status and time.
CREATE INDEX expenditures_entity_status ON expenditures (entity_id, status, updated_at);
CREATE INDEX invoice_requests_entity_status ON invoice_requests (entity_id, status, updated_at);
CREATE INDEX activity_at ON activity (at);

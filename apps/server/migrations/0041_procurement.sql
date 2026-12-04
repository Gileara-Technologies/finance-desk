-- Centra Procurement 0.18 (docs/PROCUREMENT-0.18-PLAN.md): the policy, supplier vetting,
-- requisitions, sourcing events for the five methods (RFQ, RFT, RFP, direct, framework call-off),
-- bids, conflict-of-interest declarations, framework agreements and the approvals runner.
-- Purchase orders and suppliers keep their tables; orders now say where they came from.

-- The procurement policy of a legal company (or the group, on the holding company): bands, quote
-- minimums, panel sizes, RFP weights and thresholds, as JSON. Missing means Centra's defaults.
CREATE TABLE proc_policy (
  entity_id TEXT PRIMARY KEY REFERENCES entities (id),
  data TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Running numbers per company, kind (PR, RFQ, RFT, RFP, DP, CO, FA) and year.
CREATE TABLE proc_numbers (
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  year TEXT NOT NULL,
  last INTEGER NOT NULL,
  PRIMARY KEY (entity_id, kind, year)
);

-- Vetting of a supplier in the register: its status, the checks with documents and expiry dates,
-- who entered and who confirmed the bank details, related parties and the rating.
CREATE TABLE proc_vetting (
  supplier_id TEXT PRIMARY KEY REFERENCES suppliers (id),
  entity_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('prospective', 'approved', 'suspended', 'debarred')),
  categories TEXT NOT NULL DEFAULT '[]',
  checks TEXT NOT NULL DEFAULT '{}',
  related_parties TEXT NOT NULL DEFAULT '',
  bank_entered_by TEXT,
  bank_confirmed_by TEXT,
  bank_confirmed_at TEXT,
  status_note TEXT NOT NULL DEFAULT '',
  carried_over INTEGER NOT NULL DEFAULT 0,
  decided_by TEXT,
  decided_at TEXT,
  rating_total INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX proc_vetting_company ON proc_vetting (entity_id, status);

-- Every supplier already in the register is carried over as approved, its checks not yet
-- recorded, so nothing in use stops.
INSERT INTO proc_vetting (supplier_id, entity_id, status, categories, checks, bank_entered_by, carried_over, decided_by, decided_at, updated_at)
SELECT id, entity_id, 'approved',
  CASE json_extract(data, '$.whtCode') WHEN 'goods' THEN '["goods"]' WHEN 'works' THEN '["works"]' WHEN 'services' THEN '["services"]' WHEN 'fees' THEN '["services"]' ELSE '[]' END,
  '{}', created_by, 1, 'migration 0041', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM suppliers;

-- A purchase requisition: the need, raised by anyone, approved on its chain.
CREATE TABLE proc_requisitions (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT,
  category TEXT NOT NULL CHECK (category IN ('goods', 'services', 'works')),
  title TEXT NOT NULL,
  justification TEXT NOT NULL,
  lines TEXT NOT NULL DEFAULT '[]',
  estimate_pesewas INTEGER NOT NULL,
  cost_centre TEXT NOT NULL DEFAULT '',
  needed_by TEXT,
  method TEXT NOT NULL CHECK (method IN ('petty', 'rfq', 'rft', 'rfp', 'direct', 'call_off')),
  direct_ground TEXT,
  direct_evidence TEXT NOT NULL DEFAULT '',
  framework_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'approved', 'declined', 'withdrawn', 'sourcing', 'ordered', 'cancelled')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX proc_requisitions_unit ON proc_requisitions (entity_id, status, updated_at);
CREATE INDEX proc_requisitions_by ON proc_requisitions (requested_by);
CREATE UNIQUE INDEX proc_requisitions_number ON proc_requisitions (entity_id, number) WHERE number IS NOT NULL;

-- A sourcing event: one RFQ, RFT, RFP, direct purchase or framework call-off.
CREATE TABLE proc_events (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT NOT NULL,
  requisition_id TEXT REFERENCES proc_requisitions (id),
  method TEXT NOT NULL CHECK (method IN ('rfq', 'rft', 'rfp', 'direct', 'call_off')),
  category TEXT NOT NULL CHECK (category IN ('goods', 'services', 'works')),
  title TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  closes_on TEXT,
  criteria TEXT NOT NULL DEFAULT '{}',
  invited TEXT NOT NULL DEFAULT '[]',
  panel TEXT NOT NULL DEFAULT '[]',
  direct_ground TEXT,
  direct_evidence TEXT NOT NULL DEFAULT '',
  framework_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'evaluation', 'pending', 'awarded', 'declined', 'cancelled')),
  recommendation TEXT,
  award_supplier_id TEXT,
  award_pesewas INTEGER,
  order_id TEXT,
  created_framework_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  opened_at TEXT,
  closed_at TEXT
);
CREATE INDEX proc_events_unit ON proc_events (entity_id, status, updated_at);
CREATE UNIQUE INDEX proc_events_number ON proc_events (entity_id, number);

-- A quote, bid or proposal received for an event, with each evaluator's technical score.
CREATE TABLE proc_bids (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES proc_events (id),
  supplier_id TEXT NOT NULL,
  amount_pesewas INTEGER NOT NULL,
  received_on TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  responsive INTEGER NOT NULL DEFAULT 1,
  scores TEXT NOT NULL DEFAULT '{}',
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX proc_bids_event ON proc_bids (event_id);
CREATE UNIQUE INDEX proc_bids_supplier ON proc_bids (event_id, supplier_id);

-- Conflict-of-interest declarations by the panel for an event.
CREATE TABLE proc_declarations (
  event_id TEXT NOT NULL REFERENCES proc_events (id),
  email_norm TEXT NOT NULL,
  email TEXT NOT NULL,
  conflict INTEGER NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  PRIMARY KEY (event_id, email_norm)
);

-- Framework agreements: a supplier, a term, a per-order limit and a ceiling for call-offs.
CREATE TABLE proc_frameworks (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  number TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('goods', 'services', 'works')),
  title TEXT NOT NULL,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  per_order_pesewas INTEGER NOT NULL,
  ceiling_pesewas INTEGER NOT NULL,
  rates TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('active', 'ended', 'suspended')),
  event_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX proc_frameworks_company ON proc_frameworks (entity_id, status);
CREATE UNIQUE INDEX proc_frameworks_number ON proc_frameworks (entity_id, number);

-- Requisitions and awards on their approval chains, in the same shape as hr_flows.
CREATE TABLE proc_flows (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('requisition', 'award')),
  record_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '[]',
  chain_title TEXT NOT NULL,
  steps TEXT NOT NULL,
  step INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX proc_flows_status ON proc_flows (status, created_at);
CREATE INDEX proc_flows_record ON proc_flows (kind, record_id);

ALTER TABLE purchase_orders ADD COLUMN requisition_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN event_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN framework_id TEXT;

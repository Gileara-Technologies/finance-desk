-- Centra Inventory 0.19 (docs/INVENTORY-0.19-PLAN.md):
-- Enterprise Inventory, Custody & Fixed Asset Management.
-- Covers consumable stock operations (master catalogue, warehouses/bins, immutable stock ledger,
-- GRNs, internal stock requisitions, inter-warehouse/inter-subsidiary transfers, physical stocktakes),
-- fixed asset operational custody & maintenance (extending fixed_assets), exception alerts,
-- and suite module/role registration for "inventory".

-- ---- 1. Register "inventory" in suite access and module tables ----

ALTER TABLE access_roles ADD COLUMN inventory_team INTEGER NOT NULL DEFAULT 0;

-- Recreate module_roles to allow module = 'inventory' in CHECK constraint.
CREATE TABLE module_roles_new (
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('hr', 'procurement', 'inventory')),
  role TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (email_norm, entity_id, module)
);
INSERT INTO module_roles_new (email_norm, entity_id, module, role, granted_by, granted_at)
  SELECT email_norm, entity_id, module, role, granted_by, granted_at FROM module_roles;
DROP TABLE module_roles;
ALTER TABLE module_roles_new RENAME TO module_roles;
CREATE INDEX module_roles_entity ON module_roles (entity_id, module);

-- Backfill inventory module_roles from access_roles (mirrors deriveRoles in src/access.ts).
INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at)
SELECT email_norm, entity_id, 'inventory',
  CASE
    WHEN role = 'admin' THEN 'admin'
    WHEN role = 'manager' THEN 'inventory_manager'
    WHEN inventory_team = 1 THEN 'storekeeper'
    ELSE 'staff'
  END,
  granted_by, granted_at
FROM access_roles;

-- Recreate entity_modules to allow module = 'inventory' in CHECK constraint.
CREATE TABLE entity_modules_new (
  entity_id TEXT NOT NULL REFERENCES entities (id),
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement', 'inventory')),
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, module)
);
INSERT INTO entity_modules_new (entity_id, module, enabled, updated_by, updated_at)
  SELECT entity_id, module, enabled, updated_by, updated_at FROM entity_modules;
DROP TABLE entity_modules;
ALTER TABLE entity_modules_new RENAME TO entity_modules;

-- Recreate approval_chains to allow module = 'inventory' in CHECK constraint.
CREATE TABLE approval_chains_new (
  id TEXT PRIMARY KEY,
  module TEXT NOT NULL CHECK (module IN ('finance', 'hr', 'procurement', 'inventory')),
  area TEXT NOT NULL,
  title TEXT NOT NULL,
  conditions TEXT NOT NULL DEFAULT '{}',
  steps TEXT NOT NULL,
  record_keeper TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO approval_chains_new (id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at)
  SELECT id, module, area, title, conditions, steps, record_keeper, sort, active, updated_by, updated_at FROM approval_chains;
DROP TABLE approval_chains;
ALTER TABLE approval_chains_new RENAME TO approval_chains;
CREATE INDEX approval_chains_area ON approval_chains (area, sort);

-- ---- 2. Running document numbers (GRN, REQ, TRF, STK) ----

CREATE TABLE inv_numbers (
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  year TEXT NOT NULL,
  last INTEGER NOT NULL,
  PRIMARY KEY (entity_id, kind, year)
);

-- ---- 3. Master Data ----

CREATE TABLE inv_categories (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES inv_categories (id),
  code TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX inv_categories_entity ON inv_categories (entity_id, active);

CREATE TABLE inv_units (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  abbreviation TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX inv_units_entity ON inv_units (entity_id);
CREATE UNIQUE INDEX inv_units_abbr ON inv_units (entity_id, abbreviation);

CREATE TABLE inv_items (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_id TEXT REFERENCES inv_categories (id),
  unit_id TEXT REFERENCES inv_units (id),
  item_type TEXT NOT NULL DEFAULT 'consumable' CHECK (item_type IN ('consumable', 'spare_part', 'merchandise')),
  track_batches INTEGER NOT NULL DEFAULT 0,
  reorder_point REAL NOT NULL DEFAULT 0,
  cost_wavg_pesewas INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_items_sku ON inv_items (entity_id, sku);
CREATE INDEX inv_items_entity ON inv_items (entity_id, active, name);
CREATE INDEX inv_items_category ON inv_items (category_id);

CREATE TABLE inv_warehouses (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  unit_id TEXT REFERENCES entities (id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  manager_user_id TEXT,
  is_shared INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_warehouses_code ON inv_warehouses (entity_id, code);
CREATE INDEX inv_warehouses_entity ON inv_warehouses (entity_id, active);

CREATE TABLE inv_bins (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  code TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_bins_code ON inv_bins (warehouse_id, code);
CREATE INDEX inv_bins_warehouse ON inv_bins (warehouse_id, active);

-- ---- 4. Immutable Stock Ledger & Levels ----

CREATE TABLE inv_stock_levels (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  bin_id TEXT REFERENCES inv_bins (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  qty_on_hand REAL NOT NULL DEFAULT 0,
  qty_reserved REAL NOT NULL DEFAULT 0,
  qty_damaged REAL NOT NULL DEFAULT 0,
  reorder_point REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_stock_levels_wh_item ON inv_stock_levels (warehouse_id, item_id);
CREATE INDEX inv_stock_levels_entity ON inv_stock_levels (entity_id, item_id);

-- Append-only ledger: server logic never UPDATEs or DELETEs rows.
CREATE TABLE inv_stock_movements (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  bin_id TEXT REFERENCES inv_bins (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'grn_in', 'issue_out', 'transfer_out', 'transfer_in',
    'return_in', 'adjustment', 'write_off', 'stocktake_variance'
  )),
  qty_delta REAL NOT NULL,
  unit_cost_pesewas INTEGER NOT NULL DEFAULT 0,
  batch_no TEXT NOT NULL DEFAULT '',
  expiry_on TEXT,
  ref_type TEXT NOT NULL DEFAULT 'manual' CHECK (ref_type IN ('grn', 'requisition', 'transfer', 'stocktake', 'manual')),
  ref_id TEXT,
  actor_user_id TEXT NOT NULL,
  custodian_user_id TEXT,
  approved_by_user_id TEXT,
  evidence_key TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX inv_stock_movements_entity ON inv_stock_movements (entity_id, created_at);
CREATE INDEX inv_stock_movements_wh_item ON inv_stock_movements (warehouse_id, item_id, created_at);
CREATE INDEX inv_stock_movements_ref ON inv_stock_movements (ref_type, ref_id);

-- ---- 5. Operational Workflows ----

-- Goods Receipt Notes (GRNs)
CREATE TABLE inv_grns (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  grn_no TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  purchase_order_id TEXT REFERENCES purchase_orders (id),
  supplier_name TEXT NOT NULL DEFAULT '',
  delivery_note_no TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL,
  received_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted')),
  evidence_key TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_grns_no ON inv_grns (entity_id, grn_no);
CREATE INDEX inv_grns_entity ON inv_grns (entity_id, status, received_on);
CREATE INDEX inv_grns_po ON inv_grns (purchase_order_id) WHERE purchase_order_id IS NOT NULL;

CREATE TABLE inv_grn_lines (
  id TEXT PRIMARY KEY,
  grn_id TEXT NOT NULL REFERENCES inv_grns (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  po_line_id TEXT,
  qty_expected REAL NOT NULL DEFAULT 0,
  qty_received REAL NOT NULL DEFAULT 0,
  qty_rejected REAL NOT NULL DEFAULT 0,
  unit_cost_pesewas INTEGER NOT NULL DEFAULT 0,
  batch_no TEXT NOT NULL DEFAULT '',
  expiry_on TEXT,
  create_asset INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX inv_grn_lines_grn ON inv_grn_lines (grn_id);

-- Internal Stock Requisitions
CREATE TABLE inv_requisitions (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  req_no TEXT NOT NULL,
  unit_id TEXT REFERENCES entities (id),
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  requested_by TEXT NOT NULL,
  needed_by TEXT,
  purpose TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'submitted', 'approved', 'rejected', 'issued', 'acknowledged', 'cancelled'
  )),
  approved_by TEXT,
  approved_at TEXT,
  issued_by TEXT,
  issued_at TEXT,
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  signature_data TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_requisitions_no ON inv_requisitions (entity_id, req_no);
CREATE INDEX inv_requisitions_entity ON inv_requisitions (entity_id, status, created_at);
CREATE INDEX inv_requisitions_requester ON inv_requisitions (requested_by, status);

CREATE TABLE inv_requisition_lines (
  id TEXT PRIMARY KEY,
  requisition_id TEXT NOT NULL REFERENCES inv_requisitions (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  qty_requested REAL NOT NULL,
  qty_approved REAL NOT NULL DEFAULT 0,
  qty_issued REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX inv_requisition_lines_req ON inv_requisition_lines (requisition_id);

-- Inter-Warehouse / Inter-Subsidiary Transfers
CREATE TABLE inv_transfers (
  id TEXT PRIMARY KEY,
  transfer_no TEXT NOT NULL,
  from_entity_id TEXT NOT NULL REFERENCES entities (id),
  from_warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  to_entity_id TEXT NOT NULL REFERENCES entities (id),
  to_warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_transit', 'completed', 'cancelled')),
  dispatched_by TEXT,
  dispatched_at TEXT,
  received_by TEXT,
  received_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_transfers_no ON inv_transfers (transfer_no);
CREATE INDEX inv_transfers_from ON inv_transfers (from_entity_id, status, created_at);
CREATE INDEX inv_transfers_to ON inv_transfers (to_entity_id, status, created_at);

CREATE TABLE inv_transfer_lines (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES inv_transfers (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  qty_sent REAL NOT NULL,
  qty_received REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX inv_transfer_lines_transfer ON inv_transfer_lines (transfer_id);

-- Physical Stocktakes
CREATE TABLE inv_stocktakes (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  count_no TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES inv_warehouses (id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'counted', 'reconciled', 'cancelled')),
  counted_by TEXT,
  counted_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX inv_stocktakes_no ON inv_stocktakes (entity_id, count_no);
CREATE INDEX inv_stocktakes_entity ON inv_stocktakes (entity_id, status, created_at);

CREATE TABLE inv_stocktake_lines (
  id TEXT PRIMARY KEY,
  stocktake_id TEXT NOT NULL REFERENCES inv_stocktakes (id),
  item_id TEXT NOT NULL REFERENCES inv_items (id),
  qty_system REAL NOT NULL DEFAULT 0,
  qty_counted REAL,
  variance REAL NOT NULL DEFAULT 0,
  unit_cost_pesewas INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX inv_stocktake_lines_st ON inv_stocktake_lines (stocktake_id);

-- ---- 6. Fixed Assets & Custody Lifecycle (Extending fixed_assets) ----

ALTER TABLE fixed_assets ADD COLUMN asset_tag TEXT;
ALTER TABLE fixed_assets ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE fixed_assets ADD COLUMN condition TEXT NOT NULL DEFAULT 'good';
ALTER TABLE fixed_assets ADD COLUMN custodian_user_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN department_unit_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN warehouse_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN warranty_expires_on TEXT;
ALTER TABLE fixed_assets ADD COLUMN purchase_order_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN grn_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN notes TEXT NOT NULL DEFAULT '';

CREATE INDEX fixed_assets_status ON fixed_assets (entity_id, status);
CREATE INDEX fixed_assets_custodian ON fixed_assets (custodian_user_id) WHERE custodian_user_id IS NOT NULL;
CREATE UNIQUE INDEX fixed_assets_tag ON fixed_assets (entity_id, asset_tag) WHERE asset_tag IS NOT NULL AND asset_tag <> '';

CREATE TABLE inv_asset_custody (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES fixed_assets (id),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  action TEXT NOT NULL CHECK (action IN ('assign', 'transfer', 'return', 'verify')),
  from_user_id TEXT,
  to_user_id TEXT,
  department_unit_id TEXT,
  location TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('new', 'good', 'fair', 'poor', 'damaged')),
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  signature_data TEXT NOT NULL DEFAULT '',
  evidence_key TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX inv_asset_custody_asset ON inv_asset_custody (asset_id, created_at);
CREATE INDEX inv_asset_custody_entity ON inv_asset_custody (entity_id, created_at);

CREATE TABLE inv_asset_maintenance (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES fixed_assets (id),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  maintenance_type TEXT NOT NULL CHECK (maintenance_type IN ('preventive', 'repair', 'inspection', 'calibration')),
  scheduled_on TEXT NOT NULL,
  completed_on TEXT,
  vendor_name TEXT NOT NULL DEFAULT '',
  cost_pesewas INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  next_due_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX inv_asset_maintenance_asset ON inv_asset_maintenance (asset_id, scheduled_on);
CREATE INDEX inv_asset_maintenance_entity ON inv_asset_maintenance (entity_id, status, scheduled_on);

-- ---- 7. Exception & Alert Engine ----

CREATE TABLE inv_alerts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id),
  warehouse_id TEXT REFERENCES inv_warehouses (id),
  item_id TEXT REFERENCES inv_items (id),
  asset_id TEXT REFERENCES fixed_assets (id),
  alert_type TEXT NOT NULL CHECK (alert_type IN (
    'low_stock', 'out_of_stock', 'warranty_expiring', 'maintenance_due',
    'repeated_adjustments', 'high_variance', 'dead_stock'
  )),
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  acked_by TEXT,
  acked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX inv_alerts_entity ON inv_alerts (entity_id, status, severity, created_at);
CREATE INDEX inv_alerts_item ON inv_alerts (item_id, status) WHERE item_id IS NOT NULL;
CREATE INDEX inv_alerts_asset ON inv_alerts (asset_id, status) WHERE asset_id IS NOT NULL;

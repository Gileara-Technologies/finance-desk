# Centra Inventory 0.19: Enterprise Inventory, Custody & Fixed Asset Management

Drafted 10 December 2026. This document defines the governance model, data architecture, cross-module boundaries, API contracts, and UI plan for **Centra Inventory (`v0.19.0`)** — built for a multi-subsidiary holdings group (AFH Global Holdings Ltd and its subsidiaries) and architected to scale to external enterprise clients.

Centra Inventory is **not** a bare warehouse counter or a retail POS till. It is an **Enterprise Inventory & Resource Accountability System** that answers five questions with audit-grade evidence:
1. *What do we have?* (Consumable stock + serialised fixed assets)
2. *How much do we have, and what is it worth?* (Immutable stock ledger + weighted-average cost)
3. *Where is it, and who holds custody?* (Legal entity → Warehouse/Bin or Department → Employee custodian)
4. *How did it get there?* (PO → GRN, Requisition → Approval → Issue, Transfer, Stocktake)
5. *What needs attention?* (Low stock, warranty expiry, overdue maintenance, adjustment anomalies)

---

## 1. Scope & Module Boundaries

`v0.19.0` ships **both** Consumable Stock Operations and Fixed Asset Lifecycle Management together in one cohesive module, focused strictly on internal/enterprise inventory and assets (retail POS / checkout daily-match loops remain out of scope for `v0.19.0`).

| Responsibility | Module | Boundary / Hand-off |
|---|---|---|
| Companies, subsidiaries, offices, departments | **Centra Core** (`Organisation`) | Warehouses and assets attach to a legal entity (`entity_id`) and optional `unit_id` / `office_id`. |
| Users, RBAC, audit logs | **Centra Core** (`People & Access`) | Adds `"inventory"` to `ModuleId`, `MODULES`, `MODULE_ROLES`, and `AppShell`. |
| Employee directory | **Centra HR** | HR owns employee records; Inventory references `user_id` / employee for custody and acknowledgments. |
| Suppliers, Purchase Requisitions, RFQs, POs | **Centra Procurement** | Procurement issues approved POs; Inventory receives goods via **Goods Receipt Notes (GRNs)** which update PO receipt progress. |
| Capitalisation, monthly depreciation, balance sheet, GL journals | **Centra Finance** (`Books`) | **Shared `fixed_assets` table.** Inventory owns physical custody, tagging, maintenance, verification, and disposal requests; Finance keeps capitalisation, straight-line depreciation runs (`runDepreciation`), and disposal gain/loss journals. |
| Stock catalogue, warehouses/bins, immutable stock ledger, GRNs, requisitions, transfers, stocktakes, asset custody & maintenance, exception alerts | **Centra Inventory** *(New)* | Strictly Inventory & Assets — no invoicing, no cashbook, no payroll, no supplier bidding. |

### Why Shared `fixed_assets` (Inventory Operational + Finance Accounting) Is the Right Design
`apps/server/src/assets.ts` already posts double-entry journals (`addJournal`) for capitalisation, monthly straight-line depreciation (`asset_charges`, `asset_runs`), and disposal gain/loss.
- **No data duplication:** One `fixed_assets` table serves both modules.
- **Zero broken books:** Finance's existing balance sheet, trial balance, and depreciation runs keep working untouched.
- **Clean separation of duties:** Storekeepers/Asset Officers manage physical reality (tagging, custody handovers, warranty, maintenance, physical verification) in **Centra Inventory**, while Finance Accountants manage accounting reality (depreciation runs, residual values, GL postings) in **Centra Finance → Books**.

---

## 2. Governance, Roles & Segregation of Duties

### Roles
Integrates directly with Centra's existing access model (`apps/server/src/modules.ts`, `access.ts`):
- **`staff` (any user with Inventory access):** Browse catalogue, submit departmental stock requisitions, acknowledge receipt of issued stock or assigned assets, view their own custody items.
- **`storekeeper` (`inventory_team`):** Receive goods (GRNs), issue approved requisitions, dispatch/receive transfers, run physical stocktakes, log asset maintenance.
- **`inventory_manager` (or `head_inventory` office):** Manage catalogue/warehouses, approve stock requisitions, approve stocktake variances & write-offs, assign/transfer/retire assets, view exception & intelligence reports.
- **`admin` / `auditor`:** Full read/config access across entities, audit trail & anomaly oversight.

### Enforced Segregation of Duties
1. **Requisitioning:** The requester cannot approve their own stock requisition.
2. **Receiving (Procure-to-Receive):** A user who raised the Procurement PO cannot be the sole GRN receiver (enforced where PO creator is known).
3. **Stocktake Reconciliation:** The person who records a physical count cannot self-approve a variance adjustment above the configured threshold (requires `inventory_manager` or `admin`).
4. **Cross-Subsidiary Ownership:** Every stock balance and fixed asset belongs to a legal entity (`entity_id`). Inter-company transfers require explicit source release and destination receipt.
5. **Immutable Ledger:** No API endpoint allows overwriting `qty_on_hand`. Every quantity change is appended to `inv_stock_movements`, and `inv_stock_levels` is updated atomically inside the same D1 batch/transaction.

---

## 3. Database Schema (`0044_inventory.sql`)

All monetary values use integer minor units (`_pesewas`, matching Finance & Procurement). All tables are scoped by `entity_id` (legal company) and carry `created_at` / `updated_at` ISO timestamps.

### 3.1 Master Data
- **`inv_categories`**: `id, entity_id, name, parent_id, code, active, created_at`
- **`inv_units`**: `id, entity_id, name, abbreviation, created_at` (seeded defaults: `Piece (pcs)`, `Box (box)`, `Pack (pk)`, `Carton (ctn)`, `Litre (L)`, `Kilogram (kg)`, `Metre (m)`, `Ream (rm)`)
- **`inv_items`**: `id, entity_id, sku (unique per entity), barcode, name, description, category_id, unit_id, item_type ('consumable' | 'spare_part' | 'merchandise'), track_batches (0/1), reorder_point, cost_wavg_pesewas, active, created_by, created_at, updated_at`
- **`inv_warehouses`**: `id, entity_id, unit_id (optional branch/dept), code, name, location, manager_user_id, is_shared (0/1), active, created_at`
- **`inv_bins`**: `id, warehouse_id, code, name, active, created_at`

### 3.2 Immutable Stock Ledger & Levels
- **`inv_stock_levels`**: `id, entity_id, warehouse_id, bin_id (nullable), item_id, qty_on_hand, qty_reserved, qty_damaged, reorder_point, updated_at` — `UNIQUE(warehouse_id, item_id)` (plus optional bin breakdown). Non-negative `qty_on_hand` enforced in server logic.
- **`inv_stock_movements`** *(append-only — no UPDATE/DELETE)*:
  `id, entity_id, warehouse_id, bin_id, item_id, movement_type ('grn_in' | 'issue_out' | 'transfer_out' | 'transfer_in' | 'return_in' | 'adjustment' | 'write_off' | 'stocktake_variance'), qty_delta (signed), unit_cost_pesewas, batch_no, expiry_on, ref_type ('grn' | 'requisition' | 'transfer' | 'stocktake' | 'manual'), ref_id, actor_user_id, custodian_user_id, approved_by_user_id, evidence_key (R2), note, created_at`

### 3.3 Operational Workflows
- **`inv_grns` & `inv_grn_lines`** (Goods Receipt Notes):
  - Header: `id, entity_id, grn_no, warehouse_id, purchase_order_id (nullable FK to procurement PO), supplier_name, delivery_note_no, received_by, received_on, status ('draft' | 'posted'), evidence_key, note, created_at`
  - Lines: `id, grn_id, item_id, po_line_id, qty_expected, qty_received, qty_rejected, unit_cost_pesewas, batch_no, expiry_on, create_asset (0/1)`
  - Posting a GRN atomically writes `grn_in` movements, recalculates `cost_wavg_pesewas`, updates `inv_stock_levels`, and updates linked PO received quantities.
- **`inv_requisitions` & `inv_requisition_lines`** (Internal Stock Requests):
  - Header: `id, entity_id, req_no, unit_id (requesting dept), warehouse_id, requested_by, needed_by, purpose, status ('draft' | 'submitted' | 'approved' | 'rejected' | 'issued' | 'acknowledged' | 'cancelled'), approved_by, approved_at, issued_by, issued_at, acknowledged_by, acknowledged_at, signature_data, created_at`
  - Lines: `id, requisition_id, item_id, qty_requested, qty_approved, qty_issued, note`
- **`inv_transfers` & `inv_transfer_lines`** (Inter-Warehouse / Inter-Subsidiary Transfers):
  - Header: `id, transfer_no, from_entity_id, from_warehouse_id, to_entity_id, to_warehouse_id, status ('draft' | 'in_transit' | 'completed' | 'cancelled'), dispatched_by, dispatched_at, received_by, received_at, note, created_at`
  - Lines: `id, transfer_id, item_id, qty_sent, qty_received, note`
  - Dispatch writes `transfer_out`; completion writes `transfer_in` (supporting short-receipt discrepancy flagging).
- **`inv_stocktakes` & `inv_stocktake_lines`** (Physical Stocktaking):
  - Header: `id, entity_id, count_no, warehouse_id, status ('open' | 'counted' | 'reconciled' | 'cancelled'), counted_by, counted_at, approved_by, approved_at, note, created_at`
  - Lines: `id, stocktake_id, item_id, qty_system, qty_counted, variance, unit_cost_pesewas, reason`

### 3.4 Fixed Assets & Custody Lifecycle (Extending `fixed_assets`)
- **Extend `fixed_assets`** via `ALTER TABLE`:
  - `asset_tag TEXT`, `status TEXT DEFAULT 'active'` (`active | assigned | maintenance | lost | disposed`), `condition TEXT DEFAULT 'good'` (`new | good | fair | poor | damaged`), `custodian_user_id TEXT`, `department_unit_id TEXT`, `warehouse_id TEXT`, `warranty_expires_on TEXT`, `purchase_order_id TEXT`, `grn_id TEXT`, `notes TEXT`
- **`inv_asset_custody`**: `id, asset_id, entity_id, action ('assign' | 'transfer' | 'return' | 'verify'), from_user_id, to_user_id, department_unit_id, location, condition, acknowledged_by, acknowledged_at, signature_data, evidence_key, note, actor_user_id, created_at`
- **`inv_asset_maintenance`**: `id, asset_id, entity_id, maintenance_type ('preventive' | 'repair' | 'inspection' | 'calibration'), scheduled_on, completed_on, vendor_name, cost_pesewas, status ('scheduled' | 'in_progress' | 'completed' | 'cancelled'), next_due_on, notes, actor_user_id, created_at`

### 3.5 Exception & Alert Engine
- **`inv_alerts`**: `id, entity_id, warehouse_id, item_id, asset_id, alert_type ('low_stock' | 'out_of_stock' | 'warranty_expiring' | 'maintenance_due' | 'repeated_adjustments' | 'high_variance' | 'dead_stock'), severity ('info' | 'warning' | 'critical'), message, status ('open' | 'acknowledged' | 'resolved'), acked_by, acked_at, created_at`

---

## 4. API & Contracts Architecture

### Contracts (`packages/contracts/src/`)
- `inventory.ts` (exported from `packages/contracts/src/index.ts`):
  - Add `"inventory"` to `ModuleIdSchema` / `ModuleId`.
  - Zod schemas for Categories, Units, Items, Warehouses/Bins, Stock Levels, Stock Movements, GRNs, Stock Requisitions, Transfers, Stocktakes, Asset Custody, Asset Maintenance, Alerts, and Inventory Dashboard/Intelligence payloads.

### Server Routes (`apps/server/src/inventory/`)
Mounted in `apps/server/src/app.ts` under `/api/inventory/*` (gated by `requireModule("inventory")`):
- `dashboard.ts` — KPI summary, low-stock & anomaly alerts, pending requisitions/GRNs, stock valuation by warehouse, dead-stock & burn-rate intelligence.
- `catalog.ts` — Categories, UoM, Items/SKUs, Warehouses & Bins CRUD.
- `ledger.ts` — Stock levels query, immutable movement ledger history, manual adjustment / write-off (with reason + evidence), weighted-average cost helper.
- `grn.ts` — Goods Receipt Notes (list/create/post, optional link to Procurement POs).
- `requisitions.ts` — Internal stock requisitions (create, submit, approve/reject, issue, recipient acknowledge).
- `transfers.ts` — Inter-warehouse transfers (create, dispatch `in_transit`, receive/complete, cancel).
- `stocktakes.ts` — Physical stocktakes (open snapshot, submit counts, approve & post variances).
- `assets.ts` — Operational Fixed Asset register (backed by `fixed_assets`), custody assign/transfer/return/verify, maintenance logs, and disposal request hand-off.

---

## 5. Web UI & Navigation (`apps/web/src/routes/_app/inventory/`)

Every page follows [UX-PRINCIPLES.md](file:///e:/finance-desk/docs/UX-PRINCIPLES.md): 5-zone layout (Heading → `SectionTabs` → `Toolbar` → Actions → Records), `stack-table` for mobile, floating-outline `Field` inputs, single primary CTA in view, zero horizontal overflow.

### Module Switcher & Centra Home
- Add **Centra Inventory** card on Centra Home (`index.tsx`) with amber/emerald accent and waiting-for-you badge (pending requisitions to approve / receipts to acknowledge / low-stock count).
- Sidebar navigation when inside **Centra Inventory** (strictly Inventory & Assets):
  1. **Overview** (`/inventory`) — KPIs, open alerts, pending approvals, recent movements, valuation & intelligence tabs.
  2. **Stock & Catalogue** (`/inventory/stock`) — Tabs: *Stock On Hand*, *Item Catalogue*, *Warehouses & Bins*, *Categories & Units*.
  3. **Movements & GRNs** (`/inventory/movements`) — Tabs: *Goods Receipts (GRN)*, *Transfers*, *Stock Ledger*, *Adjustments*.
  4. **Requisitions** (`/inventory/requisitions`) — Tabs: *My Requests*, *To Approve*, *Ready to Issue*, *All*.
  5. **Stocktakes** (`/inventory/stocktakes`) — Physical count sessions, variance review, reconciliation approval.
  6. **Fixed Assets** (`/inventory/assets`) — Tabs: *Asset Register*, *Custody & Handovers*, *Maintenance & Warranties*, *Verification*.

---

## 6. Verification & Release Plan (`v0.19.0`)

1. **Migration & Schema Verification:** Apply `0044_inventory.sql` cleanly in local D1 & Vitest test harness.
2. **Server Integration Tests (`apps/server/test/inventory.test.ts`):**
   - Weighted-average cost calculation across multiple GRNs.
   - Non-negative stock enforcement & immutable ledger invariant.
   - Segregation of duties (self-approval blocked, PO buyer vs. receiver check, stocktake counter vs. approver check).
   - Inter-warehouse double-entry transfer (`transfer_out` + `transfer_in`, short-receipt handling).
   - Fixed Asset registration → custody handover → maintenance → Finance depreciation journal compatibility (`listAssets` / `runDepreciation` still balance cleanly).
   - Exception alerts (low stock trigger, repeated adjustments anomaly).
3. **Full Workspace Gates:**
   - `pnpm --filter @finance-desk/contracts typecheck`
   - `pnpm --filter @finance-desk/server typecheck`
   - `pnpm --filter @finance-desk/web build`
   - Full Vitest suite (server, core, contracts, web, desktop)
   - `node scripts/scan-company-data.mjs` (0 leaks)
   - `node scripts/release.mjs check 0.19.0`

// Centra Inventory stock ledger routes: stock levels, immutable movement history, and audited adjustments/write-offs.
import {
  InvAdjustmentInput,
  type InvMovementType,
  type InvRefType,
  type InvStockLevel,
  type InvStockMovement,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { valid, type AppEnv } from "../hono";
import { json } from "../http";
import { escapeLike, invScope, recordStockMovement, requireInvManager, requireStorekeeper } from "./helpers";

export const ledger = new Hono<AppEnv>();

const LARGE_ADJ_QTY_THRESHOLD = 50;
const LARGE_ADJ_VALUE_PESEWAS = 100_000; // GHS 1,000.00

interface StockLevelRow {
  id: string;
  entity_id: string;
  warehouse_id: string;
  warehouse_name: string;
  bin_id: string | null;
  bin_code: string | null;
  item_id: string;
  sku: string;
  item_name: string;
  unit_abbr: string | null;
  qty_on_hand: number;
  qty_reserved: number;
  qty_damaged: number;
  reorder_point: number;
  item_reorder_point: number;
  cost_wavg_pesewas: number;
  updated_at: string;
}

interface MovementRow {
  id: string;
  entity_id: string;
  warehouse_id: string;
  warehouse_name: string | null;
  bin_id: string | null;
  item_id: string;
  sku: string | null;
  item_name: string | null;
  movement_type: InvMovementType;
  qty_delta: number;
  unit_cost_pesewas: number;
  batch_no: string;
  expiry_on: string | null;
  ref_type: InvRefType;
  ref_id: string | null;
  actor_user_id: string;
  custodian_user_id: string | null;
  approved_by_user_id: string | null;
  evidence_key: string;
  note: string;
  created_at: string;
}

const mapLevel = (r: StockLevelRow): InvStockLevel => {
  const reorderPoint = r.reorder_point > 0 ? r.reorder_point : r.item_reorder_point;
  const totalValuePesewas = Math.round(r.qty_on_hand * r.cost_wavg_pesewas);
  return {
    id: r.id,
    entityId: r.entity_id,
    warehouseId: r.warehouse_id,
    warehouseName: r.warehouse_name,
    binId: r.bin_id,
    binCode: r.bin_code,
    itemId: r.item_id,
    sku: r.sku,
    itemName: r.item_name,
    unitAbbr: r.unit_abbr ?? undefined,
    qtyOnHand: r.qty_on_hand,
    qtyReserved: r.qty_reserved,
    qtyAvailable: Math.max(0, Number((r.qty_on_hand - r.qty_reserved).toFixed(6))),
    qtyDamaged: r.qty_damaged,
    reorderPoint,
    costWavgPesewas: r.cost_wavg_pesewas,
    totalValuePesewas,
    lowStock: reorderPoint > 0 && r.qty_on_hand <= reorderPoint,
    updatedAt: r.updated_at,
  };
};

const mapMovement = (r: MovementRow): InvStockMovement => ({
  id: r.id,
  entityId: r.entity_id,
  warehouseId: r.warehouse_id,
  warehouseName: r.warehouse_name ?? undefined,
  binId: r.bin_id,
  itemId: r.item_id,
  sku: r.sku ?? undefined,
  itemName: r.item_name ?? undefined,
  movementType: r.movement_type,
  qtyDelta: r.qty_delta,
  unitCostPesewas: r.unit_cost_pesewas,
  batchNo: r.batch_no,
  expiryOn: r.expiry_on,
  refType: r.ref_type,
  refId: r.ref_id,
  actorUserId: r.actor_user_id,
  custodianUserId: r.custodian_user_id,
  approvedByUserId: r.approved_by_user_id,
  evidenceKey: r.evidence_key,
  note: r.note,
  createdAt: r.created_at,
});

// ---- Stock Levels ----

ledger.get("/levels", async (c) => {
  const scope = await invScope(c);
  const warehouseId = (c.req.query("warehouseId") || "").trim();
  const itemId = (c.req.query("itemId") || "").trim();
  const lowStockOnly = c.req.query("lowStock") === "1";
  const q = (c.req.query("q") || "").trim().toLowerCase();

  const clauses = ["l.entity_id = ?"];
  const params: unknown[] = [scope.entityId];

  if (warehouseId) {
    clauses.push("l.warehouse_id = ?");
    params.push(warehouseId);
  }
  if (itemId) {
    clauses.push("l.item_id = ?");
    params.push(itemId);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    clauses.push("(lower(i.sku) LIKE ? ESCAPE '\\' OR lower(i.name) LIKE ? ESCAPE '\\' OR lower(w.name) LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT l.id, l.entity_id, l.warehouse_id, w.name AS warehouse_name,
            l.bin_id, b.code AS bin_code, l.item_id, i.sku, i.name AS item_name,
            u.abbreviation AS unit_abbr, l.qty_on_hand, l.qty_reserved, l.qty_damaged,
            l.reorder_point, i.reorder_point AS item_reorder_point, i.cost_wavg_pesewas, l.updated_at
     FROM inv_stock_levels l
     JOIN inv_warehouses w ON w.id = l.warehouse_id
     JOIN inv_items i ON i.id = l.item_id
     LEFT JOIN inv_bins b ON b.id = l.bin_id
     LEFT JOIN inv_units u ON u.id = i.unit_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY w.name, i.name`,
  )
    .bind(...params)
    .all<StockLevelRow>();

  let levels = results.map(mapLevel);
  if (lowStockOnly) {
    levels = levels.filter((l) => l.lowStock || l.qtyOnHand <= 0);
  }
  const totalValuePesewas = levels.reduce((sum, l) => sum + (l.totalValuePesewas ?? 0), 0);

  return json({ levels, totalValuePesewas });
});

// ---- Immutable Stock Movements ----

ledger.get("/movements", async (c) => {
  const scope = await invScope(c);
  requireStorekeeper(scope, "Viewing stock movements");
  const warehouseId = (c.req.query("warehouseId") || "").trim();
  const itemId = (c.req.query("itemId") || "").trim();
  const movementType = (c.req.query("movementType") || "").trim();
  const refType = (c.req.query("refType") || "").trim();
  const limitRaw = Number(c.req.query("limit") || "200");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 500) : 200;

  const clauses = ["m.entity_id = ?"];
  const params: unknown[] = [scope.entityId];

  if (warehouseId) {
    clauses.push("m.warehouse_id = ?");
    params.push(warehouseId);
  }
  if (itemId) {
    clauses.push("m.item_id = ?");
    params.push(itemId);
  }
  if (movementType) {
    clauses.push("m.movement_type = ?");
    params.push(movementType);
  }
  if (refType) {
    clauses.push("m.ref_type = ?");
    params.push(refType);
  }

  params.push(limit);

  const { results } = await scope.env.DB.prepare(
    `SELECT m.*, w.name AS warehouse_name, i.sku, i.name AS item_name
     FROM inv_stock_movements m
     LEFT JOIN inv_warehouses w ON w.id = m.warehouse_id
     LEFT JOIN inv_items i ON i.id = m.item_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY m.created_at DESC
     LIMIT ?`,
  )
    .bind(...params)
    .all<MovementRow>();

  return json({ movements: results.map(mapMovement) });
});

// ---- Manual Adjustments / Write-offs / Returns ----

ledger.post("/adjustments", async (c) => {
  const input = await valid(c.get("ctx").request, InvAdjustmentInput);
  const scope = await invScope(c, input.entityId);

  if (input.movementType === "write_off" && input.qtyDelta > 0) {
    throw new InvoiceError("Write-off quantity must be negative");
  }
  if (input.movementType === "return_in" && input.qtyDelta < 0) {
    throw new InvoiceError("Return quantity must be positive");
  }

  const item = await scope.env.DB.prepare(
    "SELECT id, cost_wavg_pesewas FROM inv_items WHERE id = ? AND entity_id = ?",
  )
    .bind(input.itemId, scope.entityId)
    .first<{ id: string; cost_wavg_pesewas: number }>();
  if (!item) throw new InvoiceError("Inventory item not found in this company", 404);

  const effectiveCost = input.unitCostPesewas ?? item.cost_wavg_pesewas;
  const estValue = Math.abs(input.qtyDelta) * effectiveCost;
  const isLargeAdjustment =
    Math.abs(input.qtyDelta) >= LARGE_ADJ_QTY_THRESHOLD || estValue >= LARGE_ADJ_VALUE_PESEWAS;

  if (input.movementType === "write_off") {
    requireInvManager(scope, "Recording a stock write-off");
  } else if (input.movementType === "adjustment" && isLargeAdjustment) {
    requireInvManager(scope, "Recording a large stock adjustment");
  } else {
    requireStorekeeper(scope, "Recording a stock adjustment");
  }

  const movement = await recordStockMovement(scope.env, {
    entityId: scope.entityId,
    warehouseId: input.warehouseId,
    binId: input.binId ?? null,
    itemId: input.itemId,
    movementType: input.movementType,
    qtyDelta: input.qtyDelta,
    unitCostPesewas: input.unitCostPesewas,
    batchNo: input.batchNo,
    expiryOn: input.expiryOn || null,
    refType: "manual",
    refId: null,
    actorUserId: scope.actor,
    approvedByUserId: scope.isInvManager ? scope.actor : null,
    evidenceKey: input.evidenceKey,
    note: input.note,
  });

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: movement.id,
    action: `stock.${input.movementType}`,
    summary: `Recorded ${input.movementType} (${input.qtyDelta > 0 ? "+" : ""}${input.qtyDelta}) for ${movement.sku ?? input.itemId} in ${movement.warehouseName ?? input.warehouseId}`,
    actor: scope.actor,
  });

  return json(movement, 201);
});

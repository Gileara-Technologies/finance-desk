// Shared helpers for Centra Inventory (docs/INVENTORY-0.19-PLAN.md):
// scope/RBAC resolution, atomic document numbering, immutable stock ledger + WAVG cost + alert engine,
// and default UoM seeding.
import type {
  InvAlertSeverity,
  InvAlertType,
  InvMovementType,
  InvRefType,
  InvStockMovement,
} from "@finance-desk/contracts";
import { InvoiceError, normaliseEmail } from "@finance-desk/core";
import type { Context } from "hono";
import type { Env } from "../env";
import type { AppEnv } from "../hono";
import { nowIso } from "../http";
import { moduleAccessFor, moduleAtLeast, modulesOf } from "../modules";
import { companyUnits } from "../payables";
import type { Tree } from "../units";

export type InvRole = "staff" | "storekeeper" | "inventory_manager" | "admin";

const INV_ROLE_RANK: Record<string, number> = {
  staff: 1,
  storekeeper: 2,
  inventory_manager: 3,
  admin: 4,
};

export interface InvScope {
  env: Env;
  tree: Tree;
  request: Request;
  actor: string;
  actorNorm: string;
  unitId: string;
  entityId: string;
  unitIds: string[];
  access: Map<string, string>;
  legalIds: string[];
  role: InvRole;
  isStorekeeper: boolean;
  isInvManager: boolean;
  isInvAdmin: boolean;
}

export const isStorekeeperRole = (role: string | undefined): boolean =>
  moduleAtLeast("inventory", role, "storekeeper");

export const isInvManagerRole = (role: string | undefined): boolean =>
  moduleAtLeast("inventory", role, "inventory_manager");

export const isInvAdminRole = (role: string | undefined): boolean =>
  moduleAtLeast("inventory", role, "admin");

export const sameUser = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Boolean(a && b && normaliseEmail(a) === normaliseEmail(b));

/** Escape SQLite LIKE wildcards (`\`, `%`, `_`) for use with `ESCAPE '\'`. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Verify a branch/department unit exists and belongs to `scope.entityId`. */
export function assertUnitInEntity(
  scope: Pick<InvScope, "tree" | "unitIds">,
  unitId: string,
  label = "That branch or department unit",
): void {
  if (!scope.tree.byId.has(unitId)) throw new InvoiceError(`${label} does not exist`, 404);
  if (!scope.unitIds.includes(unitId)) {
    throw new InvoiceError(`${label} does not belong to this company`, 403);
  }
}

/** Verify a warehouse exists and belongs to `scope.entityId`. */
export async function assertWarehouseInEntity(env: Env, entityId: string, warehouseId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT id, entity_id FROM inv_warehouses WHERE id = ?")
    .bind(warehouseId)
    .first<{ id: string; entity_id: string }>();
  if (!row) throw new InvoiceError("That warehouse does not exist", 404);
  if (row.entity_id !== entityId) throw new InvoiceError("That warehouse does not belong to this company", 403);
}

/** Verify a purchase order exists and belongs to `scope.entityId`. */
export async function assertPoInEntity(
  env: Env,
  tree: Tree,
  entityId: string,
  purchaseOrderId: string,
): Promise<void> {
  const row = await env.DB.prepare("SELECT id, entity_id FROM purchase_orders WHERE id = ?")
    .bind(purchaseOrderId)
    .first<{ id: string; entity_id: string }>();
  if (!row) throw new InvoiceError("That purchase order does not exist", 404);
  const poLegalId = tree.byId.has(row.entity_id) ? companyUnits(tree, row.entity_id).legalId : row.entity_id;
  if (poLegalId !== entityId) {
    throw new InvoiceError("That purchase order does not belong to this company", 403);
  }
}

/** Verify a GRN exists and belongs to `scope.entityId`. */
export async function assertGrnInEntity(env: Env, entityId: string, grnId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT id, entity_id FROM inv_grns WHERE id = ?")
    .bind(grnId)
    .first<{ id: string; entity_id: string }>();
  if (!row) throw new InvoiceError("That goods receipt note does not exist", 404);
  if (row.entity_id !== entityId) {
    throw new InvoiceError("That goods receipt note does not belong to this company", 403);
  }
}

/** Highest Inventory role held on `unitId`, its legal entity, or any unit under that legal entity. */
export function invRoleFor(access: Map<string, string>, tree: Tree, unitId: string): InvRole | undefined {
  const direct = access.get(unitId);
  if (direct) return direct as InvRole;
  if (!tree.byId.has(unitId)) return undefined;
  const { legalId, unitIds } = companyUnits(tree, unitId);
  let best = access.get(legalId);
  for (const id of unitIds) {
    const r = access.get(id);
    if (r && (INV_ROLE_RANK[r] ?? 0) > (INV_ROLE_RANK[best ?? ""] ?? 0)) best = r;
  }
  return best as InvRole | undefined;
}

/** Verify the actor has Inventory access to `entityId` (or a unit inside it) and return its legalId. */
export function requireEntityAccess(access: Map<string, string>, tree: Tree, entityId: string): string {
  if (!entityId || !tree.byId.has(entityId)) throw new InvoiceError("That company or unit does not exist", 404);
  const role = invRoleFor(access, tree, entityId);
  if (!role) throw new InvoiceError("You have no Inventory role on that company or unit", 403);
  return companyUnits(tree, entityId).legalId;
}

export function requireStorekeeper(scope: Pick<InvScope, "isStorekeeper">, doing = "This action"): void {
  if (!scope.isStorekeeper) throw new InvoiceError(`${doing} requires the Storekeeper role or above`, 403);
}

export function requireInvManager(scope: Pick<InvScope, "isInvManager">, doing = "This action"): void {
  if (!scope.isInvManager) throw new InvoiceError(`${doing} requires the Inventory manager role or above`, 403);
}

export function requireInvAdmin(scope: Pick<InvScope, "isInvAdmin">, doing = "This action"): void {
  if (!scope.isInvAdmin) throw new InvoiceError(`${doing} requires the Inventory admin role`, 403);
}

/**
 * Resolve the Inventory request scope: actor, active unitId, legal entityId, all accessible legal
 * entities, and effective role booleans (`isStorekeeper`, `isInvManager`, `isInvAdmin`).
 * Pass `requestedUnitId` when the target company/unit comes from the request body.
 */
export async function invScope(c: Context<AppEnv>, requestedUnitId?: string): Promise<InvScope> {
  const { env, tree, email, request } = c.get("ctx");
  const access = await moduleAccessFor(env, tree, email, "inventory");
  if (!access.size) throw new InvoiceError("You do not have access to Centra Inventory", 403);

  const legalIds = [...new Set([...access.keys()].map((id) => companyUnits(tree, id).legalId))];
  const rawTarget = requestedUnitId || c.req.query("entityId") || c.req.query("unitId") || "";

  let unitId: string;
  if (rawTarget) {
    if (!tree.byId.has(rawTarget)) throw new InvoiceError("That company or unit does not exist", 404);
    const role = invRoleFor(access, tree, rawTarget);
    if (!role) throw new InvoiceError("You have no Inventory role on that company or unit", 403);
    unitId = rawTarget;
  } else {
    let picked = legalIds[0] ?? [...access.keys()][0];
    for (const id of legalIds) {
      if ((await modulesOf(env, tree, id)).inventory) {
        picked = id;
        break;
      }
    }
    unitId = picked;
  }

  const { legalId, unitIds } = companyUnits(tree, unitId);
  if (!(await modulesOf(env, tree, legalId)).inventory) {
    throw new InvoiceError("Centra Inventory is switched off for this company", 403);
  }
  const role = invRoleFor(access, tree, unitId) ?? "staff";

  return {
    env,
    tree,
    request,
    actor: email,
    actorNorm: normaliseEmail(email),
    unitId,
    entityId: legalId,
    unitIds,
    access,
    legalIds,
    role,
    isStorekeeper: isStorekeeperRole(role),
    isInvManager: isInvManagerRole(role),
    isInvAdmin: isInvAdminRole(role),
  };
}

/**
 * Atomic sequential document number via `inv_numbers`, e.g. `GRN-2026-0001`, `SRQ-2026-0001`,
 * `TRF-2026-0001`, `STK-2026-0001`, `AST-2026-0001`.
 * Transfers (`TRF`) use a global counter because `inv_transfers.transfer_no` is globally unique.
 */
export async function nextInvNumber(env: Env, entityId: string, kind: string): Promise<string> {
  const year = nowIso().slice(0, 4);
  const keyEntity = kind === "TRF" ? "GLOBAL" : entityId;
  const row = await env.DB.prepare(
    `INSERT INTO inv_numbers (entity_id, kind, year, last) VALUES (?, ?, ?, 1)
     ON CONFLICT (entity_id, kind, year) DO UPDATE SET last = last + 1
     RETURNING last`,
  )
    .bind(keyEntity, kind, year)
    .first<{ last: number }>();
  const seq = row?.last ?? 1;
  return `${kind}-${year}-${String(seq).padStart(4, "0")}`;
}

export const DEFAULT_INV_UNITS: ReadonlyArray<{ name: string; abbreviation: string }> = [
  { name: "Piece", abbreviation: "pcs" },
  { name: "Box", abbreviation: "box" },
  { name: "Pack", abbreviation: "pk" },
  { name: "Carton", abbreviation: "ctn" },
  { name: "Litre", abbreviation: "L" },
  { name: "Kilogram", abbreviation: "kg" },
  { name: "Metre", abbreviation: "m" },
  { name: "Ream", abbreviation: "rm" },
];

/** Seed the default units of measure for a company if it does not have any yet. */
export async function ensureDefaultUnits(env: Env, entityId: string): Promise<void> {
  const existing = await env.DB.prepare("SELECT 1 AS x FROM inv_units WHERE entity_id = ? LIMIT 1")
    .bind(entityId)
    .first<{ x: number }>();
  if (existing) return;
  const now = nowIso();
  await env.DB.batch(
    DEFAULT_INV_UNITS.map((u) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO inv_units (id, entity_id, name, abbreviation, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(crypto.randomUUID(), entityId, u.name, u.abbreviation, now),
    ),
  );
}

export interface CreateInvAlertInput {
  entityId: string;
  warehouseId?: string | null;
  itemId?: string | null;
  assetId?: string | null;
  alertType: InvAlertType;
  severity: InvAlertSeverity;
  message: string;
}

/** Insert an open exception alert if an identical open alert does not already exist. */
export async function createInvAlert(env: Env, input: CreateInvAlertInput): Promise<void> {
  const existing = await env.DB.prepare(
    `SELECT id FROM inv_alerts
     WHERE entity_id = ? AND alert_type = ? AND status = 'open'
       AND COALESCE(warehouse_id, '') = COALESCE(?, '')
       AND COALESCE(item_id, '') = COALESCE(?, '')
       AND COALESCE(asset_id, '') = COALESCE(?, '')
     LIMIT 1`,
  )
    .bind(input.entityId, input.alertType, input.warehouseId ?? null, input.itemId ?? null, input.assetId ?? null)
    .first<{ id: string }>();
  if (existing) return;
  await env.DB.prepare(
    `INSERT INTO inv_alerts (id, entity_id, warehouse_id, item_id, asset_id, alert_type, severity, message, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
  )
    .bind(
      crypto.randomUUID(),
      input.entityId,
      input.warehouseId ?? null,
      input.itemId ?? null,
      input.assetId ?? null,
      input.alertType,
      input.severity,
      input.message.slice(0, 500),
      nowIso(),
    )
    .run();
}

export interface RecordStockMovementInput {
  entityId: string;
  warehouseId: string;
  binId?: string | null;
  itemId: string;
  movementType: InvMovementType;
  qtyDelta: number;
  unitCostPesewas?: number;
  batchNo?: string;
  expiryOn?: string | null;
  refType?: InvRefType;
  refId?: string | null;
  actorUserId: string;
  custodianUserId?: string | null;
  approvedByUserId?: string | null;
  evidenceKey?: string;
  note?: string;
  qtyDamagedDelta?: number;
  qtyReservedDelta?: number;
}

/**
 * Append an immutable row to `inv_stock_movements`, atomically update `inv_stock_levels`,
 * enforce non-negative `qty_on_hand`, recalculate weighted-average cost on inbound costed receipts,
 * and evaluate `low_stock`, `out_of_stock`, and `repeated_adjustments` exception alerts.
 */
export async function recordStockMovement(env: Env, input: RecordStockMovementInput): Promise<InvStockMovement> {
  if (!Number.isFinite(input.qtyDelta) || input.qtyDelta === 0) {
    throw new InvoiceError("Quantity change cannot be zero");
  }

  const [item, warehouse] = await Promise.all([
    env.DB.prepare(
      "SELECT id, entity_id, sku, name, reorder_point, cost_wavg_pesewas FROM inv_items WHERE id = ? AND entity_id = ?",
    )
      .bind(input.itemId, input.entityId)
      .first<{
        id: string;
        entity_id: string;
        sku: string;
        name: string;
        reorder_point: number;
        cost_wavg_pesewas: number;
      }>(),
    env.DB.prepare("SELECT id, entity_id, name FROM inv_warehouses WHERE id = ? AND entity_id = ?")
      .bind(input.warehouseId, input.entityId)
      .first<{ id: string; entity_id: string; name: string }>(),
  ]);

  if (!item) throw new InvoiceError("That inventory item does not exist in this company", 404);
  if (!warehouse) throw new InvoiceError("That warehouse does not exist in this company", 404);

  if (input.binId) {
    const bin = await env.DB.prepare("SELECT id FROM inv_bins WHERE id = ? AND warehouse_id = ?")
      .bind(input.binId, input.warehouseId)
      .first<{ id: string }>();
    if (!bin) throw new InvoiceError("That bin does not belong to the chosen warehouse", 404);
  }

  const level = await env.DB.prepare(
    "SELECT id, bin_id, qty_on_hand, qty_reserved, qty_damaged, reorder_point FROM inv_stock_levels WHERE warehouse_id = ? AND item_id = ?",
  )
    .bind(input.warehouseId, input.itemId)
    .first<{
      id: string;
      bin_id: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      qty_damaged: number;
      reorder_point: number;
    }>();

  const currentQty = level?.qty_on_hand ?? 0;
  const nextQty = Number((currentQty + input.qtyDelta).toFixed(6));
  if (nextQty < 0) {
    throw new InvoiceError(
      `Insufficient stock for ${item.name} (${item.sku}) in ${warehouse.name}: on hand ${currentQty}, requested change ${input.qtyDelta}`,
      409,
    );
  }

  const unitCostPesewas =
    input.unitCostPesewas !== undefined ? Math.max(0, Math.round(input.unitCostPesewas)) : item.cost_wavg_pesewas;

  // Recalculate weighted-average cost on inbound costed receipts (`grn_in`, or positive costed receipt).
  let nextWavg: number | null = null;
  const shouldUpdateWavg =
    input.qtyDelta > 0 &&
    (input.movementType === "grn_in" ||
      (input.unitCostPesewas !== undefined &&
        input.unitCostPesewas > 0 &&
        (input.movementType === "adjustment" ||
          input.movementType === "return_in" ||
          (input.movementType === "transfer_in" && item.cost_wavg_pesewas === 0))));

  if (shouldUpdateWavg) {
    const totals = await env.DB.prepare(
      "SELECT COALESCE(SUM(qty_on_hand), 0) AS total_qty FROM inv_stock_levels WHERE entity_id = ? AND item_id = ?",
    )
      .bind(input.entityId, input.itemId)
      .first<{ total_qty: number }>();
    const entityQtyBefore = Math.max(0, totals?.total_qty ?? 0);
    if (entityQtyBefore <= 0) {
      nextWavg = unitCostPesewas;
    } else {
      nextWavg = Math.round(
        (entityQtyBefore * item.cost_wavg_pesewas + input.qtyDelta * unitCostPesewas) /
          (entityQtyBefore + input.qtyDelta),
      );
    }
  }

  const now = nowIso();
  const movementId = crypto.randomUUID();
  const refType: InvRefType = input.refType ?? "manual";
  const expiryOn = input.expiryOn && input.expiryOn.trim() ? input.expiryOn.trim() : null;
  const batchNo = (input.batchNo ?? "").trim();
  const evidenceKey = (input.evidenceKey ?? "").trim();
  const note = (input.note ?? "").trim();
  const reservedDelta = input.qtyReservedDelta ?? 0;
  const damagedDelta = input.qtyDamagedDelta ?? 0;

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO inv_stock_movements (
         id, entity_id, warehouse_id, bin_id, item_id, movement_type, qty_delta, unit_cost_pesewas,
         batch_no, expiry_on, ref_type, ref_id, actor_user_id, custodian_user_id, approved_by_user_id,
         evidence_key, note, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      movementId,
      input.entityId,
      input.warehouseId,
      input.binId ?? null,
      input.itemId,
      input.movementType,
      input.qtyDelta,
      unitCostPesewas,
      batchNo,
      expiryOn,
      refType,
      input.refId ?? null,
      input.actorUserId,
      input.custodianUserId ?? null,
      input.approvedByUserId ?? null,
      evidenceKey,
      note,
      now,
    ),
  ];

  if (level) {
    const nextReserved = Math.max(0, Number((level.qty_reserved + reservedDelta).toFixed(6)));
    const nextDamaged = Math.max(0, Number((level.qty_damaged + damagedDelta).toFixed(6)));
    statements.push(
      env.DB.prepare(
        `UPDATE inv_stock_levels
         SET qty_on_hand = ?, qty_reserved = ?, qty_damaged = ?, bin_id = COALESCE(?, bin_id), updated_at = ?
         WHERE id = ?`,
      ).bind(nextQty, nextReserved, nextDamaged, input.binId ?? null, now, level.id),
    );
  } else {
    statements.push(
      env.DB.prepare(
        `INSERT INTO inv_stock_levels (
           id, entity_id, warehouse_id, bin_id, item_id, qty_on_hand, qty_reserved, qty_damaged, reorder_point, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        input.entityId,
        input.warehouseId,
        input.binId ?? null,
        input.itemId,
        nextQty,
        Math.max(0, reservedDelta),
        Math.max(0, damagedDelta),
        item.reorder_point,
        now,
      ),
    );
  }

  if (nextWavg !== null) {
    statements.push(
      env.DB.prepare("UPDATE inv_items SET cost_wavg_pesewas = ?, updated_at = ? WHERE id = ?").bind(
        nextWavg,
        now,
        input.itemId,
      ),
    );
  }

  await env.DB.batch(statements);

  // Evaluate stock threshold alerts (`out_of_stock` / `low_stock`) and auto-resolve when replenished.
  const effectiveReorder = level && level.reorder_point > 0 ? level.reorder_point : item.reorder_point;
  if (nextQty <= 0) {
    await env.DB.prepare(
      "UPDATE inv_alerts SET status = 'resolved' WHERE entity_id = ? AND warehouse_id = ? AND item_id = ? AND alert_type = 'low_stock' AND status = 'open'",
    )
      .bind(input.entityId, input.warehouseId, input.itemId)
      .run();
    await createInvAlert(env, {
      entityId: input.entityId,
      warehouseId: input.warehouseId,
      itemId: input.itemId,
      alertType: "out_of_stock",
      severity: "critical",
      message: `${item.name} (${item.sku}) is out of stock in ${warehouse.name}.`,
    });
  } else if (effectiveReorder > 0 && nextQty <= effectiveReorder) {
    await env.DB.prepare(
      "UPDATE inv_alerts SET status = 'resolved' WHERE entity_id = ? AND warehouse_id = ? AND item_id = ? AND alert_type = 'out_of_stock' AND status = 'open'",
    )
      .bind(input.entityId, input.warehouseId, input.itemId)
      .run();
    await createInvAlert(env, {
      entityId: input.entityId,
      warehouseId: input.warehouseId,
      itemId: input.itemId,
      alertType: "low_stock",
      severity: "warning",
      message: `${item.name} (${item.sku}) in ${warehouse.name} is at ${nextQty} (reorder point ${effectiveReorder}).`,
    });
  } else {
    await env.DB.prepare(
      "UPDATE inv_alerts SET status = 'resolved' WHERE entity_id = ? AND warehouse_id = ? AND item_id = ? AND alert_type IN ('low_stock', 'out_of_stock') AND status = 'open'",
    )
      .bind(input.entityId, input.warehouseId, input.itemId)
      .run();
  }

  // Anomaly check: 3 or more manual adjustments/write-offs on the same item in 30 days.
  if (input.movementType === "adjustment" || input.movementType === "write_off") {
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const adjCount = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM inv_stock_movements
       WHERE entity_id = ? AND item_id = ? AND movement_type IN ('adjustment', 'write_off') AND created_at >= ?`,
    )
      .bind(input.entityId, input.itemId, cutoff)
      .first<{ n: number }>();
    if ((adjCount?.n ?? 0) >= 3) {
      await createInvAlert(env, {
        entityId: input.entityId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        alertType: "repeated_adjustments",
        severity: "warning",
        message: `${item.name} (${item.sku}) has ${adjCount!.n} manual adjustments/write-offs in the last 30 days.`,
      });
    }
  }

  return {
    id: movementId,
    entityId: input.entityId,
    warehouseId: input.warehouseId,
    warehouseName: warehouse.name,
    binId: input.binId ?? null,
    itemId: input.itemId,
    sku: item.sku,
    itemName: item.name,
    movementType: input.movementType,
    qtyDelta: input.qtyDelta,
    unitCostPesewas,
    batchNo,
    expiryOn,
    refType,
    refId: input.refId ?? null,
    actorUserId: input.actorUserId,
    custodianUserId: input.custodianUserId ?? null,
    approvedByUserId: input.approvedByUserId ?? null,
    evidenceKey,
    note,
    createdAt: now,
  };
}

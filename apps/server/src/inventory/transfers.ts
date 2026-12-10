// Centra Inventory: inter-warehouse and inter-subsidiary stock transfers
// (create, dispatch -> in_transit + transfer_out, receive -> transfer_in + short-receipt alert, cancel).
import {
  InvTransferInput,
  InvTransferReceiveInput,
  type InvTransfer,
  type InvTransferLine,
  type InvTransferStatus,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { modulesOf } from "../modules";
import {
  createInvAlert,
  invRoleFor,
  invScope,
  isStorekeeperRole,
  nextInvNumber,
  recordStockMovement,
  requireEntityAccess,
  requireInvManager,
  requireStorekeeper,
} from "./helpers";

export const transfersApi = new Hono<AppEnv>();

interface TransferRow {
  id: string;
  transfer_no: string;
  from_entity_id: string;
  from_warehouse_id: string;
  from_warehouse_name?: string | null;
  to_entity_id: string;
  to_warehouse_id: string;
  to_warehouse_name?: string | null;
  status: InvTransferStatus;
  dispatched_by: string | null;
  dispatched_at: string | null;
  received_by: string | null;
  received_at: string | null;
  note: string;
  created_at: string;
}

interface TransferLineRow {
  id: string;
  transfer_id: string;
  item_id: string;
  sku?: string | null;
  item_name?: string | null;
  qty_sent: number;
  qty_received: number;
  note: string;
}

function mapLine(r: TransferLineRow): InvTransferLine {
  return {
    id: r.id,
    transferId: r.transfer_id,
    itemId: r.item_id,
    ...(r.sku != null ? { sku: r.sku } : {}),
    ...(r.item_name != null ? { itemName: r.item_name } : {}),
    qtySent: r.qty_sent,
    qtyReceived: r.qty_received,
    note: r.note,
  };
}

function mapTransfer(r: TransferRow, lines?: InvTransferLine[]): InvTransfer {
  return {
    id: r.id,
    transferNo: r.transfer_no,
    fromEntityId: r.from_entity_id,
    fromWarehouseId: r.from_warehouse_id,
    ...(r.from_warehouse_name != null ? { fromWarehouseName: r.from_warehouse_name } : {}),
    toEntityId: r.to_entity_id,
    toWarehouseId: r.to_warehouse_id,
    ...(r.to_warehouse_name != null ? { toWarehouseName: r.to_warehouse_name } : {}),
    status: r.status,
    dispatchedBy: r.dispatched_by,
    dispatchedAt: r.dispatched_at,
    receivedBy: r.received_by,
    receivedAt: r.received_at,
    note: r.note,
    createdAt: r.created_at,
    ...(lines !== undefined ? { lines } : {}),
  };
}

async function loadTransferLines(env: Env, transferIds: string[]): Promise<Map<string, InvTransferLine[]>> {
  const out = new Map<string, InvTransferLine[]>();
  if (!transferIds.length) return out;
  const marks = transferIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.transfer_id, l.item_id, i.sku, i.name AS item_name,
            l.qty_sent, l.qty_received, l.note
     FROM inv_transfer_lines l
     LEFT JOIN inv_items i ON i.id = l.item_id
     WHERE l.transfer_id IN (${marks})
     ORDER BY l.rowid`,
  )
    .bind(...transferIds)
    .all<TransferLineRow>();
  for (const r of results) {
    const list = out.get(r.transfer_id) ?? [];
    list.push(mapLine(r));
    out.set(r.transfer_id, list);
  }
  return out;
}

async function loadTransfer(env: Env, id: string): Promise<{ row: TransferRow; lines: InvTransferLine[] }> {
  const row = await env.DB.prepare(
    `SELECT t.*,
            fw.name AS from_warehouse_name,
            tw.name AS to_warehouse_name
     FROM inv_transfers t
     LEFT JOIN inv_warehouses fw ON fw.id = t.from_warehouse_id
     LEFT JOIN inv_warehouses tw ON tw.id = t.to_warehouse_id
     WHERE t.id = ?`,
  )
    .bind(id)
    .first<TransferRow>();
  if (!row) throw new InvoiceError("That stock transfer does not exist", 404);
  const linesMap = await loadTransferLines(env, [id]);
  return { row, lines: linesMap.get(id) ?? [] };
}

/**
 * For inter-subsidiary transfers, ensure the destination legal entity has a matching SKU in
 * `inv_items` so `transfer_in` posts cleanly into the destination entity's stock ledger.
 */
async function resolveDestinationItem(
  env: Env,
  sourceItemId: string,
  fromEntityId: string,
  toEntityId: string,
  actor: string,
): Promise<{ destItemId: string; name: string; sku: string; costWavgPesewas: number }> {
  const src = await env.DB.prepare(
    `SELECT id, sku, barcode, name, description, item_type, track_batches, reorder_point, cost_wavg_pesewas
     FROM inv_items WHERE id = ?`,
  )
    .bind(sourceItemId)
    .first<{
      id: string;
      sku: string;
      barcode: string;
      name: string;
      description: string;
      item_type: string;
      track_batches: number;
      reorder_point: number;
      cost_wavg_pesewas: number;
    }>();
  if (!src) throw new InvoiceError("Source item no longer exists", 404);

  if (fromEntityId === toEntityId) {
    return { destItemId: src.id, name: src.name, sku: src.sku, costWavgPesewas: src.cost_wavg_pesewas };
  }

  const existing = await env.DB.prepare("SELECT id FROM inv_items WHERE entity_id = ? AND sku = ?")
    .bind(toEntityId, src.sku)
    .first<{ id: string }>();
  if (existing) {
    return { destItemId: existing.id, name: src.name, sku: src.sku, costWavgPesewas: src.cost_wavg_pesewas };
  }

  const newId = crypto.randomUUID();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO inv_items (
       id, entity_id, sku, barcode, name, description, item_type, track_batches,
       reorder_point, cost_wavg_pesewas, active, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  )
    .bind(
      newId,
      toEntityId,
      src.sku,
      src.barcode,
      src.name,
      src.description,
      src.item_type,
      src.track_batches,
      src.reorder_point,
      src.cost_wavg_pesewas,
      actor,
      now,
      now,
    )
    .run();

  return { destItemId: newId, name: src.name, sku: src.sku, costWavgPesewas: src.cost_wavg_pesewas };
}

transfersApi.get("/transfers", async (c) => {
  const scope = await invScope(c);
  requireStorekeeper(scope, "Viewing stock transfers");
  const entityFilter = c.req.query("entityId");
  const statusFilter = c.req.query("status");

  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;

  if (!entityIds.length) return json({ transfers: [] });

  const marks = entityIds.map(() => "?").join(",");
  const where: string[] = [`(t.from_entity_id IN (${marks}) OR t.to_entity_id IN (${marks}))`];
  const binds: unknown[] = [...entityIds, ...entityIds];

  if (statusFilter) {
    where.push("t.status = ?");
    binds.push(statusFilter);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT t.*,
            fw.name AS from_warehouse_name,
            tw.name AS to_warehouse_name
     FROM inv_transfers t
     LEFT JOIN inv_warehouses fw ON fw.id = t.from_warehouse_id
     LEFT JOIN inv_warehouses tw ON tw.id = t.to_warehouse_id
     WHERE ${where.join(" AND ")}
     ORDER BY t.created_at DESC
     LIMIT 200`,
  )
    .bind(...binds)
    .all<TransferRow>();

  const linesMap = await loadTransferLines(
    scope.env,
    results.map((r) => r.id),
  );

  return json({
    transfers: results.map((r) => mapTransfer(r, linesMap.get(r.id) ?? [])),
  });
});

transfersApi.post("/transfers", async (c) => {
  const input = await valid(c.req.raw, InvTransferInput);
  const scope = await invScope(c, input.fromEntityId);
  requireStorekeeper(scope, "Creating stock transfers");

  const toEntityId = requireEntityAccess(scope.access, scope.tree, input.toEntityId);
  if (!(await modulesOf(scope.env, scope.tree, toEntityId)).inventory) {
    throw new InvoiceError("Centra Inventory is switched off for the destination company", 403);
  }

  if (input.fromWarehouseId === input.toWarehouseId) {
    throw new InvoiceError("Source and destination warehouses must be different");
  }

  const [fromWh, toWh] = await Promise.all([
    scope.env.DB.prepare("SELECT id, entity_id, active FROM inv_warehouses WHERE id = ?")
      .bind(input.fromWarehouseId)
      .first<{ id: string; entity_id: string; active: number }>(),
    scope.env.DB.prepare("SELECT id, entity_id, active FROM inv_warehouses WHERE id = ?")
      .bind(input.toWarehouseId)
      .first<{ id: string; entity_id: string; active: number }>(),
  ]);

  if (!fromWh || !fromWh.active || fromWh.entity_id !== scope.entityId) {
    throw new InvoiceError("Source warehouse does not belong to the source company", 404);
  }
  if (!toWh || !toWh.active || toWh.entity_id !== toEntityId) {
    throw new InvoiceError("Destination warehouse does not belong to the destination company", 404);
  }

  const uniqueItemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const { results: items } = await scope.env.DB.prepare(
    `SELECT id FROM inv_items WHERE entity_id = ? AND active = 1 AND id IN (${uniqueItemIds.map(() => "?").join(",")})`,
  )
    .bind(scope.entityId, ...uniqueItemIds)
    .all<{ id: string }>();

  const validItems = new Set(items.map((i) => i.id));
  for (const line of input.lines) {
    if (!validItems.has(line.itemId)) {
      throw new InvoiceError("One or more items do not exist in the source company", 404);
    }
  }

  const id = crypto.randomUUID();
  const transferNo = await nextInvNumber(scope.env, scope.entityId, "TRF");
  const now = nowIso();

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      `INSERT INTO inv_transfers (
         id, transfer_no, from_entity_id, from_warehouse_id, to_entity_id, to_warehouse_id,
         status, note, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    ).bind(id, transferNo, scope.entityId, fromWh.id, toEntityId, toWh.id, input.note, now),
    ...input.lines.map((line) =>
      scope.env.DB.prepare(
        `INSERT INTO inv_transfer_lines (id, transfer_id, item_id, qty_sent, qty_received, note)
         VALUES (?, ?, ?, ?, 0, ?)`,
      ).bind(crypto.randomUUID(), id, line.itemId, line.qtySent, line.note),
    ),
  ]);

  const created = await loadTransfer(scope.env, id);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "transfer.create",
    summary: `Created stock transfer ${transferNo}`,
    actor: scope.actor,
  });
  return json(mapTransfer(created.row, created.lines), 201);
});

transfersApi.get("/transfers/:id", async (c) => {
  const scope = await invScope(c);
  const { row, lines } = await loadTransfer(scope.env, c.req.param("id"));
  const fromRole = invRoleFor(scope.access, scope.tree, row.from_entity_id);
  const toRole = invRoleFor(scope.access, scope.tree, row.to_entity_id);
  if (!fromRole && !toRole) {
    throw new InvoiceError("You do not have Inventory access to this transfer", 403);
  }
  if (!isStorekeeperRole(fromRole) && !isStorekeeperRole(toRole)) {
    throw new InvoiceError("Viewing stock transfers requires the Storekeeper role or above", 403);
  }
  return json(mapTransfer(row, lines));
});

transfersApi.post("/transfers/:id/dispatch", async (c) => {
  const { row, lines } = await loadTransfer(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.from_entity_id);
  requireStorekeeper(scope, "Dispatching stock transfers");

  if (row.status !== "draft") {
    throw new InvoiceError("Only draft transfers can be dispatched", 409);
  }

  // Pre-check available stock in source warehouse across all lines.
  const itemTotals = new Map<string, number>();
  for (const line of lines) {
    itemTotals.set(line.itemId, (itemTotals.get(line.itemId) ?? 0) + line.qtySent);
  }
  for (const [itemId, needed] of itemTotals.entries()) {
    const lvl = await scope.env.DB.prepare(
      "SELECT qty_on_hand FROM inv_stock_levels WHERE warehouse_id = ? AND item_id = ?",
    )
      .bind(row.from_warehouse_id, itemId)
      .first<{ qty_on_hand: number }>();
    const onHand = lvl?.qty_on_hand ?? 0;
    if (onHand < needed) {
      const line = lines.find((l) => l.itemId === itemId);
      throw new InvoiceError(
        `Insufficient stock to dispatch ${line?.itemName ?? itemId}: on hand ${onHand}, transfer requires ${needed}`,
        409,
      );
    }
  }

  for (const line of lines) {
    await recordStockMovement(scope.env, {
      entityId: row.from_entity_id,
      warehouseId: row.from_warehouse_id,
      itemId: line.itemId,
      movementType: "transfer_out",
      qtyDelta: -line.qtySent,
      refType: "transfer",
      refId: row.id,
      actorUserId: scope.actor,
      note: line.note || `Transfer ${row.transfer_no} dispatched`,
    });
  }

  await scope.env.DB.prepare(
    "UPDATE inv_transfers SET status = 'in_transit', dispatched_by = ?, dispatched_at = ? WHERE id = ?",
  )
    .bind(scope.actor, nowIso(), row.id)
    .run();

  await logActivity(scope.env, {
    unitId: row.from_entity_id,
    kind: "inventory",
    recordId: row.id,
    action: "transfer.dispatch",
    summary: `Dispatched stock transfer ${row.transfer_no}`,
    actor: scope.actor,
  });

  const updated = await loadTransfer(scope.env, row.id);
  return json(mapTransfer(updated.row, updated.lines));
});

transfersApi.post("/transfers/:id/receive", async (c) => {
  const input = await valid(c.req.raw, InvTransferReceiveInput);
  const { row, lines } = await loadTransfer(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.to_entity_id);
  requireStorekeeper(scope, "Receiving stock transfers");

  if (row.status !== "in_transit") {
    throw new InvoiceError("Only in-transit transfers can be received", 409);
  }

  const overrides = new Map((input.lines ?? []).map((l) => [l.lineId, l]));
  const lineUpdates: D1PreparedStatement[] = [];

  for (const line of lines) {
    const ov = overrides.get(line.id);
    const qtyReceived = ov ? ov.qtyReceived : line.qtySent;
    const lineNote = ov?.note?.trim() || line.note;

    if (qtyReceived < 0) throw new InvoiceError("Received quantity cannot be negative");

    const dest = await resolveDestinationItem(
      scope.env,
      line.itemId,
      row.from_entity_id,
      row.to_entity_id,
      scope.actor,
    );

    if (qtyReceived > 0) {
      await recordStockMovement(scope.env, {
        entityId: row.to_entity_id,
        warehouseId: row.to_warehouse_id,
        itemId: dest.destItemId,
        movementType: "transfer_in",
        qtyDelta: qtyReceived,
        unitCostPesewas: dest.costWavgPesewas,
        refType: "transfer",
        refId: row.id,
        actorUserId: scope.actor,
        note: lineNote || input.note || `Transfer ${row.transfer_no} received`,
      });
    }

    if (qtyReceived !== line.qtySent) {
      const diff = Number((qtyReceived - line.qtySent).toFixed(6));
      await createInvAlert(scope.env, {
        entityId: row.to_entity_id,
        warehouseId: row.to_warehouse_id,
        itemId: dest.destItemId,
        alertType: "high_variance",
        severity: qtyReceived < line.qtySent ? "warning" : "info",
        message: `Transfer ${row.transfer_no} receipt discrepancy for ${dest.name} (${dest.sku}): sent ${line.qtySent}, received ${qtyReceived} (${diff > 0 ? "+" : ""}${diff}).`,
      });
    }

    lineUpdates.push(
      scope.env.DB.prepare("UPDATE inv_transfer_lines SET qty_received = ?, note = ? WHERE id = ?").bind(
        qtyReceived,
        lineNote,
        line.id,
      ),
    );
  }

  await scope.env.DB.batch([
    ...lineUpdates,
    scope.env.DB.prepare(
      "UPDATE inv_transfers SET status = 'completed', received_by = ?, received_at = ? WHERE id = ?",
    ).bind(scope.actor, nowIso(), row.id),
  ]);

  await logActivity(scope.env, {
    unitId: row.to_entity_id,
    kind: "inventory",
    recordId: row.id,
    action: "transfer.receive",
    summary: `Received stock transfer ${row.transfer_no}`,
    actor: scope.actor,
  });

  const updated = await loadTransfer(scope.env, row.id);
  return json(mapTransfer(updated.row, updated.lines));
});

transfersApi.post("/transfers/:id/cancel", async (c) => {
  const { row, lines } = await loadTransfer(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.from_entity_id);

  if (row.status === "completed" || row.status === "cancelled") {
    throw new InvoiceError("Completed or cancelled transfers cannot be cancelled", 409);
  }

  if (row.status === "draft") {
    requireStorekeeper(scope, "Cancelling a draft transfer");
  } else {
    // Reversing an in-transit transfer returns the dispatched stock to the source warehouse.
    requireInvManager(scope, "Cancelling an in-transit transfer");
    for (const line of lines) {
      await recordStockMovement(scope.env, {
        entityId: row.from_entity_id,
        warehouseId: row.from_warehouse_id,
        itemId: line.itemId,
        movementType: "return_in",
        qtyDelta: line.qtySent,
        refType: "transfer",
        refId: row.id,
        actorUserId: scope.actor,
        approvedByUserId: scope.actor,
        note: `Cancelled in-transit transfer ${row.transfer_no}`,
      });
    }
  }

  await scope.env.DB.prepare("UPDATE inv_transfers SET status = 'cancelled' WHERE id = ?")
    .bind(row.id)
    .run();

  await logActivity(scope.env, {
    unitId: row.from_entity_id,
    kind: "inventory",
    recordId: row.id,
    action: "transfer.cancel",
    summary: `Cancelled stock transfer ${row.transfer_no}`,
    actor: scope.actor,
  });

  const updated = await loadTransfer(scope.env, row.id);
  return json(mapTransfer(updated.row, updated.lines));
});

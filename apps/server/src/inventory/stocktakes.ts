// Centra Inventory: physical stocktakes (open snapshot of current inv_stock_levels,
// submit physical counts, approve & reconcile variances with Segregation of Duties).
import {
  InvStocktakeApproveInput,
  InvStocktakeCountInput,
  InvStocktakeInput,
  type InvStocktake,
  type InvStocktakeLine,
  type InvStocktakeStatus,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import {
  createInvAlert,
  invScope,
  nextInvNumber,
  recordStockMovement,
  requireEntityAccess,
  requireInvManager,
  requireStorekeeper,
  sameUser,
} from "./helpers";

export const stocktakesApi = new Hono<AppEnv>();

interface StocktakeRow {
  id: string;
  entity_id: string;
  count_no: string;
  warehouse_id: string;
  warehouse_name?: string | null;
  status: InvStocktakeStatus;
  counted_by: string | null;
  counted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  note: string;
  created_at: string;
}

interface StocktakeLineRow {
  id: string;
  stocktake_id: string;
  item_id: string;
  sku?: string | null;
  item_name?: string | null;
  qty_system: number;
  qty_counted: number | null;
  variance: number;
  unit_cost_pesewas: number;
  reason: string;
}

function mapLine(r: StocktakeLineRow): InvStocktakeLine {
  return {
    id: r.id,
    stocktakeId: r.stocktake_id,
    itemId: r.item_id,
    ...(r.sku != null ? { sku: r.sku } : {}),
    ...(r.item_name != null ? { itemName: r.item_name } : {}),
    qtySystem: r.qty_system,
    qtyCounted: r.qty_counted,
    variance: r.variance,
    unitCostPesewas: r.unit_cost_pesewas,
    reason: r.reason,
  };
}

function mapStocktake(r: StocktakeRow, lines?: InvStocktakeLine[]): InvStocktake {
  return {
    id: r.id,
    entityId: r.entity_id,
    countNo: r.count_no,
    warehouseId: r.warehouse_id,
    ...(r.warehouse_name != null ? { warehouseName: r.warehouse_name } : {}),
    status: r.status,
    countedBy: r.counted_by,
    countedAt: r.counted_at,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    note: r.note,
    createdAt: r.created_at,
    ...(lines !== undefined ? { lines } : {}),
  };
}

async function loadStocktakeLines(env: Env, stocktakeIds: string[]): Promise<Map<string, InvStocktakeLine[]>> {
  const out = new Map<string, InvStocktakeLine[]>();
  if (!stocktakeIds.length) return out;
  const marks = stocktakeIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.stocktake_id, l.item_id, i.sku, i.name AS item_name,
            l.qty_system, l.qty_counted, l.variance, l.unit_cost_pesewas, l.reason
     FROM inv_stocktake_lines l
     LEFT JOIN inv_items i ON i.id = l.item_id
     WHERE l.stocktake_id IN (${marks})
     ORDER BY i.name, l.rowid`,
  )
    .bind(...stocktakeIds)
    .all<StocktakeLineRow>();
  for (const r of results) {
    const list = out.get(r.stocktake_id) ?? [];
    list.push(mapLine(r));
    out.set(r.stocktake_id, list);
  }
  return out;
}

async function loadStocktake(env: Env, id: string): Promise<{ row: StocktakeRow; lines: InvStocktakeLine[] }> {
  const row = await env.DB.prepare(
    `SELECT s.*, w.name AS warehouse_name
     FROM inv_stocktakes s
     LEFT JOIN inv_warehouses w ON w.id = s.warehouse_id
     WHERE s.id = ?`,
  )
    .bind(id)
    .first<StocktakeRow>();
  if (!row) throw new InvoiceError("That stocktake session does not exist", 404);
  const linesMap = await loadStocktakeLines(env, [id]);
  return { row, lines: linesMap.get(id) ?? [] };
}

stocktakesApi.get("/stocktakes", async (c) => {
  const scope = await invScope(c);
  requireStorekeeper(scope, "Viewing stocktakes");
  const entityFilter = c.req.query("entityId");
  const statusFilter = c.req.query("status");

  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;

  if (!entityIds.length) return json({ stocktakes: [] });

  const where: string[] = [`s.entity_id IN (${entityIds.map(() => "?").join(",")})`];
  const binds: unknown[] = [...entityIds];

  if (statusFilter) {
    where.push("s.status = ?");
    binds.push(statusFilter);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT s.*, w.name AS warehouse_name
     FROM inv_stocktakes s
     LEFT JOIN inv_warehouses w ON w.id = s.warehouse_id
     WHERE ${where.join(" AND ")}
     ORDER BY s.created_at DESC
     LIMIT 100`,
  )
    .bind(...binds)
    .all<StocktakeRow>();

  const linesMap = await loadStocktakeLines(
    scope.env,
    results.map((r) => r.id),
  );

  return json({
    stocktakes: results.map((r) => mapStocktake(r, linesMap.get(r.id) ?? [])),
  });
});

stocktakesApi.post("/stocktakes", async (c) => {
  const input = await valid(c.req.raw, InvStocktakeInput);
  const scope = await invScope(c, input.entityId);
  requireStorekeeper(scope, "Opening a physical stocktake");

  const warehouse = await scope.env.DB.prepare(
    "SELECT id, entity_id, active FROM inv_warehouses WHERE id = ? AND entity_id = ?",
  )
    .bind(input.warehouseId, scope.entityId)
    .first<{ id: string; entity_id: string; active: number }>();
  if (!warehouse || !warehouse.active) {
    throw new InvoiceError("Choose an active warehouse in this company", 404);
  }

  let snapshot: Array<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>;

  if (input.itemIds && input.itemIds.length > 0) {
    const uniqueIds = [...new Set(input.itemIds)];
    const marks = uniqueIds.map(() => "?").join(",");
    const { results } = await scope.env.DB.prepare(
      `SELECT i.id AS item_id, COALESCE(l.qty_on_hand, 0) AS qty_system, i.cost_wavg_pesewas
       FROM inv_items i
       LEFT JOIN inv_stock_levels l ON l.item_id = i.id AND l.warehouse_id = ?
       WHERE i.entity_id = ? AND i.active = 1 AND i.id IN (${marks})
       ORDER BY i.name`,
    )
      .bind(warehouse.id, scope.entityId, ...uniqueIds)
      .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();
    snapshot = results;
  } else {
    const { results } = await scope.env.DB.prepare(
      `SELECT l.item_id, l.qty_on_hand AS qty_system, i.cost_wavg_pesewas
       FROM inv_stock_levels l
       JOIN inv_items i ON i.id = l.item_id
       WHERE l.warehouse_id = ? AND l.entity_id = ? AND i.active = 1
       ORDER BY i.name`,
    )
      .bind(warehouse.id, scope.entityId)
      .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();

    if (results.length > 0) {
      snapshot = results;
    } else {
      const { results: catalog } = await scope.env.DB.prepare(
        `SELECT id AS item_id, 0 AS qty_system, cost_wavg_pesewas
         FROM inv_items
         WHERE entity_id = ? AND active = 1
         ORDER BY name
         LIMIT 200`,
      )
        .bind(scope.entityId)
        .all<{ item_id: string; qty_system: number; cost_wavg_pesewas: number }>();
      snapshot = catalog;
    }
  }

  if (!snapshot.length) {
    throw new InvoiceError("Add at least one active item before starting a stocktake", 409);
  }

  const id = crypto.randomUUID();
  const countNo = await nextInvNumber(scope.env, scope.entityId, "STK");
  const now = nowIso();

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      `INSERT INTO inv_stocktakes (id, entity_id, count_no, warehouse_id, status, note, created_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?)`,
    ).bind(id, scope.entityId, countNo, warehouse.id, input.note, now),
    ...snapshot.map((s) =>
      scope.env.DB.prepare(
        `INSERT INTO inv_stocktake_lines (
           id, stocktake_id, item_id, qty_system, qty_counted, variance, unit_cost_pesewas, reason
         ) VALUES (?, ?, ?, ?, NULL, 0, ?, '')`,
      ).bind(crypto.randomUUID(), id, s.item_id, s.qty_system, s.cost_wavg_pesewas),
    ),
  ]);

  const created = await loadStocktake(scope.env, id);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "stocktake.open",
    summary: `Opened stocktake ${countNo}`,
    actor: scope.actor,
  });
  return json(mapStocktake(created.row, created.lines), 201);
});

stocktakesApi.get("/stocktakes/:id", async (c) => {
  const { row, lines } = await loadStocktake(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  requireStorekeeper(scope, "Viewing stocktakes");
  return json(mapStocktake(row, lines));
});

stocktakesApi.post("/stocktakes/:id/count", async (c) => {
  const input = await valid(c.req.raw, InvStocktakeCountInput);
  const { row, lines } = await loadStocktake(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  requireStorekeeper(scope, "Submitting physical stocktake counts");

  if (row.status !== "open" && row.status !== "counted") {
    throw new InvoiceError("Counts can only be submitted while a stocktake is open", 409);
  }

  const lineById = new Map(lines.map((l) => [l.id, l]));
  const stmts: D1PreparedStatement[] = [];

  for (const entry of input.lines) {
    const existing = lineById.get(entry.lineId);
    if (!existing) throw new InvoiceError(`Line ${entry.lineId} does not belong to this stocktake`, 404);
    const variance = Number((entry.qtyCounted - existing.qtySystem).toFixed(6));
    stmts.push(
      scope.env.DB.prepare(
        "UPDATE inv_stocktake_lines SET qty_counted = ?, variance = ?, reason = ? WHERE id = ?",
      ).bind(entry.qtyCounted, variance, entry.reason, entry.lineId),
    );
  }

  const mergedNote = input.note ? (row.note ? `${row.note}\n${input.note}` : input.note) : row.note;
  stmts.push(
    scope.env.DB.prepare(
      `UPDATE inv_stocktakes
       SET status = 'counted', counted_by = ?, counted_at = ?, note = ?
       WHERE id = ?`,
    ).bind(scope.actor, nowIso(), mergedNote.slice(0, 1000), row.id),
  );

  await scope.env.DB.batch(stmts);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "stocktake.count",
    summary: `Submitted physical count for stocktake ${row.count_no}`,
    actor: scope.actor,
  });
  const updated = await loadStocktake(scope.env, row.id);
  return json(mapStocktake(updated.row, updated.lines));
});

stocktakesApi.post("/stocktakes/:id/approve", async (c) => {
  const input = await valid(c.req.raw, InvStocktakeApproveInput);
  const { row, lines } = await loadStocktake(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  requireInvManager(scope, "Approving and reconciling stocktake variances");
  if (row.status !== "counted") {
    throw new InvoiceError("Submit physical counts before approving a stocktake", 409);
  }
  if (sameUser(row.counted_by, scope.actor)) {
    throw new InvoiceError("Segregation of duties: the person who counted this stocktake cannot self-approve variance reconciliation", 403);
  }

  // Post variance movements for every counted line with a non-zero variance.
  for (const line of lines) {
    if (line.qtyCounted === null || line.variance === 0) continue;

    await recordStockMovement(scope.env, {
      entityId: row.entity_id,
      warehouseId: row.warehouse_id,
      itemId: line.itemId,
      movementType: "stocktake_variance",
      qtyDelta: line.variance,
      unitCostPesewas: line.unitCostPesewas,
      refType: "stocktake",
      refId: row.id,
      actorUserId: scope.actor,
      approvedByUserId: scope.actor,
      note: line.reason || input.note || `Stocktake ${row.count_no} variance reconciliation`,
    });

    const highAbs = Math.abs(line.variance) >= 10;
    const highPct = line.qtySystem > 0 && Math.abs(line.variance) / line.qtySystem >= 0.1;
    if (highAbs || highPct) {
      await createInvAlert(scope.env, {
        entityId: row.entity_id,
        warehouseId: row.warehouse_id,
        itemId: line.itemId,
        alertType: "high_variance",
        severity: "warning",
        message: `High stocktake variance on ${row.count_no} for ${line.itemName ?? line.itemId}: system ${line.qtySystem}, counted ${line.qtyCounted} (variance ${line.variance > 0 ? "+" : ""}${line.variance}).`,
      });
    }
  }

  const mergedNote = input.note ? (row.note ? `${row.note}\n${input.note}` : input.note) : row.note;
  await scope.env.DB.prepare(
    `UPDATE inv_stocktakes
     SET status = 'reconciled', approved_by = ?, approved_at = ?, note = ?
     WHERE id = ?`,
  )
    .bind(scope.actor, nowIso(), mergedNote.slice(0, 1000), row.id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "stocktake.approve",
    summary: `Approved and reconciled stocktake ${row.count_no}`,
    actor: scope.actor,
  });

  const updated = await loadStocktake(scope.env, row.id);
  return json(mapStocktake(updated.row, updated.lines));
});

stocktakesApi.post("/stocktakes/:id/cancel", async (c) => {
  const { row } = await loadStocktake(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  if (row.status === "reconciled" || row.status === "cancelled") {
    throw new InvoiceError("Reconciled or cancelled stocktakes cannot be cancelled", 409);
  }
  if (row.status === "counted") {
    requireInvManager(scope, "Cancelling a counted stocktake");
  } else {
    requireStorekeeper(scope, "Cancelling an open stocktake");
  }

  await scope.env.DB.prepare("UPDATE inv_stocktakes SET status = 'cancelled' WHERE id = ?")
    .bind(row.id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "stocktake.cancel",
    summary: `Cancelled stocktake ${row.count_no}`,
    actor: scope.actor,
  });

  const updated = await loadStocktake(scope.env, row.id);
  return json(mapStocktake(updated.row, updated.lines));
});

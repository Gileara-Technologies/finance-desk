// Centra Inventory Overview dashboard, options, alerts (list/ack/resolve), stock valuation,
// slow-moving/dead stock, and 30-day consumption burn-rate intelligence.
import {
  InvAlertActionInput,
  type InvAlert,
  type InvAlertSeverity,
  type InvAlertStatus,
  type InvAlertType,
  type InvBin,
  type InvBurnRateItem,
  type InvCategory,
  type InvDashboard,
  type InvDeadStockItem,
  type InvMovementType,
  type InvOptions,
  type InvRefType,
  type InvStockMovement,
  type InvUnit,
  type InvWarehouse,
  type InvWarehouseValuation,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { ensureDefaultUnits, invScope, isStorekeeperRole, requireStorekeeper } from "./helpers";

export const dashboard = new Hono<AppEnv>();

interface AlertRow {
  id: string;
  entity_id: string;
  warehouse_id: string | null;
  item_id: string | null;
  asset_id: string | null;
  alert_type: InvAlertType;
  severity: InvAlertSeverity;
  message: string;
  status: InvAlertStatus;
  acked_by: string | null;
  acked_at: string | null;
  created_at: string;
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

const mapAlert = (r: AlertRow): InvAlert => ({
  id: r.id,
  entityId: r.entity_id,
  warehouseId: r.warehouse_id,
  itemId: r.item_id,
  assetId: r.asset_id,
  alertType: r.alert_type,
  severity: r.severity,
  message: r.message,
  status: r.status,
  ackedBy: r.acked_by,
  ackedAt: r.acked_at,
  createdAt: r.created_at,
});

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

// ---- Options ----

dashboard.get("/options", async (c) => {
  const scope = await invScope(c);
  await ensureDefaultUnits(scope.env, scope.entityId);

  const units = [...scope.tree.byId.values()]
    .filter((u) => !u.parentId)
    .flatMap((r) => scope.tree.subtree(r.id))
    .filter((u) => scope.access.has(u.id))
    .map((u) => {
      const role = scope.access.get(u.id)!;
      return {
        id: u.id,
        name: u.name,
        path: scope.tree.chain(u.id).reverse().map((x) => x.name),
        legalId: scope.tree.legalUnit(u.id).id,
        role,
        team: isStorekeeperRole(role),
      };
    });

  const relevantUnitIds = new Set<string>();
  for (const id of scope.access.keys()) {
    for (const u of scope.tree.chain(id)) relevantUnitIds.add(u.id);
  }
  const unitList = [...relevantUnitIds];

  const [whRes, catRes, uomRes, peopleRes] = await Promise.all([
    scope.env.DB.prepare("SELECT * FROM inv_warehouses WHERE entity_id = ? AND active = 1 ORDER BY name")
      .bind(scope.entityId)
      .all<{
        id: string;
        entity_id: string;
        unit_id: string | null;
        code: string;
        name: string;
        location: string;
        manager_user_id: string | null;
        is_shared: number;
        active: number;
        created_at: string;
      }>(),
    scope.env.DB.prepare("SELECT * FROM inv_categories WHERE entity_id = ? AND active = 1 ORDER BY name")
      .bind(scope.entityId)
      .all<{
        id: string;
        entity_id: string;
        name: string;
        parent_id: string | null;
        code: string;
        active: number;
        created_at: string;
      }>(),
    scope.env.DB.prepare("SELECT * FROM inv_units WHERE entity_id = ? ORDER BY name")
      .bind(scope.entityId)
      .all<{ id: string; entity_id: string; name: string; abbreviation: string; created_at: string }>(),
    unitList.length
      ? scope.env.DB.prepare(
          `SELECT DISTINCT u.email, u.name
           FROM users u
           WHERE u.active = 1 AND (
             EXISTS (SELECT 1 FROM memberships m WHERE m.email_norm = u.email_norm AND m.entity_id IN (${unitList.map(() => "?").join(",")}))
             OR EXISTS (SELECT 1 FROM module_roles r WHERE r.email_norm = u.email_norm AND r.entity_id IN (${unitList.map(() => "?").join(",")}))
           )
           ORDER BY lower(u.name)
           LIMIT 500`,
        )
          .bind(...unitList, ...unitList)
          .all<{ email: string; name: string }>()
      : Promise.resolve({ results: [] as Array<{ email: string; name: string }> }),
  ]);

  const binsByWh = new Map<string, InvBin[]>();
  if (whRes.results.length) {
    const whIds = whRes.results.map((w) => w.id);
    const { results: binRows } = await scope.env.DB.prepare(
      `SELECT * FROM inv_bins WHERE warehouse_id IN (${whIds.map(() => "?").join(",")}) AND active = 1 ORDER BY code`,
    )
      .bind(...whIds)
      .all<{ id: string; warehouse_id: string; code: string; name: string; active: number; created_at: string }>();
    for (const b of binRows) {
      const list = binsByWh.get(b.warehouse_id) ?? [];
      list.push({
        id: b.id,
        warehouseId: b.warehouse_id,
        code: b.code,
        name: b.name,
        active: Boolean(b.active),
        createdAt: b.created_at,
      });
      binsByWh.set(b.warehouse_id, list);
    }
  }

  const warehouses: InvWarehouse[] = whRes.results.map((w) => ({
    id: w.id,
    entityId: w.entity_id,
    entityName: scope.tree.byId.get(w.entity_id)?.name,
    unitId: w.unit_id,
    code: w.code,
    name: w.name,
    location: w.location,
    managerUserId: w.manager_user_id,
    isShared: Boolean(w.is_shared),
    active: Boolean(w.active),
    createdAt: w.created_at,
    bins: binsByWh.get(w.id) ?? [],
  }));

  const categories: InvCategory[] = catRes.results.map((r) => ({
    id: r.id,
    entityId: r.entity_id,
    name: r.name,
    parentId: r.parent_id,
    code: r.code,
    active: Boolean(r.active),
    createdAt: r.created_at,
  }));

  const uom: InvUnit[] = uomRes.results.map((r) => ({
    id: r.id,
    entityId: r.entity_id,
    name: r.name,
    abbreviation: r.abbreviation,
    createdAt: r.created_at,
  }));

  const payload: InvOptions = {
    units,
    warehouses,
    categories,
    uom,
    people: peopleRes.results.map((p) => ({ email: p.email, name: p.name || p.email })),
    canManage: scope.isInvManager,
    canOperate: scope.isStorekeeper,
  };

  return json(payload);
});

// ---- Dashboard & Intelligence ----

dashboard.get("/dashboard", async (c) => {
  const scope = await invScope(c);
  const deadDaysRaw = Number(c.req.query("deadDays") || "90");
  const deadDays = Number.isFinite(deadDaysRaw) ? Math.max(1, Math.floor(deadDaysRaw)) : 90;
  const since30d = new Date(Date.now() - 30 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const nowMs = Date.now();

  const [
    skuCountRow,
    whRows,
    levelRows,
    pendingReqRow,
    inTransitRow,
    openStRow,
    activeAssetsRow,
    openAlertCountRow,
    openAlertsRes,
    recentMovementsRes,
    lastMovementRows,
    burnRows,
    ackReqRow,
    ackCustodyRow,
    approveReqRow,
    approveStRow,
  ] = await Promise.all([
    scope.env.DB.prepare("SELECT COUNT(*) AS n FROM inv_items WHERE entity_id = ? AND active = 1")
      .bind(scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare("SELECT id, name FROM inv_warehouses WHERE entity_id = ? AND active = 1 ORDER BY name")
      .bind(scope.entityId)
      .all<{ id: string; name: string }>(),
    scope.env.DB.prepare(
      `SELECT l.warehouse_id, w.name AS warehouse_name, l.item_id, i.sku, i.name AS item_name,
              l.qty_on_hand, l.reorder_point, i.reorder_point AS item_reorder_point,
              i.cost_wavg_pesewas, l.updated_at
       FROM inv_stock_levels l
       JOIN inv_warehouses w ON w.id = l.warehouse_id
       JOIN inv_items i ON i.id = l.item_id
       WHERE l.entity_id = ?`,
    )
      .bind(scope.entityId)
      .all<{
        warehouse_id: string;
        warehouse_name: string;
        item_id: string;
        sku: string;
        item_name: string;
        qty_on_hand: number;
        reorder_point: number;
        item_reorder_point: number;
        cost_wavg_pesewas: number;
        updated_at: string;
      }>(),
    scope.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM inv_requisitions WHERE entity_id = ? AND status IN ('submitted', 'approved')",
    )
      .bind(scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM inv_transfers WHERE (from_entity_id = ? OR to_entity_id = ?) AND status = 'in_transit'",
    )
      .bind(scope.entityId, scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM inv_stocktakes WHERE entity_id = ? AND status IN ('open', 'counted')",
    )
      .bind(scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM fixed_assets WHERE entity_id = ? AND disposed_on IS NULL AND status <> 'disposed'",
    )
      .bind(scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare("SELECT COUNT(*) AS n FROM inv_alerts WHERE entity_id = ? AND status = 'open'")
      .bind(scope.entityId)
      .first<{ n: number }>(),
    scope.env.DB.prepare(
      `SELECT * FROM inv_alerts
       WHERE entity_id = ? AND status = 'open'
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, created_at DESC
       LIMIT 50`,
    )
      .bind(scope.entityId)
      .all<AlertRow>(),
    scope.env.DB.prepare(
      `SELECT m.*, w.name AS warehouse_name, i.sku, i.name AS item_name
       FROM inv_stock_movements m
       LEFT JOIN inv_warehouses w ON w.id = m.warehouse_id
       LEFT JOIN inv_items i ON i.id = m.item_id
       WHERE m.entity_id = ?
       ORDER BY m.created_at DESC
       LIMIT 25`,
    )
      .bind(scope.entityId)
      .all<MovementRow>(),
    scope.env.DB.prepare(
      `SELECT warehouse_id, item_id, MAX(created_at) AS last_at
       FROM inv_stock_movements
       WHERE entity_id = ?
       GROUP BY warehouse_id, item_id`,
    )
      .bind(scope.entityId)
      .all<{ warehouse_id: string; item_id: string; last_at: string }>(),
    scope.env.DB.prepare(
      `SELECT m.item_id, i.sku, i.name AS item_name, SUM(ABS(m.qty_delta)) AS issued_qty
       FROM inv_stock_movements m
       JOIN inv_items i ON i.id = m.item_id
       WHERE m.entity_id = ? AND m.movement_type IN ('issue_out', 'write_off') AND m.created_at >= ?
       GROUP BY m.item_id, i.sku, i.name
       ORDER BY issued_qty DESC
       LIMIT 30`,
    )
      .bind(scope.entityId, since30d)
      .all<{ item_id: string; sku: string; item_name: string; issued_qty: number }>(),
    scope.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM inv_requisitions WHERE entity_id = ? AND status = 'issued' AND lower(requested_by) = ?",
    )
      .bind(scope.entityId, scope.actorNorm)
      .first<{ n: number }>(),
    scope.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM inv_asset_custody
       WHERE entity_id = ? AND lower(COALESCE(to_user_id, '')) = ? AND acknowledged_at IS NULL`,
    )
      .bind(scope.entityId, scope.actorNorm)
      .first<{ n: number }>(),
    scope.isInvManager
      ? scope.env.DB.prepare(
          "SELECT COUNT(*) AS n FROM inv_requisitions WHERE entity_id = ? AND status = 'submitted' AND lower(requested_by) <> ?",
        )
          .bind(scope.entityId, scope.actorNorm)
          .first<{ n: number }>()
      : Promise.resolve({ n: 0 }),
    scope.isInvManager
      ? scope.env.DB.prepare(
          "SELECT COUNT(*) AS n FROM inv_stocktakes WHERE entity_id = ? AND status = 'counted' AND lower(COALESCE(counted_by, '')) <> ?",
        )
          .bind(scope.entityId, scope.actorNorm)
          .first<{ n: number }>()
      : Promise.resolve({ n: 0 }),
  ]);

  // Valuation by warehouse + overall KPIs
  const valMap = new Map<string, InvWarehouseValuation>();
  for (const w of whRows.results) {
    valMap.set(w.id, {
      warehouseId: w.id,
      warehouseName: w.name,
      skuCount: 0,
      totalQty: 0,
      totalValuePesewas: 0,
      lowStockCount: 0,
    });
  }

  let totalStockValuePesewas = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const qtyByItem = new Map<string, number>();

  const lastMoveMap = new Map<string, string>();
  for (const lm of lastMovementRows.results) {
    lastMoveMap.set(`${lm.warehouse_id}:${lm.item_id}`, lm.last_at);
  }

  const deadStock: InvDeadStockItem[] = [];

  for (const l of levelRows.results) {
    const val = Math.round(l.qty_on_hand * l.cost_wavg_pesewas);
    const effectiveReorder = l.reorder_point > 0 ? l.reorder_point : l.item_reorder_point;
    const isOut = l.qty_on_hand <= 0;
    const isLow = !isOut && effectiveReorder > 0 && l.qty_on_hand <= effectiveReorder;

    totalStockValuePesewas += val;
    if (isOut) outOfStockCount += 1;
    if (isLow) lowStockCount += 1;
    qtyByItem.set(l.item_id, (qtyByItem.get(l.item_id) ?? 0) + l.qty_on_hand);

    let bucket = valMap.get(l.warehouse_id);
    if (!bucket) {
      bucket = {
        warehouseId: l.warehouse_id,
        warehouseName: l.warehouse_name,
        skuCount: 0,
        totalQty: 0,
        totalValuePesewas: 0,
        lowStockCount: 0,
      };
      valMap.set(l.warehouse_id, bucket);
    }
    if (l.qty_on_hand > 0) bucket.skuCount += 1;
    bucket.totalQty = Number((bucket.totalQty + l.qty_on_hand).toFixed(6));
    bucket.totalValuePesewas += val;
    if (isLow || isOut) bucket.lowStockCount += 1;

    if (l.qty_on_hand > 0) {
      const lastAt = lastMoveMap.get(`${l.warehouse_id}:${l.item_id}`) ?? null;
      const refIso = lastAt ?? l.updated_at;
      const parsedMs = Date.parse(refIso);
      const daysIdle = Number.isFinite(parsedMs) ? Math.max(0, Math.floor((nowMs - parsedMs) / 86_400_000)) : 0;
      if (daysIdle >= deadDays) {
        deadStock.push({
          itemId: l.item_id,
          sku: l.sku,
          itemName: l.item_name,
          warehouseId: l.warehouse_id,
          warehouseName: l.warehouse_name,
          qtyOnHand: l.qty_on_hand,
          valuePesewas: val,
          lastMovementAt: lastAt,
          daysIdle,
        });
      }
    }
  }

  deadStock.sort((a, b) => b.valuePesewas - a.valuePesewas || b.daysIdle - a.daysIdle);

  const burnRate: InvBurnRateItem[] = burnRows.results.map((b) => {
    const qtyOnHand = qtyByItem.get(b.item_id) ?? 0;
    const avgDailyBurn = Number((b.issued_qty / 30).toFixed(4));
    const daysRemaining = avgDailyBurn > 0 ? Math.round(qtyOnHand / avgDailyBurn) : null;
    return {
      itemId: b.item_id,
      sku: b.sku,
      itemName: b.item_name,
      qtyOnHand,
      issuedLast30Days: b.issued_qty,
      avgDailyBurn,
      daysRemaining,
    };
  });

  const waitingForMe =
    (ackReqRow?.n ?? 0) + (ackCustodyRow?.n ?? 0) + (approveReqRow?.n ?? 0) + (approveStRow?.n ?? 0);

  const payload: InvDashboard = {
    entityId: scope.entityId,
    kpis: {
      totalSkus: skuCountRow?.n ?? 0,
      totalStockValuePesewas,
      lowStockCount,
      outOfStockCount,
      pendingRequisitions: pendingReqRow?.n ?? 0,
      inTransitTransfers: inTransitRow?.n ?? 0,
      openStocktakes: openStRow?.n ?? 0,
      activeAssets: activeAssetsRow?.n ?? 0,
      openAlerts: openAlertCountRow?.n ?? 0,
      waitingForMe,
    },
    valuationByWarehouse: [...valMap.values()],
    openAlerts: openAlertsRes.results.map(mapAlert),
    recentMovements: recentMovementsRes.results.map(mapMovement),
    deadStock: deadStock.slice(0, 30),
    burnRate,
  };

  return json(payload);
});

// ---- Alerts ----

dashboard.get("/alerts", async (c) => {
  const scope = await invScope(c);
  const status = (c.req.query("status") || "").trim();
  const alertType = (c.req.query("alertType") || "").trim();
  const severity = (c.req.query("severity") || "").trim();

  const clauses = ["entity_id = ?"];
  const params: unknown[] = [scope.entityId];
  if (status) {
    clauses.push("status = ?");
    params.push(status);
  }
  if (alertType) {
    clauses.push("alert_type = ?");
    params.push(alertType);
  }
  if (severity) {
    clauses.push("severity = ?");
    params.push(severity);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT * FROM inv_alerts
     WHERE ${clauses.join(" AND ")}
     ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
              CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
              created_at DESC
     LIMIT 200`,
  )
    .bind(...params)
    .all<AlertRow>();

  return json({ alerts: results.map(mapAlert) });
});

dashboard.post("/alerts/:id", async (c) => {
  const id = c.req.param("id");
  const input = await valid(c.get("ctx").request, InvAlertActionInput);

  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_alerts WHERE id = ?")
    .bind(id)
    .first<AlertRow>();
  if (!existing) throw new InvoiceError("Alert not found", 404);

  const scope = await invScope(c, existing.entity_id);
  requireStorekeeper(scope, "Updating inventory alerts");

  const now = nowIso();
  await scope.env.DB.prepare("UPDATE inv_alerts SET status = ?, acked_by = ?, acked_at = ? WHERE id = ?")
    .bind(input.status, scope.actor, now, id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: `alert.${input.status}`,
    summary: `Marked inventory alert ${existing.alert_type} as ${input.status}`,
    actor: scope.actor,
  });

  const updated = (await scope.env.DB.prepare("SELECT * FROM inv_alerts WHERE id = ?").bind(id).first<AlertRow>())!;
  return json(mapAlert(updated));
});

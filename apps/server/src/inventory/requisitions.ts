// Centra Inventory: internal stock requisitions (create, submit, approve/reject with SoD,
// issue via immutable ledger, recipient acknowledge with optional signature, cancel).
import {
  InvRequisitionAckInput,
  InvRequisitionDecideInput,
  InvRequisitionInput,
  InvRequisitionIssueInput,
  type InvRequisition,
  type InvRequisitionLine,
  type InvRequisitionStatus,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import {
  assertUnitInEntity,
  invScope,
  nextInvNumber,
  recordStockMovement,
  requireEntityAccess,
  requireInvManager,
  requireStorekeeper,
  sameUser,
} from "./helpers";

export const requisitionsApi = new Hono<AppEnv>();

interface RequisitionRow {
  id: string;
  entity_id: string;
  req_no: string;
  unit_id: string | null;
  warehouse_id: string;
  warehouse_name?: string | null;
  requested_by: string;
  needed_by: string | null;
  purpose: string;
  status: InvRequisitionStatus;
  approved_by: string | null;
  approved_at: string | null;
  issued_by: string | null;
  issued_at: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  signature_data: string;
  created_at: string;
}

interface RequisitionLineRow {
  id: string;
  requisition_id: string;
  item_id: string;
  sku?: string | null;
  item_name?: string | null;
  qty_requested: number;
  qty_approved: number;
  qty_issued: number;
  note: string;
}

function mapLine(r: RequisitionLineRow): InvRequisitionLine {
  return {
    id: r.id,
    requisitionId: r.requisition_id,
    itemId: r.item_id,
    ...(r.sku != null ? { sku: r.sku } : {}),
    ...(r.item_name != null ? { itemName: r.item_name } : {}),
    qtyRequested: r.qty_requested,
    qtyApproved: r.qty_approved,
    qtyIssued: r.qty_issued,
    note: r.note,
  };
}

function mapRequisition(r: RequisitionRow, lines?: InvRequisitionLine[]): InvRequisition {
  return {
    id: r.id,
    entityId: r.entity_id,
    reqNo: r.req_no,
    unitId: r.unit_id,
    warehouseId: r.warehouse_id,
    ...(r.warehouse_name != null ? { warehouseName: r.warehouse_name } : {}),
    requestedBy: r.requested_by,
    neededBy: r.needed_by,
    purpose: r.purpose,
    status: r.status,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    issuedBy: r.issued_by,
    issuedAt: r.issued_at,
    acknowledgedBy: r.acknowledged_by,
    acknowledgedAt: r.acknowledged_at,
    signatureData: r.signature_data,
    createdAt: r.created_at,
    ...(lines !== undefined ? { lines } : {}),
  };
}

async function loadRequisitionLines(env: Env, reqIds: string[]): Promise<Map<string, InvRequisitionLine[]>> {
  const out = new Map<string, InvRequisitionLine[]>();
  if (!reqIds.length) return out;
  const marks = reqIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.requisition_id, l.item_id, i.sku, i.name AS item_name,
            l.qty_requested, l.qty_approved, l.qty_issued, l.note
     FROM inv_requisition_lines l
     LEFT JOIN inv_items i ON i.id = l.item_id
     WHERE l.requisition_id IN (${marks})
     ORDER BY l.rowid`,
  )
    .bind(...reqIds)
    .all<RequisitionLineRow>();
  for (const r of results) {
    const list = out.get(r.requisition_id) ?? [];
    list.push(mapLine(r));
    out.set(r.requisition_id, list);
  }
  return out;
}

async function loadRequisition(env: Env, id: string): Promise<{ row: RequisitionRow; lines: InvRequisitionLine[] }> {
  const row = await env.DB.prepare(
    `SELECT r.*, w.name AS warehouse_name
     FROM inv_requisitions r
     LEFT JOIN inv_warehouses w ON w.id = r.warehouse_id
     WHERE r.id = ?`,
  )
    .bind(id)
    .first<RequisitionRow>();
  if (!row) throw new InvoiceError("That stock requisition does not exist", 404);
  const linesMap = await loadRequisitionLines(env, [id]);
  return { row, lines: linesMap.get(id) ?? [] };
}

requisitionsApi.get("/requisitions", async (c) => {
  const scope = await invScope(c);
  const entityFilter = c.req.query("entityId");
  const statusFilter = c.req.query("status");
  const mineOnly = c.req.query("mine") === "1" || c.req.query("mine") === "true";

  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;

  if (!entityIds.length) return json({ requisitions: [] });

  const where: string[] = [`r.entity_id IN (${entityIds.map(() => "?").join(",")})`];
  const binds: unknown[] = [...entityIds];

  if (statusFilter) {
    where.push("r.status = ?");
    binds.push(statusFilter);
  }
  const plainStaff = !scope.isStorekeeper && !scope.isInvManager && !scope.isInvAdmin;
  if (mineOnly || plainStaff) {
    where.push("lower(r.requested_by) IN (?, ?)");
    binds.push(scope.actor.toLowerCase(), scope.actorNorm);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT r.*, w.name AS warehouse_name
     FROM inv_requisitions r
     LEFT JOIN inv_warehouses w ON w.id = r.warehouse_id
     WHERE ${where.join(" AND ")}
     ORDER BY r.created_at DESC
     LIMIT 200`,
  )
    .bind(...binds)
    .all<RequisitionRow>();

  const linesMap = await loadRequisitionLines(
    scope.env,
    results.map((r) => r.id),
  );

  return json({
    requisitions: results.map((r) => mapRequisition(r, linesMap.get(r.id) ?? [])),
  });
});

requisitionsApi.post("/requisitions", async (c) => {
  const input = await valid(c.req.raw, InvRequisitionInput);
  const scope = await invScope(c, input.entityId);

  const warehouse = await scope.env.DB.prepare(
    "SELECT id, entity_id, name, is_shared, active FROM inv_warehouses WHERE id = ?",
  )
    .bind(input.warehouseId)
    .first<{ id: string; entity_id: string; name: string; is_shared: number; active: number }>();

  if (!warehouse || !warehouse.active) {
    throw new InvoiceError("Choose an active issuing warehouse", 404);
  }
  if (warehouse.entity_id !== scope.entityId && !warehouse.is_shared) {
    throw new InvoiceError("That warehouse does not belong to the chosen company", 403);
  }

  if (input.unitId) {
    assertUnitInEntity(scope, input.unitId, "That requesting department or unit");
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
      throw new InvoiceError("One or more requested items do not exist in this company", 404);
    }
  }

  const id = crypto.randomUUID();
  const reqNo = await nextInvNumber(scope.env, scope.entityId, "SRQ");
  const now = nowIso();
  const status: InvRequisitionStatus = input.submit ? "submitted" : "draft";
  const neededBy = input.neededBy && input.neededBy.trim() ? input.neededBy.trim() : null;

  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO inv_requisitions (
         id, entity_id, req_no, unit_id, warehouse_id, requested_by, needed_by, purpose,
         status, signature_data, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
    ).bind(
      id,
      scope.entityId,
      reqNo,
      input.unitId ?? null,
      warehouse.id,
      scope.actor,
      neededBy,
      input.purpose,
      status,
      now,
    ),
    ...input.lines.map((line) =>
      scope.env.DB.prepare(
        `INSERT INTO inv_requisition_lines (id, requisition_id, item_id, qty_requested, qty_approved, qty_issued, note)
         VALUES (?, ?, ?, ?, 0, 0, ?)`,
      ).bind(crypto.randomUUID(), id, line.itemId, line.qtyRequested, line.note),
    ),
  ];

  await scope.env.DB.batch(stmts);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "requisition.create",
    summary: `Created stock requisition ${reqNo} (${status})`,
    actor: scope.actor,
  });
  const created = await loadRequisition(scope.env, id);
  return json(mapRequisition(created.row, created.lines), 201);
});

requisitionsApi.get("/requisitions/:id", async (c) => {
  const { row, lines } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  const plainStaff = !scope.isStorekeeper && !scope.isInvManager && !scope.isInvAdmin;
  if (plainStaff && !sameUser(row.requested_by, scope.actor)) {
    throw new InvoiceError("You can only view your own stock requisitions", 403);
  }
  return json(mapRequisition(row, lines));
});

requisitionsApi.post("/requisitions/:id/submit", async (c) => {
  const { row } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  if (row.status !== "draft") {
    throw new InvoiceError("Only draft requisitions can be submitted", 409);
  }
  if (!sameUser(row.requested_by, scope.actor) && !scope.isInvManager) {
    throw new InvoiceError("Only the requester or an Inventory manager can submit this requisition", 403);
  }
  await scope.env.DB.prepare("UPDATE inv_requisitions SET status = 'submitted' WHERE id = ?")
    .bind(row.id)
    .run();
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "requisition.submit",
    summary: `Submitted stock requisition ${row.req_no}`,
    actor: scope.actor,
  });
  const updated = await loadRequisition(scope.env, row.id);
  return json(mapRequisition(updated.row, updated.lines));
});

requisitionsApi.post("/requisitions/:id/decide", async (c) => {
  const input = await valid(c.req.raw, InvRequisitionDecideInput);
  const { row, lines } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  requireInvManager(scope, "Approving or rejecting stock requisitions");
  if (row.status !== "submitted") {
    throw new InvoiceError("Only submitted requisitions can be approved or rejected", 409);
  }
  if (sameUser(row.requested_by, scope.actor)) {
    throw new InvoiceError("Segregation of duties: you cannot approve or reject your own stock requisition", 403);
  }

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];

  if (input.decision === "approve") {
    const overrides = new Map((input.lines ?? []).map((l) => [l.lineId, l.qtyApproved]));
    for (const line of lines) {
      const qtyApproved = overrides.has(line.id) ? overrides.get(line.id)! : line.qtyRequested;
      if (qtyApproved < 0) throw new InvoiceError("Approved quantity cannot be negative");
      stmts.push(
        scope.env.DB.prepare("UPDATE inv_requisition_lines SET qty_approved = ? WHERE id = ?").bind(
          qtyApproved,
          line.id,
        ),
      );
    }
    stmts.push(
      scope.env.DB.prepare(
        "UPDATE inv_requisitions SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?",
      ).bind(scope.actor, now, row.id),
    );
  } else {
    stmts.push(
      scope.env.DB.prepare(
        "UPDATE inv_requisitions SET status = 'rejected', approved_by = ?, approved_at = ? WHERE id = ?",
      ).bind(scope.actor, now, row.id),
    );
  }

  await scope.env.DB.batch(stmts);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: `requisition.${input.decision}`,
    summary: `${input.decision === "approve" ? "Approved" : "Rejected"} stock requisition ${row.req_no}`,
    actor: scope.actor,
  });
  const updated = await loadRequisition(scope.env, row.id);
  return json(mapRequisition(updated.row, updated.lines));
});

requisitionsApi.post("/requisitions/:id/issue", async (c) => {
  const input = await valid(c.req.raw, InvRequisitionIssueInput);
  const { row, lines } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  requireStorekeeper(scope, "Issuing stock requisitions");
  if (row.status !== "approved") {
    throw new InvoiceError("Only approved requisitions can be issued", 409);
  }

  const overrides = new Map((input.lines ?? []).map((l) => [l.lineId, l.qtyIssued]));
  const issuePlan: Array<{ line: InvRequisitionLine; qty: number }> = [];
  for (const line of lines) {
    const qty = overrides.has(line.id) ? overrides.get(line.id)! : line.qtyApproved;
    if (qty < 0) throw new InvoiceError("Issued quantity cannot be negative");
    issuePlan.push({ line, qty });
  }

  if (!issuePlan.some((p) => p.qty > 0)) {
    throw new InvoiceError("Enter a positive quantity to issue on at least one line");
  }

  // Pre-check stock availability across all lines before writing any movement.
  const wh = await scope.env.DB.prepare("SELECT id, entity_id, name FROM inv_warehouses WHERE id = ?")
    .bind(row.warehouse_id)
    .first<{ id: string; entity_id: string; name: string }>();
  if (!wh) throw new InvoiceError("Issuing warehouse no longer exists", 404);

  const itemTotals = new Map<string, number>();
  for (const { line, qty } of issuePlan) {
    if (qty <= 0) continue;
    itemTotals.set(line.itemId, (itemTotals.get(line.itemId) ?? 0) + qty);
  }

  for (const [itemId, needed] of itemTotals.entries()) {
    const lvl = await scope.env.DB.prepare(
      "SELECT qty_on_hand FROM inv_stock_levels WHERE warehouse_id = ? AND item_id = ?",
    )
      .bind(row.warehouse_id, itemId)
      .first<{ qty_on_hand: number }>();
    const onHand = lvl?.qty_on_hand ?? 0;
    if (onHand < needed) {
      const line = lines.find((l) => l.itemId === itemId);
      throw new InvoiceError(
        `Insufficient stock for ${line?.itemName ?? itemId} in ${wh.name}: on hand ${onHand}, requested ${needed}`,
        409,
      );
    }
  }

  const custodian = input.custodianUserId?.trim() || row.requested_by;
  const note = input.note?.trim() || `Issued for requisition ${row.req_no}`;

  for (const { line, qty } of issuePlan) {
    if (qty <= 0) continue;
    await recordStockMovement(scope.env, {
      entityId: wh.entity_id,
      warehouseId: row.warehouse_id,
      itemId: line.itemId,
      movementType: "issue_out",
      qtyDelta: -qty,
      refType: "requisition",
      refId: row.id,
      actorUserId: scope.actor,
      custodianUserId: custodian,
      approvedByUserId: row.approved_by,
      note,
    });
  }

  const now = nowIso();
  await scope.env.DB.batch([
    ...issuePlan.map(({ line, qty }) =>
      scope.env.DB.prepare("UPDATE inv_requisition_lines SET qty_issued = ? WHERE id = ?").bind(qty, line.id),
    ),
    scope.env.DB.prepare(
      "UPDATE inv_requisitions SET status = 'issued', issued_by = ?, issued_at = ? WHERE id = ?",
    ).bind(scope.actor, now, row.id),
  ]);

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "requisition.issue",
    summary: `Issued stock requisition ${row.req_no}`,
    actor: scope.actor,
  });

  const updated = await loadRequisition(scope.env, row.id);
  return json(mapRequisition(updated.row, updated.lines));
});

requisitionsApi.post("/requisitions/:id/acknowledge", async (c) => {
  const input = await valid(c.req.raw, InvRequisitionAckInput);
  const { row } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  if (row.status !== "issued") {
    throw new InvoiceError("Only issued requisitions can be acknowledged", 409);
  }
  if (!sameUser(row.requested_by, scope.actor) && !scope.isInvManager) {
    throw new InvoiceError("Only the requester or an Inventory manager can acknowledge receipt", 403);
  }

  await scope.env.DB.prepare(
    `UPDATE inv_requisitions
     SET status = 'acknowledged', acknowledged_by = ?, acknowledged_at = ?, signature_data = ?
     WHERE id = ?`,
  )
    .bind(scope.actor, nowIso(), input.signatureData, row.id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "requisition.acknowledge",
    summary: `Acknowledged receipt of stock requisition ${row.req_no}`,
    actor: scope.actor,
  });

  const updated = await loadRequisition(scope.env, row.id);
  return json(mapRequisition(updated.row, updated.lines));
});

requisitionsApi.post("/requisitions/:id/cancel", async (c) => {
  const { row } = await loadRequisition(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  if (!["draft", "submitted", "approved"].includes(row.status)) {
    throw new InvoiceError("Requisitions cannot be cancelled once issued or closed", 409);
  }
  if (!sameUser(row.requested_by, scope.actor) && !scope.isInvManager) {
    throw new InvoiceError("Only the requester or an Inventory manager can cancel this requisition", 403);
  }

  await scope.env.DB.prepare("UPDATE inv_requisitions SET status = 'cancelled' WHERE id = ?")
    .bind(row.id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "requisition.cancel",
    summary: `Cancelled stock requisition ${row.req_no}`,
    actor: scope.actor,
  });

  const updated = await loadRequisition(scope.env, row.id);
  return json(mapRequisition(updated.row, updated.lines));
});

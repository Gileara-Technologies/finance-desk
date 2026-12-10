// Centra Inventory Goods Receipt Notes (GRN) routes:
// list, get, create, and post (with Procurement PO link, SoD enforcement, WAVG stock-in, and optional asset registration).
import { InvGrnInput, type InvGrn, type InvGrnLine, type InvGrnStatus } from "@finance-desk/contracts";
import { InvoiceError, isoToday } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { companyUnits } from "../payables";
import { invScope, nextInvNumber, recordStockMovement, requireStorekeeper, sameUser, type InvScope } from "./helpers";

export const grn = new Hono<AppEnv>();

interface GrnRow {
  id: string;
  entity_id: string;
  grn_no: string;
  warehouse_id: string;
  warehouse_name: string | null;
  purchase_order_id: string | null;
  supplier_name: string;
  delivery_note_no: string;
  received_by: string;
  received_on: string;
  status: InvGrnStatus;
  evidence_key: string;
  note: string;
  created_at: string;
}

interface GrnLineRow {
  id: string;
  grn_id: string;
  item_id: string;
  sku: string | null;
  item_name: string | null;
  category_name: string | null;
  po_line_id: string | null;
  qty_expected: number;
  qty_received: number;
  qty_rejected: number;
  unit_cost_pesewas: number;
  batch_no: string;
  expiry_on: string | null;
  create_asset: number;
}

interface PoRow {
  id: string;
  entity_id: string;
  status: string;
  supplier_id: string;
  data: string;
  created_by: string;
}

const mapGrnLine = (r: GrnLineRow): InvGrnLine => ({
  id: r.id,
  grnId: r.grn_id,
  itemId: r.item_id,
  sku: r.sku ?? undefined,
  itemName: r.item_name ?? undefined,
  poLineId: r.po_line_id,
  qtyExpected: r.qty_expected,
  qtyReceived: r.qty_received,
  qtyRejected: r.qty_rejected,
  unitCostPesewas: r.unit_cost_pesewas,
  batchNo: r.batch_no,
  expiryOn: r.expiry_on,
  createAsset: Boolean(r.create_asset),
});

const mapGrn = (r: GrnRow, lines?: InvGrnLine[]): InvGrn => ({
  id: r.id,
  entityId: r.entity_id,
  grnNo: r.grn_no,
  warehouseId: r.warehouse_id,
  warehouseName: r.warehouse_name ?? undefined,
  purchaseOrderId: r.purchase_order_id,
  supplierName: r.supplier_name,
  deliveryNoteNo: r.delivery_note_no,
  receivedBy: r.received_by,
  receivedOn: r.received_on,
  status: r.status,
  evidenceKey: r.evidence_key,
  note: r.note,
  createdAt: r.created_at,
  ...(lines ? { lines } : {}),
});

async function fetchGrn(env: Env, id: string): Promise<{ header: GrnRow; lines: GrnLineRow[] }> {
  const header = await env.DB.prepare(
    `SELECT g.*, w.name AS warehouse_name
     FROM inv_grns g
     LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id
     WHERE g.id = ?`,
  )
    .bind(id)
    .first<GrnRow>();
  if (!header) throw new InvoiceError("Goods receipt note not found", 404);

  const { results: lines } = await env.DB.prepare(
    `SELECT l.*, i.sku, i.name AS item_name, c.name AS category_name
     FROM inv_grn_lines l
     LEFT JOIN inv_items i ON i.id = l.item_id
     LEFT JOIN inv_categories c ON c.id = i.category_id
     WHERE l.grn_id = ?`,
  )
    .bind(id)
    .all<GrnLineRow>();

  return { header, lines };
}

async function checkPoLink(scope: InvScope, purchaseOrderId: string): Promise<{ po: PoRow; supplierName: string }> {
  const po = await scope.env.DB.prepare(
    "SELECT id, entity_id, status, supplier_id, data, created_by FROM purchase_orders WHERE id = ?",
  )
    .bind(purchaseOrderId)
    .first<PoRow>();
  if (!po) throw new InvoiceError("Linked purchase order not found", 404);
  const poLegalId = scope.tree.byId.has(po.entity_id) ? companyUnits(scope.tree, po.entity_id).legalId : po.entity_id;
  if (poLegalId !== scope.entityId) {
    throw new InvoiceError("The linked purchase order belongs to a different company", 403);
  }
  if (po.status === "cancelled") {
    throw new InvoiceError("Cannot receive goods against a cancelled purchase order", 409);
  }
  if (sameUser(po.created_by, scope.actor)) {
    throw new InvoiceError(
      "Segregation of duties: the person who raised the purchase order cannot be the sole GRN receiver",
      403,
    );
  }

  let supplierName = "";
  if (po.supplier_id) {
    const sup = await scope.env.DB.prepare("SELECT name FROM suppliers WHERE id = ?")
      .bind(po.supplier_id)
      .first<{ name: string }>();
    supplierName = sup?.name ?? "";
  }
  if (!supplierName) {
    try {
      const parsed = JSON.parse(po.data) as { supplierName?: string; supplier?: string };
      supplierName = String(parsed.supplierName || parsed.supplier || "");
    } catch {
      supplierName = "";
    }
  }
  return { po, supplierName };
}

async function postGrn(scope: InvScope, id: string): Promise<InvGrn> {
  const { header, lines } = await fetchGrn(scope.env, id);
  if (header.entity_id !== scope.entityId) {
    throw new InvoiceError("Goods receipt note belongs to another company", 403);
  }
  if (header.status === "posted") {
    throw new InvoiceError("This goods receipt note has already been posted", 409);
  }
  if (!lines.length) {
    throw new InvoiceError("Cannot post a goods receipt note with no lines", 409);
  }

  let linkedPo: PoRow | null = null;
  if (header.purchase_order_id) {
    const checked = await checkPoLink(scope, header.purchase_order_id);
    linkedPo = checked.po;
  }

  const wh = await scope.env.DB.prepare("SELECT id, name, location FROM inv_warehouses WHERE id = ?")
    .bind(header.warehouse_id)
    .first<{ id: string; name: string; location: string }>();

  for (const line of lines) {
    if (line.qty_received > 0) {
      await recordStockMovement(scope.env, {
        entityId: header.entity_id,
        warehouseId: header.warehouse_id,
        itemId: line.item_id,
        movementType: "grn_in",
        qtyDelta: line.qty_received,
        unitCostPesewas: line.unit_cost_pesewas,
        batchNo: line.batch_no,
        expiryOn: line.expiry_on,
        refType: "grn",
        refId: header.id,
        actorUserId: scope.actor,
        evidenceKey: header.evidence_key,
        note: header.note || `Goods receipt ${header.grn_no}`,
      });

      if (line.create_asset === 1 && line.unit_cost_pesewas > 0) {
        const assetCount = Math.max(1, Math.min(20, Math.floor(line.qty_received)));
        const now = nowIso();
        const location = (wh?.location || wh?.name || "").slice(0, 120);
        for (let i = 0; i < assetCount; i++) {
          const tag = await nextInvNumber(scope.env, header.entity_id, "AST");
          const suffix = assetCount > 1 ? ` #${i + 1}` : "";
          await scope.env.DB.prepare(
            `INSERT INTO fixed_assets (
               id, entity_id, name, category, acquired_on, cost_pesewas, residual_pesewas, life_months,
               location, serial, asset_tag, status, condition, warehouse_id, purchase_order_id, grn_id,
               notes, created_by, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, 0, 48, ?, ?, ?, 'active', 'new', ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              crypto.randomUUID(),
              header.entity_id,
              `${line.item_name || "Asset"}${suffix}`.slice(0, 120),
              (line.category_name || "Equipment").slice(0, 60),
              header.received_on,
              line.unit_cost_pesewas,
              location,
              (line.batch_no || "").slice(0, 80),
              tag,
              header.warehouse_id,
              header.purchase_order_id,
              header.id,
              `Registered from ${header.grn_no}`,
              scope.actor,
              now,
            )
            .run();
        }
      }
    }
  }

  await scope.env.DB.prepare("UPDATE inv_grns SET status = 'posted' WHERE id = ? AND status = 'draft'")
    .bind(header.id)
    .run();

  // Update linked Procurement PO receipt progress when applicable.
  if (linkedPo && linkedPo.status === "approved") {
    let dataObj: Record<string, unknown> = {};
    try {
      dataObj = JSON.parse(linkedPo.data) as Record<string, unknown>;
    } catch {
      dataObj = {};
    }
    const nextData = {
      ...dataObj,
      receivedOn: header.received_on,
      receivedNote: header.note || `Received via ${header.grn_no}`,
      grnId: header.id,
      grnNo: header.grn_no,
    };
    await scope.env.DB.prepare(
      "UPDATE purchase_orders SET status = 'received', data = ?, updated_at = ? WHERE id = ? AND status = 'approved'",
    )
      .bind(JSON.stringify(nextData), nowIso(), linkedPo.id)
      .run();
  }

  await logActivity(scope.env, {
    unitId: header.entity_id,
    kind: "inventory",
    recordId: header.id,
    action: "grn.post",
    summary: `Posted goods receipt note ${header.grn_no}`,
    actor: scope.actor,
  });

  const updated = await fetchGrn(scope.env, header.id);
  return mapGrn(updated.header, updated.lines.map(mapGrnLine));
}

// ---- List GRNs ----

grn.get("/grns", async (c) => {
  const scope = await invScope(c);
  requireStorekeeper(scope, "Viewing goods receipt notes");
  const status = (c.req.query("status") || "").trim();
  const warehouseId = (c.req.query("warehouseId") || "").trim();

  const clauses = ["g.entity_id = ?"];
  const params: unknown[] = [scope.entityId];
  if (status) {
    clauses.push("g.status = ?");
    params.push(status);
  }
  if (warehouseId) {
    clauses.push("g.warehouse_id = ?");
    params.push(warehouseId);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT g.*, w.name AS warehouse_name
     FROM inv_grns g
     LEFT JOIN inv_warehouses w ON w.id = g.warehouse_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY g.created_at DESC
     LIMIT 200`,
  )
    .bind(...params)
    .all<GrnRow>();

  const linesByGrn = new Map<string, InvGrnLine[]>();
  if (results.length) {
    const ids = results.map((r) => r.id);
    const { results: lineRows } = await scope.env.DB.prepare(
      `SELECT l.*, i.sku, i.name AS item_name, c.name AS category_name
       FROM inv_grn_lines l
       LEFT JOIN inv_items i ON i.id = l.item_id
       LEFT JOIN inv_categories c ON c.id = i.category_id
       WHERE l.grn_id IN (${ids.map(() => "?").join(",")})`,
    )
      .bind(...ids)
      .all<GrnLineRow>();
    for (const lr of lineRows) {
      const list = linesByGrn.get(lr.grn_id) ?? [];
      list.push(mapGrnLine(lr));
      linesByGrn.set(lr.grn_id, list);
    }
  }

  return json({ grns: results.map((r) => mapGrn(r, linesByGrn.get(r.id) ?? [])) });
});

// ---- Get GRN ----

grn.get("/grns/:id", async (c) => {
  const id = c.req.param("id");
  const { header, lines } = await fetchGrn(c.get("ctx").env, id);
  const scope = await invScope(c, header.entity_id);
  requireStorekeeper(scope, "Viewing goods receipt notes");
  return json(mapGrn(header, lines.map(mapGrnLine)));
});

// ---- Create GRN ----

grn.post("/grns", async (c) => {
  const input = await valid(c.get("ctx").request, InvGrnInput);
  const scope = await invScope(c, input.entityId);
  requireStorekeeper(scope, "Creating a goods receipt note");

  const wh = await scope.env.DB.prepare("SELECT id FROM inv_warehouses WHERE id = ? AND entity_id = ?")
    .bind(input.warehouseId, scope.entityId)
    .first();
  if (!wh) throw new InvoiceError("Receiving warehouse not found in this company", 404);

  let supplierName = input.supplierName;
  if (input.purchaseOrderId) {
    const checked = await checkPoLink(scope, input.purchaseOrderId);
    if (!supplierName && checked.supplierName) supplierName = checked.supplierName;
  }

  // Validate all items exist in this entity and quantities are sensible.
  const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const { results: foundItems } = await scope.env.DB.prepare(
    `SELECT id FROM inv_items WHERE entity_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
  )
    .bind(scope.entityId, ...itemIds)
    .all<{ id: string }>();
  const foundSet = new Set(foundItems.map((i) => i.id));
  for (const line of input.lines) {
    if (!foundSet.has(line.itemId)) throw new InvoiceError("One or more items do not exist in this company", 404);
    if (line.qtyReceived + line.qtyRejected <= 0) {
      throw new InvoiceError("Each GRN line must have a received or rejected quantity above zero");
    }
  }

  const grnId = crypto.randomUUID();
  const grnNo = await nextInvNumber(scope.env, scope.entityId, "GRN");
  const receivedOn = input.receivedOn || isoToday();
  const now = nowIso();

  const batch: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO inv_grns (
         id, entity_id, grn_no, warehouse_id, purchase_order_id, supplier_name, delivery_note_no,
         received_by, received_on, status, evidence_key, note, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    ).bind(
      grnId,
      scope.entityId,
      grnNo,
      input.warehouseId,
      input.purchaseOrderId ?? null,
      supplierName,
      input.deliveryNoteNo,
      scope.actor,
      receivedOn,
      input.evidenceKey,
      input.note,
      now,
    ),
    ...input.lines.map((l) =>
      scope.env.DB.prepare(
        `INSERT INTO inv_grn_lines (
           id, grn_id, item_id, po_line_id, qty_expected, qty_received, qty_rejected,
           unit_cost_pesewas, batch_no, expiry_on, create_asset
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        grnId,
        l.itemId,
        l.poLineId ?? null,
        l.qtyExpected,
        l.qtyReceived,
        l.qtyRejected,
        l.unitCostPesewas,
        l.batchNo,
        l.expiryOn || null,
        l.createAsset ? 1 : 0,
      ),
    ),
  ];

  await scope.env.DB.batch(batch);

  if (input.postNow) {
    return json(await postGrn(scope, grnId), 201);
  }

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: grnId,
    action: "grn.create",
    summary: `Created draft goods receipt note ${grnNo}`,
    actor: scope.actor,
  });

  const created = await fetchGrn(scope.env, grnId);
  return json(mapGrn(created.header, created.lines.map(mapGrnLine)), 201);
});

// ---- Post GRN ----

grn.post("/grns/:id/post", async (c) => {
  const id = c.req.param("id");
  const existing = await c.get("ctx").env.DB.prepare("SELECT entity_id FROM inv_grns WHERE id = ?")
    .bind(id)
    .first<{ entity_id: string }>();
  if (!existing) throw new InvoiceError("Goods receipt note not found", 404);

  const scope = await invScope(c, existing.entity_id);
  requireStorekeeper(scope, "Posting a goods receipt note");

  return json(await postGrn(scope, id));
});

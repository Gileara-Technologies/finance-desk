// Centra Inventory: operational Fixed Assets backed by the shared `fixed_assets` table
// (preserving full compatibility with Finance Books capitalisation & straight-line depreciation),
// custody handovers/verification (`inv_asset_custody`), maintenance logs (`inv_asset_maintenance`),
// and warranty / maintenance exception alerts.
import {
  InvAssetCondition,
  InvAssetCustodyAckInput,
  InvAssetCustodyInput,
  InvAssetMaintenanceInput,
  InvAssetMaintenanceUpdateInput,
  InvAssetStatus,
  InvAssetUpdateInput,
  type InvAsset,
  type InvAssetCustody,
  type InvAssetMaintenance,
  type InvCustodyAction,
  type InvMaintenanceStatus,
  type InvMaintenanceType,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { z } from "zod";
import { logActivity } from "../activity";
import { addAsset } from "../assets";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { fromPesewas } from "../receipts";
import {
  assertGrnInEntity,
  assertPoInEntity,
  assertUnitInEntity,
  assertWarehouseInEntity,
  createInvAlert,
  invScope,
  nextInvNumber,
  requireEntityAccess,
  requireInvManager,
  requireStorekeeper,
  sameUser,
} from "./helpers";

export const assetsApi = new Hono<AppEnv>();

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");
const optionalDateStr = z.union([dateStr, z.literal("")]).optional().default("");

const RegisterAssetInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: z.string().trim().min(1, "Enter the asset name").max(120),
  category: z.string().trim().max(60).optional().default("Equipment"),
  acquiredOn: dateStr,
  costPesewas: z.number().int().positive("Cost must be greater than zero"),
  residualPesewas: z.number().int().min(0).optional().default(0),
  lifeMonths: z.number().int().min(1).max(600).optional().default(48),
  location: z.string().trim().max(120).optional().default(""),
  serial: z.string().trim().max(80).optional().default(""),
  source: z.enum(["expense", "cash", "opening"]).optional(),
  assetTag: z.string().trim().max(60).nullable().optional(),
  status: InvAssetStatus.optional().default("active"),
  condition: InvAssetCondition.optional().default("new"),
  custodianUserId: z.string().nullable().optional(),
  departmentUnitId: z.string().nullable().optional(),
  warehouseId: z.string().nullable().optional(),
  warrantyExpiresOn: optionalDateStr,
  purchaseOrderId: z.string().nullable().optional(),
  grnId: z.string().nullable().optional(),
  notes: z.string().trim().max(1000).optional().default(""),
});

interface FixedAssetRow {
  id: string;
  entity_id: string;
  name: string;
  category: string;
  acquired_on: string;
  cost_pesewas: number;
  residual_pesewas: number;
  life_months: number;
  location: string;
  serial: string;
  disposed_on: string | null;
  proceeds_pesewas: number | null;
  asset_tag: string | null;
  status: string;
  condition: string;
  custodian_user_id: string | null;
  department_unit_id: string | null;
  warehouse_id: string | null;
  warranty_expires_on: string | null;
  purchase_order_id: string | null;
  grn_id: string | null;
  notes: string;
  created_by: string;
  created_at: string;
}

interface CustodyRow {
  id: string;
  asset_id: string;
  asset_name?: string | null;
  asset_tag?: string | null;
  entity_id: string;
  action: InvCustodyAction;
  from_user_id: string | null;
  to_user_id: string | null;
  department_unit_id: string | null;
  location: string;
  condition: InvAssetCustody["condition"];
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  signature_data: string;
  evidence_key: string;
  note: string;
  actor_user_id: string;
  created_at: string;
}

interface MaintenanceRow {
  id: string;
  asset_id: string;
  asset_name?: string | null;
  asset_tag?: string | null;
  entity_id: string;
  maintenance_type: InvMaintenanceType;
  scheduled_on: string;
  completed_on: string | null;
  vendor_name: string;
  cost_pesewas: number;
  status: InvMaintenanceStatus;
  next_due_on: string | null;
  notes: string;
  actor_user_id: string;
  created_at: string;
}

function mapAsset(r: FixedAssetRow): InvAsset {
  const derivedStatus: InvAsset["status"] = r.disposed_on
    ? "disposed"
    : ((r.status as InvAsset["status"]) || "active");
  return {
    id: r.id,
    entityId: r.entity_id,
    name: r.name,
    category: r.category,
    acquiredOn: r.acquired_on,
    costPesewas: r.cost_pesewas,
    residualPesewas: r.residual_pesewas,
    lifeMonths: r.life_months,
    location: r.location,
    serial: r.serial,
    disposedOn: r.disposed_on,
    proceedsPesewas: r.proceeds_pesewas,
    assetTag: r.asset_tag,
    status: derivedStatus,
    condition: (r.condition as InvAsset["condition"]) || "good",
    custodianUserId: r.custodian_user_id,
    departmentUnitId: r.department_unit_id,
    warehouseId: r.warehouse_id,
    warrantyExpiresOn: r.warranty_expires_on,
    purchaseOrderId: r.purchase_order_id,
    grnId: r.grn_id,
    notes: r.notes ?? "",
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

function mapCustody(r: CustodyRow): InvAssetCustody {
  return {
    id: r.id,
    assetId: r.asset_id,
    ...(r.asset_name != null ? { assetName: r.asset_name } : {}),
    ...(r.asset_tag !== undefined ? { assetTag: r.asset_tag } : {}),
    entityId: r.entity_id,
    action: r.action,
    fromUserId: r.from_user_id,
    toUserId: r.to_user_id,
    departmentUnitId: r.department_unit_id,
    location: r.location,
    condition: r.condition,
    acknowledgedBy: r.acknowledged_by,
    acknowledgedAt: r.acknowledged_at,
    signatureData: r.signature_data,
    evidenceKey: r.evidence_key,
    note: r.note,
    actorUserId: r.actor_user_id,
    createdAt: r.created_at,
  };
}

function mapMaintenance(r: MaintenanceRow): InvAssetMaintenance {
  return {
    id: r.id,
    assetId: r.asset_id,
    ...(r.asset_name != null ? { assetName: r.asset_name } : {}),
    ...(r.asset_tag !== undefined ? { assetTag: r.asset_tag } : {}),
    entityId: r.entity_id,
    maintenanceType: r.maintenance_type,
    scheduledOn: r.scheduled_on,
    completedOn: r.completed_on,
    vendorName: r.vendor_name,
    costPesewas: r.cost_pesewas,
    status: r.status,
    nextDueOn: r.next_due_on,
    notes: r.notes,
    actorUserId: r.actor_user_id,
    createdAt: r.created_at,
  };
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function evaluateWarrantyAlert(env: Env, asset: FixedAssetRow): Promise<void> {
  if (!asset.warranty_expires_on || asset.disposed_on || asset.status === "disposed") return;
  const today = nowIso().slice(0, 10);
  const horizon = addDaysIso(30);
  if (asset.warranty_expires_on <= horizon) {
    const expired = asset.warranty_expires_on < today;
    await createInvAlert(env, {
      entityId: asset.entity_id,
      warehouseId: asset.warehouse_id,
      assetId: asset.id,
      alertType: "warranty_expiring",
      severity: expired ? "critical" : "warning",
      message: `${asset.name}${asset.asset_tag ? ` (${asset.asset_tag})` : ""} warranty ${expired ? "expired" : "expires"} on ${asset.warranty_expires_on}.`,
    });
  }
}

async function evaluateMaintenanceAlert(env: Env, asset: FixedAssetRow, m: MaintenanceRow): Promise<void> {
  if (m.status === "completed" || m.status === "cancelled") {
    await env.DB.prepare(
      "UPDATE inv_alerts SET status = 'resolved' WHERE entity_id = ? AND asset_id = ? AND alert_type = 'maintenance_due' AND status = 'open'",
    )
      .bind(asset.entity_id, asset.id)
      .run();
    if (m.status === "completed" && m.next_due_on && m.next_due_on <= addDaysIso(14)) {
      await createInvAlert(env, {
        entityId: asset.entity_id,
        warehouseId: asset.warehouse_id,
        assetId: asset.id,
        alertType: "maintenance_due",
        severity: "warning",
        message: `${asset.name}${asset.asset_tag ? ` (${asset.asset_tag})` : ""} has next ${m.maintenance_type} maintenance due on ${m.next_due_on}.`,
      });
    }
    return;
  }

  const today = nowIso().slice(0, 10);
  const horizon = addDaysIso(14);
  if (m.scheduled_on <= horizon) {
    const overdue = m.scheduled_on < today;
    await createInvAlert(env, {
      entityId: asset.entity_id,
      warehouseId: asset.warehouse_id,
      assetId: asset.id,
      alertType: "maintenance_due",
      severity: overdue ? "critical" : "warning",
      message: `${asset.name}${asset.asset_tag ? ` (${asset.asset_tag})` : ""} ${m.maintenance_type} maintenance ${overdue ? "is overdue since" : "is scheduled for"} ${m.scheduled_on}.`,
    });
  }
}

async function loadAssetRow(env: Env, id: string): Promise<FixedAssetRow> {
  const row = await env.DB.prepare("SELECT * FROM fixed_assets WHERE id = ?")
    .bind(id)
    .first<FixedAssetRow>();
  if (!row) throw new InvoiceError("That fixed asset does not exist", 404);
  return row;
}

assetsApi.get("/assets", async (c) => {
  const scope = await invScope(c);
  const entityFilter = c.req.query("entityId");
  const statusFilter = c.req.query("status");
  const custodianFilter = c.req.query("custodian");
  const mineOnly = c.req.query("mine") === "1" || c.req.query("mine") === "true";

  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;

  if (!entityIds.length) return json({ assets: [] });

  const where: string[] = [`entity_id IN (${entityIds.map(() => "?").join(",")})`];
  const binds: unknown[] = [...entityIds];

  if (statusFilter) {
    where.push("status = ?");
    binds.push(statusFilter);
  }
  const plainStaff = !scope.isStorekeeper && !scope.isInvManager && !scope.isInvAdmin;
  if (mineOnly || plainStaff) {
    where.push("lower(COALESCE(custodian_user_id, '')) IN (?, ?)");
    binds.push(scope.actor.toLowerCase(), scope.actorNorm);
  } else if (custodianFilter) {
    where.push("lower(COALESCE(custodian_user_id, '')) = ?");
    binds.push(custodianFilter.toLowerCase());
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT * FROM fixed_assets
     WHERE ${where.join(" AND ")}
     ORDER BY disposed_on IS NOT NULL, acquired_on DESC, created_at DESC`,
  )
    .bind(...binds)
    .all<FixedAssetRow>();

  return json({ assets: results.map(mapAsset) });
});

assetsApi.post("/assets", async (c) => {
  const input = await valid(c.req.raw, RegisterAssetInput);
  const scope = await invScope(c, input.entityId);
  requireInvManager(scope, "Registering a fixed asset");

  if (input.residualPesewas >= input.costPesewas) {
    throw new InvoiceError("Residual value must be less than the asset cost");
  }
  if (input.departmentUnitId) {
    assertUnitInEntity(scope, input.departmentUnitId, "That department unit");
  }
  if (input.warehouseId) {
    await assertWarehouseInEntity(scope.env, scope.entityId, input.warehouseId);
  }
  if (input.purchaseOrderId) {
    await assertPoInEntity(scope.env, scope.tree, scope.entityId, input.purchaseOrderId);
  }
  if (input.grnId) {
    await assertGrnInEntity(scope.env, scope.entityId, input.grnId);
  }

  const assetTag = input.assetTag?.trim() || (await nextInvNumber(scope.env, scope.entityId, "AST"));
  const warrantyExpiresOn = input.warrantyExpiresOn?.trim() || null;
  const status: InvAsset["status"] = input.custodianUserId ? "assigned" : input.status;

  let assetId: string;
  if (input.source) {
    // Capitalise through Finance Books so the GL journal stays in sync.
    const made = await addAsset(
      scope.env,
      scope.tree,
      scope.entityId,
      {
        name: input.name,
        category: input.category,
        acquiredOn: input.acquiredOn,
        cost: fromPesewas(input.costPesewas),
        residual: fromPesewas(input.residualPesewas),
        lifeMonths: input.lifeMonths,
        location: input.location,
        serial: input.serial,
        source: input.source,
      },
      scope.actor,
    );
    assetId = made.id;
    await scope.env.DB.prepare(
      `UPDATE fixed_assets
       SET asset_tag = ?, status = ?, condition = ?, custodian_user_id = ?, department_unit_id = ?,
           warehouse_id = ?, warranty_expires_on = ?, purchase_order_id = ?, grn_id = ?, notes = ?
       WHERE id = ?`,
    )
      .bind(
        assetTag,
        status,
        input.condition,
        input.custodianUserId ?? null,
        input.departmentUnitId ?? null,
        input.warehouseId ?? null,
        warrantyExpiresOn,
        input.purchaseOrderId ?? null,
        input.grnId ?? null,
        input.notes,
        assetId,
      )
      .run();
  } else {
    // Operational registration in the shared fixed_assets table (compatible with Finance depreciation).
    assetId = crypto.randomUUID();
    await scope.env.DB.prepare(
      `INSERT INTO fixed_assets (
         id, entity_id, name, category, acquired_on, cost_pesewas, residual_pesewas, life_months,
         location, serial, asset_tag, status, condition, custodian_user_id, department_unit_id,
         warehouse_id, warranty_expires_on, purchase_order_id, grn_id, notes, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        assetId,
        scope.entityId,
        input.name,
        input.category,
        input.acquiredOn,
        input.costPesewas,
        input.residualPesewas,
        input.lifeMonths,
        input.location,
        input.serial,
        assetTag,
        status,
        input.condition,
        input.custodianUserId ?? null,
        input.departmentUnitId ?? null,
        input.warehouseId ?? null,
        warrantyExpiresOn,
        input.purchaseOrderId ?? null,
        input.grnId ?? null,
        input.notes,
        scope.actor,
        nowIso(),
      )
      .run();
  }

  const row = await loadAssetRow(scope.env, assetId);
  await evaluateWarrantyAlert(scope.env, row);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: assetId,
    action: "asset.create",
    summary: `Registered fixed asset ${input.name} (${assetTag})`,
    actor: scope.actor,
  });
  return json(mapAsset(row), 201);
});

assetsApi.get("/assets/:id", async (c) => {
  const row = await loadAssetRow(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  const plainStaff = !scope.isStorekeeper && !scope.isInvManager && !scope.isInvAdmin;
  if (plainStaff && !sameUser(row.custodian_user_id, scope.actor)) {
    throw new InvoiceError("You can only view fixed assets assigned to you", 403);
  }

  const [custodyRes, maintenanceRes] = await Promise.all([
    scope.env.DB.prepare(
      `SELECT c.*, a.name AS asset_name, a.asset_tag
       FROM inv_asset_custody c
       JOIN fixed_assets a ON a.id = c.asset_id
       WHERE c.asset_id = ?
       ORDER BY c.created_at DESC`,
    )
      .bind(row.id)
      .all<CustodyRow>(),
    plainStaff
      ? Promise.resolve({ results: [] as MaintenanceRow[] })
      : scope.env.DB.prepare(
          `SELECT m.*, a.name AS asset_name, a.asset_tag
           FROM inv_asset_maintenance m
           JOIN fixed_assets a ON a.id = m.asset_id
           WHERE m.asset_id = ?
           ORDER BY m.scheduled_on DESC, m.created_at DESC`,
        )
          .bind(row.id)
          .all<MaintenanceRow>(),
  ]);

  const custodyRows = plainStaff
    ? custodyRes.results.filter(
        (r) => sameUser(r.to_user_id, scope.actor) || sameUser(r.from_user_id, scope.actor),
      )
    : custodyRes.results;

  return json({
    asset: mapAsset(row),
    custody: custodyRows.map(mapCustody),
    maintenance: maintenanceRes.results.map(mapMaintenance),
  });
});

assetsApi.put("/assets/:id", async (c) => {
  const input = await valid(c.req.raw, InvAssetUpdateInput);
  const row = await loadAssetRow(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  requireInvManager(scope, "Updating fixed asset operational details");

  if (input.departmentUnitId) {
    assertUnitInEntity(scope, input.departmentUnitId, "That department unit");
  }
  if (input.warehouseId) {
    await assertWarehouseInEntity(scope.env, scope.entityId, input.warehouseId);
  }

  const nextTag = input.assetTag !== undefined ? (input.assetTag?.trim() || null) : row.asset_tag;
  const nextStatus = input.status ?? (row.status as InvAsset["status"]);
  const nextCondition = input.condition ?? (row.condition as InvAsset["condition"]);
  const nextLocation = input.location !== undefined ? input.location : row.location;
  const nextDept = input.departmentUnitId !== undefined ? input.departmentUnitId : row.department_unit_id;
  const nextWh = input.warehouseId !== undefined ? input.warehouseId : row.warehouse_id;
  const nextWarranty =
    input.warrantyExpiresOn !== undefined
      ? input.warrantyExpiresOn.trim() || null
      : row.warranty_expires_on;
  const nextNotes = input.notes !== undefined ? input.notes : row.notes;

  await scope.env.DB.prepare(
    `UPDATE fixed_assets
     SET asset_tag = ?, status = ?, condition = ?, location = ?,
         department_unit_id = ?, warehouse_id = ?, warranty_expires_on = ?, notes = ?
     WHERE id = ?`,
  )
    .bind(nextTag, nextStatus, nextCondition, nextLocation, nextDept, nextWh, nextWarranty, nextNotes, row.id)
    .run();

  const updated = await loadAssetRow(scope.env, row.id);
  await evaluateWarrantyAlert(scope.env, updated);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: row.id,
    action: "asset.update",
    summary: `Updated fixed asset ${row.name}${nextTag ? ` (${nextTag})` : ""}`,
    actor: scope.actor,
  });
  return json(mapAsset(updated));
});

assetsApi.get("/custody", async (c) => {
  const scope = await invScope(c);
  const entityFilter = c.req.query("entityId");
  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;
  if (!entityIds.length) return json({ custody: [] });

  const where: string[] = [`c.entity_id IN (${entityIds.map(() => "?").join(",")})`];
  const binds: unknown[] = [...entityIds];
  const plainStaff = !scope.isStorekeeper && !scope.isInvManager && !scope.isInvAdmin;
  if (plainStaff) {
    where.push(
      "(lower(COALESCE(c.to_user_id, '')) IN (?, ?) OR lower(COALESCE(c.from_user_id, '')) IN (?, ?))",
    );
    binds.push(scope.actor.toLowerCase(), scope.actorNorm, scope.actor.toLowerCase(), scope.actorNorm);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT c.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_custody c
     JOIN fixed_assets a ON a.id = c.asset_id
     WHERE ${where.join(" AND ")}
     ORDER BY c.created_at DESC
     LIMIT 200`,
  )
    .bind(...binds)
    .all<CustodyRow>();

  return json({ custody: results.map(mapCustody) });
});

assetsApi.post("/assets/:id/custody", async (c) => {
  const input = await valid(c.req.raw, InvAssetCustodyInput);
  const row = await loadAssetRow(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);

  if (row.disposed_on || row.status === "disposed") {
    throw new InvoiceError("Custody cannot be changed on a disposed asset", 409);
  }

  if (input.action === "verify" || input.action === "return") {
    requireStorekeeper(scope, input.action === "verify" ? "Verifying fixed assets" : "Returning fixed assets to store");
  } else {
    requireInvManager(scope, "Assigning or transferring fixed assets");
  }

  if ((input.action === "assign" || input.action === "transfer") && !input.toUserId && !input.departmentUnitId) {
    throw new InvoiceError("Choose the custodian or department receiving this asset");
  }
  if (input.departmentUnitId) {
    assertUnitInEntity(scope, input.departmentUnitId, "That department unit");
  }
  if (input.warehouseId) {
    await assertWarehouseInEntity(scope.env, scope.entityId, input.warehouseId);
  }

  const now = nowIso();
  const custodyId = crypto.randomUUID();
  const fromUserId = row.custodian_user_id;
  let toUserId: string | null = row.custodian_user_id;
  let nextStatus = row.status;
  let nextDept = input.departmentUnitId !== undefined ? input.departmentUnitId : row.department_unit_id;
  let nextWh = input.warehouseId !== undefined ? input.warehouseId : row.warehouse_id;
  const nextLocation = input.location || row.location;
  let ackBy: string | null = null;
  let ackAt: string | null = null;

  if (input.action === "assign" || input.action === "transfer") {
    toUserId = input.toUserId ?? null;
    nextStatus = "assigned";
  } else if (input.action === "return") {
    toUserId = null;
    nextStatus = "active";
    if (input.departmentUnitId === undefined) nextDept = null;
  } else if (input.action === "verify") {
    ackBy = scope.actor;
    ackAt = now;
  }

  await scope.env.DB.batch([
    scope.env.DB.prepare(
      `INSERT INTO inv_asset_custody (
         id, asset_id, entity_id, action, from_user_id, to_user_id, department_unit_id,
         location, condition, acknowledged_by, acknowledged_at, signature_data, evidence_key,
         note, actor_user_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    ).bind(
      custodyId,
      row.id,
      row.entity_id,
      input.action,
      fromUserId,
      toUserId,
      nextDept ?? null,
      nextLocation,
      input.condition,
      ackBy,
      ackAt,
      input.evidenceKey,
      input.note,
      scope.actor,
      now,
    ),
    scope.env.DB.prepare(
      `UPDATE fixed_assets
       SET status = ?, condition = ?, custodian_user_id = ?, department_unit_id = ?,
           warehouse_id = ?, location = ?
       WHERE id = ?`,
    ).bind(nextStatus, input.condition, toUserId, nextDept ?? null, nextWh ?? null, nextLocation, row.id),
  ]);

  const created = await scope.env.DB.prepare(
    `SELECT c.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_custody c
     JOIN fixed_assets a ON a.id = c.asset_id
     WHERE c.id = ?`,
  )
    .bind(custodyId)
    .first<CustodyRow>();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: custodyId,
    action: `custody.${input.action}`,
    summary: `Recorded custody ${input.action} for asset ${row.name}${row.asset_tag ? ` (${row.asset_tag})` : ""}`,
    actor: scope.actor,
  });

  return json(mapCustody(created!), 201);
});

assetsApi.post("/custody/:id/acknowledge", async (c) => {
  const input = await valid(c.req.raw, InvAssetCustodyAckInput);
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_asset_custody WHERE id = ?")
    .bind(c.req.param("id"))
    .first<CustodyRow>();
  if (!existing) throw new InvoiceError("That custody record does not exist", 404);

  const scope = await invScope(c, existing.entity_id);
  if (existing.acknowledged_at) {
    throw new InvoiceError("This custody handover has already been acknowledged", 409);
  }
  if (existing.to_user_id) {
    if (!sameUser(existing.to_user_id, scope.actor) && !scope.isInvManager) {
      throw new InvoiceError("Only the receiving custodian or an Inventory manager can acknowledge this handover", 403);
    }
  } else {
    requireStorekeeper(scope, "Acknowledging an unassigned custody handover");
  }

  const mergedNote = input.note
    ? existing.note
      ? `${existing.note}\n${input.note}`
      : input.note
    : existing.note;

  await scope.env.DB.prepare(
    `UPDATE inv_asset_custody
     SET acknowledged_by = ?, acknowledged_at = ?, signature_data = ?, note = ?
     WHERE id = ?`,
  )
    .bind(scope.actor, nowIso(), input.signatureData, mergedNote.slice(0, 1000), existing.id)
    .run();

  const updated = await scope.env.DB.prepare(
    `SELECT c.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_custody c
     JOIN fixed_assets a ON a.id = c.asset_id
     WHERE c.id = ?`,
  )
    .bind(existing.id)
    .first<CustodyRow>();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: existing.id,
    action: "custody.acknowledge",
    summary: `Acknowledged custody handover for asset ${updated?.asset_name ?? existing.asset_id}`,
    actor: scope.actor,
  });

  return json(mapCustody(updated!));
});

assetsApi.get("/maintenance", async (c) => {
  const scope = await invScope(c);
  requireStorekeeper(scope, "Viewing asset maintenance");
  const entityFilter = c.req.query("entityId");
  const statusFilter = c.req.query("status");
  const entityIds = entityFilter
    ? [requireEntityAccess(scope.access, scope.tree, entityFilter)]
    : scope.legalIds;
  if (!entityIds.length) return json({ maintenance: [] });

  const where: string[] = [`m.entity_id IN (${entityIds.map(() => "?").join(",")})`];
  const binds: unknown[] = [...entityIds];
  if (statusFilter) {
    where.push("m.status = ?");
    binds.push(statusFilter);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT m.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_maintenance m
     JOIN fixed_assets a ON a.id = m.asset_id
     WHERE ${where.join(" AND ")}
     ORDER BY m.scheduled_on DESC, m.created_at DESC
     LIMIT 200`,
  )
    .bind(...binds)
    .all<MaintenanceRow>();

  return json({ maintenance: results.map(mapMaintenance) });
});

assetsApi.get("/assets/:id/maintenance", async (c) => {
  const row = await loadAssetRow(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  requireStorekeeper(scope, "Viewing asset maintenance");

  const { results } = await scope.env.DB.prepare(
    `SELECT m.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_maintenance m
     JOIN fixed_assets a ON a.id = m.asset_id
     WHERE m.asset_id = ?
     ORDER BY m.scheduled_on DESC, m.created_at DESC`,
  )
    .bind(row.id)
    .all<MaintenanceRow>();

  return json({ maintenance: results.map(mapMaintenance) });
});

assetsApi.post("/assets/:id/maintenance", async (c) => {
  const input = await valid(c.req.raw, InvAssetMaintenanceInput);
  const row = await loadAssetRow(c.get("ctx").env, c.req.param("id"));
  const scope = await invScope(c, row.entity_id);
  requireStorekeeper(scope, "Logging asset maintenance");

  const id = crypto.randomUUID();
  const completedOn = input.completedOn?.trim() || (input.status === "completed" ? nowIso().slice(0, 10) : null);
  const nextDueOn = input.nextDueOn?.trim() || null;

  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `INSERT INTO inv_asset_maintenance (
         id, asset_id, entity_id, maintenance_type, scheduled_on, completed_on,
         vendor_name, cost_pesewas, status, next_due_on, notes, actor_user_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      row.id,
      row.entity_id,
      input.maintenanceType,
      input.scheduledOn,
      completedOn,
      input.vendorName,
      input.costPesewas,
      input.status,
      nextDueOn,
      input.notes,
      scope.actor,
      nowIso(),
    ),
  ];

  if (input.status === "in_progress" && !row.disposed_on) {
    stmts.push(scope.env.DB.prepare("UPDATE fixed_assets SET status = 'maintenance' WHERE id = ?").bind(row.id));
  }

  await scope.env.DB.batch(stmts);

  const created = await scope.env.DB.prepare(
    `SELECT m.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_maintenance m
     JOIN fixed_assets a ON a.id = m.asset_id
     WHERE m.id = ?`,
  )
    .bind(id)
    .first<MaintenanceRow>();

  await evaluateMaintenanceAlert(scope.env, row, created!);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "maintenance.create",
    summary: `Logged ${input.maintenanceType} maintenance for asset ${row.name}`,
    actor: scope.actor,
  });
  return json(mapMaintenance(created!), 201);
});

assetsApi.put("/maintenance/:id", async (c) => {
  const input = await valid(c.req.raw, InvAssetMaintenanceUpdateInput);
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_asset_maintenance WHERE id = ?")
    .bind(c.req.param("id"))
    .first<MaintenanceRow>();
  if (!existing) throw new InvoiceError("That maintenance record does not exist", 404);

  const scope = await invScope(c, existing.entity_id);
  requireStorekeeper(scope, "Updating asset maintenance");

  const nextStatus = input.status ?? existing.status;
  const nextCompleted =
    input.completedOn !== undefined
      ? input.completedOn.trim() || null
      : nextStatus === "completed" && !existing.completed_on
        ? nowIso().slice(0, 10)
        : existing.completed_on;
  const nextVendor = input.vendorName !== undefined ? input.vendorName : existing.vendor_name;
  const nextCost = input.costPesewas !== undefined ? input.costPesewas : existing.cost_pesewas;
  const nextDue = input.nextDueOn !== undefined ? input.nextDueOn.trim() || null : existing.next_due_on;
  const nextNotes = input.notes !== undefined ? input.notes : existing.notes;

  const asset = await loadAssetRow(scope.env, existing.asset_id);
  const stmts: D1PreparedStatement[] = [
    scope.env.DB.prepare(
      `UPDATE inv_asset_maintenance
       SET status = ?, completed_on = ?, vendor_name = ?, cost_pesewas = ?, next_due_on = ?, notes = ?
       WHERE id = ?`,
    ).bind(nextStatus, nextCompleted, nextVendor, nextCost, nextDue, nextNotes, existing.id),
  ];

  if (!asset.disposed_on) {
    if (nextStatus === "in_progress") {
      stmts.push(scope.env.DB.prepare("UPDATE fixed_assets SET status = 'maintenance' WHERE id = ?").bind(asset.id));
    } else if ((nextStatus === "completed" || nextStatus === "cancelled") && asset.status === "maintenance") {
      const restored = asset.custodian_user_id ? "assigned" : "active";
      stmts.push(scope.env.DB.prepare("UPDATE fixed_assets SET status = ? WHERE id = ?").bind(restored, asset.id));
    }
  }

  await scope.env.DB.batch(stmts);

  const updated = await scope.env.DB.prepare(
    `SELECT m.*, a.name AS asset_name, a.asset_tag
     FROM inv_asset_maintenance m
     JOIN fixed_assets a ON a.id = m.asset_id
     WHERE m.id = ?`,
  )
    .bind(existing.id)
    .first<MaintenanceRow>();

  await evaluateMaintenanceAlert(scope.env, asset, updated!);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: existing.id,
    action: "maintenance.update",
    summary: `Updated maintenance (${nextStatus}) for asset ${asset.name}`,
    actor: scope.actor,
  });
  return json(mapMaintenance(updated!));
});

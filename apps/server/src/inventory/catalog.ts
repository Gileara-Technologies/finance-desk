// Centra Inventory master data routes: categories, units of measure, items/SKUs, warehouses, and bins.
import {
  InvBinInput,
  InvCategoryInput,
  InvItemInput,
  InvUnitInput,
  InvWarehouseInput,
  type InvBin,
  type InvCategory,
  type InvItem,
  type InvUnit,
  type InvWarehouse,
} from "@finance-desk/contracts";
import { InvoiceError } from "@finance-desk/core";
import { Hono } from "hono";
import { logActivity } from "../activity";
import type { Env } from "../env";
import { valid, type AppEnv } from "../hono";
import { json, nowIso } from "../http";
import { assertUnitInEntity, ensureDefaultUnits, escapeLike, invScope, requireInvManager } from "./helpers";

export const catalog = new Hono<AppEnv>();

interface CategoryRow {
  id: string;
  entity_id: string;
  name: string;
  parent_id: string | null;
  code: string;
  active: number;
  created_at: string;
}

interface UnitRow {
  id: string;
  entity_id: string;
  name: string;
  abbreviation: string;
  created_at: string;
}

interface ItemRow {
  id: string;
  entity_id: string;
  sku: string;
  barcode: string;
  name: string;
  description: string;
  category_id: string | null;
  category_name: string | null;
  unit_id: string | null;
  unit_name: string | null;
  unit_abbr: string | null;
  item_type: "consumable" | "spare_part" | "merchandise";
  track_batches: number;
  reorder_point: number;
  on_hand?: number;
  cost_wavg_pesewas: number;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface WarehouseRow {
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
}

interface BinRow {
  id: string;
  warehouse_id: string;
  code: string;
  name: string;
  active: number;
  created_at: string;
}

const mapCategory = (r: CategoryRow): InvCategory => ({
  id: r.id,
  entityId: r.entity_id,
  name: r.name,
  parentId: r.parent_id,
  code: r.code,
  active: Boolean(r.active),
  createdAt: r.created_at,
});

const mapUnit = (r: UnitRow): InvUnit => ({
  id: r.id,
  entityId: r.entity_id,
  name: r.name,
  abbreviation: r.abbreviation,
  createdAt: r.created_at,
});

const mapItem = (r: ItemRow): InvItem => ({
  id: r.id,
  entityId: r.entity_id,
  sku: r.sku,
  barcode: r.barcode,
  name: r.name,
  description: r.description,
  categoryId: r.category_id,
  categoryName: r.category_name ?? undefined,
  unitId: r.unit_id,
  unitName: r.unit_name ?? undefined,
  unitAbbr: r.unit_abbr ?? undefined,
  itemType: r.item_type,
  trackBatches: Boolean(r.track_batches),
  reorderPoint: r.reorder_point,
  onHand: r.on_hand ?? undefined,
  costWavgPesewas: r.cost_wavg_pesewas,
  active: Boolean(r.active),
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapBin = (r: BinRow): InvBin => ({
  id: r.id,
  warehouseId: r.warehouse_id,
  code: r.code,
  name: r.name,
  active: Boolean(r.active),
  createdAt: r.created_at,
});

const mapWarehouse = (r: WarehouseRow, entityName?: string, bins?: InvBin[]): InvWarehouse => ({
  id: r.id,
  entityId: r.entity_id,
  entityName,
  unitId: r.unit_id,
  code: r.code,
  name: r.name,
  location: r.location,
  managerUserId: r.manager_user_id,
  isShared: Boolean(r.is_shared),
  active: Boolean(r.active),
  createdAt: r.created_at,
  ...(bins ? { bins } : {}),
});

async function fetchItem(env: Env, id: string): Promise<InvItem> {
  const row = await env.DB.prepare(
    `SELECT i.*, c.name AS category_name, u.name AS unit_name, u.abbreviation AS unit_abbr
     FROM inv_items i
     LEFT JOIN inv_categories c ON c.id = i.category_id
     LEFT JOIN inv_units u ON u.id = i.unit_id
     WHERE i.id = ?`,
  )
    .bind(id)
    .first<ItemRow>();
  if (!row) throw new InvoiceError("Inventory item not found", 404);
  return mapItem(row);
}

// ---- Categories ----

catalog.get("/categories", async (c) => {
  const scope = await invScope(c);
  const includeInactive = c.req.query("includeInactive") === "1";
  const sql = includeInactive
    ? "SELECT * FROM inv_categories WHERE entity_id = ? ORDER BY name"
    : "SELECT * FROM inv_categories WHERE entity_id = ? AND active = 1 ORDER BY name";
  const { results } = await scope.env.DB.prepare(sql).bind(scope.entityId).all<CategoryRow>();
  return json({ categories: results.map(mapCategory) });
});

catalog.post("/categories", async (c) => {
  const input = await valid(c.get("ctx").request, InvCategoryInput);
  const scope = await invScope(c, input.entityId);
  requireInvManager(scope, "Creating categories");

  if (input.parentId) {
    const parent = await scope.env.DB.prepare("SELECT id FROM inv_categories WHERE id = ? AND entity_id = ?")
      .bind(input.parentId, scope.entityId)
      .first();
    if (!parent) throw new InvoiceError("Parent category not found in this company", 404);
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  await scope.env.DB.prepare(
    "INSERT INTO inv_categories (id, entity_id, name, parent_id, code, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, scope.entityId, input.name, input.parentId ?? null, input.code, input.active ? 1 : 0, now)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "category.create",
    summary: `Created inventory category ${input.name}`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_categories WHERE id = ?").bind(id).first<CategoryRow>())!;
  return json(mapCategory(row), 201);
});

catalog.put("/categories/:id", async (c) => {
  const id = c.req.param("id");
  const input = await valid(c.get("ctx").request, InvCategoryInput);
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_categories WHERE id = ?")
    .bind(id)
    .first<CategoryRow>();
  if (!existing) throw new InvoiceError("Category not found", 404);

  const scope = await invScope(c, existing.entity_id);
  requireInvManager(scope, "Updating categories");

  if (input.parentId) {
    if (input.parentId === id) throw new InvoiceError("A category cannot be its own parent");
    const parent = await scope.env.DB.prepare("SELECT id FROM inv_categories WHERE id = ? AND entity_id = ?")
      .bind(input.parentId, scope.entityId)
      .first();
    if (!parent) throw new InvoiceError("Parent category not found in this company", 404);
  }

  await scope.env.DB.prepare(
    "UPDATE inv_categories SET name = ?, parent_id = ?, code = ?, active = ? WHERE id = ?",
  )
    .bind(input.name, input.parentId ?? null, input.code, input.active ? 1 : 0, id)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "category.update",
    summary: `Updated inventory category ${input.name}`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_categories WHERE id = ?").bind(id).first<CategoryRow>())!;
  return json(mapCategory(row));
});

// ---- Units of Measure ----

catalog.get("/units", async (c) => {
  const scope = await invScope(c);
  await ensureDefaultUnits(scope.env, scope.entityId);
  const { results } = await scope.env.DB.prepare("SELECT * FROM inv_units WHERE entity_id = ? ORDER BY name")
    .bind(scope.entityId)
    .all<UnitRow>();
  return json({ units: results.map(mapUnit) });
});

catalog.post("/units", async (c) => {
  const input = await valid(c.get("ctx").request, InvUnitInput);
  const scope = await invScope(c, input.entityId);
  requireInvManager(scope, "Adding units of measure");

  const dup = await scope.env.DB.prepare(
    "SELECT id FROM inv_units WHERE entity_id = ? AND lower(abbreviation) = lower(?)",
  )
    .bind(scope.entityId, input.abbreviation)
    .first();
  if (dup) throw new InvoiceError(`A unit with abbreviation "${input.abbreviation}" already exists`, 409);

  const id = crypto.randomUUID();
  const now = nowIso();
  await scope.env.DB.prepare(
    "INSERT INTO inv_units (id, entity_id, name, abbreviation, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id, scope.entityId, input.name, input.abbreviation, now)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "unit.create",
    summary: `Added unit of measure ${input.name} (${input.abbreviation})`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_units WHERE id = ?").bind(id).first<UnitRow>())!;
  return json(mapUnit(row), 201);
});

// ---- Items / SKUs ----

catalog.get("/items", async (c) => {
  const scope = await invScope(c);
  const includeInactive = c.req.query("includeInactive") === "1";
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const categoryId = (c.req.query("categoryId") || "").trim();
  const itemType = (c.req.query("itemType") || "").trim();

  const clauses = ["i.entity_id = ?"];
  const params: unknown[] = [scope.entityId];
  if (!includeInactive) clauses.push("i.active = 1");
  if (categoryId) {
    clauses.push("i.category_id = ?");
    params.push(categoryId);
  }
  if (itemType) {
    clauses.push("i.item_type = ?");
    params.push(itemType);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    clauses.push("(lower(i.sku) LIKE ? ESCAPE '\\' OR lower(i.name) LIKE ? ESCAPE '\\' OR lower(i.barcode) LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }

  const { results } = await scope.env.DB.prepare(
    `SELECT i.*, c.name AS category_name, u.name AS unit_name, u.abbreviation AS unit_abbr,
            (SELECT COALESCE(SUM(s.qty_on_hand), 0) FROM inv_stock_levels s WHERE s.item_id = i.id) AS on_hand
     FROM inv_items i
     LEFT JOIN inv_categories c ON c.id = i.category_id
     LEFT JOIN inv_units u ON u.id = i.unit_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY i.name`,
  )
    .bind(...params)
    .all<ItemRow>();

  return json({ items: results.map(mapItem) });
});

catalog.post("/items", async (c) => {
  const input = await valid(c.get("ctx").request, InvItemInput);
  const scope = await invScope(c, input.entityId);
  requireInvManager(scope, "Creating inventory items");

  const dup = await scope.env.DB.prepare("SELECT id FROM inv_items WHERE entity_id = ? AND lower(sku) = lower(?)")
    .bind(scope.entityId, input.sku)
    .first();
  if (dup) throw new InvoiceError(`An item with SKU "${input.sku}" already exists`, 409);

  if (input.categoryId) {
    const cat = await scope.env.DB.prepare("SELECT id FROM inv_categories WHERE id = ? AND entity_id = ?")
      .bind(input.categoryId, scope.entityId)
      .first();
    if (!cat) throw new InvoiceError("Category not found in this company", 404);
  }
  if (input.unitId) {
    const unit = await scope.env.DB.prepare("SELECT id FROM inv_units WHERE id = ? AND entity_id = ?")
      .bind(input.unitId, scope.entityId)
      .first();
    if (!unit) throw new InvoiceError("Unit of measure not found in this company", 404);
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  await scope.env.DB.prepare(
    `INSERT INTO inv_items (
       id, entity_id, sku, barcode, name, description, category_id, unit_id, item_type,
       track_batches, reorder_point, cost_wavg_pesewas, active, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      scope.entityId,
      input.sku,
      input.barcode,
      input.name,
      input.description,
      input.categoryId ?? null,
      input.unitId ?? null,
      input.itemType,
      input.trackBatches ? 1 : 0,
      input.reorderPoint,
      input.active ? 1 : 0,
      scope.actor,
      now,
      now,
    )
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "item.create",
    summary: `Created inventory item ${input.sku} (${input.name})`,
    actor: scope.actor,
  });

  return json(await fetchItem(scope.env, id), 201);
});

catalog.put("/items/:id", async (c) => {
  const id = c.req.param("id");
  const input = await valid(c.get("ctx").request, InvItemInput);
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_items WHERE id = ?")
    .bind(id)
    .first<{ id: string; entity_id: string; sku: string }>();
  if (!existing) throw new InvoiceError("Inventory item not found", 404);

  const scope = await invScope(c, existing.entity_id);
  requireInvManager(scope, "Updating inventory items");

  if (existing.sku.toLowerCase() !== input.sku.toLowerCase()) {
    const dup = await scope.env.DB.prepare(
      "SELECT id FROM inv_items WHERE entity_id = ? AND lower(sku) = lower(?) AND id <> ?",
    )
      .bind(scope.entityId, input.sku, id)
      .first();
    if (dup) throw new InvoiceError(`An item with SKU "${input.sku}" already exists`, 409);
  }

  if (input.categoryId) {
    const cat = await scope.env.DB.prepare("SELECT id FROM inv_categories WHERE id = ? AND entity_id = ?")
      .bind(input.categoryId, scope.entityId)
      .first();
    if (!cat) throw new InvoiceError("Category not found in this company", 404);
  }
  if (input.unitId) {
    const unit = await scope.env.DB.prepare("SELECT id FROM inv_units WHERE id = ? AND entity_id = ?")
      .bind(input.unitId, scope.entityId)
      .first();
    if (!unit) throw new InvoiceError("Unit of measure not found in this company", 404);
  }

  await scope.env.DB.prepare(
    `UPDATE inv_items
     SET sku = ?, barcode = ?, name = ?, description = ?, category_id = ?, unit_id = ?,
         item_type = ?, track_batches = ?, reorder_point = ?, active = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      input.sku,
      input.barcode,
      input.name,
      input.description,
      input.categoryId ?? null,
      input.unitId ?? null,
      input.itemType,
      input.trackBatches ? 1 : 0,
      input.reorderPoint,
      input.active ? 1 : 0,
      nowIso(),
      id,
    )
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "item.update",
    summary: `Updated inventory item ${input.sku} (${input.name})`,
    actor: scope.actor,
  });

  return json(await fetchItem(scope.env, id));
});

/** An item that was never used can be deleted. Once it has stock, movements or documents it stays on the books: switch it off instead. */
catalog.delete("/items/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await c.get("ctx").env.DB.prepare("SELECT id, entity_id, sku, name FROM inv_items WHERE id = ?")
    .bind(id)
    .first<{ id: string; entity_id: string; sku: string; name: string }>();
  if (!existing) throw new InvoiceError("Inventory item not found", 404);
  const scope = await invScope(c, existing.entity_id);
  requireInvManager(scope, "Deleting inventory items");

  const used = await scope.env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM inv_stock_levels WHERE item_id = ?1)
          + (SELECT COUNT(*) FROM inv_stock_movements WHERE item_id = ?1)
          + (SELECT COUNT(*) FROM inv_grn_lines WHERE item_id = ?1)
          + (SELECT COUNT(*) FROM inv_requisition_lines WHERE item_id = ?1)
          + (SELECT COUNT(*) FROM inv_transfer_lines WHERE item_id = ?1)
          + (SELECT COUNT(*) FROM inv_stocktake_lines WHERE item_id = ?1) AS n`,
  )
    .bind(id)
    .first<{ n: number }>();
  if (used && used.n > 0) throw new InvoiceError(`${existing.name} has stock or paperwork against it, so it cannot be deleted. Switch it off instead and it leaves the pick lists.`, 409);

  await scope.env.DB.batch([scope.env.DB.prepare("DELETE FROM inv_alerts WHERE item_id = ?").bind(id), scope.env.DB.prepare("DELETE FROM inv_items WHERE id = ?").bind(id)]);
  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "item.delete",
    summary: `Deleted inventory item ${existing.sku} (${existing.name})`,
    actor: scope.actor,
  });
  return json({ ok: true });
});

// ---- Warehouses & Bins ----

catalog.get("/warehouses", async (c) => {
  const scope = await invScope(c);
  const includeInactive = c.req.query("includeInactive") === "1";
  const allEntities = c.req.query("allEntities") === "1";

  const entityIds = allEntities ? scope.legalIds : [scope.entityId];
  const marks = entityIds.map(() => "?").join(",");
  const sql = includeInactive
    ? `SELECT * FROM inv_warehouses WHERE entity_id IN (${marks}) ORDER BY name`
    : `SELECT * FROM inv_warehouses WHERE entity_id IN (${marks}) AND active = 1 ORDER BY name`;
  const { results: warehouses } = await scope.env.DB.prepare(sql).bind(...entityIds).all<WarehouseRow>();

  const binsByWh = new Map<string, InvBin[]>();
  if (warehouses.length) {
    const whIds = warehouses.map((w) => w.id);
    const { results: bins } = await scope.env.DB.prepare(
      `SELECT * FROM inv_bins WHERE warehouse_id IN (${whIds.map(() => "?").join(",")}) ORDER BY code`,
    )
      .bind(...whIds)
      .all<BinRow>();
    for (const b of bins) {
      const list = binsByWh.get(b.warehouse_id) ?? [];
      list.push(mapBin(b));
      binsByWh.set(b.warehouse_id, list);
    }
  }

  return json({
    warehouses: warehouses.map((w) =>
      mapWarehouse(w, scope.tree.byId.get(w.entity_id)?.name, binsByWh.get(w.id) ?? []),
    ),
  });
});

catalog.post("/warehouses", async (c) => {
  const input = await valid(c.get("ctx").request, InvWarehouseInput);
  const scope = await invScope(c, input.entityId);
  requireInvManager(scope, "Creating warehouses");

  const dup = await scope.env.DB.prepare(
    "SELECT id FROM inv_warehouses WHERE entity_id = ? AND lower(code) = lower(?)",
  )
    .bind(scope.entityId, input.code)
    .first();
  if (dup) throw new InvoiceError(`A warehouse with code "${input.code}" already exists`, 409);

  if (input.unitId) {
    assertUnitInEntity(scope, input.unitId, "That branch or department unit");
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  await scope.env.DB.prepare(
    `INSERT INTO inv_warehouses (
       id, entity_id, unit_id, code, name, location, manager_user_id, is_shared, active, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      scope.entityId,
      input.unitId ?? null,
      input.code,
      input.name,
      input.location,
      input.managerUserId ?? null,
      input.isShared ? 1 : 0,
      input.active ? 1 : 0,
      now,
    )
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "warehouse.create",
    summary: `Created warehouse ${input.code} (${input.name})`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_warehouses WHERE id = ?")
    .bind(id)
    .first<WarehouseRow>())!;
  return json(mapWarehouse(row, scope.tree.byId.get(row.entity_id)?.name, []), 201);
});

catalog.put("/warehouses/:id", async (c) => {
  const id = c.req.param("id");
  const input = await valid(c.get("ctx").request, InvWarehouseInput);
  const existing = await c.get("ctx").env.DB.prepare("SELECT * FROM inv_warehouses WHERE id = ?")
    .bind(id)
    .first<WarehouseRow>();
  if (!existing) throw new InvoiceError("Warehouse not found", 404);

  const scope = await invScope(c, existing.entity_id);
  requireInvManager(scope, "Updating warehouses");

  if (existing.code.toLowerCase() !== input.code.toLowerCase()) {
    const dup = await scope.env.DB.prepare(
      "SELECT id FROM inv_warehouses WHERE entity_id = ? AND lower(code) = lower(?) AND id <> ?",
    )
      .bind(scope.entityId, input.code, id)
      .first();
    if (dup) throw new InvoiceError(`A warehouse with code "${input.code}" already exists`, 409);
  }

  if (input.unitId) {
    assertUnitInEntity(scope, input.unitId, "That branch or department unit");
  }

  await scope.env.DB.prepare(
    `UPDATE inv_warehouses
     SET unit_id = ?, code = ?, name = ?, location = ?, manager_user_id = ?, is_shared = ?, active = ?
     WHERE id = ?`,
  )
    .bind(
      input.unitId ?? null,
      input.code,
      input.name,
      input.location,
      input.managerUserId ?? null,
      input.isShared ? 1 : 0,
      input.active ? 1 : 0,
      id,
    )
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "warehouse.update",
    summary: `Updated warehouse ${input.code} (${input.name})`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_warehouses WHERE id = ?")
    .bind(id)
    .first<WarehouseRow>())!;
  const { results: bins } = await scope.env.DB.prepare(
    "SELECT * FROM inv_bins WHERE warehouse_id = ? ORDER BY code",
  )
    .bind(id)
    .all<BinRow>();
  return json(mapWarehouse(row, scope.tree.byId.get(row.entity_id)?.name, bins.map(mapBin)));
});

catalog.get("/warehouses/:id/bins", async (c) => {
  const warehouseId = c.req.param("id");
  const wh = await c.get("ctx").env.DB.prepare("SELECT id, entity_id FROM inv_warehouses WHERE id = ?")
    .bind(warehouseId)
    .first<{ id: string; entity_id: string }>();
  if (!wh) throw new InvoiceError("Warehouse not found", 404);
  const scope = await invScope(c, wh.entity_id);

  const { results } = await scope.env.DB.prepare("SELECT * FROM inv_bins WHERE warehouse_id = ? ORDER BY code")
    .bind(warehouseId)
    .all<BinRow>();
  return json({ bins: results.map(mapBin) });
});

catalog.post("/warehouses/:id/bins", async (c) => {
  const warehouseId = c.req.param("id");
  const rawBody = await c.get("ctx").request.clone().json().catch(() => ({}));
  const bodyObj = rawBody && typeof rawBody === "object" ? { warehouseId, ...(rawBody as Record<string, unknown>) } : { warehouseId };
  const parsed = InvBinInput.safeParse(bodyObj);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    throw new InvoiceError(`That request is not in the expected form${where}: ${issue?.message || "check it"}`);
  }
  const input = parsed.data;

  const wh = await c.get("ctx").env.DB.prepare("SELECT id, entity_id FROM inv_warehouses WHERE id = ?")
    .bind(warehouseId)
    .first<{ id: string; entity_id: string }>();
  if (!wh) throw new InvoiceError("Warehouse not found", 404);

  const scope = await invScope(c, wh.entity_id);
  requireInvManager(scope, "Creating warehouse bins");

  const dup = await scope.env.DB.prepare(
    "SELECT id FROM inv_bins WHERE warehouse_id = ? AND lower(code) = lower(?)",
  )
    .bind(warehouseId, input.code)
    .first();
  if (dup) throw new InvoiceError(`A bin with code "${input.code}" already exists in this warehouse`, 409);

  const id = crypto.randomUUID();
  const now = nowIso();
  await scope.env.DB.prepare(
    "INSERT INTO inv_bins (id, warehouse_id, code, name, active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, warehouseId, input.code, input.name, input.active ? 1 : 0, now)
    .run();

  await logActivity(scope.env, {
    unitId: scope.entityId,
    kind: "inventory",
    recordId: id,
    action: "bin.create",
    summary: `Created warehouse bin ${input.code} (${input.name})`,
    actor: scope.actor,
  });

  const row = (await scope.env.DB.prepare("SELECT * FROM inv_bins WHERE id = ?").bind(id).first<BinRow>())!;
  return json(mapBin(row), 201);
});

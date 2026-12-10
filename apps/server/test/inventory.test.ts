// Centra Inventory 0.19 (docs/INVENTORY-0.19-PLAN.md):
// Master data, immutable stock ledger & weighted-average cost, non-negative stock invariant,
// segregation of duties (requisitions, PO-linked GRNs, stocktakes), inter-warehouse transfers
// with short-receipt discrepancy alerts, shared Fixed Assets + Finance Books depreciation
// compatibility, and low-stock / out-of-stock alert lifecycle.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const ENTITY = "gileara";
const UNIT = "gileara-technologies";

const invManager1 = "inv.manager1@gmail.com";
const invManager2 = "inv.manager2@gmail.com";
const storekeeper = "store.keeper@gmail.com";
const poCreator = "po.creator@gmail.com";
const staffUser = "inv.staff@gmail.com";
const financeUser = "inv.finance@gmail.com";

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function call(
  method: string,
  path: string,
  opts: { as?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...opts.headers };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { status: res.status, data };
}

async function seedUser(
  email: string,
  invRole: "staff" | "storekeeper" | "inventory_manager" | "admin",
  unit = ENTITY,
  financeRole = "staff",
) {
  await db
    .prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING")
    .bind(norm(email), email, email.split("@")[0])
    .run();
  await db
    .prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(norm(email), unit, financeRole)
    .run();
  await db
    .prepare(
      "INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'inventory', ?, 'test', 'now') ON CONFLICT(email_norm, entity_id, module) DO UPDATE SET role = excluded.role",
    )
    .bind(norm(email), unit, invRole)
    .run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

const today = new Date().toISOString().slice(0, 10);

let catStationery = "";
let uomPiece = "";
let whMain = "";
let whBranch = "";
let binA1 = "";
let itemPaper = "";
let itemToner = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-inv-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }

  await seedUser(invManager1, "inventory_manager", ENTITY, "finance");
  await seedUser(invManager2, "inventory_manager", ENTITY, "staff");
  await seedUser(storekeeper, "storekeeper", ENTITY, "staff");
  await seedUser(poCreator, "storekeeper", ENTITY, "staff");
  await seedUser(staffUser, "staff", UNIT, "staff");
  await seedUser(financeUser, "staff", ENTITY, "finance");
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("master data: categories, default UoM seeding, items/SKUs, warehouses & bins", () => {
  it("auto-seeds 8 default UoMs and allows managers to add custom units while rejecting duplicates", async () => {
    const res = await call("GET", `/api/inventory/units?entityId=${ENTITY}`, { as: staffUser });
    expect(res.status).toBe(200);
    expect(res.data.units.length).toBeGreaterThanOrEqual(8);
    const abbrs = res.data.units.map((u: any) => u.abbreviation);
    expect(abbrs).toEqual(expect.arrayContaining(["pcs", "box", "pk", "ctn", "L", "kg", "m", "rm"]));
    uomPiece = res.data.units.find((u: any) => u.abbreviation === "pcs").id;

    // Staff cannot add units
    const denied = await call("POST", "/api/inventory/units", {
      as: staffUser,
      body: { entityId: ENTITY, name: "Drum", abbreviation: "drm" },
    });
    expect(denied.status).toBe(403);

    // Manager adds a custom unit, duplicate abbreviation rejected with 409
    const added = await call("POST", "/api/inventory/units", {
      as: invManager1,
      body: { entityId: ENTITY, name: "Drum", abbreviation: "drm" },
    });
    expect(added.status).toBe(201);
    expect(added.data).toMatchObject({ name: "Drum", abbreviation: "drm" });

    const dup = await call("POST", "/api/inventory/units", {
      as: invManager1,
      body: { entityId: ENTITY, name: "Drum 2", abbreviation: "DRM" },
    });
    expect(dup.status).toBe(409);
  });

  it("manages categories, items/SKUs, warehouses, and bins with role checks", async () => {
    // Categories
    expect(
      (
        await call("POST", "/api/inventory/categories", {
          as: storekeeper,
          body: { entityId: ENTITY, name: "Unauthorized Cat", code: "NO" },
        })
      ).status,
    ).toBe(403);

    const cat = await call("POST", "/api/inventory/categories", {
      as: invManager1,
      body: { entityId: ENTITY, name: "Office Supplies", code: "OFF" },
    });
    expect(cat.status).toBe(201);
    catStationery = cat.data.id;

    const catUpd = await call("PUT", `/api/inventory/categories/${catStationery}`, {
      as: invManager1,
      body: { entityId: ENTITY, name: "Office & Print Supplies", code: "OFF" },
    });
    expect(catUpd.status).toBe(200);
    expect(catUpd.data.name).toBe("Office & Print Supplies");

    // Items / SKUs
    const paper = await call("POST", "/api/inventory/items", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        sku: "PAP-A4-001",
        name: "A4 Printing Paper (Ream)",
        categoryId: catStationery,
        unitId: uomPiece,
        itemType: "consumable",
        reorderPoint: 10,
      },
    });
    expect(paper.status).toBe(201);
    expect(paper.data).toMatchObject({ sku: "PAP-A4-001", costWavgPesewas: 0, reorderPoint: 10 });
    itemPaper = paper.data.id;

    const toner = await call("POST", "/api/inventory/items", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        sku: "TNR-BLK-002",
        name: "Black Laser Toner Cartridge",
        categoryId: catStationery,
        unitId: uomPiece,
        itemType: "consumable",
        reorderPoint: 5,
      },
    });
    expect(toner.status).toBe(201);
    itemToner = toner.data.id;

    // Warehouses & Bins
    const w1 = await call("POST", "/api/inventory/warehouses", {
      as: invManager1,
      body: { entityId: ENTITY, code: "WH-MAIN", name: "Accra Central Store", location: "Airport City" },
    });
    expect(w1.status).toBe(201);
    whMain = w1.data.id;

    const w2 = await call("POST", "/api/inventory/warehouses", {
      as: invManager1,
      body: { entityId: ENTITY, code: "WH-BR1", name: "Tema Branch Store", location: "Tema Comm 1" },
    });
    expect(w2.status).toBe(201);
    whBranch = w2.data.id;

    const b1 = await call("POST", `/api/inventory/warehouses/${whMain}/bins`, {
      as: invManager1,
      body: { warehouseId: whMain, code: "A-01", name: "Aisle A Shelf 1" },
    });
    expect(b1.status).toBe(201);
    binA1 = b1.data.id;

    const bins = await call("GET", `/api/inventory/warehouses/${whMain}/bins`, { as: staffUser });
    expect(bins.status).toBe(200);
    expect(bins.data.bins.some((b: any) => b.id === binA1 && b.code === "A-01")).toBe(true);
  });
});

describe("immutable stock ledger, weighted-average cost & non-negative stock invariant", () => {
  it("recalculates cost_wavg_pesewas accurately across multiple GRNs at different unit costs", async () => {
    // GRN 1: 10 units @ 10,000 pesewas (GHS 100.00) -> WAVG = 10,000
    const grn1 = await call("POST", "/api/inventory/grns", {
      as: storekeeper,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        supplierName: "Accra Paper Co",
        deliveryNoteNo: "DN-001",
        receivedOn: today,
        postNow: true,
        lines: [{ itemId: itemPaper, qtyExpected: 10, qtyReceived: 10, unitCostPesewas: 10_000 }],
      },
    });
    expect(grn1.status).toBe(201);
    expect(grn1.data.status).toBe("posted");
    expect(grn1.data.grnNo).toMatch(/^GRN-\d{4}-0001$/);

    // GRN 2: 10 units @ 20,000 pesewas (GHS 200.00) -> WAVG = (10*10000 + 10*20000)/20 = 15,000
    const grn2 = await call("POST", "/api/inventory/grns", {
      as: storekeeper,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        supplierName: "Accra Paper Co",
        deliveryNoteNo: "DN-002",
        receivedOn: today,
        postNow: true,
        lines: [{ itemId: itemPaper, qtyExpected: 10, qtyReceived: 10, unitCostPesewas: 20_000 }],
      },
    });
    expect(grn2.status).toBe(201);
    expect(grn2.data.status).toBe("posted");

    // GRN 3: 5 units @ 30,000 pesewas (GHS 300.00) -> WAVG = (20*15000 + 5*30000)/25 = 18,000
    const grn3 = await call("POST", "/api/inventory/grns", {
      as: storekeeper,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        supplierName: "Premium Paper Ltd",
        deliveryNoteNo: "DN-003",
        receivedOn: today,
        postNow: true,
        lines: [{ itemId: itemPaper, qtyExpected: 5, qtyReceived: 5, unitCostPesewas: 30_000 }],
      },
    });
    expect(grn3.status).toBe(201);

    const levels = await call("GET", `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whMain}&itemId=${itemPaper}`, {
      as: staffUser,
    });
    expect(levels.status).toBe(200);
    expect(levels.data.levels).toHaveLength(1);
    expect(levels.data.levels[0]).toMatchObject({
      qtyOnHand: 25,
      costWavgPesewas: 18_000,
      totalValuePesewas: 450_000,
    });

    const movements = await call("GET", `/api/inventory/movements?entityId=${ENTITY}&itemId=${itemPaper}`, {
      as: staffUser,
    });
    expect(movements.status).toBe(200);
    expect(movements.data.movements).toHaveLength(3);
    expect(movements.data.movements.every((m: any) => m.movementType === "grn_in" && m.refType === "grn")).toBe(true);
  });

  it("rejects outbound movement exceeding qty_on_hand (non-negative stock invariant)", async () => {
    // Storekeeper cannot perform write_off (requires inventory_manager)
    const skDenied = await call("POST", "/api/inventory/adjustments", {
      as: storekeeper,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        itemId: itemPaper,
        movementType: "write_off",
        qtyDelta: -1,
        note: "Damaged pack",
      },
    });
    expect(skDenied.status).toBe(403);

    // Outbound exceeding on-hand (25) must be rejected with 409
    const overdraw = await call("POST", "/api/inventory/adjustments", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        itemId: itemPaper,
        movementType: "write_off",
        qtyDelta: -30,
        note: "Attempted over-write-off",
      },
    });
    expect(overdraw.status).toBe(409);
    expect(overdraw.data.error).toContain("Insufficient stock");

    // Verify stock level is untouched at 25
    const lvl = await call("GET", `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whMain}&itemId=${itemPaper}`, {
      as: invManager1,
    });
    expect(lvl.data.levels[0].qtyOnHand).toBe(25);
  });
});

describe("segregation of duties", () => {
  it("blocks a requester from approving their own stock requisition, then completes approve -> issue -> acknowledge", async () => {
    // invManager1 submits a requisition
    const req = await call("POST", "/api/inventory/requisitions", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        unitId: UNIT,
        warehouseId: whMain,
        purpose: "Monthly office stationery restock",
        lines: [{ itemId: itemPaper, qtyRequested: 5 }],
        submit: true,
      },
    });
    expect(req.status).toBe(201);
    expect(req.data.status).toBe("submitted");
    const reqId = req.data.id;

    // Self-approval by invManager1 must fail with 403
    const selfApprove = await call("POST", `/api/inventory/requisitions/${reqId}/decide`, {
      as: invManager1,
      body: { decision: "approve" },
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.error).toContain("Segregation of duties");

    // invManager2 approves
    const approved = await call("POST", `/api/inventory/requisitions/${reqId}/decide`, {
      as: invManager2,
      body: { decision: "approve", note: "Approved for monthly use" },
    });
    expect(approved.status).toBe(200);
    expect(approved.data).toMatchObject({ status: "approved", approvedBy: invManager2 });

    // Storekeeper issues stock (25 -> 20)
    const issued = await call("POST", `/api/inventory/requisitions/${reqId}/issue`, {
      as: storekeeper,
      body: { note: "Issued at counter" },
    });
    expect(issued.status).toBe(200);
    expect(issued.data).toMatchObject({ status: "issued", issuedBy: storekeeper });

    // Requester acknowledges receipt with signature
    const acked = await call("POST", `/api/inventory/requisitions/${reqId}/acknowledge`, {
      as: invManager1,
      body: { signatureData: "sig:inv-manager-1", note: "Received in good order" },
    });
    expect(acked.status).toBe(200);
    expect(acked.data).toMatchObject({
      status: "acknowledged",
      acknowledgedBy: invManager1,
      signatureData: "sig:inv-manager-1",
    });

    // Verify stock level dropped from 25 to 20
    const lvl = await call("GET", `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whMain}&itemId=${itemPaper}`, {
      as: invManager1,
    });
    expect(lvl.data.levels[0].qtyOnHand).toBe(20);
  });

  it("blocks a Procurement PO creator from being the sole GRN receiver, while allowing another storekeeper", async () => {
    const supId = crypto.randomUUID();
    const poId = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO suppliers (id, entity_id, name, data, created_by, created_at, updated_at) VALUES (?, ?, 'Tech Traders Ltd', '{}', ?, 'now', 'now')",
      )
      .bind(supId, ENTITY, poCreator)
      .run();
    await db
      .prepare(
        `INSERT INTO purchase_orders (id, entity_id, number, supplier_id, status, total_pesewas, data, created_by, created_at, updated_at)
         VALUES (?, ?, 'PO-GIL-2026-901', ?, 'approved', 500000, '{"supplierName":"Tech Traders Ltd"}', ?, 'now', 'now')`,
      )
      .bind(poId, ENTITY, supId, poCreator)
      .run();

    // poCreator attempting to receive against their own PO is blocked with 403
    const selfGrn = await call("POST", "/api/inventory/grns", {
      as: poCreator,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        purchaseOrderId: poId,
        deliveryNoteNo: "DN-PO-1",
        receivedOn: today,
        postNow: true,
        lines: [{ itemId: itemToner, qtyExpected: 10, qtyReceived: 10, unitCostPesewas: 50_000 }],
      },
    });
    expect(selfGrn.status).toBe(403);
    expect(selfGrn.data.error).toContain("Segregation of duties");

    // Different storekeeper receives and posts the GRN cleanly
    const okGrn = await call("POST", "/api/inventory/grns", {
      as: storekeeper,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        purchaseOrderId: poId,
        deliveryNoteNo: "DN-PO-1",
        receivedOn: today,
        postNow: true,
        lines: [{ itemId: itemToner, qtyExpected: 10, qtyReceived: 10, unitCostPesewas: 50_000 }],
      },
    });
    expect(okGrn.status).toBe(201);
    expect(okGrn.data).toMatchObject({ status: "posted", purchaseOrderId: poId, supplierName: "Tech Traders Ltd" });

    // Linked PO status updated to 'received'
    const poRow = await db.prepare("SELECT status FROM purchase_orders WHERE id = ?").bind(poId).first<{ status: string }>();
    expect(poRow?.status).toBe("received");
  });

  it("blocks a stocktake counter from self-approving variance reconciliation, while allowing another manager", async () => {
    // Open stocktake for whMain scoped to itemPaper (currently qty_on_hand = 20)
    const opened = await call("POST", "/api/inventory/stocktakes", {
      as: invManager1,
      body: { entityId: ENTITY, warehouseId: whMain, itemIds: [itemPaper], note: "Cycle count Q4" },
    });
    expect(opened.status).toBe(201);
    expect(opened.data.status).toBe("open");
    const stId = opened.data.id;
    const line = opened.data.lines[0];
    expect(line.qtySystem).toBe(20);

    // invManager1 submits physical count of 18 (variance = -2)
    const counted = await call("POST", `/api/inventory/stocktakes/${stId}/count`, {
      as: invManager1,
      body: { lines: [{ lineId: line.id, qtyCounted: 18, reason: "2 reams water-damaged" }] },
    });
    expect(counted.status).toBe(200);
    expect(counted.data.status).toBe("counted");
    expect(counted.data.lines[0]).toMatchObject({ qtyCounted: 18, variance: -2 });

    // Self-approval by invManager1 must fail with 403
    const selfApprove = await call("POST", `/api/inventory/stocktakes/${stId}/approve`, {
      as: invManager1,
      body: { note: "Trying to self-approve" },
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.error).toContain("Segregation of duties");

    // invManager2 approves reconciliation
    const reconciled = await call("POST", `/api/inventory/stocktakes/${stId}/approve`, {
      as: invManager2,
      body: { note: "Verified physical count" },
    });
    expect(reconciled.status).toBe(200);
    expect(reconciled.data).toMatchObject({ status: "reconciled", approvedBy: invManager2 });

    // Stock level updated to 18 and variance movement recorded
    const lvl = await call("GET", `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whMain}&itemId=${itemPaper}`, {
      as: invManager2,
    });
    expect(lvl.data.levels[0].qtyOnHand).toBe(18);

    const mv = await call(
      "GET",
      `/api/inventory/movements?entityId=${ENTITY}&itemId=${itemPaper}&movementType=stocktake_variance`,
      { as: invManager2 },
    );
    expect(mv.data.movements.some((m: any) => m.refId === stId && m.qtyDelta === -2)).toBe(true);
  });
});

describe("inter-warehouse double-entry transfer & short-receipt discrepancy alert", () => {
  it("posts transfer_out on dispatch, transfer_in on receive, and flags short-receipt discrepancy alert", async () => {
    // Create transfer of 8 units of itemPaper from whMain (onHand 18) to whBranch (onHand 0)
    const trf = await call("POST", "/api/inventory/transfers", {
      as: storekeeper,
      body: {
        fromEntityId: ENTITY,
        fromWarehouseId: whMain,
        toEntityId: ENTITY,
        toWarehouseId: whBranch,
        note: "Branch replenishment",
        lines: [{ itemId: itemPaper, qtySent: 8 }],
      },
    });
    expect(trf.status).toBe(201);
    expect(trf.data.status).toBe("draft");
    const trfId = trf.data.id;
    const lineId = trf.data.lines[0].id;

    // Dispatch -> in_transit, whMain drops 18 -> 10, transfer_out written
    const dispatched = await call("POST", `/api/inventory/transfers/${trfId}/dispatch`, { as: storekeeper });
    expect(dispatched.status).toBe(200);
    expect(dispatched.data.status).toBe("in_transit");

    const srcLvl = await call(
      "GET",
      `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whMain}&itemId=${itemPaper}`,
      { as: storekeeper },
    );
    expect(srcLvl.data.levels[0].qtyOnHand).toBe(10);

    // Receive short: only 6 of 8 arrived -> completed, whBranch rises 0 -> 6, high_variance alert raised
    const received = await call("POST", `/api/inventory/transfers/${trfId}/receive`, {
      as: storekeeper,
      body: { lines: [{ lineId, qtyReceived: 6, note: "2 reams missing in transit" }] },
    });
    expect(received.status).toBe(200);
    expect(received.data.status).toBe("completed");
    expect(received.data.lines[0]).toMatchObject({ qtySent: 8, qtyReceived: 6 });

    const dstLvl = await call(
      "GET",
      `/api/inventory/levels?entityId=${ENTITY}&warehouseId=${whBranch}&itemId=${itemPaper}`,
      { as: storekeeper },
    );
    expect(dstLvl.data.levels[0].qtyOnHand).toBe(6);

    // Double-entry ledger movements check
    const mvs = await call("GET", `/api/inventory/movements?entityId=${ENTITY}&refType=transfer`, {
      as: storekeeper,
    });
    const forTrf = mvs.data.movements.filter((m: any) => m.refId === trfId);
    expect(forTrf.some((m: any) => m.movementType === "transfer_out" && m.warehouseId === whMain && m.qtyDelta === -8)).toBe(
      true,
    );
    expect(forTrf.some((m: any) => m.movementType === "transfer_in" && m.warehouseId === whBranch && m.qtyDelta === 6)).toBe(
      true,
    );

    // Short-receipt high_variance alert raised
    const alerts = await call("GET", `/api/inventory/alerts?entityId=${ENTITY}&alertType=high_variance`, {
      as: storekeeper,
    });
    expect(alerts.status).toBe(200);
    expect(alerts.data.alerts.some((a: any) => a.itemId === itemPaper && a.message.includes("sent 8, received 6"))).toBe(
      true,
    );
  });
});

describe("shared Fixed Assets: Inventory custody & maintenance + Finance Books depreciation", () => {
  it("registers an asset in Inventory, runs custody + maintenance, and balances cleanly in Finance Books depreciation", async () => {
    // Register capitalised asset in Inventory (uses addAsset when source is set)
    const created = await call("POST", "/api/inventory/assets", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        name: "Dell Latitude 7450",
        category: "IT Equipment",
        acquiredOn: "2026-01-15",
        costPesewas: 480_000, // GHS 4,800.00 -> GHS 100.00/mo over 48 months
        residualPesewas: 0,
        lifeMonths: 48,
        location: "Accra HQ",
        serial: "SN-DL-7450-01",
        source: "cash",
        warehouseId: whMain,
      },
    });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({
      name: "Dell Latitude 7450",
      status: "active",
      costPesewas: 480_000,
    });
    expect(created.data.assetTag).toMatch(/^AST-\d{4}-0001$/);
    const assetId = created.data.id;

    // Assign custody to staffUser
    const assign = await call("POST", `/api/inventory/assets/${assetId}/custody`, {
      as: invManager1,
      body: {
        action: "assign",
        toUserId: staffUser,
        departmentUnitId: UNIT,
        location: "Engineering Desk 4",
        condition: "new",
        note: "Initial laptop issue",
      },
    });
    expect(assign.status).toBe(201);
    expect(assign.data).toMatchObject({ action: "assign", toUserId: staffUser, acknowledgedBy: null });

    // staffUser acknowledges handover
    const ack1 = await call("POST", `/api/inventory/custody/${assign.data.id}/acknowledge`, {
      as: staffUser,
      body: { signatureData: "sig:staff-user", note: "Laptop received" },
    });
    expect(ack1.status).toBe(200);
    expect(ack1.data).toMatchObject({ acknowledgedBy: staffUser, signatureData: "sig:staff-user" });

    // Transfer custody from staffUser to storekeeper
    const xfer = await call("POST", `/api/inventory/assets/${assetId}/custody`, {
      as: invManager1,
      body: {
        action: "transfer",
        toUserId: storekeeper,
        location: "Store Desk",
        condition: "good",
        note: "Reassigned to store operations",
      },
    });
    expect(xfer.status).toBe(201);
    expect(xfer.data).toMatchObject({ action: "transfer", fromUserId: staffUser, toUserId: storekeeper });

    const ack2 = await call("POST", `/api/inventory/custody/${xfer.data.id}/acknowledge`, {
      as: storekeeper,
      body: { signatureData: "sig:storekeeper" },
    });
    expect(ack2.status).toBe(200);

    // Log maintenance and complete it
    const maint = await call("POST", `/api/inventory/assets/${assetId}/maintenance`, {
      as: storekeeper,
      body: {
        maintenanceType: "preventive",
        scheduledOn: "2026-02-10",
        vendorName: "Accra IT Care",
        costPesewas: 25_000,
        status: "scheduled",
        notes: "Firmware & battery check",
      },
    });
    expect(maint.status).toBe(201);
    expect(maint.data).toMatchObject({ maintenanceType: "preventive", status: "scheduled" });

    const maintDone = await call("PUT", `/api/inventory/maintenance/${maint.data.id}`, {
      as: storekeeper,
      body: { status: "completed", completedOn: "2026-02-10", notes: "All checks passed" },
    });
    expect(maintDone.status).toBe(200);
    expect(maintDone.data).toMatchObject({ status: "completed", completedOn: "2026-02-10" });

    // Asset detail includes both custody entries and maintenance log
    const detail = await call("GET", `/api/inventory/assets/${assetId}`, { as: invManager1 });
    expect(detail.status).toBe(200);
    expect(detail.data.asset).toMatchObject({ id: assetId, status: "assigned", custodianUserId: storekeeper });
    expect(detail.data.custody).toHaveLength(2);
    expect(detail.data.maintenance).toHaveLength(1);

    // Finance Books sees the exact same shared fixed_assets row and runs monthly depreciation cleanly
    const booksAssets = await call("GET", "/api/books/assets", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
    });
    expect(booksAssets.status).toBe(200);
    const finAsset = booksAssets.data.assets.find((a: any) => a.id === assetId);
    expect(finAsset).toMatchObject({
      id: assetId,
      name: "Dell Latitude 7450",
      cost: "4800.00",
      monthly: "100.00",
      bookValue: "4800.00",
    });

    const dep = await call("POST", "/api/books/assets/depreciate", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
      body: { month: "2026-02" },
    });
    expect(dep.status).toBe(201);
    expect(dep.data).toMatchObject({ month: "2026-02", total: "100.00", assets: 1 });

    const afterDep = await call("GET", "/api/books/assets", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
    });
    expect(afterDep.data.assets.find((a: any) => a.id === assetId)).toMatchObject({
      depreciation: "100.00",
      bookValue: "4700.00",
      lastCharged: "2026-02",
    });

    // Trial balance stays balanced after capitalisation + depreciation
    const tb = await call("GET", "/api/books/trial-balance", {
      as: financeUser,
      headers: { "X-Unit": ENTITY },
    });
    expect(tb.status).toBe(200);
    expect(tb.data.balanced).toBe(true);
  });
});

describe("alerts & dashboard: low-stock / out-of-stock trigger and acknowledge/resolve flow", () => {
  it("triggers low_stock then out_of_stock alerts, supports acknowledge & resolve, and populates dashboard KPIs", async () => {
    // itemToner has reorderPoint = 5, qtyOnHand = 10, costWavgPesewas = 50_000 in whMain (from PO GRN above).
    // Reduce by 6 -> qtyOnHand = 4 (<= 5) -> triggers low_stock (warning)
    // (6 * 50_000 = 300_000 >= LARGE_ADJ_VALUE_PESEWAS, so inventory_manager performs it)
    const adjLow = await call("POST", "/api/inventory/adjustments", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        itemId: itemToner,
        movementType: "adjustment",
        qtyDelta: -6,
        note: "Issued to print room",
      },
    });
    expect(adjLow.status).toBe(201);

    const lowAlerts = await call(
      "GET",
      `/api/inventory/alerts?entityId=${ENTITY}&alertType=low_stock&status=open`,
      { as: storekeeper },
    );
    expect(lowAlerts.status).toBe(200);
    const lowAlert = lowAlerts.data.alerts.find((a: any) => a.itemId === itemToner && a.warehouseId === whMain);
    expect(lowAlert).toBeTruthy();
    expect(lowAlert.severity).toBe("warning");

    // Acknowledge low_stock alert
    const acked = await call("POST", `/api/inventory/alerts/${lowAlert.id}`, {
      as: storekeeper,
      body: { status: "acknowledged" },
    });
    expect(acked.status).toBe(200);
    expect(acked.data).toMatchObject({ status: "acknowledged", ackedBy: storekeeper });

    // Reduce remaining 4 -> qtyOnHand = 0 -> triggers out_of_stock (critical)
    const adjZero = await call("POST", "/api/inventory/adjustments", {
      as: invManager1,
      body: {
        entityId: ENTITY,
        warehouseId: whMain,
        itemId: itemToner,
        movementType: "adjustment",
        qtyDelta: -4,
        note: "Depleted last cartridges",
      },
    });
    expect(adjZero.status).toBe(201);

    const oosAlerts = await call(
      "GET",
      `/api/inventory/alerts?entityId=${ENTITY}&alertType=out_of_stock&status=open`,
      { as: storekeeper },
    );
    expect(oosAlerts.status).toBe(200);
    const oosAlert = oosAlerts.data.alerts.find((a: any) => a.itemId === itemToner && a.warehouseId === whMain);
    expect(oosAlert).toBeTruthy();
    expect(oosAlert.severity).toBe("critical");

    // Resolve out_of_stock alert
    const resolved = await call("POST", `/api/inventory/alerts/${oosAlert.id}`, {
      as: invManager1,
      body: { status: "resolved" },
    });
    expect(resolved.status).toBe(200);
    expect(resolved.data).toMatchObject({ status: "resolved", ackedBy: invManager1 });

    // Dashboard & Options endpoints return populated data
    const dash = await call("GET", `/api/inventory/dashboard?entityId=${ENTITY}`, { as: invManager1 });
    expect(dash.status).toBe(200);
    expect(dash.data.kpis.totalSkus).toBeGreaterThanOrEqual(2);
    expect(dash.data.kpis.activeAssets).toBeGreaterThanOrEqual(1);
    expect(dash.data.kpis.outOfStockCount).toBeGreaterThanOrEqual(1);
    expect(dash.data.valuationByWarehouse.length).toBeGreaterThanOrEqual(2);

    const opts = await call("GET", `/api/inventory/options?entityId=${ENTITY}`, { as: invManager1 });
    expect(opts.status).toBe(200);
    expect(opts.data.canManage).toBe(true);
    expect(opts.data.canOperate).toBe(true);
    expect(opts.data.warehouses.length).toBeGreaterThanOrEqual(2);
  });
});

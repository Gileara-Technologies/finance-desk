// Centra Procurement 0.18 Steps 2-4 (docs/PROCUREMENT-0.18-PLAN.md):
// - Step 2: Per-line goods receipts & service completion certificates (with strict SoD),
//           voiding receipts, three-way match & payment request gate, and supplier ratings.
// - Step 3: Quarterly procurement report (JSON + CSV) and idempotent scheduled reminders.
// - Step 4: Supplier self-service quotation portal (invites, unauthenticated view without leaking
//           other bidders, public quote submission into proc_bids, duplicate block, and revocation).
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const buyer = "buyer.one@gmail.com";
const buyer2 = "buyer.two@gmail.com";
const staff = "staff.member@gmail.com";
const manager = "line.manager@gmail.com";
const headProc = "head.procurement@gmail.com";
const md = "company.md@gmail.com";
const headFin = "head.finance@gmail.com";
const fin = "finance.officer@gmail.com";
const p1 = "panel.one@gmail.com";
const p2 = "panel.two@gmail.com";
const UNIT = "gileara-technologies";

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
    /* plain text / csv */
  }
  return { status: res.status, data, text, headers: res.headers };
}

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function person(email: string, procRole: string, unit = "gileara", finance = "staff") {
  await db
    .prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING")
    .bind(norm(email), email, email.split("@")[0])
    .run();
  await db
    .prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(norm(email), unit, finance)
    .run();
  await db
    .prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'procurement', ?, 'test', 'now')")
    .bind(norm(email), unit, procRole)
    .run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function holds(kind: string, entity: string, email: string) {
  const office = `${kind}-${entity}`;
  await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES (?, ?, ?, ?, 1)").bind(office, kind, kind, entity).run();
  await db.prepare("DELETE FROM office_holders WHERE office_id IN (SELECT id FROM offices WHERE kind = ? AND entity_id = ?)").bind(kind, entity).run();
  const ids = (await db.prepare("SELECT id FROM offices WHERE kind = ? AND entity_id = ?").bind(kind, entity).all<{ id: string }>()).results;
  for (const o of ids) {
    await db
      .prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES (?, ?, ?, '2020-01-01', 'test', 'now')")
      .bind(crypto.randomUUID(), o.id, norm(email))
      .run();
  }
}

const today = new Date().toISOString().slice(0, 10);
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function approve(as: string, kind: string, recordId: string) {
  const list = (await call("GET", "/api/procurement/approvals", { as })).data;
  const item = list.waiting.find((a: any) => a.kind === kind && a.recordId === recordId);
  expect(item, `${as} should have ${kind} ${recordId} waiting`).toBeTruthy();
  const r = await call("POST", `/api/procurement/approvals/${item.id}/decide`, {
    as,
    body: { decision: "approve", note: "" },
  });
  expect(r.status).toBe(200);
  return r.data;
}

const suppliers: Record<string, string> = {};
let goodsPoId = "";
let servicePoId = "";
let overduePoId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-proc-complete-${Date.now()}` },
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

  await person(buyer, "admin");
  await person(buyer2, "admin");
  await person(staff, "requester", UNIT);
  await person(manager, "approver", UNIT);
  for (const p of [headProc, md, headFin, p1, p2]) {
    await person(p, "requester", p === headProc ? "afh" : "gileara");
  }
  await person(fin, "requester", "gileara", "finance");
  await db
    .prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl-pc', ?, ?, 'operational', '2020-01-01', 'test', 'now')")
    .bind(norm(staff), norm(manager))
    .run();
  await holds("head_procurement", "afh", headProc);
  await holds("head_finance", "afh", headFin);
  await holds("company_md", "gileara", md);

  // Set up approved suppliers:
  // a: current clearances (goods)
  // b: current clearances (goods)
  // c: expiring tax clearance (5 days from today) -> triggers quarterly report & reminder
  // d: services supplier
  const specs: Array<[string, string, string, string, string]> = [
    ["a", "Alpha Hardware Ltd", "TIN-PC-A", "alpha@supplier.test", plus(today, 180)],
    ["b", "Beta Office Mart", "TIN-PC-B", "beta@supplier.test", plus(today, 180)],
    ["c", "Crest Expiring Co", "TIN-PC-C", "crest@supplier.test", plus(today, 5)],
    ["d", "Delta IT Services", "TIN-PC-D", "delta@supplier.test", plus(today, 180)],
  ];
  for (const [key, name, tin, email, tccExpiry] of specs) {
    const r = await call("POST", "/api/procurement/suppliers", {
      as: buyer,
      body: {
        entityId: UNIT,
        name,
        tin,
        email,
        bankName: "GCB",
        bankAccountNumber: "1234567890",
        bankAccountName: name,
        categories: key === "d" ? ["services"] : ["goods"],
      },
    });
    expect(r.status).toBe(201);
    suppliers[key] = r.data.id;

    const v = await call("PUT", `/api/procurement/suppliers/${suppliers[key]}/vetting`, {
      as: buyer,
      body: {
        categories: key === "d" ? ["services"] : ["goods"],
        relatedParties: "None",
        checks: {
          registration: { ref: `REG-${key}`, expiresOn: "" },
          bank: { ref: "Bank letter", expiresOn: "" },
          tax_clearance: { ref: `TCC-${key}`, expiresOn: tccExpiry },
        },
      },
    });
    expect(v.status).toBe(200);
    expect((await call("POST", `/api/procurement/suppliers/${suppliers[key]}/confirm-bank`, { as: buyer2 })).status).toBe(200);
    expect(
      (await call("POST", `/api/procurement/suppliers/${suppliers[key]}/status`, { as: buyer, body: { status: "approved" } })).status,
    ).toBe(200);
  }

  // 1) Create an approved competed RFQ PO for Goods (estimate 30,000, awarded 27,000 -> savings 3,000)
  //    PO creator will be `buyer` (or the event creator), so `staff` can receive and `buyer` is blocked by SoD.
  const req1 = await call("POST", "/api/procurement/requisitions", {
    as: staff,
    body: {
      entityId: UNIT,
      category: "goods",
      title: "Workstations and monitors",
      justification: "New engineering hires",
      lines: [
        { description: "Workstation", qty: "2", unitPrice: "10000" },
        { description: "27-inch Monitor", qty: "5", unitPrice: "2000" },
      ],
      neededBy: plus(today, 20),
      submit: true,
    },
  });
  expect(req1.status).toBe(201);
  await approve(manager, "requisition", req1.data.id);

  const ev1 = await call("POST", "/api/procurement/events", {
    as: buyer,
    body: {
      entityId: UNIT,
      requisitionId: req1.data.id,
      method: "rfq",
      category: "goods",
      title: "Workstations and monitors RFQ",
      invited: [suppliers.a, suppliers.b, suppliers.c],
      panel: [p1, p2],
      closesOn: plus(today, 7),
    },
  });
  expect(ev1.status).toBe(201);
  await call("POST", `/api/procurement/events/${ev1.data.id}/open`, { as: buyer });
  for (const [k, amt] of [
    ["a", "27000"],
    ["b", "28500"],
    ["c", "29000"],
  ]) {
    expect((await call("POST", `/api/procurement/events/${ev1.data.id}/bids`, { as: buyer, body: { supplierId: suppliers[k], amount: amt, receivedOn: today } })).status).toBe(200);
  }
  const closed1 = await call("POST", `/api/procurement/events/${ev1.data.id}/close`, { as: buyer });
  for (const p of [p1, p2]) {
    expect((await call("POST", `/api/procurement/events/${ev1.data.id}/declare`, { as: p, body: { conflict: false } })).status).toBe(200);
  }
  const bidA = closed1.data.bids.find((b: any) => b.supplierId === suppliers.a);
  const rec1 = await call("POST", `/api/procurement/events/${ev1.data.id}/recommend`, {
    as: buyer,
    body: { bidId: bidA.id, reason: "Lowest responsive quote with valid clearances" },
  });
  expect(rec1.status).toBe(200);
  await approve(headProc, "award", ev1.data.id);
  await approve(md, "award", ev1.data.id);
  const awarded1 = (await call("GET", `/api/procurement/events/${ev1.data.id}`, { as: buyer })).data;
  expect(awarded1.status).toBe("awarded");
  goodsPoId = awarded1.orderId;

  // Give the goods PO two explicit lines totalling 27,000.00 (2700000 pesewas) so per-line partial receipt can be tested cleanly
  const po1Row = await db.prepare("SELECT data FROM purchase_orders WHERE id = ?").bind(goodsPoId).first<{ data: string }>();
  const po1Data = JSON.parse(po1Row!.data);
  po1Data.lines = [
    { description: "Workstation", qty: "2", unitPrice: "10000.00" },
    { description: "27-inch Monitor", qty: "7", unitPrice: "1000.00" },
  ];
  await db.prepare("UPDATE purchase_orders SET data = ?, total_pesewas = 2700000 WHERE id = ?").bind(JSON.stringify(po1Data), goodsPoId).run();

  // 2) Create an approved Direct Purchase PO for Services (GHS 12,000) -> used for service completion certificate + quarterly direct purchase report
  const ev2 = await call("POST", "/api/procurement/events", {
    as: buyer,
    body: {
      entityId: UNIT,
      method: "direct",
      category: "services",
      title: "Annual security audit",
      invited: [suppliers.d],
      amount: "12000",
      directGround: "specialist",
      directEvidence: "Accredited security auditor with prior system familiarity",
    },
  });
  expect(ev2.status).toBe(201);
  await call("POST", `/api/procurement/events/${ev2.data.id}/open`, { as: buyer });
  await call("POST", `/api/procurement/events/${ev2.data.id}/bids`, {
    as: buyer,
    body: { supplierId: suppliers.d, amount: "12000", receivedOn: today },
  });
  const closed2 = (await call("POST", `/api/procurement/events/${ev2.data.id}/close`, { as: buyer })).data;
  await call("POST", `/api/procurement/events/${ev2.data.id}/recommend`, {
    as: buyer,
    body: { bidId: closed2.bids[0].id, reason: "Approved specialist direct purchase" },
  });
  await approve(headProc, "award", ev2.data.id);
  await approve(md, "award", ev2.data.id);
  const awarded2 = (await call("GET", `/api/procurement/events/${ev2.data.id}`, { as: buyer })).data;
  expect(awarded2.status).toBe("awarded");
  servicePoId = awarded2.orderId;

  // 3) Create a framework that is expiring soon AND >=80% used (via call-off) + mark its PO overdue
  const fw = await call("POST", "/api/procurement/frameworks", {
    as: buyer,
    body: {
      entityId: UNIT,
      supplierId: suppliers.b,
      category: "goods",
      title: "Office Consumables FA",
      startsOn: plus(today, -300),
      endsOn: plus(today, 20), // within 60-day warn window
      perOrder: "5000",
      ceiling: "10000",
    },
  });
  expect(fw.status).toBe(201);
  const co1 = await call("POST", "/api/procurement/events", {
    as: buyer,
    body: {
      entityId: UNIT,
      method: "call_off",
      category: "goods",
      title: "Toner batch 1",
      frameworkId: fw.data.id,
      amount: "4500",
    },
  });
  expect(co1.status).toBe(201);
  const co2 = await call("POST", "/api/procurement/events", {
    as: buyer,
    body: {
      entityId: UNIT,
      method: "call_off",
      category: "goods",
      title: "Toner batch 2",
      frameworkId: fw.data.id,
      amount: "4000", // 8,500 / 10,000 = 85%
    },
  });
  expect(co2.status).toBe(201);
  overduePoId = co2.data.orderId;

  // Backdate neededBy on overduePoId so it triggers overdue delivery in report + reminders
  const overdueRow = await db.prepare("SELECT data FROM purchase_orders WHERE id = ?").bind(overduePoId).first<{ data: string }>();
  const overdueData = JSON.parse(overdueRow!.data);
  overdueData.neededBy = plus(today, -5);
  await db.prepare("UPDATE purchase_orders SET data = ? WHERE id = ?").bind(JSON.stringify(overdueData), overduePoId).run();
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("Step 2: PO receipts, service completion certificates, and SoD", () => {
  let partialReceiptId = "";

  it("blocks the PO creator from recording a receipt (strict SoD 403)", async () => {
    const r = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: buyer,
      body: {
        kind: "goods",
        receivedOn: today,
        lines: [{ poLineIndex: 0, qtyReceived: 1 }],
      },
    });
    expect(r.status).toBe(403);
    expect(r.data.error).toContain("Segregation of duties");
  });

  it("requires a rejection reason when qtyRejected > 0", async () => {
    const bad = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: staff,
      body: {
        kind: "goods",
        receivedOn: today,
        lines: [{ poLineIndex: 0, qtyReceived: 1, qtyRejected: 1 }],
      },
    });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toContain("reason");
  });

  it("records a partial per-line goods receipt with rejected qty and reason", async () => {
    const r = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: staff,
      body: {
        kind: "goods",
        receivedOn: today,
        deliveryNoteNo: "DN-1001",
        notes: "First shipment; one monitor cracked in transit",
        lines: [
          { poLineIndex: 0, qtyReceived: 1, qtyRejected: 0 },
          { poLineIndex: 1, qtyReceived: 5, qtyRejected: 1, rejectReason: "Cracked screen on arrival" },
        ],
      },
    });
    expect(r.status).toBe(201);
    expect(r.data.receiptNo).toMatch(/^GRN-GTC-/);
    expect(r.data.kind).toBe("goods");
    expect(r.data.status).toBe("posted");
    // 1 * 10,000 + 5 * 1,000 = 15,000.00 (1,500,000 pesewas)
    expect(r.data.totalPesewas).toBe(1500000);
    expect(r.data.total).toBe("15000.00");
    expect(r.data.lines).toHaveLength(2);
    expect(r.data.lines[1]).toMatchObject({
      poLineIndex: 1,
      qtyReceived: 5,
      qtyRejected: 1,
      rejectReason: "Cracked screen on arrival",
    });
    partialReceiptId = r.data.id;

    const list = await call("GET", `/api/procurement/orders/${goodsPoId}/receipts`, { as: staff });
    expect(list.status).toBe(200);
    expect(list.data).toMatchObject({
      poId: goodsPoId,
      poTotalPesewas: 2700000,
      receivedTotalPesewas: 1500000,
    });
    expect(list.data.receipts).toHaveLength(1);
  });

  it("voids a receipt and excludes it from posted received totals", async () => {
    const v = await call("POST", `/api/procurement/receipts/${partialReceiptId}/void`, { as: staff });
    expect(v.status).toBe(200);
    expect(v.data.status).toBe("void");

    // Voiding again fails with 409
    expect((await call("POST", `/api/procurement/receipts/${partialReceiptId}/void`, { as: staff })).status).toBe(409);

    const list = await call("GET", `/api/procurement/orders/${goodsPoId}/receipts`, { as: staff });
    expect(list.data.receivedTotalPesewas).toBe(0);
  });

  it("blocks arbitrary staff from recording a receipt (403)", async () => {
    const r = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: p1,
      body: {
        kind: "goods",
        receivedOn: today,
        lines: [{ poLineIndex: 0, qtyReceived: 1 }],
      },
    });
    expect(r.status).toBe(403);
  });

  it("records a service completion certificate (kind: 'service') with SCC number", async () => {
    const scc = await call("POST", `/api/procurement/orders/${servicePoId}/receipts`, {
      as: buyer2,
      body: {
        kind: "service",
        receivedOn: today,
        notes: "Final security audit report delivered and signed off",
        lines: [{ poLineIndex: 0, qtyReceived: 1 }],
      },
    });
    expect(scc.status).toBe(201);
    expect(scc.data.receiptNo).toMatch(/^SCC-GTC-/);
    expect(scc.data.kind).toBe("service");
    expect(scc.data.status).toBe("posted");
    expect(scc.data.totalPesewas).toBe(1200000);
  });
});

describe("Step 2: Three-way match and payment request gate", () => {
  it("blocks payment request when no posted receipt exists", async () => {
    const m = await call("GET", `/api/procurement/orders/${goodsPoId}/three-way-match`, { as: fin });
    expect(m.status).toBe(200);
    expect(m.data).toMatchObject({
      matched: false,
      poTotal: 2700000,
      receivedTotal: 0,
      receiptCount: 0,
      // min(2% of 27,000 = 540, GHS 500) = GHS 500 = 50000 pesewas
      tolerancePesewas: 50000,
    });

    const reqPay = await call("POST", `/api/purchase-orders/${goodsPoId}/request`, {
      as: fin,
      headers: { "X-Unit": UNIT },
    });
    expect(reqPay.status).toBe(409);
    expect(reqPay.data.error).toContain("Three-way match failed");
  });

  it("blocks payment request when variance exceeds min(2%, GHS 500), and succeeds when matched within tolerance", async () => {
    // Receive only 1 workstation + 7 monitors = GHS 17,000 (variance GHS 10,000 > GHS 500)
    const r1 = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: staff,
      body: {
        kind: "goods",
        receivedOn: today,
        lines: [
          { poLineIndex: 0, qtyReceived: 1 },
          { poLineIndex: 1, qtyReceived: 7 },
        ],
      },
    });
    expect(r1.status).toBe(201);

    const mShort = await call("GET", `/api/procurement/orders/${goodsPoId}/three-way-match`, { as: fin });
    expect(mShort.status).toBe(200);
    expect(mShort.data.matched).toBe(false);
    expect(mShort.data.variancePesewas).toBe(1000000);

    const blocked = await call("POST", `/api/purchase-orders/${goodsPoId}/request`, {
      as: fin,
      headers: { "X-Unit": UNIT },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.data.error).toContain("Three-way match failed");

    // Receive remaining 1 workstation -> total received GHS 27,000 (exact match)
    const r2 = await call("POST", `/api/procurement/orders/${goodsPoId}/receipts`, {
      as: staff,
      body: {
        kind: "goods",
        receivedOn: today,
        lines: [{ poLineIndex: 0, qtyReceived: 1 }],
      },
    });
    expect(r2.status).toBe(201);

    // Check explicit invoiceAmount within tolerance (+400 GHS <= 500 GHS cap) vs over tolerance (+600 GHS > 500 GHS cap)
    const mWithin = await call("GET", `/api/procurement/orders/${goodsPoId}/three-way-match?invoiceAmount=27400`, { as: fin });
    expect(mWithin.status).toBe(200);
    expect(mWithin.data.matched).toBe(true);
    expect(mWithin.data.variancePesewas).toBe(40000);

    const mOver = await call("GET", `/api/procurement/orders/${goodsPoId}/three-way-match?invoiceAmount=27600`, { as: fin });
    expect(mOver.status).toBe(200);
    expect(mOver.data.matched).toBe(false);
    expect(mOver.data.variancePesewas).toBe(60000);

    // Now requestFromOrder succeeds!
    const ok = await call("POST", `/api/purchase-orders/${goodsPoId}/request`, {
      as: fin,
      headers: { "X-Unit": UNIT },
    });
    expect(ok.status).toBe(201);
    expect(ok.data.requestId).toBeTruthy();
    expect(ok.data.order.requests).toHaveLength(1);
  });
});

describe("Step 2: Supplier ratings", () => {
  it("refuses rating before any receipt, blocks arbitrary staff, then records ratings and updates supplier vetting average", async () => {
    // Arbitrary staff (not requester/team/storekeeper/admin) -> 403
    const unauth = await call("POST", `/api/procurement/orders/${goodsPoId}/ratings`, {
      as: p1,
      body: { quality: 5, timeliness: 5, service: 5 },
    });
    expect(unauth.status).toBe(403);

    // overduePoId has no receipt yet -> 409
    const early = await call("POST", `/api/procurement/orders/${overduePoId}/ratings`, {
      as: buyer2,
      body: { quality: 4, timeliness: 2, service: 4, comment: "Not delivered yet" },
    });
    expect(early.status).toBe(409);

    // Staff (linked requisition requester) rates goodsPoId: (5 + 4 + 3) / 3 = 4.0
    const r1 = await call("POST", `/api/procurement/orders/${goodsPoId}/ratings`, {
      as: staff,
      body: { quality: 5, timeliness: 4, service: 3, comment: "Good hardware, slight delay on monitor replacement" },
    });
    expect(r1.status).toBe(201);
    expect(r1.data).toMatchObject({ quality: 5, timeliness: 4, service: 3, average: 4 });

    // Duplicate rating by same user on same PO -> 409
    expect(
      (await call("POST", `/api/procurement/orders/${goodsPoId}/ratings`, { as: staff, body: { quality: 5, timeliness: 5, service: 5 } })).status,
    ).toBe(409);

    // Procurement team (buyer2) rates goodsPoId: (5 + 5 + 5) / 3 = 5.0 -> overall average = 4.5
    const r2 = await call("POST", `/api/procurement/orders/${goodsPoId}/ratings`, {
      as: buyer2,
      body: { quality: 5, timeliness: 5, service: 5, comment: "Smooth handover" },
    });
    expect(r2.status).toBe(201);

    const byOrder = await call("GET", `/api/procurement/orders/${goodsPoId}/ratings`, { as: buyer });
    expect(byOrder.status).toBe(200);
    expect(byOrder.data).toMatchObject({ supplierId: suppliers.a, count: 2, average: 4.5 });
    expect(byOrder.data.ratings).toHaveLength(2);

    const bySupplier = await call("GET", `/api/procurement/suppliers/${suppliers.a}/ratings`, { as: buyer });
    expect(bySupplier.status).toBe(200);
    expect(bySupplier.data).toMatchObject({ supplierId: suppliers.a, count: 2, average: 4.5 });

    // Verify proc_vetting rating average was updated on the supplier list
    const supList = await call("GET", `/api/procurement/suppliers?entityId=${UNIT}`, { as: buyer });
    const supA = supList.data.suppliers.find((s: any) => s.id === suppliers.a);
    expect(supA).toMatchObject({ rating: 4.5, ratingCount: 2 });
  });
});

describe("Step 3: Quarterly procurement report, CSV export, and idempotent reminders", () => {
  it("produces the quarterly JSON report with spend, direct purchases, savings, ratings, frameworks, clearances, and overdue POs", async () => {
    const r = await call("GET", `/api/procurement/reports/quarterly?entityId=${UNIT}`, { as: buyer });
    expect(r.status).toBe(200);
    expect(r.data.totals.awardedCount).toBeGreaterThanOrEqual(4); // RFQ + direct + 2 call-offs
    expect(r.data.totals.directCount).toBeGreaterThanOrEqual(1);
    expect(r.data.totals.savingsPesewas).toBe(300000); // 30,000 est - 27,000 award
    expect(r.data.spendByMethod.find((m: any) => m.method === "rfq").totalPesewas).toBe(2700000);
    expect(r.data.spendByMethod.find((m: any) => m.method === "direct").totalPesewas).toBe(1200000);
    expect(r.data.directPurchases.some((d: any) => d.ground === "specialist" && d.amountPesewas === 1200000)).toBe(true);
    expect(r.data.supplierPerformance.some((s: any) => s.supplierId === suppliers.a && s.avgOverall === 4.5 && s.ratingCount === 2)).toBe(true);
    expect(r.data.expiringFrameworks.some((f: any) => f.usedPercent >= 80)).toBe(true);
    expect(r.data.expiringClearances.some((c: any) => c.supplierId === suppliers.c && c.check === "tax_clearance")).toBe(true);
    expect(r.data.overdueDeliveries.some((o: any) => o.poId === overduePoId && o.daysOverdue >= 5)).toBe(true);
  });

  it("exports the quarterly report as CSV", async () => {
    const r = await call("GET", `/api/procurement/reports/quarterly.csv?entityId=${UNIT}`, { as: buyer });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect(r.text).toContain("Centra Procurement Quarterly Report");
    expect(r.text).toContain("SPEND BY METHOD");
    expect(r.text).toContain("DIRECT PURCHASES");
    expect(r.text).toContain("SUPPLIER PERFORMANCE");
    expect(r.text).toContain("EXPIRING OR HIGH-USAGE FRAMEWORKS");
    expect(r.text).toContain("EXPIRING SUPPLIER CLEARANCES");
    expect(r.text).toContain("OVERDUE PO DELIVERIES");
  });

  it("rejects plain staff on quarterly reports and reminders, and keeps GET /reminders read-only", async () => {
    expect((await call("GET", `/api/procurement/reports/quarterly?entityId=${UNIT}`, { as: staff })).status).toBe(403);
    expect((await call("GET", `/api/procurement/reports/quarterly.csv?entityId=${UNIT}`, { as: staff })).status).toBe(403);
    expect((await call("GET", `/api/procurement/reminders?entityId=${UNIT}`, { as: staff })).status).toBe(403);
    expect((await call("POST", `/api/procurement/reminders/run?entityId=${UNIT}`, { as: staff })).status).toBe(403);

    // GET /reminders must be strictly read-only (no proc_reminder_log writes or notifications)
    const beforeLog = (await db.prepare("SELECT COUNT(*) AS n FROM proc_reminder_log").first<{ n: number }>())!.n;
    const beforeNotif = (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'procurement'").first<{ n: number }>())!.n;
    const preview = await call("GET", `/api/procurement/reminders?entityId=${UNIT}`, { as: buyer });
    expect(preview.status).toBe(200);
    expect(preview.data.sent).toBe(0);
    expect(preview.data.items.length).toBeGreaterThanOrEqual(4);
    const afterLog = (await db.prepare("SELECT COUNT(*) AS n FROM proc_reminder_log").first<{ n: number }>())!.n;
    const afterNotif = (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'procurement'").first<{ n: number }>())!.n;
    expect(afterLog).toBe(beforeLog);
    expect(afterNotif).toBe(beforeNotif);
  });

  it("runs procurement reminders idempotently without duplicating proc_reminder_log or notifications", async () => {
    const first = await call("POST", `/api/procurement/reminders/run?entityId=${UNIT}`, { as: buyer });
    expect(first.status).toBe(200);
    expect(first.data.sent).toBeGreaterThanOrEqual(4); // clearance_expiring, framework_expiring, framework_ceiling, overdue_delivery
    expect(first.data.skipped).toBe(0);
    expect(first.data.byKind.clearance_expiring).toBeGreaterThanOrEqual(1);
    expect(first.data.byKind.framework_expiring).toBeGreaterThanOrEqual(1);
    expect(first.data.byKind.framework_ceiling).toBeGreaterThanOrEqual(1);
    expect(first.data.byKind.overdue_delivery).toBeGreaterThanOrEqual(1);

    const logCount1 = (await db.prepare("SELECT COUNT(*) AS n FROM proc_reminder_log").first<{ n: number }>())!.n;
    const notifCount1 = (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'procurement'").first<{ n: number }>())!.n;
    expect(logCount1).toBe(first.data.sent);

    // Second run in the same period must skip every previously sent reminder and not duplicate logs or notifications
    const second = await call("POST", `/api/procurement/reminders/run?entityId=${UNIT}`, { as: buyer });
    expect(second.status).toBe(200);
    expect(second.data.sent).toBe(0);
    expect(second.data.skipped).toBe(first.data.sent);

    const logCount2 = (await db.prepare("SELECT COUNT(*) AS n FROM proc_reminder_log").first<{ n: number }>())!.n;
    const notifCount2 = (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'procurement'").first<{ n: number }>())!.n;
    expect(logCount2).toBe(logCount1);
    expect(notifCount2).toBe(notifCount1);
  });
});

describe("Step 4: Supplier self-service portal", () => {
  let portalEventId = "";
  let inviteBToken = "";
  let inviteCId = "";
  let inviteCToken = "";

  it("creates an open RFQ, records a competing bid, and issues portal invites", async () => {
    const ev = await call("POST", "/api/procurement/events", {
      as: buyer,
      body: {
        entityId: UNIT,
        method: "rfq",
        category: "goods",
        title: "Conference room AV kit",
        scope: "4K projector, wireless mic set, and ceiling speakers",
        amount: "19000",
        invited: [suppliers.a, suppliers.b, suppliers.c],
        closesOn: plus(today, 10),
      },
    });
    expect(ev.status).toBe(201);
    portalEventId = ev.data.id;
    expect((await call("POST", `/api/procurement/events/${portalEventId}/open`, { as: buyer })).status).toBe(200);

    // Supplier A submits a competing bid via Procurement; must NEVER be leaked to Supplier B's portal view
    expect(
      (
        await call("POST", `/api/procurement/events/${portalEventId}/bids`, {
          as: buyer,
          body: { supplierId: suppliers.a, amount: "19750", receivedOn: today, reference: "SECRET-REF-A" },
        })
      ).status,
    ).toBe(200);

    const invB = await call("POST", `/api/procurement/events/${portalEventId}/portal-invites`, {
      as: buyer,
      body: { supplierId: suppliers.b, expiresInDays: 10, sendEmail: false },
    });
    expect(invB.status).toBe(201);
    expect(invB.data.status).toBe("pending");
    expect(invB.data.portalUrl).toBe(`https://centra.example.test/next/portal/${invB.data.token}`);
    inviteBToken = invB.data.token;

    const invC = await call("POST", `/api/procurement/events/${portalEventId}/portal-invites`, {
      as: buyer,
      body: { supplierId: suppliers.c, expiresInDays: 10, sendEmail: false },
    });
    expect(invC.status).toBe(201);
    inviteCId = invC.data.id;
    inviteCToken = invC.data.token;

    const list = await call("GET", `/api/procurement/events/${portalEventId}/portal-invites`, { as: buyer });
    expect(list.status).toBe(200);
    expect(list.data.invites).toHaveLength(2);
  });

  it("allows unauthenticated GET /api/supplier-portal/:token without exposing other bidders or prices", async () => {
    const res = await call("GET", `/api/supplier-portal/${inviteBToken}`);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      status: "pending",
      expired: false,
      submitted: false,
      revoked: false,
      supplierName: "Beta Office Mart",
      title: "Conference room AV kit",
      submittedQuote: null,
    });
    const raw = JSON.stringify(res.data);
    expect(raw).not.toContain("Alpha Hardware Ltd");
    expect(raw).not.toContain("19750");
    expect(raw).not.toContain("SECRET-REF-A");

    // Unknown token returns 404
    expect((await call("GET", "/api/supplier-portal/invalid-unknown-token-123456")).status).toBe(404);
  });

  it("accepts public quote submission into proc_bids, marks invite submitted, and blocks re-submission", async () => {
    const sub = await call("POST", `/api/supplier-portal/${inviteBToken}`, {
      body: {
        amount: "18400",
        reference: "BETA-AV-2026",
        notes: "Includes installation and 2-year warranty",
        contactName: "Kofi Boateng",
        contactEmail: "kofi@beta.test",
      },
    });
    expect(sub.status).toBe(201);
    expect(sub.data).toMatchObject({
      status: "submitted",
      submitted: true,
      submittedQuote: {
        amount: "18400.00",
        reference: "BETA-AV-2026",
      },
    });
    expect(sub.data.submittedAt).toBeTruthy();

    // Verify proc_bids row was inserted and linked to proc_portal_invites
    const bidRow = await db
      .prepare("SELECT id, amount_pesewas, reference, notes FROM proc_bids WHERE event_id = ? AND supplier_id = ?")
      .bind(portalEventId, suppliers.b)
      .first<{ id: string; amount_pesewas: number; reference: string; notes: string }>();
    expect(bidRow).toMatchObject({ amount_pesewas: 1840000, reference: "BETA-AV-2026" });
    expect(bidRow!.notes).toContain("Kofi Boateng");

    const invRow = await db
      .prepare("SELECT token, status, bid_id, submitted_at FROM proc_portal_invites WHERE event_id = ? AND supplier_id = ?")
      .bind(portalEventId, suppliers.b)
      .first<{ token: string; status: string; bid_id: string; submitted_at: string }>();
    expect(invRow).toMatchObject({ status: "submitted", bid_id: bidRow!.id });
    expect(invRow!.submitted_at).toBeTruthy();
    // Stored token must be SHA-256 hash, never plaintext
    expect(invRow!.token).not.toBe(inviteBToken);
    expect(invRow!.token).toMatch(/^[a-f0-9]{64}$/);

    // Re-submission on already-submitted token is rejected with 409
    const dup = await call("POST", `/api/supplier-portal/${inviteBToken}`, {
      body: { amount: "17000", reference: "BETA-RETRY" },
    });
    expect(dup.status).toBe(409);
  });

  it("revokes an invite and blocks subsequent public submission", async () => {
    const rev = await call("POST", `/api/procurement/portal-invites/${inviteCId}/revoke`, { as: buyer });
    expect(rev.status).toBe(200);
    expect(rev.data.status).toBe("revoked");

    const view = await call("GET", `/api/supplier-portal/${inviteCToken}`);
    expect(view.status).toBe(200);
    expect(view.data).toMatchObject({ status: "revoked", revoked: true });

    const blocked = await call("POST", `/api/supplier-portal/${inviteCToken}`, {
      body: { amount: "16000", reference: "CREST-LATE" },
    });
    expect(blocked.status).toBe(410);
  });

  it("enforces the Procurement module gate when Procurement is switched off for a company", async () => {
    await db
      .prepare("INSERT INTO entity_modules (entity_id, module, enabled, updated_by, updated_at) VALUES ('gileara', 'procurement', 0, 'test', 'now') ON CONFLICT (entity_id, module) DO UPDATE SET enabled = 0")
      .run();
    const blocked = await call("GET", `/api/procurement/events?entityId=${UNIT}`, { as: buyer });
    expect(blocked.status).toBe(403);
    expect(blocked.data.error).toMatch(/switched off/i);
    await db.prepare("DELETE FROM entity_modules WHERE entity_id = 'gileara' AND module = 'procurement'").run();
  });
});

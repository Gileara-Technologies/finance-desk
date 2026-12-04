// Centra Procurement 0.18 (docs/PROCUREMENT-0.18-PLAN.md): the policy, supplier vetting,
// requisitions on their chain, RFQ, RFP, direct purchases, frameworks and call-offs, and awards
// that raise purchase orders.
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

async function call(method: string, path: string, opts: { as?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: res.status, data };
}
const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function person(email: string, procRole: string, unit = "gileara", finance = "staff") {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(norm(email), unit, finance).run();
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'procurement', ?, 'test', 'now')").bind(norm(email), unit, procRole).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}
async function holds(kind: string, entity: string, email: string) {
  const office = `${kind}-${entity}`;
  await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES (?, ?, ?, ?, 1)").bind(office, kind, kind, entity).run();
  await db.prepare("DELETE FROM office_holders WHERE office_id IN (SELECT id FROM offices WHERE kind = ? AND entity_id = ?)").bind(kind, entity).run();
  const ids = (await db.prepare("SELECT id FROM offices WHERE kind = ? AND entity_id = ?").bind(kind, entity).all<{ id: string }>()).results;
  for (const o of ids) await db.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES (?, ?, ?, '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), o.id, norm(email)).run();
}
const today = new Date().toISOString().slice(0, 10);
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Approve the one request waiting for this person. */
async function approve(as: string, kind: string, recordId: string) {
  const list = (await call("GET", "/api/procurement/approvals", { as })).data;
  const item = list.waiting.find((a: any) => a.kind === kind && a.recordId === recordId);
  expect(item, `${as} should have ${kind} ${recordId} waiting`).toBeTruthy();
  const r = await call("POST", `/api/procurement/approvals/${item.id}/decide`, { as, body: { decision: "approve", note: "" } });
  expect(r.status).toBe(200);
  return r.data;
}

const suppliers: Record<string, string> = {};

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-proc-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(buyer, "admin");
  await person(buyer2, "admin");
  await person(staff, "requester", UNIT);
  await person(manager, "approver", UNIT);
  for (const p of [headProc, md, headFin, p1, p2]) await person(p, "requester", p === headProc ? "afh" : "gileara");
  await person(fin, "requester", "gileara", "finance");
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl-p', ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(norm(staff), norm(manager)).run();
  await holds("head_procurement", "afh", headProc);
  await holds("head_finance", "afh", headFin);
  await holds("company_md", "gileara", md);
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("the procurement policy", () => {
  it("starts from Centra's defaults, and only the Procurement team changes it", async () => {
    const v = await call("GET", "/api/procurement/policy?entityId=gileara", { as: staff });
    expect(v.status).toBe(200);
    expect(v.data).toMatchObject({ entityId: "gileara", source: "default", canEdit: false, policy: { bands: { micro: "2000.00", small: "20000.00", medium: "200000.00" }, rfp: { quality: 70, cost: 30 } } });
    expect((await call("PUT", "/api/procurement/policy/gileara", { as: staff, body: v.data.policy })).status).toBe(403);
    const bad = await call("PUT", "/api/procurement/policy/gileara", { as: buyer, body: { ...v.data.policy, rfp: { quality: 60, cost: 30, passMark: 70 } } });
    expect(bad.status).toBe(400);
    const ok = await call("PUT", "/api/procurement/policy/gileara", { as: buyer, body: { ...v.data.policy, giftLimit: "400" } });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ source: "company", canEdit: true, policy: { giftLimit: "400" } });
  });
});

describe("supplier vetting", () => {
  it("adds suppliers as prospective; approval needs the checks and a second person's bank confirmation", async () => {
    for (const [key, name, tin] of [["a", "Accra Office Supplies", "C0001112223"], ["b", "Bright Stationers", "C0001112224"], ["c", "Coastal Traders", "C0001112225"], ["d", "Delta Consulting", "C0001112226"]]) {
      const r = await call("POST", "/api/procurement/suppliers", { as: buyer, body: { entityId: UNIT, name, tin, bankName: "GCB", bankAccountNumber: "1234567890", bankAccountName: name, categories: key === "d" ? ["services"] : ["goods"] } });
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ status: "prospective", hasBank: true, whtCode: key === "d" ? "services" : "goods" });
      suppliers[key] = r.data.id;
    }
    expect((await call("POST", "/api/procurement/suppliers", { as: staff, body: { entityId: UNIT, name: "Nope Ltd", categories: ["goods"] } })).status).toBe(403);
    const early = await call("POST", `/api/procurement/suppliers/${suppliers.a}/status`, { as: buyer, body: { status: "approved" } });
    expect(early.status).toBe(409);
    expect(early.data.error).toContain("Business registration");
    expect(early.data.error).toContain("second person");
  });

  it("records the checks, refuses the same person confirming the bank, and approves", async () => {
    for (const key of ["a", "b", "c", "d"]) {
      const checks: Record<string, unknown> = { registration: { ref: `CS-${key}`, expiresOn: "" }, bank: { ref: "Bank letter", expiresOn: "" }, tax_clearance: { ref: `TCC-${key}`, expiresOn: key === "c" ? plus(today, -3) : plus(today, 200) } };
      const v = await call("PUT", `/api/procurement/suppliers/${suppliers[key]}/vetting`, { as: buyer, body: { categories: key === "d" ? ["services"] : ["goods"], relatedParties: "None", checks } });
      expect(v.status).toBe(200);
      expect((await call("POST", `/api/procurement/suppliers/${suppliers[key]}/confirm-bank`, { as: buyer })).status).toBe(403);
      const c = await call("POST", `/api/procurement/suppliers/${suppliers[key]}/confirm-bank`, { as: buyer2 });
      expect(c.data.bankConfirmedBy).toBe(buyer2);
      const ok = await call("POST", `/api/procurement/suppliers/${suppliers[key]}/status`, { as: buyer, body: { status: "approved" } });
      expect(ok.status).toBe(200);
      expect(ok.data.missing).toEqual([]);
    }
    const list = (await call("GET", `/api/procurement/suppliers?entityId=${UNIT}`, { as: buyer })).data;
    expect(list.canVet).toBe(true);
    expect(list.suppliers.find((s: any) => s.id === suppliers.c).expiring[0]).toMatchObject({ check: "tax_clearance", lapsed: true });
  });
});

let rfqReq = "";
let rfqEvent = "";

describe("a requisition and an RFQ, through to the purchase order", () => {
  it("suggests the method from the value and refuses petty cash above the micro band", async () => {
    const body = { entityId: UNIT, category: "goods", title: "Laptops for the design team", justification: "Three designers start in January", lines: [{ description: "Laptop, 16GB", qty: "3", unitPrice: "10000" }], neededBy: plus(today, 30) };
    expect((await call("POST", "/api/procurement/requisitions", { as: staff, body: { ...body, method: "petty" } })).status).toBe(400);
    const r = await call("POST", "/api/procurement/requisitions", { as: staff, body: { ...body, submit: true } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: "pending", estimate: "30000.00", band: "medium", method: "rfq", suggestedMethod: "rfq" });
    expect(r.data.number).toMatch(/^PR-GTC-\d{4}-001$/);
    expect(r.data.flow.chainTitle).toBe("Requisition up to GHS 50,000");
    rfqReq = r.data.id;
  });

  it("the line manager approves it, and it goes to the Procurement team", async () => {
    await approve(manager, "requisition", rfqReq);
    const r = (await call("GET", `/api/procurement/requisitions/${rfqReq}`, { as: buyer })).data;
    expect(r).toMatchObject({ status: "approved", can: { source: true } });
    expect((await call("GET", `/api/procurement/requisitions/${rfqReq}`, { as: p1 })).status).toBe(404);
  });

  it("runs the RFQ: the policy's minimum quotes and panel, bids, declarations", async () => {
    const short = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, requisitionId: rfqReq, method: "rfq", category: "goods", title: "Laptops", invited: [suppliers.a, suppliers.b], panel: [p1, p2] } });
    expect(short.status).toBe(201);
    rfqEvent = short.data.id;
    expect(short.data).toMatchObject({ status: "draft", minQuotes: 3, panelSize: 2 });
    expect(short.data.number).toMatch(/^RFQ-GTC-/);
    expect((await call("POST", `/api/procurement/events/${rfqEvent}/open`, { as: buyer })).status).toBe(409);
    const edited = await call("PUT", `/api/procurement/events/${rfqEvent}`, { as: buyer, body: { entityId: UNIT, method: "rfq", category: "goods", title: "Laptops", invited: [suppliers.a, suppliers.b, suppliers.c], panel: [p1, p2], closesOn: plus(today, 7) } });
    expect(edited.status).toBe(200);
    expect((await call("POST", `/api/procurement/events/${rfqEvent}/open`, { as: buyer })).data.status).toBe("open");
    for (const [key, amount] of [["a", "29500"], ["b", "27000"], ["c", "26000"]]) {
      const b = await call("POST", `/api/procurement/events/${rfqEvent}/bids`, { as: buyer, body: { supplierId: suppliers[key], amount, receivedOn: today } });
      expect(b.status).toBe(200);
    }
    expect((await call("POST", `/api/procurement/events/${rfqEvent}/bids`, { as: buyer, body: { supplierId: suppliers.d, amount: "1", receivedOn: today } })).status).toBe(409);
    const closed = await call("POST", `/api/procurement/events/${rfqEvent}/close`, { as: buyer });
    expect(closed.data.status).toBe("evaluation");
    expect(closed.data.bids.find((b: any) => b.supplierId === suppliers.c).rank).toBe(1);
    expect((await call("POST", `/api/procurement/events/${rfqEvent}/recommend`, { as: buyer, body: { bidId: closed.data.bids[0].id, reason: "Lowest price" } })).status).toBe(409);
    expect((await call("POST", `/api/procurement/events/${rfqEvent}/declare`, { as: staff, body: { conflict: false } })).status).toBe(403);
    for (const p of [p1, p2]) expect((await call("POST", `/api/procurement/events/${rfqEvent}/declare`, { as: p, body: { conflict: false } })).status).toBe(200);
  });

  it("refuses an award to a supplier whose tax clearance has lapsed", async () => {
    const e = (await call("GET", `/api/procurement/events/${rfqEvent}`, { as: buyer })).data;
    const c = e.bids.find((b: any) => b.supplierId === suppliers.c);
    const r = await call("POST", `/api/procurement/events/${rfqEvent}/recommend`, { as: buyer, body: { bidId: c.id, reason: "Lowest price" } });
    expect(r.status).toBe(409);
    expect(r.data.error).toContain("Tax Clearance Certificate expired");
  });

  it("recommends the next bid; the award chain is by value, and the buyer cannot approve it", async () => {
    const e = (await call("GET", `/api/procurement/events/${rfqEvent}`, { as: buyer })).data;
    const b = e.bids.find((x: any) => x.supplierId === suppliers.b);
    const short = await call("POST", `/api/procurement/events/${rfqEvent}/recommend`, { as: buyer, body: { bidId: b.id, reason: "Lowest" } });
    expect(short.status).toBe(400);
    const r = await call("POST", `/api/procurement/events/${rfqEvent}/recommend`, { as: buyer, body: { bidId: b.id, reason: "Lowest price from a supplier whose tax clearance is current" } });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ status: "pending", flow: { chainTitle: "Award up to GHS 200,000" }, recommendation: { amount: "27000.00", direct: false } });
    const list = (await call("GET", "/api/procurement/approvals", { as: buyer })).data;
    expect(list.waiting.length).toBe(0);
    await approve(headProc, "award", rfqEvent);
    await approve(md, "award", rfqEvent);
  });

  it("raises an approved purchase order linked to the event and the requisition", async () => {
    const e = (await call("GET", `/api/procurement/events/${rfqEvent}`, { as: buyer })).data;
    expect(e.status).toBe("awarded");
    expect(e.orderNumber).toMatch(/^PO-GTC-\d{4}-001$/);
    const po = await db.prepare("SELECT status, total_pesewas, supplier_id, requisition_id, event_id, approved_by FROM purchase_orders WHERE id = ?").bind(e.orderId).first<any>();
    expect(po).toMatchObject({ status: "approved", total_pesewas: 2700000, supplier_id: suppliers.b, requisition_id: rfqReq, event_id: rfqEvent, approved_by: md });
    expect((await call("GET", `/api/procurement/requisitions/${rfqReq}`, { as: staff })).data.status).toBe("ordered");
  });
});

describe("an RFP for services, scored on quality and cost", () => {
  let req = "";
  let ev = "";
  it("over GHS 50,000 the requisition needs Finance and the Company MD too", async () => {
    const r = await call("POST", "/api/procurement/requisitions", { as: staff, body: { entityId: UNIT, category: "services", title: "Brand strategy consultancy", justification: "New brand for 2027", lines: [{ description: "Consultancy", qty: "1", unitPrice: "80000" }], method: "rfp", submit: true } });
    expect(r.status).toBe(201);
    req = r.data.id;
    expect(r.data.flow.chainTitle).toBe("Requisition over GHS 50,000");
    await approve(manager, "requisition", req);
    await approve(fin, "requisition", req);
    await approve(md, "requisition", req);
  });

  it("hides prices from evaluators until scoring is done, and enforces the pass mark", async () => {
    const created = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, requisitionId: req, method: "rfp", category: "services", title: "Brand strategy", invited: [suppliers.a, suppliers.b, suppliers.d], panel: [p1, p2], closesOn: plus(today, 14) } });
    expect(created.status).toBe(201);
    ev = created.data.id;
    expect(created.data.weights).toEqual({ quality: 70, cost: 30, passMark: 70 });
    await call("POST", `/api/procurement/events/${ev}/open`, { as: buyer });
    for (const [key, amount] of [["a", "60000"], ["b", "75000"], ["d", "90000"]]) await call("POST", `/api/procurement/events/${ev}/bids`, { as: buyer, body: { supplierId: suppliers[key], amount, receivedOn: today } });
    await call("POST", `/api/procurement/events/${ev}/close`, { as: buyer });
    expect((await call("POST", `/api/procurement/events/${ev}/score`, { as: p1, body: { bidId: "x", score: 50 } })).status).toBe(409);
    for (const p of [p1, p2]) await call("POST", `/api/procurement/events/${ev}/declare`, { as: p, body: { conflict: false } });
    const seen = (await call("GET", `/api/procurement/events/${ev}`, { as: p1 })).data;
    expect(seen.bids.every((b: any) => b.amount === "")).toBe(true);
    const scores: Record<string, number> = { [suppliers.a]: 60, [suppliers.b]: 80, [suppliers.d]: 90 };
    for (const p of [p1, p2]) for (const b of seen.bids) expect((await call("POST", `/api/procurement/events/${ev}/score`, { as: p, body: { bidId: b.id, score: scores[b.supplierId] } })).status).toBe(200);
    const done = (await call("GET", `/api/procurement/events/${ev}`, { as: p1 })).data;
    const a = done.bids.find((b: any) => b.supplierId === suppliers.a);
    const b = done.bids.find((x: any) => x.supplierId === suppliers.b);
    const d = done.bids.find((x: any) => x.supplierId === suppliers.d);
    expect(a).toMatchObject({ amount: "60000.00", passed: false, total: null, rank: null });
    // b: 70% × 80 + 30% × 100 (lowest passing price) = 86; d: 70% × 90 + 30% × (75000 / 90000 × 100) = 88.
    expect(b).toMatchObject({ technical: 80, priceScore: 100, total: 86, rank: 2 });
    expect(d).toMatchObject({ technical: 90, total: 88, rank: 1 });
    expect((await call("POST", `/api/procurement/events/${ev}/recommend`, { as: buyer, body: { bidId: a.id, reason: "Cheapest overall by far, everyone agrees" } })).status).toBe(409);
    const r = await call("POST", `/api/procurement/events/${ev}/recommend`, { as: buyer, body: { bidId: d.id, reason: "Highest combined score" } });
    expect(r.status).toBe(200);
    // The scorers are kept off the chain.
    const people = r.data.flow.steps.flatMap((s: any) => s.groups.flatMap((g: any) => g.people));
    expect(people).not.toContain(p1);
    expect(r.data.flow.chainTitle).toBe("Award up to GHS 200,000");
  });
});

describe("a direct purchase, and frameworks with call-offs", () => {
  it("a direct purchase needs its ground and follows the direct chain", async () => {
    const bad = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, method: "direct", category: "services", title: "Licence renewal", invited: [suppliers.d], amount: "15000" } });
    expect(bad.status).toBe(400);
    const r = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, method: "direct", category: "services", title: "Licence renewal", invited: [suppliers.d], amount: "15000", directGround: "sole_source", directEvidence: "Only the vendor renews its own licence" } });
    expect(r.status).toBe(201);
    expect(r.data.number).toMatch(/^DP-GTC-/);
    const id = r.data.id;
    await call("POST", `/api/procurement/events/${id}/open`, { as: buyer });
    await call("POST", `/api/procurement/events/${id}/bids`, { as: buyer, body: { supplierId: suppliers.d, amount: "15000", receivedOn: today } });
    const e = (await call("POST", `/api/procurement/events/${id}/close`, { as: buyer })).data;
    const rec = await call("POST", `/api/procurement/events/${id}/recommend`, { as: buyer, body: { bidId: e.bids[0].id, reason: "Sole source renewal" } });
    expect(rec.data).toMatchObject({ flow: { chainTitle: "Direct award up to GHS 20,000" }, recommendation: { direct: true } });
    await approve(headProc, "award", id);
    await approve(md, "award", id);
    expect((await call("GET", `/api/procurement/events/${id}`, { as: buyer })).data.status).toBe("awarded");
  });

  let fw = "";
  it("records a framework, and call-offs draw on it within the per-order limit and the ceiling", async () => {
    expect((await call("POST", "/api/procurement/frameworks", { as: staff, body: { entityId: UNIT, supplierId: suppliers.a, category: "goods", title: "Stationery", startsOn: today, endsOn: plus(today, 365), perOrder: "5000", ceiling: "12000" } })).status).toBe(403);
    const f = await call("POST", "/api/procurement/frameworks", { as: buyer, body: { entityId: UNIT, supplierId: suppliers.a, category: "goods", title: "Stationery", startsOn: today, endsOn: plus(today, 365), perOrder: "5000", ceiling: "12000" } });
    expect(f.status).toBe(201);
    expect(f.data.number).toMatch(/^FA-GIL-/);
    fw = f.data.id;
    expect((await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, method: "call_off", category: "goods", title: "Paper", frameworkId: fw, amount: "6000" } })).status).toBe(409);
    for (const amount of ["5000", "5000"]) {
      const c = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, method: "call_off", category: "goods", title: "Paper and toner", frameworkId: fw, amount } });
      expect(c.status).toBe(201);
      expect(c.data).toMatchObject({ status: "awarded" });
      expect(c.data.orderNumber).toMatch(/^PO-GTC-/);
    }
    const over = await call("POST", "/api/procurement/events", { as: buyer, body: { entityId: UNIT, method: "call_off", category: "goods", title: "More paper", frameworkId: fw, amount: "3000" } });
    expect(over.status).toBe(409);
    expect(over.data.error).toContain("GHS 2,000.00 left");
    const list = (await call("GET", "/api/procurement/frameworks", { as: staff })).data;
    expect(list.frameworks.find((x: any) => x.id === fw)).toMatchObject({ used: "10000.00", remaining: "2000.00", callOffs: 2, live: true });
    expect(list.frameworks.find((x: any) => x.id === fw).warnings.join()).toContain("83% of the ceiling");
  });

  it("the home page counts what is waiting", async () => {
    const h = (await call("GET", "/api/procurement/home", { as: buyer })).data;
    expect(h.team).toBe(true);
    expect(h.counts.evaluating).toBeGreaterThanOrEqual(1);
    expect(Number(h.spend.awarded)).toBeGreaterThan(0);
    const mine = (await call("GET", "/api/procurement/home", { as: staff })).data;
    expect(mine.team).toBe(false);
    expect(mine.counts.myOpen).toBeGreaterThanOrEqual(1);
  });
});

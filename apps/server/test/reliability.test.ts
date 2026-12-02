// 0.16 reliability: problems reported from screens and the server, request limits, signed
// purchase order approvals, abandoned ticket drafts cleared, and the newest routes refusing
// people who should not reach them.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const unit = "gileara-marketing";
const boss = "boss.afh@gmail.com";
const fin = "rel.finance@gmail.com";
const staff = "rel.staff@gmail.com";
const approver = "rel.approver@gmail.com";
const outsider = "rel.outsider@gmail.com";
const unsigned = "rel.unsigned@gmail.com";

async function setUp(name: string, bindings: Record<string, string> = {}) {
  const mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-${name}-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test", ...bindings },
    outboundService: async () => new Response("blocked", { status: 599 }),
  });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  const tokens: Record<string, string> = {};
  const call = async (method: string, path: string, opts: { as?: string; unit?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers || {}) };
    if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
    if (opts.unit) headers["X-Unit"] = opts.unit;
    const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const text = await res.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* text */
    }
    return { status: res.status, data };
  };
  const person = async (email: string, entity: string, role: string, signed = true) => {
    const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
    await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email, email.split("@")[0]).run();
    await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
    if (signed) await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, SIGNATURE).run();
    tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
  };
  return { mf, db, call, person };
}

let t: Awaited<ReturnType<typeof setUp>>;

beforeAll(async () => {
  t = await setUp("reliability");
  await t.person(boss, "afh", "admin");
  await t.person(fin, "gileara", "finance");
  await t.person(staff, unit, "staff");
  await t.person(approver, unit, "approver");
  await t.person(outsider, "fortitier", "admin");
  await t.person(unsigned, unit, "approver", false);
}, 90_000);

afterAll(async () => {
  await t?.mf.dispose();
});

describe("problems reported", () => {
  it("keeps a screen error once, counts repeats, and only the top admin sees the list", async () => {
    const body = { message: "Cannot read properties of undefined (reading 'total')", detail: "at paint (index.js:120:5)", page: "/index.html#open", version: "0.16.0" };
    expect((await t.call("POST", "/api/errors", { as: staff, body })).status).toBe(202);
    await t.call("POST", "/api/errors", { as: approver, body: { ...body, page: "/index.html#other" } });
    expect((await t.call("POST", "/api/errors", { body })).status).toBe(401);
    expect((await t.call("GET", "/api/errors", { as: fin })).status).toBe(403);
    expect((await t.call("GET", "/api/errors", { as: outsider })).status).toBe(403);
    const list = (await t.call("GET", "/api/errors", { as: boss })).data;
    expect(list.open).toBe(1);
    expect(list.errors[0]).toMatchObject({ source: "screen", page: "/index.html", count: 2, version: "0.16.0", lastEmail: approver });
  });

  it("marks one dealt with; it opens again if it comes back", async () => {
    const list = (await t.call("GET", "/api/errors", { as: boss })).data;
    const id = list.errors[0].id;
    expect((await t.call("POST", `/api/errors/${id}/resolve`, { as: fin })).status).toBe(403);
    expect((await t.call("POST", `/api/errors/${id}/resolve`, { as: boss })).status).toBe(200);
    expect((await t.call("GET", "/api/errors", { as: boss })).data.open).toBe(0);
    expect((await t.call("GET", "/api/errors?show=all", { as: boss })).data.errors[0].resolvedAt).toBeTruthy();
    await t.call("POST", "/api/errors", { as: staff, body: { message: "Cannot read properties of undefined (reading 'total')", page: "/index.html", version: "0.16.0" } });
    const again = (await t.call("GET", "/api/errors", { as: boss })).data;
    expect(again.open).toBe(1);
    expect(again.errors[0].count).toBe(3);
  });

  it("refuses an empty report and stops a flood from one person", async () => {
    expect((await t.call("POST", "/api/errors", { as: fin, body: { message: "" } })).status).toBe(400);
    for (let i = 0; i < 25; i += 1) await t.call("POST", "/api/errors", { as: fin, body: { message: `Flood ${i} unique ${"x".repeat(i)}`, page: "/flood.html" } });
    const flood = (await t.call("GET", "/api/errors", { as: boss })).data.errors.filter((e: any) => e.page === "/flood.html");
    expect(flood.length).toBeLessThanOrEqual(20);
  });
});

describe("signed purchase orders", () => {
  it("approving needs a signature, which is kept and printed with the approver's name", async () => {
    const sup = await t.call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Office Mart", whtCode: "goods" } });
    const po = await t.call("POST", "/api/purchase-orders", { as: staff, unit, body: { supplierId: sup.data.id, lines: [{ description: "Chairs", qty: "2", unitPrice: "250" }] } });
    const refused = await t.call("POST", `/api/purchase-orders/${po.data.id}/approve`, { as: unsigned, unit });
    expect(refused.status).toBe(400);
    expect(refused.data.error).toMatch(/Sign to approve/);
    expect((await t.call("POST", `/api/purchase-orders/${po.data.id}/approve`, { as: unsigned, unit, body: { signature: SIGNATURE } })).status).toBe(200);
    const order = (await t.call("GET", `/api/purchase-orders/${po.data.id}`, { as: staff, unit })).data;
    expect(order).toMatchObject({ status: "approved", approvalSignature: SIGNATURE, approvedByName: "rel.unsigned" });
    // The list stays light: no signatures in it.
    const list = (await t.call("GET", "/api/purchase-orders", { as: staff, unit })).data;
    expect(JSON.stringify(list)).not.toContain("base64");
  });
});

describe("abandoned ticket drafts", () => {
  it("drafts untouched for 30 days with no files go; recent ones and ones with files stay", async () => {
    const make = async () => (await t.call("POST", "/api/invoice-requests", { as: staff, unit })).data.id as string;
    const old = await make();
    const oldWithFile = await make();
    const recent = await make();
    const longAgo = new Date(Date.now() - 40 * 86400_000).toISOString();
    await t.db.prepare("UPDATE invoice_requests SET updated_at = ? WHERE id IN (?, ?)").bind(longAgo, old, oldWithFile).run();
    await t.db.prepare("INSERT INTO attachments (id, entity_id, record_kind, record_id, name, content_type, size, sha256, object_key, uploaded_by, uploaded_at) VALUES ('att-1', ?, 'request', ?, 'brief.pdf', 'application/pdf', 10, 'x', 'k', ?, 'now')").bind(unit, oldWithFile, staff).run();
    const worker = await t.mf.getWorker();
    await worker.scheduled({ cron: "17 3 * * *" });
    const left = (await t.db.prepare("SELECT id FROM invoice_requests WHERE id IN (?, ?, ?)").bind(old, oldWithFile, recent).all<{ id: string }>()).results.map((r) => r.id);
    expect(left.sort()).toEqual([oldWithFile, recent].sort());
  });
});

describe("the newest routes refuse the wrong people", () => {
  it("someone from another company cannot reach this unit's records", async () => {
    const ticket = (await t.call("POST", "/api/invoice-requests", { as: staff, unit })).data.id;
    for (const [method, path] of [
      ["GET", `/api/invoice-requests/${ticket}`],
      ["GET", "/api/online-payments"],
      ["POST", "/api/online-payments/ref-x/refund"],
      ["GET", "/api/purchase-orders"],
      ["GET", "/api/settings"],
    ] as const) {
      const r = await t.call(method, path, { as: outsider, unit, body: method === "POST" ? { reason: "x" } : undefined });
      expect([403, 404], `${method} ${path}`).toContain(r.status);
    }
    const found = (await t.call("GET", "/api/search?q=Office", { as: outsider })).data;
    expect(JSON.stringify(found)).not.toContain("Office Mart");
    const changes = (await t.call("GET", `/api/changes?since=${new Date(Date.now() - 3600_000).toISOString()}`, { as: outsider })).data;
    expect(changes.changes.every((c: any) => c.unitId === null || c.unitId === "fortitier")).toBe(true);
  });

  it("staff cannot refund, change settings or approve their own order", async () => {
    expect((await t.call("POST", "/api/online-payments/ref-x/refund", { as: staff, unit, body: { reason: "x" } })).status).toBe(403);
    expect((await t.call("PUT", "/api/settings", { as: staff, unit, body: { legalName: "X" } })).status).toBe(403);
    const sup = (await t.call("GET", "/api/suppliers", { as: fin, unit })).data.suppliers[0];
    const po = await t.call("POST", "/api/purchase-orders", { as: approver, unit, body: { supplierId: sup.id, lines: [{ description: "Pens", qty: "1", unitPrice: "10" }] } });
    expect((await t.call("POST", `/api/purchase-orders/${po.data.id}/approve`, { as: approver, unit })).status).toBe(403);
  });

  it("a template belongs to the person who saved it", async () => {
    const saved = await t.call("POST", "/api/me/templates", { as: staff, body: { name: "Fuel", unitId: unit, data: { types: ["operational"], reason: "Fuel" } } });
    expect(saved.status).toBe(201);
    expect((await t.call("GET", `/api/me/templates?unit=${unit}`, { as: approver })).data.templates || []).toEqual([]);
    expect([403, 404]).toContain((await t.call("DELETE", `/api/me/templates/${saved.data.id}`, { as: approver })).status);
  });
});

describe("request limits", () => {
  it("stops a session that sends too many changes in a minute, and public payment pages per address", async () => {
    const small = await setUp("limits", { RATE_WRITES_PER_MIN: "3", RATE_PUBLIC_PER_MIN: "2" });
    try {
      await small.person(staff, unit, "staff");
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await small.call("POST", "/api/invoice-requests", { as: staff, unit })).status);
      expect(statuses.slice(0, 3).every((s) => s === 201)).toBe(true);
      expect(statuses[3]).toBe(429);
      // Reading is still allowed.
      expect((await small.call("GET", "/api/me", { as: staff })).status).toBe(200);
      const pay = [];
      for (let i = 0; i < 3; i += 1) pay.push((await small.call("GET", "/pay/api/nope", { headers: { "CF-Connecting-IP": "203.0.113.9" } })).status);
      expect(pay[2]).toBe(429);
      expect((await small.call("GET", "/pay/api/nope", { headers: { "CF-Connecting-IP": "203.0.113.10" } })).status).not.toBe(429);
    } finally {
      await small.mf.dispose();
    }
  }, 90_000);
});

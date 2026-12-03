// v0.15: quotes, purchase orders, petty cash, payroll with PAYE and SSNIT, export to accounting
// software, nightly backups with a restore, and who else has a record open.
import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boxBalance } from "../src/petty";
import { payrollColumns, readPayroll, tiers } from "../src/payroll";
// @ts-expect-error plain JS script shared with the restore tool
import { backupToSql } from "../../../scripts/backup-sql.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const approver = "mark.approver@gmail.com";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const lastMonth = (() => {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const buf = new Uint8Array(await res.arrayBuffer());
  let data: any = buf;
  const type = res.headers.get("Content-Type") || "";
  if (type.includes("json")) data = JSON.parse(new TextDecoder().decode(buf));
  else if (type.includes("text")) data = new TextDecoder().decode(buf);
  return { status: res.status, data, headers: res.headers };
}

async function signIn(email: string) {
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  return ((await res.json()) as any).token as string;
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  // Approvals are signed: every test person has a saved signature.
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, TEST_SIGNATURE).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  tokens[email] = await signIn(email);
}

const books = async (path: string) => (await call("GET", `/api/books/${path}`, { as: fin, unit })).data;

const PAYROLL = [
  "Employee Name,Staff ID,TIN,SSNIT Number,Basic Salary,Allowances,Gross Pay,SSNIT Employee 5.5%,SSNIT Employer 13%,PAYE,Other Deductions,Net Pay",
  "Ama Mensah,S001,X0000000041,C000000000001,3000.00,500.00,3500.00,165.00,390.00,420.50,50.00,2864.50",
  "Kofi Boateng,S002,,C000000000002,2000.00,0,2000.00,110.00,260.00,180.25,0,1709.75",
  "TOTAL,,,,5000.00,500.00,5500.00,275.00,650.00,600.75,50.00,4574.25",
].join("\n");

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-r15-${Date.now()}`, DB2: `db-r15-restore-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const db2 = (await mf.getD1Database("DB2")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
      await db2.prepare(statement).run();
    }
  }
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, 'now')").bind(JSON.stringify({ tin: "X0000000001", vatRegistered: false, email: "accounts@gileara.example" })).run();
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person(staff, unit, "staff");
  await person(approver, unit, "approver");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("the arithmetic", () => {
  it("reads a payroll file, checks it adds up, and splits SSNIT into the two tiers", () => {
    const cols = payrollColumns(PAYROLL.split("\n")[0].split(","));
    expect(cols).toMatchObject({ employee: 0, staffId: 1, tin: 2, ssnitNo: 3, basic: 4, allowances: 5, gross: 6, ssnitEmployee: 7, ssnitEmployer: 8, paye: 9, other: 10, net: 11 });
    const { lines, warnings } = readPayroll(PAYROLL);
    expect(lines).toHaveLength(2);
    expect(warnings.some((w) => w.includes("Kofi Boateng: no TIN"))).toBe(true);
    expect(tiers({ basic: 300000, ssnitEmployee: 16500, ssnitEmployer: 39000 })).toEqual({ tier1: 40500, tier2: 15000 });
    expect(() => readPayroll(PAYROLL.replace("2864.50", "2900.00"))).toThrow(/net 2900.00/);
  });
  it("keeps a petty cash balance; a count resets it to what was counted", () => {
    expect(boxBalance([{ kind: "topup", amount_pesewas: 50000 }, { kind: "spend", amount_pesewas: 1200 }, { kind: "count", amount_pesewas: 48000 }, { kind: "spend", amount_pesewas: 1000 }])).toBe(47000);
  });
});

describe("quotes", () => {
  it("drafts, sends with a number, is accepted, and becomes a linked draft invoice", async () => {
    const q = await call("POST", "/api/quotes", { as: staff, unit });
    expect(q.data.status).toBe("draft");
    expect((await call("POST", `/api/quotes/${q.data.id}/send`, { as: staff, unit })).status).toBe(400);
    const saved = await call("PUT", `/api/quotes/${q.data.id}`, { as: staff, unit, body: { client: { name: "Quote Client", address: "Accra" }, lines: [{ id: "line-0001", description: "Website", quantity: "1", unitPrice: "5000", unit: "each" }], discountRate: "10", validUntil: today } });
    expect(saved.data.totals.gross).toBe("4500.00");
    const sent = await call("POST", `/api/quotes/${q.data.id}/send`, { as: staff, unit });
    expect(sent.data.number).toMatch(/^Q-[A-Z]+-\d{4}-001$/);
    expect((await call("DELETE", `/api/quotes/${q.data.id}`, { as: staff, unit })).status).toBe(409);
    expect((await call("POST", `/api/quotes/${q.data.id}/accept`, { as: staff, unit, body: { note: "Signed by client" } })).data.status).toBe("accepted");
    const done = await call("POST", `/api/quotes/${q.data.id}/invoice`, { as: staff, unit });
    expect(done.data.status).toBe("invoiced");
    const inv = (await call("GET", `/api/invoices/${done.data.invoice.id}`, { as: fin, unit })).data;
    expect(inv).toMatchObject({ status: "draft", quoteNumber: sent.data.number, discountRate: "10" });
    expect(inv.client.name).toBe("Quote Client");
    expect(inv.notes).toContain(sent.data.number);
    expect((await call("POST", `/api/quotes/${q.data.id}/invoice`, { as: staff, unit })).status).toBe(409);
    expect((await call("GET", "/api/quotes", { as: staff, unit })).data.quotes[0]).toMatchObject({ status: "invoiced", invoiceNumber: null });
  });
});

describe("purchase orders", () => {
  it("is approved by someone else, received, and pays through a linked request", async () => {
    const sup = await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Office Mart", whtCode: "goods", bankAccountNumber: "0099" } });
    expect((await call("POST", "/api/purchase-orders", { as: staff, unit, body: { supplierId: "nope", lines: [{ description: "Chairs", qty: "2", unitPrice: "300" }] } })).status).toBe(400);
    const po = await call("POST", "/api/purchase-orders", { as: staff, unit, body: { supplierId: sup.data.id, neededBy: today, lines: [{ description: "Chairs", qty: "4", unitPrice: "250" }, { description: "Desk", qty: "1", unitPrice: "1200" }] } });
    expect(po.data).toMatchObject({ status: "draft", total: "2200.00", number: null });
    await call("POST", `/api/purchase-orders/${po.data.id}/submit`, { as: staff, unit });
    expect((await call("POST", `/api/purchase-orders/${po.data.id}/approve`, { as: staff, unit })).status).toBe(403);
    const ok = await call("POST", `/api/purchase-orders/${po.data.id}/approve`, { as: approver, unit });
    expect(ok.data.number).toMatch(/^PO-[A-Z]+-\d{4}-001$/);
    expect((await call("PUT", `/api/purchase-orders/${po.data.id}`, { as: staff, unit, body: { supplierId: sup.data.id, lines: [{ description: "x", qty: "1", unitPrice: "1" }] } })).status).toBe(409);
    await call("POST", `/api/purchase-orders/${po.data.id}/receive`, { as: staff, unit, body: { note: "All delivered" } });
    const req = await call("POST", `/api/purchase-orders/${po.data.id}/request`, { as: staff, unit });
    expect(req.status).toBe(201);
    const exp = (await call("GET", `/api/expenses/${req.data.requestId}`, { as: staff, unit })).data;
    expect(exp).toMatchObject({ supplierId: sup.data.id, purchaseOrderNumber: ok.data.number, payee: "Office Mart" });
    expect(exp.items.filter((i: any) => i.description).map((i: any) => i.description)).toEqual(["Chairs", "Desk"]);
    const order = (await call("GET", `/api/purchase-orders/${po.data.id}`, { as: staff, unit })).data;
    expect(order).toMatchObject({ status: "received", requested: "2200.00", paid: "0.00" });
    expect(order.requests[0].id).toBe(req.data.requestId);
    expect((await call("POST", `/api/purchase-orders/${po.data.id}/cancel`, { as: staff, unit })).status).toBe(409);
  });
});

describe("petty cash", () => {
  it("is topped up, spent by its custodian, counted, and kept in the books", async () => {
    expect((await call("POST", "/api/petty", { as: staff, unit, body: { name: "Front desk", custodian: staff, float: "500" } })).status).toBe(403);
    const box = await call("POST", "/api/petty", { as: fin, unit, body: { name: "Front desk", custodian: staff, float: "500" } });
    const id = box.data.id;
    expect((await call("POST", `/api/petty/${id}/entries`, { as: staff, unit, body: { kind: "topup", amount: "500" } })).status).toBe(403);
    await call("POST", `/api/petty/${id}/entries`, { as: fin, unit, body: { kind: "topup", amount: "500", date: today } });
    expect((await call("POST", `/api/petty/${id}/entries`, { as: staff, unit, body: { kind: "spend", amount: "900", description: "Too much", date: today } })).status).toBe(400);
    const spent = await call("POST", `/api/petty/${id}/entries`, { as: staff, unit, body: { kind: "spend", amount: "45.50", description: "Water", account: "5400", reference: "R-12", date: today } });
    expect(spent.data.balance).toBe("454.50");
    const count = await call("POST", `/api/petty/${id}/entries`, { as: fin, unit, body: { kind: "count", amount: "450", date: today } });
    expect(count.data).toMatchObject({ balance: "450.00", variance: "-4.50" });
    const list = (await call("GET", "/api/petty", { as: staff, unit })).data;
    expect(list.boxes[0]).toMatchObject({ balance: "450.00", topUpDue: "50.00", canSpend: true });
    const ledger = await books(`ledger?code=1095&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(ledger.closing).toBe("450.00");
    expect((await books(`trial-balance?to=${today}`)).balanced).toBe(true);
  });
});

describe("payroll", () => {
  it("imports a month, posts it, prepares PAYE and SSNIT, records payments, and reverses only when unpaid", async () => {
    const imp = await call("POST", "/api/payroll", { as: fin, unit, body: { month: lastMonth, csv: PAYROLL } });
    expect(imp.status).toBe(201);
    expect(imp.data.totals).toMatchObject({ employees: 2, gross: "5500.00", paye: "600.75", net: "4574.25", tier1: "675.00", tier2: "250.00" });
    expect((await call("POST", "/api/payroll", { as: fin, unit, body: { month: lastMonth, csv: PAYROLL } })).status).toBe(409);
    const m = (await call("GET", `/api/payroll?month=${lastMonth}`, { as: fin, unit })).data;
    expect(m.paye).toHaveLength(2);
    expect(m.ssnit[0]).toMatchObject({ tier1: "405.00", tier2: "150.00" });
    expect(m.obligations.map((o: any) => o.kind)).toEqual(["net_pay", "paye", "tier1", "tier2"]);
    expect((await call("POST", "/api/payroll/payments", { as: fin, unit, body: { month: lastMonth, kind: "paye", paidOn: today, amount: "700", reference: "GRA-P1" } })).status).toBe(400);
    const paid = await call("POST", "/api/payroll/payments", { as: fin, unit, body: { month: lastMonth, kind: "paye", paidOn: today, amount: "600.75", reference: "GRA-P1" } });
    expect(paid.data.obligations.find((o: any) => o.kind === "paye").left).toBe("0.00");
    const pl = await books(`pl?from=${lastMonth}-01&to=${today}`);
    expect(pl.expenses.find((l: any) => l.line === "Staff costs").amount).toBe("6150.00");
    const paye = await books(`ledger?code=2160&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(paye.closing).toBe("0.00");
    expect((await call("POST", `/api/payroll/${imp.data.id}/reverse`, { as: fin, unit })).status).toBe(409);
    const journal = (await books("journals")).journals.find((j: any) => j.memo.startsWith("Payroll for"));
    expect((await call("POST", `/api/books/journals/${journal.id}/reverse`, { as: fin, unit, body: { date: today } })).status).toBe(409);
    expect((await call("GET", `/api/payroll?month=${lastMonth}`, { as: staff, unit })).status).toBe(403);
    expect((await books(`trial-balance?to=${today}`)).balanced).toBe(true);
  });
});

describe("export to accounting software", () => {
  it("writes Xero, QuickBooks, Sage and plain journals that balance, and the chart", async () => {
    const from = `${lastMonth}-01`;
    for (const format of ["xero", "quickbooks", "sage", "generic"]) {
      const f = await call("GET", `/api/books/export?format=${format}&from=${from}&to=${today}`, { as: fin, unit });
      expect(f.status).toBe(200);
      expect(f.headers.get("Content-Disposition")).toContain(`-${format}-`);
      const rows = f.data.replace(/^﻿/, "").trim().split(/\r?\n/).slice(1).map((r: string) => r.split(","));
      expect(rows.length).toBeGreaterThan(3);
      if (format === "xero") expect(rows.reduce((s: number, r: string[]) => s + Math.round(Number(r[r.length - 3]) * 100), 0)).toBe(0);
      if (format === "sage") expect(rows.every((r: string[]) => r[0] === "JD" || r[0] === "JC")).toBe(true);
    }
    const chart = await call("GET", "/api/books/export?format=chart", { as: fin, unit });
    expect(chart.data).toContain("1095,Petty cash");
    expect((await call("GET", "/api/books/export?format=bogus", { as: fin, unit })).status).toBe(400);
  });
});

describe("backups", () => {
  it("backs up every table, and a backup restores into an empty database with the same rows", async () => {
    expect((await call("POST", "/api/backups/run", { as: fin })).status).toBe(403);
    const made = await call("POST", "/api/backups/run", { as: boss });
    expect(made.status).toBe(201);
    expect(made.data.tables).toBeGreaterThan(20);
    const list = (await call("GET", "/api/backups", { as: boss })).data;
    expect(list.backups[0]).toMatchObject({ status: "ok", rows: made.data.rows });
    expect(list.separate).toBe(false);
    const file = await call("GET", `/api/backups/${list.backups[0].id}/download`, { as: boss });
    const backup = JSON.parse(gunzipSync(Buffer.from(file.data)).toString("utf8"));
    expect(backup.tables.sessions).toBeUndefined();
    expect(backup.tables.invoices.rows.length).toBeGreaterThan(0);
    const db2 = (await mf.getD1Database("DB2")) as unknown as D1Database;
    for (const sql of backupToSql(backup)) await db2.prepare(sql).run();
    for (const name of Object.keys(backup.tables)) {
      const a = await db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first<{ n: number }>();
      const b = await db2.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first<{ n: number }>();
      if (name !== "backups" && name !== "activity") expect(b!.n, name).toBe(a!.n);
    }
    const inv = await db2.prepare("SELECT data FROM invoices LIMIT 1").first<{ data: string }>();
    expect(JSON.parse(inv!.data)).toBeTruthy();
  }, 180_000);
});

describe("who else has it open", () => {
  it("shows the other person looking at or editing the same record, and forgets those who left", async () => {
    const q = await call("POST", "/api/quotes", { as: staff, unit });
    expect((await call("POST", "/api/presence", { as: staff, unit, body: { kind: "quote", id: q.data.id, editing: true } })).data.others).toEqual([]);
    const seen = await call("POST", "/api/presence", { as: fin, unit, body: { kind: "quote", id: q.data.id } });
    expect(seen.data.others).toEqual([expect.objectContaining({ editing: true })]);
    await call("POST", "/api/presence", { as: staff, unit, body: { kind: "quote", id: q.data.id, leaving: true } });
    expect((await call("POST", "/api/presence", { as: fin, unit, body: { kind: "quote", id: q.data.id } })).data.others).toEqual([]);
    expect((await call("POST", "/api/presence", { as: fin, unit, body: { kind: "nope", id: q.data.id } })).status).toBe(400);
  });
});

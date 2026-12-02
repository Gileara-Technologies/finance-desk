// The books: entries posted from the register, the trial balance, profit and loss, balance sheet,
// manual journals, the group consolidated with intercompany eliminations, and closing months.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const year = today.slice(0, 4);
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
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: res.status, data };
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  // Approvals are signed: every test person has a saved signature.
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, TEST_SIGNATURE).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function issue(at: string, client: string, tin: string, amount: string) {
  const d = await call("POST", "/api/invoices", { as: fin, unit: at });
  await call("PUT", `/api/invoices/${d.data.id}`, {
    as: fin,
    unit: at,
    body: { client: { name: client, address: "Accra", tin }, lines: [{ id: "line-0001", description: "Work", quantity: "1", unitPrice: amount, unit: "each" }], discountRate: "0", supplyDate: today, supplyTime: "09:00", dueDate: today, paymentTermsDays: 14 },
  });
  const issued = await call("POST", `/api/invoices/${d.data.id}/issue`, { as: fin, unit: at });
  if (issued.status !== 200) throw new Error(JSON.stringify(issued.data));
  return issued.data;
}

const books = (path: string, as = fin) => call("GET", `/api/books/${path}`, { as, unit });
const line = (list: any[], name: string) => Number(list.find((l: any) => l.line === name)?.amount || 0);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-books-${Date.now()}` },
    bindings: { DEV_AUTH: "1" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, 'now')").bind(JSON.stringify({ tin: "X0000000001", vatRegistered: true, bankName: "Sample Bank", email: "a@example.com" })).run();
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('fortitier', ?, 'now')").bind(JSON.stringify({ tin: "X0000000002", vatRegistered: false, email: "f@example.com" })).run();
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person("mark.staff@gmail.com", unit, "staff");
  await person("mark.approver@gmail.com", unit, "approver");
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("the books", () => {
  it("posts invoices, payments, paid requests and journals, and the statements balance", async () => {
    const acct = await call("POST", "/api/bank/accounts", { as: fin, unit, body: { kind: "bank", name: "Current", openingOn: `${year}-01-01`, opening: "1000" } });
    expect(acct.status).toBe(201);
    const inv = await issue(unit, "Client A", "X0000000019", "1000");
    expect(inv.totals.gross).toBe("1200.00");
    await call("POST", `/api/invoices/${inv.id}/payments`, { as: fin, unit, body: { amount: "1200", receivedOn: today, method: "bank" } });
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { types: ["operational"], department: "Marketing", requester: "Amos", payee: "Print Shop", dateRequired: today, reason: "Flyers", items: [{ description: "Flyers", qty: "500", unit: "0.8" }] },
    });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "endorse", decision: "Ok" } });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "verify", decision: "Ok" } });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "authorise", decision: "Ok", approvedAmount: "400" } });
    const paid = await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "pay", payment: { recipient: "Print Shop", method: "Bank", date: today, amount: "400", whtRate: "7.5", inputVat: "52.17" } } });
    expect(paid.data.status).toBe("paid");
    const bad = await call("POST", "/api/books/journals", { as: fin, unit, body: { date: today, memo: "Depreciation", lines: [{ code: "5800", debit: "100" }, { code: "1590", credit: "90" }] } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/must be equal/);
    const j = await call("POST", "/api/books/journals", { as: fin, unit, body: { date: today, memo: "Depreciation for the month", lines: [{ code: "5800", debit: "100" }, { code: "1590", credit: "100" }] } });
    expect(j.status).toBe(201);
    expect(j.data.number).toBe(`JNL-GIL-${year}-001`);

    const tb = (await books(`trial-balance?to=${today}`)).data;
    expect(tb.balanced).toBe(true);
    const acc = (code: string) => tb.rows.find((x: any) => x.code === code);
    expect(acc("1200")).toMatchObject({ debit: "0.00", credit: "0.00" });
    expect(acc("2150")).toMatchObject({ credit: "30.00" });
    expect(acc("1300")).toMatchObject({ debit: "52.17" });
    expect(acc("5400")).toMatchObject({ debit: "347.83" });
    expect(acc("2100")).toMatchObject({ credit: "200.00" });

    const pl = (await books(`pl?from=${year}-01-01&to=${today}`)).data;
    expect(pl).toMatchObject({ totalIncome: "1000.00", totalExpenses: "447.83", profit: "552.17" });
    const bs = (await books(`balance-sheet?at=${today}`)).data;
    expect(bs.balanced).toBe(true);
    expect(bs.totalAssets).toBe("1782.17");
    expect(line(bs.assets, "Cash and bank")).toBeCloseTo(1830, 2);
    expect(bs.totalLiabilities).toBe("230.00");
    expect(line(bs.equity, "Profit to date")).toBeCloseTo(552.17, 2);

    const ledger = (await books(`ledger?code=1090&from=${year}-01-01&to=${today}`)).data;
    expect(ledger.rows.map((x: any) => [x.kind, x.debit, x.credit])).toEqual([["expense", "", "370.00"], ["receipt", "1200.00", ""]]);
    expect(ledger.closing).toBe("830.00");
    // Reversing the journal takes depreciation back out; the journal itself stays.
    const rev = await call("POST", `/api/books/journals/${j.data.id}/reverse`, { as: fin, unit, body: { date: today } });
    expect(rev.status).toBe(201);
    expect((await call("POST", `/api/books/journals/${j.data.id}/reverse`, { as: fin, unit, body: { date: today } })).status).toBe(409);
    expect((await books(`pl?from=${year}-01-01&to=${today}`)).data.profit).toBe("652.17");
    expect((await books("trial-balance", "mark.approver@gmail.com")).status).toBe(403);
  });

  it("consolidates the group and removes sales between group companies", async () => {
    // Fortitier invoices Gileara (matched by Gileara's TIN), unpaid.
    await issue("fortitier", "Gileara", "X0000000001", "500");
    const fort = (await call("GET", `/api/books/pl?from=${year}-01-01&to=${today}`, { as: fin, unit: "fortitier" })).data;
    expect(fort.totalIncome).toBe("500.00");
    const group = (await books(`pl?scope=group&from=${year}-01-01&to=${today}`)).data;
    expect(group.company).toBe("The group, consolidated");
    expect(group.totalIncome).toBe("1000.00");
    const bs = (await books(`balance-sheet?scope=group&at=${today}`)).data;
    expect(bs.balanced).toBe(true);
    expect(line(bs.assets, "Trade receivables")).toBe(0);
    expect(line(bs.liabilities, "Intercompany balances")).toBe(0);
    const tb = (await books(`trial-balance?scope=group&to=${today}`)).data;
    expect(tb.balanced).toBe(true);
  });

  it("closes a month so nothing dated in it changes, and only an admin reopens it with a reason", async () => {
    const date = `${lastMonth}-15`;
    expect((await call("POST", "/api/books/periods", { as: fin, unit, body: { month: today.slice(0, 7), action: "close" } })).status).toBe(409);
    const closed = await call("POST", "/api/books/periods", { as: fin, unit, body: { month: lastMonth, action: "close", note: "Reviewed" } });
    expect(closed.status).toBe(200);
    expect(closed.data.months.find((m: any) => m.month === lastMonth)).toMatchObject({ closed: true, closedBy: fin });
    const j = await call("POST", "/api/books/journals", { as: fin, unit, body: { date, memo: "Late accrual", lines: [{ code: "5400", debit: "10" }, { code: "2000", credit: "10" }] } });
    expect(j.status).toBe(409);
    expect(j.data.error).toMatch(/closed/);
    const inv = await issue(unit, "Client B", "X0000000018", "100");
    const pay = await call("POST", `/api/invoices/${inv.id}/payments`, { as: fin, unit, body: { amount: "10", receivedOn: date, method: "bank" } });
    expect(pay.status).toBe(409);
    expect((await call("POST", "/api/books/periods", { as: fin, unit, body: { month: lastMonth, action: "reopen", note: "Fix" } })).status).toBe(403);
    expect((await call("POST", "/api/books/periods", { as: boss, unit, body: { month: lastMonth, action: "reopen" } })).status).toBe(400);
    const reopened = await call("POST", "/api/books/periods", { as: boss, unit, body: { month: lastMonth, action: "reopen", note: "Late supplier invoice" } });
    expect(reopened.data.months.find((m: any) => m.month === lastMonth)).toMatchObject({ closed: false });
    expect((await call("POST", "/api/books/journals", { as: fin, unit, body: { date, memo: "Late accrual", lines: [{ code: "5400", debit: "10" }, { code: "2000", credit: "10" }] } })).status).toBe(201);
  });
});

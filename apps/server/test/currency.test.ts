// Invoices in foreign currencies: priced and paid in USD, with the books, VAT and reports in cedis,
// and exchange gains and losses when a payment arrives at a different rate.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const unit = "gileara-technologies";
const fin = "fx.finance@gmail.com";
const staff = "fx.staff@gmail.com";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const today = new Date().toISOString().slice(0, 10);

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
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, SIGNATURE).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

const draft = (extra: Record<string, unknown> = {}) => ({
  client: { name: "Overseas Client Inc", address: "London", tin: "", email: "", phone: "" },
  lines: [{ id: "l1", description: "Software development", quantity: "1", unitPrice: "1000", unit: "each" }],
  discountRate: "0",
  withholdingAgent: false,
  supplyDate: today,
  supplyTime: "09:00",
  dueDate: today,
  paymentTermsDays: 14,
  notes: "",
  ...extra,
});

async function issued(extra: Record<string, unknown>) {
  const made = (await call("POST", "/api/invoices", { as: fin, unit })).data;
  const saved = await call("PUT", `/api/invoices/${made.id}`, { as: fin, unit, body: { ...draft(extra), expectedUpdatedAt: made.updatedAt } });
  expect(saved.status).toBe(200);
  const out = await call("POST", `/api/invoices/${made.id}/issue`, { as: fin, unit });
  expect(out.status).toBe(200);
  return out.data;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-currency-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test", PAYSTACK_SECRET_KEY: "sk_test_x" },
    outboundService: async () => new Response("blocked", { status: 599 }),
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(fin, "gileara", "finance");
  await person(staff, unit, "staff");
  // Today's Bank of Ghana rates, as the nightly fetch leaves them: 1 GHS = 0.0625 USD (16 cedis a dollar).
  await db.prepare("INSERT INTO fx_rates (id, fetched_at, rate_date, source, data) VALUES ('latest', ?, ?, 'Bank of Ghana (test)', ?)").bind(new Date().toISOString(), today, JSON.stringify({ GHS: 1, USD: 0.0625, EUR: 0.05, GBP: 0.04 })).run();
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("a USD invoice", () => {
  let id = "";

  it("refuses an unknown currency or a bad rate", async () => {
    const made = (await call("POST", "/api/invoices", { as: fin, unit })).data;
    expect((await call("PUT", `/api/invoices/${made.id}`, { as: fin, unit, body: { ...draft({ currency: "NGN" }), expectedUpdatedAt: made.updatedAt } })).status).toBe(400);
    expect((await call("PUT", `/api/invoices/${made.id}`, { as: fin, unit, body: { ...draft({ currency: "USD", fxRate: "-3" }), expectedUpdatedAt: made.updatedAt } })).status).toBe(400);
  });

  it("is issued at the rate typed on it, with its cedi figures kept beside it", async () => {
    const inv = await issued({ currency: "USD", fxRate: "15" });
    id = inv.id;
    expect(inv).toMatchObject({ currency: "USD", fxRate: "15", fx: { currency: "USD", rate: "15" } });
    expect(inv.totals.gross).toBe("1000.00");
    expect(inv.totalsGhs.gross).toBe("15000.00");
    const list = (await call("GET", "/api/invoices", { as: fin, unit })).data.invoices.find((i: any) => i.id === id);
    expect(list).toMatchObject({ currency: "USD", gross: "1000.00", grossGhs: "15000.00", balanceGhs: "15000.00" });
  });

  it("left blank, the rate is today's Bank of Ghana rate", async () => {
    const inv = await issued({ currency: "USD" });
    expect(inv.fx).toMatchObject({ rate: "16", rateDate: today });
    expect(inv.totalsGhs.gross).toBe("16000.00");
  });

  it("is paid in dollars; each payment keeps the day's rate and the cedis that arrived", async () => {
    const first = await call("POST", `/api/invoices/${id}/payments`, { as: fin, unit, body: { receivedOn: today, amount: "400", rate: "15.5", method: "bank" } });
    expect(first.status).toBe(201);
    expect(first.data.totals.balanceDue).toBe("600.00");
    expect(first.data.receipts[0]).toMatchObject({ amount: "400.00", rate: "15.5", ghsAmount: "6200.00" });
    const tooMuch = await call("POST", `/api/invoices/${id}/payments`, { as: fin, unit, body: { receivedOn: today, amount: "700", rate: "15", method: "bank" } });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.data.error).toMatch(/USD 600.00/);
    const rest = await call("POST", `/api/invoices/${id}/payments`, { as: fin, unit, body: { receivedOn: today, amount: "600", rate: "14.5", method: "bank" } });
    expect(rest.data.status).toBe("paid");
  });

  it("the books are in cedis, with the exchange difference in its own account", async () => {
    const tb = (await call("GET", `/api/books/trial-balance?to=${today}`, { as: fin, unit })).data;
    const row = (code: string) => tb.rows.find((r: any) => r.code === code) || { debit: "0.00", credit: "0.00" };
    // Received 6,200 + 8,700 = 14,900 cedis against 15,000 invoiced: a 100 cedi loss.
    expect(row("4950")).toMatchObject({ debit: "100.00", credit: "0.00" });
    expect(row("1090")).toMatchObject({ debit: "14900.00" });
    expect(Number(row("4000").credit)).toBeGreaterThanOrEqual(15000);
    expect(tb.balanced ?? true).toBe(true);
  });

  it("is not offered for payment online (Paystack takes cedis)", async () => {
    const inv = await issued({ currency: "USD", fxRate: "15" });
    const link = await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit });
    expect(link.status).toBe(409);
    expect(link.data.error).toMatch(/in USD/);
  });

  it("an invoice in cedis is unchanged", async () => {
    const inv = await issued({});
    expect(inv.currency).toBe("GHS");
    expect(inv.fx).toBeNull();
    expect(inv.totalsGhs).toBeNull();
  });
});

describe("a supplier's bill in another currency", () => {
  it("is kept on the expenditure request, which stays in cedis", async () => {
    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    const saved = await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { payee: "Cloud Host Ltd", billCurrency: "USD", billAmount: "120", billRate: "15.8", items: [{ description: "Hosting", qty: "1", unit: "1896" }] } });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ billCurrency: "USD", billAmount: "120.00", billRate: "15.8" });
    const back = await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { billCurrency: "GHS" } });
    expect(back.data.billCurrency).toBeUndefined();
    expect((await call("PUT", `/api/expenses/${made.id}`, { as: staff, unit, body: { billCurrency: "USD", billAmount: "abc" } })).status).toBe(400);
  });
});

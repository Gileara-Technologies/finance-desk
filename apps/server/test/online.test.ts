// Paying an invoice online from a payment link, with Paystack replaced by a fake, and client
// statements. Sessions come from the local dev sign-in (DEV_AUTH).
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { PayLinkState } from "@finance-desk/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SECRET = "sk_test_centra";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
// What the fake Paystack knows: reference -> transaction.
const paystack = new Map<string, { amount: number; email: string; status: string; channel: string }>();
const refunds: string[] = [];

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
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function issue(client: string, amount: string, due = "2026-11-26") {
  const d = await call("POST", "/api/invoices", { as: fin, unit });
  await call("PUT", `/api/invoices/${d.data.id}`, {
    as: fin,
    unit,
    body: {
      client: { name: client, address: "Osu, Accra", tin: "C001" },
      lines: [{ id: "line-0001", description: "Work", quantity: "1", unitPrice: amount, unit: "each" }],
      discountRate: "0",
      supplyDate: "2026-11-12",
      supplyTime: "09:00",
      dueDate: due,
      paymentTermsDays: 14,
    },
  });
  return (await call("POST", `/api/invoices/${d.data.id}/issue`, { as: fin, unit })).data;
}

function webhook(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  return mf.dispatchFetch("http://localhost/webhooks/paystack", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": createHmac("sha512", secret).update(raw).digest("hex") },
    body: raw,
  });
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-online-${Date.now()}` },
    bindings: { DEV_AUTH: "1", PAYSTACK_SECRET_KEY: SECRET, PAYSTACK_API_URL: "https://paystack.test", APP_URL: "https://centra.example.test" },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname !== "paystack.test") return new Response("blocked", { status: 599 });
      if (req.headers.get("Authorization") !== `Bearer ${SECRET}`) return Response.json({ status: false, message: "bad key" }, { status: 401 });
      if (url.pathname === "/transaction/initialize") {
        const b = (await req.json()) as { reference: string; amount: number; email: string; currency: string };
        paystack.set(b.reference, { amount: b.amount, email: b.email, status: "pending", channel: "" });
        return Response.json({ status: true, data: { authorization_url: `https://checkout.paystack.test/${b.reference}`, reference: b.reference } });
      }
      const verify = /^\/transaction\/verify\/(.+)$/.exec(url.pathname);
      if (verify) {
        const t = paystack.get(decodeURIComponent(verify[1]));
        if (!t) return Response.json({ status: false, message: "not found" }, { status: 404 });
        return Response.json({ status: true, data: { reference: verify[1], status: t.status, amount: t.amount, currency: "GHS", channel: t.channel, paid_at: "2026-11-30T10:00:00Z" } });
      }
      if (url.pathname === "/refund" && req.method === "POST") {
        const b = (await req.json()) as { transaction: string };
        refunds.push(b.transaction);
        return Response.json({ status: true, data: { id: 9001, status: "pending", transaction: { reference: b.transaction } } });
      }
      if (url.pathname === "/settlement") {
        return Response.json({ status: true, data: [{ id: 77, status: "success", total_amount: 100000, total_fees: 1950, effective_amount: 98050, settlement_date: "2026-12-01T12:00:00Z" }] });
      }
      return new Response("{}", { status: 404 });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await db.prepare("UPDATE entities SET legal_name = 'EXAMPLE GROUP CO LTD' WHERE id = 'gileara'").run();
  await person(fin, "afh", "finance");
  await person("mark.staff@gmail.com", unit, "staff");
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("paying an invoice online", () => {
  it("finance makes a link; the public page shows only what is due; a new link retires the old one", async () => {
    const inv = await issue("Online Client", "1000");
    expect((await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: "mark.staff@gmail.com", unit })).status).toBe(403);
    const first = await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit });
    expect(first.status).toBe(201);
    expect(first.data.url).toMatch(/^https:\/\/centra\.example\.test\/pay\.html\?t=[A-Za-z0-9_-]{32}$/);
    const token = new URL(first.data.url).searchParams.get("t")!;
    const view = await call("GET", `/pay/api/${token}`);
    expect(view.data).toMatchObject({ company: "EXAMPLE GROUP CO LTD", number: inv.number, client: "Online Client", status: "due", online: true });
    expect(view.data.balance).toBe(inv.totals.gross);
    expect(JSON.stringify(view.data)).not.toMatch(/C001|Osu|Work/);
    const second = await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit });
    expect((await call("GET", `/pay/api/${token}`)).status).toBe(404);
    expect((await call("GET", `/pay/api/${new URL(second.data.url).searchParams.get("t")}`)).status).toBe(200);
    expect((await call("GET", "/pay/api/not-a-real-token-at-all-000")).status).toBe(404);
  });

  it("a signed webhook records the payment once, as a receipt; unsigned or replayed ones change nothing", async () => {
    const inv = await issue("Webhook Client", "500");
    const token = new URL((await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit })).data.url).searchParams.get("t")!;
    expect((await call("POST", `/pay/api/${token}/start`, { body: { email: "nope" } })).status).toBe(400);
    const start = await call("POST", `/pay/api/${token}/start`, { body: { email: "payer@example.com" } });
    expect(start.data.url).toBe(`https://checkout.paystack.test/${start.data.reference}`);
    const amount = paystack.get(start.data.reference)!.amount;
    expect(amount).toBe(Math.round(Number(inv.totals.gross) * 100));
    const event = { event: "charge.success", data: { reference: start.data.reference, status: "success", amount, currency: "GHS", channel: "mobile_money", paid_at: "2026-11-30T10:00:00Z" } };
    expect((await webhook(event, "sk_wrong")).status).toBe(401);
    expect((await webhook(event)).status).toBe(200);
    expect((await webhook(event)).status).toBe(200);
    const after = (await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit })).data;
    expect(after.status).toBe("paid");
    expect(after.receipts).toHaveLength(1);
    expect(after.receipts[0]).toMatchObject({ method: "momo", reference: start.data.reference, receivedOn: "2026-11-30" });
    expect((await call("GET", `/pay/api/${token}`)).data.status).toBe("paid");
    expect((await call("POST", `/pay/api/${token}/start`, { body: { email: "payer@example.com" } })).status).toBe(409);
    const state = (await call("GET", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit })).data;
    expect(state.attempts[0]).toMatchObject({ status: "paid", channel: "mobile_money" });
    expect(PayLinkState.safeParse(state).success).toBe(true);
    const notices = (await call("GET", "/api/notifications", { as: fin })).data.notifications.map((n: any) => n.title);
    expect(notices).toContain(`${inv.number} was paid online in full`);
  });

  it("coming back from Paystack verifies the payment; a payment that no longer fits is refused for refund", async () => {
    const inv = await issue("Return Client", "300");
    const token = new URL((await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit })).data.url).searchParams.get("t")!;
    const a = await call("POST", `/pay/api/${token}/start`, { body: { email: "payer@example.com" } });
    const b = await call("POST", `/pay/api/${token}/start`, { body: { email: "payer@example.com" } });
    expect((await call("GET", `/pay/api/${token}/verify?ref=${a.data.reference}`)).data.status).toBe("pending");
    paystack.get(a.data.reference)!.status = "success";
    paystack.get(a.data.reference)!.channel = "card";
    const done = await call("GET", `/pay/api/${token}/verify?ref=${a.data.reference}`);
    expect(done.data).toMatchObject({ status: "paid", view: { status: "paid", balance: "0.00" } });
    // The client paid twice from two tabs: the second cannot be recorded and is flagged for refund.
    paystack.get(b.data.reference)!.status = "success";
    expect((await call("GET", `/pay/api/${token}/verify?ref=${b.data.reference}`)).data.status).toBe("refused");
    const receipts = (await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit })).data.receipts;
    expect(receipts).toHaveLength(1);
    const notices = (await call("GET", "/api/notifications", { as: fin })).data.notifications.map((n: any) => n.title);
    expect(notices).toContain(`An online payment on ${inv.number} could not be recorded`);
  });
});

describe("client statements", () => {
  it("lists balances by client and gives a statement with opening balance, running balance and ageing", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
    const a = await issue("Statement Client", "1000", "2020-01-01");
    const b = await issue("Statement Client", "200", "2099-01-01");
    await call("POST", `/api/invoices/${a.id}/payments`, { as: fin, unit, body: { amount: "400", receivedOn: today, method: "bank", reference: "TRF-1" } });
    const ga = Number(a.totals.gross);
    const gb = Number(b.totals.gross);
    const mine = (await call("GET", "/api/clients/balances", { as: fin, unit })).data.clients.find((c: any) => c.name === "Statement Client");
    expect(Number(mine.owed)).toBeCloseTo(ga + gb - 400, 2);
    expect(Number(mine.overdue)).toBeCloseTo(ga - 400, 2);
    expect(mine.openInvoices).toBe(2);
    const st = (await call("GET", `/api/clients/statement?client=${encodeURIComponent(" statement client ")}&from=${today}&to=${today}`, { as: fin, unit })).data;
    expect(st.client).toBe("Statement Client");
    expect(st.lines.map((l: any) => [l.kind, l.reference])).toEqual([["invoice", a.number], ["invoice", b.number], ["payment", a.number]]);
    expect(st.opening).toBe("0.00");
    expect(Number(st.closing)).toBeCloseTo(ga + gb - 400, 2);
    expect(st.lines[2].detail).toBe("Bank · TRF-1");
    expect(Number(st.ageing.current)).toBeCloseTo(gb, 2);
    expect(Number(st.ageing.older)).toBeCloseTo(ga - 400, 2);
    // A later period opens with what was owed.
    const later = (await call("GET", "/api/clients/statement?client=Statement%20Client&from=2099-02-01&to=2099-02-28", { as: fin, unit })).data;
    expect(later.lines).toEqual([]);
    expect(Number(later.opening)).toBeCloseTo(ga + gb - 400, 2);
    expect((await call("GET", "/api/clients/statement?client=Nobody&from=2026-01-01&to=2026-12-31", { as: fin, unit })).status).toBe(404);
  });
});

describe("Paystack for finance", () => {
  it("keeps Paystack's fee, posts it as a cost, lists payments with net, refunds once and reverses the receipt", async () => {
    const inv = await issue("Fee Client", "1000");
    const token = new URL((await call("POST", `/api/invoices/${inv.id}/pay-link`, { as: fin, unit })).data.url).searchParams.get("t")!;
    const start = await call("POST", `/pay/api/${token}/start`, { body: { email: "payer@example.com" } });
    const amount = paystack.get(start.data.reference)!.amount;
    const fee = 1950;
    await webhook({ event: "charge.success", data: { reference: start.data.reference, status: "success", amount, currency: "GHS", channel: "card", paid_at: "2026-12-01T10:00:00Z", fees: fee } });
    const list = await call("GET", "/api/online-payments", { as: fin, unit });
    expect(list.status).toBe(200);
    const row = list.data.payments.find((x: any) => x.reference === start.data.reference);
    expect(row).toMatchObject({ status: "paid", fee: "19.50", invoiceNumber: inv.number, canRefund: true });
    expect(row.net).toBe((amount / 100 - 19.5).toFixed(2));
    // Staff cannot see online payments.
    expect((await call("GET", "/api/online-payments", { as: "mark.staff@gmail.com", unit })).status).toBe(403);
    // The fee is in the books as a cost.
    const tb = (await call("GET", "/api/books/trial-balance?to=2026-12-31", { as: fin, unit })).data;
    const fees = (tb.accounts || tb.rows || []).find((a: any) => a.code === "5950");
    expect(fees && Number(fees.debit || fees.balance || 0)).toBeGreaterThan(0);
    // A refund needs a reason, goes to Paystack once, and puts the balance back on the invoice.
    expect((await call("POST", `/api/online-payments/${encodeURIComponent(start.data.reference)}/refund`, { as: fin, unit, body: {} })).status).toBe(400);
    const refund = await call("POST", `/api/online-payments/${encodeURIComponent(start.data.reference)}/refund`, { as: fin, unit, body: { reason: "Paid twice" } });
    expect(refund.status).toBe(200);
    expect((await call("POST", `/api/online-payments/${encodeURIComponent(start.data.reference)}/refund`, { as: fin, unit, body: { reason: "Again" } })).status).toBe(409);
    expect(refunds.filter((r) => r === start.data.reference)).toHaveLength(1);
    const after = (await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit })).data;
    expect(after.status).toBe("issued");
    // Paystack confirms the refund by webhook.
    await webhook({ event: "refund.processed", data: { transaction_reference: start.data.reference, status: "processed" } });
    const again = (await call("GET", "/api/online-payments", { as: fin, unit })).data.payments.find((x: any) => x.reference === start.data.reference);
    expect(again.refund).toBe("processed");
    expect(again.canRefund).toBe(false);
  });

  it("lists Paystack's payouts to the bank", async () => {
    const s = await call("GET", "/api/online-payments/settlements", { as: fin, unit });
    expect(s.data.settlements[0]).toMatchObject({ id: "77", total: "1000.00", fees: "19.50", net: "980.50", settledOn: "2026-12-01" });
  });
});


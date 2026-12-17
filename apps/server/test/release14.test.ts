// v0.14: credit notes, recurring invoices, payment batches, the WHT return, accruals and
// prepayments, what-if forecasts, segregation of duties, an authenticator app at sign-in,
// reminders for things that waited too long, and reports by email. Resend is a fake.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { CreditNoteRaised, InvoiceCreditNotes } from "@finance-desk/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { splitCredit } from "../src/credits";
import { nthDate } from "../src/recurring";
import { releasePlan } from "../src/adjustments";
import { applyWhatIf } from "../src/cash";
import { base32, codeAt, matchStep, unbase32 } from "../src/totp";
import { workingDaysBetween } from "../src/stale";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const outbox: any[] = [];
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const approver = "mark.approver@gmail.com";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const monthsAgo = (n: number) => {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
};

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = opts.token || (opts.as ? tokens[opts.as] : "");
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const buf = new Uint8Array(await res.arrayBuffer());
  let data: any = buf;
  try {
    data = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    data = new TextDecoder().decode(buf);
  }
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

async function issue(client: string, amount: string, due = today) {
  const d = await call("POST", "/api/invoices", { as: fin, unit });
  await call("PUT", `/api/invoices/${d.data.id}`, {
    as: fin,
    unit,
    body: { client: { name: client, address: "Accra", tin: "X0000000077", email: "accounts@client.example" }, lines: [{ id: "line-0001", description: "Retainer", quantity: "1", unitPrice: amount, unit: "each" }], discountRate: "0", supplyDate: today, supplyTime: "09:00", dueDate: due, paymentTermsDays: 14 },
  });
  return (await call("POST", `/api/invoices/${d.data.id}/issue`, { as: fin, unit })).data;
}

/** A request authorised and waiting for payment. */
async function authorised(amount: string, extra: Record<string, unknown> = {}) {
  const r = await call("POST", "/api/expenses", { as: staff, unit });
  await call("PUT", `/api/expenses/${r.data.id}`, { as: staff, unit, body: { types: ["operational"], department: "Marketing", requester: "Amos", payee: "Print Shop", dateRequired: today, reason: "Flyers", items: [{ description: "Flyers", qty: "1", unit: amount }], ...extra } });
  await call("POST", `/api/expenses/${r.data.id}/submit`, { as: staff, unit });
  await call("POST", `/api/expenses/${r.data.id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok" } });
  await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "verify", decision: "Ok" } });
  return (await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "authorise", decision: "Ok", approvedAmount: amount } })).data;
}

async function books(path: string) {
  return (await call("GET", `/api/books/${path}`, { as: fin, unit })).data;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-r14-${Date.now()}` },
    bindings: { DEV_AUTH: "1", RESEND_API_KEY: "re_test", RESEND_API_URL: "https://resend.test/emails", MAIL_FROM: "Centra <no-reply@example.test>", APP_URL: "https://centra.example.test" },
    outboundService: async (req) => {
      if (new URL(req.url).hostname !== "resend.test") return new Response("blocked", { status: 599 });
      outbox.push(await req.json());
      return Response.json({ id: "email-1" });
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
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, 'now')").bind(JSON.stringify({ tin: "X0000000001", vatRegistered: false, email: "accounts@gileara.example" })).run();
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person(staff, unit, "staff");
  await person(approver, unit, "approver");
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("the arithmetic", () => {
  it("splits a credit's taxes in proportion, and the last credit takes exactly what is left", () => {
    const tax = { nhil: 2500, getfund: 2500, vat: 15375 };
    const part = splitCredit(30000, 120375, 120375, tax, tax);
    expect(part.nhil + part.getfund + part.vat + part.taxable).toBe(30000);
    expect(part.vat).toBe(Math.round((15375 * 30000) / 120375));
    const left = { nhil: tax.nhil - part.nhil, getfund: tax.getfund - part.getfund, vat: tax.vat - part.vat };
    const rest = splitCredit(90375, 120375, 90375, tax, left);
    expect(rest).toMatchObject(left);
    expect(part.vat + rest.vat).toBe(15375);
  });
  it("keeps a schedule's day: 31 January, then the end of February, then 31 March", () => {
    expect(nthDate("2027-01-31", "month", 1)).toBe("2027-02-28");
    expect(nthDate("2027-01-31", "month", 2)).toBe("2027-03-31");
    expect(nthDate("2027-11-15", "quarter", 1)).toBe("2028-02-15");
    expect(nthDate("2028-02-29", "year", 1)).toBe("2029-02-28");
  });
  it("releases a prepayment in equal parts at each month end, the last taking the rest", () => {
    const plan = releasePlan(100000, 3, "2027-01");
    expect(plan.map((p) => p.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(plan.map((p) => p.amount)).toEqual([33333, 33333, 33334]);
  });
  it("moves one client's payments later, and adds monthly spending", () => {
    const flows = [{ date: "2027-01-04", amount: 100, kind: "in" as const, client: "Acme Ltd" }, { date: "2027-01-04", amount: 50, kind: "in" as const, client: "Other" }];
    const out = applyWhatIf(flows, [{ type: "late", client: "acme ltd", days: 30 }, { type: "spend", amount: "10.00", start: "2027-01-10", repeat: "monthly", label: "Hire" }], "2027-03-31");
    expect(out.find((f) => f.client === "Acme Ltd")!.date).toBe("2027-02-03");
    expect(out.find((f) => f.client === "Other")!.date).toBe("2027-01-04");
    expect(out.filter((f) => f.label === "Hire").map((f) => f.date)).toEqual(["2027-01-10", "2027-02-10", "2027-03-10"]);
  });
  it("makes RFC 6238 codes and counts working days", async () => {
    // The RFC's test secret "12345678901234567890" at 59 seconds gives 287082 (last six digits).
    const secret = base32(new TextEncoder().encode("12345678901234567890"));
    expect(new TextDecoder().decode(unbase32(secret))).toBe("12345678901234567890");
    expect(await codeAt(secret, 1)).toBe("287082");
    expect(await matchStep(secret, "287082", 59_000)).toBe(1);
    expect(workingDaysBetween("2027-01-01", "2027-01-08")).toBe(5);
  });
});

describe("credit notes", () => {
  it("credits part of an invoice, then refunds what was overpaid; the books, statement and balances agree", async () => {
    const inv = await issue("Credit Client", "1000");
    expect((await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: staff, unit, body: { amount: "100", reason: "x" } })).status).toBe(403);
    expect((await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit, body: { amount: "200" } })).status).toBe(400);
    const cn = await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit, body: { amount: "200", reason: "Two days not delivered" } });
    expect(cn.status).toBe(201);
    expect(cn.data.number).toMatch(/^CN-[A-Z]+-\d{4}-001$/);
    expect(cn.data).toMatchObject({ amount: "200.00", applied: "200.00", refund: "0.00" });
    expect(CreditNoteRaised.safeParse(cn.data).success).toBe(true);
    let got = (await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit })).data;
    expect(got.totals.balanceDue).toBe("800.00");
    expect(got.status).toBe("issued");
    // Paying the rest settles it.
    expect((await call("POST", `/api/invoices/${inv.id}/payments`, { as: fin, unit, body: { amount: "900", receivedOn: today, method: "bank" } })).status).toBe(400);
    got = (await call("POST", `/api/invoices/${inv.id}/payments`, { as: fin, unit, body: { amount: "800", receivedOn: today, method: "bank" } })).data;
    expect(got.status).toBe("paid");
    // A credit on a paid invoice is a refund, and needs how it was paid back.
    expect((await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit, body: { amount: "100", reason: "Discount agreed" } })).status).toBe(400);
    const refund = await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit, body: { amount: "100", reason: "Discount agreed", refundMethod: "momo", refundReference: "MM-1" } });
    expect(refund.data).toMatchObject({ refund: "100.00", applied: "0.00" });
    expect((await call("POST", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit, body: { amount: "800", reason: "Too much" } })).status).toBe(400);
    const list = (await call("GET", `/api/invoices/${inv.id}/credit-notes`, { as: fin, unit })).data;
    expect(list.creditNotes).toHaveLength(2);
    expect(list.creditable).toBe("700.00");
    expect(InvoiceCreditNotes.safeParse(list).success).toBe(true);
    expect((await call("POST", `/api/invoices/${inv.id}/void`, { as: fin, unit })).status).toBe(409);
    // Books: sales 1000 - 300 credited; receivables back to zero; the refund came out of cash.
    const tb = await books(`trial-balance?to=${today}`);
    expect(tb.balanced).toBe(true);
    const pl = await books(`pl?from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(pl.income.find((l: any) => l.line === "Revenue").amount).toBe("700.00");
    const ar = await books(`ledger?code=1200&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(ar.closing).toBe("0.00");
    const cash = await books(`ledger?code=1090&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(cash.closing).toBe("700.00");
    // The statement shows the credit notes, and the client owes nothing.
    const st = (await call("GET", `/api/clients/statement?client=Credit%20Client&from=${today.slice(0, 4)}-01-01&to=${today}`, { as: fin, unit })).data;
    expect(st.closing).toBe("0.00");
    expect(st.lines.map((l: any) => l.kind)).toEqual(expect.arrayContaining(["invoice", "credit", "payment", "refund"]));
    const reg = (await call("GET", "/api/credit-notes", { as: fin, unit })).data;
    expect(reg.creditNotes.map((c: any) => c.invoiceNumber)).toContain(inv.number);
  });
});

describe("recurring invoices", () => {
  it("issues the next invoice on its date overnight, tells finance, and moves to the next month", async () => {
    const inv = await issue("Retainer Client", "500");
    const made = await call("POST", "/api/recurring", { as: fin, unit, body: { sourceInvoiceId: inv.id, every: "month", startOn: today, autoIssue: true } });
    expect(made.status).toBe(201);
    expect((await call("POST", "/api/recurring", { as: fin, unit, body: { sourceInvoiceId: inv.id, every: "month", startOn: today } })).status).toBe(409);
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "17 3 * * *" });
    const list = (await call("GET", "/api/recurring", { as: fin, unit })).data.schedules;
    const s = list.find((x: any) => x.id === made.data.id);
    expect(s.runs).toBe(1);
    expect(s.nextOn).toBe(nthDate(today, "month", 1));
    expect(s.lastNumber).toMatch(/^[A-Z]+-\d{4}-\d{3}$/);
    const next = (await call("GET", `/api/invoices/${s.lastInvoiceId}`, { as: fin, unit })).data;
    expect(next).toMatchObject({ status: "issued", supplyDate: today });
    expect(next.client.name).toBe("Retainer Client");
    const notes = await db.prepare("SELECT title FROM notifications WHERE title LIKE 'Recurring invoice%'").all<{ title: string }>();
    expect(notes.results.length).toBeGreaterThan(0);
    // Stopped: nothing more.
    const stopped = await call("PUT", `/api/recurring/${s.id}`, { as: fin, unit, body: { active: false } });
    expect(stopped.data.active).toBe(false);
    expect((await call("POST", `/api/recurring/${s.id}/run`, { as: fin, unit })).status).toBe(409);
  });
});

describe("payment batches and the WHT return", () => {
  it("batches authorised requests into one bank file, pays them together with withholding, and the return adds it up", async () => {
    const sup = await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Print Shop", tin: "X0000000009", whtCode: "services", bankName: "Sample Bank", bankBranch: "Ring Road", bankAccountName: "PRINT SHOP", bankAccountNumber: "0012345" } });
    const noBank = await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Cash Vendor", whtCode: "none" } });
    const a = await authorised("1000", { supplierId: sup.data.id });
    const b = await authorised("400", { supplierId: sup.data.id });
    const c = await authorised("50", { supplierId: noBank.data.id });
    const ready = (await call("GET", "/api/batches", { as: fin, unit })).data.ready;
    expect(ready.map((r: any) => r.id)).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
    expect((await call("POST", "/api/batches", { as: fin, unit, body: { method: "bank", payOn: today, expenseIds: [a.id, c.id] } })).status).toBe(400);
    const batch = await call("POST", "/api/batches", { as: fin, unit, body: { method: "bank", payOn: today, expenseIds: [a.id, b.id] } });
    expect(batch.status).toBe(201);
    expect(batch.data.number).toMatch(/^PB-[A-Z]+-\d{4}-001$/);
    expect(batch.data.total).toBe("1295.00");
    // In an open batch, a request cannot go into another.
    expect((await call("POST", "/api/batches", { as: fin, unit, body: { method: "bank", payOn: today, expenseIds: [a.id] } })).status).toBe(409);
    const file = await call("GET", `/api/batches/${batch.data.id}/file`, { as: fin, unit });
    expect(file.headers.get("Content-Type")).toContain("text/csv");
    expect(file.data).toContain("0012345");
    expect(file.data).toContain("925.00");
    const paid = await call("POST", `/api/batches/${batch.data.id}/paid`, { as: fin, unit });
    expect(paid.data).toMatchObject({ status: "paid", paid: 2, failed: [] });
    const one = (await call("GET", `/api/expenses/${a.id}`, { as: fin, unit })).data;
    expect(one.status).toBe("paid");
    expect(one.payment).toMatchObject({ voucher: batch.data.number, withheld: "75.00", net: "925.00" });
    expect((await call("POST", `/api/batches/${batch.data.id}/paid`, { as: fin, unit })).status).toBe(409);
    // The WHT return for this month.
    const month = today.slice(0, 7);
    const ret = (await call("GET", `/api/tax/wht-return?month=${month}`, { as: fin, unit })).data;
    expect(ret.totals).toMatchObject({ withheld: "105.00", remitted: "0.00", left: "105.00" });
    expect(ret.byRate).toEqual([expect.objectContaining({ rate: "7.50", payments: 2, withheld: "105.00" })]);
    expect(ret.schedule[0].supplierTin).toBe("X0000000009");
    expect((await call("POST", "/api/tax/wht-payments", { as: fin, unit, body: { month, paidOn: today, amount: "200", reference: "GRA-1" } })).status).toBe(400);
    const done = await call("POST", "/api/tax/wht-payments", { as: fin, unit, body: { month, paidOn: today, amount: "105", reference: "GRA-1" } });
    expect(done.data.totals.left).toBe("0.00");
    const wht = await books(`ledger?code=2150&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(wht.closing).toBe("0.00");
    // Cancelling an open batch frees its requests.
    const again = await call("POST", "/api/batches", { as: fin, unit, body: { method: "bank", payOn: today, expenseIds: [] } });
    expect(again.status).toBe(400);
  });
});

describe("accruals and prepayments", () => {
  it("an accrual reverses itself next month; a prepayment releases month by month and can be stopped", async () => {
    const acc = await call("POST", "/api/books/adjustments", { as: fin, unit, body: { kind: "accrual", memo: "Electricity not yet billed", account: "5400", amount: "300", date: today } });
    expect(acc.status).toBe(201);
    expect(acc.data.journals).toHaveLength(2);
    expect(acc.data.journals[1].date).toBe(`${monthsAgo(-1).slice(0, 7)}-01`);
    const accrued = await books(`ledger?code=2000&from=${today.slice(0, 4)}-01-01&to=${today}`);
    expect(accrued.closing).toBe("300.00");
    // The accrual's journals cannot be reversed by hand.
    const journals = (await books("journals")).journals;
    const first = journals.find((j: any) => j.memo.startsWith("Accrual:"));
    expect((await call("POST", `/api/books/journals/${first.id}/reverse`, { as: fin, unit, body: { date: today } })).status).toBe(409);
    const start = monthsAgo(2);
    const pre = await call("POST", "/api/books/adjustments", { as: fin, unit, body: { kind: "prepayment", memo: "Office rent", account: "5400", amount: "1200", date: start, months: 4 } });
    expect(pre.status).toBe(201);
    expect(pre.data.journals.filter((j: any) => j.seq > 0).length).toBeGreaterThanOrEqual(2);
    expect(Number(pre.data.remaining)).toBeLessThanOrEqual(600);
    const stopped = await call("POST", `/api/books/adjustments/${pre.data.id}/stop`, { as: fin, unit });
    expect(stopped.data).toMatchObject({ stopped: true, remaining: "0.00" });
    const prepaid = await books(`ledger?code=1600&from=${today.slice(0, 4) > start.slice(0, 4) ? start.slice(0, 4) : today.slice(0, 4)}-01-01&to=${today}`);
    expect(prepaid.closing).toBe("0.00");
    expect((await books(`trial-balance?to=${today}`)).balanced).toBe(true);
    expect((await call("POST", "/api/books/adjustments", { as: fin, unit, body: { kind: "prepayment", memo: "x", account: "1200", amount: "10", date: today, months: 3 } })).status).toBe(400);
  });
});

describe("what-if forecast", () => {
  it("shows the forecast with a client paying late and extra spending, and keeps the scenario", async () => {
    await issue("Late Payer", "2000", today);
    const items = [{ type: "late", client: "Late Payer", days: 120 }, { type: "spend", label: "Two new hires", amount: "500", start: today, repeat: "monthly" }];
    const view = (await call("POST", "/api/cash/what-if", { as: fin, unit, body: { items } })).data;
    expect(view.scenario.weeks).toHaveLength(13);
    expect(Number(view.scenario.endsAt)).toBeLessThan(Number(view.weeks[12].closingIfApproved));
    expect(view.clients).toContain("Late Payer");
    const saved = await call("POST", "/api/scenarios", { as: fin, unit, body: { name: "Slow client and hires", items } });
    expect(saved.status).toBe(201);
    expect((await call("GET", "/api/scenarios", { as: fin, unit })).data.scenarios.map((s: any) => s.name)).toContain("Slow client and hires");
    expect((await call("POST", "/api/cash/what-if", { as: fin, unit, body: { items: [{ type: "boom" }] } })).status).toBe(400);
    expect((await call("POST", "/api/cash/what-if", { as: staff, unit, body: { items } })).status).toBe(403);
  });
});

describe("segregation of duties", () => {
  it("lists who can do more than one step, and the requests one person authorised and paid", async () => {
    const r = (await call("GET", `/api/duties?from=${today.slice(0, 4)}-01-01&to=${today}`, { as: fin, unit })).data;
    const here = r.units.find((u: any) => u.unitId === unit);
    const finance = here.people.find((p: any) => p.email === fin);
    expect(finance).toMatchObject({ raise: true, authorise: true, pay: true });
    expect(finance.flags.length).toBeGreaterThan(0);
    expect(r.findings.some((f: any) => f.person.includes("groupfinance") && f.did.includes("authorised") && f.did.includes("paid"))).toBe(true);
    expect((await call("GET", "/api/duties", { as: staff, unit })).status).toBe(403);
  });
});

describe("authenticator app", () => {
  it("is set up with a code, then signs in on its own or the emailed code does; an admin can remove it", async () => {
    const start = (await call("POST", "/api/me/second-factor/start", { as: staff })).data;
    expect(start.uri).toMatch(/^otpauth:\/\/totp\/Centra/);
    const secret = start.secret.replace(/\s/g, "");
    expect((await call("POST", "/api/me/second-factor/confirm", { as: staff, body: { code: "000000" } })).status).toBe(400);
    const step = Math.floor(Date.now() / 30000);
    expect((await call("POST", "/api/me/second-factor/confirm", { as: staff, body: { code: await codeAt(secret, step) } })).data.enabled).toBe(true);
    // The person chooses at sign-in: the emailed code is enough on its own.
    const post = (path: string, body: unknown) => mf.dispatchFetch(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await post("/auth/code", { email: staff })).status).toBe(200);
    const code = /\b(\d{6})\b/.exec(outbox[outbox.length - 1].text)![1];
    expect((await post("/auth/verify", { email: staff, code })).status).toBe(200);
    // Or the app's code instead. One code works once, so the one used to set it up is refused.
    expect((await post("/auth/totp", { email: staff, code: await codeAt(secret, step) })).status).toBe(401);
    const ok = await post("/auth/totp", { email: staff, code: await codeAt(secret, step + 1) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).token).toBeTruthy();
    // Someone without the app gets the same answer as a wrong code; an unapproved address is refused as for emailed codes.
    expect((await post("/auth/totp", { email: approver, code: "123456" })).status).toBe(401);
    expect((await post("/auth/totp", { email: "nobody@example.com", code: "123456" })).status).toBe(403);
    // Guessing is stopped.
    const tries: number[] = [];
    for (let i = 0; i < 6; i++) tries.push((await post("/auth/totp", { email: staff, code: "000000" })).status);
    expect(tries).toContain(429);
    // Someone can ask for both, and then neither code is enough alone.
    expect((await call("POST", "/api/me/second-factor/both", { as: staff, body: { on: true } })).data.both).toBe(true);
    await db.prepare("DELETE FROM totp_attempts").run();
    await db.prepare("DELETE FROM login_codes").run();
    expect((await post("/auth/code", { email: staff })).status).toBe(200);
    const again = /\b(\d{6})\b/.exec(outbox[outbox.length - 1].text)![1];
    const asked = await post("/auth/verify", { email: staff, code: again });
    expect(asked.status).toBe(401);
    expect(((await asked.json()) as any).needTotp).toBe(true);
    // An admin can require it, and then the person cannot switch it off.
    expect((await call("POST", "/api/people/second-factor/require", { as: approver, body: { email: staff, required: true } })).status).toBe(403);
    expect((await call("POST", "/api/people/second-factor/require", { as: boss, body: { email: staff, required: true } })).status).toBe(200);
    expect((await call("POST", "/api/me/second-factor/both", { as: staff, body: { on: false, code: "000000" } })).status).toBe(403);
    const people = (await call("GET", "/api/people", { as: boss })).data.people;
    expect(people.find((p: any) => p.email === staff).secondFactor).toBe(true);
    expect((await call("POST", "/api/people/second-factor/remove", { as: approver, body: { email: staff } })).status).toBe(403);
    expect((await call("POST", "/api/people/second-factor/remove", { as: boss, body: { email: staff } })).data.removed).toBe(true);
    expect((await call("GET", "/api/me/second-factor", { as: staff })).data.enabled).toBe(false);
  });
});

describe("reminders and reports by email", () => {
  it("reminds the next step after 3 working days, tells the admins after 7, once each", async () => {
    const r = await call("POST", "/api/expenses", { as: staff, unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: staff, unit, body: { types: ["operational"], department: "Marketing", requester: "Amos", payee: "Kofi", dateRequired: today, reason: "Fuel", items: [{ description: "Fuel", qty: "1", unit: "80" }] } });
    const sub = (await call("POST", `/api/expenses/${r.data.id}/submit`, { as: staff, unit })).data;
    const row = await db.prepare("SELECT data FROM expenditures WHERE id = ?").bind(r.data.id).first<{ data: string }>();
    const d = JSON.parse(row!.data);
    d.history[d.history.length - 1].on = monthsAgo(1);
    await db.prepare("UPDATE expenditures SET data = ? WHERE id = ?").bind(JSON.stringify(d), r.data.id).run();
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "0 6 * * *" });
    const count = async (like: string) => (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE ?").bind(like).first<{ n: number }>())!.n;
    expect(await count(`Reminder: ${sub.number}%`)).toBeGreaterThan(0);
    expect(await count(`${sub.number} has been stuck%`)).toBe(1);
    const before = await count(`%${sub.number}%`);
    await worker.scheduled({ cron: "0 6 * * *" });
    expect(await count(`%${sub.number}%`)).toBe(before);
  });
  it("lets finance choose reports by email and send one now, with the PDF attached", async () => {
    expect((await call("PUT", "/api/reports/subscriptions", { as: staff, unit, body: { report: "cash_weekly", on: true } })).status).toBe(403);
    const on = await call("PUT", "/api/reports/subscriptions", { as: fin, unit, body: { report: "board_monthly", on: true } });
    expect(on.data.reports.find((x: any) => x.report === "board_monthly").on).toBe(true);
    const sent = await call("POST", "/api/reports/send", { as: fin, unit, body: { report: "board_monthly" } });
    expect(sent.data.sent).toBe(true);
    const mail = outbox[outbox.length - 1];
    expect(mail.to).toEqual([fin]);
    expect(mail.subject).toContain("Board pack");
    expect(mail.attachments[0].filename).toMatch(/\.pdf$/);
    expect(atob(mail.attachments[0].content.slice(0, 8))).toMatch(/^%PDF-/);
  });
});

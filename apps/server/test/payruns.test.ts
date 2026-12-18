// Paying net salaries through Paystack Transfers: post HR's draft, payout accounts, the two approvals,
// sending in one batch or one by one, results by webhook, and the books.
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SECRET = "sk_test_payruns";
const UNIT = "gileara-technologies";
const month = "2026-11";
let mf: Miniflare;
let db: D1Database;
let legal = "";
const tokens: Record<string, string> = {};
const finA = "fin.a@gmail.com";
const finB = "fin.b@gmail.com";
const officer = "hr.officer@gmail.com";
const staffer = "plain.staff@gmail.com";
let balance = 100_000_000;
const sent: { reference: string; amount: number; recipient: string }[] = [];
let failBulk = false;

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function call(method: string, path: string, opts: { as?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Unit": UNIT };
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

async function person(email: string, entity: string | null, role: string) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  if (entity) await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm(email), entity, role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

function webhook(body: unknown) {
  const raw = JSON.stringify(body);
  return mf.dispatchFetch("http://localhost/webhooks/paystack", { method: "POST", headers: { "Content-Type": "application/json", "x-paystack-signature": createHmac("sha512", SECRET).update(raw).digest("hex") }, body: raw });
}

const line = (name: string, staffId: string, net: string) => ({ employee: name, staffId, tin: "T1", ssnitNo: "S1", basic: "6000.00", allowances: "0.00", gross: "6000.00", ssnitEmployee: "330.00", ssnitEmployer: "780.00", paye: (5670 - Number(net)).toFixed(2), other: "0.00", net });

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-payruns-${Date.now()}` },
    bindings: { DEV_AUTH: "1", PAYSTACK_SECRET_KEY: SECRET, PAYSTACK_API_URL: "https://paystack.test", APP_URL: "https://centra.example.test" },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname !== "paystack.test") return new Response("blocked", { status: 599 });
      const json = (data: unknown) => Response.json({ status: true, data });
      if (url.pathname === "/balance") return json([{ currency: "GHS", balance }]);
      if (url.pathname === "/transferrecipient") {
        const b = (await req.json()) as { account_number: string; name: string };
        return json({ recipient_code: `RCP_${b.account_number}`, details: { account_name: b.name.toUpperCase() } });
      }
      if (url.pathname === "/transfer/bulk") {
        if (failBulk) return Response.json({ status: false, message: "Insufficient balance" }, { status: 400 });
        const b = (await req.json()) as { transfers: { reference: string; amount: number; recipient: string }[] };
        sent.push(...b.transfers);
        return json(b.transfers.map((t) => ({ ...t, transfer_code: `TRF_${t.reference}`, status: "pending" })));
      }
      if (url.pathname === "/transfer" && req.method === "POST") {
        const b = (await req.json()) as { reference: string; amount: number; recipient: string };
        sent.push(b);
        return json({ ...b, transfer_code: `TRF_${b.reference}`, status: "pending" });
      }
      return new Response("{}", { status: 404 });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) await db.prepare(statement).run();
  }
  await person(finA, UNIT, "finance");
  await person(finB, UNIT, "finance");
  await person(staffer, UNIT, "staff");
  await person(officer, UNIT, "viewer");
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, 'gileara', 'hr', 'officer', 'test', 'now')").bind(norm(officer)).run();
  tokens[officer] = (await call("POST", "/auth/dev", { body: { email: officer } })).data.token;
  legal = (await db.prepare("SELECT id FROM entities WHERE id IN (?, 'gileara', 'afh') AND legal_name IS NOT NULL AND legal_name <> '' ORDER BY CASE id WHEN ? THEN 0 WHEN 'gileara' THEN 1 ELSE 2 END LIMIT 1").bind(UNIT, UNIT).first<{ id: string }>())?.id ?? UNIT;
  await db.prepare("INSERT INTO payroll_drafts (id, entity_id, month, lines, totals, warnings, prepared_by, prepared_at) VALUES (?, ?, ?, ?, '{}', '[]', ?, 'now')")
    .bind("d1", legal, month, JSON.stringify([line("Ama Test", "E-1", "5000.00"), line("Kojo Test", "E-2", "4000.00"), line("Esi Test", "E-3", "3000.00")]), officer)
    .run();
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

let runId = "";

describe("posting the draft", () => {
  it("posts HR's prepared payroll without a file, once", async () => {
    expect((await call("POST", "/api/payroll/post", { as: staffer, body: { month } })).status).toBe(403);
    expect((await call("POST", "/api/payroll/post", { as: finA, body: { month: "2026-10" } })).status).toBe(409);
    const done = await call("POST", "/api/payroll/post", { as: finA, body: { month } });
    expect(done.status).toBe(201);
    expect(done.data.totals.employees).toBe(3);
    expect((await call("POST", "/api/payroll/post", { as: finA, body: { month } })).status).toBe(409);
  });
});

describe("payout accounts and approvals", () => {
  it("makes the pay run and keeps approvals waiting until everyone has an account", async () => {
    const made = await call("POST", "/api/payroll/pay-run", { as: finA, body: { month } });
    expect(made.status).toBe(201);
    runId = made.data.id;
    expect(made.data).toMatchObject({ status: "draft", total: "12000.00", missingAccounts: 3 });
    expect((await call("POST", "/api/payroll/pay-run", { as: finA, body: { month } })).status).toBe(409);
    const refused = await call("POST", `/api/payroll/pay-run/${runId}/approve-hr`, { as: officer });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toMatch(/No payout account/);
  });

  it("lets an HR officer save accounts, shows only the last four digits, and refuses staff", async () => {
    expect((await call("PUT", "/api/payroll/payouts/E-1", { as: staffer, body: { kind: "momo", provider: "MTN", number: "0200000001" } })).status).toBeGreaterThanOrEqual(400);
    expect((await call("PUT", "/api/payroll/payouts/E-1", { as: officer, body: { kind: "momo", provider: "MTN", number: "024400" } })).status).toBe(400);
    const ok = await call("PUT", "/api/payroll/payouts/E-1", { as: officer, body: { kind: "momo", provider: "MTN", number: "0200000001" } });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ last4: "0001", ready: true });
    expect(JSON.stringify(ok.data)).not.toContain("0200000001");
    expect((await call("PUT", "/api/payroll/payouts/E-2", { as: finA, body: { kind: "momo", provider: "VOD", number: "0200000002" } })).status).toBe(200);
    expect((await call("PUT", "/api/payroll/payouts/E-3", { as: finA, body: { kind: "bank", provider: "GCB", number: "1234567890" } })).status).toBe(200);
  });

  it("needs HR first, then a different finance person who did not make the run", async () => {
    expect((await call("POST", `/api/payroll/pay-run/${runId}/approve-finance`, { as: finB })).status).toBe(409);
    expect((await call("POST", `/api/payroll/pay-run/${runId}/approve-hr`, { as: finA })).status).toBe(403);
    expect((await call("POST", `/api/payroll/pay-run/${runId}/approve-hr`, { as: officer })).data.status).toBe("hr_approved");
    expect((await call("POST", `/api/payroll/pay-run/${runId}/approve-finance`, { as: finA })).status).toBe(403);
    const done = await call("POST", `/api/payroll/pay-run/${runId}/approve-finance`, { as: finB });
    expect(done.status).toBe(200);
    expect(done.data.status).toBe("approved");
  });

  it("takes both approvals back when an account in the run changes", async () => {
    await call("PUT", "/api/payroll/payouts/E-2", { as: finA, body: { kind: "momo", provider: "VOD", number: "0200000009" } });
    expect((await call("GET", `/api/payroll/pay-run/${runId}`, { as: finA })).data).toMatchObject({ status: "draft", hrApprovedBy: null, financeApprovedBy: null });
    await call("POST", `/api/payroll/pay-run/${runId}/approve-hr`, { as: officer });
    expect((await call("POST", `/api/payroll/pay-run/${runId}/approve-finance`, { as: finB })).status).toBe(200);
  });
});

describe("sending", () => {
  it("will not send when the Paystack balance is short, and says by how much", async () => {
    balance = 500_000;
    const r = await call("POST", `/api/payroll/pay-run/${runId}/send`, { as: finA, body: { mode: "batch" } });
    expect(r.status).toBe(409);
    expect(r.data.error).toMatch(/Top up GHS 7000\.00/);
    balance = 100_000_000;
    expect(sent.length).toBe(0);
  });

  it("sends one person on their own, then the rest in one batch", async () => {
    const one = await call("POST", `/api/payroll/pay-run/${runId}/send`, { as: finA, body: { mode: "single", seq: 1 } });
    expect(one.status).toBe(200);
    expect(one.data.lines.map((l: any) => l.status)).toEqual(["sent", "ready", "ready"]);
    const rest = await call("POST", `/api/payroll/pay-run/${runId}/send`, { as: finA, body: { mode: "batch" } });
    expect(rest.data.lines.map((l: any) => l.status)).toEqual(["sent", "sent", "sent"]);
    expect(sent.map((t) => t.amount)).toEqual([500000, 400000, 300000]);
    expect(new Set(sent.map((t) => t.reference)).size).toBe(3);
    expect(sent.every((t) => /^[a-z0-9_-]{16,50}$/.test(t.reference))).toBe(true);
  });

  it("is paid by the signed webhook, books it once, and ignores a repeat", async () => {
    const ref = sent[0].reference;
    expect((await mf.dispatchFetch("http://localhost/webhooks/paystack", { method: "POST", body: JSON.stringify({ event: "transfer.success", data: { reference: ref } }) })).status).toBe(401);
    expect((await webhook({ event: "transfer.success", data: { reference: ref } })).status).toBe(200);
    expect((await webhook({ event: "transfer.success", data: { reference: ref } })).status).toBe(200);
    const view = await call("GET", `/api/payroll?month=${month}`, { as: finA });
    const net = view.data.obligations.find((o: any) => o.kind === "net_pay");
    expect(net.paid).toBe("5000.00");
    expect(view.data.payments.filter((p: any) => p.kind === "net_pay").length).toBe(1);
    const run = await call("GET", `/api/payroll/pay-run/${runId}`, { as: finA });
    expect(run.data.lines[0]).toMatchObject({ status: "paid", booked: true });
  });

  it("shows a failed line with its reason, and sends only that person again", async () => {
    await webhook({ event: "transfer.failed", data: { reference: sent[1].reference, reason: "Number not registered for mobile money" } });
    const run = await call("GET", `/api/payroll/pay-run/${runId}`, { as: finA });
    expect(run.data.lines[1]).toMatchObject({ status: "failed", reason: "Number not registered for mobile money" });
    const before = sent.length;
    const again = await call("POST", `/api/payroll/pay-run/${runId}/send`, { as: finA, body: { mode: "single", seq: 2 } });
    expect(again.status).toBe(200);
    expect(sent.length).toBe(before + 1);
    expect(sent[before].reference).not.toBe(sent[1].reference);
    expect(again.data.lines[1].status).toBe("sent");
  });

  it("finishes when every line is paid, and a late reversal takes a payment back out of the books", async () => {
    await webhook({ event: "transfer.success", data: { reference: sent[3].reference } });
    await webhook({ event: "transfer.success", data: { reference: sent[2].reference } });
    expect((await call("GET", `/api/payroll/pay-run/${runId}`, { as: finA })).data.status).toBe("done");
    await webhook({ event: "transfer.reversed", data: { reference: sent[2].reference, reason: "Bank returned the money" } });
    const run = await call("GET", `/api/payroll/pay-run/${runId}`, { as: finA });
    expect(run.data.lines[2]).toMatchObject({ status: "failed", booked: false });
    expect(run.data.status).not.toBe("done");
    const view = await call("GET", `/api/payroll?month=${month}`, { as: finA });
    expect(view.data.obligations.find((o: any) => o.kind === "net_pay").paid).toBe("9000.00");
  });

  it("cannot cancel a run that has already paid someone", async () => {
    expect((await call("POST", `/api/payroll/pay-run/${runId}/cancel`, { as: finA })).status).toBe(409);
  });
});

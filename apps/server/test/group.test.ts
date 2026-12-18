// The group module: units, scoped roles, per-unit numbers and brands, expenditure, and
// the group view. Sessions come from the local dev sign-in (DEV_AUTH) to keep it short;
// the emailed-code sign-in is covered in api.test.ts.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { FinanceHome, Insights, Invoice, InvoiceListing, PaymentsReceived } from "@finance-desk/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const YEAR = new Date().getUTCFullYear();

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
    /* binary */
  }
  return { status: res.status, data };
}

async function person(email: string, unit: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  // Approvals are signed: every test person has a saved signature.
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, TEST_SIGNATURE).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, unit, role).run();
}

async function signIn(email: string) {
  const r = await call("POST", "/auth/dev", { body: { email } });
  if (r.status !== 200) throw new Error(`dev sign-in ${email}: ${r.status} ${JSON.stringify(r.data)}`);
  tokens[email] = r.data.token;
}

const draft = (name: string, amount = "1000") => ({
  client: { name, address: "Osu, Accra", tin: "C001" },
  lines: [{ id: "line-0001", description: "Work", quantity: "1", unitPrice: amount, unit: "each" }],
  discountRate: "0",
  supplyDate: "2026-11-12",
  supplyTime: "09:00",
  dueDate: "2026-11-26",
  paymentTermsDays: 14,
});

async function issue(as: string, unit: string, name: string, amount = "1000") {
  const d = await call("POST", "/api/invoices", { as, unit });
  await call("PUT", `/api/invoices/${d.data.id}`, { as, unit, body: draft(name, amount) });
  return call("POST", `/api/invoices/${d.data.id}/issue`, { as: "group.finance@gmail.com", unit });
}

const expenseBody = {
  types: ["operational"],
  department: "Marketing",
  requester: "Amos, Lead",
  payee: "Print Shop",
  dateRequired: "2026-12-05",
  reason: "Flyers for the launch.",
  items: [{ description: "Flyers", qty: "500", unit: "0.8" }],
};

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-group-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1" },
    // No test reaches the internet: the Bank of Ghana rates come from a stand-in, so the suite does
    // not fail (and block a deploy) when the real rate service is down.
    outboundService: async (req) => {
      if (new URL(req.url).hostname === "api.frankfurter.dev") {
        return Response.json([
          { date: "2026-12-01", base: "GHS", quote: "USD", rate: 0.09 },
          { date: "2026-12-01", base: "GHS", quote: "EUR", rate: 0.08 },
          { date: "2026-12-01", base: "GHS", quote: "GBP", rate: 0.07 },
        ]);
      }
      return new Response("blocked", { status: 599 });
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
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, 'now')").bind(JSON.stringify({ tin: "X0000000001", bankName: "Sample Bank", email: "accounts@example.com" })).run();
  await person("boss.afh@gmail.com", "afh", "admin");
  await person("lead.gileara@gmail.com", "gileara", "admin");
  await person("tech.staff@gmail.com", "gileara-technologies", "staff");
  await person("mark.staff@gmail.com", "gileara-marketing", "staff");
  await person("mark.approver@gmail.com", "gileara-marketing", "approver");
  await person("group.finance@gmail.com", "afh", "finance");
  for (const e of ["boss.afh@gmail.com", "lead.gileara@gmail.com", "tech.staff@gmail.com", "mark.staff@gmail.com", "mark.approver@gmail.com", "group.finance@gmail.com"]) await signIn(e);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("units and access", () => {
  it("check 1: the switcher lists only units under the person's roles", async () => {
    const ids = async (as: string) => (await call("GET", "/api/me", { as })).data.units.map((u: any) => u.id).sort();
    expect(await ids("boss.afh@gmail.com")).toEqual(["afh", "fortitier", "gileara", "gileara-marketing", "gileara-technologies", "salvation"]);
    expect(await ids("lead.gileara@gmail.com")).toEqual(["gileara", "gileara-marketing", "gileara-technologies"]);
    expect(await ids("mark.staff@gmail.com")).toEqual(["gileara-marketing"]);
    const me = (await call("GET", "/api/me", { as: "lead.gileara@gmail.com" })).data.units.find((u: any) => u.id === "gileara-marketing");
    expect(me.role).toBe("admin");
  });

  it("check 2: an admin adds a component in the app; a duplicate prefix is refused", async () => {
    const added = await call("POST", "/api/units", { as: "lead.gileara@gmail.com", body: { parentId: "gileara", name: "Gileara Academy", prefix: "gac" } });
    expect(added.status).toBe(201);
    expect(added.data).toMatchObject({ id: "gileara-academy", kind: "component", prefix: "GAC" });
    expect((await call("GET", "/api/me", { as: "lead.gileara@gmail.com" })).data.units.map((u: any) => u.id)).toContain("gileara-academy");
    expect((await call("POST", "/api/units", { as: "lead.gileara@gmail.com", body: { parentId: "gileara", name: "Other", prefix: "GMK" } })).status).toBe(409);
    expect((await call("POST", "/api/units", { as: "lead.gileara@gmail.com", body: { parentId: "afh", name: "New Sub", prefix: "NSB" } })).status).toBe(404);
    expect((await call("POST", "/api/units", { as: "mark.staff@gmail.com", body: { parentId: "gileara-marketing", name: "Sub", prefix: "SUB" } })).status).toBe(403);
    const sub = await call("POST", "/api/units", { as: "boss.afh@gmail.com", body: { parentId: "afh", name: "Nova Farms", prefix: "NOV", legalName: "Nova Farms Limited" } });
    expect(sub.data).toMatchObject({ kind: "subsidiary", legalName: "Nova Farms Limited" });
    // The new component issues straight away, with its own series.
    await person("acad.staff@gmail.com", "gileara-academy", "staff");
    await signIn("acad.staff@gmail.com");
    expect((await issue("acad.staff@gmail.com", "gileara-academy", "Learner")).data.number).toBe(`GAC-${YEAR}-001`);
  });

  it("check 3: each unit has its own series; parallel issues stay unique and gap-free per unit", async () => {
    expect((await issue("tech.staff@gmail.com", "gileara-technologies", "Ada")).data.number).toBe(`GTC-${YEAR}-001`);
    expect((await issue("mark.staff@gmail.com", "gileara-marketing", "Kojo")).data.number).toBe(`GMK-${YEAR}-001`);
    const drafts: [string, string][] = [];
    for (let i = 0; i < 10; i++) {
      for (const [as, unit] of [
        ["tech.staff@gmail.com", "gileara-technologies"],
        ["mark.staff@gmail.com", "gileara-marketing"],
      ]) {
        const d = await call("POST", "/api/invoices", { as, unit });
        await call("PUT", `/api/invoices/${d.data.id}`, { as, unit, body: draft(`C${i}`) });
        drafts.push([unit, d.data.id]);
      }
    }
    const res = await Promise.all(drafts.map(([unit, id]) => call("POST", `/api/invoices/${id}/issue`, { as: "lead.gileara@gmail.com", unit })));
    for (const prefix of ["GTC", "GMK"]) {
      const seqs = res.map((r) => r.data.number as string).filter((n) => n.startsWith(prefix)).map((n) => Number(n.split("-")[2])).sort((a, b) => a - b);
      expect(seqs).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    }
  });

  it("check 4: a component's invoice carries its brand with the subsidiary's legal details", async () => {
    const s = (await call("GET", "/api/settings", { as: "mark.staff@gmail.com", unit: "gileara-marketing" })).data;
    expect(s).toMatchObject({ brandName: "Gileara Marketing", legalName: "EXAMPLE GROUP CO LTD", serviceOf: "EXAMPLE GROUP CO LTD", tin: "X0000000001", bankName: "Sample Bank", prefix: "GMK", isLegal: false });
    const issued = (await call("GET", "/api/invoices", { as: "mark.staff@gmail.com", unit: "gileara-marketing" })).data.invoices[0];
    const full = (await call("GET", `/api/invoices/${issued.id}`, { as: "mark.staff@gmail.com", unit: "gileara-marketing" })).data;
    expect(full.issuer).toMatchObject({ brandName: "Gileara Marketing", serviceOf: "EXAMPLE GROUP CO LTD", tin: "X0000000001" });
    // A component cannot change the legal details it inherits.
    await call("PUT", "/api/settings", { as: "lead.gileara@gmail.com", unit: "gileara-marketing", body: { ...s, tin: "Z999", email: "hello@marketing.example" } });
    const after = (await call("GET", "/api/settings", { as: "mark.staff@gmail.com", unit: "gileara-marketing" })).data;
    expect(after.tin).toBe("X0000000001");
    expect(after.email).toBe("hello@marketing.example");
    expect((await call("GET", "/api/settings", { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).data.email).toBe("accounts@example.com");
  });

  it("check 5: a sibling unit's records are out of reach; Holdings sees both", async () => {
    const gtc = (await call("GET", "/api/invoices", { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).data.invoices[0];
    const as = "mark.staff@gmail.com";
    expect((await call("GET", "/api/invoices", { as, unit: "gileara-technologies" })).status).toBe(404);
    expect((await call("GET", `/api/invoices/${gtc.id}`, { as, unit: "gileara-technologies" })).status).toBe(404);
    // Naming your own unit does not reach another unit's record either.
    expect((await call("GET", `/api/invoices/${gtc.id}`, { as, unit: "gileara-marketing" })).status).toBe(404);
    expect((await call("PUT", `/api/invoices/${gtc.id}`, { as, unit: "gileara-marketing", body: draft("x") })).status).toBe(404);
    expect((await call("POST", `/api/invoices/${gtc.id}/void`, { as, unit: "gileara-marketing" })).status).toBe(403);
    expect((await call("GET", "/api/bootstrap", { as })).status).toBe(404);
    expect((await call("GET", "/api/units/gileara-technologies/assets/icon", { as })).status).toBe(404);
    expect((await call("GET", `/api/invoices/${gtc.id}`, { as: "boss.afh@gmail.com", unit: "gileara-technologies" })).status).toBe(200);
    // Staff cannot void; finance above can.
    expect((await call("POST", `/api/invoices/${gtc.id}/void`, { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).status).toBe(403);
    expect((await call("POST", `/api/invoices/${gtc.id}/void`, { as: "group.finance@gmail.com", unit: "gileara-technologies" })).data.status).toBe("void");
  });

  it("check 6: an admin adds a person with a role; removing the last role ends their sessions", async () => {
    expect((await call("PUT", "/api/people", { as: "lead.gileara@gmail.com", body: { email: "new.person@gmail.com", name: "New Person", unitId: "gileara-marketing", role: "viewer" } })).status).toBe(200);
    expect((await call("PUT", "/api/people", { as: "lead.gileara@gmail.com", body: { email: "not-an-email", unitId: "gileara-marketing", role: "viewer" } })).status).toBe(400);
    expect((await call("PUT", "/api/people", { as: "lead.gileara@gmail.com", body: { email: "x.y@gmail.com", unitId: "fortitier", role: "viewer" } })).status).toBe(404);
    await signIn("new.person@gmail.com");
    expect((await call("GET", "/api/invoices", { as: "new.person@gmail.com", unit: "gileara-marketing" })).status).toBe(200);
    // The old read-only Viewer is a Manager in the one role model (2026-12-04): they draft and approve.
    expect((await call("POST", "/api/invoices", { as: "new.person@gmail.com", unit: "gileara-marketing" })).status).toBe(201);
    const people = (await call("GET", "/api/people", { as: "lead.gileara@gmail.com" })).data.people;
    const added = people.find((p: any) => p.email === "new.person@gmail.com");
    expect(added.roles).toEqual([{ unitId: "gileara-marketing", role: "approver" }]);
    expect(added.access).toEqual([{ unitId: "gileara-marketing", role: "manager", teams: { finance: false, hr: false, procurement: false, inventory: false, projects: false } }]);
    expect((await call("GET", "/api/people", { as: "mark.staff@gmail.com" })).status).toBe(403);
    const revoked = await call("POST", "/api/people/revoke", { as: "lead.gileara@gmail.com", body: { email: "new.person@gmail.com", unitId: "gileara-marketing" } });
    expect(revoked.data.remainingRoles).toBe(0);
    expect((await call("GET", "/api/me", { as: "new.person@gmail.com" })).status).toBe(401);
    expect((await call("POST", "/api/people/revoke", { as: "lead.gileara@gmail.com", body: { email: "lead.gileara@gmail.com", unitId: "gileara" } })).status).toBe(409);
  });
});

describe("expenditure", () => {
  it("check 7: raise, refuse an incomplete submit, number on submit, approve by role, pay by finance", async () => {
    const unit = "gileara-marketing";
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    expect(r.status).toBe(201);
    expect(r.data.number).toBeNull();
    expect(r.data.department).toBe("Gileara Marketing");
    const refused = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(refused.status).toBe(400);
    expect(refused.data.error).toMatch(/transaction type/);
    const saved = await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    expect(saved.data.totals.requested).toBe("400.00");
    const submitted = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(submitted.data.number).toBe(`EXP-GMK-${YEAR}-001`);
    expect(submitted.data.status).toBe("endorsement");
    expect(submitted.data.waiting.role).toBe("approver");
    // Page 1 is locked after submit. The old status shortcut cannot skip finance.
    expect((await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: { payee: "Someone else" } })).status).toBe(409);
    expect((await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "endorse", decision: "Fine" } })).status).toBe(403);
    const endorsed = await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "endorse", decision: "Endorsed" } });
    expect(endorsed.data.status).toBe("verification");
    expect((await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "verify", decision: "Checked" } })).status).toBe(403);
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "verify", decision: "Checked" } });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "authorise", decision: "Authorised", approvedAmount: "400" } });
    const paid = await call("POST", `/api/expenses/${r.data.id}/act`, {
      as: "group.finance@gmail.com",
      unit,
      body: { action: "pay", payment: { recipient: "Print Shop", method: "Bank", date: "2026-11-28", amount: "400" } },
    });
    expect(paid.data.status).toBe("paid");
    expect(paid.data.steps.map((s: any) => s.step)).toEqual(["submit", "endorse", "verify", "authorise", "pay"]);
    // A sibling unit cannot see it, and a second unit's series starts at 001.
    expect((await call("GET", `/api/expenses/${r.data.id}`, { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).status).toBe(404);
    const t = await call("POST", "/api/expenses", { as: "tech.staff@gmail.com", unit: "gileara-technologies" });
    await call("PUT", `/api/expenses/${t.data.id}`, { as: "tech.staff@gmail.com", unit: "gileara-technologies", body: expenseBody });
    expect((await call("POST", `/api/expenses/${t.data.id}/submit`, { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).data.number).toBe(`EXP-GTC-${YEAR}-001`);
    // A requester may pull back their own submitted request.
    expect((await call("POST", `/api/expenses/${t.data.id}/act`, { as: "tech.staff@gmail.com", unit: "gileara-technologies", body: { action: "cancel", decision: "No longer needed" } })).data.status).toBe("cancelled");
  });

  it("drafts can be deleted; only drafts", async () => {
    const unit = "gileara-marketing";
    const d = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    expect((await call("DELETE", `/api/expenses/${d.data.id}`, { as: "mark.staff@gmail.com", unit })).status).toBe(200);
    const list = (await call("GET", "/api/expenses", { as: "mark.staff@gmail.com", unit })).data.requests;
    expect(list.find((x: any) => x.id === d.data.id)).toBeUndefined();
  });
});

describe("online VAT payment", () => {
  it("is off until the switch is on, then records a remittance without calling GRA", async () => {
    const unit = "gileara";
    expect((await call("GET", "/api/vat", { as: "group.finance@gmail.com", unit })).data.enabled).toBe(false);
    expect((await call("POST", "/api/vat/payments", { as: "group.finance@gmail.com", unit, body: { amount: "10", paidOn: "2026-11-28", reference: "PORTAL-1" } })).status).toBe(403);
    const settings = (await call("GET", "/api/settings", { as: "lead.gileara@gmail.com", unit })).data;
    await call("PUT", "/api/settings", { as: "lead.gileara@gmail.com", unit, body: { ...settings, vatRegistered: true, onlineVatPayments: true } });
    const open = await call("GET", "/api/vat", { as: "group.finance@gmail.com", unit });
    expect(open.data.enabled).toBe(true);
    expect((await call("GET", "/api/vat", { as: "mark.staff@gmail.com", unit: "gileara-marketing" })).status).toBe(403);
    const paid = await call("POST", "/api/vat/payments", { as: "group.finance@gmail.com", unit, body: { amount: "25.50", paidOn: "2026-11-28", reference: "PORTAL-1" } });
    expect(paid.status).toBe(201);
    expect(paid.data.remitted).toBe("25.50");
    expect(paid.data.portal).toBe("https://taxpayersportal.com/");
    await call("PUT", "/api/settings", { as: "lead.gileara@gmail.com", unit, body: { ...settings, vatRegistered: false, onlineVatPayments: false } });
  });
});

describe("Finance home", () => {
  it("gives each role its figures in one trip, checked against the contract", async () => {
    const staff = await call("GET", "/api/finance/home", { as: "mark.staff@gmail.com", unit: "gileara-marketing" });
    expect(staff.status).toBe(200);
    expect(FinanceHome.safeParse(staff.data).success).toBe(true);
    expect(staff.data.role).toBe("staff");
    expect(staff.data.vat).toBeNull();
    expect(staff.data.mine.drafts).toBeGreaterThanOrEqual(0);
    const finance = await call("GET", "/api/finance/home", { as: "group.finance@gmail.com", unit: "gileara" });
    expect(finance.status).toBe(200);
    expect(FinanceHome.safeParse(finance.data).success).toBe(true);
    expect(finance.data.waiting.items.length).toBeLessThanOrEqual(8);
    expect((await call("GET", "/api/finance/home", { as: "mark.staff@gmail.com", unit: "gileara" })).status).toBe(404);
  });
});

describe("invoice request", () => {
  it("staff send a ticket; finance accepts it, drafts the invoice (not issued), and the ticket follows it to closing", async () => {
    const unit = "gileara-marketing";
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    expect(created.status).toBe(201);
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Ada Retail", clientEmail: "accounts@ada.example", description: "Flyers as per the agreed proposal", costCentre: "GIL-MKT", lines: [{ description: "Flyers", quantity: "1", unitPrice: "100" }] },
    });
    const sent = await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(sent.data.number).toMatch(/^IRQ-GMK-/);
    expect(sent.data.stage).toBe(0);
    // Staff cannot take finance's steps.
    expect((await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "accept" } })).status).toBe(403);
    const accepted = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "accept" } });
    expect(accepted.data.status).toBe("accepted");
    const before = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.nextNumber;
    const drafted = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "draftInvoice" } });
    expect(drafted.status).toBe(200);
    expect(drafted.data.invoiceStatus).toBe("draft");
    expect(drafted.data.stage).toBe(2);
    // Drafting uses no invoice number.
    expect((await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.nextNumber).toBe(before);
    const invoice = (await call("GET", `/api/invoices/${drafted.data.invoiceId}`, { as: "group.finance@gmail.com", unit })).data;
    expect(invoice.status).toBe("draft");
    expect(invoice.client.email).toBe("accounts@ada.example");
    expect(invoice.lines[0].description).toBe("Flyers");
    // Closing needs the invoice issued.
    expect((await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "close" } })).status).toBe(409);
    const issued = await call("POST", `/api/invoices/${drafted.data.invoiceId}/issue`, { as: "group.finance@gmail.com", unit, body: {} });
    expect(issued.data.number).toMatch(/^GMK-/);
    const after = (await call("GET", `/api/invoice-requests/${created.data.id}`, { as: "mark.staff@gmail.com", unit })).data;
    expect(after.stage).toBe(3);
    expect(after.invoiceNumber).toBe(issued.data.number);
    const delivered = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "delivered", note: "Handed over" } });
    expect(delivered.data.status).toBe("delivered");
    expect(delivered.data.stage).toBe(5);
    const closed = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "close" } });
    expect(closed.data.stage).toBe(6);
    expect(closed.data.steps.map((x: any) => x.step)).toEqual(["submitted", "accepted", "invoiced", "delivered", "closed"]);
    await call("POST", `/api/invoices/${drafted.data.invoiceId}/void`, { as: "group.finance@gmail.com", unit });
  });

  it("finance must say why when sending a ticket back", async () => {
    const unit = "gileara-marketing";
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoice-requests/${created.data.id}`, { as: "mark.staff@gmail.com", unit, body: { clientName: "Back Ltd", description: "Design" } });
    await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect((await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "return" } })).status).toBe(400);
    const back = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "return", decision: "Attach the signed contract" } });
    expect(back.data.status).toBe("returned");
    expect(back.data.steps.at(-1)).toMatchObject({ step: "returned", note: "Attach the signed contract" });
  });
});

describe("currency rates", () => {
  it("loads Bank of Ghana interbank rates for the display switch", async () => {
    const rates = await call("GET", "/api/rates", { as: "mark.staff@gmail.com", unit: "gileara" });
    expect(rates.status).toBe(200);
    expect(rates.data.source).toMatch(/Bank of Ghana/);
    expect(rates.data.rates.USD).toBeGreaterThan(0);
    expect(rates.data.rates.USD).toBeLessThan(1);
  });
});

describe("insights and budget", () => {
  it("ages unpaid invoices and saves a budget without blocking issue", async () => {
    const unit = "gileara-marketing";
    const view = await call("GET", "/api/insights", { as: "mark.staff@gmail.com", unit });
    expect(view.status).toBe(200);
    expect(view.data.ageing).toHaveProperty("current");
    expect(Insights.safeParse(view.data).success).toBe(true);
    const mine = await call("GET", `/api/insights?scope=unit&unit=${unit}&year=${YEAR}`, { as: "mark.staff@gmail.com" });
    expect(mine.data.scope).toBe("unit");
    expect(mine.data.byUnit.every((u: any) => u.unitId === unit)).toBe(true);
    expect((await call("GET", "/api/insights?year=1999", { as: "mark.staff@gmail.com", unit })).status).toBe(400);
    expect((await call("PUT", "/api/budget", { as: "mark.staff@gmail.com", unit, body: { lines: [{ name: "Sales", kind: "income", amount: "1000" }] } })).status).toBe(403);
    const saved = await call("PUT", "/api/budget", { as: "group.finance@gmail.com", unit, body: { lines: [{ name: "Sales", kind: "income", amount: "1000" }, { name: "Print", kind: "spend", amount: "200" }] } });
    expect(saved.status).toBe(200);
    const read = await call("GET", "/api/budget", { as: "mark.staff@gmail.com", unit });
    expect(read.data.budget.income).toBe("1000.00");
    expect(read.data.budget.spend).toBe("200.00");
    expect(read.data.assumption).toMatch(/flagged, but not stopped/);
  });
});

describe("group view", () => {
  it("check 9: figures per unit, rolled up the tree, limited to what the person can see", async () => {
    const boss = (await call("GET", "/api/group", { as: "boss.afh@gmail.com" })).data;
    const byId = Object.fromEntries(boss.units.map((u: any) => [u.id, u]));
    expect(byId["gileara-marketing"].own.invoices).toBe(11);
    expect(byId["gileara-marketing"].own.invoiced).toBe("11000.00");
    expect(byId["gileara-marketing"].own.expenditurePaid).toBe("400.00");
    expect(byId.gileara.own.invoices).toBe(0);
    // Gileara rolls up GTC (10 left after a void), GMK (11) and Academy (1).
    expect(byId.gileara.total.invoices).toBe(22);
    expect(byId.afh.total.invoices).toBe(22);
    expect(byId.afh.total.outstanding).toBe("22000.00");
    const staff = (await call("GET", "/api/group", { as: "mark.staff@gmail.com" })).data;
    expect(staff.units.map((u: any) => u.id)).toEqual(["gileara-marketing"]);
  });
});

// These run last so they do not move the group totals checked above.
describe("fixes", () => {
  const unit = "gileara-marketing";

  it("a request sent back can be submitted again, keeps its number, and is checked again", async () => {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    const submitted = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const number = submitted.data.number;
    expect(number).toMatch(/^EXP-GMK-/);
    const back = await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "sendBack", decision: "Add the quote" } });
    expect(back.data.status).toBe("returned");
    // Emptying a required field is caught on the second submit too.
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...expenseBody, payee: "" } });
    expect((await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "submit" } })).status).toBe(400);
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    const again = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(again.status).toBe(200);
    expect(again.data.status).toBe("endorsement");
    expect(again.data.number).toBe(number);
  });

  it("submitting a draft through act still numbers it", async () => {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    const sent = await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "submit" } });
    expect(sent.data.status).toBe("endorsement");
    expect(sent.data.number).toMatch(/^EXP-GMK-/);
  });

  it("an invoice ticket gets one draft even if finance clicks twice", async () => {
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Twice Ltd", description: "Design", lines: [{ description: "Design", quantity: "1", unitPrice: "500" }] },
    });
    await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const before = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    const [a, b] = await Promise.all([
      call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "draftInvoice" } }),
      call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "draftInvoice" } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const after = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    expect(after).toBe(before + 1);
  });

  it("an invoice ticket with a bad price makes no draft and stays with finance", async () => {
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Typo Ltd", description: "Print", lines: [{ description: "Print", quantity: "1", unitPrice: "abc" }] },
    });
    await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const before = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    const refused = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "draftInvoice" } });
    expect(refused.status).toBe(400);
    expect((await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length).toBe(before);
    const reqs = (await call("GET", "/api/invoice-requests", { as: "group.finance@gmail.com", unit })).data.requests;
    expect(reqs.find((x: any) => x.id === created.data.id).status).toBe("waiting");
  });

  it("drafting from a ticket uses the saved client's TIN, address and withholding", async () => {
    const saved = await call("PUT", "/api/clients", {
      as: "mark.staff@gmail.com",
      unit,
      body: { name: "Saved Client Ltd", address: "Ring Road, Accra", tin: "X0000000099", withholdingAgent: true },
    });
    expect(saved.status).toBe(200);
    const draftFor = async (body: Record<string, unknown>) => {
      const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
      await call("PUT", `/api/invoice-requests/${created.data.id}`, {
        as: "mark.staff@gmail.com",
        unit,
        body: { description: "Work", lines: [{ description: "Work", quantity: "1", unitPrice: "100" }], ...body },
      });
      await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
      const drafted = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "draftInvoice" } });
      expect(drafted.status).toBe(200);
      return (await call("GET", `/api/invoices/${drafted.data.invoiceId}`, { as: "group.finance@gmail.com", unit })).data;
    };
    const byId = await draftFor({ clientName: "Saved Client Ltd", clientId: saved.data.saved });
    expect(byId.client).toMatchObject({ name: "Saved Client Ltd", tin: "X0000000099", address: "Ring Road, Accra" });
    expect(byId.withholdingAgent).toBe(true);
    const byName = await draftFor({ clientName: "saved client ltd" });
    expect(byName.client.tin).toBe("X0000000099");
    const unknown = await draftFor({ clientName: "Walk-in Buyer" });
    expect(unknown.client).toMatchObject({ name: "Walk-in Buyer", tin: "" });
    expect(unknown.withholdingAgent).toBe(false);
  });

  it("ageing counts what is still owed after a part payment", async () => {
    const issued = await issue("mark.staff@gmail.com", unit, "Part Payer", "1000");
    const before = (await call("GET", "/api/insights", { as: "group.finance@gmail.com", unit })).data.ageing;
    const owedBefore = Object.values(before).reduce((s: number, v) => s + Number(v), 0);
    await call("POST", `/api/invoices/${issued.data.id}/receipt`, { as: "group.finance@gmail.com", unit, body: { amountReceived: "400" } });
    const after = (await call("GET", "/api/insights", { as: "group.finance@gmail.com", unit })).data.ageing;
    const owedAfter = Object.values(after).reduce((s: number, v) => s + Number(v), 0);
    expect(owedBefore - owedAfter).toBeCloseTo(400, 2);
  });

  it("group spend uses what finance authorised and paid, not what was asked", async () => {
    const before = (await call("GET", "/api/group", { as: "boss.afh@gmail.com" })).data.units.find((u: any) => u.id === unit).own;
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "endorse", decision: "Ok" } });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "verify", decision: "Ok" } });
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "authorise", decision: "Ok", approvedAmount: "300" } });
    const paid = await call("POST", `/api/expenses/${r.data.id}/act`, {
      as: "group.finance@gmail.com",
      unit,
      body: { action: "pay", payment: { recipient: "Print Shop", method: "Bank", date: "2026-11-28", amount: "250" } },
    });
    expect(paid.data.status).toBe("paid");
    const after = (await call("GET", "/api/group", { as: "boss.afh@gmail.com" })).data.units.find((u: any) => u.id === unit).own;
    expect(Number(after.expenditureApproved) - Number(before.expenditureApproved)).toBeCloseTo(300, 2);
    expect(Number(after.expenditurePaid) - Number(before.expenditurePaid)).toBeCloseTo(250, 2);
  });
});

describe("people, notices, tracker and insights", () => {
  const unit = "gileara-marketing";

  it("each person has a name and a job title, set by themselves or an admin", async () => {
    const before = await call("GET", "/api/me", { as: "mark.staff@gmail.com" });
    expect(before.data).toMatchObject({ email: "mark.staff@gmail.com", name: "", title: "" });
    expect((await call("PUT", "/api/me", { as: "mark.staff@gmail.com", body: { name: "  " } })).status).toBe(400);
    const saved = await call("PUT", "/api/me", { as: "mark.staff@gmail.com", body: { name: "Mark  Mensah", title: "Marketing Officer" } });
    expect(saved.data).toMatchObject({ name: "Mark Mensah", title: "Marketing Officer" });
    const edited = await call("POST", "/api/people/update", { as: "lead.gileara@gmail.com", body: { email: "mark.staff@gmail.com", title: "Senior Marketing Officer" } });
    expect(edited.data.person).toMatchObject({ name: "Mark Mensah", title: "Senior Marketing Officer", active: true });
    const people = (await call("GET", "/api/people", { as: "lead.gileara@gmail.com" })).data;
    expect(people.people.find((p: any) => p.email === "mark.staff@gmail.com")).toMatchObject({ name: "Mark Mensah", title: "Senior Marketing Officer" });
    expect(people.roles.map((r: any) => r.role)).toEqual(["viewer", "staff", "approver", "finance", "admin"]);
  });

  it("an admin can switch off only people whose every role they manage, and never themselves", async () => {
    await person("both.places@gmail.com", "gileara-marketing", "staff");
    await person("both.places@gmail.com", "fortitier", "viewer");
    const refused = await call("POST", "/api/people/update", { as: "lead.gileara@gmail.com", body: { email: "both.places@gmail.com", active: false } });
    expect(refused.status).toBe(403);
    expect((await call("POST", "/api/people/update", { as: "lead.gileara@gmail.com", body: { email: "lead.gileara@gmail.com", active: false } })).status).toBe(409);
    await person("leaving.staff@gmail.com", "gileara-marketing", "staff");
    await signIn("leaving.staff@gmail.com");
    expect((await call("GET", "/api/me", { as: "leaving.staff@gmail.com" })).status).toBe(200);
    expect((await call("POST", "/api/people/update", { as: "lead.gileara@gmail.com", body: { email: "leaving.staff@gmail.com", active: false } })).data.person.active).toBe(false);
    // Their session ends at once.
    expect((await call("GET", "/api/me", { as: "leaving.staff@gmail.com" })).status).toBe(401);
    // A non-admin cannot manage people.
    expect((await call("POST", "/api/people/update", { as: "mark.staff@gmail.com", body: { email: "leaving.staff@gmail.com", active: true } })).status).toBe(404);
  });

  it("submitting tells the approvers, never the requester, and the inbox can be marked read", async () => {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    const sent = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const inbox = (await call("GET", "/api/notifications", { as: "mark.approver@gmail.com" })).data;
    const notice = inbox.notifications.find((n: any) => n.recordId === r.data.id);
    expect(notice.title).toBe(`${sent.data.number} is waiting for endorsement`);
    expect(notice.title).not.toMatch(/\d+\.\d\d/); // no amounts
    expect(notice.read).toBe(false);
    expect(inbox.unread).toBeGreaterThan(0);
    const mine = (await call("GET", "/api/notifications", { as: "mark.staff@gmail.com" })).data.notifications;
    expect(mine.find((n: any) => n.recordId === r.data.id)).toBeUndefined();
    const cleared = (await call("POST", "/api/notifications/read", { as: "mark.approver@gmail.com", body: {} })).data;
    expect(cleared.unread).toBe(0);
    // Sending it back tells the requester.
    await call("POST", `/api/expenses/${r.data.id}/act`, { as: "mark.approver@gmail.com", unit, body: { action: "sendBack", decision: "Add the quote" } });
    const back = (await call("GET", "/api/notifications", { as: "mark.staff@gmail.com" })).data.notifications;
    expect(back.find((n: any) => n.recordId === r.data.id).title).toBe(`${sent.data.number} was sent back to you`);
    // And it is in the activity log, by name.
    const log = (await call("GET", `/api/activity?record=${r.data.id}`, { as: "mark.staff@gmail.com" })).data.activity;
    expect(log.map((a: any) => a.action)).toEqual(["sendBack", "submit"]);
    expect(log[1].actorName).toBe("Mark Mensah");
  });

  it("the tracker shows what needs each person, across their units", async () => {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const draft = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    const staff = (await call("GET", "/api/tracker", { as: "mark.staff@gmail.com" })).data;
    const item = staff.items.find((i: any) => i.id === r.data.id);
    expect(item).toMatchObject({ type: "expense", unitId: unit, statusLabel: "Endorsement", stage: 1, mine: true, actionable: false, nextStep: "Endorsement by an approver", requestedByName: "Mark Mensah" });
    expect(staff.items.find((i: any) => i.id === draft.data.id).actionable).toBe(true);
    const approver = (await call("GET", "/api/tracker", { as: "mark.approver@gmail.com" })).data;
    expect(approver.items.find((i: any) => i.id === r.data.id).actionable).toBe(true);
    // Another person's draft is private.
    expect(approver.items.find((i: any) => i.id === draft.data.id)).toBeUndefined();
    expect(approver.counts.needsMe).toBeGreaterThan(0);
    // A sibling unit's staff see none of it.
    const tech = (await call("GET", "/api/tracker", { as: "tech.staff@gmail.com" })).data;
    expect(tech.items.every((i: any) => i.unitId === "gileara-technologies")).toBe(true);
  });

  it("insights report the year for one unit or for everything the person can see", async () => {
    const all = (await call("GET", "/api/insights", { as: "boss.afh@gmail.com" })).data;
    expect(all.scope).toBe("all");
    expect(all.monthly).toHaveLength(12);
    expect(Number(all.kpis.invoiced)).toBeGreaterThan(0);
    expect(all.kpis).toHaveProperty("dso");
    expect(all.kpis).toHaveProperty("netCash");
    const one = (await call("GET", "/api/insights?scope=unit&unit=gileara-technologies", { as: "boss.afh@gmail.com" })).data;
    expect(one.scope).toBe("unit");
    expect(one.unitCount).toBe(1);
    expect(Number(one.kpis.invoiced)).toBeLessThan(Number(all.kpis.invoiced));
    expect(one.byUnit.every((u: any) => u.unitId === "gileara-technologies")).toBe(true);
    // A unit outside the person's reach falls back to what they can see.
    const staff = (await call("GET", "/api/insights?scope=unit&unit=gileara-technologies", { as: "mark.staff@gmail.com" })).data;
    expect(staff.byUnit.every((u: any) => u.unitId === "gileara-marketing")).toBe(true);
  });

  it("a save over a newer change by someone else is refused", async () => {
    const d = await call("POST", "/api/invoices", { as: "mark.staff@gmail.com", unit });
    const first = await call("PUT", `/api/invoices/${d.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...draft("First"), expectedUpdatedAt: d.data.updatedAt } });
    expect(first.status).toBe(200);
    // A second person still holding the old copy.
    const stale = await call("PUT", `/api/invoices/${d.data.id}`, { as: "mark.approver@gmail.com", unit, body: { ...draft("Second"), expectedUpdatedAt: d.data.updatedAt } });
    expect(stale.status).toBe(409);
    expect(stale.data.error).toMatch(/Someone else saved this draft/);
    expect((await call("GET", `/api/invoices/${d.data.id}`, { as: "mark.staff@gmail.com", unit })).data.client.name).toBe("First");
  });

  it("the web app signs in with an HttpOnly cookie that only its own pages can use to change data", async () => {
    const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "mark.staff@gmail.com", web: true }) });
    const cookie = res.headers.get("Set-Cookie") || "";
    const body = (await res.json()) as any;
    expect(body.token).toBeUndefined();
    expect(cookie).toMatch(/^centra_session=[\w-]{20,}; Path=\/; HttpOnly; Secure; SameSite=Strict/);
    const jar = cookie.split(";")[0];
    const me = await mf.dispatchFetch("http://localhost/api/me", { headers: { Cookie: jar } });
    expect(me.status).toBe(200);
    const fromElsewhere = await mf.dispatchFetch("http://localhost/api/me", { method: "PUT", headers: { Cookie: jar, Origin: "https://evil.example", "Content-Type": "application/json" }, body: JSON.stringify({ name: "Hacked" }) });
    expect(fromElsewhere.status).toBe(401);
    const fromApp = await mf.dispatchFetch("http://localhost/api/me", { method: "PUT", headers: { Cookie: jar, Origin: "http://localhost", "Content-Type": "application/json" }, body: JSON.stringify({ name: "Mark Mensah" }) });
    expect(fromApp.status).toBe(200);
    const out = await mf.dispatchFetch("http://localhost/auth/signout", { method: "POST", headers: { Cookie: jar, Origin: "http://localhost" } });
    expect(out.headers.get("Set-Cookie")).toMatch(/Max-Age=0/);
    expect((await mf.dispatchFetch("http://localhost/api/me", { headers: { Cookie: jar } })).status).toBe(401);
  });
});

describe("receipts ledger", () => {
  const unit = "gileara-marketing";
  const fin = "group.finance@gmail.com";
  const pay = (id: string, body: Record<string, unknown>, as = fin) => call("POST", `/api/invoices/${id}/payments`, { as, unit, body });

  it("records part payments with their own date, method and reference, then marks the invoice paid on the last one", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Ledger Client", "1000")).data;
    const first = await pay(inv.id, { receivedOn: "2026-11-14", amount: "400", method: "momo", reference: "MP2611140001" });
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ status: "issued", amountReceived: "400.00" });
    expect(first.data.totals.balanceDue).toBe("600.00");
    expect(first.data.receipts).toHaveLength(1);
    expect(Invoice.safeParse(first.data).success).toBe(true);
    expect(first.data.receipts[0]).toMatchObject({ receivedOn: "2026-11-14", amount: "400.00", method: "momo", methodLabel: "Mobile money", reference: "MP2611140001", recordedBy: fin, reversed: false });
    const second = await pay(inv.id, { receivedOn: "2026-11-20", amount: "600.00", method: "bank" });
    expect(second.data).toMatchObject({ status: "paid", paidOn: "2026-11-20", amountReceived: "1000.00" });
    expect(second.data.totals.balanceDue).toBe("0.00");
    expect((await pay(inv.id, { receivedOn: "2026-11-21", amount: "1" })).status).toBe(409);
    // The invoice list carries what an export needs without opening each invoice.
    const listing = (await call("GET", "/api/invoices", { as: fin, unit })).data;
    expect(InvoiceListing.safeParse(listing).success).toBe(true);
    const listed = listing.invoices.find((i: any) => i.id === inv.id);
    expect(listed).toMatchObject({ status: "paid", clientTin: "C001", dueDate: "2026-11-26", paidOn: "2026-11-20", received: "1000.00", balance: "0.00", gross: "1000.00" });
    expect(listed.issuedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const log = (await call("GET", `/api/activity?unit=${unit}&record=${inv.id}`, { as: fin })).data;
    expect(JSON.stringify(log)).toMatch(/now paid in full/);
  });

  it("refuses more than the balance, a future date, an unknown method, and staff", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Careful Client", "500")).data;
    const over = await pay(inv.id, { receivedOn: "2026-11-14", amount: "500.01" });
    expect(over.status).toBe(400);
    expect(over.data.error).toMatch(/balance due of GHS 500.00/);
    expect((await pay(inv.id, { receivedOn: "2999-01-01", amount: "10" })).status).toBe(400);
    expect((await pay(inv.id, { receivedOn: "2026-11-14", amount: "10", method: "barter" })).status).toBe(400);
    expect((await pay(inv.id, { receivedOn: "2026-11-14", amount: "0" })).status).toBe(400);
    expect((await pay(inv.id, { receivedOn: "2026-11-14", amount: "10" }, "mark.staff@gmail.com")).status).toBe(403);
    const blank = await call("POST", "/api/invoices", { as: "mark.staff@gmail.com", unit });
    expect((await pay(blank.data.id, { receivedOn: "2026-11-14", amount: "10" })).status).toBe(409);
  });

  it("a reversal keeps the row, needs a reason, and takes a paid invoice back to issued", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Reversal Client", "300")).data;
    const paid = await pay(inv.id, { receivedOn: "2026-11-15", amount: "300", method: "cheque", reference: "CHQ 104" });
    expect(paid.data.status).toBe("paid");
    const rid = paid.data.receipts[0].id;
    expect((await call("POST", `/api/invoices/${inv.id}/payments/${rid}/reverse`, { as: fin, unit, body: { reason: " " } })).status).toBe(400);
    const back = await call("POST", `/api/invoices/${inv.id}/payments/${rid}/reverse`, { as: fin, unit, body: { reason: "Cheque bounced" } });
    expect(back.status).toBe(200);
    expect(back.data).toMatchObject({ status: "issued", amountReceived: "0.00" });
    expect(back.data.paidOn).toBeUndefined();
    expect(back.data.receipts[0]).toMatchObject({ reversed: true, reversalReason: "Cheque bounced", reversedBy: fin });
    expect((await call("POST", `/api/invoices/${inv.id}/payments/${rid}/reverse`, { as: fin, unit, body: { reason: "Again" } })).status).toBe(409);
  });

  it("Mark paid records the balance as a payment on that date", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Mark Paid Client", "800")).data;
    await pay(inv.id, { receivedOn: "2026-11-13", amount: "200", method: "cash" });
    const done = await call("POST", `/api/invoices/${inv.id}/pay`, { as: fin, unit, body: { paidOn: "2026-11-18" } });
    expect(done.data).toMatchObject({ status: "paid", paidOn: "2026-11-18", amountReceived: "800.00" });
    expect(done.data.receipts.map((r: any) => [r.receivedOn, r.amount, r.method])).toEqual([
      ["2026-11-13", "200.00", "cash"],
      ["2026-11-18", "600.00", "bank"],
    ]);
  });

  it("the older amount-received box still works: a higher total is the difference, a lower one is refused", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Older App Client", "1000")).data;
    const r1 = await call("POST", `/api/invoices/${inv.id}/receipt`, { as: fin, unit, body: { amountReceived: "250" } });
    expect(r1.data.amountReceived).toBe("250.00");
    const r2 = await call("POST", `/api/invoices/${inv.id}/receipt`, { as: fin, unit, body: { amountReceived: "400" } });
    expect(r2.data.receipts.map((r: any) => r.amount)).toEqual(["250.00", "150.00"]);
    expect((await call("POST", `/api/invoices/${inv.id}/receipt`, { as: fin, unit, body: { amountReceived: "100" } })).status).toBe(409);
  });

  it("money typed on the draft becomes the first receipt when it is issued", async () => {
    const d = await call("POST", "/api/invoices", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoices/${d.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...draft("Deposit Client", "900"), amountReceived: "300" } });
    const issued = await call("POST", `/api/invoices/${d.data.id}/issue`, { as: fin, unit });
    expect(issued.data).toMatchObject({ status: "issued", amountReceived: "300.00" });
    expect(issued.data.receipts).toHaveLength(1);
    expect(issued.data.receipts[0]).toMatchObject({ amount: "300.00", note: "Received before the invoice was issued" });
  });

  it("lists a unit's receipts with the invoice and a total that leaves out reversals", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Listing Client", "100")).data;
    const a = await pay(inv.id, { receivedOn: "2026-10-02", amount: "60", method: "bank", reference: "TRF-1" });
    await pay(inv.id, { receivedOn: "2026-10-03", amount: "40", method: "momo" });
    await call("POST", `/api/invoices/${inv.id}/payments/${a.data.receipts[0].id}/reverse`, { as: fin, unit, body: { reason: "Wrong client" } });
    const list = await call("GET", "/api/receipts?from=2026-10-01&to=2026-10-31", { as: "mark.staff@gmail.com", unit });
    expect(list.status).toBe(200);
    expect(PaymentsReceived.safeParse(list.data).success).toBe(true);
    expect(list.data.receipts.map((r: any) => [r.receivedOn, r.amount, r.reversed, r.invoiceNumber, r.client])).toEqual([
      ["2026-10-03", "40.00", false, inv.number, "Listing Client"],
      ["2026-10-02", "60.00", true, inv.number, "Listing Client"],
    ]);
    expect(list.data.total).toBe("40.00");
  });

  it("insights puts money received in the month it arrived", async () => {
    const before = (await call("GET", "/api/insights?year=2026", { as: fin, unit })).data.monthly;
    const inv = (await issue("mark.staff@gmail.com", unit, "Monthly Client", "700")).data;
    await pay(inv.id, { receivedOn: "2026-03-09", amount: "700" });
    const after = (await call("GET", "/api/insights?year=2026", { as: fin, unit })).data.monthly;
    const march = (m: any[]) => Number(m.find((x) => x.month === "2026-03").received);
    expect(march(after) - march(before)).toBeCloseTo(700, 2);
  });

  it("brings forward an amount received from before the ledger as one receipt", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Legacy Client", "1000")).data;
    // Make it look like a record from before 0.11: a figure on the invoice, no receipts.
    await db.prepare("UPDATE invoices SET data = json_set(data, '$.amountReceived', '350.00') WHERE id = ?").bind(inv.id).run();
    const sql = readFileSync(`${root}migrations/0010_receipts.sql`, "utf8").replace(/--.*$/gm, "");
    const backfill = sql.slice(sql.indexOf("INSERT INTO receipts")).trim().replace(/;$/, "");
    await db.prepare(`${backfill} AND id = ?`).bind(inv.id).run();
    const got = await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit });
    expect(got.data.receipts).toHaveLength(1);
    expect(got.data.receipts[0]).toMatchObject({ amount: "350.00", method: "other", note: "Brought forward from before the receipts ledger" });
  });
});

describe("attachments", () => {
  const unit = "gileara-marketing";
  const fin = "group.finance@gmail.com";
  const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

  async function upload(as: string, kind: string, record: string, name: string, bytes: Uint8Array, at = unit) {
    const res = await mf.dispatchFetch(`http://localhost/api/attachments?kind=${kind}&record=${record}&name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens[as]}`, "X-Unit": at, "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    return { status: res.status, data: (await res.json()) as any };
  }

  async function draftExpense() {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    return r.data.id as string;
  }

  it("a file on an expenditure request is stored, listed, counts as its evidence, and downloads unchanged", async () => {
    const id = await draftExpense();
    const up = await upload("mark.staff@gmail.com", "expense", id, "Print Shop quote.pdf", PDF);
    expect(up.status).toBe(201);
    expect(up.data).toMatchObject({ name: "Print Shop quote.pdf", contentType: "application/pdf", size: PDF.length, uploadedBy: "mark.staff@gmail.com", removed: false });
    expect(up.data.sha256).toMatch(/^[0-9a-f]{64}$/);
    const list = await call("GET", `/api/attachments?kind=expense&record=${id}`, { as: "mark.approver@gmail.com", unit });
    expect(list.data).toMatchObject({ storage: true, closed: false });
    expect(list.data.attachments.map((a: any) => a.name)).toEqual(["Print Shop quote.pdf"]);
    const expense = (await call("GET", `/api/expenses/${id}`, { as: "mark.staff@gmail.com", unit })).data;
    expect(expense.documents).toBe("attached");
    expect(expense.evidence.map((e: any) => e.name)).toContain("Print Shop quote.pdf");
    const file = await mf.dispatchFetch(`http://localhost/api/attachments/${up.data.id}`, { headers: { Authorization: `Bearer ${tokens[fin]}`, "X-Unit": unit } });
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Type")).toBe("application/pdf");
    expect(file.headers.get("Content-Disposition")).toMatch(/^attachment; filename="Print Shop quote.pdf"/);
    expect(file.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PDF);
    const log = (await call("GET", `/api/activity?unit=${unit}&record=${id}`, { as: fin })).data;
    expect(JSON.stringify(log)).toMatch(/Added a file/);
  });

  it("refuses unknown types, renamed files, empty and oversized files, and folder tricks in the name", async () => {
    const id = await draftExpense();
    expect((await upload("mark.staff@gmail.com", "expense", id, "setup.exe", PDF)).status).toBe(400);
    const fake = await upload("mark.staff@gmail.com", "expense", id, "invoice.pdf", new TextEncoder().encode("MZ not a pdf"));
    expect(fake.status).toBe(400);
    expect(fake.data.error).toMatch(/not really a \.pdf/);
    expect((await upload("mark.staff@gmail.com", "expense", id, "empty.pdf", new Uint8Array())).status).toBe(400);
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect((await upload("mark.staff@gmail.com", "expense", id, "big.pdf", big)).status).toBe(413);
    const odd = await upload("mark.staff@gmail.com", "expense", id, "../../etc/Receipt: March.png", PNG);
    expect(odd.status).toBe(201);
    expect(odd.data.name).toBe("Receipt March.png");
  });

  it("keeps files to their unit and record", async () => {
    const id = await draftExpense();
    await upload("mark.staff@gmail.com", "expense", id, "quote.pdf", PDF);
    // A sibling unit's staff cannot see them (the unit itself is not available to them).
    expect((await call("GET", `/api/attachments?kind=expense&record=${id}`, { as: "tech.staff@gmail.com", unit })).status).toBe(404);
    // Naming the record under another unit does not find it.
    expect((await call("GET", `/api/attachments?kind=expense&record=${id}`, { as: "tech.staff@gmail.com", unit: "gileara-technologies" })).status).toBe(404);
    expect((await upload("tech.staff@gmail.com", "expense", id, "x.pdf", PDF, "gileara-technologies")).status).toBe(404);
    expect((await call("GET", `/api/attachments?kind=other&record=${id}`, { as: fin, unit })).status).toBe(400);
  });

  it("only the person who added a file, or finance, removes it; a removed file is hidden, not destroyed", async () => {
    const id = await draftExpense();
    const up = await upload("mark.staff@gmail.com", "expense", id, "wrong.pdf", PDF);
    expect((await call("POST", `/api/attachments/${up.data.id}/remove`, { as: "mark.approver@gmail.com", unit })).status).toBe(403);
    const gone = await call("POST", `/api/attachments/${up.data.id}/remove`, { as: fin, unit });
    expect(gone.data).toMatchObject({ removed: true, removedBy: fin });
    expect((await call("GET", `/api/attachments?kind=expense&record=${id}`, { as: fin, unit })).data.attachments).toEqual([]);
    expect((await mf.dispatchFetch(`http://localhost/api/attachments/${up.data.id}`, { headers: { Authorization: `Bearer ${tokens[fin]}`, "X-Unit": unit } })).status).toBe(404);
    const kept = await db.prepare("SELECT removed_by FROM attachments WHERE id = ?").bind(up.data.id).first<{ removed_by: string }>();
    expect(kept?.removed_by).toBe(fin);
  });

  it("invoices and invoice requests take files too, and a void invoice's files are frozen", async () => {
    const inv = (await issue("mark.staff@gmail.com", unit, "Attach Client", "500")).data;
    const signed = await upload("mark.staff@gmail.com", "invoice", inv.id, "Signed delivery note.pdf", PDF);
    expect(signed.status).toBe(201);
    const req = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    expect((await upload("mark.staff@gmail.com", "request", req.data.id, "Purchase order.png", PNG)).status).toBe(201);
    await call("POST", `/api/invoices/${inv.id}/void`, { as: fin, unit });
    expect((await upload("mark.staff@gmail.com", "invoice", inv.id, "late.pdf", PDF)).status).toBe(409);
    expect((await call("POST", `/api/attachments/${signed.data.id}/remove`, { as: fin, unit })).status).toBe(409);
    expect((await call("GET", `/api/attachments?kind=invoice&record=${inv.id}`, { as: fin, unit })).data).toMatchObject({ closed: true });
  });
});

describe("controls: approval rules, stand-ins, digest", () => {
  const unit = "gileara-technologies";
  const fin = "group.finance@gmail.com";
  const boss = "boss.afh@gmail.com";
  const act = (as: string, id: string, body: Record<string, unknown>, at = unit) => call("POST", `/api/expenses/${id}/act`, { as, unit: at, body });

  async function toAuthorisation(at = unit, as = "tech.staff@gmail.com") {
    const r = await call("POST", "/api/expenses", { as, unit: at });
    await call("PUT", `/api/expenses/${r.data.id}`, { as, unit: at, body: expenseBody });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as, unit: at });
    await act(fin, r.data.id, { action: "endorse", decision: "Ok" }, at);
    const verified = await act(fin, r.data.id, { action: "verify", decision: "Checked" }, at);
    return verified.data;
  }

  it("only an admin sets rules; tiers are checked, sorted, and kept to the unit and those beneath", async () => {
    expect((await call("PUT", "/api/approval-rules", { as: fin, unit, body: { tiers: [] } })).status).toBe(403);
    const bad = await call("PUT", "/api/approval-rules", { as: "lead.gileara@gmail.com", unit, body: { tiers: [{ over: "300", label: "Director", approvers: ["nobody@gmail.com"] }] } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/switched on/);
    const saved = await call("PUT", "/api/approval-rules", {
      as: "lead.gileara@gmail.com",
      unit,
      body: { tiers: [{ over: "50,000", label: "Group FD", approvers: [fin] }, { over: "300", label: "Director", approvers: [boss] }] },
    });
    expect(saved.status).toBe(200);
    expect(saved.data.tiers.map((t: any) => [t.over, t.label])).toEqual([["300.00", "Director"], ["50000.00", "Group FD"]]);
    expect(saved.data.own).toBe(true);
    expect((await call("GET", "/api/approval-rules", { as: fin, unit: "gileara-marketing" })).data.tiers).toEqual([]);
  });

  it("a request over a tier waits for the named signer before finance can authorise it", async () => {
    const exp = await toAuthorisation();
    expect(exp.status).toBe("authorisation");
    expect(exp.signoffsNeeded.map((t: any) => t.label)).toEqual(["Director"]);
    const notice = (await call("GET", "/api/notifications", { as: boss })).data.notifications[0];
    expect(notice.title).toBe(`${exp.number} is waiting for your sign-off`);
    const blocked = await act(fin, exp.id, { action: "authorise", decision: "Ok", approvedAmount: "400" });
    expect(blocked.status).toBe(409);
    expect(blocked.data.error).toMatch(/sign-off from Director/);
    // Not named: refused. The body cannot claim a tier or a stand-in.
    expect((await act(fin, exp.id, { action: "signOff", tier: "Director", decision: "Yes", signoff: { tier: "Director" } })).status).toBe(403);
    expect((await act(boss, exp.id, { action: "signOff", tier: "Group FD", decision: "Yes" })).status).toBe(409);
    const signed = await act(boss, exp.id, { action: "signOff", tier: "Director", decision: "Approved" });
    expect(signed.status).toBe(200);
    expect(signed.data.status).toBe("authorisation");
    expect(signed.data.signoffsNeeded).toEqual([]);
    expect(signed.data.signoffs[0]).toMatchObject({ tier: "Director", by: boss, onBehalfOf: "" });
    const done = await act(fin, exp.id, { action: "authorise", decision: "Ok", approvedAmount: "400" });
    expect(done.data.status).toBe("payment");
    // Sending back clears sign-offs, since the amount may change.
    const again = await toAuthorisation();
    await act(boss, again.id, { action: "signOff", tier: "Director", decision: "Approved" });
    const back = await act(fin, again.id, { action: "sendBack", decision: "Fix the quantity" });
    expect(back.data.signoffs).toEqual([]);
  });

  it("a stand-in gets the away person's notices and roles for the dates set, and gives their sign-offs", async () => {
    const today = new Date(Date.now() + 0).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
    expect((await call("POST", "/api/stand-ins", { as: "mark.approver@gmail.com", body: { standIn: "mark.approver@gmail.com", startsOn: today, endsOn: today } })).status).toBe(400);
    expect((await call("POST", "/api/stand-ins", { as: "tech.staff@gmail.com", body: { person: boss, standIn: "tech.staff@gmail.com", startsOn: today, endsOn: today } })).status).toBe(403);
    // Before: tech staff cannot see marketing.
    expect((await call("GET", "/api/expenses", { as: "tech.staff@gmail.com", unit: "gileara-marketing" })).status).toBe(404);
    const cover = await call("POST", "/api/stand-ins", { as: "mark.approver@gmail.com", body: { standIn: "tech.staff@gmail.com", startsOn: today, endsOn: today, note: "Leave" } });
    expect(cover.status).toBe(201);
    expect(cover.data).toMatchObject({ person: "mark.approver@gmail.com", standIn: "tech.staff@gmail.com", state: "active" });
    // Marketing staff submits; the stand-in hears and can endorse.
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit: "gileara-marketing" });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit: "gileara-marketing", body: expenseBody });
    const sent = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit: "gileara-marketing" });
    const heard = (await call("GET", "/api/notifications", { as: "tech.staff@gmail.com" })).data.notifications.map((n: any) => n.title);
    expect(heard).toContain(`${sent.data.number} is waiting for endorsement`);
    const endorsed = await act("tech.staff@gmail.com", r.data.id, { action: "endorse", decision: "Ok while Mark is away" }, "gileara-marketing");
    expect(endorsed.data.status).toBe("verification");
    // A stand-in never borrows admin...
    const bossCover = await call("POST", "/api/stand-ins", { as: boss, body: { standIn: "lead.gileara@gmail.com", startsOn: today, endsOn: today } });
    expect(bossCover.status).toBe(201);
    expect((await call("PUT", "/api/approval-rules", { as: "lead.gileara@gmail.com", unit: "afh", body: { tiers: [] } })).status).toBe(403);
    // ...but gives the boss's sign-off, recorded as on the boss's behalf.
    const exp = await toAuthorisation();
    const signed = await act("lead.gileara@gmail.com", exp.id, { action: "signOff", tier: "Director", decision: "Approved for the director" });
    expect(signed.data.signoffs[0]).toMatchObject({ by: "lead.gileara@gmail.com", onBehalfOf: boss });
    // Cancelling ends it at once.
    await call("POST", `/api/stand-ins/${cover.data.id}/cancel`, { as: "mark.approver@gmail.com" });
    await call("POST", `/api/stand-ins/${bossCover.data.id}/cancel`, { as: boss });
    expect((await call("GET", "/api/expenses", { as: "tech.staff@gmail.com", unit: "gileara-marketing" })).status).toBe(404);
    const list = (await call("GET", "/api/stand-ins", { as: "mark.approver@gmail.com" })).data.standIns;
    expect(list.find((s: any) => s.id === cover.data.id).state).toBe("cancelled");
  });

  it("someone on the daily digest keeps notices in the app, and the digest run marks them sent", async () => {
    const me = await call("PUT", "/api/me", { as: "mark.staff@gmail.com", body: { digest: "daily" } });
    expect(me.data.digest).toBe("daily");
    expect((await call("PUT", "/api/me", { as: "mark.staff@gmail.com", body: { digest: "weekly" } })).status).toBe(400);
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "0 6 * * *" });
    const row = await db.prepare("SELECT digest_sent_at FROM users WHERE email = 'mark.staff@gmail.com'").first<{ digest_sent_at: string }>();
    expect(row?.digest_sent_at).toBeTruthy();
    await call("PUT", "/api/me", { as: "mark.staff@gmail.com", body: { digest: "instant" } });
  });
});

describe("suppliers, withholding and bank reconciliation", () => {
  const unit = "gileara-marketing";
  const fin = "group.finance@gmail.com";
  const act = (as: string, id: string, body: Record<string, unknown>) => call("POST", `/api/expenses/${id}/act`, { as, unit, body });
  const month = new Date().toISOString().slice(0, 7);
  const today = new Date().toISOString().slice(0, 10);

  async function paidExpense(supplierId: string, whtRate = "7.5", amount = "400") {
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...expenseBody, supplierId } });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    await act("mark.approver@gmail.com", r.data.id, { action: "endorse", decision: "Ok" });
    await act(fin, r.data.id, { action: "verify", decision: "Checked" });
    await act(fin, r.data.id, { action: "authorise", decision: "Ok", approvedAmount: "400" });
    const paid = await act(fin, r.data.id, { action: "pay", payment: { recipient: "Print Shop", method: "Bank", date: today, amount, whtRate } });
    return paid.data;
  }

  it("finance keeps suppliers on the legal company, shared by its units; TINs are unique", async () => {
    expect((await call("POST", "/api/suppliers", { as: "mark.staff@gmail.com", unit, body: { name: "Print Shop" } })).status).toBe(403);
    const added = await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Print Shop", tin: "x0000000009", whtCode: "services", momoNumber: "0000000000" } });
    expect(added.status).toBe(201);
    expect(added.data).toMatchObject({ name: "Print Shop", tin: "X0000000009", whtCode: "services", active: true });
    // Technologies sits under the same legal company, so it sees the supplier.
    const seen = await call("GET", "/api/suppliers", { as: "tech.staff@gmail.com", unit: "gileara-technologies" });
    expect(seen.data.suppliers.map((s: any) => s.name)).toContain("Print Shop");
    expect((await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Copy", tin: "X0000000009" } })).status).toBe(409);
    expect((await call("POST", "/api/suppliers", { as: fin, unit, body: { name: "Bad", whtCode: "made-up" } })).status).toBe(400);
  });

  it("withholding is listed by month with the supplier's TIN, and a certificate is available for each payment", async () => {
    const supplier = (await call("GET", "/api/suppliers", { as: fin, unit })).data.suppliers.find((s: any) => s.name === "Print Shop");
    const paid = await paidExpense(supplier.id);
    expect(paid.payment).toMatchObject({ withheld: "30.00", net: "370.00" });
    const reg = await call("GET", `/api/withholding?month=${month}`, { as: fin, unit });
    const row = reg.data.rows.find((r: any) => r.id === paid.id);
    expect(row).toMatchObject({ supplierName: "Print Shop", supplierTin: "X0000000009", gross: "400.00", withheld: "30.00" });
    expect(reg.data.dueOn.slice(8)).toBe("15");
    const cert = await call("GET", `/api/withholding/${paid.id}/certificate`, { as: fin, unit });
    expect(cert.data).toMatchObject({ supplierTin: "X0000000009", withheld: "30.00", net: "370.00", certificateNumber: `WHT-${paid.number}` });
    expect((await call("GET", `/api/withholding?month=${month}`, { as: "mark.approver@gmail.com", unit })).status).toBe(403);
  });

  it("imports a statement once, matches money in and out, and reconciles the request", async () => {
    const acct = await call("POST", "/api/bank/accounts", { as: fin, unit, body: { kind: "bank", name: "Sample Bank current", openingOn: `${month}-01`, opening: "1,000.00" } });
    expect(acct.status).toBe(201);
    // A part payment on an invoice, to match money in.
    const inv = (await issue("mark.staff@gmail.com", unit, "Bank Client", "200")).data;
    const receipt = await call("POST", `/api/invoices/${inv.id}/payments`, { as: fin, unit, body: { amount: "123.45", receivedOn: today, method: "bank", reference: "TRF-77" } });
    expect(receipt.status).toBe(201);
    const supplier = (await call("GET", "/api/suppliers", { as: fin, unit })).data.suppliers[0];
    const paid = await paidExpense(supplier.id, "0", "333.33");
    const d = today.split("-").reverse().join("/");
    const csv = `Sample Bank\nDate,Narration,Reference,Debit,Credit\n${d},Inward TRF-77,R1,,123.45\n${d},Print Shop,R2,333.33,\n${d},Charges,R3,12.50,\n${d},Charges,R3,12.50,\n`;
    const preview = await call("POST", `/api/bank/accounts/${acct.data.id}/import`, { as: fin, unit, body: { csv } });
    expect(preview.data).toMatchObject({ count: 4, mapping: { date: 0, description: 1, debit: 3, credit: 4, skip: 2 } });
    const done = await call("POST", `/api/bank/accounts/${acct.data.id}/import`, { as: fin, unit, body: { csv, mapping: preview.data.mapping, fileName: "dec.csv" } });
    expect(done.data).toMatchObject({ added: 4, duplicates: 0, matched: 2 });
    const again = await call("POST", `/api/bank/accounts/${acct.data.id}/import`, { as: fin, unit, body: { csv, mapping: preview.data.mapping } });
    expect(again.data).toMatchObject({ added: 0, duplicates: 4 });
    const expense = (await call("GET", `/api/expenses/${paid.id}`, { as: fin, unit })).data;
    expect(expense.status).toBe("reconciled");
    const lines = (await call("GET", `/api/bank/accounts/${acct.data.id}/lines?show=unmatched`, { as: fin, unit })).data.lines;
    expect(lines.map((l: any) => l.amount)).toEqual(["-12.50", "-12.50"]);
    expect((await call("POST", `/api/bank/lines/${lines[0].id}/match`, { as: fin, unit, body: { kind: "other" } })).status).toBe(400);
    await call("POST", `/api/bank/lines/${lines[0].id}/match`, { as: fin, unit, body: { kind: "other", note: "Bank charges" } });
    // Wrong amount and already-matched items are refused.
    const receiptId = receipt.data.receipts?.[0]?.id || (await call("GET", `/api/invoices/${inv.id}`, { as: fin, unit })).data.receipts[0].id;
    expect((await call("POST", `/api/bank/lines/${lines[1].id}/match`, { as: fin, unit, body: { kind: "receipt", id: receiptId } })).status).toBe(409);
    const accounts = (await call("GET", "/api/bank/accounts", { as: fin, unit })).data;
    expect(accounts.accounts[0]).toMatchObject({ balance: "765.12", unmatched: 1, lines: 4 });
    expect((await call("GET", "/api/bank/accounts", { as: "mark.staff@gmail.com", unit })).status).toBe(403);
  });
});

describe("VAT return worksheet and budget lines", () => {
  const unit = "gileara-marketing";
  const fin = "group.finance@gmail.com";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const month = today.slice(0, 7);
  const act = (as: string, id: string, body: Record<string, unknown>) => call("POST", `/api/expenses/${id}/act`, { as, unit, body });

  it("adds up output tax on the month's invoices, input VAT on the month's payments, and the due date", async () => {
    await db.prepare("UPDATE settings SET data = json_set(data, '$.vatRegistered', json('true')) WHERE entity_id = 'gileara'").run();
    const before = (await call("GET", `/api/tax/vat-return?month=${month}`, { as: fin, unit })).data;
    const inv = (await issue("mark.staff@gmail.com", unit, "VAT Client", "1000")).data;
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: expenseBody });
    await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    await act("mark.approver@gmail.com", r.data.id, { action: "endorse", decision: "Ok" });
    await act(fin, r.data.id, { action: "verify", decision: "Ok" });
    await act(fin, r.data.id, { action: "authorise", decision: "Ok", approvedAmount: "400" });
    await act(fin, r.data.id, { action: "pay", payment: { recipient: "Print Shop", method: "Bank", date: today, amount: "400", inputVat: "52.17" } });
    const ret = await call("GET", `/api/tax/vat-return?month=${month}`, { as: fin, unit });
    expect(ret.status).toBe(200);
    const row = ret.data.sales.find((s: any) => s.id === inv.id);
    expect(row).toMatchObject({ client: "VAT Client", taxable: inv.totals.taxable, vat: inv.totals.vat });
    const cents = (v: string) => Math.round(Number(v) * 100);
    expect(cents(ret.data.summary.output) - cents(before.summary.output)).toBe(cents(inv.totals.nhil) + cents(inv.totals.getfund) + cents(inv.totals.vat));
    expect(cents(ret.data.summary.input) - cents(before.summary.input)).toBe(5217);
    expect(cents(ret.data.summary.payable)).toBe(cents(ret.data.summary.output) - cents(ret.data.summary.input));
    expect(ret.data.purchases.map((p: any) => p.id)).toContain(r.data.id);
    expect(new Date(`${ret.data.dueOn}T00:00:00Z`).getUTCDay()).not.toBe(0);
    expect((await call("GET", `/api/tax/vat-return?month=${month}`, { as: "mark.approver@gmail.com", unit })).status).toBe(403);
    expect((await call("GET", "/api/tax/vat-return?month=2026-13", { as: fin, unit })).status).toBe(400);
  });

  it("phases a line by month, shows what requests use, and blocks going over when the budget says so", async () => {
    const year = Number(today.slice(0, 4));
    const months = Array.from({ length: 12 }, () => "100.00");
    const bad = await call("PUT", "/api/budget", { as: fin, unit, body: { year, lines: [{ name: "Printing", kind: "spend", amount: "999", months }] } });
    expect(bad.status).toBe(400);
    const saved = await call("PUT", "/api/budget", { as: fin, unit, body: { year, control: "block", lines: [{ name: "Printing", kind: "spend", months }, { name: "Fees", kind: "income", amount: "1200" }] } });
    expect(saved.data).toMatchObject({ control: "block" });
    expect(saved.data.lines[1].months[11]).toBe("100.00");
    // A request for 400 needed in January would exceed January's 100.
    const r = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...expenseBody, budgetLine: "printing", dateRequired: `${year}-01-15` } });
    const draft = (await call("GET", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit })).data;
    expect(draft.budgetCheck).toMatchObject({ line: "Printing", found: true, over: true, toDate: "100.00", control: "block" });
    const refused = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toMatch(/over its budget to the end of January/);
    // Needed in December, the whole year's 1,200 is available.
    await call("PUT", `/api/expenses/${r.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...expenseBody, budgetLine: "Printing", dateRequired: `${year}-12-15` } });
    const sent = await call("POST", `/api/expenses/${r.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(sent.status).toBe(200);
    expect(sent.data.budgetCheck).toMatchObject({ over: false, available: "1200.00" });
    const budget = (await call("GET", "/api/budget", { as: fin, unit })).data;
    const line = budget.lines.find((l: any) => l.name === "Printing");
    expect(line).toMatchObject({ requested: "400.00", committed: "0.00", spent: "0.00", left: "1200.00" });
    await act("mark.approver@gmail.com", r.data.id, { action: "endorse", decision: "Ok" });
    await act(fin, r.data.id, { action: "verify", decision: "Ok" });
    await act(fin, r.data.id, { action: "authorise", decision: "Ok", approvedAmount: "400" });
    const after = (await call("GET", "/api/budget", { as: fin, unit })).data.lines.find((l: any) => l.name === "Printing");
    expect(after).toMatchObject({ requested: "0.00", committed: "400.00", left: "800.00" });
    // With "warn", the same over-budget request is flagged but goes through.
    await call("PUT", "/api/budget", { as: fin, unit, body: { year, control: "warn", lines: budget.lines } });
    const w = await call("POST", "/api/expenses", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/expenses/${w.data.id}`, { as: "mark.staff@gmail.com", unit, body: { ...expenseBody, budgetLine: "Printing", dateRequired: `${year}-01-15` } });
    const flagged = await call("POST", `/api/expenses/${w.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(flagged.status).toBe(200);
    expect(flagged.data.budgetCheck.over).toBe(true);
  });
});

describe("removing a company from the group", () => {
  it("takes it out of every list and every request, and the group admin can bring it back", async () => {
    const boss = "boss.afh@gmail.com";
    const made = await call("POST", "/api/units", { as: boss, body: { parentId: "afh", name: "Leaving Co", prefix: "LVC", legalName: "Leaving Co Limited" } });
    expect(made.status).toBe(201);
    const id = made.data.id;
    const ids = async () => (await call("GET", "/api/me", { as: boss })).data.units.map((u: any) => u.id);
    expect(await ids()).toContain(id);
    expect((await call("GET", "/api/invoices", { as: boss, unit: id })).status).toBe(200);

    expect((await call("PUT", `/api/units/${id}`, { as: boss, body: { active: false } })).status).toBe(200);
    expect(await ids()).not.toContain(id);
    expect((await call("GET", "/api/units", { as: boss })).data.units.map((u: any) => u.id)).not.toContain(id);
    // Asking for it by name is refused: it is out of reach, not just hidden.
    expect((await call("GET", "/api/invoices", { as: boss, unit: id })).status).toBe(404);
    // The group admin still sees it under "removed", and nobody else does.
    expect((await call("GET", "/api/units/removed", { as: boss })).data.units.map((u: any) => u.id)).toContain(id);
    expect((await call("GET", "/api/units/removed", { as: "mark.staff@gmail.com" })).data.units).toEqual([]);
    // Only an admin of the unit above can bring it back.
    expect((await call("PUT", `/api/units/${id}`, { as: "lead.gileara@gmail.com", body: { active: true } })).status).toBe(404);
    expect((await call("PUT", `/api/units/${id}`, { as: boss, body: { active: true } })).status).toBe(200);
    expect(await ids()).toContain(id);
  });
});

// The group module: units, scoped roles, per-unit numbers and brands, expenditure, and
// the group view. Sessions come from the local dev sign-in (DEV_AUTH) to keep it short;
// the emailed-code sign-in is covered in api.test.ts.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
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
    expect((await call("PUT", "/api/people", { as: "lead.gileara@gmail.com", body: { email: "someone@yahoo.com", unitId: "gileara-marketing", role: "viewer" } })).status).toBe(400);
    expect((await call("PUT", "/api/people", { as: "lead.gileara@gmail.com", body: { email: "x.y@gmail.com", unitId: "fortitier", role: "viewer" } })).status).toBe(404);
    await signIn("new.person@gmail.com");
    expect((await call("GET", "/api/invoices", { as: "new.person@gmail.com", unit: "gileara-marketing" })).status).toBe(200);
    expect((await call("POST", "/api/invoices", { as: "new.person@gmail.com", unit: "gileara-marketing" })).status).toBe(403);
    const people = (await call("GET", "/api/people", { as: "lead.gileara@gmail.com" })).data.people;
    expect(people.find((p: any) => p.email === "new.person@gmail.com").roles).toEqual([{ unitId: "gileara-marketing", role: "viewer" }]);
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

describe("invoice request", () => {
  it("staff ask, finance issues, and a proforma does not use the official series", async () => {
    const unit = "gileara-marketing";
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    expect(created.status).toBe(201);
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Ada Retail", description: "Flyers", lines: [{ description: "Flyers", quantity: "1", unitPrice: "100" }] },
    });
    const sent = await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    expect(sent.data.number).toMatch(/^IRQ-GMK-/);
    expect((await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "mark.staff@gmail.com", unit, body: { action: "proforma" } })).status).toBe(403);
    const proforma = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "proforma" } });
    expect(proforma.data.documentNumber).toMatch(/^PF-GMK-/);
    expect(proforma.data.status).toBe("proforma");
    const before = (await call("GET", "/api/invoices", { as: "mark.staff@gmail.com", unit })).data.nextNumber;
    const issued = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "issue" } });
    expect(issued.data.documentNumber).toMatch(/^GMK-/);
    expect(issued.data.documentNumber).not.toMatch(/^PF-/);
    expect((await call("GET", "/api/invoices", { as: "mark.staff@gmail.com", unit })).data.nextNumber).not.toBe(before);
    await call("POST", `/api/invoices/${issued.data.invoiceId}/void`, { as: "group.finance@gmail.com", unit });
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
    expect((await call("PUT", "/api/budget", { as: "mark.staff@gmail.com", unit, body: { lines: [{ name: "Sales", kind: "income", amount: "1000" }] } })).status).toBe(403);
    const saved = await call("PUT", "/api/budget", { as: "group.finance@gmail.com", unit, body: { lines: [{ name: "Sales", kind: "income", amount: "1000" }, { name: "Print", kind: "spend", amount: "200" }] } });
    expect(saved.status).toBe(200);
    const read = await call("GET", "/api/budget", { as: "mark.staff@gmail.com", unit });
    expect(read.data.budget.income).toBe("1000.00");
    expect(read.data.budget.spend).toBe("200.00");
    expect(read.data.assumption).toMatch(/blocks an invoice or a payment/);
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

  it("an invoice request is issued once even if finance clicks twice, and is due on the unit's terms", async () => {
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Twice Ltd", description: "Design", lines: [{ description: "Design", quantity: "1", unitPrice: "500" }] },
    });
    await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const before = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    const [a, b] = await Promise.all([
      call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "issue" } }),
      call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "issue" } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const after = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    expect(after).toBe(before + 1);
    const ok = a.status === 200 ? a : b;
    const invoice = (await call("GET", `/api/invoices/${ok.data.invoiceId}`, { as: "group.finance@gmail.com", unit })).data;
    expect(invoice.dueDate > invoice.issuedOn).toBe(true);
  });

  it("an invoice request with a bad price leaves no stray draft and can be issued after correcting", async () => {
    const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
    await call("PUT", `/api/invoice-requests/${created.data.id}`, {
      as: "mark.staff@gmail.com",
      unit,
      body: { clientName: "Typo Ltd", description: "Print", lines: [{ description: "Print", quantity: "1", unitPrice: "abc" }] },
    });
    await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
    const before = (await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length;
    const refused = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "issue" } });
    expect(refused.status).toBe(400);
    expect((await call("GET", "/api/invoices", { as: "group.finance@gmail.com", unit })).data.invoices.length).toBe(before);
    const reqs = (await call("GET", "/api/invoice-requests", { as: "group.finance@gmail.com", unit })).data.requests;
    expect(reqs.find((x: any) => x.id === created.data.id).status).toBe("waiting");
  });

  it("issuing from a request uses the saved client's TIN, address and withholding", async () => {
    const saved = await call("PUT", "/api/clients", {
      as: "mark.staff@gmail.com",
      unit,
      body: { name: "Saved Client Ltd", address: "Ring Road, Accra", tin: "X0000000099", withholdingAgent: true },
    });
    expect(saved.status).toBe(200);
    const issueFor = async (body: Record<string, unknown>) => {
      const created = await call("POST", "/api/invoice-requests", { as: "mark.staff@gmail.com", unit });
      await call("PUT", `/api/invoice-requests/${created.data.id}`, {
        as: "mark.staff@gmail.com",
        unit,
        body: { description: "Work", lines: [{ description: "Work", quantity: "1", unitPrice: "100" }], ...body },
      });
      await call("POST", `/api/invoice-requests/${created.data.id}/submit`, { as: "mark.staff@gmail.com", unit });
      const issued = await call("POST", `/api/invoice-requests/${created.data.id}/act`, { as: "group.finance@gmail.com", unit, body: { action: "issue" } });
      expect(issued.status).toBe(200);
      return (await call("GET", `/api/invoices/${issued.data.invoiceId}`, { as: "group.finance@gmail.com", unit })).data;
    };
    // Picked from the list, by id.
    const byId = await issueFor({ clientName: "Saved Client Ltd", clientId: saved.data.saved });
    expect(byId.client).toMatchObject({ name: "Saved Client Ltd", tin: "X0000000099", address: "Ring Road, Accra" });
    expect(byId.withholdingAgent).toBe(true);
    // Typed by hand, in a different case.
    const byName = await issueFor({ clientName: "saved client ltd" });
    expect(byName.client.tin).toBe("X0000000099");
    // Not a saved client: only the typed name.
    const unknown = await issueFor({ clientName: "Walk-in Buyer" });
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

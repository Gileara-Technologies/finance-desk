// 0.17 Centra HR, step 5: pay, salary bands, pay changes through the chain, and payroll from HR.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { payeOn } from "../src/hr/pay";
import { readPayroll } from "../src/payroll";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const admin = "hr.admin@gmail.com";
const officer = "hr.officer@gmail.com";
const vaulty = "vault.keeper@gmail.com";
const md = "the.md@gmail.com";
const headHr = "head.hr@gmail.com";
const headFin = "head.finance@gmail.com";
const coo = "the.coo@gmail.com";
const ceo = "the.ceo@gmail.com";
const staff = "ama.staff@gmail.com";
const joiner = "kojo.joiner@gmail.com";

const thisMonth = new Date().toISOString().slice(0, 7);
const GRA = [
  { width: 49000, rate: 0 },
  { width: 11000, rate: 5 },
  { width: 13000, rate: 10 },
  { width: 316667, rate: 17.5 },
  { width: 1600000, rate: 25 },
  { width: 3052000, rate: 30 },
  { width: null, rate: 35 },
];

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

async function person(email: string, hrRole?: { unit: string; role: string }) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, 'gileara-technologies', 'viewer') ON CONFLICT DO NOTHING").bind(norm(email)).run();
  if (hrRole) await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', ?, 'test', 'now')").bind(norm(email), hrRole.unit, hrRole.role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function holds(office: string, kind: string, entity: string, email: string) {
  await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES (?, ?, ?, ?, 1)").bind(office, kind, kind, entity).run();
  await db.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES (?, ?, ?, '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), office, norm(email)).run();
}

async function employee(first: string, email: string, joinedOn: string) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn, entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const decide = (id: string, as: string, decision = "approve", note = "") => call("POST", `/api/hr/approvals/${id}/decide`, { as, body: { decision, note } });

let amaId = "";
let kojoId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-pay-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(admin, { unit: "afh", role: "admin" });
  await person(officer, { unit: "gileara", role: "officer" });
  for (const p of [vaulty, md, headHr, headFin, coo, ceo, staff, joiner]) await person(p);
  await db.prepare("INSERT INTO vault_grants (email_norm, granted_by, granted_at) VALUES (?, 'test', 'now')").bind(norm(vaulty)).run();
  await holds("company_md@gileara", "company_md", "gileara", md);
  await holds("head_hr@afh", "head_hr", "afh", headHr);
  await holds("head_finance@afh", "head_finance", "afh", headFin);
  await holds("coo@afh", "coo", "afh", coo);
  await holds("ceo@afh", "ceo", "afh", ceo);
  await db.prepare("INSERT INTO restricted_records (email_norm, data, updated_by, updated_at) VALUES (?, ?, 'test', 'now')").bind(norm(staff), JSON.stringify({ tin: "TIN-TEST-0001", ssnit: "C123456789" })).run();
  amaId = await employee("Ama", staff, "2025-01-01");
  kojoId = await employee("Kojo", joiner, `${thisMonth}-15`);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("PAYE", () => {
  it("is worked out band by band on monthly taxable pay", () => {
    expect(payeOn(49000, GRA)).toBe(0);
    expect(payeOn(60000, GRA)).toBe(550);
    expect(payeOn(741500, GRA)).toBe(145225);
    expect(payeOn(-100, GRA)).toBe(0);
  });
});

describe("pay is restricted", () => {
  it("is seen by the person, and by vault holders with a reason that is logged; not by HR officers", async () => {
    expect((await call("GET", `/api/hr/people/${amaId}/pay`, { as: officer })).status).toBe(403);
    expect((await call("GET", `/api/hr/people/${amaId}/pay`, { as: admin })).status).toBe(403);
    const own = await call("GET", `/api/hr/people/${amaId}/pay`, { as: staff });
    expect(own.status).toBe(200);
    expect(own.data).toMatchObject({ current: null, logged: false, can: { record: false, propose: false } });
    expect((await call("GET", `/api/hr/people/${amaId}/pay`, { as: vaulty })).status).toBe(400);
    const opened = await call("GET", `/api/hr/people/${amaId}/pay?reason=${encodeURIComponent("Setting up payroll")}`, { as: vaulty });
    expect(opened.status).toBe(200);
    expect(opened.data).toMatchObject({ logged: true, can: { record: true, propose: false } });
    const log = await db.prepare("SELECT reader, subject, reason FROM restricted_reads WHERE reader = ?").bind(vaulty).first<any>();
    expect(log).toMatchObject({ subject: staff, reason: "Setting up payroll" });
  });

  it("starting pay is recorded by a vault holder only", async () => {
    const body = { effectiveFrom: "2025-01-01", grade: "G4", basic: "5,000", allowances: [{ name: "Transport", amount: "500" }], reason: "Starting pay" };
    expect((await call("POST", `/api/hr/people/${amaId}/pay`, { as: md, body })).status).toBe(403);
    expect((await call("POST", `/api/hr/people/${amaId}/pay`, { as: officer, body })).status).toBe(403);
    const saved = await call("POST", `/api/hr/people/${amaId}/pay`, { as: vaulty, body });
    expect(saved.status).toBe(201);
    expect(saved.data.current).toMatchObject({ grade: "G4", basic: "5000.00", gross: "5500.00" });
    expect((await call("GET", `/api/hr/people/${amaId}/pay`, { as: staff })).data.current.gross).toBe("5500.00");
  });
});

describe("salary bands", () => {
  it("are read by HR officers and set by HR admins", async () => {
    const settings = await call("GET", "/api/hr/pay/settings", { as: officer });
    expect(settings.status).toBe(200);
    expect(settings.data.paye.bands[0]).toMatchObject({ from: "0.00", to: "490.00", rate: 0 });
    expect(settings.data.companies).toEqual([]);
    expect((await call("GET", "/api/hr/pay/settings", { as: staff })).status).toBe(403);
    const band = { grade: "G5", min: "3000", mid: "4500", max: "6000" };
    expect((await call("POST", "/api/hr/pay/bands", { as: officer, body: band })).status).toBe(403);
    expect((await call("POST", "/api/hr/pay/bands", { as: admin, body: { ...band, max: "100" } })).status).toBe(400);
    expect((await call("POST", "/api/hr/pay/bands", { as: admin, body: band })).status).toBe(201);
    expect((await call("POST", "/api/hr/pay/bands", { as: admin, body: band })).status).toBe(409);
  });
});

describe("pay changes", () => {
  let flowId = "";

  it("are proposed by the Company MD and run through the salary change chain, marked when outside the band", async () => {
    const body = { kind: "promotion", effectiveFrom: "2025-06-01", grade: "G5", basic: "7000", allowances: [{ name: "Transport", amount: "800" }], reason: "Promoted to senior engineer" };
    expect((await call("POST", `/api/hr/people/${amaId}/pay-changes`, { as: staff, body })).status).toBe(403);
    expect((await call("POST", `/api/hr/people/${amaId}/pay-changes`, { as: officer, body })).status).toBe(403);
    const made = await call("POST", `/api/hr/people/${amaId}/pay-changes`, { as: md, body });
    expect(made.status).toBe(201);
    flowId = made.data.id;
    expect(made.data).toMatchObject({ kind: "pay_change", title: "Pay change for Ama Test", status: "pending", chainTitle: "Salary change", can: { withdraw: true, decide: false } });
    const detail = Object.fromEntries(made.data.details.map((d: any) => [d.label, d.value]));
    expect(detail["Gross a month"]).toBe("GHS 5,500.00 → GHS 7,800.00 (+41.8%)");
    expect(detail["Band for G5"]).toContain("outside it");
    expect(await titles(headHr)).toContain("Pay change for Ama Test");
    expect((await call("POST", `/api/hr/people/${amaId}/pay-changes`, { as: md, body })).status).toBe(409);
  });

  it("needs both heads at the dual step, then the COO and CEO; the new pay applies from its date", async () => {
    expect((await decide(flowId, md)).status).toBe(403);
    expect((await decide(flowId, coo)).status).toBe(403);
    expect((await decide(flowId, headHr, "decline")).status).toBe(400);
    expect((await decide(flowId, headHr)).data).toMatchObject({ status: "pending", step: 1 });
    expect((await decide(flowId, headHr)).status).toBe(403);
    expect((await decide(flowId, headFin)).data).toMatchObject({ status: "pending", step: 2 });
    expect((await call("GET", "/api/hr/approvals", { as: coo })).data.waiting.map((a: any) => a.id)).toEqual([flowId]);
    expect((await decide(flowId, coo)).data.step).toBe(3);
    const done = await decide(flowId, ceo, "approve", "Agreed");
    expect(done.data.status).toBe("approved");
    const pay = (await call("GET", `/api/hr/people/${amaId}/pay`, { as: staff })).data;
    expect(pay.current).toMatchObject({ grade: "G5", basic: "7000.00", gross: "7800.00", effectiveFrom: "2025-06-01" });
    expect(pay.history).toHaveLength(2);
    expect(pay.changes[0]).toMatchObject({ status: "approved", outsideBand: true, before: { gross: "5500.00" } });
    expect(await titles(staff)).toContain("Your pay is changing");
    expect(await titles(md)).toContain("Approved: Pay change for Ama Test");
  });

  it("can be withdrawn while waiting", async () => {
    const made = await call("POST", `/api/hr/people/${amaId}/pay-changes`, { as: vaulty, body: { kind: "adjustment", effectiveFrom: "2026-01-01", grade: "G5", basic: "7100", reason: "Cost of living" } });
    expect(made.status).toBe(201);
    expect((await call("POST", `/api/hr/approvals/${made.data.id}/withdraw`, { as: md })).status).toBe(403);
    expect((await call("POST", `/api/hr/approvals/${made.data.id}/withdraw`, { as: vaulty })).data.status).toBe("withdrawn");
    const pay = (await call("GET", `/api/hr/people/${amaId}/pay`, { as: staff })).data;
    expect(pay.changes[0].status).toBe("withdrawn");
    expect(pay.current.basic).toBe("7000.00");
  });
});

describe("payroll from HR", () => {
  it("is worked out by vault holders: SSNIT, PAYE and net, pro rata for a joiner, in the file Finance imports", async () => {
    await call("POST", `/api/hr/people/${kojoId}/pay`, { as: vaulty, body: { effectiveFrom: `${thisMonth}-15`, basic: "3000", reason: "Starting pay" } });
    expect((await call("GET", `/api/hr/payroll?entity=gileara-technologies&month=${thisMonth}`, { as: officer })).status).toBe(403);
    const p = await call("GET", `/api/hr/payroll?entity=gileara-technologies&month=${thisMonth}`, { as: vaulty });
    expect(p.status).toBe(200);
    expect(p.data.entityName).toBe("Gileara");
    const ama = p.data.lines.find((l: any) => l.employeeId === amaId);
    expect(ama).toMatchObject({ basic: "7000.00", allowances: "800.00", gross: "7800.00", ssnitEmployee: "385.00", ssnitEmployer: "910.00", paye: "1452.25", net: "5962.75", tin: "TIN-TEST-0001", ssnitNo: "C123456789" });
    const kojo = p.data.lines.find((l: any) => l.employeeId === kojoId);
    expect(kojo.paidDays).toBeLessThan(kojo.workingDays);
    expect(Number(kojo.basic)).toBeLessThan(3000);
    expect(kojo.notes[0]).toMatch(/^Joined/);
    expect(p.data.warnings).toContain(`Kojo Test (${kojoId}) has no TIN in the vault; the PAYE return needs it`);
    const parsed = readPayroll(p.data.csv);
    expect(parsed.lines.find((l) => l.staffId === amaId)).toMatchObject({ gross: 780000, paye: 145225, net: 596275, tin: "TIN-TEST-0001" });

    const prepared = await call("POST", "/api/hr/payroll", { as: vaulty, body: { entityId: "gileara-technologies", month: thisMonth } });
    expect(prepared.status).toBe(201);
    expect(prepared.data.prepared.by).toBe(vaulty);
    const pay = (await call("GET", `/api/hr/people/${amaId}/pay`, { as: staff })).data;
    expect(pay.changes.find((c: any) => c.status === "approved").payrollMonth).toBe(thisMonth);
    const logs = await db.prepare("SELECT COUNT(*) AS n FROM restricted_reads WHERE subject = ?").bind(`payroll:gileara:${thisMonth}`).first<{ n: number }>();
    expect(logs?.n).toBe(2);
  });
});

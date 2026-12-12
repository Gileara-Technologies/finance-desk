// 0.16, the suite's shared core: roles per module, modules per company, the organisation (offices
// and holders, reporting lines, org units), approval chains from the authority matrix, and the
// restricted vault with its access audit.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const boss = "boss.afh@gmail.com";
const fin = "group.finance@gmail.com";
const gilAdmin = "gil.admin@gmail.com";
const hrOfficer = "hr.officer@gmail.com";
const staff = "suite.staff@gmail.com";
const manager = "suite.manager@gmail.com";
const md = "suite.md@gmail.com";
const ciso = "suite.ciso@gmail.com";
const nobody = "suite.nobody@gmail.com";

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

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-suite-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
    outboundService: async () => new Response("blocked", { status: 599 }),
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(boss, "afh", "admin");
  await person(fin, "afh", "finance");
  await person(gilAdmin, "gileara", "admin");
  await person(hrOfficer, "gileara", "viewer");
  await person(staff, unit, "staff");
  await person(manager, unit, "staff");
  await person(md, "gileara", "approver");
  await person(ciso, "afh", "viewer");
  await person(nobody, unit, "viewer");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("roles per module", () => {
  it("an admin gives an HR role; it shows on /api/me and under People", async () => {
    const done = await call("PUT", "/api/people/modules", { as: gilAdmin, body: { email: hrOfficer, unitId: "gileara", module: "hr", role: "officer" } });
    expect(done.status).toBe(200);
    // An older app's "HR officer" puts them on the HR team (one role model, 2026-12-04); the team
    // runs HR, so the HR role it gives is HR admin.
    expect(done.data.granted.label).toBe("Manager, HR team"); // seeded as a Finance viewer, now a Manager
    const me = (await call("GET", "/api/me", { as: hrOfficer })).data;
    expect(me.units.find((u: any) => u.id === unit)).toMatchObject({ hr: "admin", access: { role: "manager", teams: { hr: true } }, modules: { finance: true, hr: true, procurement: true } });
    const people = (await call("GET", "/api/people", { as: gilAdmin })).data;
    expect(people.people.find((p: any) => p.email === hrOfficer).access).toEqual([{ unitId: "gileara", role: "manager", teams: { finance: false, hr: true, procurement: false, inventory: false, projects: false } }]);
  });

  it("refuses unknown roles, people outside Centra, and callers without the right", async () => {
    expect((await call("PUT", "/api/people/modules", { as: gilAdmin, body: { email: staff, unitId: "gileara", module: "hr", role: "boss" } })).status).toBe(400);
    // Someone not yet in Centra is added with the module role (0.17: an HR role alone signs in),
    // but only with an address in the approved form.
    expect((await call("PUT", "/api/people/modules", { as: gilAdmin, body: { email: "not.here@gmail.com", unitId: "gileara", module: "hr", role: "employee" } })).status).toBe(200);
    expect((await call("PUT", "/api/people/modules", { as: gilAdmin, body: { email: "not-an-address", unitId: "gileara", module: "hr", role: "employee" } })).status).toBe(400);
    expect((await call("PUT", "/api/people/modules", { as: staff, body: { email: manager, unitId: unit, module: "hr", role: "admin" } })).status).toBe(403);
    // An HR officer is not an HR admin, so cannot give HR roles.
    expect((await call("PUT", "/api/people/modules", { as: hrOfficer, body: { email: staff, unitId: unit, module: "hr", role: "employee" } })).status).toBe(403);
  });

  it("an admin switches a module off for a unit, but never Finance", async () => {
    expect((await call("PUT", `/api/units/${unit}/modules`, { as: gilAdmin, body: { module: "procurement", enabled: false } })).status).toBe(200);
    const me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.units.find((u: any) => u.id === unit).modules.procurement).toBe(false);
    expect((await call("PUT", `/api/units/${unit}/modules`, { as: gilAdmin, body: { module: "finance", enabled: false } })).status).toBe(409);
    expect((await call("PUT", `/api/units/${unit}/modules`, { as: staff, body: { module: "hr", enabled: false } })).status).toBe(403);
  });
});

describe("the organisation", () => {
  it("sets up the group offices, units and departments, and anyone can see the chart", async () => {
    const org = (await call("GET", "/api/org", { as: staff })).data;
    expect(org.offices.find((o: any) => o.id === "head_hr@afh")).toMatchObject({ title: "Head of HR", holder: null });
    expect(org.offices.find((o: any) => o.id === "company_md@gileara")).toBeTruthy();
    expect(org.offices.find((o: any) => o.id === `component_manager@${unit}`)).toBeTruthy();
    expect(org.orgUnits.filter((u: any) => u.classification === "independent_office").map((u: any) => u.name)).toEqual(["Business Performance", "Information Security", "Internal Audit"]);
    expect(org.departments).toHaveLength(12);
    expect(org.keeps).toEqual([]);
    const hrView = (await call("GET", "/api/org", { as: hrOfficer })).data;
    expect(hrView.keeps).toContain("gileara");
    expect(hrView.keeps).not.toContain("afh");
  });

  it("the HR officer appoints the Company MD; Settings follows, and only the MD gives oversight", async () => {
    expect((await call("PUT", "/api/org/offices/head_hr@afh/holder", { as: hrOfficer, body: { email: hrOfficer } })).status).toBe(403);
    const done = await call("PUT", "/api/org/offices/company_md@gileara/holder", { as: hrOfficer, body: { email: md } });
    expect(done.status).toBe(200);
    expect((await call("GET", "/api/settings", { as: fin, unit: "gileara" })).data.mdEmail).toBe(md);
    const org = (await call("GET", "/api/org", { as: staff })).data;
    expect(org.offices.find((o: any) => o.id === "company_md@gileara").holder.email).toBe(md);
  });

  it("a reporting line makes the operational manager the request's line manager", async () => {
    expect((await call("PUT", "/api/org/lines", { as: staff, body: { email: staff, manager, line: "operational" } })).status).toBe(403);
    expect((await call("PUT", "/api/org/lines", { as: hrOfficer, body: { email: staff, manager: staff, line: "operational" } })).status).toBe(400);
    const set = await call("PUT", "/api/org/lines", { as: hrOfficer, body: { email: staff, manager, line: "operational" } });
    expect(set.status).toBe(200);
    // No loops: the manager cannot then report to the staff member.
    const loop = await call("PUT", "/api/org/lines", { as: hrOfficer, body: { email: manager, manager: staff, line: "operational" } });
    expect(loop.status).toBe(409);
    const me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.lineManager.email).toBe(manager);
    expect((await call("GET", "/api/me", { as: manager })).data.reportsCount).toBe(1);

    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    await call("PUT", `/api/expenses/${made.id}`, {
      as: staff,
      unit,
      body: { types: ["operational"], department: "Marketing", requester: "Staff, Lead", project: "", payee: "Print Shop", dateRequired: "2026-12-20", reason: "Flyers", documents: "pending", items: [{ description: "Flyers", qty: "1", unit: "100" }] },
    });
    const sent = await call("POST", `/api/expenses/${made.id}/submit`, { as: staff, unit });
    expect(sent.status).toBe(200);
    expect(sent.data.lineManagerEmail).toBe(manager);
    const endorsed = await call("POST", `/api/expenses/${made.id}/act`, { as: manager, unit, body: { action: "endorse", decision: "Needs MD", opsRequired: true } });
    expect(endorsed.data.status).toBe("ops");
    expect((await call("POST", `/api/expenses/${made.id}/act`, { as: gilAdmin, unit, body: { action: "review", decision: "Ok" } })).status).toBe(403);
    expect((await call("POST", `/api/expenses/${made.id}/act`, { as: md, unit, body: { action: "review", decision: "Ok" } })).data.status).toBe("verification");
  });

  it("ending a line and adding an org unit", async () => {
    expect((await call("POST", "/api/org/lines/end", { as: hrOfficer, body: { email: staff, line: "functional" } })).status).toBe(404);
    const saved = await call("POST", "/api/org/units", { as: hrOfficer, body: { name: "Brand Studio", code: "ORG-GIL-BRD", classification: "business_unit", unitId: "gileara" } });
    expect(saved.status).toBe(201);
    expect((await call("POST", "/api/org/units", { as: hrOfficer, body: { name: "Clash", code: "ORG-GIL-BRD", classification: "business_unit", unitId: "gileara" } })).status).toBe(409);
    expect((await call("POST", "/api/org/units", { as: hrOfficer, body: { name: "Group thing", code: "ORG-AFH-X", classification: "group_function", unitId: "afh" } })).status).toBe(403);
  });
});

describe("approval chains", () => {
  it("loads the expenditure route and the 15 HR areas and 3 procurement areas", async () => {
    const list = (await call("GET", "/api/approvals", { as: staff })).data;
    const areas = new Set(list.chains.map((c: any) => c.area));
    expect(areas.size).toBe(19);
    expect(list.editable).toEqual({ finance: false, hr: false, procurement: false });
    expect((await call("GET", "/api/approvals", { as: boss })).data.editable.hr).toBe(true);
  });

  it("picks the chain by its conditions and names who acts", async () => {
    const unpaid = await call("POST", "/api/approvals/resolve", { as: staff, body: { area: "leave", unitId: unit, facts: { flags: ["unpaid"], days: 20 } } });
    expect(unpaid.data.chain.title).toBe("Unpaid leave over 14 days");
    const plain = (await call("POST", "/api/approvals/resolve", { as: staff, body: { area: "leave", unitId: unit, facts: { days: 3 } } })).data;
    expect(plain.chain.title).toBe("Leave");
    expect(plain.steps[1].groups[0].people).toEqual([manager]);
    expect(plain.steps[3].groups[0].people).toEqual([md]);
    // A vacant office shows as unfilled rather than failing.
    const hrPolicy = (await call("POST", "/api/approvals/resolve", { as: staff, body: { area: "hr_policy", unitId: unit } })).data;
    expect(hrPolicy.steps[0].unfilled).toEqual(["Head of HR"]);
  });

  it("an admin changes a chain; the change is recorded; bad chains are refused", async () => {
    expect((await call("PUT", "/api/approvals/hr-policy", { as: staff, body: { title: "Mine" } })).status).toBe(403);
    expect((await call("PUT", "/api/approvals/hr-policy", { as: boss, body: { steps: [{ kind: "approve", who: ["office:nobody"] }] } })).status).toBe(400);
    expect((await call("PUT", "/api/approvals/hr-policy", { as: boss, body: { steps: [{ kind: "dual", who: ["office:ceo"] }] } })).status).toBe(400);
    const saved = await call("PUT", "/api/approvals/hr-policy", { as: boss, body: { steps: [{ kind: "initiate", who: ["office:head_hr"], label: "Head of HR drafts it" }, { kind: "approve", who: ["office:ceo"], label: "CEO approves" }] } });
    expect(saved.status).toBe(200);
    expect(saved.data.steps).toHaveLength(2);
    const history = (await call("GET", "/api/approvals/hr-policy/history", { as: boss })).data;
    expect(history.changes[0].before.steps).toHaveLength(4);
    expect(history.changes[0].after.steps).toHaveLength(2);
  });

  it("the expenditure chain keeps its line manager and oversight steps", async () => {
    const bad = await call("PUT", "/api/approvals/expenditure", { as: boss, body: { steps: [{ kind: "approve", who: ["role:finance"], label: "Finance" }] } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/line manager and operational oversight/);
  });

  it("moving oversight to another office moves who gives it", async () => {
    const chain = (await call("GET", "/api/approvals", { as: boss })).data.chains.find((c: any) => c.id === "expenditure");
    const steps = chain.steps.map((s: any) => (s.key === "oversight" ? { ...s, who: ["office:coo"] } : s));
    expect((await call("PUT", "/api/approvals/expenditure", { as: boss, body: { steps } })).status).toBe(200);
    await call("PUT", "/api/org/offices/coo@afh/holder", { as: boss, body: { email: gilAdmin } });
    expect((await call("GET", "/api/settings", { as: fin, unit })).data.mdEmail).toBe(md);
    const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
    expect((await call("GET", `/api/expenses/${made.id}`, { as: staff, unit })).data.mdEmail).toBe(gilAdmin);
    // Put it back for anything after.
    await call("PUT", "/api/approvals/expenditure", { as: boss, body: { steps: chain.steps } });
  });
});

describe("restricted records", () => {
  it("a person keeps their own private details", async () => {
    const saved = await call("PUT", "/api/me/vault", { as: staff, body: { dateOfBirth: "1994-05-01", idType: "Ghana Card", idNumber: "GHA-000000000-0", notes: "should not save" } });
    expect(saved.status).toBe(200);
    const mine = (await call("GET", "/api/me/vault", { as: staff })).data;
    expect(mine.fields.find((f: any) => f.key === "idNumber").value).toBe("GHA-000000000-0");
    expect(mine.fields.find((f: any) => f.key === "notes")).toBeUndefined();
    expect((await call("PUT", "/api/me/vault", { as: staff, body: { dateOfBirth: "May 1" } })).status).toBe(400);
  });

  it("others need a grant and a reason, and every opening is logged", async () => {
    expect((await call("POST", "/api/vault/open", { as: gilAdmin, body: { email: staff, reason: "Payroll set-up" } })).status).toBe(403);
    expect((await call("POST", "/api/vault/grants", { as: gilAdmin, body: { email: fin } })).status).toBe(403);
    expect((await call("POST", "/api/vault/grants", { as: boss, body: { email: fin } })).status).toBe(201);
    expect((await call("POST", "/api/vault/open", { as: fin, body: { email: staff, reason: "" } })).status).toBe(400);
    const opened = await call("POST", "/api/vault/open", { as: fin, body: { email: staff, reason: "Setting up payroll" } });
    expect(opened.status).toBe(200);
    expect(opened.data.fields.find((f: any) => f.key === "dateOfBirth").value).toBe("1994-05-01");
    const changed = await call("PUT", "/api/vault/record", { as: fin, body: { email: staff, reason: "Bank details from the form", fields: { bankName: "Example Bank" } } });
    expect(changed.status).toBe(200);
    // An HR admin sees only the HR admin tier (emergency contacts).
    await call("PUT", "/api/people/modules", { as: gilAdmin, body: { email: hrOfficer, unitId: "gileara", module: "hr", role: "admin" } });
    const hr = (await call("POST", "/api/vault/open", { as: hrOfficer, body: { email: staff, reason: "Emergency contact check" } })).data;
    expect(hr.fields.map((f: any) => f.key)).toEqual(["emergencyName", "emergencyRelation", "emergencyPhone"]);
    expect((await call("PUT", "/api/vault/record", { as: hrOfficer, body: { email: staff, reason: "Fixing it", fields: { bankName: "X" } } })).status).toBe(403);
  });

  it("the CISO and the top admin read the access audit; others cannot", async () => {
    expect((await call("GET", "/api/vault/audit", { as: ciso })).status).toBe(403);
    await call("PUT", "/api/org/offices/ciso@afh/holder", { as: boss, body: { email: ciso } });
    const audit = (await call("GET", "/api/vault/audit", { as: ciso })).data;
    expect(audit.entries.map((e: any) => [e.reader, e.action])).toEqual([
      [hrOfficer, "read"],
      [fin, "update"],
      [fin, "read"],
    ]);
    expect(audit.entries[2].reason).toBe("Setting up payroll");
    expect((await call("GET", "/api/vault/audit", { as: nobody })).status).toBe(403);
    expect((await call("GET", "/api/me", { as: ciso })).data.vault).toMatchObject({ audit: true, open: null });
  });
});

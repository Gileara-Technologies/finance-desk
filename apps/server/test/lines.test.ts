// 0.17 Centra HR: positions and reporting lines on staff records (docs/HR-0.17-PLAN.md, section A).
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const officer = "hr.officer@gmail.com";
const staff = "ama.staff@gmail.com";
const manager = "kofi.manager@gmail.com";
const helper = "efua.helper@gmail.com";
const other = "esi.other@gmail.com";
const legacy = "old.line@gmail.com";
const legacyBoss = "old.boss@gmail.com";
const late = "late.joiner@gmail.com";
const outsider = "no.hr@gmail.com";

const today = new Date().toISOString().slice(0, 10);
const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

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

async function user(email: string) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
}

async function person(email: string, hrRole?: { unit: string; role: string }) {
  await user(email);
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, 'gileara-technologies', 'viewer') ON CONFLICT DO NOTHING").bind(norm(email)).run();
  if (hrRole) await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', ?, 'test', 'now')").bind(norm(email), hrRole.unit, hrRole.role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function employee(first: string, email: string) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn: "2026-01-05", entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const record = async (id: string, as = officer) => (await call("GET", `/api/hr/people/${id}`, { as })).data;
const line = (body: Record<string, unknown>, as = officer) => call("POST", "/api/hr/lines", { as, body: { line: "operational", startsOn: today, reason: "Set up the team", ...body } });

let amaId = "";
let kofiId = "";
let efuaId = "";
let esiId = "";
let kwameId = "";
let legacyId = "";
let lateId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-lines-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const run = async (file: string) => {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) await db.prepare(statement).run();
  };
  const files = readdirSync(`${root}migrations`).sort();
  // Before 0036 a line joined two sign-ins. One of these people has a staff record; the boss has not.
  for (const f of files.filter((f) => f < "0036")) await run(f);
  await user(legacy);
  await user(legacyBoss);
  await db.prepare("INSERT INTO employees (id, email_norm, first_name, last_name, joined_on, created_by, created_at, updated_at) VALUES ('AFH-20-0001', ?, 'Old', 'Line', '2020-01-01', 'test', 'now', 'now')").bind(norm(legacy)).run();
  await db.prepare("INSERT INTO employment (id, employee_id, effective_from, entity_id, job_title, category, recorded_by, recorded_at) VALUES ('job-old', 'AFH-20-0001', '2020-01-01', 'gileara-technologies', 'Clerk', 'permanent', 'test', 'now')").run();
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl-old', ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(norm(legacy), norm(legacyBoss)).run();
  for (const f of files.filter((f) => f >= "0036")) await run(f);
  legacyId = "AFH-20-0001";

  await person(officer, { unit: "gileara", role: "officer" });
  for (const p of [staff, manager, helper, other, legacyBoss, late, outsider]) await person(p);
  amaId = await employee("Ama", staff);
  kofiId = await employee("Kofi", manager);
  efuaId = await employee("Efua", helper);
  esiId = await employee("Esi", other);
  kwameId = await employee("Kwame", ""); // a driver with no Centra sign-in
});

afterAll(async () => {
  await mf?.dispose();
});

describe("moving lines over", () => {
  it("ties existing lines to staff records where the sign-in matches one", async () => {
    const row = await db.prepare("SELECT employee_id, email_norm, manager_employee_id, manager_norm FROM reporting_lines WHERE id = 'rl-old'").first<any>();
    expect(row).toEqual({ employee_id: legacyId, email_norm: norm(legacy), manager_employee_id: null, manager_norm: norm(legacyBoss) });
    expect((await record(legacyId)).lineManager).toMatchObject({ employeeId: null, name: "old.boss", email: legacyBoss });
  });

  it("ties a sign-in's lines to the record when HR adds the record later", async () => {
    await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl-late', ?, ?, 'operational', '2026-01-01', 'test', 'now')").bind(norm(late), norm(manager)).run();
    const id = (lateId = await employee("Late", late));
    const row = await db.prepare("SELECT employee_id, manager_employee_id FROM reporting_lines WHERE id = 'rl-late'").first<any>();
    expect(row).toEqual({ employee_id: id, manager_employee_id: kofiId });
    expect((await record(id)).lineManager).toMatchObject({ employeeId: kofiId, name: "Kofi Test" });
  });
});

describe("positions", () => {
  let headId = "";
  let engId = "";
  it("are kept per company by HR, with who each reports to", async () => {
    expect((await call("POST", "/api/hr/positions", { as: outsider, body: { entityId: "gileara-technologies", title: "Head of IT" } })).status).toBe(403);
    const head = await call("POST", "/api/hr/positions", { as: officer, body: { entityId: "gileara-technologies", title: "Head of IT", grade: "M2", departmentCode: "IT", description: "Runs IT." } });
    expect(head.status).toBe(201);
    headId = head.data.id;
    const eng = await call("POST", "/api/hr/positions", { as: officer, body: { entityId: "gileara-technologies", title: "Engineer", reportsTo: headId } });
    expect(eng.data).toMatchObject({ reportsTo: headId, reportsToTitle: "Head of IT", departmentName: null });
    engId = eng.data.id;
    expect((await call("POST", "/api/hr/positions", { as: officer, body: { entityId: "gileara-technologies", title: "head of it" } })).status).toBe(409);
    const loop = await call("PUT", `/api/hr/positions/${headId}`, { as: officer, body: { entityId: "gileara-technologies", title: "Head of IT", reportsTo: engId } });
    expect(loop.status).toBe(409);
    expect(loop.data.error).toMatch(/loop/);
  });

  it("are chosen on a job, and show on the record and in the lines view", async () => {
    const options = (await call("GET", "/api/hr/options", { as: officer })).data;
    expect(options.positions.map((p: any) => p.title)).toEqual(["Engineer", "Head of IT"]);
    const changed = await call("POST", `/api/hr/people/${kofiId}/employment`, { as: officer, body: { effectiveFrom: today, reason: "Promoted", entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Head of IT", positionId: headId, category: "permanent" } });
    expect(changed.status).toBe(200);
    expect(changed.data.current).toMatchObject({ positionId: headId, positionTitle: "Head of IT" });
    const view = (await call("GET", "/api/hr/lines?entityId=gileara-technologies", { as: officer })).data;
    expect(view.positions.find((p: any) => p.id === headId).holders).toEqual([{ id: kofiId, name: "Kofi Test" }]);
    const closed = await call("PUT", `/api/hr/positions/${engId}`, { as: officer, body: { entityId: "gileara-technologies", title: "Engineer", active: false } });
    expect(closed.data.active).toBe(false);
    const bad = await call("POST", `/api/hr/people/${amaId}/employment`, { as: officer, body: { effectiveFrom: today, reason: "x", entityId: "gileara-technologies", jobTitle: "Engineer", positionId: engId, category: "permanent" } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/closed/);
  });
});

describe("reporting lines", () => {
  it("belong to staff records, so someone without a sign-in has a line manager", async () => {
    expect((await line({ employeeId: kwameId, managerEmployeeId: kofiId }, outsider)).status).toBe(403);
    const r = await line({ employeeId: kwameId, managerEmployeeId: kofiId });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ id: kwameId, hasSignIn: false, lineManager: { employeeId: kofiId, name: "Kofi Test", email: manager, reason: "Set up the team" } });
    expect(await titles(manager)).toContain("Kwame Test now reports to you");
    expect((await record(kwameId, manager)).id).toBe(kwameId);
    expect((await call("GET", `/api/hr/people/${kwameId}`, { as: outsider })).status).toBe(403);
  });

  it("keep history: a new manager ends the old line that day and everyone is told", async () => {
    await line({ employeeId: amaId, managerEmployeeId: esiId, startsOn: "2026-02-01" });
    const r = await line({ employeeId: amaId, managerEmployeeId: kofiId, reason: "Moved to the IT team" });
    expect(r.data.lineManager).toMatchObject({ employeeId: kofiId, since: today });
    const rows = (await db.prepare("SELECT manager_employee_id, starts_on, ends_on FROM reporting_lines WHERE employee_id = ? ORDER BY starts_on").bind(amaId).all<any>()).results;
    expect(rows).toEqual([
      { manager_employee_id: esiId, starts_on: "2026-02-01", ends_on: today },
      { manager_employee_id: kofiId, starts_on: today, ends_on: null },
    ]);
    expect(await titles(staff)).toContain("You now report to Kofi Test");
    expect(await titles(other)).toContain("Ama Test now reports to Kofi Test");
    expect((await line({ employeeId: amaId, managerEmployeeId: kofiId })).status).toBe(409);
  });

  it("can't loop, and nobody reports to themselves", async () => {
    expect((await line({ employeeId: kofiId, managerEmployeeId: kofiId })).status).toBe(400);
    const loop = await line({ employeeId: kofiId, managerEmployeeId: amaId });
    expect(loop.status).toBe(409);
    expect(loop.data.error).toBe("That would make a loop: Ama Test already reports up to Kofi Test");
  });

  it("add functional managers, one per function", async () => {
    const r = await line({ employeeId: amaId, managerEmployeeId: esiId, line: "functional", functionName: "Finance" });
    expect(r.data.functional).toMatchObject([{ employeeId: esiId, functionName: "Finance", line: "functional" }]);
    expect(r.data.lineManager.employeeId).toBe(kofiId);
    expect((await line({ employeeId: amaId, managerEmployeeId: esiId, line: "functional", functionName: "Projects" })).status).toBe(409);
    expect((await record(amaId)).functionalManagers).toHaveLength(1);
    const ended = await call("POST", "/api/hr/lines/end", { as: officer, body: { employeeId: amaId, line: "functional", managerEmployeeId: esiId, endsOn: today, reason: "Project over" } });
    expect(ended.data.functional).toEqual([]);
    expect(await titles(other)).toContain("Ama Test no longer reports to you");
  });

  it("feed Finance's approvals by sign-in", async () => {
    const me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.lineManager).toMatchObject({ email: manager });
  });

  it("show a manager their team, and HR the whole company", async () => {
    const team = (await call("GET", "/api/hr/team", { as: manager })).data;
    expect(team.people.map((p: any) => p.id).sort()).toEqual([amaId, kwameId, lateId].sort());
    expect(team.me).toBe(kofiId);
    expect((await call("GET", "/api/hr/team", { as: outsider })).data.people).toEqual([]);
    expect((await call("GET", "/api/hr/lines", { as: outsider })).status).toBe(403);
    const view = (await call("GET", "/api/hr/lines", { as: officer })).data;
    const kwame = view.people.find((p: any) => p.id === kwameId);
    expect(kwame.lineManager.name).toBe("Kofi Test");
    expect(view.people.find((p: any) => p.id === efuaId).lineManager).toBeNull();
  });
});

describe("change requests", () => {
  let reqId = "";
  it("a manager asks HR to change a line for someone in their team", async () => {
    const body = { employeeId: kwameId, line: "operational", managerEmployeeId: efuaId, startsOn: today, reason: "Efua runs the drivers now" };
    expect((await call("POST", "/api/hr/line-requests", { as: outsider, body })).status).toBe(403);
    const r = await call("POST", "/api/hr/line-requests", { as: manager, body });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: "pending", employeeName: "Kwame Test", managerName: "Efua Test", canWithdraw: true });
    reqId = r.data.id;
    expect(await titles(officer)).toContain("Change Kwame Test's line manager to Efua Test?");
    expect((await call("POST", "/api/hr/line-requests", { as: manager, body })).status).toBe(409);
    expect((await call("GET", "/api/hr/lines", { as: officer })).data.requests[0]).toMatchObject({ id: reqId, canDecide: true });
  });

  it("HR approves it and the line changes, or declines it with a reason", async () => {
    expect((await call("POST", `/api/hr/line-requests/${reqId}/decide`, { as: manager, body: { approve: true } })).status).toBe(403);
    expect((await call("POST", `/api/hr/line-requests/${reqId}/decide`, { as: officer, body: { approve: false } })).status).toBe(400);
    const ok = await call("POST", `/api/hr/line-requests/${reqId}/decide`, { as: officer, body: { approve: true } });
    expect(ok.data.status).toBe("approved");
    expect((await record(kwameId)).lineManager.employeeId).toBe(efuaId);
    expect(await titles(manager)).toContain("Approved: Kwame Test's line manager");
    expect(await titles(helper)).toContain("Kwame Test now reports to you");
  });

  it("the person who asked can withdraw a waiting request", async () => {
    const r = await call("POST", "/api/hr/line-requests", { as: manager, body: { employeeId: amaId, line: "operational", managerEmployeeId: esiId, startsOn: today, reason: "Back to Esi" } });
    expect((await call("POST", `/api/hr/line-requests/${r.data.id}/withdraw`, { as: officer })).status).toBe(403);
    expect((await call("POST", `/api/hr/line-requests/${r.data.id}/withdraw`, { as: manager })).data.status).toBe("withdrawn");
  });
});

describe("acting managers", () => {
  let actingId = "";
  it("stand in for a manager: approvals and records go to them for the period", async () => {
    expect((await call("POST", "/api/hr/acting", { as: outsider, body: { managerEmployeeId: kofiId, actingEmployeeId: efuaId, startsOn: today, lastDay: plus(today, 5) } })).status).toBe(403);
    expect((await call("POST", "/api/hr/acting", { as: manager, body: { managerEmployeeId: kofiId, actingEmployeeId: kwameId, startsOn: today, lastDay: plus(today, 5) } })).status).toBe(400);
    const r = await call("POST", "/api/hr/acting", { as: manager, body: { managerEmployeeId: kofiId, actingEmployeeId: efuaId, startsOn: today, lastDay: plus(today, 5), reason: "Annual leave" } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ current: true, acting: { email: helper }, manager: { email: manager } });
    actingId = r.data.id;
    expect(await titles(helper)).toContain("You stand in for Kofi Test");
    expect((await call("POST", "/api/hr/acting", { as: officer, body: { managerEmployeeId: kofiId, actingEmployeeId: esiId, startsOn: plus(today, 3), lastDay: plus(today, 9) } })).status).toBe(409);
    expect((await record(amaId)).lineManager).toMatchObject({ employeeId: kofiId, acting: { email: helper, lastDay: plus(today, 5) } });
    expect((await call("GET", "/api/me", { as: staff })).data.lineManager).toMatchObject({ email: helper });
    expect((await call("GET", `/api/hr/people/${amaId}`, { as: helper })).status).toBe(200);
    const team = (await call("GET", "/api/hr/team", { as: helper })).data;
    expect(team.covering.map((a: any) => a.id)).toEqual([actingId]);
  });

  it("end early, and the manager takes approvals back", async () => {
    expect((await call("POST", `/api/hr/acting/${actingId}/end`, { as: outsider })).status).toBe(403);
    expect((await call("POST", `/api/hr/acting/${actingId}/end`, { as: manager })).data.canEnd).toBe(false);
    expect((await call("GET", "/api/me", { as: staff })).data.lineManager).toMatchObject({ email: manager });
    expect((await call("GET", `/api/hr/people/${amaId}`, { as: helper })).status).toBe(403);
  });
});

describe("team moves", () => {
  it("move everyone under one manager to another in one step", async () => {
    await line({ employeeId: esiId, managerEmployeeId: kofiId });
    const r = await call("POST", "/api/hr/lines/move-team", { as: officer, body: { fromEmployeeId: kofiId, toEmployeeId: esiId, startsOn: plus(today, 1), reason: "Kofi moves to projects" } });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ moved: expect.arrayContaining(["Ama Test", "Late Test"]), skipped: [] });
    expect((await record(esiId)).lineManager.employeeId).toBe(kofiId);
    const ama = (await db.prepare("SELECT manager_employee_id FROM reporting_lines WHERE employee_id = ? AND starts_on = ?").bind(amaId, plus(today, 1)).first<any>())!;
    expect(ama.manager_employee_id).toBe(esiId);
    expect(await titles(other)).toContain("2 people now report to you");
    expect(await titles(manager)).toContain("Your team moves to Esi Test");
    expect((await call("POST", "/api/hr/lines/move-team", { as: officer, body: { fromEmployeeId: efuaId, toEmployeeId: efuaId, startsOn: today, reason: "x" } })).status).toBe(400);
  });
});

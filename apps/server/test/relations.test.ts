// 0.17 Centra HR, step 7: cases, attendance, the HR dashboard and reports.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const admin = "hr.admin@gmail.com";
const officer = "hr.officer@gmail.com";
const vaulty = "vault.keeper@gmail.com";
const manager = "team.lead@gmail.com";
const investigator = "the.investigator@gmail.com";
const md = "the.md@gmail.com";
const headHr = "head.hr@gmail.com";
const staff = "ama.staff@gmail.com";
const other = "kojo.other@gmail.com";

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
const decide = (id: string, as: string) => call("POST", `/api/hr/approvals/${id}/decide`, { as, body: { decision: "approve" } });
const today = new Date().toISOString().slice(0, 10);

let amaId = "";
let kojoId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-relations-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(admin, { unit: "gileara", role: "admin" });
  await person(officer, { unit: "gileara", role: "officer" });
  await person(manager, { unit: "gileara-technologies", role: "manager" });
  for (const p of [vaulty, investigator, md, headHr, staff, other]) await person(p);
  await db.prepare("INSERT INTO vault_grants (email_norm, granted_by, granted_at) VALUES (?, 'test', 'now')").bind(norm(vaulty)).run();
  await holds("company_md@gileara", "company_md", "gileara", md);
  await holds("head_hr@afh", "head_hr", "afh", headHr);
  amaId = await employee("Ama", staff, "2025-01-06");
  kojoId = await employee("Kojo", other, "2025-02-03");
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl1', ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(norm(other), norm(manager)).run();
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("cases", () => {
  let grievance = "";

  it("anyone raises a grievance; it is seen by them and vault holders (with a logged reason), not by HR officers", async () => {
    const made = await call("POST", "/api/hr/cases", { as: staff, body: { kind: "grievance", entityId: "gileara-technologies", title: "Overtime not paid", summary: "Three weekends in November." } });
    expect(made.status).toBe(201);
    grievance = made.data.id;
    expect(made.data).toMatchObject({ ref: `CASE-${today.slice(0, 4)}-0001`, status: "open", as: "raiser", can: { note: false } });
    expect(await titles(vaulty)).toContain(`New grievance case ${made.data.ref}`);
    expect((await call("GET", `/api/hr/cases/${grievance}`, { as: officer })).status).toBe(404);
    expect((await call("GET", "/api/hr/cases", { as: officer })).data.cases).toEqual([]);
    expect((await call("GET", "/api/hr/cases", { as: vaulty })).data.cases[0].as).toBe("vault");
    expect((await call("GET", `/api/hr/cases/${grievance}`, { as: vaulty })).status).toBe(400);
    const opened = await call("GET", `/api/hr/cases/${grievance}?reason=Triage`, { as: vaulty });
    expect(opened.data).toMatchObject({ logged: true, can: { assign: true, decide: true } });
    const log = await db.prepare("SELECT reason FROM restricted_reads WHERE subject = ?").bind(`case:${made.data.ref}`).first<any>();
    expect(log.reason).toBe("Triage");
  });

  it("the investigator keeps notes the raiser does not see, and decides the outcome", async () => {
    expect((await call("POST", `/api/hr/cases/${grievance}/investigator`, { as: vaulty, body: { email: staff } })).status).toBe(400);
    expect((await call("POST", `/api/hr/cases/${grievance}/investigator`, { as: vaulty, body: { email: investigator } })).data).toMatchObject({ status: "investigating" });
    expect((await call("POST", `/api/hr/cases/${grievance}/notes`, { as: staff, body: { note: "More" } })).status).toBe(403);
    const noted = await call("POST", `/api/hr/cases/${grievance}/notes`, { as: investigator, body: { note: "Timesheets confirm it" } });
    expect(noted.data.notes.map((n: any) => n.note)).toEqual(["Timesheets confirm it"]);
    expect((await call("GET", `/api/hr/cases/${grievance}`, { as: staff })).data.notes).toEqual([]);
    expect((await call("POST", `/api/hr/cases/${grievance}/decide`, { as: investigator, body: { outcomeKind: "warning", outcome: "x" } })).status).toBe(400);
    const decided = await call("POST", `/api/hr/cases/${grievance}/decide`, { as: investigator, body: { outcomeKind: "resolved", outcome: "Overtime paid in December payroll" } });
    expect(decided.data).toMatchObject({ status: "decided", outcomeKind: "resolved" });
    expect((await call("GET", `/api/hr/cases/${grievance}`, { as: staff })).data.outcome).toBe("Overtime paid in December payroll");
    expect((await call("POST", `/api/hr/cases/${grievance}/close`, { as: investigator })).data.status).toBe("closed");
  });

  it("disciplinary action runs through the disciplinary chain; the person then sees the outcome", async () => {
    expect((await call("POST", "/api/hr/cases", { as: staff, body: { kind: "disciplinary", entityId: "gileara-technologies", subjectEmployeeId: kojoId, title: "Absence", summary: "x" } })).status).toBe(403);
    const made = await call("POST", "/api/hr/cases", { as: manager, body: { kind: "disciplinary", entityId: "gileara-technologies", subjectEmployeeId: kojoId, title: "Unauthorised absence", summary: "Absent 4 days without notice." } });
    expect(made.status).toBe(201);
    const id = made.data.id;
    expect((await call("GET", `/api/hr/cases/${id}`, { as: other })).status).toBe(404);
    await call("POST", `/api/hr/cases/${id}/investigator`, { as: vaulty, body: { email: investigator } });
    const sent = await call("POST", `/api/hr/cases/${id}/decide`, { as: investigator, body: { outcomeKind: "warning", outcome: "Written warning for unauthorised absence" } });
    expect(sent.data.status).toBe("awaiting_approval");
    const flow = (await call("GET", "/api/hr/approvals", { as: officer })).data.waiting.find((f: any) => f.kind === "disciplinary");
    expect(flow).toMatchObject({ title: `Written warning for Kojo Test (${made.data.ref})`, chainTitle: "Disciplinary action" });
    await decide(flow.id, officer);
    await decide(flow.id, headHr);
    expect((await decide(flow.id, md)).data.status).toBe("approved");
    expect(await titles(other)).toContain(`Outcome of ${made.data.ref}`);
    const seen = await call("GET", `/api/hr/cases/${id}`, { as: other });
    expect(seen.data).toMatchObject({ as: "subject", status: "decided", outcome: "Written warning for unauthorised absence", notes: [] });
  });

  it("a whistleblower can stay anonymous to everyone but vault holders", async () => {
    expect((await call("POST", "/api/hr/cases", { as: staff, body: { kind: "grievance", entityId: "gileara", title: "x", summary: "y", anonymous: true } })).status).toBe(400);
    const made = await call("POST", "/api/hr/cases", { as: staff, body: { kind: "whistleblower", entityId: "gileara", title: "Supplier kickbacks", summary: "Details attached.", anonymous: true } });
    await call("POST", `/api/hr/cases/${made.data.id}/investigator`, { as: vaulty, body: { email: investigator } });
    expect((await call("GET", `/api/hr/cases/${made.data.id}`, { as: investigator })).data.raisedBy).toBe("Anonymous");
    expect((await call("GET", `/api/hr/cases/${made.data.id}?reason=Oversight`, { as: vaulty })).data.raisedBy).toBe("ama.staff");
    expect((await call("GET", `/api/hr/cases/${made.data.id}`, { as: staff })).data.raisedBy).toBe("ama.staff");
  });
});

describe("attendance", () => {
  it("people clock in and out once a day", async () => {
    const i = await call("POST", "/api/hr/attendance/clock", { as: staff, body: { action: "in" } });
    expect(i.status).toBe(200);
    expect(i.data.clockIn).toMatch(/^\d\d:\d\d$/);
    expect((await call("POST", "/api/hr/attendance/clock", { as: staff, body: { action: "in" } })).status).toBe(409);
    expect((await call("POST", "/api/hr/attendance/clock", { as: other, body: { action: "out" } })).status).toBe(409);
    expect((await call("POST", "/api/hr/attendance/clock", { as: staff, body: { action: "out" } })).data.clockOut).toMatch(/^\d\d:\d\d$/);
    const mine = (await call("GET", "/api/hr/attendance/me", { as: staff })).data;
    expect(mine).toMatchObject({ employeeId: amaId, hours: { workStart: "08:00", graceMinutes: 15 } });
    expect(mine.today.clockOut).not.toBeNull();
    expect((await call("POST", "/api/hr/attendance/clock", { as: officer, body: { action: "in" } })).status).toBe(404);
  });

  it("HR imports a time clock file, marks lateness, and corrections keep what was there", async () => {
    const csv = `Staff ID,Date,In,Out\n${amaId},2026-11-02,08:10,17:00\n${kojoId},2026-11-02,9:05,17:30\nAFH-99-9999,2026-11-02,08:00,17:00\n${kojoId},02/11/2026,08:00,17:00`;
    expect((await call("POST", "/api/hr/attendance/import", { as: staff, body: { csv } })).status).toBe(403);
    const imported = await call("POST", "/api/hr/attendance/import", { as: officer, body: { csv } });
    expect(imported.data.saved).toBe(2);
    expect(imported.data.skipped).toHaveLength(2);
    const day = (await call("GET", "/api/hr/attendance?day=2026-11-02", { as: officer })).data;
    const row = (id: string) => day.rows.find((r: any) => r.employeeId === id).entry;
    expect(row(amaId)).toMatchObject({ clockIn: "08:10", late: false, hours: 8.83 });
    expect(row(kojoId)).toMatchObject({ clockIn: "09:05", late: true });
    expect(day.totals).toMatchObject({ people: 2, present: 2, late: 1, absent: 0 });
    const fixed = await call("POST", "/api/hr/attendance/correct", { as: officer, body: { employeeId: kojoId, day: "2026-11-02", clockIn: "08:00", clockOut: "17:30", note: "Clock was down; gate log shows 08:00" } });
    expect(fixed.data).toMatchObject({ late: false, source: "hr", corrected: { by: officer } });
    expect(JSON.parse(fixed.data.corrected.original)).toMatchObject({ clockIn: "09:05", source: "import" });
    const again = await call("POST", "/api/hr/attendance/import", { as: officer, body: { csv: `Staff ID,Date,In,Out\n${kojoId},2026-11-02,09:30,17:00` } });
    expect(again.data).toMatchObject({ saved: 0 });
    expect((await call("GET", "/api/hr/attendance?day=2026-11-02", { as: staff })).status).toBe(403);
  });

  it("working hours are set by HR admins", async () => {
    expect((await call("PUT", "/api/hr/attendance/settings", { as: officer, body: { entityId: "gileara", workStart: "09:00", workEnd: "18:00", graceMinutes: 10 } })).status).toBe(403);
    expect((await call("PUT", "/api/hr/attendance/settings", { as: admin, body: { entityId: "gileara", workStart: "09:00", workEnd: "18:00", graceMinutes: 10 } })).status).toBe(200);
    expect((await call("GET", "/api/hr/attendance/me", { as: staff })).data.hours).toMatchObject({ workStart: "09:00", graceMinutes: 10 });
  });
});

describe("dashboard and reports", () => {
  it("the dashboard counts the people HR keeps records for", async () => {
    const d = await call("GET", "/api/hr/dashboard", { as: officer });
    expect(d.status).toBe(200);
    expect(d.data.figures).toMatchObject({ headcount: 2, presentToday: 1, openCases: null });
    expect(d.data.byCompany).toEqual([{ name: "Gileara", headcount: 2 }]);
    expect(d.data.movements).toHaveLength(12);
    expect((await call("GET", "/api/hr/dashboard", { as: staff })).status).toBe(403);
  });

  it("reports come with a CSV; the restricted ones need a vault grant and are logged", async () => {
    const h = await call("GET", "/api/hr/reports/headcount", { as: officer });
    expect(h.data.columns[0]).toBe("Staff ID");
    expect(h.data.rows.map((r: any) => r[0]).sort()).toEqual([amaId, kojoId].sort());
    expect(h.data.csv.split("\n")[0]).toBe("Staff ID,Name,Company,Department,Job,Category,Joined");
    const a = await call("GET", "/api/hr/reports/attendance?from=2026-11-01&to=2026-11-30", { as: officer });
    expect(a.data.rows.find((r: any) => r[0] === kojoId)).toEqual([kojoId, "Kojo Test", "Gileara Technologies", 1, 0, 9.5]);
    expect((await call("GET", "/api/hr/reports/nope", { as: officer })).status).toBe(404);
    expect((await call("GET", "/api/hr/reports/access_audit", { as: officer })).status).toBe(403);
    const audit = await call("GET", `/api/hr/reports/access_audit?from=2026-01-01&to=${today}`, { as: vaulty });
    expect(audit.data.rows.some((r: any) => r[5] === "Triage")).toBe(true);
    const logged = await db.prepare("SELECT COUNT(*) AS n FROM restricted_reads WHERE subject = 'report:access_audit'").first<{ n: number }>();
    expect(logged?.n).toBe(1);
  });
});

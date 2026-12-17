// 0.17 Centra HR, step 3: leave. Dates are worked out from today, so the tests hold in any year:
// requests go in next year, whose entitlement is written at once (no carry-over until this year ends).
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countDays } from "../src/hr/leave";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const admin = "hr.admin@gmail.com";
const officer = "hr.officer@gmail.com";
const staff = "ama.staff@gmail.com";
const manager = "kofi.manager@gmail.com";
const md = "the.md@gmail.com";
const loner = "no.manager@gmail.com";
const veteran = "long.server@gmail.com";
const outsider = "no.hr@gmail.com";

const Y = new Date().getUTCFullYear();
const N = Y + 1;
const month = new Date().getUTCMonth() + 1;

/** The Monday of the given ISO week-ish: the first Monday on or after `${N}-MM-DD`. */
function mondayFrom(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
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

async function person(email: string, hrRole?: { unit: string; role: string }) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, 'gileara-technologies', 'viewer') ON CONFLICT DO NOTHING").bind(norm(email)).run();
  if (hrRole) await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', ?, 'test', 'now')").bind(norm(email), hrRole.unit, hrRole.role).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

async function employee(first: string, email: string, joinedOn = `${Y}-01-05`) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn, entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const annual = async (as: string, year = N) => (await call("GET", `/api/hr/leave/me?year=${year}`, { as })).data.balances.find((b: any) => b.typeId === "annual");

let amaId = "";
const week = mondayFrom(`${N}-03-01`);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-leave-${Date.now()}` },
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
  for (const p of [staff, manager, md, loner, veteran, outsider]) await person(p);
  // Gileara's Company MD, and Ama's line manager.
  await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES ('company_md@gileara', 'company_md', 'Company MD', 'gileara', 20)").run();
  await db.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES ('oh1', 'company_md@gileara', ?, '2020-01-01', 'test', 'now')").bind(norm(md)).run();
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl1', ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(norm(staff), norm(manager)).run();
  amaId = await employee("Ama", staff);
  await employee("Esi", loner);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("counting days", () => {
  it("leaves out weekends and holidays, counts half days, and counts every day for calendar-day leave", () => {
    expect(countDays("2027-03-01", "2027-03-05")).toBe(5);
    expect(countDays("2027-03-01", "2027-03-08")).toBe(6);
    expect(countDays("2027-03-01", "2027-03-05", { holidays: new Set(["2027-03-03"]) })).toBe(4);
    expect(countDays("2027-03-01", "2027-03-05", { startHalf: true, endHalf: true })).toBe(4);
    expect(countDays("2027-03-01", "2027-03-01", { startHalf: true })).toBe(0.5);
    expect(countDays("2027-03-06", "2027-03-07")).toBe(0);
    expect(countDays("2027-03-01", "2027-03-14", { countsWeekends: true, holidays: new Set(["2027-03-03"]) })).toBe(14);
  });
});

describe("balances", () => {
  it("writes the entitlement into the ledger: the type's 15 days when no policy says otherwise", async () => {
    const b = await annual(staff);
    expect(b).toMatchObject({ entitlement: 15, carriedIn: 0, taken: 0, balance: 15, available: 15, accrual: "yearly" });
    // Asking again writes nothing twice.
    await annual(staff);
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM leave_ledger WHERE employee_id = ? AND year = ? AND kind = 'accrual'").bind(amaId, N).first<{ n: number }>();
    expect(rows!.n).toBe(1);
  });

  it("a monthly policy accrues a twelfth a month; last year's balance carries over up to the limit and the rest expires", async () => {
    expect((await call("POST", "/api/hr/leave/policies", { as: officer, body: { typeId: "annual", entityId: "gileara-technologies", days: 12, accrual: "monthly", carryOverMax: 5 } })).status).toBe(403);
    const p = await call("POST", "/api/hr/leave/policies", { as: admin, body: { typeId: "annual", entityId: "gileara-technologies", days: 12, accrual: "monthly", carryOverMax: 5 } });
    expect(p.status).toBe(201);
    expect((await call("POST", "/api/hr/leave/policies", { as: admin, body: { typeId: "annual", entityId: "gileara-technologies", days: 10, accrual: "yearly", carryOverMax: 0 } })).status).toBe(409);
    expect((await call("POST", "/api/hr/leave/policies", { as: admin, body: { typeId: "sick", days: 10, accrual: "yearly", carryOverMax: 0 } })).data.error).toMatch(/no balance/);
    await employee("Yaw", veteran, `${Y - 1}-07-01`);
    const b = await annual(veteran, Y);
    expect(b).toMatchObject({ accrual: "monthly", carriedIn: 5, entitlement: month });
    const last = await annual(veteran, Y - 1);
    expect(last).toMatchObject({ entitlement: 6, balance: 0 });
    // Back to a yearly 15 for the rest of the tests (the ledger keeps what was written).
    await call("POST", `/api/hr/leave/policies/${p.data.id}/remove`, { as: admin });
  });
});

describe("asking for leave and the approval chain", () => {
  let requestId = "";

  it("quotes the days (no holidays or weekends), the balance and who will decide", async () => {
    expect((await call("POST", "/api/hr/leave/holidays", { as: officer, body: { day: plus(week, 2), name: "Company day off", entityId: "gileara-technologies" } })).status).toBe(403);
    expect((await call("POST", "/api/hr/leave/holidays", { as: admin, body: { day: plus(week, 2), name: "Company day off", entityId: "gileara-technologies" } })).status).toBe(201);
    const q = await call("POST", "/api/hr/leave/quote", { as: staff, body: { typeId: "annual", startsOn: week, endsOn: plus(week, 4), startHalf: true } });
    expect(q.data).toMatchObject({ days: 3.5, chainTitle: "Leave", problems: [], holidays: [{ name: "Company day off" }] });
    expect(q.data.balance).toMatchObject({ available: 15 });
    expect(q.data.steps.map((s: any) => s.names)).toEqual([["kofi.manager"], ["hr.admin", "hr.officer"], ["the.md"]]);
  });

  it("goes step by step: line manager, HR, then the Company MD; each hears when it is their turn", async () => {
    const r = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: week, endsOn: plus(week, 4), note: "Family visit", covering: "Esi" } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: "pending", step: 1, days: 4 });
    requestId = r.data.id;
    expect((await titles(manager))[0]).toBe("Ama Test asked for 4 days of annual leave");
    expect((await annual(staff)).available).toBe(11);
    expect((await call("POST", `/api/hr/leave/requests/${requestId}/decide`, { as: officer, body: { decision: "approve" } })).data.error).toMatch(/waiting for kofi.manager, not you/);
    expect((await call("POST", `/api/hr/leave/requests/${requestId}/decide`, { as: staff, body: { decision: "approve" } })).data.error).toMatch(/Nobody decides their own leave/);
    expect((await call("GET", "/api/hr/leave/approvals", { as: manager })).data.waiting.map((w: any) => w.id)).toEqual([requestId]);
    expect((await call("POST", `/api/hr/leave/requests/${requestId}/decide`, { as: manager, body: { decision: "approve" } })).data.step).toBe(2);
    expect((await titles(officer))[0]).toBe("Ama Test asked for 4 days of annual leave");
    expect((await call("POST", `/api/hr/leave/requests/${requestId}/decide`, { as: officer, body: { decision: "approve" } })).data.step).toBe(3);
    const done = await call("POST", `/api/hr/leave/requests/${requestId}/decide`, { as: md, body: { decision: "approve", note: "Enjoy" } });
    expect(done.data).toMatchObject({ status: "approved", step: null });
    expect(done.data.steps.slice(1).map((s: any) => s.decisions[0].name)).toEqual(["kofi.manager", "hr.officer", "the.md"]);
    expect((await titles(staff))[0]).toBe("Your annual leave is approved");
    expect(await annual(staff)).toMatchObject({ taken: 4, balance: 11, pending: 0, available: 11 });
  });

  it("refuses overlapping leave and more days than are available", async () => {
    const clash = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 3), endsOn: plus(week, 7) } });
    expect(clash.data.error).toMatch(/already have leave/);
    const tooMany = await call("POST", "/api/hr/leave/quote", { as: staff, body: { typeId: "annual", startsOn: plus(week, 14), endsOn: plus(week, 32) } });
    expect(tooMany.data.problems[0]).toMatch(/and 11 are available/);
    expect((await call("POST", "/api/hr/leave/quote", { as: staff, body: { typeId: "paternity", startsOn: plus(week, 14), endsOn: plus(week, 25) } })).data.problems[0]).toMatch(/at most 5 days/);
    expect((await call("POST", "/api/hr/leave/quote", { as: staff, body: { typeId: "annual", startsOn: `${N}-12-28`, endsOn: `${N + 1}-01-04` } })).data.problems[0]).toMatch(/two parts/);
  });

  it("declining needs a reason and tells the person; a waiting request can be withdrawn", async () => {
    const r = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 14), endsOn: plus(week, 15) } });
    expect((await call("POST", `/api/hr/leave/requests/${r.data.id}/decide`, { as: manager, body: { decision: "decline" } })).status).toBe(400);
    const d = await call("POST", `/api/hr/leave/requests/${r.data.id}/decide`, { as: manager, body: { decision: "decline", note: "Month-end close" } });
    expect(d.data).toMatchObject({ status: "declined", decisionNote: "Month-end close" });
    expect((await titles(staff))[0]).toBe("Your annual leave was declined");
    const w = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 21), endsOn: plus(week, 21) } });
    expect((await call("POST", `/api/hr/leave/requests/${w.data.id}/withdraw`, { as: staff })).data.status).toBe("withdrawn");
    expect((await annual(staff)).available).toBe(11);
  });

  it("approved leave not yet started can be cancelled, and the days come back", async () => {
    expect((await call("POST", `/api/hr/leave/requests/${requestId}/cancel`, { as: outsider })).status).toBe(403);
    const c = await call("POST", `/api/hr/leave/requests/${requestId}/cancel`, { as: officer });
    expect(c.data.status).toBe("cancelled");
    expect((await titles(staff))[0]).toBe("HR cancelled your leave");
    expect(await annual(staff)).toMatchObject({ taken: 0, balance: 15 });
  });

  it("unpaid leave over 14 days takes its own chain; vacant offices and a missing line manager fall to HR officers", async () => {
    const q = await call("POST", "/api/hr/leave/quote", { as: staff, body: { typeId: "unpaid", startsOn: plus(week, 42), endsOn: plus(week, 67) } });
    expect(q.data.chainTitle).toBe("Unpaid leave over 14 days");
    expect(q.data.steps.at(-1)).toMatchObject({ label: "Head of HR and Company MD both approve" });
    expect(q.data.steps.at(-1).names.sort()).toEqual(["hr.admin", "hr.officer", "the.md"]);
    const r = await call("POST", "/api/hr/leave/requests", { as: loner, body: { typeId: "annual", startsOn: week, endsOn: plus(week, 1) } });
    expect(r.data.steps[1].groups[0]).toMatchObject({ label: "HR officer", insteadOf: "Their line manager", names: ["hr.admin", "hr.officer"] });
  });
});

describe("HR's view, adjustments and the calendar", () => {
  it("HR adjusts a balance with a reason; never their own, and only tracked leave", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/leave/adjust`, { as: officer, body: { typeId: "annual", year: N, days: 2, note: "Long-service days" } });
    expect(r.status).toBe(200);
    expect(r.data.balances.find((b: any) => b.typeId === "annual")).toMatchObject({ adjustments: 2, balance: 17 });
    expect(r.data.ledger[0]).toMatchObject({ kind: "adjustment", days: 2, note: "Long-service days", createdBy: officer });
    expect((await call("POST", `/api/hr/people/${amaId}/leave/adjust`, { as: officer, body: { typeId: "sick", year: N, days: 2, note: "x x x" } })).data.error).toMatch(/no balance/);
    expect((await call("POST", `/api/hr/people/${amaId}/leave/adjust`, { as: manager, body: { typeId: "annual", year: N, days: 2, note: "Because" } })).status).toBe(403);
    expect((await call("GET", `/api/hr/people/${amaId}/leave?year=${N}`, { as: manager })).data.can.adjust).toBe(false);
    expect((await call("GET", `/api/hr/people/${amaId}/leave`, { as: outsider })).status).toBe(403);
  });

  it("the calendar shows a manager their reports' leave and the holidays; others see nobody else's", async () => {
    const r = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 7), endsOn: plus(week, 8) } });
    const m = plus(week, 7).slice(0, 7);
    const cal = await call("GET", `/api/hr/leave/calendar?month=${m}`, { as: manager });
    expect(cal.data.absences).toEqual([expect.objectContaining({ requestId: r.data.id, employeeName: "Ama Test", status: "pending" })]);
    expect((await call("GET", `/api/hr/leave/calendar?month=${m}`, { as: outsider })).data.absences).toEqual([]);
    expect((await call("GET", `/api/hr/leave/calendar?month=${week.slice(0, 7)}`, { as: staff })).data.holidays.map((h: any) => h.name)).toContain("Company day off");
    const year = await call("GET", `/api/hr/leave/calendar?month=${m.slice(0, 4)}`, { as: manager });
    expect(year.data.month).toBe(m.slice(0, 4));
    expect(year.data.absences).toEqual([expect.objectContaining({ requestId: r.data.id })]);
  });

  it("leave types are changed by a group HR admin only", async () => {
    expect((await call("GET", "/api/hr/leave/settings", { as: staff })).status).toBe(403);
    const s = await call("GET", "/api/hr/leave/settings", { as: officer });
    expect(s.data).toMatchObject({ groupAdmin: false, adminUnits: [] });
    const body = { name: "Annual leave", paid: true, tracked: true, needsDocument: false, countsWeekends: false, days: 18, active: true };
    expect((await call("PUT", "/api/hr/leave/types/annual", { as: officer, body })).status).toBe(403);
    expect((await call("PUT", "/api/hr/leave/types/annual", { as: admin, body })).data.days).toBe(18);
    expect((await call("GET", `/api/hr/leave/settings?year=${N}`, { as: admin })).data.holidays.map((h: any) => h.name)).toContain("Company day off");
  });
});

// 0.17 plan step 5 (docs/HR-0.17-PLAN.md, section E): the small links.
describe("acting managers and leave HR records", () => {
  it("an acting manager decides leave in the manager's place while they cover", async () => {
    // The request is waiting for Kofi when he goes away and Long covers for him.
    const r = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 140), endsOn: plus(week, 140) } });
    expect(r.status).toBe(201);
    const later = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 154), endsOn: plus(week, 154) } });
    expect((await call("GET", "/api/hr/leave/approvals", { as: veteran })).data.waiting).toEqual([]);
    await db.prepare("INSERT INTO acting_managers (id, manager_norm, acting_norm, starts_on, last_day, reason, created_by, created_at) VALUES ('act1', ?, ?, ?, ?, 'Away', 'test', 'now')").bind(norm(manager), norm(veteran), plus(new Date().toISOString().slice(0, 10), -1), plus(new Date().toISOString().slice(0, 10), 10)).run();
    const waiting = (await call("GET", "/api/hr/leave/approvals", { as: veteran })).data.waiting;
    expect(waiting.map((w: any) => w.id)).toContain(r.data.id);
    const d = await call("POST", `/api/hr/leave/requests/${r.data.id}/decide`, { as: veteran, body: { decision: "approve" } });
    expect(d.status).toBe(200);
    expect(d.data.steps[1].decisions[0]).toMatchObject({ by: veteran, for: manager, name: "long.server, acting for kofi.manager" });
    expect(d.data.step).toBe(2);
    // A request made during the cover reaches the acting manager too; once the cover ends, they no longer decide ones waiting for the manager.
    const r2 = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 147), endsOn: plus(week, 147) } });
    expect(await titles(veteran)).toContain("Ama Test asked for 1 day of annual leave");
    await db.prepare("UPDATE acting_managers SET ended_at = 'now', ended_by = 'test' WHERE id = 'act1'").run();
    expect((await call("POST", `/api/hr/leave/requests/${later.data.id}/decide`, { as: veteran, body: { decision: "approve" } })).status).toBe(403);
  });

  it("HR records leave for staff without a sign-in, earlier dates included, filed as approved", async () => {
    const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: "Kojo", lastName: "Test", joinedOn: `${Y}-01-05`, entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Driver", category: "permanent" } });
    expect(r.status).toBe(201);
    const kojo = r.data.id;
    const day = mondayFrom(`${Y}-02-01`);
    const rec = await call("POST", `/api/hr/people/${kojo}/leave`, { as: officer, body: { typeId: "sick", startsOn: day, endsOn: plus(day, 1), note: "Doctor's note on file" } });
    expect(rec.status).toBe(201);
    expect(rec.data).toMatchObject({ status: "approved", days: 2, chainTitle: "Recorded by HR", requestedBy: officer });
    expect((await call("POST", `/api/hr/people/${kojo}/leave`, { as: officer, body: { typeId: "sick", startsOn: day, endsOn: day } })).data.error).toMatch(/Kojo Test already has leave/);
    expect((await call("POST", `/api/hr/people/${kojo}/leave`, { as: manager, body: { typeId: "sick", startsOn: plus(day, 7), endsOn: plus(day, 7) } })).status).toBe(403);
    const seen = (await call("GET", `/api/hr/people/${kojo}/leave?year=${Y}`, { as: officer })).data.requests;
    expect(seen.map((x: any) => x.id)).toContain(rec.data.id);
  });
});

describe("Company MD steps for the holding company's own staff", () => {
  const headHr = "head.hr@gmail.com";
  const ceo = "the.ceo@gmail.com";
  const hrStaff = "efua.hr@gmail.com";

  it("go to the head of their group unit, or the Executive Committee Chairperson when that head is the person", async () => {
    for (const p of [headHr, ceo, hrStaff]) await person(p);
    await db.prepare("INSERT OR IGNORE INTO org_units (id, code, name, entity_id, classification, reports_to, sort, created_at) VALUES ('ou-hrm', 'ORG-AFH-HRM', 'Human Resources', 'afh', 'group_function', 'ceo', 1, 'now')").run();
    await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, org_unit_id, sort) VALUES ('head_hr@afh', 'head_hr', 'Head of HR', 'afh', 'ou-hrm', 7)").run();
    await db.prepare("INSERT OR IGNORE INTO offices (id, kind, title, entity_id, sort) VALUES ('ceo@afh', 'ceo', 'Executive Committee Chairperson', 'afh', 2)").run();
    await db.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES ('oh-hr', 'head_hr@afh', ?, '2020-01-01', 'test', 'now'), ('oh-ceo', 'ceo@afh', ?, '2020-01-01', 'test', 'now')").bind(norm(headHr), norm(ceo)).run();
    for (const [first, email] of [["Efua", hrStaff], ["Abena", headHr]]) {
      const r = await call("POST", "/api/hr/people", { as: admin, body: { firstName: first, lastName: "Test", email, joinedOn: `${Y}-01-05`, entityId: "afh", orgUnitId: "ou-hrm", jobTitle: "HR", category: "permanent" } });
      expect(r.status).toBe(201);
      await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES (?, ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), norm(email), norm(manager)).run();
    }
    const mdStep = (r: any) => r.data.steps.find((s: any) => s.label === "Department head or Company MD approves");
    const staffLeave = await call("POST", "/api/hr/leave/requests", { as: hrStaff, body: { typeId: "annual", startsOn: plus(week, 210), endsOn: plus(week, 210) } });
    expect(staffLeave.status).toBe(201);
    expect(mdStep(staffLeave).groups[0].people).toEqual([headHr]);
    const headLeave = await call("POST", "/api/hr/leave/requests", { as: headHr, body: { typeId: "annual", startsOn: plus(week, 211), endsOn: plus(week, 211) } });
    expect(headLeave.status).toBe(201);
    expect(mdStep(headLeave).groups[0].people).toEqual([ceo]);
    // A subsidiary keeps its own Company MD.
    const ama = await call("POST", "/api/hr/leave/requests", { as: staff, body: { typeId: "annual", startsOn: plus(week, 212), endsOn: plus(week, 212) } });
    expect(mdStep(ama).groups[0].people).toEqual([md]);
  });
});

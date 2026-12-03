// 0.17 Centra HR, step 4: capacity development (docs/HR-0.17-PLAN.md, section D).
// Training needs and who agrees them, courses and sessions, booking and nominating, attendance and
// outcomes, certificates in the personnel file, mandatory-training compliance, reminders and reports.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const officer = "hr.officer@gmail.com";
const manager = "team.lead@gmail.com";
const staff = "ama.staff@gmail.com";
const loner = "yaw.loner@gmail.com";
const outsider = "someone.else@gmail.com";
const PDF = new TextEncoder().encode("%PDF-1.4\n% a certificate\n");
const UNIT = "gileara-technologies";

const today = new Date().toISOString().slice(0, 10);
const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const addMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
};

async function call(method: string, path: string, opts: { as?: string; body?: unknown; raw?: Uint8Array } = {}) {
  const headers: Record<string, string> = { "Content-Type": opts.raw ? "application/pdf" : "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: (opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body))) as never });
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

async function employee(first: string, email: string, departmentCode = "IT") {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn: "2025-01-06", entityId: UNIT, departmentCode, jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const mine = async (as: string) => (await call("GET", "/api/hr/training/me", { as })).data;
const board = async () => (await call("GET", "/api/hr/training", { as: officer })).data;

let amaId = "";
let yawId = "";
let safetyId = "";
let excelId = "";
let sessionId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-training-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) await db.prepare(statement).run();
  }
  await person(officer, { unit: "gileara", role: "officer" });
  for (const p of [manager, staff, loner, outsider]) await person(p);
  amaId = await employee("Ama", staff);
  await employee("Kofi", manager);
  yawId = await employee("Yaw", loner, "FIN");
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES (?, ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), norm(staff), norm(manager)).run();
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("courses", () => {
  it("are kept by HR, with who must hold them and how long a certificate lasts", async () => {
    const r = await call("POST", "/api/hr/training/courses", { as: officer, body: { entityId: UNIT, title: "Fire safety", provider: "external", providerName: "Safety Ltd", mandatoryFor: "company", validMonths: 12 } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ mandatoryLabel: "Everyone at Gileara Technologies", validMonths: 12, can: { edit: true } });
    safetyId = r.data.id;
    const ex = await call("POST", "/api/hr/training/courses", { as: officer, body: { entityId: UNIT, title: "Spreadsheets", provider: "internal" } });
    excelId = ex.data.id;
    expect(ex.data.mandatoryLabel).toBe("Not mandatory");
    expect((await call("POST", "/api/hr/training/courses", { as: officer, body: { entityId: UNIT, title: "X", provider: "internal", mandatoryFor: "department" } })).status).toBe(400);
    expect((await call("POST", "/api/hr/training/courses", { as: staff, body: { entityId: UNIT, title: "Mine", provider: "internal" } })).status).toBe(403);
  });

  it("show a mandatory course nobody holds as a gap", async () => {
    const b = await board();
    const gaps = b.compliance.filter((r: any) => r.courseId === safetyId);
    expect(gaps.map((r: any) => r.status)).toEqual(["missing", "missing", "missing"]);
    const dash = (await call("GET", "/api/hr/dashboard", { as: officer })).data;
    expect(dash.alerts.map((a: any) => a.text)).toContain("3 mandatory training gaps");
    expect((await mine(staff)).mandatory).toMatchObject([{ courseTitle: "Fire safety", status: "missing" }]);
  });
});

describe("training needs", () => {
  it("raised by the person wait for their line manager", async () => {
    const r = await call("POST", "/api/hr/training/needs", { as: staff, body: { title: "Advanced spreadsheets", kind: "skill", priority: "high", courseId: excelId } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: "raised", source: "self", can: { decide: false, drop: true } });
    expect(await titles(manager)).toContain("Ama Test asks for training: Advanced spreadsheets");
    const m = await mine(manager);
    expect(m.toAgree.needs.map((n: any) => n.title)).toEqual(["Advanced spreadsheets"]);
    expect(m.toAgree.needs[0].can.decide).toBe(true);
    expect((await call("POST", `/api/hr/training/needs/${r.data.id}/decide`, { as: staff, body: { decision: "agree" } })).status).toBe(403);
    expect((await call("POST", `/api/hr/training/needs/${r.data.id}/decide`, { as: manager, body: { decision: "decline" } })).status).toBe(400);
    const d = await call("POST", `/api/hr/training/needs/${r.data.id}/decide`, { as: manager, body: { decision: "agree", note: "Good idea" } });
    expect(d.data.status).toBe("agreed");
    expect(await titles(staff)).toContain("Your training request is agreed: Advanced spreadsheets");
    expect(await titles(officer)).toContain("Training to plan for Ama Test: Advanced spreadsheets");
    expect((await board()).needs.map((n: any) => [n.title, n.status])).toContainEqual(["Advanced spreadsheets", "agreed"]);
  });

  it("go to HR when the person has no line manager, and are agreed already when HR raises them", async () => {
    const r = await call("POST", "/api/hr/training/needs", { as: loner, body: { title: "Report writing", kind: "development" } });
    expect(await titles(officer)).toContain("Yaw Test asks for training: Report writing");
    expect((await board()).needs.find((n: any) => n.id === r.data.id).can.decide).toBe(true);
    const hr = await call("POST", "/api/hr/training/needs", { as: officer, body: { employeeId: yawId, title: "Fire drill", kind: "compliance", courseId: safetyId } });
    expect(hr.data).toMatchObject({ status: "agreed", source: "hr" });
    expect((await call("POST", "/api/hr/training/needs", { as: outsider, body: { employeeId: amaId, title: "Nope", kind: "skill" } })).status).toBe(403);
  });

  it("come from a review: the training the reviewer names becomes an agreed need", async () => {
    const id = crypto.randomUUID();
    await db.prepare("INSERT INTO reviews (id, kind, employee_id, reviewer, status, due_on, created_by, created_at) VALUES (?, 'annual', ?, ?, 'manager', ?, 'test', 'now')").bind(id, amaId, manager, today).run();
    const r = await call("POST", `/api/hr/reviews/${id}/manager`, { as: manager, body: { comments: "Solid year", rating: 4, trainingNeed: "Presenting to clients" } });
    expect(r.status).toBe(200);
    expect(r.data.trainingNeed).toBe("Presenting to clients");
    const need = (await mine(staff)).needs.find((n: any) => n.title === "Presenting to clients");
    expect(need).toMatchObject({ source: "review", status: "agreed" });
  });
});

describe("sessions and bookings", () => {
  it("HR schedules a session and books people, up to its capacity", async () => {
    const s = await call("POST", "/api/hr/training/sessions", { as: officer, body: { courseId: safetyId, startsOn: today, times: "9:00 to 12:00", place: "Board room", capacity: 2, facilitator: "Safety Ltd" } });
    expect(s.status).toBe(201);
    sessionId = s.data.id;
    const need = (await board()).needs.find((n: any) => n.title === "Fire drill");
    const b = await call("POST", `/api/hr/training/sessions/${sessionId}/book`, { as: officer, body: { employeeIds: [yawId], needId: need.id } });
    expect(b.data).toMatchObject({ booked: 1, seatsLeft: 1 });
    expect(await titles(loner)).toContain("You are booked on Fire safety");
    expect((await board()).needs.find((n: any) => n.id === need.id).status).toBe("planned");
    expect((await call("POST", `/api/hr/training/sessions/${sessionId}/book`, { as: staff, body: { employeeIds: [amaId] } })).status).toBe(403);
  });

  it("people put themselves forward and their line manager agrees", async () => {
    const m = await mine(staff);
    expect(m.sessions.map((s: any) => s.id)).toContain(sessionId);
    const n = await call("POST", `/api/hr/training/sessions/${sessionId}/nominate`, { as: staff, body: { note: "Due for it" } });
    expect(n.status).toBe(201);
    expect(n.data.status).toBe("nominated");
    expect(await titles(manager)).toContain("Ama Test would like to attend Fire safety");
    expect((await call("POST", `/api/hr/training/sessions/${sessionId}/nominate`, { as: staff, body: {} })).status).toBe(409);
    const d = await call("POST", `/api/hr/training/bookings/${n.data.id}/decide`, { as: manager, body: { decision: "agree" } });
    expect(d.data.status).toBe("booked");
    expect(await titles(staff)).toContain("You are booked on Fire safety");
    // The session is now full.
    expect((await call("POST", `/api/hr/training/sessions/${sessionId}/book`, { as: officer, body: { employeeIds: [(await board()).people.find((p: any) => p.name === "Kofi Test").id] } })).status).toBe(409);
  });

  it("HR records attendance and the outcome; a pass closes the need and counts as held", async () => {
    const s = (await board()).sessions.find((x: any) => x.id === sessionId);
    const yaw = s.bookings.find((b: any) => b.employeeId === yawId);
    const ama = s.bookings.find((b: any) => b.employeeId === amaId);
    expect((await call("POST", `/api/hr/training/bookings/${yaw.id}/complete`, { as: officer, body: { attended: true } })).status).toBe(400);
    const done = await call("POST", `/api/hr/training/bookings/${yaw.id}/complete`, { as: officer, body: { attended: true, outcome: "passed" } });
    expect(done.data).toMatchObject({ status: "attended", outcome: "passed", completedOn: today, can: { certificate: true } });
    expect((await board()).needs.find((n: any) => n.title === "Fire drill")).toBeUndefined();
    await call("POST", `/api/hr/training/bookings/${ama.id}/complete`, { as: officer, body: { attended: false } });
    const rows = (await board()).compliance.filter((r: any) => r.courseId === safetyId);
    expect(rows.find((r: any) => r.employeeId === yawId)).toMatchObject({ status: "ok", expiresOn: addMonths(today, 12) });
    expect(rows.find((r: any) => r.employeeId === amaId).status).toBe("missing");
  });

  it("a certificate goes into the personnel file, linked to the course, expiring with it", async () => {
    const yaw = (await board()).sessions.find((x: any) => x.id === sessionId).bookings.find((b: any) => b.employeeId === yawId);
    const r = await call("POST", `/api/hr/training/bookings/${yaw.id}/certificate?name=fire.pdf`, { as: loner, raw: PDF });
    expect(r.status).toBe(201);
    expect(r.data.certificateDocumentId).toBeTruthy();
    const file = (await call("GET", `/api/hr/people/${yawId}/file`, { as: officer })).data;
    expect(file.documents.find((d: any) => d.id === r.data.certificateDocumentId)).toMatchObject({ category: "certificate", courseId: safetyId, expiresOn: addMonths(today, 12), state: "pending" });
    expect((await mine(loner)).certificates).toMatchObject([{ courseTitle: "Fire safety", status: "ok" }]);
  });

  it("cancelling a session cancels its places and tells those booked", async () => {
    const s = await call("POST", "/api/hr/training/sessions", { as: officer, body: { courseId: excelId, startsOn: plus(today, 20) } });
    const need = (await board()).needs.find((n: any) => n.title === "Advanced spreadsheets");
    await call("POST", `/api/hr/training/sessions/${s.data.id}/book`, { as: officer, body: { employeeIds: [amaId], needId: need.id } });
    const c = await call("PUT", `/api/hr/training/sessions/${s.data.id}`, { as: officer, body: { courseId: excelId, startsOn: plus(today, 20), status: "cancelled" } });
    expect(c.data.status).toBe("cancelled");
    expect(await titles(staff)).toContain(`Cancelled: Spreadsheets on ${plus(today, 20)}`);
    expect((await board()).needs.find((n: any) => n.id === need.id).status).toBe("agreed");
  });
});

describe("compliance, reminders and reports", () => {
  it("a certificate filed from the personnel file counts, and lapsing soon is flagged", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/documents?name=fire.pdf&category=certificate&title=Fire%20safety&tier=manager_hr&expiresOn=${plus(today, 45)}&courseId=${safetyId}`, { as: officer, raw: PDF });
    expect(r.status).toBe(201);
    const row = (await board()).compliance.find((x: any) => x.courseId === safetyId && x.employeeId === amaId);
    expect(row).toMatchObject({ status: "expiring", expiresOn: plus(today, 45) });
    expect((await call("GET", "/api/hr/dashboard", { as: officer })).data.alerts.map((a: any) => a.text)).toContain("1 training certificate lapsing soon");
  });

  it("reminds the person and HR 60 days before a certificate lapses", async () => {
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "0 6 * * *" });
    expect(await titles(officer)).toContain("Ama Test's Fire safety certificate expires in 45 days");
    expect(await titles(staff)).toContain("Your Fire safety certificate expires in 45 days");
  });

  it("reports training completed and mandatory compliance", async () => {
    const done = (await call("GET", `/api/hr/reports/training_completed?from=${plus(today, -1)}&to=${today}`, { as: officer })).data;
    expect(done.rows.map((r: any) => [r[1], r[4], r[7]])).toEqual([["Yaw Test", "Fire safety", "passed"]]);
    const comp = (await call("GET", "/api/hr/reports/training_compliance", { as: officer })).data;
    expect(comp.rows.map((r: any) => [r[1], r[5]])).toEqual([
      ["Ama Test", "Lapses within 60 days"],
      ["Kofi Test", "Not held"],
      ["Yaw Test", "Held"],
    ]);
    expect((await call("GET", "/api/hr/reports/training_compliance", { as: staff })).status).toBe(403);
  });

  it("training on the record is for the person, their manager and HR", async () => {
    expect((await call("GET", `/api/hr/people/${amaId}/training`, { as: manager })).status).toBe(200);
    expect((await call("GET", `/api/hr/people/${amaId}/training`, { as: outsider })).status).toBe(404);
    const t = (await call("GET", `/api/hr/people/${amaId}/training`, { as: officer })).data;
    expect(t.needs.length).toBeGreaterThan(0);
    expect(t.mandatory[0].status).toBe("expiring");
  });
});

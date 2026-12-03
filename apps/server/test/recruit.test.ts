// 0.17 Centra HR, step 6: recruitment from vacancy to hire, and reviews, probation and goals.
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
const manager = "team.lead@gmail.com";
const md = "the.md@gmail.com";
const headHr = "head.hr@gmail.com";
const headFin = "head.finance@gmail.com";
const ceo = "the.ceo@gmail.com";
const staff = "ama.staff@gmail.com";
const newbie = "yaw.newbie@gmail.com";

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

async function reportsTo(who: string, boss: string) {
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES (?, ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), norm(who), norm(boss)).run();
}

async function employee(first: string, email: string, joinedOn: string) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn, entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const decide = (id: string, as: string, decision = "approve", note = "") => call("POST", `/api/hr/approvals/${id}/decide`, { as, body: { decision, note } });

let amaId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-recruit-${Date.now()}` },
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
  for (const p of [md, headHr, headFin, ceo, staff, newbie]) await person(p);
  await holds("company_md@gileara", "company_md", "gileara", md);
  await holds("head_hr@afh", "head_hr", "afh", headHr);
  await holds("head_finance@afh", "head_finance", "afh", headFin);
  await holds("ceo@afh", "ceo", "afh", ceo);
  amaId = await employee("Ama", staff, "2026-01-05");
  await employee("Kofi", manager, "2020-01-01");
  await reportsTo(staff, manager);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("recruitment", () => {
  let vacancyId = "";
  let appId = "";

  it("a manager asks for a vacancy; it opens once HR, Finance and the Company MD approve", async () => {
    const body = { entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Data analyst", category: "permanent", grade: "G3", headcount: 1, budgeted: true, salaryMin: "3000", salaryMax: "4500", reason: "Growing reporting work" };
    expect((await call("POST", "/api/hr/vacancies", { as: staff, body })).status).toBe(403);
    const made = await call("POST", "/api/hr/vacancies", { as: manager, body });
    expect(made.status).toBe(201);
    vacancyId = made.data.id;
    expect(made.data).toMatchObject({ status: "pending", hiringManager: manager, can: { addCandidates: false } });
    const flow = (await call("GET", "/api/hr/approvals", { as: headHr })).data.waiting[0];
    expect(flow).toMatchObject({ kind: "vacancy", title: "Vacancy: Data analyst", chainTitle: "Vacancy within budget" });
    expect((await decide(flow.id, headHr)).data.step).toBe(2);
    expect((await decide(flow.id, headFin)).data.step).toBe(3);
    expect((await decide(flow.id, md)).data.status).toBe("approved");
    expect((await call("GET", `/api/hr/vacancies/${vacancyId}`, { as: manager })).data).toMatchObject({ status: "open", can: { addCandidates: true } });
    expect(await titles(manager)).toContain("Vacancy open: Data analyst");
    expect((await call("GET", `/api/hr/vacancies/${vacancyId}`, { as: staff })).status).toBe(404);
    expect((await call("GET", "/api/hr/vacancies", { as: officer })).data.vacancies.map((v: any) => v.id)).toContain(vacancyId);
  });

  it("an unbudgeted vacancy goes to the CEO instead", async () => {
    const made = await call("POST", "/api/hr/vacancies", { as: manager, body: { entityId: "gileara-technologies", jobTitle: "Designer", category: "contract", headcount: 1, budgeted: false, reason: "New product" } });
    const flow = (await call("GET", "/api/hr/approvals", { as: headHr })).data.waiting.find((f: any) => f.title === "Vacancy: Designer");
    expect(flow.chainTitle).toBe("Vacancy outside the budget");
    expect(flow.steps.at(-1).groups[0].names).toEqual(["the.ceo"]);
    expect((await call("POST", `/api/hr/approvals/${flow.id}/withdraw`, { as: manager })).data.status).toBe("withdrawn");
    expect((await call("GET", `/api/hr/vacancies/${made.data.id}`, { as: manager })).data.status).toBe("cancelled");
  });

  it("the hiring manager adds candidates and moves them through the stages", async () => {
    const added = await call("POST", `/api/hr/vacancies/${vacancyId}/applications`, { as: manager, body: { firstName: "Yaw", lastName: "Mensah", email: newbie, source: "Referral", note: "Strong SQL" } });
    expect(added.status).toBe(201);
    appId = added.data.id;
    expect((await call("POST", `/api/hr/vacancies/${vacancyId}/applications`, { as: officer, body: { firstName: "Yaw", lastName: "Mensah", email: newbie } })).status).toBe(409);
    expect((await call("POST", `/api/hr/applications/${appId}/move`, { as: staff, body: { stage: "interview" } })).status).toBe(403);
    const moved = await call("POST", `/api/hr/applications/${appId}/move`, { as: manager, body: { stage: "interview", rating: 4, note: "Good first call" } });
    expect(moved.data).toMatchObject({ stage: "interview", rating: 4, can: { move: true, offer: false } });
    expect(moved.data.events.map((e: any) => e.stage)).toEqual(["applied", "interview"]);
    expect((await call("POST", `/api/hr/applications/${appId}/move`, { as: manager, body: { stage: "hired" } })).status).toBe(400);
  });

  it("HR drafts an offer; outside the band it needs the CEO; once approved and accepted, HR hires", async () => {
    await call("POST", "/api/hr/pay/bands", { as: admin, body: { entityId: "gileara", grade: "G3", min: "3000", mid: "3800", max: "4500" } });
    expect((await call("POST", `/api/hr/applications/${appId}/offers`, { as: manager, body: { basic: "4000", startsOn: "2027-01-04" } })).status).toBe(403);
    const high = await call("POST", `/api/hr/applications/${appId}/offers`, { as: officer, body: { grade: "G3", basic: "5000", startsOn: "2027-01-04" } });
    expect(high.status).toBe(201);
    expect(high.data).toMatchObject({ status: "pending", outsideBand: true, gross: "5000.00" });
    const hf = (await call("GET", "/api/hr/approvals", { as: headHr })).data.waiting.find((f: any) => f.kind === "offer");
    expect(hf.chainTitle).toBe("Offer outside the salary band");
    expect((await call("POST", `/api/hr/approvals/${hf.id}/withdraw`, { as: officer })).data.status).toBe("withdrawn");

    const offer = await call("POST", `/api/hr/applications/${appId}/offers`, { as: officer, body: { grade: "G3", basic: "4000", allowances: [{ name: "Transport", amount: "300" }], startsOn: "2027-01-04" } });
    expect(offer.data.outsideBand).toBe(false);
    const f = (await call("GET", "/api/hr/approvals", { as: headHr })).data.waiting.find((x: any) => x.kind === "offer");
    expect(f.chainTitle).toBe("Offer within the salary band");
    await decide(f.id, headHr);
    expect((await decide(f.id, md)).data.status).toBe("approved");
    expect(await titles(officer)).toContain("Offer to Yaw Mensah approved");

    expect((await call("POST", `/api/hr/applications/${appId}/hire`, { as: officer, body: {} })).status).toBe(409);
    expect((await call("POST", `/api/hr/offers/${offer.data.id}/respond`, { as: officer, body: { answer: "accepted", note: "Signed" } })).data.status).toBe("accepted");
    const hired = await call("POST", `/api/hr/applications/${appId}/hire`, { as: officer, body: { workLocation: "Accra" } });
    expect(hired.status).toBe(201);
    expect(hired.data).toMatchObject({ name: "Yaw Mensah", joinedOn: "2027-01-04", current: { jobTitle: "Data analyst", entityId: "gileara-technologies" } });
    const pay = await db.prepare("SELECT basic_pesewas, grade FROM compensation WHERE employee_id = ?").bind(hired.data.id).first<any>();
    expect(pay).toMatchObject({ basic_pesewas: 400000, grade: "G3" });
    // The offer drafts the new contract; onboarding starts once it is signed (hiring.test.ts).
    const onboarding = await db.prepare("SELECT kind FROM hr_checklists WHERE employee_id = ?").bind(hired.data.id).first<any>();
    expect(onboarding).toBeNull();
    const vac = (await call("GET", `/api/hr/vacancies/${vacancyId}`, { as: officer })).data;
    expect(vac).toMatchObject({ status: "filled", filled: 1 });
    expect(vac.pipeline[0]).toMatchObject({ stage: "hired", employeeId: hired.data.id, contractDoc: { status: "draft" } });
    expect(await titles(manager)).toContain("Yaw Mensah is joining");
  });
});

describe("performance", () => {
  let cycleId = "";
  let reviewId = "";

  it("an HR admin starts a cycle: everyone with a line manager gets a review", async () => {
    const body = { entityId: "gileara", title: "2026 annual review", kind: "annual", periodFrom: "2026-01-01", periodTo: "2026-12-31", selfDue: "2027-01-15", managerDue: "2027-01-31" };
    expect((await call("POST", "/api/hr/review-cycles", { as: officer, body })).status).toBe(403);
    const made = await call("POST", "/api/hr/review-cycles", { as: admin, body });
    expect(made.status).toBe(201);
    cycleId = made.data.id;
    expect(made.data.progress).toMatchObject({ total: 1, self: 1 });
    expect(await titles(staff)).toContain("2026 annual review: your review");
    const mine = (await call("GET", "/api/hr/reviews/me", { as: staff })).data;
    reviewId = mine.mine[0].id;
    expect(mine.mine[0]).toMatchObject({ kind: "annual", status: "self", reviewer: manager, can: { self: true } });
    expect((await call("GET", "/api/hr/reviews/me", { as: manager })).data.toReview.map((r: any) => r.id)).toEqual([reviewId]);
  });

  it("goes employee, then reviewer with a rating, then acknowledgement", async () => {
    expect((await call("POST", `/api/hr/reviews/${reviewId}/manager`, { as: manager, body: { comments: "Early", rating: 4 } })).status).toBe(409);
    expect((await call("POST", `/api/hr/reviews/${reviewId}/self`, { as: manager, body: { comments: "Not mine" } })).status).toBe(403);
    expect((await call("POST", `/api/hr/reviews/${reviewId}/self`, { as: staff, body: { comments: "Delivered the dashboards", rating: 4 } })).data.status).toBe("manager");
    expect(await titles(manager)).toContain("Ama Test handed in their review");
    expect((await call("POST", `/api/hr/reviews/${reviewId}/manager`, { as: officer, body: { comments: "x", rating: 3 } })).status).toBe(403);
    const reviewed = await call("POST", `/api/hr/reviews/${reviewId}/manager`, { as: manager, body: { comments: "Strong year", rating: 4 } });
    expect(reviewed.data).toMatchObject({ status: "acknowledge", rating: 4 });
    const done = await call("POST", `/api/hr/reviews/${reviewId}/acknowledge`, { as: staff, body: { comment: "Thank you" } });
    expect(done.data).toMatchObject({ status: "done", employeeComment: "Thank you" });
    const board = (await call("GET", "/api/hr/performance", { as: officer })).data;
    expect(board.cycles[0]).toMatchObject({ id: cycleId, progress: { done: 1 }, ratings: { 4: 1 }, can: { close: false } });
    expect((await call("GET", "/api/hr/performance", { as: staff })).status).toBe(403);
    expect((await call("POST", `/api/hr/review-cycles/${cycleId}/close`, { as: admin })).data.status).toBe("closed");
  });

  it("probation reviews at 30, 60 and 90 days; the 90-day confirmation runs through the chain and confirms the contract", async () => {
    await db.prepare("INSERT INTO employee_contracts (id, employee_id, type, starts_on, probation_months, recorded_by, recorded_at, updated_at) VALUES ('c1', ?, 'permanent', '2026-01-05', 3, 'test', 'now', 'now')").bind(amaId).run();
    expect((await call("POST", `/api/hr/people/${amaId}/probation-reviews`, { as: manager, body: {} })).status).toBe(403);
    const made = await call("POST", `/api/hr/people/${amaId}/probation-reviews`, { as: officer, body: {} });
    expect(made.status).toBe(201);
    expect(made.data.reviews.map((r: any) => [r.kind, r.dueOn, r.status])).toEqual([
      ["probation_30", "2026-02-04", "manager"],
      ["probation_60", "2026-03-06", "manager"],
      ["probation_90", "2026-04-05", "manager"],
    ]);
    expect((await call("POST", `/api/hr/people/${amaId}/probation-reviews`, { as: officer, body: {} })).status).toBe(409);
    const ninety = made.data.reviews[2].id;
    expect((await call("POST", `/api/hr/reviews/${ninety}/manager`, { as: manager, body: { comments: "Settled in well", rating: 4 } })).status).toBe(400);
    const sent = await call("POST", `/api/hr/reviews/${ninety}/manager`, { as: manager, body: { comments: "Settled in well", rating: 4, recommendation: "confirm" } });
    expect(sent.status).toBe(200);
    expect(sent.data).toMatchObject({ status: "acknowledge", recommendation: "confirm", flowStatus: "pending" });
    const flow = (await call("GET", "/api/hr/approvals", { as: officer })).data.waiting.find((f: any) => f.kind === "probation");
    expect(flow).toMatchObject({ title: "Probation outcome for Ama Test", chainTitle: "Probation" });
    await decide(flow.id, officer);
    await decide(flow.id, headHr);
    expect((await decide(flow.id, md)).data.status).toBe("approved");
    const c = await db.prepare("SELECT probation_confirmed_on, probation_confirmed_by FROM employee_contracts WHERE id = 'c1'").first<any>();
    expect(c.probation_confirmed_by).toBe(md);
    expect(await titles(staff)).toContain("Your probation");
    const onRecord = (await call("GET", `/api/hr/people/${amaId}/reviews`, { as: manager })).data;
    expect(onRecord.reviews.length).toBe(4);
    expect(onRecord.can.startProbation).toBe(false);
  });

  it("goals are set by the person or their manager", async () => {
    expect((await call("POST", "/api/hr/goals", { as: newbie, body: { employeeId: amaId, title: "Nope" } })).status).toBe(403);
    const g = await call("POST", "/api/hr/goals", { as: manager, body: { employeeId: amaId, title: "Automate the monthly report", weight: 40, dueOn: "2027-06-30" } });
    expect(g.status).toBe(201);
    const edited = await call("PUT", `/api/hr/goals/${g.data.id}`, { as: staff, body: { employeeId: amaId, title: "Automate the monthly report", weight: 40, dueOn: "2027-06-30", status: "partly_met", progress: "Half done" } });
    expect(edited.data).toMatchObject({ status: "partly_met", progress: "Half done", can: { edit: true } });
    const mine = (await call("GET", "/api/hr/reviews/me", { as: manager })).data;
    expect(mine.team.map((t: any) => t.id)).toContain(amaId);
    expect(mine.goals.map((x: any) => x.id)).toContain(g.data.id);
  });
});

// 0.17 Centra HR, step 3: requesting a role through to hiring (docs/HR-0.17-PLAN.md, section C).
// The request with its position, the advert inside Centra and on the careers page, internal and
// public applications with CVs, the interview panel, and the accepted offer's contract.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const outbox: { to: string[]; subject: string; text: string }[] = [];
const officer = "hr.officer@gmail.com";
const manager = "team.lead@gmail.com";
const md = "the.md@gmail.com";
const headHr = "head.hr@gmail.com";
const headFin = "head.finance@gmail.com";
const staff = "ama.staff@gmail.com";
const panelist = "panel.member@gmail.com";
const outsider = "someone.else@gmail.com";
const applicant = "efua.applicant@example.test";
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PDF = new TextEncoder().encode("%PDF-1.4\n% a CV\n");
const UNIT = "gileara-technologies";
// The careers page is per company: the unit belongs to Gileara.
const COMPANY = "gileara";

const today = new Date().toISOString().slice(0, 10);
const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, path: string, opts: { as?: string; body?: unknown; raw?: Uint8Array; form?: FormData } = {}) {
  const headers: Record<string, string> = { "Content-Type": opts.raw ? "application/pdf" : "application/json" };
  let body: BodyInit | undefined = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  if (opts.form) {
    // Encode the form as a browser would, boundary and all.
    const encoded = new Request("http://form.test", { method: "POST", body: opts.form });
    headers["Content-Type"] = encoded.headers.get("Content-Type") ?? "";
    body = new Uint8Array(await encoded.arrayBuffer());
  }
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: body as never });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: res.status, data, type: res.headers.get("Content-Type") };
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

async function employee(first: string, email: string, joinedOn = "2025-01-06") {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn, entityId: UNIT, departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const decide = (id: string, as: string) => call("POST", `/api/hr/approvals/${id}/decide`, { as, body: { decision: "approve", note: "" } });
const waiting = async (as: string, title: string) => (await call("GET", "/api/hr/approvals", { as })).data.waiting.find((f: any) => f.title === title);
const vacancy = async (id: string, as = officer) => (await call("GET", `/api/hr/vacancies/${id}`, { as })).data;

function careersForm(fields: Record<string, string>, cv?: { name: string; bytes: Uint8Array; type: string }) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  if (cv) f.set("cv", new File([cv.bytes], cv.name, { type: cv.type }));
  return f;
}
const efua = { firstName: "Efua", lastName: "Owusu", email: applicant, phone: "555-0100", note: "I build data pipelines.", consent: "true", website: "" };

let amaId = "";
let vacancyId = "";
let careersApp = "";
let internalApp = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-hiring-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test", RESEND_API_KEY: "re_test", RESEND_API_URL: "https://resend.test/emails", MAIL_FROM: "Centra <no-reply@example.test>" },
    outboundService: async (req) => {
      if (new URL(req.url).hostname !== "resend.test") return new Response("blocked", { status: 599 });
      outbox.push((await req.json()) as never);
      return Response.json({ id: "email-1" });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) await db.prepare(statement).run();
  }
  await person(officer, { unit: "gileara", role: "officer" });
  await person(manager, { unit: UNIT, role: "manager" });
  for (const p of [md, headHr, headFin, staff, panelist, outsider]) await person(p);
  await holds("company_md@gileara", "company_md", "gileara", md);
  await holds("head_hr@afh", "head_hr", "afh", headHr);
  await holds("head_finance@afh", "head_finance", "afh", headFin);
  amaId = await employee("Ama", staff);
  await employee("Kofi", manager, "2020-01-01");
  await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES (?, ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(crypto.randomUUID(), norm(staff), norm(manager)).run();
  // Ama is on a contract already, so moving into a new role is an amendment.
  expect((await call("POST", `/api/hr/people/${amaId}/contracts`, { as: officer, body: { type: "permanent", startsOn: "2025-01-06" } })).status).toBe(201);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("the request", () => {
  it("names the role, its requirements and inside-first; approval opens it and makes its position", async () => {
    const body = { entityId: UNIT, departmentCode: "IT", jobTitle: "Data engineer", category: "permanent", grade: "G4", headcount: 2, budgeted: true, reason: "Reporting work is growing", description: "Builds the data pipelines.", requirements: "Three years with SQL.", internalFirst: true, hiringManager: md };
    const made = await call("POST", "/api/hr/vacancies", { as: manager, body });
    expect(made.status).toBe(201);
    vacancyId = made.data.id;
    expect(made.data).toMatchObject({ status: "pending", positionId: null, internalFirst: true, requirements: "Three years with SQL.", advertStatus: "none", can: { advert: false } });
    const flow = await waiting(headHr, "Vacancy: Data engineer");
    expect(flow.details).toEqual(expect.arrayContaining([{ label: "Position", value: "A new position, made when this is approved" }, { label: "Advertise", value: "Inside the group first, then on the careers page" }]));
    await decide(flow.id, headHr);
    await decide(flow.id, headFin);
    expect((await decide(flow.id, md)).data.status).toBe("approved");
    const v = await vacancy(vacancyId);
    expect(v).toMatchObject({ status: "open", advertStatus: "none", can: { advert: true } });
    const pos = await db.prepare("SELECT title, grade, entity_id FROM positions WHERE id = ?").bind(v.positionId).first<any>();
    expect(pos).toEqual({ title: "Data engineer", grade: "G4", entity_id: UNIT });
  });

  it("can name an existing position of the same company", async () => {
    const pos = (await vacancy(vacancyId)).positionId;
    const r = await call("POST", "/api/hr/vacancies", { as: officer, body: { entityId: "gileara-marketing", jobTitle: "Data engineer", category: "permanent", headcount: 1, budgeted: true, reason: "x", positionId: pos } });
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/another company or unit/);
  });
});

describe("the advert", () => {
  it("is written and published by HR; inside-first needs the day it reaches the careers page", async () => {
    const advert = { summary: "Join the data team.", duties: "Build pipelines.", requirements: "SQL, Python.", location: "Accra", howToApply: "", internalUntil: "", publish: true };
    expect((await call("PUT", `/api/hr/vacancies/${vacancyId}/advert`, { as: manager, body: advert })).status).toBe(403);
    const early = await call("PUT", `/api/hr/vacancies/${vacancyId}/advert`, { as: officer, body: advert });
    expect(early.status).toBe(400);
    expect(early.data.error).toMatch(/inside the group first/);
    const ok = await call("PUT", `/api/hr/vacancies/${vacancyId}/advert`, { as: officer, body: { ...advert, internalUntil: plus(today, 7) } });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ advertStatus: "published", advertLive: true, careersPath: `/careers/${COMPANY}`, advert: { summary: "Join the data team.", location: "Accra", publishedBy: officer } });
  });

  it("shows under Open roles for everyone, but not yet on the careers page", async () => {
    const roles = (await call("GET", "/api/hr/open-roles", { as: staff })).data;
    expect(roles.canApply).toBe(true);
    expect(roles.roles).toEqual([expect.objectContaining({ id: vacancyId, jobTitle: "Data engineer", internalUntil: plus(today, 7), applied: false })]);
    expect((await call("GET", "/api/hr/open-roles", { as: outsider })).data.canApply).toBe(false);
    const page = await call("GET", `/careers/api/${COMPANY}`);
    expect(page.status).toBe(200);
    expect(page.data).toMatchObject({ companyId: COMPANY, roles: [] });
    expect((await call("GET", `/careers/api/${COMPANY}/${vacancyId}`)).status).toBe(404);
    expect((await call("GET", "/careers/api/no-such-company")).status).toBe(404);
  });

  it("the short careers address sends people to the page in the app", async () => {
    const r = await mf.dispatchFetch(`http://localhost/careers/${COMPANY}`, { redirect: "manual" });
    expect(r.status).toBe(302);
    expect(r.headers.get("Location")).toBe(`http://localhost/next/careers/${COMPANY}`);
  });
});

describe("applying from inside Centra", () => {
  it("takes a note, then the CV; HR, the hiring manager and the line manager are told", async () => {
    const r = await call("POST", `/api/hr/open-roles/${vacancyId}/apply`, { as: staff, body: { note: "I know the reports well." } });
    expect(r.status).toBe(201);
    const mine = r.data.mine[0];
    internalApp = mine.id;
    expect(mine).toMatchObject({ vacancyId, status: "Under consideration", hasCv: false });
    expect(r.data.roles[0].applied).toBe(true);
    expect((await call("POST", `/api/hr/open-roles/${vacancyId}/apply`, { as: staff, body: { note: "Again" } })).status).toBe(409);
    expect((await call("POST", `/api/hr/my-applications/${internalApp}/cv?name=cv.txt`, { as: staff, raw: new TextEncoder().encode("plain") })).status).toBe(400);
    const cv = await call("POST", `/api/hr/my-applications/${internalApp}/cv?name=Ama%20CV.pdf`, { as: staff, raw: PDF });
    expect(cv.status).toBe(200);
    expect(cv.data.mine[0].hasCv).toBe(true);
    expect((await call("POST", `/api/hr/my-applications/${internalApp}/cv?name=x.pdf`, { as: outsider, raw: PDF })).status).toBe(404);
    expect(await titles(manager)).toContain("Ama Test applied for a role");
    expect(await titles(md)).toContain("Ama Test applied for Data engineer");
    expect(await titles(officer)).toContain("Ama Test applied for Data engineer");
  });

  it("can be withdrawn and made again", async () => {
    expect((await call("POST", `/api/hr/my-applications/${internalApp}/withdraw`, { as: staff })).data.mine[0].status).toBe("You withdrew");
    const again = await call("POST", `/api/hr/open-roles/${vacancyId}/apply`, { as: staff, body: { note: "Back in." } });
    expect(again.status).toBe(201);
    expect(again.data.mine[0]).toMatchObject({ id: internalApp, status: "Under consideration" });
  });
});

describe("the careers page", () => {
  it("lists the role once the inside-first day comes", async () => {
    const v = await vacancy(vacancyId);
    expect((await call("PUT", `/api/hr/vacancies/${vacancyId}/advert`, { as: officer, body: { ...v.advert, internalUntil: today, publish: false } })).data.advertStatus).toBe("published");
    const page = (await call("GET", `/careers/api/${COMPANY}`)).data;
    expect(page.roles).toEqual([expect.objectContaining({ id: vacancyId, jobTitle: "Data engineer", location: "Accra", summary: "Join the data team." })]);
    expect((await call("GET", `/careers/api/${COMPANY}/${vacancyId}`)).data).toMatchObject({ duties: "Build pipelines.", requirements: "SQL, Python." });
  });

  it("takes an application with a CV and consent, and acknowledges it by email", async () => {
    const path = `/careers/api/${COMPANY}/${vacancyId}/apply`;
    const noConsent = await call("POST", path, { form: careersForm({ ...efua, consent: "false" }, { name: "cv.pdf", bytes: PDF, type: "application/pdf" }) });
    expect(noConsent.status).toBe(400);
    expect(noConsent.data.error).toMatch(/Agree/);
    expect((await call("POST", path, { form: careersForm(efua) })).status).toBe(400);
    expect((await call("POST", path, { form: careersForm(efua, { name: "cv.png", bytes: PDF, type: "image/png" }) })).status).toBe(400);
    const r = await call("POST", path, { form: careersForm(efua, { name: "Efua CV.pdf", bytes: PDF, type: "application/pdf" }) });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ ok: true, message: expect.stringMatching(/Thank you/) });
    const ack = outbox.find((m) => m.to.includes(applicant));
    expect(ack?.subject).toMatch(/Your application to/);
    expect((await call("POST", path, { form: careersForm(efua, { name: "cv.pdf", bytes: PDF, type: "application/pdf" }) })).status).toBe(409);
    expect(await titles(officer)).toContain("New application for Data engineer");
  });

  it("drops what a robot sends through the hidden field, saying it worked", async () => {
    const before = (await vacancy(vacancyId)).pipeline.length;
    const r = await call("POST", `/careers/api/${COMPANY}/${vacancyId}/apply`, { form: careersForm({ ...efua, email: "bot@example.test", website: "http://spam.test" }, { name: "cv.pdf", bytes: PDF, type: "application/pdf" }) });
    expect(r.status).toBe(201);
    expect((await vacancy(vacancyId)).pipeline.length).toBe(before);
  });

  it("puts both applications in the pipeline, marked by where they came from, with the CVs", async () => {
    const v = await vacancy(vacancyId);
    const efuaApp = v.pipeline.find((a: any) => a.channel === "careers");
    const amaApp = v.pipeline.find((a: any) => a.channel === "internal");
    careersApp = efuaApp.id;
    expect(efuaApp).toMatchObject({ name: "Efua Owusu", email: applicant, note: "I build data pipelines.", cv: { name: "Efua CV.pdf", size: PDF.length }, consentAt: expect.any(String), internalEmployeeId: null });
    expect(amaApp).toMatchObject({ id: internalApp, internalEmployeeId: amaId, cv: { name: "Ama CV.pdf" } });
    const file = await call("POST", `/api/hr/applications/${careersApp}/cv`, { as: officer, body: {} });
    expect(file.status).toBe(200);
    expect(file.type).toBe("application/pdf");
    expect((await call("POST", `/api/hr/applications/${careersApp}/cv`, { as: staff, body: {} })).status).toBe(404);
  });

  it("takes the advert down past the closing date", async () => {
    await db.prepare("UPDATE vacancies SET closes_on = ? WHERE id = ?").bind(plus(today, -1), vacancyId).run();
    expect((await call("GET", `/careers/api/${COMPANY}`)).data.roles).toEqual([]);
    expect((await call("GET", "/api/hr/open-roles", { as: staff })).data.roles).toEqual([]);
    expect((await vacancy(vacancyId)).advertLive).toBe(false);
    await db.prepare("UPDATE vacancies SET closes_on = NULL WHERE id = ?").bind(vacancyId).run();
  });
});

describe("the interview panel", () => {
  let scoreId = "";
  it("is named by HR, from people with a Centra sign-in", async () => {
    expect((await call("POST", `/api/hr/applications/${careersApp}/panel`, { as: manager, body: { interviewers: [panelist] } })).status).toBe(403);
    const unknown = await call("POST", `/api/hr/applications/${careersApp}/panel`, { as: officer, body: { interviewers: [panelist, "nobody@example.test"] } });
    expect(unknown.status).toBe(400);
    expect(unknown.data.error).toMatch(/nobody@example.test/);
    const r = await call("POST", `/api/hr/applications/${careersApp}/panel`, { as: officer, body: { interviewers: [panelist, manager], interviewOn: today } });
    expect(r.status).toBe(200);
    expect(r.data.panel).toHaveLength(2);
    expect(await titles(panelist)).toContain("You are interviewing Efua Owusu");
  });

  it("each interviewer sees the CV and records a score and notes", async () => {
    const mine = (await call("GET", "/api/hr/interviews", { as: panelist })).data.interviews;
    expect(mine).toEqual([expect.objectContaining({ candidate: "Efua Owusu", jobTitle: "Data engineer", interviewOn: today, hasCv: true, submittedAt: null })]);
    scoreId = mine[0].id;
    expect((await call("POST", `/api/hr/applications/${careersApp}/cv`, { as: panelist, body: {} })).status).toBe(200);
    expect((await call("POST", `/api/hr/interviews/${scoreId}`, { as: outsider, body: { score: 4, recommendation: "hire", notes: "x" } })).status).toBe(404);
    expect((await call("POST", `/api/hr/interviews/${scoreId}`, { as: panelist, body: { score: 4, recommendation: "hire", notes: "" } })).status).toBe(400);
    const s = await call("POST", `/api/hr/interviews/${scoreId}`, { as: panelist, body: { score: 4, recommendation: "hire", notes: "Strong on SQL." } });
    expect(s.data.interviews[0]).toMatchObject({ score: 4, recommendation: "hire", submittedAt: expect.any(String) });
    const app = (await vacancy(vacancyId)).pipeline.find((a: any) => a.id === careersApp);
    expect(app.panel.find((p: any) => p.interviewer === panelist)).toMatchObject({ score: 4, notes: "Strong on SQL." });
    expect(await titles(officer)).toContain("An interview score is in for Data engineer");
  });

  it("dropping someone who has not scored takes them off; scores in stay", async () => {
    const r = await call("POST", `/api/hr/applications/${careersApp}/panel`, { as: officer, body: { interviewers: [md] } });
    expect(r.data.panel.map((p: any) => p.interviewer).sort()).toEqual([md, panelist].sort());
  });
});

async function offerAccepted(appId: string, basic: string) {
  const o = await call("POST", `/api/hr/applications/${appId}/offers`, { as: officer, body: { grade: "G4", basic, allowances: [{ name: "Transport", amount: "200" }], startsOn: plus(today, 30) } });
  expect(o.status).toBe(201);
  const flow = (await call("GET", "/api/hr/approvals", { as: headHr })).data.waiting.find((f: any) => f.kind === "offer");
  await decide(flow.id, headHr);
  expect((await decide(flow.id, md)).data.status).toBe("approved");
  expect((await call("POST", `/api/hr/offers/${o.data.id}/respond`, { as: officer, body: { answer: "accepted" } })).status).toBe(200);
}

describe("from offer to contract", () => {
  it("hiring the careers applicant drafts the new contract and sends it to sign by link", async () => {
    await offerAccepted(careersApp, "5000");
    expect((await call("POST", `/api/hr/applications/${careersApp}/hire`, { as: officer, body: { workLocation: "Accra", contractType: "fixed_term" } })).status).toBe(400);
    const hired = await call("POST", `/api/hr/applications/${careersApp}/hire`, { as: officer, body: { workLocation: "Accra", contractType: "fixed_term", endsOn: plus(today, 395), probationMonths: 3 } });
    expect(hired.status).toBe(201);
    const id = hired.data.id;
    expect(hired.data.current).toMatchObject({ jobTitle: "Data engineer", positionId: expect.any(String) });
    const app = (await vacancy(vacancyId)).pipeline.find((a: any) => a.id === careersApp);
    // The starter template asks for the company's address and the hours, which Centra can't fill:
    // the contract waits as a draft for HR to finish, then goes to signing with no second approval.
    expect(app).toMatchObject({ stage: "hired", contractDoc: { status: "draft", reference: expect.stringMatching(/^CTR-/) } });
    expect(app.events.at(-1).note).toMatch(/Fill in company's address, working hours, then send it to sign/);
    const draft = (await call("GET", `/api/hr/contract-docs/${app.contractDoc.id}`, { as: officer })).data;
    expect(draft).toMatchObject({ kind: "new", status: "draft", unfilled: ["company_address", "hours"], terms: { contractType: "fixed_term", probationMonths: 3, basic: "5000.00", grade: "G4" } });
    const body = draft.body.replace("{{company_address}}", "1 Ring Road, Accra").replace("{{hours}}", "40 hours a week");
    expect((await call("PUT", `/api/hr/contract-docs/${draft.id}`, { as: officer, body: { title: draft.title, body, terms: { ...draft.terms, hours: "40 hours a week" } } })).status).toBe(200);
    const sent = await call("POST", `/api/hr/contract-docs/${draft.id}/submit`, { as: officer });
    expect(sent.data.status).toBe("signing");
    expect(await db.prepare("SELECT COUNT(*) AS n FROM hr_flows WHERE record_id = ?").bind(draft.id).first<any>()).toEqual({ n: 0 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM hr_checklists WHERE employee_id = ?").bind(id).first<any>()).toEqual({ n: 0 });

    // The new hire signs through the link, then the Company MD for the company.
    const link = [...outbox].reverse().find((m) => m.to.includes(applicant) && /\/next\/sign\//.test(m.text));
    const token = /\/next\/sign\/([A-Za-z0-9_-]+)/.exec(link?.text ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    expect((await call("POST", `/sign/api/${token}`, { body: { name: "Efua Owusu", signature: SIG, agree: true } })).status).toBe(200);
    const signed = await call("POST", `/api/hr/contract-docs/${app.contractDoc.id}/sign`, { as: md, body: { name: "The MD", signature: SIG, agree: true } });
    expect(signed.data.status).toBe("signed");
    const contract = await db.prepare("SELECT type, ends_on, probation_months FROM employee_contracts WHERE employee_id = ?").bind(id).first<any>();
    expect(contract).toEqual({ type: "fixed_term", ends_on: plus(today, 395), probation_months: 3 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM compensation WHERE employee_id = ?").bind(id).first<any>()).toEqual({ n: 1 });
    expect(await db.prepare("SELECT kind FROM hr_checklists WHERE employee_id = ?").bind(id).first<any>()).toEqual({ kind: "onboarding" });
  });

  it("hiring the internal applicant moves them and sends an amendment to sign in Centra; the advert comes down when filled", async () => {
    await offerAccepted(internalApp, "4500");
    const hired = await call("POST", `/api/hr/applications/${internalApp}/hire`, { as: officer, body: { workLocation: "Kumasi" } });
    expect(hired.status).toBe(201);
    expect(hired.data.id).toBe(amaId);
    const v = await vacancy(vacancyId);
    expect(v).toMatchObject({ status: "filled", filled: 2, advertStatus: "down", advertLive: false, advert: { downNote: "The role is filled" } });
    const app = v.pipeline.find((a: any) => a.id === internalApp);
    expect(app.contractDoc.status).toBe("signing");
    const jobs = await db.prepare("SELECT job_title, effective_from FROM employment WHERE employee_id = ? ORDER BY effective_from").bind(amaId).all<any>();
    expect(jobs.results.at(-1)).toEqual({ job_title: "Data engineer", effective_from: plus(today, 30) });
    expect((await call("GET", "/api/hr/contract-docs", { as: staff })).data.toSign.map((d: any) => d.id)).toContain(app.contractDoc.id);
    expect((await call("POST", `/api/hr/contract-docs/${app.contractDoc.id}/sign`, { as: staff, body: { name: "Ama Test", signature: SIG, agree: true } })).status).toBe(200);
    expect((await call("POST", `/api/hr/contract-docs/${app.contractDoc.id}/sign`, { as: md, body: { name: "The MD", signature: SIG, agree: true } })).data.status).toBe("signed");
    const after = await db.prepare("SELECT COUNT(*) AS n FROM employment WHERE employee_id = ?").bind(amaId).first<any>();
    expect(after).toEqual({ n: 2 });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM compensation WHERE employee_id = ?").bind(amaId).first<any>()).n).toBe(1);
    expect((await call("GET", `/careers/api/${COMPANY}`)).data.roles).toEqual([]);
    expect((await call("GET", "/api/hr/open-roles", { as: staff })).data.mine[0].status).toBe("Appointed");
  });
});

describe("careers on the company's own website", () => {
  const site = "https://www.example-company.test";

  it("serves the embed script, which only sets text from Centra", async () => {
    const res = await mf.dispatchFetch("http://localhost/careers/embed.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("javascript");
    const script = await res.text();
    expect(script).toContain("data-centra-careers");
    expect(script).toContain("/careers/api/");
    expect(script).not.toContain("innerHTML");
    expect(script).not.toContain("__name(");
    expect(() => new Function(script)).not.toThrow();
  });

  it("opens the careers API to any website, without credentials, and nothing else", async () => {
    const pre = await mf.dispatchFetch(`http://localhost/careers/api/${COMPANY}/x/apply`, { method: "OPTIONS", headers: { Origin: site, "Access-Control-Request-Method": "POST" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(pre.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    const page = await mf.dispatchFetch(`http://localhost/careers/api/${COMPANY}`, { headers: { Origin: site } });
    expect(page.status).toBe(200);
    expect(page.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const signedIn = await mf.dispatchFetch("http://localhost/api/me", { headers: { Origin: site } });
    expect(signedIn.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

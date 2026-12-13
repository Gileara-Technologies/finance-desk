// 0.17 Centra HR: contract documents drafted, approved, signed in Centra and filed
// (docs/HR-0.17-PLAN.md, section B).
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const outbox: { to: string[]; subject: string; text: string }[] = [];
const admin = "hr.admin@gmail.com";
const officer = "hr.officer@gmail.com";
const md = "company.md@gmail.com";
const headHr = "head.hr@gmail.com";
const headLegal = "head.legal@gmail.com";
const staff = "ama.staff@gmail.com";
const manager = "kofi.manager@gmail.com";
const outsider = "no.hr@gmail.com";
const driverMail = "kwame.driver@example.test";
// A 1x1 PNG, as a drawn signature.
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const today = new Date().toISOString().slice(0, 10);
const yy = today.slice(2, 4);
const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, path: string, opts: { as?: string; body?: unknown; raw?: Uint8Array } = {}) {
  const headers: Record<string, string> = { "Content-Type": opts.raw ? "application/pdf" : "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) });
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

async function employee(first: string, email: string) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn: "2026-01-05", entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const decide = (id: string, as: string, decision = "approve", note = "") => call("POST", `/api/hr/approvals/${id}/decide`, { as, body: { decision, note } });
const doc = async (id: string, as = officer) => call("GET", `/api/hr/contract-docs/${id}`, { as });
const sign = (id: string, as: string, extra: Record<string, unknown> = {}) => call("POST", `/api/hr/contract-docs/${id}/sign`, { as, body: { name: as.split("@")[0], signature: SIG, agree: true, ...extra } });
const linkMail = () => [...outbox].reverse().find((m) => /\/next\/sign\//.test(m.text));
const lastLink = () => /\/next\/sign\/([A-Za-z0-9_-]+)/.exec(linkMail()?.text ?? "")?.[1] ?? "";

let amaId = "";
let kwameId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-contractdocs-${Date.now()}` },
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
  await person(admin, { unit: "afh", role: "admin" });
  await person(officer, { unit: "gileara", role: "officer" });
  for (const p of [md, headHr, headLegal, staff, manager, outsider]) await person(p);
  await holds("company_md@gileara", "company_md", "gileara", md);
  await holds("head_hr@afh", "head_hr", "afh", headHr);
  await holds("head_legal@afh", "head_legal", "afh", headLegal);
  amaId = await employee("Ama", staff);
  await employee("Kofi", manager);
  kwameId = await employee("Kwame", ""); // a driver with no Centra sign-in
  await db.prepare("UPDATE employees SET work_email = ? WHERE id = ?").bind(driverMail, kwameId).run();
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("templates", () => {
  it("start with generic group wording, and HR admins add each company's own", async () => {
    const list = await call("GET", "/api/hr/contract-templates", { as: officer });
    expect(list.status).toBe(200);
    expect(list.data.templates.map((t: any) => t.kind).sort()).toEqual(["agreement", "amendment", "nda", "new", "policy", "renewal", "termination"]);
    expect(list.data.templates.every((t: any) => t.entityId === null && !t.can.edit)).toBe(true);
    expect((await call("GET", "/api/hr/contract-templates", { as: outsider })).status).toBe(403);

    const body = { entityId: "gileara", kind: "new", title: "Gileara contract", body: "{{company}} employs {{employee}} as {{job_title}} from {{starts_on}} to {{ends_on}}. Signed by {{signatory}}." };
    expect((await call("POST", "/api/hr/contract-templates", { as: officer, body })).status).toBe(403);
    const bad = await call("POST", "/api/hr/contract-templates", { as: admin, body: { ...body, body: `${body.body} {{shoe_size}}` } });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toMatch(/shoe_size/);
    const made = await call("POST", "/api/hr/contract-templates", { as: admin, body });
    expect(made.status).toBe(201);
    expect(made.data).toMatchObject({ entityName: expect.any(String), signatoryOffice: "company_md", can: { edit: true } });
  });
});

describe("a new contract for someone with no sign-in", () => {
  let id = "";
  it("is drafted from the company's own template, with the record filled in", async () => {
    expect((await call("POST", `/api/hr/people/${kwameId}/contract-docs`, { as: outsider, body: { kind: "new" } })).status).toBe(403);
    const r = await call("POST", `/api/hr/people/${kwameId}/contract-docs`, { as: officer, body: { kind: "new", terms: { contractType: "fixed_term" } } });
    expect(r.status).toBe(201);
    id = r.data.id;
    expect(r.data).toMatchObject({ reference: `CTR-${yy}-0001`, status: "draft", title: "Gileara contract", employeeName: "Kwame Test", unfilled: ["ends_on"], can: { edit: true, submit: true, sign: null } });
    expect(r.data.terms).toMatchObject({ contractType: "fixed_term", startsOn: "2026-01-05", jobTitle: "Engineer" });
    expect(r.data.body).toMatch(/employs Kwame Test as Engineer from 5 January 2026 to \{\{ends_on\}\}/);
    expect(r.data.body).toMatch(/Signed by company\.md/);
  });

  it("can't go forward with fields left to fill, and pay is set only by people who see pay", async () => {
    const stuck = await call("POST", `/api/hr/contract-docs/${id}/submit`, { as: officer });
    expect(stuck.status).toBe(400);
    expect(stuck.data.error).toMatch(/End date/);
    const d = (await doc(id)).data;
    const withPay = await call("PUT", `/api/hr/contract-docs/${id}`, { as: officer, body: { title: d.title, body: d.body, terms: { ...d.terms, basic: "3000" } } });
    expect(withPay.status).toBe(403);
    const ok = await call("PUT", `/api/hr/contract-docs/${id}`, { as: officer, body: { title: d.title, body: d.body, terms: { ...d.terms, endsOn: "2027-01-04" } } });
    expect(ok.status).toBe(200);
    expect(ok.data.unfilled).toEqual([]);
    expect(ok.data.body).toMatch(/to 4 January 2027/);
  });

  it("is approved on the contract chain; the person it's about can't see the draft", async () => {
    const sent = await call("POST", `/api/hr/contract-docs/${id}/submit`, { as: officer });
    expect(sent.status).toBe(200);
    expect(sent.data).toMatchObject({ status: "approval", approval: { chainTitle: "Employment contract", status: "pending" } });
    const flowId = sent.data.approval.id;
    expect((await doc(id, outsider)).status).toBe(404);
    expect((await doc(id, headLegal)).data.body).toMatch(/Kwame Test/);
    expect((await decide(flowId, headLegal)).data.step).toBe(2);
    expect((await decide(flowId, md)).data.step).toBe(3);
    expect((await decide(flowId, md)).data.status).toBe("pending");
    expect((await decide(flowId, headHr)).data.status).toBe("approved");
  });

  it("goes out for signature through a one-time emailed link", async () => {
    const d = (await doc(id)).data;
    expect(d).toMatchObject({ status: "signing", employeeHasSignIn: false, linkSentTo: driverMail, signatory: { email: md }, can: { resend: true, paper: true } });
    expect(linkMail()?.to).toEqual([driverMail]);
    const token = lastLink();
    expect(token).not.toBe("");
    // The company can't sign before the employee.
    expect((await sign(id, md)).status).toBe(403);

    const view = await call("GET", `/sign/api/${token}`);
    expect(view.data).toMatchObject({ reference: `CTR-${yy}-0001`, employee: "Kwame Test", done: null });
    expect(view.data.body).toMatch(/Engineer/);
    expect((await call("POST", `/sign/api/${token}`, { body: { name: "Kwame Test", signature: SIG } })).status).toBe(400);
    const signed = await call("POST", `/sign/api/${token}`, { body: { name: "Kwame Test", signature: SIG, agree: true } });
    expect(signed.status).toBe(200);
    expect(signed.data.done).toMatch(/Signed on/);
    expect((await call("POST", `/sign/api/${token}`, { body: { name: "Kwame Test", signature: SIG, agree: true } })).status).toBe(409);
    expect((await call("GET", "/sign/api/not-a-real-token-at-all-xx")).status).toBe(404);
    expect(await titles(md)).toContain("Please sign for the company: Gileara contract");
  });

  it("is filed as a PDF and goes on the record once the company signs", async () => {
    expect((await sign(id, officer)).status).toBe(403);
    const done = await sign(id, md);
    expect(done.status).toBe(200);
    expect(done.data).toMatchObject({ status: "signed", employeeSigned: { name: "Kwame Test", byLink: true }, companySigned: { name: "company.md" } });
    expect(done.data.documentId).toEqual(expect.any(String));
    const file = (await call("GET", `/api/hr/people/${kwameId}/file`, { as: officer })).data;
    expect(file.contracts).toEqual([expect.objectContaining({ type: "fixed_term", reference: `CTR-${yy}-0001`, startsOn: "2026-01-05", endsOn: "2027-01-04" })]);
    expect(file.documents).toEqual([expect.objectContaining({ category: "contract", tier: "hr_admin", state: "verified", contentType: "application/pdf", contractId: done.data.contractId })]);
    const pdf = await mf.dispatchFetch(`http://localhost/api/hr/documents/${done.data.documentId}/file`, { method: "POST", headers: { Authorization: `Bearer ${tokens[officer]}`, "Content-Type": "application/json" }, body: "{}" });
    expect(pdf.status).toBe(200);
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
    expect(await titles(officer)).toContain(`CTR-${yy}-0001 is signed`);
  });
});

describe("renewal", () => {
  let contractId = "";
  let id = "";
  it("the line manager recommends; HR drafts it from the contract it follows", async () => {
    contractId = (await call("POST", `/api/hr/people/${amaId}/contracts`, { as: officer, body: { type: "fixed_term", startsOn: "2026-01-05", endsOn: plus(today, 40) } })).data.id;
    const kofiId = (await db.prepare("SELECT id FROM employees WHERE email_norm = ?").bind(norm(manager)).first<{ id: string }>())!.id;
    expect((await call("POST", "/api/hr/lines", { as: officer, body: { employeeId: amaId, managerEmployeeId: kofiId, line: "operational", startsOn: today, reason: "Team" } })).status).toBe(201);
    expect((await call("GET", "/api/hr/contract-docs", { as: manager })).data.toRecommend).toEqual([expect.objectContaining({ contractId, employeeName: "Ama Test", recommendation: null })]);
    expect((await call("POST", `/api/hr/contracts/${contractId}/recommend`, { as: outsider, body: { recommendation: "renew" } })).status).toBe(403);
    expect((await call("POST", `/api/hr/contracts/${contractId}/recommend`, { as: manager, body: { recommendation: "end" } })).status).toBe(400);
    const rec = await call("POST", `/api/hr/contracts/${contractId}/recommend`, { as: manager, body: { recommendation: "renew", note: "Doing well" } });
    expect(rec.data).toMatchObject({ recommendation: "renew", recommendationNote: "Doing well", recommendedBy: manager });
    expect(await titles(officer)).toContain("Renewal for Ama Test: renew");

    const r = await call("POST", `/api/hr/people/${amaId}/contract-docs`, { as: officer, body: { kind: "renewal" } });
    expect(r.status).toBe(201);
    id = r.data.id;
    expect(r.data).toMatchObject({ title: "Renewal of contract", previousContractId: contractId, unfilled: ["ends_on"] });
    expect(r.data.terms).toMatchObject({ contractType: "fixed_term", startsOn: plus(today, 41) });
  });

  it("is approved by the Head of HR then the MD; a decline sends it back to HR with the note", async () => {
    const d = (await doc(id)).data;
    await call("PUT", `/api/hr/contract-docs/${id}`, { as: officer, body: { title: d.title, body: d.body, terms: { ...d.terms, endsOn: plus(today, 406) } } });
    const sent = await call("POST", `/api/hr/contract-docs/${id}/submit`, { as: officer });
    expect(sent.data.approval).toMatchObject({ chainTitle: "Contract renewal" });
    expect((await decide(sent.data.approval.id, headHr, "decline", "Wrong end date")).data.status).toBe("declined");
    expect((await doc(id)).data).toMatchObject({ status: "draft", lastDecision: "Declined: Wrong end date" });
    expect(await titles(officer)).toContain(`CTR-${yy}-0002 was declined`);
    const again = await call("POST", `/api/hr/contract-docs/${id}/submit`, { as: officer });
    await decide(again.data.approval.id, headHr);
    expect((await decide(again.data.approval.id, md)).data.status).toBe("approved");
  });

  it("is signed in Centra by the employee, then the MD, and the next contract goes on the record", async () => {
    expect(await titles(staff)).toContain("Please read and sign: Renewal of contract");
    const mine = (await call("GET", "/api/hr/contract-docs", { as: staff })).data;
    expect(mine.toSign.map((r: any) => r.id)).toEqual([id]);
    expect((await doc(id, staff)).data.can.sign).toBe("employee");
    expect((await sign(id, staff, { agree: false })).status).toBe(400);
    expect((await sign(id, staff, { save: true })).data.employeeSigned).toMatchObject({ byLink: false });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM user_signatures WHERE email_norm = ?").bind(norm(staff)).first<{ n: number }>())!.n).toBe(1);
    expect((await call("GET", "/api/hr/contract-docs", { as: md })).data.toSign.map((r: any) => r.id)).toEqual([id]);
    // Signing with the saved signature, drawing nothing.
    const done = await sign(id, md, { signature: "" });
    expect(done.status).toBe(400);
    expect((await call("PUT", "/api/me/signature", { as: md, body: { signature: SIG } })).status).toBeLessThan(300);
    expect((await sign(id, md, { signature: "" })).data.status).toBe("signed");
    const file = (await call("GET", `/api/hr/people/${amaId}/file`, { as: officer })).data;
    expect(file.contracts.map((c: any) => [c.startsOn, c.renewal])).toEqual([
      [plus(today, 41), "undecided"],
      ["2026-01-05", "renew"],
    ]);
  });
});

describe("amendment", () => {
  it("changes the job from its date once signed", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/contract-docs`, { as: officer, body: { kind: "amendment", terms: { jobTitle: "Senior Engineer", workLocation: "Accra", effectiveFrom: plus(today, 1) } } });
    expect(r.data.unfilled).toEqual([]);
    expect(r.data.body).toMatch(/job title is Senior Engineer, working at Accra/);
    const sent = await call("POST", `/api/hr/contract-docs/${r.data.id}/submit`, { as: officer });
    expect(sent.data.approval.chainTitle).toBe("Contract amendment");
    await decide(sent.data.approval.id, headHr);
    await decide(sent.data.approval.id, md);
    await sign(r.data.id, staff);
    expect((await sign(r.data.id, md)).data.status).toBe("signed");
    const rec = (await call("GET", `/api/hr/people/${amaId}`, { as: officer })).data;
    expect(rec.history[0]).toMatchObject({ jobTitle: "Senior Engineer", workLocation: "Accra", effectiveFrom: plus(today, 1), reason: expect.stringMatching(/^Amendment, CTR-/) });
  });
});

describe("termination", () => {
  it("for dismissal is approved by HR, Legal and the MD; withdrawing sends it back", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/contract-docs`, { as: officer, body: { kind: "termination", terms: { reason: "dismissal", noticeDays: 30, lastDay: plus(today, 30) } } });
    const sent = await call("POST", `/api/hr/contract-docs/${r.data.id}/submit`, { as: officer });
    expect(sent.data.approval.chainTitle).toBe("Dismissal");
    expect(sent.data.approval.steps.map((s: any) => s.label)).toEqual(["HR prepares the letter", "Head of HR checks it", "Head of Legal checks it", "Company MD approves"]);
    expect((await call("POST", `/api/hr/approvals/${sent.data.approval.id}/withdraw`, { as: officer })).status).toBe(200);
    expect((await doc(r.data.id)).data).toMatchObject({ status: "draft", lastDecision: "Withdrawn from approval." });
    expect((await call("POST", `/api/hr/contract-docs/${r.data.id}/cancel`, { as: officer, body: { reason: "Settled another way" } })).data.status).toBe("cancelled");
  });

  it("for a resignation goes straight to signing, and once signed ends the contract and starts the exit", async () => {
    const r = await call("POST", `/api/hr/people/${kwameId}/contract-docs`, { as: officer, body: { kind: "termination", terms: { reason: "resignation", noticeDays: 14, lastDay: plus(today, 14) } } });
    expect(r.data.unfilled).toEqual([]);
    const sent = await call("POST", `/api/hr/contract-docs/${r.data.id}/submit`, { as: officer });
    expect(sent.data).toMatchObject({ status: "signing", approval: null });
    const first = lastLink();
    expect((await call("POST", `/api/hr/contract-docs/${r.data.id}/resend`, { as: officer })).status).toBe(200);
    const second = lastLink();
    expect(second).not.toBe(first);
    expect((await call("GET", `/sign/api/${first}`)).data.done).toMatch(/replaced or used/);
    await call("POST", `/sign/api/${second}`, { body: { name: "Kwame Test", signature: SIG, agree: true } });
    expect((await sign(r.data.id, md)).data.status).toBe("signed");
    const file = (await call("GET", `/api/hr/people/${kwameId}/file`, { as: officer })).data;
    expect(file.contracts[0]).toMatchObject({ endsOn: plus(today, 14), renewal: "end" });
    const exit = await db.prepare("SELECT reason, anchor_on FROM hr_checklists WHERE employee_id = ? AND kind = 'exit'").bind(kwameId).first<any>();
    expect(exit).toEqual({ reason: "resignation", anchor_on: plus(today, 14) });
  });
});

describe("a copy signed on paper", () => {
  it("is filed with a reason in place of signing in Centra", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/contract-docs`, { as: officer, body: { kind: "termination", terms: { reason: "mutual_agreement", noticeDays: 0, lastDay: plus(today, 60) } } });
    await call("POST", `/api/hr/contract-docs/${r.data.id}/submit`, { as: officer });
    const bytes = new TextEncoder().encode("%PDF-1.4 signed on paper");
    expect((await call("POST", `/api/hr/contract-docs/${r.data.id}/paper?name=signed.pdf`, { as: officer, raw: bytes })).status).toBe(400);
    const done = await call("POST", `/api/hr/contract-docs/${r.data.id}/paper?name=signed.pdf&reason=${encodeURIComponent("Signed at the site office")}`, { as: officer, raw: bytes });
    expect(done.status).toBe(200);
    expect(done.data).toMatchObject({ status: "signed", paperReason: "Signed at the site office", employeeSigned: null });
  });
});

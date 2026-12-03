// 0.17 Centra HR, step 1: the employee register, on Hono with Drizzle.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const officer = "hr.officer@gmail.com";
const farOfficer = "far.officer@gmail.com";
const staff = "ama.staff@gmail.com";
const manager = "kofi.manager@gmail.com";
const outsider = "no.hr@gmail.com";
const late = "late.joiner@gmail.com";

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

const newcomer = (over: Record<string, unknown> = {}) => ({
  firstName: "Ama",
  lastName: "Mensah",
  email: staff,
  joinedOn: "2026-01-05",
  entityId: "gileara-technologies",
  departmentCode: "IT",
  jobTitle: "Software engineer",
  category: "permanent",
  ...over,
});

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-hr-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(officer, { unit: "gileara", role: "officer" });
  await person(farOfficer, { unit: "fortitier", role: "officer" });
  await person(staff, { unit: "gileara-technologies", role: "employee" });
  await person(manager, { unit: "gileara-technologies", role: "manager" });
  await person(outsider);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

let amaId = "";
let kwameId = "";

describe("adding employees", () => {
  it("issues group staff IDs in order and records the first job", async () => {
    const a = await call("POST", "/api/hr/people", { as: officer, body: newcomer() });
    expect(a.status).toBe(201);
    expect(a.data.id).toBe("AFH-26-0001");
    expect(a.data.email).toBe(staff);
    expect(a.data.current).toMatchObject({ entityName: "Gileara Technologies", departmentName: "Information Technology", jobTitle: "Software engineer", reason: "Joined" });
    expect(a.data.history).toHaveLength(1);
    amaId = a.data.id;
    const b = await call("POST", "/api/hr/people", { as: officer, body: newcomer({ firstName: "Kwame", lastName: "Boateng", email: "", jobTitle: "Designer", entityId: "gileara-marketing", departmentCode: "MKC" }) });
    expect(b.data.id).toBe("AFH-26-0002");
    kwameId = b.data.id;
  });

  it("explains a form that is not filled in properly", async () => {
    const r = await call("POST", "/api/hr/people", { as: officer, body: newcomer({ firstName: "  ", email: "x" }) });
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/\(firstName\): Give the first name/);
    expect((await call("POST", "/api/hr/people", { as: officer, body: newcomer({ email: staff, firstName: "Again" }) })).status).toBe(409);
  });

  it("needs the HR officer role where the person will work", async () => {
    expect((await call("POST", "/api/hr/people", { as: outsider, body: newcomer({ email: "" }) })).status).toBe(403);
    expect((await call("POST", "/api/hr/people", { as: farOfficer, body: newcomer({ email: "" }) })).status).toBe(403);
    expect((await call("POST", "/api/hr/people", { as: staff, body: newcomer({ email: "" }) })).status).toBe(403);
  });
});

describe("the staff list", () => {
  it("shows each HR officer only the companies they keep records for", async () => {
    const mine = await call("GET", "/api/hr/people", { as: officer });
    expect(mine.data.canAdd).toBe(true);
    expect(mine.data.people.map((p: any) => p.id)).toEqual([kwameId, amaId]);
    expect((await call("GET", "/api/hr/people", { as: farOfficer })).data.people).toEqual([]);
    expect((await call("GET", "/api/hr/people", { as: outsider })).data).toEqual({ people: [], canAdd: false });
  });

  it("searches and narrows to one unit", async () => {
    expect((await call("GET", "/api/hr/people?q=design", { as: officer })).data.people.map((p: any) => p.id)).toEqual([kwameId]);
    expect((await call("GET", "/api/hr/people?unit=gileara-technologies", { as: officer })).data.people.map((p: any) => p.id)).toEqual([amaId]);
  });
});

describe("job changes", () => {
  it("adds a dated entry and keeps the history", async () => {
    const r = await call("POST", `/api/hr/people/${amaId}/employment`, {
      as: officer,
      body: { effectiveFrom: "2026-06-01", reason: "Moved to marketing", entityId: "gileara-marketing", departmentCode: "MKC", jobTitle: "Marketing engineer", category: "permanent" },
    });
    expect(r.status).toBe(200);
    expect(r.data.history).toHaveLength(2);
    expect(r.data.current).toMatchObject({ entityName: "Gileara Marketing", jobTitle: "Marketing engineer" });
    expect(r.data.history[1].jobTitle).toBe("Software engineer");
  });

  it("refuses a change before they joined, and from someone outside HR", async () => {
    const body = { effectiveFrom: "2025-12-01", reason: "x", entityId: "gileara-marketing", jobTitle: "x", category: "permanent" };
    expect((await call("POST", `/api/hr/people/${amaId}/employment`, { as: officer, body })).status).toBe(400);
    expect((await call("POST", `/api/hr/people/${amaId}/employment`, { as: staff, body: { ...body, effectiveFrom: "2026-07-01" } })).status).toBe(403);
  });

  it("changes names and the work phone", async () => {
    const r = await call("PUT", `/api/hr/people/${amaId}`, { as: officer, body: { firstName: "Ama", lastName: "Mensah", preferredName: "Maa", workPhone: "020 000 0000" } });
    expect(r.data).toMatchObject({ name: "Maa Mensah", workPhone: "020 000 0000" });
  });
});

describe("seeing a record", () => {
  it("each person sees their own, and only their own", async () => {
    const me = await call("GET", "/api/hr/me", { as: staff });
    expect(me.data.record).toMatchObject({ id: amaId, can: { edit: false } });
    expect((await call("GET", `/api/hr/people/${kwameId}`, { as: staff })).status).toBe(403);
    expect((await call("GET", "/api/hr/me", { as: outsider })).data.record).toBeNull();
  });

  it("a line manager sees the people who report to them, and is shown on the record", async () => {
    expect((await call("GET", `/api/hr/people/${amaId}`, { as: manager })).status).toBe(403);
    await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl1', ?, ?, 'operational', '2026-01-01', 'test', 'now')").bind(norm(staff), norm(manager)).run();
    const r = await call("GET", `/api/hr/people/${amaId}`, { as: manager });
    expect(r.status).toBe(200);
    expect(r.data.can.edit).toBe(false);
    expect(r.data.lineManager.email).toBe(manager);
  });

  it("links a record to a sign-in made later, by work email", async () => {
    const r = await call("POST", "/api/hr/people", { as: officer, body: newcomer({ firstName: "Esi", lastName: "Owusu", email: late }) });
    expect(r.data.email).toBeNull();
    await person(late);
    expect((await call("GET", "/api/hr/me", { as: late })).data.record).toMatchObject({ id: r.data.id, email: late });
  });

  it("offers the forms' choices for the units the person keeps", async () => {
    const o = (await call("GET", "/api/hr/options", { as: officer })).data;
    expect(o.role).toBe("officer");
    expect(o.units.map((u: any) => u.id)).toEqual(expect.arrayContaining(["gileara", "gileara-technologies", "gileara-marketing"]));
    expect(o.units.every((u: any) => u.canAdd)).toBe(true);
    expect(o.departments).toHaveLength(12);
  });
});

describe("asking HR to change your own details", () => {
  let changeId = "";

  it("only the details that differ are asked for, one request at a time", async () => {
    expect((await call("POST", "/api/hr/me/changes", { as: staff, body: { preferredName: "Maa", note: "" } })).status).toBe(400);
    expect((await call("POST", "/api/hr/me/changes", { as: staff, body: { note: "nothing" } })).data.error).toMatch(/at least one detail/);
    const r = await call("POST", "/api/hr/me/changes", { as: staff, body: { lastName: "Mensah-Boateng", preferredName: "Maa", workPhone: "ext 4411", note: "Married in November" } });
    expect(r.status).toBe(201);
    expect(r.data.proposed).toEqual({ lastName: "Mensah-Boateng", workPhone: "ext 4411" });
    expect(r.data.before.lastName).toBe("Mensah");
    changeId = r.data.id;
    expect((await call("POST", "/api/hr/me/changes", { as: staff, body: { otherNames: "Akua" } })).status).toBe(409);
    expect((await call("POST", "/api/hr/me/changes", { as: outsider, body: { otherNames: "X" } })).status).toBe(404);
  });

  it("HR officers for the person's company hear of it and see it waiting", async () => {
    const notices = (await call("GET", "/api/notifications", { as: officer })).data.notifications;
    expect(notices[0].title).toMatch(/asked for their details to be changed/);
    expect((await call("GET", "/api/hr/changes", { as: officer })).data.pending.map((c: any) => c.id)).toEqual([changeId]);
    expect((await call("GET", "/api/hr/changes", { as: farOfficer })).data.pending).toEqual([]);
    expect((await call("POST", `/api/hr/changes/${changeId}/decide`, { as: farOfficer, body: { decision: "approve" } })).status).toBe(403);
  });

  it("declining needs a reason; approving updates the record and keeps the old values", async () => {
    expect((await call("POST", `/api/hr/changes/${changeId}/decide`, { as: officer, body: { decision: "decline" } })).data.error).toMatch(/\(note\): Say why/);
    const ok = await call("POST", `/api/hr/changes/${changeId}/decide`, { as: officer, body: { decision: "approve" } });
    expect(ok.data).toMatchObject({ status: "approved", decidedBy: officer, before: { lastName: "Mensah" } });
    expect((await call("GET", "/api/hr/me", { as: staff })).data.record).toMatchObject({ lastName: "Mensah-Boateng", workPhone: "ext 4411" });
    expect((await call("GET", "/api/notifications", { as: staff })).data.notifications[0].title).toBe("HR approved the change to your details");
    expect((await call("POST", `/api/hr/changes/${changeId}/decide`, { as: officer, body: { decision: "approve" } })).status).toBe(409);
  });

  it("a request can be withdrawn while it waits, and HR cannot approve their own", async () => {
    const r = await call("POST", "/api/hr/me/changes", { as: staff, body: { otherNames: "Akua" } });
    const w = await call("POST", `/api/hr/me/changes/${r.data.id}/withdraw`, { as: staff });
    expect(w.data.status).toBe("withdrawn");
    expect((await call("GET", "/api/hr/me/changes", { as: staff })).data.changes.map((c: any) => c.status)).toEqual(["withdrawn", "approved"]);
    // An HR officer with their own staff record asks for a change, and cannot approve it themselves.
    await call("POST", "/api/hr/people", { as: officer, body: newcomer({ firstName: "Hilda", lastName: "Ofori", email: officer, jobTitle: "HR officer", entityId: "gileara", departmentCode: "HR" }) });
    const own = await call("POST", "/api/hr/me/changes", { as: officer, body: { workPhone: "ext 5500" } });
    expect((await call("POST", `/api/hr/changes/${own.data.id}/decide`, { as: officer, body: { decision: "approve" } })).data.error).toMatch(/Someone else in HR/);
  });
});

// Step 2: contracts, documents with tiers, and expiry alerts.
const dayFrom = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const PDF = new TextEncoder().encode("%PDF-1.4\n% test document\n");

async function upload(employeeId: string, as: string, meta: Record<string, string>, bytes: Uint8Array = PDF) {
  const q = new URLSearchParams({ name: "file.pdf", category: "other", title: "A document", tier: "hr_admin", ...meta });
  const res = await mf.dispatchFetch(`http://localhost/api/hr/people/${employeeId}/documents?${q}`, { method: "POST", headers: { Authorization: `Bearer ${tokens[as]}` }, body: bytes });
  return { status: res.status, data: (await res.json()) as any };
}

async function open(docId: string, as: string, reason = "") {
  const res = await mf.dispatchFetch(`http://localhost/api/hr/documents/${docId}/file`, { method: "POST", headers: { Authorization: `Bearer ${tokens[as]}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason }) });
  return { status: res.status, text: await res.text(), disposition: res.headers.get("Content-Disposition") };
}

let contractId = "";
let staffDocId = "";

describe("contracts", () => {
  it("HR adds a contract; its status, days left and probation end follow from the dates", async () => {
    const missing = await call("POST", `/api/hr/people/${amaId}/contracts`, { as: officer, body: { type: "fixed_term", startsOn: dayFrom(-60) } });
    expect(missing.status).toBe(400);
    expect(missing.data.error).toMatch(/\(endsOn\): Give the date this contract ends/);
    const r = await call("POST", `/api/hr/people/${amaId}/contracts`, { as: officer, body: { type: "fixed_term", reference: "GT/HR/001", startsOn: dayFrom(-60), endsOn: dayFrom(20), probationMonths: 3 } });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: "active", daysLeft: 20, renewal: "undecided", probationMonths: 3 });
    expect(r.data.probationEndsOn > dayFrom(20)).toBe(true);
    contractId = r.data.id;
    const overlap = await call("POST", `/api/hr/people/${amaId}/contracts`, { as: officer, body: { type: "permanent", startsOn: dayFrom(10) } });
    expect(overlap.status).toBe(409);
    expect(overlap.data.error).toMatch(/overlaps the contract/);
    // Kwame: probation ending in a few days.
    expect((await call("POST", `/api/hr/people/${kwameId}/contracts`, { as: officer, body: { type: "permanent", startsOn: dayFrom(-56), probationMonths: 2 } })).status).toBe(201);
  });

  it("the person sees their own contracts; managers, outsiders and other companies' HR do not", async () => {
    expect((await call("GET", `/api/hr/people/${amaId}/file`, { as: staff })).data).toMatchObject({ contracts: [{ id: contractId }], can: { keep: false, upload: true } });
    expect((await call("GET", `/api/hr/people/${amaId}/file`, { as: manager })).data).toMatchObject({ contracts: [], can: { keep: false, upload: false } });
    expect((await call("GET", `/api/hr/people/${amaId}/file`, { as: outsider })).status).toBe(403);
    expect((await call("POST", `/api/hr/people/${amaId}/contracts`, { as: staff, body: { type: "permanent", startsOn: dayFrom(30) } })).status).toBe(403);
    expect((await call("POST", `/api/hr/people/${amaId}/contracts`, { as: farOfficer, body: { type: "permanent", startsOn: dayFrom(30) } })).status).toBe(403);
  });

  it("HR cannot keep their own contracts", async () => {
    const hilda = (await call("GET", "/api/hr/me", { as: officer })).data.record.id;
    const r = await call("POST", `/api/hr/people/${hilda}/contracts`, { as: officer, body: { type: "permanent", startsOn: dayFrom(-10) } });
    expect(r.status).toBe(403);
    expect(r.data.error).toMatch(/Someone else in HR/);
  });

  it("renewal is decided (not renewing needs a reason); extending asks the question again; probation is confirmed once", async () => {
    expect((await call("POST", `/api/hr/contracts/${contractId}/renewal`, { as: officer, body: { renewal: "end" } })).status).toBe(400);
    expect((await call("POST", `/api/hr/contracts/${contractId}/renewal`, { as: officer, body: { renewal: "renew" } })).data.renewal).toBe("renew");
    const ext = await call("PUT", `/api/hr/contracts/${contractId}`, { as: officer, body: { reference: "GT/HR/001", endsOn: dayFrom(40), probationMonths: 3 } });
    expect(ext.data).toMatchObject({ daysLeft: 40, renewal: "undecided" });
    expect((await call("PUT", `/api/hr/contracts/${contractId}`, { as: officer, body: { endsOn: "" } })).data.error).toMatch(/Give the date this contract ends/);
    const done = await call("POST", `/api/hr/contracts/${contractId}/confirm-probation`, { as: officer, body: { confirmedOn: dayFrom(0) } });
    expect(done.data).toMatchObject({ probationConfirmedOn: dayFrom(0), probationConfirmedBy: officer });
    expect((await call("POST", `/api/hr/contracts/${contractId}/confirm-probation`, { as: officer, body: { confirmedOn: dayFrom(0) } })).status).toBe(409);
    // Back to 20 days, for the alerts below.
    await call("PUT", `/api/hr/contracts/${contractId}`, { as: officer, body: { reference: "GT/HR/001", endsOn: dayFrom(20), probationMonths: 3 } });
  });
});

describe("the personnel file and its tiers", () => {
  it("HR files a document, checked on the way in; a renamed file and a restricted one without a grant are refused", async () => {
    const r = await upload(amaId, officer, { category: "contract", title: "Signed contract", tier: "hr_admin", contractId });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ state: "verified", verifiedBy: officer, contractId, fileName: "file.pdf", contentType: "application/pdf" });
    expect((await upload(amaId, officer, {}, new TextEncoder().encode("MZ not a pdf"))).data.error).toMatch(/not really a \.pdf/);
    expect((await upload(amaId, officer, { tier: "restricted" })).data.error).toMatch(/vault grant/);
    expect((await upload(amaId, manager, {})).status).toBe(403);
  });

  it("each tier reaches only the people it names", async () => {
    await upload(amaId, officer, { category: "cv", title: "CV", tier: "manager_hr" });
    await upload(amaId, officer, { category: "certificate", title: "Degree", tier: "standard", expiresOn: dayFrom(10) });
    const mgr = (await call("GET", `/api/hr/people/${amaId}/file`, { as: manager })).data;
    expect(mgr.documents.map((d: any) => d.title).sort()).toEqual(["CV", "Degree"]);
    expect(mgr.hidden).toBe(1);
    const own = (await call("GET", `/api/hr/people/${amaId}/file`, { as: staff })).data;
    expect(own.documents).toHaveLength(3);
    expect(own.documents.find((d: any) => d.title === "Degree").state).toBe("expiring");
    const contractDoc = own.documents.find((d: any) => d.title === "Signed contract");
    expect((await open(contractDoc.id, manager)).status).toBe(403);
    const file = await open(contractDoc.id, staff);
    expect(file.status).toBe(200);
    expect(file.text).toContain("%PDF");
    expect(file.disposition).toMatch(/^attachment; filename="file.pdf"/);
  });

  it("a document the person adds waits for HR; a restricted one needs the vault, a reason, and is logged", async () => {
    const r = await upload(amaId, staff, { category: "identification", title: "Ghana Card", tier: "restricted", expiresOn: dayFrom(-2) });
    expect(r.status).toBe(201);
    expect(r.data.state).toBe("pending");
    staffDocId = r.data.id;
    expect((await call("GET", "/api/notifications", { as: officer })).data.notifications[0].title).toBe("Maa Mensah-Boateng added a document to their file");
    expect((await call("GET", `/api/hr/people/${amaId}/file`, { as: officer })).data.hidden).toBe(1);
    expect((await call("POST", `/api/hr/documents/${staffDocId}/verify`, { as: officer })).status).toBe(403);
    await db.prepare("INSERT INTO vault_grants (email_norm, granted_by, granted_at) VALUES (?, 'test', 'now')").bind(norm(officer)).run();
    expect((await open(staffDocId, officer)).status).toBe(400);
    expect((await open(staffDocId, officer, "Checking the card for payroll")).status).toBe(200);
    const log = await db.prepare("SELECT reader, fields, reason FROM restricted_reads WHERE fields = ?").bind(`document:${staffDocId}`).first<any>();
    expect(log).toMatchObject({ reader: officer, reason: "Checking the card for payroll" });
    expect((await open(staffDocId, staff)).status).toBe(200);
    expect((await call("POST", `/api/hr/documents/${staffDocId}/verify`, { as: officer })).data.state).toBe("expired");
  });

  it("the person can take back their own document only until HR has checked it", async () => {
    const r = await upload(amaId, staff, { category: "other", title: "Wrong file", tier: "standard" });
    expect((await call("POST", `/api/hr/documents/${r.data.id}/remove`, { as: staff })).status).toBe(200);
    expect((await call("POST", `/api/hr/documents/${staffDocId}/remove`, { as: staff })).data.error).toMatch(/only HR can remove/);
    expect((await call("GET", `/api/hr/people/${amaId}/file`, { as: staff })).data.documents.map((d: any) => d.title)).not.toContain("Wrong file");
  });
});

describe("what is due, and the morning alerts", () => {
  it("HR sees contracts and probations ending, documents expiring and documents to check", async () => {
    await upload(kwameId, officer, { category: "other", title: "Pending one", tier: "standard" }); // HR's own upload: already verified
    const kwameDoc = await db.prepare("SELECT id FROM employee_documents WHERE employee_id = ? ORDER BY uploaded_at DESC").bind(kwameId).first<{ id: string }>();
    await db.prepare("UPDATE employee_documents SET verified_at = NULL, verified_by = NULL WHERE id = ?").bind(kwameDoc!.id).run();
    const due = (await call("GET", "/api/hr/due", { as: officer })).data;
    expect(due.contractsEnding.map((c: any) => [c.employeeName, c.daysLeft])).toEqual([["Maa Mensah-Boateng", 20]]);
    expect(due.probationsEnding.map((c: any) => c.employeeName)).toEqual(["Kwame Boateng"]);
    expect(due.documentsExpiring.map((d: any) => [d.title, d.state]).sort()).toEqual([["Degree", "expiring"], ["Ghana Card", "expired"]]);
    expect(due.documentsToVerify.map((d: any) => d.title)).toEqual(["Pending one"]);
    expect((await call("GET", "/api/hr/due", { as: farOfficer })).data.contractsEnding).toEqual([]);
    expect((await call("GET", "/api/hr/due", { as: staff })).data.contractsEnding).toEqual([]);
  });

  it("sends each alert once, to HR, the line manager and the person", async () => {
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "0 6 * * *" });
    const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ?").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
    const hr = await titles(officer);
    expect(hr).toContain("Maa Mensah-Boateng's contract ends in 20 days");
    expect(hr.some((t) => /^Kwame Boateng's probation ends in \d+ days$/.test(t))).toBe(true);
    expect(hr).toContain("Maa Mensah-Boateng's certificate or qualification expires in 10 days");
    expect(hr).toContain("Maa Mensah-Boateng's identification expired 2 days ago");
    expect(await titles(staff)).toContain("Your identification expired 2 days ago");
    const before = hr.length;
    await worker.scheduled({ cron: "0 6 * * *" });
    expect((await titles(officer)).length).toBe(before);
  });
});

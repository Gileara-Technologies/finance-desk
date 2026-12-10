// Company-level reusable staff onboarding links (parent & subsidiaries only) + HR approval queue.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const groupOfficer = "group.hr@gmail.com";
const subOfficer = "sub.hr@gmail.com";
const outsider = "outsider.intake@gmail.com";

async function call(method: string, path: string, opts: { as?: string; body?: unknown; redirect?: RequestRedirect } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  const res = await mf.dispatchFetch(`http://localhost${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    redirect: opts.redirect ?? "manual",
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data, headers: res.headers };
}

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function person(email: string, hrRole?: { unit: string; role: string }) {
  await db
    .prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING")
    .bind(norm(email), email, email.split("@")[0])
    .run();
  await db
    .prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, 'gileara-technologies', 'viewer') ON CONFLICT DO NOTHING")
    .bind(norm(email))
    .run();
  if (hrRole) {
    await db
      .prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', ?, 'test', 'now')")
      .bind(norm(email), hrRole.unit, hrRole.role)
      .run();
  }
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-hr-intake-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(groupOfficer, { unit: "afh", role: "officer" });
  await person(subOfficer, { unit: "gileara", role: "officer" });
  await person(outsider);
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("company onboarding links (parent & subsidiaries only)", () => {
  let gilearaToken = "";
  let gilearaInviteId = "";

  it("lists only legal companies (parent + subsidiaries) and excludes components/departments", async () => {
    const groupRes = await call("GET", "/api/hr/intake/companies", { as: groupOfficer });
    expect(groupRes.status).toBe(200);
    expect(groupRes.data.canManage).toBe(true);
    const ids = groupRes.data.companies.map((c: any) => c.entityId);
    expect(ids).toContain("afh");
    expect(ids).toContain("gileara");
    expect(ids).toContain("fortitier");
    expect(ids).toContain("salvation");
    expect(ids).not.toContain("gileara-technologies");
    expect(ids).not.toContain("gileara-marketing");

    // Parent comes first and is marked isParent: true.
    expect(groupRes.data.companies[0]).toMatchObject({ entityId: "afh", isParent: true, active: false, link: null });

    // Subsidiary officer only sees their legal subsidiary, not its components or sibling companies.
    const subRes = await call("GET", "/api/hr/intake/companies", { as: subOfficer });
    expect(subRes.status).toBe(200);
    expect(subRes.data.companies.map((c: any) => c.entityId)).toEqual(["gileara"]);

    // User without HR officer/admin role gets empty list.
    const outRes = await call("GET", "/api/hr/intake/companies", { as: outsider });
    expect(outRes.status).toBe(200);
    expect(outRes.data).toEqual({ companies: [], canManage: false });
  });

  it("rejects creating or toggling a link for a department/component with 400", async () => {
    const createDept = await call("POST", "/api/hr/intake/companies", {
      as: groupOfficer,
      body: { entityId: "gileara-technologies", rotate: false },
    });
    expect(createDept.status).toBe(400);
    expect(createDept.data.error).toMatch(/legal companies/i);

    const toggleDept = await call("POST", "/api/hr/intake/companies/toggle", {
      as: groupOfficer,
      body: { entityId: "gileara-marketing", active: false },
    });
    expect(toggleDept.status).toBe(400);
  });

  it("creates a company link, serves public GET & POST, queues for HR approval, and approves into hr_employees", async () => {
    const created = await call("POST", "/api/hr/intake/companies", {
      as: subOfficer,
      body: { entityId: "gileara", rotate: false },
    });
    expect(created.status).toBe(201);
    expect(created.data.record).toMatchObject({
      entityId: "gileara",
      entityName: "Gileara",
      isParent: false,
      active: true,
      submissionCount: 0,
      pendingCount: 0,
    });
    expect(created.data.record.token).toBeTruthy();
    expect(created.data.link).toBe(`https://centra.example.test/next/intake/company/${created.data.record.token}`);
    gilearaToken = created.data.record.token;

    // Short redirect works without auth.
    const redir = await call("GET", `/intake/company/${gilearaToken}`);
    expect(redir.status).toBe(302);
    expect(redir.headers.get("location")).toContain(`/next/intake/company/${gilearaToken}`);

    // Public GET works without authentication.
    const pub = await call("GET", `/api/intake/company/${gilearaToken}`);
    expect(pub.status).toBe(200);
    expect(pub.data).toMatchObject({
      entityId: "gileara",
      companyName: "Gileara",
      legalName: "Gileara Technologies Limited",
      active: true,
    });

    // Public POST submits a new member into Gileara's HR approval queue.
    const submit = await call("POST", `/api/intake/company/${gilearaToken}`, {
      body: {
        firstName: "Kojo",
        lastName: "Mensah",
        email: "kojo.mensah@example.com",
        jobTitle: "Operations Lead",
        workPhone: "+000-555-0101",
        idType: "Ghana Card",
        idNumber: "GHA-123456789-0",
        bankName: "GCB Bank",
        bankAccountNumber: "1234567890",
        emergencyName: "Esi Mensah",
        emergencyRelation: "Spouse",
        emergencyPhone: "+000-555-0102",
      },
    });
    expect(submit.status).toBe(201);
    expect(submit.data.done).toMatch(/submitted to HR/i);

    // Duplicate submission for the same email in that company is blocked with 409.
    const dup = await call("POST", `/api/intake/company/${gilearaToken}`, {
      body: {
        firstName: "Kojo",
        lastName: "Mensah",
        email: "KOJO.MENSAH@example.com",
        jobTitle: "Operations Lead",
      },
    });
    expect(dup.status).toBe(409);

    // Appears in HR's existing intake approval queue scoped to Gileara, with restricted vault fields stripped.
    const queue = await call("GET", "/api/hr/intake", { as: subOfficer });
    expect(queue.status).toBe(200);
    const inv = queue.data.invites.find((i: any) => i.email === "kojo.mensah@example.com");
    expect(inv).toBeTruthy();
    expect(inv.status).toBe("submitted");
    expect(inv.entityId).toBe("gileara");
    expect(inv.jobTitle).toBe("Operations Lead");
    // Restricted vault fields must not be exposed in list responses without a vault grant.
    expect(inv.payload?.idNumber).toBeUndefined();
    expect(inv.payload?.bankName).toBeUndefined();
    expect(inv.payload?.bankAccountNumber).toBeUndefined();
    expect(inv.payload?.workPhone).toBe("+000-555-0101");
    gilearaInviteId = inv.id;

    // Cross-subsidiary IDOR check: an HR officer for Fortitier cannot approve Gileara's invite into Fortitier.
    const fortitierOfficer = "fortitier.hr@gmail.com";
    await person(fortitierOfficer, { unit: "fortitier", role: "officer" });
    const idorAttempt = await call("POST", `/api/hr/intake/${gilearaInviteId}/approve`, {
      as: fortitierOfficer,
      body: {
        entityId: "fortitier",
        jobTitle: "Operations Lead",
        category: "probation",
        joinedOn: "2026-12-10",
      },
    });
    expect(idorAttempt.status).toBe(403);

    // Company link counts reflect 1 submission, 1 pending review, and list does not leak raw token.
    const listAfter = await call("GET", "/api/hr/intake/companies", { as: subOfficer });
    expect(listAfter.data.companies[0]).toMatchObject({
      entityId: "gileara",
      token: null,
      link: null,
      submissionCount: 1,
      pendingCount: 1,
    });
    const storedLink = await db.prepare("SELECT token, token_hash FROM staff_company_intake_links WHERE entity_id = 'gileara'").first<{ token: string; token_hash: string }>();
    expect(storedLink?.token).toBe(storedLink?.token_hash);
    expect(storedLink?.token).not.toBe(gilearaToken);

    // HR approves the submission into hr_employees.
    const approved = await call("POST", `/api/hr/intake/${gilearaInviteId}/approve`, {
      as: subOfficer,
      body: {
        entityId: "gileara",
        jobTitle: "Operations Lead",
        category: "probation",
        joinedOn: "2026-12-10",
      },
    });
    expect(approved.status).toBe(201);
    expect(approved.data.invite.status).toBe("approved");
    expect(approved.data.employee.email).toBe("kojo.mensah@example.com");

    // Verify employee exists in employees table, vault record saved & audited, and restricted fields redacted from intake payload.
    const emp = await db.prepare("SELECT id, email_norm FROM employees WHERE id = ?").bind(approved.data.employee.id).first();
    expect(emp).toBeTruthy();
    const vault = await db.prepare("SELECT data FROM restricted_records WHERE email_norm = ?").bind("kojo.mensah@example.com").first<{ data: string }>();
    expect(vault).toBeTruthy();
    expect(JSON.parse(vault!.data)).toMatchObject({ idNumber: "GHA-123456789-0", bankName: "GCB Bank" });
    const auditLog = await db
      .prepare("SELECT reader, subject, action, fields FROM restricted_reads WHERE subject = 'kojo.mensah@example.com' AND action = 'update'")
      .first<{ reader: string; subject: string; action: string; fields: string }>();
    expect(auditLog).toBeTruthy();
    expect(auditLog!.reader).toBe(subOfficer);
    expect(auditLog!.fields).toContain("idNumber");

    const inviteRowAfter = await db.prepare("SELECT payload FROM staff_intake_invites WHERE id = ?").bind(gilearaInviteId).first<{ payload: string }>();
    const parsedAfter = JSON.parse(inviteRowAfter!.payload);
    expect(parsedAfter.idNumber).toBeUndefined();
    expect(parsedAfter.bankAccountNumber).toBeUndefined();
    expect(parsedAfter.bankName).toBeUndefined();

    const listApproved = await call("GET", "/api/hr/intake/companies", { as: subOfficer });
    expect(listApproved.data.companies[0]).toMatchObject({
      entityId: "gileara",
      submissionCount: 1,
      pendingCount: 0,
    });
  });

  it("pausing a link immediately blocks public GET and POST, and re-enabling restores it", async () => {
    const paused = await call("POST", "/api/hr/intake/companies/toggle", {
      as: subOfficer,
      body: { entityId: "gileara", active: false },
    });
    expect(paused.status).toBe(200);
    expect(paused.data.active).toBe(false);

    const getPaused = await call("GET", `/api/intake/company/${gilearaToken}`);
    expect(getPaused.status).toBe(410);

    const postPaused = await call("POST", `/api/intake/company/${gilearaToken}`, {
      body: { firstName: "Ama", lastName: "Asante", email: "ama.asante@example.com" },
    });
    expect(postPaused.status).toBe(410);

    const enabled = await call("POST", "/api/hr/intake/companies/toggle", {
      as: subOfficer,
      body: { entityId: "gileara", active: true },
    });
    expect(enabled.status).toBe(200);
    expect(enabled.data.active).toBe(true);

    const getAgain = await call("GET", `/api/intake/company/${gilearaToken}`);
    expect(getAgain.status).toBe(200);
  });

  it("rotating a link immediately invalidates the old token and activates the new token", async () => {
    const oldToken = gilearaToken;
    const rotated = await call("POST", "/api/hr/intake/companies", {
      as: subOfficer,
      body: { entityId: "gileara", rotate: true },
    });
    expect(rotated.status).toBe(200);
    const newToken = rotated.data.record.token;
    expect(newToken).toBeTruthy();
    expect(newToken).not.toBe(oldToken);

    const oldGet = await call("GET", `/api/intake/company/${oldToken}`);
    expect(oldGet.status).toBe(404);

    const oldPost = await call("POST", `/api/intake/company/${oldToken}`, {
      body: { firstName: "Yaw", lastName: "Osei", email: "yaw.osei@example.com" },
    });
    expect(oldPost.status).toBe(404);

    const newGet = await call("GET", `/api/intake/company/${newToken}`);
    expect(newGet.status).toBe(200);
    expect(newGet.data.entityId).toBe("gileara");
  });

  it("enforces the HR module gate when HR is switched off for a company", async () => {
    await db
      .prepare("INSERT INTO entity_modules (entity_id, module, enabled, updated_by, updated_at) VALUES ('gileara', 'hr', 0, 'test', 'now') ON CONFLICT (entity_id, module) DO UPDATE SET enabled = 0")
      .run();
    const blocked = await call("GET", "/api/hr/intake", { as: subOfficer });
    expect(blocked.status).toBe(403);
    expect(blocked.data.error).toMatch(/switched off/i);
    await db.prepare("DELETE FROM entity_modules WHERE entity_id = 'gileara' AND module = 'hr'").run();
  });
});

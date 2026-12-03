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

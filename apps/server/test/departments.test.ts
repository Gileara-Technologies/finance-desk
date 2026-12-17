// Departments and teams (migration 0057): who keeps them, how Projects mirrors them, and turning
// an old component "company" into a department with all its records.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const part = "gileara-marketing";
const company = "gileara";
const boss = "boss.afh@gmail.com";
const fin = "group.finance@gmail.com";
const hr = "hr.officer@gmail.com";
const staff = "mark.staff@gmail.com";
const head = "mark.head@gmail.com";

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.as) headers.Authorization = `Bearer ${tokens[opts.as]}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    // Not JSON: keep the text for the failure message.
  }
  return { status: res.status, data };
}

const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function person(email: string, entity: string, role: string) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm(email), entity, role).run();
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  tokens[email] = ((await res.json()) as any).token;
}

const one = <T>(sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).first<T>();
const companyIn = async (as: string) => ((await call("GET", "/api/departments", { as })).data.companies as any[]).find((c) => c.id === company);

beforeAll(async () => {
  mf = new Miniflare({ modules: true, scriptPath: `${root}dist/worker.js`, compatibilityDate: "2025-11-01", d1Databases: { DB: `db-dept-${Date.now()}` }, bindings: { DEV_AUTH: "1" }, r2Buckets: ["BACKUPS"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await person(boss, "afh", "admin");
  await person(fin, "afh", "finance");
  await person(staff, part, "staff");
  await person(head, part, "staff");
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm(head), company, "staff").run();
  await person(hr, company, "staff");
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', 'officer', 'test', 'now')").bind(norm(hr), company).run();
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("departments and teams", () => {
  let devs = "";

  it("are kept by HR and admins, one level of teams deep", async () => {
    expect((await call("POST", "/api/departments", { as: staff, body: { entityId: company, type: "component", name: "Studio" } })).status).toBe(403);
    const made = await call("POST", "/api/departments", { as: hr, body: { entityId: company, type: "component", name: "Studio" } });
    expect(made.status).toBe(201);
    const team = await call("POST", "/api/departments", { as: hr, body: { entityId: company, type: "team", name: "Developers", parentId: made.data.id } });
    expect(team.status).toBe(201);
    devs = team.data.id;
    expect((await call("POST", "/api/departments", { as: hr, body: { entityId: company, type: "team", name: "Deeper", parentId: devs } })).status).toBe(400);
    expect((await call("POST", "/api/departments", { as: hr, body: { entityId: company, type: "component", name: "studio" } })).status).toBe(409);
  });

  it("take members, and Projects mirrors them", async () => {
    expect((await call("POST", `/api/departments/${devs}/members`, { as: hr, body: { email: staff } })).status).toBe(200);
    expect((await call("PATCH", `/api/departments/${devs}`, { as: hr, body: { headEmail: head } })).status).toBe(200);
    const team = (await companyIn(hr)).departments.find((d: any) => d.id === devs);
    expect(team).toMatchObject({ type: "team", headEmail: head });
    expect(team.members.map((m: any) => m.email)).toContain(staff);
    const mirrored = await one<{ n: number }>("SELECT COUNT(*) AS n FROM pm_department_members m JOIN pm_departments d ON d.id = m.department_id WHERE d.org_unit_id = ? AND m.source = 'hr'", devs);
    expect(mirrored!.n).toBe(2);
    const mine = await call("GET", "/api/projects/my-people", { as: head, unit: company });
    expect(mine.status).toBe(200);
    expect(mine.data.people.map((p: any) => p.email)).toEqual([staff]);
  });

  it("an old component becomes a department, taking its records and people", async () => {
    const before = await call("POST", "/api/expenses", { as: staff, unit: part });
    expect(before.status).toBeLessThan(300);
    expect((await companyIn(boss)).mergeable.map((m: any) => m.id)).toContain(part);
    expect((await call("POST", `/api/departments/convert/${part}`, { as: hr })).status).toBe(403);

    const done = await call("POST", `/api/departments/convert/${part}`, { as: boss });
    expect(done.status).toBe(200);
    expect(done.data.people).toBe(2);
    // A backup was made first, and nobody was given more than Staff on the company unasked.
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM backups WHERE status = 'ok'"))!.n).toBe(1);
    expect((await one<{ role: string }>("SELECT role FROM access_roles WHERE email_norm = ? AND entity_id = ?", norm(staff), company))!.role).toBe("staff");

    const moved = await one<{ entity_id: string; department_id: string }>("SELECT entity_id, department_id FROM expenditures WHERE id = ?", before.data.id);
    expect(moved).toEqual({ entity_id: company, department_id: done.data.departmentId });
    const me = (await call("GET", "/api/me", { as: staff })).data;
    expect(me.units.map((u: any) => u.id)).not.toContain(part);
    expect(me.units.map((u: any) => u.id)).toContain(company);
    expect((await companyIn(boss)).mergeable.map((m: any) => m.id)).not.toContain(part);
    expect((await call("POST", `/api/departments/convert/${part}`, { as: boss })).status).toBe(409);
    // New parts are departments, not units.
    expect((await call("POST", "/api/units", { as: boss, body: { parentId: company, name: "Another Part", prefix: "ANP" } })).status).toBe(409);
    // The history still cannot be rewritten.
    await expect(db.prepare("UPDATE activity SET summary = 'x'").run()).rejects.toThrow();
  });
});

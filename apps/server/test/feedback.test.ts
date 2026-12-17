// Feedback and Home activity: anyone with a role on a company can send feedback without Projects,
// and Home's recent activity leaves out admin and record-keeping events.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const norm = (email: string) => email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");

async function call(method: string, path: string, opts: { as: string; unit?: string; body?: unknown }) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${tokens[opts.as]}` };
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

async function person(email: string, entity: string, role: string) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm(email), entity, role).run();
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  tokens[email] = ((await res.json()) as any).token;
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, scriptPath: `${root}dist/worker.js`, compatibilityDate: "2025-11-01", d1Databases: { DB: `db-feedback-${Date.now()}` }, bindings: { DEV_AUTH: "1" } });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await person(boss, "afh", "admin");
  await person(staff, "gileara", "staff");
});

afterAll(async () => {
  await mf.dispose();
});

describe("feedback from Home", () => {
  it("lets Staff with no Projects access send feedback and see only their own", async () => {
    const sent = await call("POST", "/api/projects/feedback", { as: staff, body: { category: "bug", title: "Button does nothing", description: "The save button on the profile page did nothing.", pagePath: "/profile" } });
    expect(sent.status).toBe(201);
    expect((await call("GET", "/api/projects/tasks", { as: staff })).status).toBe(403);
    const own = await call("GET", "/api/projects/feedback", { as: staff });
    expect(own.status).toBe(200);
    expect(own.data.canManage).toBe(false);
    expect(own.data.items.map((i: any) => i.title)).toEqual(["Button does nothing"]);
  });

  it("shows everything to a manager or admin, and only they can triage", async () => {
    const all = await call("GET", "/api/projects/feedback?entityId=gileara", { as: boss });
    expect(all.data.canManage).toBe(true);
    expect(all.data.items).toHaveLength(1);
    const id = all.data.items[0].id;
    expect((await call("PATCH", `/api/projects/feedback/${id}`, { as: staff, body: { status: "resolved" } })).status).toBe(403);
    const done = await call("PATCH", `/api/projects/feedback/${id}`, { as: boss, body: { status: "resolved", resolutionNote: "Fixed." } });
    expect(done.status).toBe(200);
    expect(done.data.status).toBe("resolved");
  });
});

describe("Home recent activity", () => {
  it("leaves out admin events when asked for business activity", async () => {
    const add = (kind: string, summary: string) => db.prepare("INSERT INTO activity (id, entity_id, kind, record_id, action, summary, actor, at) VALUES (?, 'gileara', ?, NULL, 'x', ?, ?, '2026-12-17T09:00:00Z')").bind(crypto.randomUUID(), kind, summary, boss).run();
    await add("invoice", "Issued invoice 0001");
    await add("org", "Added the department Logistics");
    await add("people", "Added Mark to Logistics");
    const everything = (await call("GET", "/api/activity?limit=50", { as: boss })).data.activity.map((a: any) => a.summary);
    expect(everything).toEqual(expect.arrayContaining(["Issued invoice 0001", "Added the department Logistics", "Added Mark to Logistics"]));
    const business = (await call("GET", "/api/activity?limit=50&scope=business", { as: boss })).data.activity.map((a: any) => a.summary);
    expect(business).toContain("Issued invoice 0001");
    expect(business).not.toContain("Added the department Logistics");
    expect(business).not.toContain("Added Mark to Logistics");
  });
});

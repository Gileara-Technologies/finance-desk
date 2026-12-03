// 0.17 Centra HR, step 4: onboarding and exit checklists, and assets held by staff.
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
const staff = "ama.staff@gmail.com";
const manager = "kofi.manager@gmail.com";
const leaver = "yaw.leaver@gmail.com";
const helper = "efua.helper@gmail.com";
const old = "old.timer@gmail.com";
const outsider = "no.hr@gmail.com";

const today = new Date().toISOString().slice(0, 10);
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

async function employee(first: string, email: string, joinedOn = today) {
  const r = await call("POST", "/api/hr/people", { as: officer, body: { firstName: first, lastName: "Test", email, joinedOn, entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

const titles = async (email: string) => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? ORDER BY created_at DESC").bind(norm(email)).all<{ title: string }>()).results.map((r) => r.title);
const life = async (id: string, as = officer) => (await call("GET", `/api/hr/people/${id}/lifecycle`, { as })).data;
const step = (c: any, title: string) => c.tasks.find((t: any) => t.title.startsWith(title));
const setStep = (id: string, as: string, status: string, note = "") => call("PUT", `/api/hr/tasks/${id}`, { as, body: { status, note } });

let amaId = "";
let yawId = "";

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-life-${Date.now()}` },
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
  for (const p of [staff, manager, leaver, helper, old, outsider]) await person(p);
  for (const [who, id] of [
    [staff, "rl1"],
    [leaver, "rl2"],
  ]) {
    await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES (?, ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(id, norm(who), norm(manager)).run();
  }
  // Two laptops in Gileara Technologies' fixed asset register.
  for (const [id, name, serial] of [
    ["fa1", "Laptop A", "SN-A"],
    ["fa2", "Laptop B", "SN-B"],
  ]) {
    await db.prepare("INSERT INTO fixed_assets (id, entity_id, name, acquired_on, cost_pesewas, life_months, serial, created_by, created_at) VALUES (?, 'gileara-technologies', ?, '2025-01-01', 1500000, 36, ?, 'test', 'now')").bind(id, name, serial).run();
  }
  amaId = await employee("Ama", staff);
  yawId = await employee("Yaw", leaver, "2024-02-01");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("onboarding", () => {
  it("starts by itself for someone joining now, with each step's people, and not for someone added long after joining", async () => {
    const ama = await life(amaId);
    expect(ama.checklists).toHaveLength(1);
    const c = ama.checklists[0];
    expect(c.kind).toBe("onboarding");
    expect(c.anchorOn).toBe(today);
    expect(c.tasks).toHaveLength(9);
    expect(step(c, "Welcome them").actors).toEqual(["kofi.manager"]);
    expect(step(c, "Give HR your identification").actors).toEqual(["ama.staff"]);
    // Head of IT is vacant, so HR officers stand in.
    const signIn = step(c, "Open the Centra sign-in");
    expect(signIn.hrStandsIn).toBe(true);
    expect(signIn.actors).toContain("hr.officer");
    expect(step(c, "Prepare and sign the contract").dueOn).toBe(plus(today, -3));
    expect(await titles(manager)).toContain("4 steps for Ama Test's onboarding");
    expect(await titles(staff)).toContain("2 steps for your onboarding");
    expect((await life(yawId)).checklists).toHaveLength(0);
  });

  it("lets each person move only their own steps; HR waives with a reason", async () => {
    const c = (await life(amaId)).checklists[0];
    expect((await setStep(step(c, "Give HR your identification").id, staff, "completed")).status).toBe(200);
    expect((await setStep(step(c, "Welcome them").id, staff, "completed")).status).toBe(403);
    expect((await setStep(step(c, "Welcome them").id, manager, "blocked")).status).toBe(400);
    expect((await setStep(step(c, "Welcome them").id, manager, "blocked", "Away until Monday")).status).toBe(200);
    expect((await setStep(step(c, "Read the staff handbook").id, staff, "waived", "Read it")).status).toBe(403);
    expect((await setStep(step(c, "Read the staff handbook").id, officer, "waived", "Already read it as a contractor")).status).toBe(200);
    const after = (await life(amaId, staff)).checklists[0];
    expect(step(after, "Give HR your identification")).toMatchObject({ status: "completed", doneBy: staff });
    expect(step(after, "Welcome them")).toMatchObject({ status: "blocked", note: "Away until Monday" });
    // A waived step stays waived unless HR brings it back.
    expect(step(after, "Read the staff handbook").can.update).toBe(false);
    expect(after.progress).toMatchObject({ done: 2, total: 9 });
    expect(after.can.complete).toBe(false);
  });

  it("shows each person the steps waiting for them, and lets HR hand a step to someone", async () => {
    const mine = (await call("GET", "/api/hr/tasks/me", { as: manager })).data;
    expect(mine.tasks.map((t: any) => t.title)).toContain("Agree the first objectives");
    expect(mine.tasks.every((t: any) => t.employeeName === "Ama Test")).toBe(true);
    const own = (await call("GET", "/api/hr/tasks/me", { as: staff })).data;
    expect(own.mine).toHaveLength(1);
    expect(own.tasks).toHaveLength(0);

    const signIn = step((await life(amaId)).checklists[0], "Open the Centra sign-in");
    expect((await call("POST", `/api/hr/tasks/${signIn.id}/assign`, { as: manager, body: { email: helper } })).status).toBe(403);
    const handed = await call("POST", `/api/hr/tasks/${signIn.id}/assign`, { as: officer, body: { email: helper } });
    expect(handed.status).toBe(200);
    expect(handed.data).toMatchObject({ assignee: helper, actors: ["efua.helper"], hrStandsIn: false });
    expect(await titles(helper)).toContain("A step for Ama Test's onboarding");
    expect((await call("GET", "/api/hr/tasks/me", { as: helper })).data.tasks.map((t: any) => t.title)).toEqual(["Open the Centra sign-in and work email"]);
    expect((await setStep(signIn.id, helper, "completed")).status).toBe(200);
  });

  it("is completed by HR once every step is done or waived, and HR hear when the last one is", async () => {
    const c = (await life(amaId)).checklists[0];
    expect((await call("POST", `/api/hr/checklists/${c.id}/complete`, { as: officer, body: {} })).status).toBe(409);
    for (const t of c.tasks.filter((x: any) => !["completed", "waived"].includes(x.status) && x.title !== "Hold the 30-day check-in")) {
      const as = t.owner === "rel:operational" ? manager : t.owner === "employee" ? staff : officer;
      expect((await setStep(t.id, as, "completed")).status).toBe(200);
    }
    expect(await titles(officer)).not.toContain("Every step of Ama Test's onboarding is done");
    await setStep(step(c, "Hold the 30-day check-in").id, manager, "completed");
    expect(await titles(officer)).toContain("Every step of Ama Test's onboarding is done");
    expect((await call("POST", `/api/hr/checklists/${c.id}/complete`, { as: staff, body: {} })).status).toBe(403);
    const done = await call("POST", `/api/hr/checklists/${c.id}/complete`, { as: officer, body: { note: "Settled in well" } });
    expect(done.status).toBe(200);
    expect(done.data).toMatchObject({ status: "completed", closedBy: officer });
    expect((await setStep(step(c, "Hold the 30-day check-in").id, manager, "in_progress")).status).toBe(409);
  });

  it("can be started by HR for someone without one, but not twice and not by them for themselves", async () => {
    const oldId = await employee("Old", old, "2019-05-01");
    expect((await life(oldId)).checklists).toHaveLength(0);
    expect((await call("POST", `/api/hr/people/${oldId}/onboarding`, { as: outsider, body: {} })).status).toBe(403);
    const started = await call("POST", `/api/hr/people/${oldId}/onboarding`, { as: officer, body: { startsOn: today } });
    expect(started.status).toBe(201);
    expect((await call("POST", `/api/hr/people/${oldId}/onboarding`, { as: officer, body: {} })).status).toBe(409);
    const cancel = await call("POST", `/api/hr/checklists/${started.data.id}/cancel`, { as: officer, body: {} });
    expect(cancel.status).toBe(400);
    expect((await call("POST", `/api/hr/checklists/${started.data.id}/cancel`, { as: officer, body: { note: "Started by mistake" } })).data.status).toBe("cancelled");
  });
});

describe("assets", () => {
  it("issues from the register or a loose item, one holder at a time, by HR only", async () => {
    let yaw = await life(yawId);
    expect(yaw.freeAssets.map((a: any) => a.name).sort()).toEqual(["Laptop A", "Laptop B"]);
    expect((await life(yawId, leaver)).freeAssets).toEqual([]);
    expect((await call("POST", `/api/hr/people/${yawId}/assets`, { as: leaver, body: { fixedAssetId: "fa1", issuedOn: today } })).status).toBe(403);
    const laptop = await call("POST", `/api/hr/people/${yawId}/assets`, { as: officer, body: { fixedAssetId: "fa1", issuedOn: "2024-02-01", conditionOut: "New" } });
    expect(laptop.status).toBe(201);
    expect(laptop.data).toMatchObject({ item: "Laptop A", serial: "SN-A", status: "held" });
    expect((await call("POST", `/api/hr/people/${amaId}/assets`, { as: officer, body: { fixedAssetId: "fa1", issuedOn: today } })).status).toBe(409);
    expect((await call("POST", `/api/hr/people/${yawId}/assets`, { as: officer, body: { issuedOn: today } })).status).toBe(400);
    const key = await call("POST", `/api/hr/people/${yawId}/assets`, { as: officer, body: { item: "Office key", issuedOn: "2024-02-01", expectedReturnOn: plus(today, -2) } });
    expect(key.status).toBe(201);
    yaw = await life(yawId);
    expect(yaw.assets).toHaveLength(2);
    expect(yaw.assets.find((a: any) => a.item === "Office key").overdue).toBe(true);
    expect(yaw.freeAssets.map((a: any) => a.name)).toEqual(["Laptop B"]);
    const board = (await call("GET", "/api/hr/lifecycle", { as: officer })).data;
    expect(board.assetsHeld).toBe(2);
    expect(board.assetsOverdue.map((a: any) => a.item)).toEqual(["Office key"]);
    expect((await call("GET", "/api/hr/lifecycle", { as: staff })).status).toBe(403);
  });
});

describe("exit", () => {
  it("is held back by open steps, items still held and a leaving date to come; completing it marks them as left", async () => {
    expect((await call("POST", `/api/hr/people/${yawId}/exit`, { as: officer, body: { leavingOn: "2020-01-01", reason: "resignation" } })).status).toBe(400);
    const started = await call("POST", `/api/hr/people/${yawId}/exit`, { as: officer, body: { leavingOn: today, reason: "resignation", note: "Moving abroad" } });
    expect(started.status).toBe(201);
    expect(started.data.tasks).toHaveLength(9);
    expect(await titles(leaver)).toContain("2 steps for your exit");
    const c = started.data;
    expect(c.blockers[0]).toBe("9 steps are not done or waived");
    expect(c.blockers.some((b: string) => b.startsWith("2 items are still held"))).toBe(true);
    expect((await life(yawId)).can.startExit).toBe(false);
    expect((await life(yawId)).reports).toBe(0);

    for (const t of c.tasks) await setStep(t.id, officer, "completed");
    let now = (await life(yawId)).checklists.find((x: any) => x.kind === "exit");
    expect(now.blockers).toEqual([expect.stringMatching(/^2 items are still held/)]);
    expect((await call("POST", `/api/hr/checklists/${c.id}/complete`, { as: officer, body: {} })).status).toBe(409);

    const [laptop, key] = (await life(yawId)).assets.sort((a: any, b: any) => a.item.localeCompare(b.item));
    expect((await call("POST", `/api/hr/assets/${key.id}/settle`, { as: officer, body: { status: "lost", on: today } })).status).toBe(400);
    expect((await call("POST", `/api/hr/assets/${key.id}/settle`, { as: officer, body: { status: "lost", on: today, note: "Lost on the bus; deducted from final pay" } })).status).toBe(200);
    expect((await call("POST", `/api/hr/assets/${laptop.id}/settle`, { as: officer, body: { status: "returned", on: today, conditionIn: "Good" } })).data).toMatchObject({ status: "returned", conditionIn: "Good" });
    expect((await call("POST", `/api/hr/assets/${laptop.id}/settle`, { as: officer, body: { status: "returned", on: today } })).status).toBe(409);
    // The laptop is free to issue again.
    expect((await life(amaId)).freeAssets.map((a: any) => a.name).sort()).toEqual(["Laptop A", "Laptop B"]);

    // Someone reports to the leaver, and the leaver holds an office.
    await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl-yaw', ?, ?, 'operational', '2024-03-01', 'test', 'now')").bind(norm(helper), norm(leaver)).run();
    await db.prepare("INSERT INTO offices (id, kind, title, entity_id) VALUES ('off-test', 'test_office', 'Test lead', 'gileara-technologies')").run();
    await db.prepare("INSERT INTO office_holders (id, office_id, email_norm, starts_on, created_by, created_at) VALUES ('oh-test', 'off-test', ?, '2024-03-01', 'test', 'now')").bind(norm(leaver)).run();
    now = (await life(yawId)).checklists.find((x: any) => x.kind === "exit");
    expect(now.onComplete).toEqual([
      "Their Centra sign-in is closed and any open sessions end.",
      "Their own reporting line ends.",
      "efua.helper reports to them and will have no line manager until you set a new one in Reporting lines.",
      "They stop holding Test lead; approvals go to whoever stands in until a new holder is named.",
    ]);
    expect((await call("GET", "/api/me", { as: leaver })).status).toBe(200);

    const done = await call("POST", `/api/hr/checklists/${c.id}/complete`, { as: officer, body: {} });
    expect(done.status).toBe(200);
    expect(done.data.onComplete).toEqual([]);
    const record = (await call("GET", `/api/hr/people/${yawId}`, { as: officer })).data;
    expect(record).toMatchObject({ status: "left", leftOn: today });
    expect((await life(yawId)).can).toEqual({ startOnboarding: false, startExit: false, issue: false });

    // Their sign-in is closed: the open session ends and no new code is sent.
    expect((await call("GET", "/api/me", { as: leaver })).status).toBe(401);
    expect((await call("POST", "/auth/code", { body: { email: leaver } })).status).toBe(403);
    const tomorrow = plus(today, 1);
    const lines = (await db.prepare("SELECT id, ends_on FROM reporting_lines WHERE id IN ('rl2', 'rl-yaw') ORDER BY id").all<{ id: string; ends_on: string }>()).results;
    expect(lines).toEqual([
      { id: "rl-yaw", ends_on: tomorrow },
      { id: "rl2", ends_on: tomorrow },
    ]);
    expect((await db.prepare("SELECT ends_on FROM office_holders WHERE id = 'oh-test'").first<{ ends_on: string }>())?.ends_on).toBe(tomorrow);
    expect(await titles(admin)).toContain("1 person needs a new line manager");
    const log = await db.prepare("SELECT summary FROM activity WHERE action = 'leaver' AND record_id = ?").bind(yawId).first<{ summary: string }>();
    expect(log?.summary).toMatch(/^Closed Yaw Test's access on leaving: Their Centra sign-in is closed/);
  });

  it("waits for a leaving date still to come, and can be cancelled with a reason", async () => {
    const leaving = plus(today, 20);
    const started = await call("POST", `/api/hr/people/${amaId}/exit`, { as: officer, body: { leavingOn: leaving, reason: "end_of_contract" } });
    expect(started.status).toBe(201);
    for (const t of started.data.tasks) await setStep(t.id, officer, "waived", "Testing");
    const now = (await life(amaId)).checklists.find((x: any) => x.kind === "exit" && x.status === "open");
    expect(now.blockers).toEqual([`The leaving date, ${leaving}, hasn't come yet`]);
    expect((await call("POST", `/api/hr/checklists/${now.id}/cancel`, { as: officer, body: { note: "Contract renewed" } })).data.status).toBe("cancelled");
    expect((await call("GET", `/api/hr/people/${amaId}`, { as: officer })).data.status).toBe("active");
  });
});

describe("checklist settings", () => {
  it("lets HR officers read the steps and HR admins change them; new checklists pick the change up", async () => {
    const read = await call("GET", "/api/hr/checklists/settings", { as: officer });
    expect(read.status).toBe(200);
    expect(read.data.templates.filter((t: any) => t.kind === "exit")).toHaveLength(9);
    expect(read.data.templates.every((t: any) => t.can.edit === false)).toBe(true);
    expect((await call("GET", "/api/hr/checklists/settings", { as: staff })).status).toBe(403);
    const body = { kind: "onboarding", entityId: "gileara-technologies", title: "Set up the build machine", owner: "office:cto", dueDays: 2 };
    expect((await call("POST", "/api/hr/checklists/templates", { as: officer, body })).status).toBe(403);
    expect((await call("POST", "/api/hr/checklists/templates", { as: admin, body: { ...body, owner: "office:nobody" } })).status).toBe(400);
    const added = await call("POST", "/api/hr/checklists/templates", { as: admin, body });
    expect(added.status).toBe(201);
    expect(added.data).toMatchObject({ entityName: "Gileara Technologies", ownerLabel: "Chief Technology Officer" });

    await person("new.starter@gmail.com");
    const id = await employee("Kwame", "new.starter@gmail.com");
    const c = (await life(id)).checklists[0];
    expect(c.tasks).toHaveLength(10);
    expect(step(c, "Set up the build machine").dueOn).toBe(plus(today, 2));

    expect((await call("POST", `/api/hr/checklists/templates/${added.data.id}/remove`, { as: admin })).status).toBe(200);
    expect((await call("GET", "/api/hr/checklists/settings", { as: officer })).data.templates.some((t: any) => t.id === added.data.id)).toBe(false);
    // The checklist already started keeps its copy.
    expect((await life(id)).checklists[0].tasks).toHaveLength(10);
  });
});

describe("alerts", () => {
  it("tells people once about overdue steps and items not back", async () => {
    await person("late.starter@gmail.com");
    await db.prepare("INSERT INTO reporting_lines (id, email_norm, manager_norm, line, starts_on, created_by, created_at) VALUES ('rl3', ?, ?, 'operational', '2020-01-01', 'test', 'now')").bind(norm("late.starter@gmail.com"), norm(manager)).run();
    const id = await employee("Late", "late.starter@gmail.com", plus(today, -20));
    const c = (await life(id)).checklists[0];
    expect(step(c, "Agree the first objectives").overdue).toBe(true);
    await call("POST", `/api/hr/people/${id}/assets`, { as: officer, body: { item: "Phone", issuedOn: plus(today, -20), expectedReturnOn: plus(today, -1) } });
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "0 6 * * *" });
    const kofi = await titles(manager);
    expect(kofi).toContain("Overdue for Late Test's onboarding: Agree the first objectives");
    expect(kofi).not.toContain("Overdue for Late Test's onboarding: Hold the 30-day check-in");
    expect(await titles("late.starter@gmail.com")).toContain("Please return Phone");
    expect(await titles(officer)).toContain("Phone is not back from Late Test");
    const count = kofi.length;
    await worker.scheduled({ cron: "0 6 * * *" });
    expect((await titles(manager)).length).toBe(count);
  });
});

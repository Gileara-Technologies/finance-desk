// Access in the one role model (2026-12-04): Staff, Manager or Admin per unit, team ticks for
// Finance, HR and Procurement, and a Developer switch that reaches everything but the vault.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const owner = "group.owner@gmail.com";

async function call(method: string, path: string, opts: { as?: string; body?: unknown; unit?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.unit) headers["X-Unit"] = opts.unit;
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
const signIn = async (email: string) => (tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-access-${Date.now()}` },
    bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  // The owner: Finance admin on the holding company, so on every unit; no HR role yet.
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, 'Owner', 'now')").bind(norm(owner), owner).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, 'afh', 'admin')").bind(norm(owner)).run();
  await signIn(owner);
}, 180_000);

afterAll(async () => {
  await mf?.dispose();
});

const hrOn = (me: any) => (me.units as any[]).filter((u) => u.hr).map((u) => `${u.id}:${u.hr}`);

describe("an Admin and Centra HR", () => {
  it("an Admin sees every module: once the role is given through People, HR shows and they add an employee", async () => {
    const g = await call("PUT", "/api/people", { as: owner, body: { email: owner, unitId: "afh", role: "admin", teams: {} } });
    expect(g.status).toBe(200);
    const me = (await call("GET", "/api/me", { as: owner })).data;
    expect(hrOn(me)).toContain("afh:admin");
    expect(me.units.find((u: any) => u.id === "afh").access).toMatchObject({ role: "admin" });
    const options = (await call("GET", "/api/hr/options", { as: owner })).data;
    expect(options.units.find((u: any) => u.id === "gileara-technologies")?.canAdd).toBe(true);
    const add = await call("POST", "/api/hr/people", { as: owner, body: { firstName: "Kojo", lastName: "Test", email: "kojo.test@gmail.com", joinedOn: "2026-01-05", entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Engineer", category: "permanent" } });
    expect(add.status).toBe(201);
  });

  it("an admin cannot lower their own admin role", async () => {
    expect((await call("PUT", "/api/people", { as: owner, body: { email: owner, unitId: "afh", role: "manager", teams: {} } })).status).toBe(409);
  });
});

describe("one role model for every module", () => {
  const amma = "amma.manager@gmail.com";
  const dev = "kofi.developer@gmail.com";

  it("an admin gives one role and the teams: Manager on the HR team works the same in every module", async () => {
    const g = await call("PUT", "/api/people", { as: owner, body: { email: amma, name: "Amma", unitId: "gileara-technologies", role: "manager", teams: { hr: true } } });
    expect(g.status).toBe(200);
    expect(g.data.granted.label).toBe("Manager, HR team");
    await signIn(amma);
    const me = (await call("GET", "/api/me", { as: amma })).data;
    const unit = me.units.find((u: any) => u.id === "gileara-technologies");
    // The older per-module roles it gives: Finance approver, HR admin (the team runs HR), Procurement approver.
    expect(unit).toMatchObject({ role: "approver", hr: "admin", procurement: "approver", access: { role: "manager", teams: { finance: false, hr: true, procurement: false } } });
    const add = await call("POST", "/api/hr/people", { as: amma, body: { firstName: "Abena", lastName: "Test", email: "abena.test@gmail.com", joinedOn: "2026-02-02", entityId: "gileara-technologies", departmentCode: "IT", jobTitle: "Analyst", category: "permanent" } });
    expect(add.status).toBe(201);
    // Not on the Finance team: Finance settings stay closed.
    expect((await call("PUT", "/api/settings", { as: amma, unit: "gileara-technologies", body: {} })).status).toBe(403);
  });

  it("refuses roles outside Staff, Manager and Admin, and callers who are not admins", async () => {
    expect((await call("PUT", "/api/people", { as: owner, body: { email: amma, unitId: "gileara-technologies", role: "boss", teams: {} } })).status).toBe(400);
    expect((await call("PUT", "/api/people", { as: amma, body: { email: "x.y@gmail.com", unitId: "gileara-technologies", role: "staff", teams: {} } })).status).toBe(403);
  });

  it("the Developer switch reaches every company but not the vault, and only the top admin sets it", async () => {
    expect((await call("POST", "/api/people/developer", { as: amma, body: { email: dev, on: true } })).status).toBe(403);
    const on = await call("POST", "/api/people/developer", { as: owner, body: { email: dev, name: "Kofi Dev", on: true } });
    expect(on.status).toBe(200);
    await signIn(dev);
    const me = (await call("GET", "/api/me", { as: dev })).data;
    expect(me.developer).toBe(true);
    expect(me.units.length).toBeGreaterThan(3);
    expect(me.units.every((u: any) => u.role === "admin" && u.hr === "admin")).toBe(true);
    expect((await call("GET", "/api/people", { as: dev })).status).toBe(200);
    // The vault keeps its own grant: a Developer can neither give it nor read anyone's.
    expect(me.vault).toMatchObject({ open: null, grants: false });
    expect((await call("POST", "/api/vault/grants", { as: dev, body: { email: dev } })).status).toBe(403);
    expect((await call("POST", "/api/vault/open", { as: dev, body: { email: amma, reason: "Testing" } })).status).toBe(403);
    const off = await call("POST", "/api/people/developer", { as: owner, body: { email: dev, on: false } });
    expect(off.status).toBe(200);
    expect((await call("GET", "/api/me", { as: dev })).status).toBe(401);
  });

  it("removing the last role ends their access", async () => {
    const off = await call("POST", "/api/people/revoke", { as: owner, body: { email: amma, unitId: "gileara-technologies" } });
    expect(off.data.remainingRoles).toBe(0);
    expect((await call("GET", "/api/me", { as: amma })).status).toBe(401);
    expect((await call("POST", "/auth/dev", { body: { email: amma } })).status).toBe(403);
  });
});

describe("open email domains and full email migration", () => {
  it("allows any valid email domain to be granted access and request sign-in codes", async () => {
    for (const address of ["ada@fortitier.com", "kofi@afhglobal.org", "ama@outlook.com"]) {
      const granted = await call("PUT", "/api/people", {
        as: owner,
        body: { email: address, name: address.split("@")[0], unitId: "gileara-technologies", role: "staff", teams: {} },
      });
      expect(granted.status).toBe(200);
      expect(granted.data.granted.email).toBe(address);

      const code = await call("POST", "/auth/code", { body: { email: address } });
      expect(code.status).toBe(200);
      expect(code.data.sent).toBe(true);
      expect(code.data.to).toBe(address);
    }

    const bad = await call("PUT", "/api/people", {
      as: owner,
      body: { email: "not-an-email", unitId: "gileara-technologies", role: "staff", teams: {} },
    });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toBe("Enter a valid email address");
  });

  it("migrates users, access_roles, module_roles, memberships, and sessions when updating an email", async () => {
    const oldEmail = "kwame.legacy@gmail.com";
    const newEmail = "kwame@fortitier.com";

    const granted = await call("PUT", "/api/people", {
      as: owner,
      body: { email: oldEmail, name: "Kwame Mensah", title: "Lead", unitId: "gileara-technologies", role: "manager", teams: { hr: true, projects: true } },
    });
    expect(granted.status).toBe(200);
    await signIn(oldEmail);
    expect((await call("GET", "/api/me", { as: oldEmail })).status).toBe(200);

    // Rejects conflicting email already in use by another user.
    const conflict = await call("POST", "/api/people/update", {
      as: owner,
      body: { email: oldEmail, newEmail: "ada@fortitier.com" },
    });
    expect(conflict.status).toBe(409);

    // Perform migration to the new corporate email.
    const updated = await call("POST", "/api/people/update", {
      as: owner,
      body: { email: oldEmail, newEmail, name: "Kwame Mensah", title: "Lead" },
    });
    expect(updated.status).toBe(200);
    expect(updated.data.person.email).toBe(newEmail);

    // Old session is invalidated and old email is refused for sign-in.
    expect((await call("GET", "/api/me", { as: oldEmail })).status).toBe(401);
    expect((await call("POST", "/auth/code", { body: { email: oldEmail } })).status).toBe(403);
    expect((await call("POST", "/auth/dev", { body: { email: oldEmail } })).status).toBe(403);

    // New email immediately passes /auth/code and inherits all roles across modules.
    const code = await call("POST", "/auth/code", { body: { email: newEmail } });
    expect(code.status).toBe(200);
    expect(code.data.sent).toBe(true);
    expect(code.data.to).toBe(newEmail);

    await signIn(newEmail);
    const me = (await call("GET", "/api/me", { as: newEmail })).data;
    const unit = me.units.find((u: any) => u.id === "gileara-technologies");
    expect(unit).toMatchObject({
      role: "approver",
      hr: "admin",
      access: { role: "manager", teams: { hr: true, projects: true } },
    });
  });

  it("migrates linked login access when HR updates an employee email", async () => {
    const oldEmail = "efua.old@gmail.com";
    const newEmail = "efua@gileara.org";

    expect(
      (await call("PUT", "/api/people", { as: owner, body: { email: oldEmail, name: "Efua Boateng", unitId: "gileara-technologies", role: "staff", teams: {} } })).status,
    ).toBe(200);
    const created = await call("POST", "/api/hr/people", {
      as: owner,
      body: {
        firstName: "Efua",
        lastName: "Boateng",
        email: oldEmail,
        joinedOn: "2026-03-01",
        entityId: "gileara-technologies",
        departmentCode: "IT",
        jobTitle: "Designer",
        category: "permanent",
      },
    });
    expect(created.status).toBe(201);
    const empId = created.data.id;

    const hrUpdate = await call("PUT", `/api/hr/people/${empId}`, {
      as: owner,
      body: { firstName: "Efua", lastName: "Boateng", email: newEmail },
    });
    expect(hrUpdate.status).toBe(200);
    expect(hrUpdate.data.email).toBe(newEmail);
    expect(hrUpdate.data.workEmail).toBe(newEmail);

    expect((await call("POST", "/auth/code", { body: { email: newEmail } })).status).toBe(200);
    expect((await call("POST", "/auth/code", { body: { email: oldEmail } })).status).toBe(403);
  });
});

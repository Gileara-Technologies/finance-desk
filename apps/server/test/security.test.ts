// Security options (Release E): passkey rule for sensitive roles, the shorter idle limit, and alerts.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const boss = "boss.sec@gmail.com";
const staff = "plain.staff@gmail.com";
const lead = "fin.lead@gmail.com";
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

async function sha(text: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function member(email: string, entity: string, role: string, access?: { role: string; finance?: number }) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm(email), entity, role).run();
  if (access) await db.prepare("INSERT INTO access_roles (email_norm, entity_id, role, finance_team, hr_team, procurement_team, inventory_team, projects_team, granted_by, granted_at) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 'test', 'now')").bind(norm(email), entity, access.role, access.finance ?? 0).run();
}

/** Sign in the way a person does with an emailed code, with a known code planted. */
async function codeSignIn(email: string, agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537") {
  const salt = crypto.randomUUID();
  const code = "123456";
  await db.prepare("INSERT INTO login_codes (id, email_norm, salt, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), norm(email), salt, await sha(`${salt}:${norm(email)}:${code}`), new Date().toISOString(), new Date(Date.now() + 600_000).toISOString())
    .run();
  const res = await mf.dispatchFetch("http://localhost/auth/verify", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": agent }, body: JSON.stringify({ email, code, web: false }) });
  return { status: res.status, data: (await res.json()) as any };
}

async function devSignIn(email: string, agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537", web = false) {
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": agent }, body: JSON.stringify({ email, web }) });
  const data = (await res.json()) as any;
  // A web sign-in answers with a cookie, not a token: keep the desktop one for calling the API.
  if (data.token) tokens[email] = data.token;
  return data;
}

/** Alerts are sent after the answer has gone, so wait a moment for them to land. */
async function eventually(check: () => Promise<boolean>, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return check();
}

const notices = async (email: string, kind = "security") => (await db.prepare("SELECT title FROM notifications WHERE email_norm = ? AND kind = ?").bind(norm(email), kind).all<{ title: string }>()).results.map((r) => r.title);

beforeAll(async () => {
  mf = new Miniflare({ modules: true, scriptPath: `${root}dist/worker.js`, compatibilityDate: "2025-11-01", d1Databases: { DB: `db-security-${Date.now()}` }, bindings: { DEV_AUTH: "1" }, r2Buckets: ["BACKUPS", "FILES"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await member(boss, "afh", "admin", { role: "admin" });
  await member(staff, "gileara", "staff", { role: "staff" });
  await member(lead, "gileara", "finance", { role: "staff", finance: 1 });
  await devSignIn(boss);
});

afterAll(async () => {
  await mf.dispose();
});

describe("passkey rule for sensitive roles", () => {
  it("lets an admin who signed in by code do nothing but add a passkey", async () => {
    const signed = await codeSignIn(boss);
    expect(signed.status).toBe(200);
    expect(signed.data.passkey).toBe("enroll");
    tokens["boss-code"] = signed.data.token;
    const blocked = await call("GET", "/api/units", { as: "boss-code" });
    expect(blocked.status).toBe(403);
    expect(blocked.data.passkey).toBe("enroll");
    const open = await call("GET", "/api/me/passkeys", { as: "boss-code", unit: "" });
    expect(open.status).toBe(200);
  });

  it("holds a Finance team member to it too, and not ordinary staff", async () => {
    const fin = await codeSignIn(lead);
    expect(fin.data.passkey).toBe("enroll");
    const plain = await codeSignIn(staff);
    expect(plain.data.passkey).toBeUndefined();
    tokens["staff-code"] = plain.data.token;
    expect((await call("GET", "/api/units", { as: "staff-code" })).status).toBe(200);
  });

  it("turns a code sign-in back once the person has a passkey", async () => {
    await db.prepare("INSERT INTO passkeys (id, email_norm, public_key, counter, transports, name, created_at) VALUES ('pk1', ?, 'k', 0, '[]', 'test', 'now')").bind(norm(lead)).run();
    const again = await codeSignIn(lead);
    expect(again.status).toBe(403);
    expect(again.data.passkey).toBe("signin");
  });

  it("is let through by a session that was started with a passkey", async () => {
    await db.prepare("UPDATE sessions SET method = 'passkey' WHERE email_norm = ?").bind(norm(boss)).run();
    expect((await call("GET", "/api/units", { as: "boss-code" })).status).toBe(200);
  });
});

describe("shorter idle limit for sensitive roles", () => {
  it("signs out an admin unused for 7 hours, not ordinary staff", async () => {
    await devSignIn(staff);
    await devSignIn(boss);
    const old = new Date(Date.now() - 7 * 3600_000).toISOString();
    await db.prepare("UPDATE sessions SET last_seen_at = ? WHERE email_norm IN (?, ?) AND method = 'dev'").bind(old, norm(boss), norm(staff)).run();
    expect((await call("GET", "/api/units", { as: staff })).status).toBe(200);
    expect((await call("GET", "/api/units", { as: boss })).status).toBe(401);
  });

  it("keeps an admin who was here 5 hours ago", async () => {
    await devSignIn(boss);
    await db.prepare("UPDATE sessions SET last_seen_at = ? WHERE email_norm = ? AND method = 'dev'").bind(new Date(Date.now() - 5 * 3600_000).toISOString(), norm(boss)).run();
    expect((await call("GET", "/api/units", { as: boss })).status).toBe(200);
  });
});

describe("alerts", () => {
  it("does not alert for a person's very first device", async () => {
    const fresh = "first.timer@gmail.com";
    await member(fresh, "gileara", "staff", { role: "staff" });
    await devSignIn(fresh, "Mozilla/5.0 (Windows NT 10.0) Firefox/120", true);
    await new Promise((r) => setTimeout(r, 500));
    expect(await notices(fresh)).toEqual([]);
  });

  it("tells the person and their admins about a new device, not the first one", async () => {
    // Browsers are told apart by browser and system; the desktop app is one device.
    // Their earlier sign-ins were from the desktop app, so a browser is a new device; a second visit from it is not.
    await devSignIn(staff, "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537", true);
    expect(await eventually(async () => (await notices(staff)).some((t) => /Chrome on Windows/.test(t)))).toBe(true);
    await devSignIn(staff, "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537", true);
    await new Promise((r) => setTimeout(r, 500));
    expect((await notices(staff)).filter((t) => /Chrome on Windows/.test(t))).toHaveLength(1);
    await devSignIn(staff, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605 Version/17", true);
    expect(await eventually(async () => (await notices(staff)).some((t) => /New sign-in to Centra from Safari on Mac/.test(t)))).toBe(true);
    expect(await eventually(async () => (await notices(boss)).some((t) => /Safari on Mac/.test(t)))).toBe(true);
  });

  it("tells admins when someone's access changes", async () => {
    const r = await call("PUT", "/api/people", { as: boss, unit: "gileara", body: { email: staff, unitId: "gileara", role: "manager", teams: {} } });
    expect(r.status).toBe(200);
    expect((await notices(boss)).some((t) => /is now .*Manager.* on /i.test(t) || /is now/.test(t))).toBe(true);
    await call("POST", "/api/people/revoke", { as: boss, unit: "gileara", body: { email: staff, unitId: "gileara" } });
    expect((await notices(boss)).some((t) => /was removed from/.test(t))).toBe(true);
  });

  it("tells the company's admins when its bank details change", async () => {
    const r = await call("PUT", "/api/settings", { as: boss, unit: "gileara", body: { bankName: "Test Bank", bankAccountNumber: "0001112223" } });
    expect(r.status).toBe(200);
    const titles = await notices(boss);
    expect(titles.some((t) => /Bank or MoMo details were changed/.test(t))).toBe(true);
    // No account number in what is sent.
    expect(titles.join(" ")).not.toContain("0001112223");
  });

  it("tells them when a code is guessed wrong until it is spent", async () => {
    const other = "other.staff@gmail.com";
    await member(other, "gileara", "staff", { role: "staff" });
    const salt = crypto.randomUUID();
    await db.prepare("INSERT INTO login_codes (id, email_norm, salt, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), norm(other), salt, await sha(`${salt}:${norm(other)}:111111`), new Date().toISOString(), new Date(Date.now() + 600_000).toISOString())
      .run();
    for (let i = 0; i < 5; i++) await mf.dispatchFetch("http://localhost/auth/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: other, code: "000000", web: false }) });
    expect(await eventually(async () => (await notices(other)).some((t) => /Several wrong sign-in codes/.test(t)))).toBe(true);
    expect(await eventually(async () => (await notices(boss)).some((t) => /Several wrong sign-in codes/.test(t)))).toBe(true);
  });
});

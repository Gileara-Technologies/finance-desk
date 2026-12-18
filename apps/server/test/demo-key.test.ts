// A demo company (id starts with "demo-") borrows Gileara's Paystack key, and only when that is a test
// key. A live key is never lent, and an ordinary company never borrows anyone's.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const mfs: Miniflare[] = [];

async function setup(gilearaKey: string) {
  const mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-demo-key-${Date.now()}-${mfs.length}` },
    bindings: { DEV_AUTH: "1", PAYSTACK_SECRET_KEY_GILEARA: gilearaKey, APP_URL: "https://centra.example.test" },
  });
  mfs.push(mf);
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort())
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  await db.prepare("INSERT INTO entities (id, parent_id, kind, name, legal_name, prefix, sort, created_at) VALUES ('demo-payroll', 'afh', 'subsidiary', 'Demo Payroll', 'Demo Payroll Limited', 'DPR', 99, 'now')").run();
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES ('fin@gmail.com', 'fin@gmail.com', 'now')").run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES ('fin@gmail.com', 'demo-payroll', 'finance'), ('fin@gmail.com', 'fortitier', 'finance')").run();
  const token = ((await (await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "fin@gmail.com" }) })).json()) as { token: string }).token;
  const enabled = async (unit: string) => {
    const res = await mf.dispatchFetch("http://localhost/api/online-payments", { headers: { Authorization: `Bearer ${token}`, "X-Unit": unit } });
    return ((await res.json()) as { enabled: boolean }).enabled;
  };
  return { enabled };
}

afterAll(async () => {
  await Promise.all(mfs.map((m) => m.dispose()));
});

describe("the demo company's Paystack key", () => {
  it("borrows Gileara's test key, and an ordinary company does not", async () => {
    const t = await setup("sk_test_shared");
    expect(await t.enabled("demo-payroll")).toBe(true);
    expect(await t.enabled("fortitier")).toBe(false);
  }, 60_000);

  it("never borrows a live key", async () => {
    const t = await setup("sk_live_shared");
    expect(await t.enabled("demo-payroll")).toBe(false);
  }, 60_000);
});

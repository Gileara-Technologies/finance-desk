// Runs the built Worker (dist/worker.js) in Miniflare with a local D1, applies the
// migration, and drives it over HTTP. Google is replaced by a fake token endpoint.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_ID = "test-client.apps.googleusercontent.com";

function fakeIdToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "RS256" })}.${enc(claims)}.sig`;
}

function googleClaims(email: string, extra: Record<string, unknown> = {}) {
  return { iss: "https://accounts.google.com", aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true, sub: `sub-${email}`, ...extra };
}

let mf: Miniflare;
let devMf: Miniflare;
const BASE = "http://localhost";

async function makeMf(devAuth: boolean): Promise<Miniflare> {
  return new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-${devAuth ? "dev" : "prod"}-${Date.now()}` },
    bindings: {
      GOOGLE_CLIENT_ID: CLIENT_ID,
      GOOGLE_CLIENT_SECRET: "test-secret",
      GOOGLE_TOKEN_URL: "https://google.test/token",
      ...(devAuth ? { DEV_AUTH: "1" } : {}),
    },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname !== "google.test") return new Response("blocked", { status: 599 });
      const form = new URLSearchParams(await req.text());
      if (form.get("client_secret") !== "test-secret" || !form.get("code_verifier")) return new Response("{}", { status: 400 });
      const code = form.get("code") || "";
      // The test encodes the identity it wants in the code.
      const claims = JSON.parse(Buffer.from(code, "base64url").toString());
      return Response.json({ id_token: fakeIdToken(claims), access_token: "x" });
    },
  });
}

async function migrate(m: Miniflare) {
  const db = await m.getD1Database("DB");
  const sql = readFileSync(`${root}migrations/0001_init.sql`, "utf8")
    .split(/;\s*$/m)
    .map((s) => s.replace(/--.*$/gm, "").trim())
    .filter(Boolean);
  for (const statement of sql) await db.prepare(statement).run();
  await db.prepare("INSERT INTO approved_emails (email_norm, email, added_at) VALUES (?, ?, ?)").bind("rodneygileara@gmail.com", "rodney.gileara@gmail.com", "2026-11-27").run();
  await db.prepare("INSERT INTO approved_emails (email_norm, email, added_at) VALUES (?, ?, ?)").bind("juliangileara@gmail.com", "julian.gileara@gmail.com", "2026-11-27").run();
  await db
    .prepare("INSERT INTO settings (company, data, updated_at) VALUES ('gileara', ?, '2026-11-27')")
    .bind(JSON.stringify({ legalName: "EXAMPLE TECHNOLOGIES LTD", tin: "X0000000001", bankName: "Sample Bank", bankAccountNumber: "9990001112223", paymentTermsDays: 14, vatRegistered: false }))
    .run();
  return db;
}

async function call(m: Miniflare, method: string, path: string, opts: { token?: string; body?: unknown; origin?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.origin) headers.Origin = opts.origin;
  const res = await m.dispatchFetch(`${BASE}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, data, headers: res.headers };
}

async function googleSignIn(m: Miniflare, claims: Record<string, unknown>) {
  return call(m, "POST", "/auth/google", {
    body: { code: Buffer.from(JSON.stringify(claims)).toString("base64url"), codeVerifier: "v".repeat(43), redirectUri: "http://127.0.0.1:53682/callback", appVersion: "0.1.0" },
  });
}

const draftBody = (name: string, amount = "1000") => ({
  client: { name, address: "Osu, Accra", tin: "C001", email: "ada@example.com", phone: "" },
  lines: [{ id: "line-0001", description: "Digital Foundation, Starter — website build", quantity: "1", unitPrice: amount, unit: "each" }],
  discountRate: "0",
  withholdingAgent: false,
  supplyDate: "2026-11-12",
  supplyTime: "09:00",
  dueDate: "2026-11-26",
  paymentTermsDays: 14,
  notes: "",
});

let db: D1Database;
let token = "";

beforeAll(async () => {
  mf = await makeMf(false);
  db = (await migrate(mf)) as unknown as D1Database;
  devMf = await makeMf(true);
  await migrate(devMf);
  const signed = await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com"));
  token = signed.data.token;
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  await devMf?.dispose();
});

describe("access", () => {
  it("check 2: no session or a bad session gets 401 on every API route", async () => {
    for (const [method, path] of [
      ["GET", "/api/bootstrap"],
      ["GET", "/api/invoices"],
      ["POST", "/api/invoices"],
      ["GET", "/api/settings"],
      ["PUT", "/api/settings"],
      ["POST", "/api/invoices/x/issue"],
    ]) {
      expect((await call(mf, method, path)).status).toBe(401);
      expect((await call(mf, method, path, { token: "A".repeat(43) })).status).toBe(401);
    }
  });

  it("check 3: an approved Google account signs in and the sign-in is logged as allowed", async () => {
    const res = await googleSignIn(mf, googleClaims("Julian.Gileara@gmail.com"));
    expect(res.status).toBe(200);
    expect(res.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const me = await call(mf, "GET", "/auth/me", { token: res.data.token });
    expect(me.data.email).toBe("julian.gileara@gmail.com");
    const log = await db.prepare("SELECT email, result, app_version FROM sign_ins WHERE email = ? ORDER BY id DESC").bind("julian.gileara@gmail.com").first<any>();
    expect(log).toEqual({ email: "julian.gileara@gmail.com", result: "allowed", app_version: "0.1.0" });
    // Only a hash of the token is stored.
    const raw = await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").bind(res.data.token).first<any>();
    expect(raw.n).toBe(0);
  });

  it("check 4: an unlisted account in the approved format is refused and logged", async () => {
    const res = await googleSignIn(mf, googleClaims("stranger.gileara@gmail.com"));
    expect(res.status).toBe(403);
    expect(res.data.error).toBe("This Google account is not approved for Finance Desk");
    expect(res.data.token).toBeUndefined();
    const log = await db.prepare("SELECT result FROM sign_ins WHERE email = ?").bind("stranger.gileara@gmail.com").first<any>();
    expect(log.result).toBe("refused");
  });

  it("Gmail dots do not matter, but a different name does", async () => {
    expect((await googleSignIn(mf, googleClaims("rodneygileara@gmail.com"))).status).toBe(200);
    expect((await googleSignIn(mf, googleClaims("r.o.d.n.e.y.gileara@gmail.com"))).status).toBe(200);
    expect((await googleSignIn(mf, googleClaims("rodney.gileara2@gmail.com"))).status).toBe(403);
  });

  it("rejects tokens for another app, unverified emails, expired tokens, or other issuers", async () => {
    expect((await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com", { aud: "someone-else" }))).status).toBe(401);
    expect((await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com", { email_verified: false }))).status).toBe(401);
    expect((await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com", { exp: 1000 }))).status).toBe(401);
    expect((await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com", { iss: "https://evil.test" }))).status).toBe(401);
    const bad = await call(mf, "POST", "/auth/google", { body: { code: "x", codeVerifier: "y", redirectUri: "https://evil.test/cb" } });
    expect(bad.status).toBe(400);
  });

  it("removing an email from the list ends that person's sessions at once", async () => {
    const res = await googleSignIn(mf, googleClaims("julian.gileara@gmail.com"));
    await db.prepare("DELETE FROM approved_emails WHERE email_norm = 'juliangileara@gmail.com'").run();
    expect((await call(mf, "GET", "/api/bootstrap", { token: res.data.token })).status).toBe(401);
    await db.prepare("INSERT INTO approved_emails (email_norm, email, added_at) VALUES ('juliangileara@gmail.com', 'julian.gileara@gmail.com', '2026-11-27')").run();
  });

  it("sign-out deletes the session", async () => {
    const res = await googleSignIn(mf, googleClaims("rodney.gileara@gmail.com"));
    await call(mf, "POST", "/auth/signout", { token: res.data.token });
    expect((await call(mf, "GET", "/api/bootstrap", { token: res.data.token })).status).toBe(401);
  });

  it("the dev sign-in does not exist in production config", async () => {
    expect((await call(mf, "POST", "/auth/dev", { body: { email: "rodney.gileara@gmail.com" } })).status).toBe(404);
  });

  it("the dev sign-in works locally and still obeys the list", async () => {
    expect((await call(devMf, "POST", "/auth/dev", { body: { email: "rodney.gileara@gmail.com" } })).status).toBe(200);
    expect((await call(devMf, "POST", "/auth/dev", { body: { email: "stranger.gileara@gmail.com" } })).status).toBe(403);
  });

  it("CORS answers only the desktop app's origin", async () => {
    const ok = await call(mf, "GET", "/health", { origin: "http://tauri.localhost" });
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("http://tauri.localhost");
    const no = await call(mf, "GET", "/health", { origin: "https://evil.test" });
    expect(no.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("register", () => {
  it("check 5: an empty register lists no invoices", async () => {
    const boot = await call(mf, "GET", "/api/bootstrap", { token });
    expect(boot.status).toBe(200);
    expect(boot.data.invoices).toEqual([]);
    expect(boot.data.settings.legalName).toBe("EXAMPLE TECHNOLOGIES LTD");
    expect(boot.data.user.email).toBe("rodney.gileara@gmail.com");
  });

  it("checks 6–7: draft, preview totals, issue with a server number and frozen details", async () => {
    const created = await call(mf, "POST", "/api/invoices", { token });
    expect(created.status).toBe(201);
    const saved = await call(mf, "PUT", `/api/invoices/${created.data.id}`, { token, body: draftBody("Ada Retail", "275") });
    expect(saved.data.totals.gross).toBe("275.00");
    const year = new Date().getUTCFullYear();
    const issued = await call(mf, "POST", `/api/invoices/${created.data.id}/issue`, { token });
    expect(issued.status).toBe(200);
    expect(issued.data.number).toBe(`GIL-${year}-001`);
    expect(issued.data.status).toBe("issued");
    expect(issued.data.issuer.bankAccountNumber).toBe("9990001112223");
    expect(issued.data.issuedBy).toBe("rodney.gileara@gmail.com");
    expect(issued.data.totals.gross).toBe("275.00");
    // Turning VAT on later does not change the issued total.
    const settings = (await call(mf, "GET", "/api/settings", { token })).data;
    await call(mf, "PUT", "/api/settings", { token, body: { ...settings, vatRegistered: true } });
    const again = await call(mf, "GET", `/api/invoices/${created.data.id}`, { token });
    expect(again.data.totals.gross).toBe("275.00");
    const preview = await call(mf, "POST", "/api/quote", { token, body: draftBody("Kojo Shop", "275") });
    expect(preview.data.totals.gross).toBe("330.01");
    await call(mf, "PUT", "/api/settings", { token, body: { ...settings, vatRegistered: false } });
    // Issued invoices cannot be edited, re-issued or deleted.
    expect((await call(mf, "PUT", `/api/invoices/${created.data.id}`, { token, body: draftBody("Changed") })).status).toBe(409);
    expect((await call(mf, "POST", `/api/invoices/${created.data.id}/issue`, { token })).status).toBe(409);
    expect((await call(mf, "DELETE", `/api/invoices/${created.data.id}`, { token })).status).toBe(409);
  });

  it("an incomplete draft cannot be issued and uses no number", async () => {
    const before = (await call(mf, "GET", "/api/invoices", { token })).data.nextNumber;
    const empty = await call(mf, "POST", "/api/invoices", { token });
    expect((await call(mf, "POST", `/api/invoices/${empty.data.id}/issue`, { token })).status).toBe(400);
    expect((await call(mf, "GET", "/api/invoices", { token })).data.nextNumber).toBe(before);
  });

  it("check 8: 20 issues at once from two sessions get 20 distinct consecutive numbers", async () => {
    const other = (await googleSignIn(mf, googleClaims("julian.gileara@gmail.com"))).data.token;
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const d = await call(mf, "POST", "/api/invoices", { token });
      await call(mf, "PUT", `/api/invoices/${d.data.id}`, { token, body: draftBody(`Client ${i}`) });
      ids.push(d.data.id);
    }
    const before = Number((await call(mf, "GET", "/api/invoices", { token })).data.nextNumber.split("-")[2]);
    // Fire every issue at once, plus a duplicate attempt on each from the other session.
    const results = await Promise.all(
      ids.flatMap((id, i) => [
        call(mf, "POST", `/api/invoices/${id}/issue`, { token: i % 2 ? token : other }),
        call(mf, "POST", `/api/invoices/${id}/issue`, { token: i % 2 ? other : token }),
      ]),
    );
    const numbers = results.filter((r) => r.status === 200).map((r) => r.data.number as string);
    expect(numbers.length).toBe(20);
    expect(results.filter((r) => r.status === 409).length).toBe(20);
    const seqs = numbers.map((n) => Number(n.split("-")[2])).sort((a, b) => a - b);
    expect(new Set(seqs).size).toBe(20);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => before + i));
    const next = Number((await call(mf, "GET", "/api/invoices", { token })).data.nextNumber.split("-")[2]);
    expect(next).toBe(before + 20);
  });

  it("void keeps the number; the next issue does not reuse it", async () => {
    const d = await call(mf, "POST", "/api/invoices", { token });
    await call(mf, "PUT", `/api/invoices/${d.data.id}`, { token, body: draftBody("Void Me") });
    const issued = await call(mf, "POST", `/api/invoices/${d.data.id}/issue`, { token });
    const voided = await call(mf, "POST", `/api/invoices/${d.data.id}/void`, { token });
    expect(voided.data.status).toBe("void");
    expect(voided.data.number).toBe(issued.data.number);
    const e = await call(mf, "POST", "/api/invoices", { token });
    await call(mf, "PUT", `/api/invoices/${e.data.id}`, { token, body: draftBody("After") });
    const next = await call(mf, "POST", `/api/invoices/${e.data.id}/issue`, { token });
    expect(Number(next.data.number.split("-")[2])).toBe(Number(issued.data.number.split("-")[2]) + 1);
  });

  it("receipts and paid keep the amount payable", async () => {
    const d = await call(mf, "POST", "/api/invoices", { token });
    await call(mf, "PUT", `/api/invoices/${d.data.id}`, { token, body: draftBody("Pay Me") });
    await call(mf, "POST", `/api/invoices/${d.data.id}/issue`, { token });
    const r = await call(mf, "POST", `/api/invoices/${d.data.id}/receipt`, { token, body: { amountReceived: "400" } });
    expect(r.data.totals.gross).toBe("1000.00");
    expect(r.data.totals.balanceDue).toBe("600.00");
    expect((await call(mf, "POST", `/api/invoices/${d.data.id}/receipt`, { token, body: { amountReceived: "1001" } })).status).toBe(400);
    const paid = await call(mf, "POST", `/api/invoices/${d.data.id}/pay`, { token, body: { paidOn: "2026-11-27" } });
    expect(paid.data.status).toBe("paid");
    expect(paid.data.totals.balanceDue).toBe("0.00");
  });

  it("clients save, keep the withholding flag, and delete", async () => {
    const saved = await call(mf, "PUT", "/api/clients", { token, body: { name: "Ada Retail", tin: "C001", withholdingAgent: true } });
    expect(saved.data.clients.length).toBe(1);
    expect(saved.data.clients[0].withholdingAgent).toBe(true);
    const again = await call(mf, "PUT", "/api/clients", { token, body: { ...saved.data.clients[0], phone: "+233200000001" } });
    expect(again.data.clients.length).toBe(1);
    const gone = await call(mf, "DELETE", `/api/clients/${saved.data.saved}`, { token });
    expect(gone.data.clients.length).toBe(0);
  });

  it("year-to-date crosses GHS 2,000 for the withholding note", async () => {
    const preview = await call(mf, "POST", "/api/quote", {
      token,
      body: { id: "new", client: { name: "Client 0", tin: "C001" }, lines: [{ id: "line-0001", description: "Care", quantity: "1", unitPrice: "600" }], discountRate: "0" },
    });
    expect(Number(preview.data.yearToDate.prior)).toBeGreaterThan(0);
    expect(preview.data.yearToDate.over).toBe(true);
  });
});

describe("cleanup", () => {
  it("check 10: sign-ins older than 6 months go, a 5-month-old one stays", async () => {
    const now = new Date();
    const old = new Date(now);
    old.setUTCMonth(old.getUTCMonth() - 7);
    const recent = new Date(now);
    recent.setUTCMonth(recent.getUTCMonth() - 5);
    await db.prepare("INSERT INTO sign_ins (email, at, result) VALUES ('old@x.test', ?, 'allowed')").bind(old.toISOString()).run();
    await db.prepare("INSERT INTO sign_ins (email, at, result) VALUES ('recent@x.test', ?, 'allowed')").bind(recent.toISOString()).run();
    const worker = await mf.getWorker();
    await worker.scheduled({ cron: "17 3 * * *", scheduledTime: now });
    expect(await db.prepare("SELECT 1 FROM sign_ins WHERE email = 'old@x.test'").first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM sign_ins WHERE email = 'recent@x.test'").first()).not.toBeNull();
  });
});

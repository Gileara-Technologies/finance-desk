// Runs the built Worker (dist/worker.js) in Miniflare with a local D1, applies the
// migrations, and drives it over HTTP. Resend is replaced by a fake that records mail.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { DeleteClientAnswer, Invoice, InvoiceListing, InvoiceQuote, InvoicesBootstrap, SaveClientAnswer } from "@finance-desk/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const BASE = "http://localhost";

interface Mail {
  to: string[];
  subject: string;
  text: string;
  from: string;
}
const outbox: Mail[] = [];
let resendDown = false;

let mf: Miniflare;
let devMf: Miniflare;

async function makeMf(devAuth: boolean): Promise<Miniflare> {
  return new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-${devAuth ? "dev" : "prod"}-${Date.now()}` },
    bindings: {
      RESEND_API_KEY: "re_test",
      RESEND_API_URL: "https://resend.test/emails",
      MAIL_FROM: "Centra <no-reply@example.test>",
      ...(devAuth ? { DEV_AUTH: "1" } : {}),
      // These tests sign admins in by emailed code; the passkey rule has its own tests (security.test.ts).
      PASSKEY_REQUIRED: "0",
    },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.hostname !== "resend.test") return new Response("blocked", { status: 599 });
      if (req.headers.get("Authorization") !== "Bearer re_test") return new Response("{}", { status: 401 });
      if (resendDown) return new Response("{}", { status: 500 });
      outbox.push((await req.json()) as Mail);
      return Response.json({ id: "email-1" });
    },
  });
}

async function migrate(m: Miniflare) {
  const db = await m.getD1Database("DB");
  for (const file of readdirSync(`${root}migrations`).sort()) {
    const sql = readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean);
    for (const statement of sql) await db.prepare(statement).run();
  }
  for (const [norm, email, unit] of [
    ["rodneygileara@gmail.com", "rodney.gileara@gmail.com", "afh"],
    ["juliangileara@gmail.com", "julian.gileara@gmail.com", "gileara"],
    ["amosgileara@gmail.com", "amos.gileara@gmail.com", "gileara"],
  ]) {
    await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, '2026-11-27')").bind(norm, email).run();
    await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, 'admin')").bind(norm, unit).run();
  }
  await db.prepare("UPDATE entities SET legal_name = 'EXAMPLE TECHNOLOGIES LTD' WHERE id = 'gileara'").run();
  await db
    .prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, '2026-11-27')")
    .bind(JSON.stringify({ legalName: "EXAMPLE TECHNOLOGIES LTD", tin: "X0000000001", bankName: "Sample Bank", bankAccountNumber: "9990001112223", paymentTermsDays: 14, vatRegistered: false }))
    .run();
  return db;
}

async function call(m: Miniflare, method: string, path: string, opts: { token?: string; body?: unknown; origin?: string; unit?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (path.startsWith("/api/")) headers["X-Unit"] = opts.unit ?? "gileara-technologies";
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

function lastCodeFor(address: string): string {
  const mail = [...outbox].reverse().find((m) => m.to.includes(address));
  const m = mail && /code is (\d{6})/.exec(mail.text);
  if (!m) throw new Error(`no code mailed to ${address}`);
  return m[1];
}

/** Clears the per-address rate limit between tests by aging earlier codes. */
async function ageCodes() {
  await db.prepare("UPDATE login_codes SET created_at = '2000-01-01T00:00:00.000Z'").run();
}

async function signIn(m: Miniflare, email: string): Promise<string> {
  await ageCodes();
  const asked = await call(m, "POST", "/auth/code", { body: { email, appVersion: "0.1.0" } });
  if (asked.status !== 200) throw new Error(`code request failed ${asked.status} ${JSON.stringify(asked.data)}`);
  const res = await call(m, "POST", "/auth/verify", { body: { email, code: lastCodeFor(asked.data.to), appVersion: "0.1.0" } });
  if (res.status !== 200) throw new Error(`verify failed ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.token;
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
  token = await signIn(mf, "rodney.gileara@gmail.com");
}, 180_000);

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

  it("check 3: an approved email gets a code by mail, the code opens a session, and it is logged", async () => {
    await ageCodes();
    const before = outbox.length;
    const asked = await call(mf, "POST", "/auth/code", { body: { email: "Julian.Gileara@gmail.com", appVersion: "0.1.0" } });
    expect(asked.status).toBe(200);
    expect(asked.data.to).toBe("julian.gileara@gmail.com");
    expect(outbox.length).toBe(before + 1);
    const mail = outbox.at(-1)!;
    expect(mail.to).toEqual(["julian.gileara@gmail.com"]);
    expect(mail.from).toBe("Centra <no-reply@example.test>");
    const code = lastCodeFor("julian.gileara@gmail.com");
    // The code is not stored in plain text.
    expect(await db.prepare("SELECT COUNT(*) AS n FROM login_codes WHERE code_hash = ? OR salt = ?").bind(code, code).first<any>()).toEqual({ n: 0 });
    const res = await call(mf, "POST", "/auth/verify", { body: { email: "julian.gileara@gmail.com", code, appVersion: "0.1.0" } });
    expect(res.status).toBe(200);
    expect(res.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await call(mf, "GET", "/auth/me", { token: res.data.token })).data.email).toBe("julian.gileara@gmail.com");
    const log = await db.prepare("SELECT email, result, app_version FROM sign_ins WHERE email = ? ORDER BY id DESC").bind("julian.gileara@gmail.com").first<any>();
    expect(log).toEqual({ email: "julian.gileara@gmail.com", result: "allowed", app_version: "0.1.0" });
    // Only a hash of the session token is stored.
    expect((await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").bind(res.data.token).first<any>()).n).toBe(0);
    // A code works once.
    expect((await call(mf, "POST", "/auth/verify", { body: { email: "julian.gileara@gmail.com", code } })).status).toBe(401);
  });

  it("check 4: an unlisted email in the approved format is refused, sent nothing, and logged", async () => {
    const before = outbox.length;
    const res = await call(mf, "POST", "/auth/code", { body: { email: "stranger.gileara@gmail.com" } });
    expect(res.status).toBe(403);
    expect(res.data.error).toBe("This email is not approved for Centra");
    expect(outbox.length).toBe(before);
    expect((await db.prepare("SELECT result FROM sign_ins WHERE email = ?").bind("stranger.gileara@gmail.com").first<any>()).result).toBe("refused");
    expect((await call(mf, "POST", "/auth/verify", { body: { email: "stranger.gileara@gmail.com", code: "123456" } })).status).toBe(403);
  });

  it("check 4a: wrong codes are counted, five burn the code, and the lockout is logged", async () => {
    await ageCodes();
    await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } });
    const real = lastCodeFor("amos.gileara@gmail.com");
    const wrong = real === "000000" ? "111111" : "000000";
    const first = await call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code: wrong } });
    expect(first.status).toBe(401);
    expect(first.data.error).toMatch(/4 tries left/);
    // Parallel guesses share the limit.
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code: wrong } })));
    const after = await call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code: real } });
    expect(after.status).toBe(401);
    const attempts = await db.prepare("SELECT attempts FROM login_codes WHERE email_norm = 'amosgileara@gmail.com' ORDER BY created_at DESC").first<any>();
    expect(attempts.attempts).toBeLessThanOrEqual(5);
    expect((await db.prepare("SELECT result FROM sign_ins WHERE email = 'amos.gileara@gmail.com' ORDER BY id DESC").first<any>()).result).toBe("refused");
  });

  it("check 4a: codes expire after 10 minutes", async () => {
    await ageCodes();
    await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } });
    const code = lastCodeFor("amos.gileara@gmail.com");
    await db.prepare("UPDATE login_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE used_at IS NULL").run();
    const res = await call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code } });
    expect(res.status).toBe(401);
    expect(res.data.error).toMatch(/expired/);
  });

  it("check 4a: one code a minute, five an hour; a new code retires the old one", async () => {
    await ageCodes();
    expect((await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } })).status).toBe(200);
    const old = lastCodeFor("amos.gileara@gmail.com");
    expect((await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } })).status).toBe(429);
    // Pretend a minute passed; four more fit in the hour, the sixth does not.
    for (let i = 0; i < 4; i++) {
      await db.prepare("UPDATE login_codes SET created_at = ? WHERE email_norm = 'amosgileara@gmail.com' AND created_at > '2001-01-01'").bind(new Date(Date.now() - 120_000).toISOString()).run();
      expect((await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } })).status).toBe(200);
    }
    await db.prepare("UPDATE login_codes SET created_at = ? WHERE email_norm = 'amosgileara@gmail.com' AND created_at > '2001-01-01'").bind(new Date(Date.now() - 120_000).toISOString()).run();
    expect((await call(mf, "POST", "/auth/code", { body: { email: "amos.gileara@gmail.com" } })).status).toBe(429);
    const latest = lastCodeFor("amos.gileara@gmail.com");
    if (old !== latest) expect((await call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code: old } })).status).toBe(401);
    expect((await call(mf, "POST", "/auth/verify", { body: { email: "amos.gileara@gmail.com", code: latest } })).status).toBe(200);
  });

  it("if the email cannot be sent, no code is left behind", async () => {
    await ageCodes();
    resendDown = true;
    const res = await call(mf, "POST", "/auth/code", { body: { email: "julian.gileara@gmail.com" } });
    resendDown = false;
    expect(res.status).toBe(502);
    expect((await call(mf, "POST", "/auth/code", { body: { email: "julian.gileara@gmail.com" } })).status).toBe(200);
  });

  it("Gmail dots do not matter, but a different name does", async () => {
    await ageCodes();
    const asked = await call(mf, "POST", "/auth/code", { body: { email: "r.o.d.n.e.y.gileara@gmail.com" } });
    expect(asked.status).toBe(200);
    expect(asked.data.to).toBe("rodney.gileara@gmail.com");
    expect((await call(mf, "POST", "/auth/code", { body: { email: "rodney.gileara2@gmail.com" } })).status).toBe(403);
    expect((await call(mf, "POST", "/auth/code", { body: { email: "not an email" } })).status).toBe(400);
  });

  it("removing an email from the list ends that person's sessions at once", async () => {
    const t = await signIn(mf, "julian.gileara@gmail.com");
    await db.prepare("DELETE FROM memberships WHERE email_norm = 'juliangileara@gmail.com'").run();
    expect((await call(mf, "GET", "/api/bootstrap", { token: t })).status).toBe(401);
    await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES ('juliangileara@gmail.com', 'gileara', 'admin')").run();
  });

  it("sign-out deletes the session", async () => {
    const t = await signIn(mf, "rodney.gileara@gmail.com");
    await call(mf, "POST", "/auth/signout", { token: t });
    expect((await call(mf, "GET", "/api/bootstrap", { token: t })).status).toBe(401);
  });

  it("the dev sign-in does not exist in production config", async () => {
    expect((await call(mf, "POST", "/auth/dev", { body: { email: "rodney.gileara@gmail.com" } })).status).toBe(404);
  });

  it("the dev sign-in works locally and still obeys the list", async () => {
    expect((await call(devMf, "POST", "/auth/dev", { body: { email: "rodney.gileara@gmail.com" } })).status).toBe(200);
    expect((await call(devMf, "POST", "/auth/dev", { body: { email: "stranger.gileara@gmail.com" } })).status).toBe(403);
  });

  it("the front door checks a session in one database trip and says so in Server-Timing", async () => {
    const res = await call(mf, "GET", "/api/units", { token });
    expect(res.status).toBe(200);
    expect(res.headers.get("Server-Timing")).toMatch(/^db;desc="\d+ quer(y|ies) in 1 trip";dur=[\d.]+, app;dur=[\d.]+$/);
    // Static and database-free answers carry no timing.
    expect((await call(mf, "GET", "/health")).headers.get("Server-Timing")).toBeNull();
  });

  it("a session started before sessions kept the address still works, and is filled in", async () => {
    await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES ('kofigileara@gmail.com', 'kofi.gileara@gmail.com', '2026-12-04')").run();
    await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES ('kofigileara@gmail.com', 'gileara', 'viewer')").run();
    const t = await signIn(mf, "kofi.gileara@gmail.com");
    const stored = await db.prepare("SELECT token_hash, email_norm FROM sessions WHERE email = 'kofi.gileara@gmail.com'").first<{ token_hash: string; email_norm: string }>();
    expect(stored?.email_norm).toBe("kofigileara@gmail.com");
    await db.prepare("UPDATE sessions SET email_norm = NULL, last_seen_at = NULL WHERE token_hash = ?").bind(stored!.token_hash).run();
    const units = await call(mf, "GET", "/api/units", { token: t });
    expect(units.status).toBe(200);
    expect(JSON.stringify(units.data)).toContain("gileara");
    // Filled in (after the answer), so the next request takes the one-trip path.
    let after: { email_norm: string | null; last_seen_at: string | null } | null = null;
    for (let i = 0; i < 20 && !after?.email_norm; i++) {
      after = await db.prepare("SELECT email_norm, last_seen_at FROM sessions WHERE token_hash = ?").bind(stored!.token_hash).first();
      if (!after?.email_norm) await new Promise((r) => setTimeout(r, 50));
    }
    expect(after?.email_norm).toBe("kofigileara@gmail.com");
    expect(after?.last_seen_at).toBeTruthy();
    expect((await call(mf, "GET", "/api/units", { token: t })).headers.get("Server-Timing")).toContain("in 1 trip");
  });

  it("removing someone ends their session at once, on both paths", async () => {
    await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES ('esigileara@gmail.com', 'esi.gileara@gmail.com', '2026-12-04')").run();
    await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES ('esigileara@gmail.com', 'gileara', 'viewer')").run();
    const t = await signIn(mf, "esi.gileara@gmail.com");
    expect((await call(mf, "GET", "/api/units", { token: t })).status).toBe(200);
    await db.prepare("UPDATE users SET active = 0 WHERE email_norm = 'esigileara@gmail.com'").run();
    expect((await call(mf, "GET", "/api/units", { token: t })).status).toBe(401);
    await db.prepare("UPDATE sessions SET email_norm = NULL WHERE email = 'esi.gileara@gmail.com'").run();
    expect((await call(mf, "GET", "/api/units", { token: t })).status).toBe(401);
    // Back on the list but with no role anywhere: still refused.
    await db.prepare("UPDATE users SET active = 1 WHERE email_norm = 'esigileara@gmail.com'").run();
    await db.prepare("DELETE FROM memberships WHERE email_norm = 'esigileara@gmail.com'").run();
    expect((await call(mf, "GET", "/api/units", { token: t })).status).toBe(401);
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
    expect(InvoicesBootstrap.safeParse(boot.data).success).toBe(true);
  });

  it("checks 6–7: draft, preview totals, issue with a server number and frozen details", async () => {
    const created = await call(mf, "POST", "/api/invoices", { token });
    expect(created.status).toBe(201);
    const saved = await call(mf, "PUT", `/api/invoices/${created.data.id}`, { token, body: draftBody("Ada Retail", "275") });
    expect(saved.data.totals.gross).toBe("275.00");
    expect(Invoice.safeParse(created.data).success).toBe(true);
    expect(Invoice.safeParse(saved.data).success).toBe(true);
    const year = new Date().getUTCFullYear();
    const issued = await call(mf, "POST", `/api/invoices/${created.data.id}/issue`, { token });
    expect(issued.status).toBe(200);
    expect(issued.data.number).toBe(`GTC-${year}-001`);
    expect(issued.data.status).toBe("issued");
    expect(issued.data.issuer.bankAccountNumber).toBe("9990001112223");
    expect(issued.data.issuedBy).toBe("rodney.gileara@gmail.com");
    expect(issued.data.totals.gross).toBe("275.00");
    expect(Invoice.safeParse(issued.data).success).toBe(true);
    // Turning VAT on later does not change the issued total.
    const settings = (await call(mf, "GET", "/api/settings", { token })).data;
    await call(mf, "PUT", "/api/settings", { token, unit: "gileara", body: { ...settings, vatRegistered: true } });
    const again = await call(mf, "GET", `/api/invoices/${created.data.id}`, { token });
    expect(again.data.totals.gross).toBe("275.00");
    const preview = await call(mf, "POST", "/api/quote", { token, body: draftBody("Kojo Shop", "275") });
    expect(preview.data.totals.gross).toBe("330.01");
    expect(InvoiceQuote.safeParse(preview.data).success).toBe(true);
    expect(InvoiceListing.safeParse((await call(mf, "GET", "/api/invoices", { token })).data).success).toBe(true);
    await call(mf, "PUT", "/api/settings", { token, unit: "gileara", body: { ...settings, vatRegistered: false } });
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
    const other = await signIn(mf, "julian.gileara@gmail.com");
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

  it("without the R2 bucket, file uploads say storage is not set up and lists still answer", async () => {
    const d = await call(mf, "POST", "/api/invoices", { token });
    const up = await call(mf, "POST", `/api/attachments?kind=invoice&record=${d.data.id}&name=quote.pdf`, { token, body: "%PDF-1.7" });
    expect(up.status).toBe(503);
    expect(up.data.error).toMatch(/File storage is not set up/);
    const list = await call(mf, "GET", `/api/attachments?kind=invoice&record=${d.data.id}`, { token });
    expect(list.data).toMatchObject({ attachments: [], storage: false });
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
    expect(SaveClientAnswer.safeParse(saved.data).success).toBe(true);
    const again = await call(mf, "PUT", "/api/clients", { token, body: { ...saved.data.clients[0], phone: "+233200000001" } });
    expect(again.data.clients.length).toBe(1);
    const gone = await call(mf, "DELETE", `/api/clients/${saved.data.saved}`, { token });
    expect(gone.data.clients.length).toBe(0);
    expect(DeleteClientAnswer.safeParse(gone.data).success).toBe(true);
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

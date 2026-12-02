// v0.13: sessions, comments, emailing invoices and reminders, staff advances, cash forecast,
// fixed assets, projects, and the audit pack. Resend is a fake that records what was sent.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crc32, makeZip } from "../src/zip";

const root = fileURLToPath(new URL("..", import.meta.url));
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const outbox: any[] = [];
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const approver = "mark.approver@gmail.com";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const lastMonth = (() => {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();

async function call(method: string, path: string, opts: { as?: string; unit?: string; body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = opts.token || (opts.as ? tokens[opts.as] : "");
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.unit) headers["X-Unit"] = opts.unit;
  const res = await mf.dispatchFetch(`http://localhost${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const buf = new Uint8Array(await res.arrayBuffer());
  let data: any = buf;
  try {
    data = JSON.parse(new TextDecoder().decode(buf));
  } catch {
    /* binary */
  }
  return { status: res.status, data, headers: res.headers };
}

async function signIn(email: string, agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0") {
  const res = await mf.dispatchFetch("http://localhost/auth/dev", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": agent }, body: JSON.stringify({ email }) });
  return ((await res.json()) as any).token as string;
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  // Approvals are signed: every test person has a saved signature.
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, TEST_SIGNATURE).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  tokens[email] = await signIn(email);
}

async function issue(client: string, amount: string, due = today, email = "accounts@client.example") {
  const d = await call("POST", "/api/invoices", { as: fin, unit });
  await call("PUT", `/api/invoices/${d.data.id}`, {
    as: fin,
    unit,
    body: { client: { name: client, address: "Accra", tin: "X0000000077", email }, lines: [{ id: "line-0001", description: "Work", quantity: "1", unitPrice: amount, unit: "each" }], discountRate: "0", supplyDate: today, supplyTime: "09:00", dueDate: due, paymentTermsDays: 14 },
  });
  return (await call("POST", `/api/invoices/${d.data.id}/issue`, { as: fin, unit })).data;
}

async function paidExpense(types: string[], amount = "400", extra: Record<string, unknown> = {}) {
  const r = await call("POST", "/api/expenses", { as: staff, unit });
  await call("PUT", `/api/expenses/${r.data.id}`, { as: staff, unit, body: { types, department: "Marketing", requester: "Amos", payee: "Kofi Mensah", dateRequired: today, reason: "Trip", items: [{ description: "Field trip", qty: "1", unit: amount }], ...extra } });
  await call("POST", `/api/expenses/${r.data.id}/submit`, { as: staff, unit });
  await call("POST", `/api/expenses/${r.data.id}/act`, { as: approver, unit, body: { action: "endorse", decision: "Ok" } });
  await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "verify", decision: "Ok" } });
  await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "authorise", decision: "Ok", approvedAmount: amount } });
  return (await call("POST", `/api/expenses/${r.data.id}/act`, { as: fin, unit, body: { action: "pay", payment: { recipient: "Kofi Mensah", method: "MoMo", date: today, amount } } })).data;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-r13-${Date.now()}` },
    bindings: { DEV_AUTH: "1", RESEND_API_KEY: "re_test", RESEND_API_URL: "https://resend.test/emails", MAIL_FROM: "Centra <no-reply@example.test>", APP_URL: "https://centra.example.test" },
    outboundService: async (req) => {
      if (new URL(req.url).hostname !== "resend.test") return new Response("blocked", { status: 599 });
      outbox.push(await req.json());
      return Response.json({ id: "email-1" });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8")
      .split(/;\s*$/m)
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean))
      await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO settings (entity_id, data, updated_at) VALUES ('gileara', ?, 'now')").bind(JSON.stringify({ tin: "X0000000001", vatRegistered: false, email: "accounts@gileara.example", bankName: "Sample Bank", bankAccountName: "EXAMPLE", bankAccountNumber: "000111" })).run();
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person(staff, unit, "staff");
  await person(approver, unit, "approver");
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("zip", () => {
  it("writes a ZIP that starts and ends with the right signatures and the right CRC", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const z = makeZip([{ name: "a.txt", data: "hello" }]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint32(14, true)).toBe(crc32(new TextEncoder().encode("hello")));
  });
});

describe("sessions", () => {
  it("lists my sessions with the device, ends one or all others, and lets an admin sign someone out", async () => {
    const second = await signIn(staff, "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1");
    const list = await call("GET", "/api/sessions", { as: staff });
    expect(list.data.sessions.length).toBe(2);
    expect(list.data.sessions.filter((s: any) => s.current)).toHaveLength(1);
    expect(list.data.sessions.map((s: any) => s.device)).toContain("Centra desktop app");
    const other = list.data.sessions.find((s: any) => !s.current);
    expect((await call("POST", `/api/sessions/${other.id}/end`, { as: staff })).data.ended).toBe(1);
    expect((await call("GET", "/api/sessions", { token: second })).status).toBe(401);
    await signIn(staff);
    expect((await call("POST", "/api/sessions/others/end", { as: staff })).data.ended).toBe(1);
    // Someone else's sessions are not mine to end, and only admins see them.
    expect((await call("POST", `/api/sessions/${other.id}/end`, { as: approver })).status).toBe(404);
    expect((await call("GET", `/api/people/sessions?email=${staff}`, { as: approver })).status).toBe(404);
    const theirs = await call("GET", `/api/people/sessions?email=${staff}`, { as: boss });
    expect(theirs.data.sessions).toHaveLength(1);
    expect((await call("POST", "/api/people/sessions/end", { as: boss, body: { email: staff } })).data.ended).toBe(1);
    expect((await call("GET", "/api/sessions", { as: staff })).status).toBe(401);
    tokens[staff] = await signIn(staff);
  });
});

describe("comments", () => {
  it("adds comments, notifies the people mentioned and the requester, and only the author removes one", async () => {
    const r = await call("POST", "/api/expenses", { as: staff, unit });
    expect((await call("POST", `/api/comments?kind=expense&record=${r.data.id}`, { as: approver, unit, body: { body: "Who is this for?", mentions: ["stranger@gmail.com"] } })).status).toBe(400);
    const c = await call("POST", `/api/comments?kind=expense&record=${r.data.id}`, { as: approver, unit, body: { body: "@Finance can we pay this week?", mentions: [fin] } });
    expect(c.status).toBe(201);
    expect(c.data).toMatchObject({ author: approver, mentions: [fin] });
    const finNotes = (await call("GET", "/api/notifications", { as: fin })).data.notifications.map((n: any) => n.title);
    expect(finNotes.some((t: string) => /mentioned you on a draft expenditure request/.test(t))).toBe(true);
    const staffNotes = (await call("GET", "/api/notifications", { as: staff })).data.notifications.map((n: any) => n.title);
    expect(staffNotes.some((t: string) => /commented on/.test(t))).toBe(true);
    expect(JSON.stringify(staffNotes)).not.toMatch(/pay this week/);
    expect((await call("POST", `/api/comments/${c.data.id}/remove`, { as: fin, unit })).status).toBe(403);
    await call("POST", `/api/comments/${c.data.id}/remove`, { as: approver, unit });
    const list = (await call("GET", `/api/comments?kind=expense&record=${r.data.id}`, { as: staff, unit })).data.comments;
    expect(list[0]).toMatchObject({ removed: true, body: "" });
    expect((await call("GET", `/api/comments?kind=expense&record=${r.data.id}`, { as: staff, unit: "gileara-technologies" })).status).toBe(404);
  });
});

describe("emailing clients", () => {
  it("emails an invoice with its PDF, replies to the company, and records when it is opened", async () => {
    const inv = await issue("Mail Client", "1000");
    const preview = await call("GET", `/api/invoices/${inv.id}/email?kind=invoice`, { as: fin, unit });
    expect(preview.data.draft).toMatchObject({ to: "accounts@client.example", replyTo: "accounts@gileara.example" });
    expect(preview.data.draft.text).toContain(`invoice ${inv.number}`);
    expect((await call("POST", `/api/invoices/${inv.id}/email`, { as: fin, unit, body: { kind: "invoice", to: "accounts@client.example" } })).data.error).toMatch(/Attach the invoice PDF/);
    expect((await call("POST", `/api/invoices/${inv.id}/email`, { as: fin, unit, body: { kind: "invoice", to: "a@b.example", pdf: btoa("MZ not a pdf") } })).status).toBe(400);
    expect((await call("POST", `/api/invoices/${inv.id}/email`, { as: staff, unit, body: {} })).status).toBe(403);
    const pdf = btoa("%PDF-1.7\n%%EOF\n");
    const sent = await call("POST", `/api/invoices/${inv.id}/email`, { as: fin, unit, body: { kind: "invoice", to: "accounts@client.example", note: "Thank you for your business.", pdf, fileName: `${inv.number}.pdf` } });
    expect(sent.status).toBe(201);
    const mail = outbox[outbox.length - 1];
    expect(mail).toMatchObject({ to: ["accounts@client.example"], reply_to: "accounts@gileara.example", subject: `Invoice ${inv.number} from Gileara Marketing` });
    expect(mail.attachments[0]).toMatchObject({ filename: `${inv.number}.pdf`, content: pdf });
    expect(mail.text).toContain("Thank you for your business.");
    const token = /\/o\/([0-9a-f]{36})\.gif/.exec(mail.html)![1];
    const px = await mf.dispatchFetch(`http://localhost/o/${token}.gif`);
    expect(px.headers.get("Content-Type")).toBe("image/gif");
    expect((await mf.dispatchFetch("http://localhost/o/ffffffffffffffffffffffffffffffffffff.gif")).status).toBe(200);
    const history = (await call("GET", `/api/invoices/${inv.id}/email`, { as: fin, unit })).data.emails;
    expect(history[0].openedAt).toBeTruthy();
    expect(history[0].opens).toBe(1);
  });

  it("lists overdue invoices to chase and sends a reminder with what is still owed", async () => {
    const late = await issue("Late Client", "500", "2020-01-31");
    await call("POST", `/api/invoices/${late.id}/payments`, { as: fin, unit, body: { amount: "100", receivedOn: today, method: "bank" } });
    const list = (await call("GET", "/api/reminders", { as: fin, unit })).data.invoices;
    const row = list.find((x: any) => x.id === late.id);
    expect(row).toMatchObject({ client: "Late Client", balance: "400.00", lastSentAt: null });
    expect(row.daysLate).toBeGreaterThan(30);
    await call("POST", `/api/invoices/${late.id}/email`, { as: fin, unit, body: { kind: "reminder", to: "accounts@client.example" } });
    const mail = outbox[outbox.length - 1];
    expect(mail.subject).toMatch(/^Reminder: invoice/);
    expect(mail.text).toMatch(/GHS 400\.00 is still outstanding/);
    expect(mail.attachments).toBeUndefined();
    expect((await call("GET", "/api/reminders", { as: fin, unit })).data.invoices.find((x: any) => x.id === late.id).lastSentAt).toBeTruthy();
  });
});

describe("staff advances", () => {
  it("tracks an advance until it is retired, and posts the retirement to the books", async () => {
    const adv = await paidExpense(["advance"], "500");
    expect(adv.advanceOutstanding).toBe("500.00");
    const over = await call("POST", `/api/expenses/${adv.id}/act`, { as: fin, unit, body: { action: "retire", retirement: { spent: "450", returned: "100", date: today } } });
    expect(over.data.error).toMatch(/more than the 500.00/);
    expect((await call("POST", `/api/expenses/${adv.id}/act`, { as: staff, unit, body: { action: "retire", retirement: { spent: "1", date: today } } })).status).toBe(403);
    const part = await call("POST", `/api/expenses/${adv.id}/act`, { as: fin, unit, body: { action: "retire", retirement: { spent: "350", returned: "50", date: today, note: "Fuel" } } });
    expect(part.data.advanceOutstanding).toBe("100.00");
    const reg = (await call("GET", "/api/advances", { as: fin, unit })).data;
    expect(reg).toMatchObject({ outstanding: "100.00", open: 1 });
    const tb = (await call("GET", `/api/books/trial-balance?to=${today}`, { as: fin, unit })).data;
    expect(tb.rows.find((r: any) => r.code === "1400")).toMatchObject({ debit: "100.00" });
    expect(tb.balanced).toBe(true);
    const notAdvance = await paidExpense(["operational"], "50");
    expect((await call("POST", `/api/expenses/${notAdvance.id}/act`, { as: fin, unit, body: { action: "retire", retirement: { spent: "50", date: today } } })).status).toBe(409);
  });
});

describe("cash forecast", () => {
  it("starts from cash in the books and adds what clients owe and what is authorised, week by week", async () => {
    const d = (await call("GET", "/api/cash", { as: fin, unit })).data;
    expect(d.weeks).toHaveLength(13);
    const sum = (k: string) => d.weeks.reduce((s: number, w: any) => s + Number(w[k]), 0);
    expect(Number(d.weeks[12].closing)).toBeCloseTo(Number(d.opening) + sum("inflow") - sum("outflow") - sum("tax"), 2);
    expect(Number(d.overdueIncluded)).toBeGreaterThan(0);
    expect(Number(d.weeks[0].inflow)).toBeGreaterThanOrEqual(Number(d.overdueIncluded));
    expect((await call("GET", "/api/cash", { as: staff, unit })).status).toBe(403);
    const group = (await call("GET", "/api/cash?scope=group", { as: fin, unit })).data;
    expect(group.position.length).toBeGreaterThan(1);
  });
});

describe("fixed assets", () => {
  it("capitalises an asset, charges each month once, refuses reversing its journals, and disposes of it", async () => {
    const acquired = `${lastMonth.slice(0, 4)}-${lastMonth.slice(5)}-01`;
    const before = new Date(`${acquired}T00:00:00Z`);
    before.setUTCMonth(before.getUTCMonth() - 1);
    const made = await call("POST", "/api/books/assets", { as: fin, unit, body: { name: "Laptop", acquiredOn: before.toISOString().slice(0, 10), cost: "3600", residual: "0", lifeMonths: "36", source: "cash" } });
    expect(made.status).toBe(201);
    const run = await call("POST", "/api/books/assets/depreciate", { as: fin, unit, body: { month: lastMonth } });
    expect(run.data).toMatchObject({ total: "100.00", assets: 1 });
    expect((await call("POST", "/api/books/assets/depreciate", { as: fin, unit, body: { month: lastMonth } })).status).toBe(409);
    const list = (await call("GET", "/api/books/assets", { as: fin, unit })).data;
    expect(list.assets[0]).toMatchObject({ depreciation: "100.00", bookValue: "3500.00" });
    const journals = (await call("GET", "/api/books/journals", { as: fin, unit })).data.journals;
    const dep = journals.find((j: any) => j.memo.startsWith("Depreciation for"));
    expect((await call("POST", `/api/books/journals/${dep.id}/reverse`, { as: fin, unit, body: { date: today } })).status).toBe(409);
    const gone = await call("POST", `/api/books/assets/${list.assets[0].id}/dispose`, { as: fin, unit, body: { date: today, proceeds: "3000" } });
    expect(gone.data).toMatchObject({ loss: "500.00", gain: "0.00" });
    const tb = (await call("GET", `/api/books/trial-balance?to=${today}`, { as: fin, unit })).data;
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r: any) => r.code === "1500")).toMatchObject({ debit: "0.00", credit: "0.00" });
  });
});

describe("projects and cost centres", () => {
  it("adds them on the company, counts tagged invoices and named requests, and shows the margin", async () => {
    expect((await call("POST", "/api/projects", { as: staff, unit, body: { code: "P1", name: "X" } })).status).toBe(403);
    const p = await call("POST", "/api/projects", { as: fin, unit, body: { code: "prj osu", name: "Osu fit-out", kind: "project", budget: "2,000" } });
    expect(p.data).toMatchObject({ code: "PRJ-OSU", budget: "2000.00" });
    expect((await call("POST", "/api/projects", { as: fin, unit, body: { code: "PRJ-OSU", name: "Again" } })).status).toBe(409);
    const inv = await issue("Fit-out Client", "1500");
    await call("PUT", `/api/invoices/${inv.id}/project`, { as: staff, unit, body: { projectId: p.data.id } });
    expect((await call("GET", `/api/invoices/${inv.id}/project`, { as: staff, unit })).data.projectId).toBe(p.data.id);
    await paidExpense(["operational"], "600", { project: "prj-osu" });
    const seen = (await call("GET", "/api/projects", { as: fin, unit: "gileara-technologies" })).data.projects.find((x: any) => x.code === "PRJ-OSU");
    expect(seen).toMatchObject({ income: "1500.00", spent: "600.00", margin: "900.00", left: "1400.00", invoices: 1, requests: 1 });
  });
});

describe("audit pack", () => {
  it("downloads one ZIP of the period's records with a readme", async () => {
    const res = await call("GET", `/api/books/audit-pack?from=${today.slice(0, 4)}-01-01&to=${today}`, { as: fin, unit });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    const bytes = res.data as Uint8Array;
    expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)).toBe(0x04034b50);
    const text = new TextDecoder().decode(bytes);
    for (const name of ["README.txt", "invoices.csv", "payments-received.csv", "expenditure.csv", "approval-trail.csv", "journals.csv", "trial-balance.csv", "general-ledger.csv", "bank-statement-lines.csv", "files-on-records.csv", "activity-log.csv"]) expect(text).toContain(name);
    expect(text).toContain("Mail Client");
    expect((await call("GET", "/api/books/audit-pack", { as: approver, unit })).status).toBe(403);
  });
});

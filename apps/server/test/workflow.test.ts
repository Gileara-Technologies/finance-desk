// The agreed ways of working: line manager first, then the Company MD when oversight is needed or
// the cost centre would go over budget; standard cost centres; copies on invoice emails; live changes.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { ExpenseAfterAct, ExpenseList, ExpenseRequest, Tracker } from "@finance-desk/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIGNATURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
const unit = "gileara-marketing";
const fin = "group.finance@gmail.com";
const boss = "boss.afh@gmail.com";
const staff = "mark.staff@gmail.com";
const manager = "mark.manager@gmail.com";
const other = "mark.approver@gmail.com";
const md = "gileara.md@gmail.com";
const sentMail: { to: string[]; cc?: string[] }[] = [];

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
    /* text */
  }
  return { status: res.status, data };
}

async function person(email: string, entity: string, role: string) {
  const norm = email.replace(/\./g, "").replace("@gmailcom", "@gmail.com");
  await db.prepare("INSERT INTO users (email_norm, email, created_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, email).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?)").bind(norm, entity, role).run();
  await db.prepare("INSERT INTO user_signatures (email_norm, data, updated_at) VALUES (?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm, SIGNATURE).run();
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

/** A submitted request for `amount`, naming `lineManager`, on cost centre `centre`. */
async function submitted(amount = "200", lineManager = manager, centre = "") {
  const made = (await call("POST", "/api/expenses", { as: staff, unit })).data;
  const saved = await call("PUT", `/api/expenses/${made.id}`, {
    as: staff,
    unit,
    body: { types: ["operational"], department: "Marketing", requester: "Mark, Lead", lineManager: "Mark Manager", lineManagerEmail: lineManager, project: centre, payee: "Print Shop", dateRequired: "2026-12-20", reason: "Flyers", documents: "pending", items: [{ description: "Flyers", qty: "1", unit: amount }] },
  });
  expect(saved.status).toBe(200);
  const sent = await call("POST", `/api/expenses/${made.id}/submit`, { as: staff, unit });
  return sent;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}dist/worker.js`,
    compatibilityDate: "2025-11-01",
    d1Databases: { DB: `db-workflow-${Date.now()}` },
    r2Buckets: ["FILES"],
    bindings: { DEV_AUTH: "1", RESEND_API_KEY: "re_test", RESEND_API_URL: "https://resend.test/emails", MAIL_FROM: "Centra <no-reply@example.test>", APP_URL: "https://centra.example.test" },
    outboundService: async (req) => {
      if (new URL(req.url).hostname === "resend.test") {
        sentMail.push((await req.json()) as { to: string[]; cc?: string[] });
        return Response.json({ id: "email-1" });
      }
      return new Response("blocked", { status: 599 });
    },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(fin, "afh", "finance");
  await person(boss, "afh", "admin");
  await person(staff, unit, "staff");
  await person(manager, unit, "staff");
  await person(other, unit, "approver");
  await person(md, "gileara", "approver");
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("expenditure route", () => {
  it("the named line manager approves, not just anyone with the approver role", async () => {
    const sent = await submitted();
    expect(sent.data.status).toBe("endorsement");
    const byOther = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: other, unit, body: { action: "endorse", decision: "Ok" } });
    expect(byOther.status).toBe(403);
    expect(byOther.data.error).toMatch(/line manager named/);
    // A line manager with only the staff role can still approve their report's request.
    const ok = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: manager, unit, body: { action: "endorse", decision: "Ok" } });
    expect(ok.status).toBe(200);
    expect(ok.data.status).toBe("verification");
  });

  it("answers in the shapes the new Expenditure page reads", async () => {
    const made = await call("POST", "/api/expenses", { as: staff, unit });
    expect(made.status).toBe(201);
    expect(ExpenseRequest.safeParse(made.data).success).toBe(true);
    const sent = await submitted();
    expect(ExpenseRequest.safeParse(sent.data).success).toBe(true);
    const list = await call("GET", "/api/expenses", { as: staff, unit });
    expect(ExpenseList.safeParse(list.data).success).toBe(true);
    expect(list.data.requests.some((r: { id: string }) => r.id === sent.data.id)).toBe(true);
    const one = await call("GET", `/api/expenses/${sent.data.id}`, { as: manager, unit });
    expect(ExpenseRequest.safeParse(one.data).success).toBe(true);
    // A step the page does not know is refused in the contract's words, before the book sees it.
    const odd = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: manager, unit, body: { action: "shred" } });
    expect(odd.status).toBe(400);
    // A draft can be duplicated and deleted; a viewer cannot write.
    const copy = await call("POST", `/api/expenses/${sent.data.id}/duplicate`, { as: staff, unit });
    expect(copy.status).toBe(201);
    expect((await call("DELETE", `/api/expenses/${copy.data.id}`, { as: staff, unit })).data.deleted).toBe(copy.data.id);
  });

  it("the line manager sends it for oversight, which only the Company MD gives", async () => {
    await call("PUT", "/api/settings", { as: fin, unit: "gileara", body: { legalName: "EXAMPLE GROUP CO LTD", mdEmail: md } });
    expect((await call("GET", "/api/settings", { as: fin, unit })).data.mdEmail).toBe(md);
    const sent = await submitted();
    const endorsed = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: manager, unit, body: { action: "endorse", decision: "Needs MD", opsRequired: true } });
    expect(endorsed.data.status).toBe("ops");
    expect((await call("POST", `/api/expenses/${sent.data.id}/act`, { as: other, unit, body: { action: "review", decision: "Ok" } })).status).toBe(403);
    const reviewed = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: md, unit, body: { action: "review", decision: "Approved" } });
    expect(reviewed.status).toBe(200);
    expect(reviewed.data.status).toBe("verification");
    expect(ExpenseAfterAct.safeParse(reviewed.data).success).toBe(true);
  });

  it("the tracker shows the line manager and the MD their own step", async () => {
    const sent = await submitted();
    const answer = (await call("GET", "/api/tracker", { as: manager })).data;
    // The new Tracker page reads this answer through its contract.
    expect(Tracker.safeParse(answer).success).toBe(true);
    const mine = answer.items.find((i: any) => i.id === sent.data.id);
    expect(mine).toMatchObject({ actionable: true, nextStep: "Line manager's approval" });
    const notMine = (await call("GET", "/api/tracker", { as: other })).data.items.find((i: any) => i.id === sent.data.id);
    expect(notMine.actionable).toBe(false);
  });

  it("a request cannot name its own requester, or someone outside Centra, as line manager", async () => {
    const self = await submitted("100", staff);
    expect(self.status).toBe(400);
    expect(self.data.error).toMatch(/other than yourself/);
    const stranger = await submitted("100", "nobody.here@gmail.com");
    expect(stranger.data.error).toMatch(/uses Centra/);
  });
});

describe("cost centres", () => {
  it("sets up the standard cost centres once, with departments and components", async () => {
    const first = await call("POST", "/api/projects/standard", { as: fin, unit });
    expect(first.status).toBe(200);
    const codes = first.data.projects.map((p: any) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["GIL-FIN", "GIL-HR", "GIL-LEG", "GIL-PRC", "GIL-IT", "GIL-MKT"]));
    expect(first.data.projects.find((p: any) => p.code === "GIL-MKT")).toMatchObject({ category: "component", unitId: "gileara-marketing" });
    expect(first.data.projects.find((p: any) => p.code === "GIL-FIN").category).toBe("department");
    const again = await call("POST", "/api/projects/standard", { as: fin, unit });
    expect(again.data.made).toBe(0);
    expect((await call("POST", "/api/projects/standard", { as: staff, unit })).status).toBe(403);
  });

  it("a project sits under a department or component", async () => {
    const list = (await call("GET", "/api/projects", { as: fin, unit })).data.projects;
    const mkt = list.find((p: any) => p.code === "GIL-MKT");
    const proj = await call("POST", "/api/projects", { as: fin, unit, body: { code: "GIL-MKT-P001", name: "Osu launch", category: "project", parentId: mkt.id, budget: "5000" } });
    expect(proj.status).toBe(201);
    expect(proj.data).toMatchObject({ category: "project", parentId: mkt.id });
    const bad = await call("POST", "/api/projects", { as: fin, unit, body: { code: "GIL-X-P2", name: "Under a project", category: "project", parentId: proj.data.id } });
    expect(bad.status).toBe(400);
  });

  it("over its cost centre's budget, a request goes to the MD even if the line manager did not ask", async () => {
    const list = (await call("GET", "/api/projects", { as: fin, unit })).data.projects;
    const fin2 = list.find((p: any) => p.code === "GIL-FIN");
    await call("PUT", `/api/projects/${fin2.id}`, { as: fin, unit, body: { code: "GIL-FIN", name: "Finance and accounts", category: "department", budget: "300" } });
    const sent = await submitted("500", manager, "GIL-FIN");
    expect(sent.data.costCentre.over).toBe(true);
    expect(sent.data.costCentre.message).toMatch(/Company MD must approve/);
    const endorsed = await call("POST", `/api/expenses/${sent.data.id}/act`, { as: manager, unit, body: { action: "endorse", decision: "Ok" } });
    expect(endorsed.data.status).toBe("ops");
    const within = await submitted("100", manager, "GIL-FIN");
    expect(within.data.costCentre.over).toBe(false);
  });
});

describe("invoice emails", () => {
  it("copies people in, checks each address, and keeps who was copied", async () => {
    const d = (await call("POST", "/api/invoices", { as: fin, unit })).data;
    await call("PUT", `/api/invoices/${d.id}`, { as: fin, unit, body: { client: { name: "Copy Client", email: "client@example.com" }, lines: [{ id: "l1", description: "Work", quantity: "1", unitPrice: "100", unit: "each" }], discountRate: "0", supplyDate: "2026-12-01", supplyTime: "09:00", dueDate: "2026-12-15", paymentTermsDays: 14 } });
    await call("POST", `/api/invoices/${d.id}/issue`, { as: fin, unit });
    const bad = await call("POST", `/api/invoices/${d.id}/email`, { as: fin, unit, body: { kind: "invoice", to: "client@example.com", cc: "boss@example.com, not-an-email", pdf: Buffer.from("%PDF-1.4 test").toString("base64"), fileName: "invoice.pdf" } });
    expect(bad.status).toBe(400);
    const ok = await call("POST", `/api/invoices/${d.id}/email`, { as: fin, unit, body: { kind: "invoice", to: "client@example.com", cc: "boss@example.com; accounts@example.com client@example.com", pdf: Buffer.from("%PDF-1.4 test").toString("base64"), fileName: "invoice.pdf" } });
    expect(ok.data.error ?? "").toBe("");
    expect(ok.status).toBe(201);
    expect(ok.data.cc).toEqual(["boss@example.com", "accounts@example.com"]);
    expect(sentMail.at(-1)!.cc).toEqual(["boss@example.com", "accounts@example.com"]);
  });
});

describe("live changes", () => {
  it("lists what changed since a moment, in the units this person can see", async () => {
    const since = new Date(Date.now() - 1000).toISOString();
    await submitted();
    const changes = await call("GET", `/api/changes?since=${encodeURIComponent(since)}`, { as: manager });
    expect(changes.data.changes.some((c: any) => c.kind === "expense" && c.action === "submit")).toBe(true);
    expect(changes.data.now > since).toBe(true);
    expect((await call("GET", "/api/changes?since=nonsense", { as: manager })).data.changes).toEqual([]);
  });
});

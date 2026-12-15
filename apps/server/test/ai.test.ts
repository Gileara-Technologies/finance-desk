// Centra AI agent, stage 0: the role matrix for read tools, the proposal and confirm flow, the run
// log, and the limits. The model is a scripted stand-in bound as env.AI: a message "call:<tool> <json>"
// makes it call that tool, "propose:<json>" makes it propose that action, anything else is answered.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};

const owner = "ai.owner@gmail.com"; // Admin on the company
const officer = "ai.officer@gmail.com"; // HR officer
const staffer = "ai.staff@gmail.com"; // Staff everywhere, a Projects staff role
const outsider = "ai.nobody@gmail.com"; // Signed in, no Projects role
const UNIT = "gileara-technologies";

const FAKE_MODEL = `
export default function () {
  return {
    async run(model, input) {
      const msgs = input.messages;
      const last = msgs[msgs.length - 1].content;
      const asked = [...msgs].reverse().find((m) => m.role === "user" && !m.content.startsWith("TOOL_OBSERVATION") && !m.content.startsWith("That was not valid"));
      const text = asked.content;
      if (last.startsWith("TOOL_OBSERVATION")) return { response: JSON.stringify({ reply: "Here is what I found." }) };
      let m = /^call:(\\w+)\\s*(.*)$/s.exec(text);
      if (m) return { response: JSON.stringify({ toolCall: { name: m[1], args: m[2] ? JSON.parse(m[2]) : {} } }) };
      m = /^propose:(.*)$/s.exec(text);
      if (m) return { response: JSON.stringify({ reply: "Prepared.", proposedAction: JSON.parse(m[1]) }) };
      if (text === "garbage") return { response: '{"reply": ' };
      return { response: JSON.stringify({ reply: "Hello." }) };
    },
  };
}
`;

async function call(method: string, path: string, opts: { as?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Unit": UNIT };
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
const chat = (as: string, text: string) => call("POST", "/api/ai/chat", { as, body: { messages: [{ role: "user", content: text }], unitId: UNIT } });
const create = (title = "Prepare the board pack") => JSON.stringify({ kind: "create_task", title, priority: "high" });

async function person(email: string, opts: { finance?: string; modules?: Array<[string, string]> } = {}) {
  await db.prepare("INSERT INTO users (email_norm, email, name, created_at) VALUES (?, ?, ?, 'now') ON CONFLICT DO NOTHING").bind(norm(email), email, email.split("@")[0]).run();
  await db.prepare("INSERT INTO memberships (email_norm, entity_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(norm(email), UNIT, opts.finance ?? "staff").run();
  for (const [module, role] of opts.modules ?? []) {
    await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, ?, ?, 'test', 'now')").bind(norm(email), UNIT, module, role).run();
  }
  tokens[email] = (await call("POST", "/auth/dev", { body: { email } })).data.token;
}

const calls = async (runId: string) => (await db.prepare("SELECT tool, allowed, ok, reason, args FROM ai_tool_calls WHERE run_id = ? ORDER BY step").bind(runId).all<any>()).results;
const proposalRow = (id: string) => db.prepare("SELECT * FROM ai_proposals WHERE id = ?").bind(id).first<any>();

beforeAll(async () => {
  mf = new Miniflare({
    workers: [
      {
        name: "centra",
        modules: true,
        scriptPath: `${root}dist/worker.js`,
        compatibilityDate: "2025-11-01",
        d1Databases: { DB: `db-ai-${Date.now()}` },
        bindings: { DEV_AUTH: "1", APP_URL: "https://centra.example.test" },
        wrappedBindings: { AI: "fake-ai" },
      },
      { name: "fake-ai", modules: true, script: FAKE_MODEL },
    ],
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(`${root}migrations`).sort()) {
    for (const statement of readFileSync(`${root}migrations/${file}`, "utf8").split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  await person(owner, { finance: "admin", modules: [["hr", "admin"], ["projects", "admin"]] });
  await person(officer, { modules: [["hr", "officer"], ["projects", "staff"]] });
  await person(staffer, { modules: [["hr", "employee"], ["projects", "staff"]] });
  await person(outsider, { modules: [["hr", "employee"]] });
}, 120_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("read tools follow the role that holds the data", () => {
  it("the staff directory is for HR officers and above: an employee is refused, an officer is not", async () => {
    const denied = await chat(staffer, "call:search_staff {}");
    expect(denied.status).toBe(200);
    expect(denied.data.toolTrace[0]).toMatchObject({ tool: "search_staff", ok: false });
    const rows = await calls(denied.data.runId);
    expect(rows[0]).toMatchObject({ tool: "search_staff", allowed: 0 });
    expect(rows[0].reason).toMatch(/HR officers/);

    const allowed = await chat(officer, "call:search_staff {}");
    expect(allowed.data.toolTrace[0]).toMatchObject({ tool: "search_staff", ok: true });
    expect((await calls(allowed.data.runId))[0]).toMatchObject({ allowed: 1, ok: 1 });
  });

  it("a person with no Projects role cannot list tasks; one with it can", async () => {
    expect((await chat(outsider, "call:list_tasks {}")).data.toolTrace[0].ok).toBe(false);
    expect((await chat(staffer, "call:list_tasks {}")).data.toolTrace[0].ok).toBe(true);
  });

  it("staff-level Projects people see only their own tasks, even if the model asks for the company's", async () => {
    await call("POST", `/api/ai/proposals/${(await chat(owner, `propose:${create("Owner only task")}`)).data.proposal.id}/confirm`, { as: owner, body: { unitId: UNIT } });
    const r = await chat(staffer, 'call:list_tasks {"mineOnly": false}');
    const lastCall = (await calls(r.data.runId))[0];
    expect(lastCall.allowed).toBe(1);
    expect(r.data.toolTrace[0].summary).toMatch(/assigned to you/);
  });

  it("the overview leaves out staff headcount and company expense counts a person's role does not give", async () => {
    const r = await chat(staffer, "call:get_workspace_overview {}");
    expect(r.data.toolTrace[0].summary).not.toMatch(/active staff/);
    expect(r.data.toolTrace[0].summary).not.toMatch(/pending expenses/);
  });

  it("a tool the model invents (pay, vault) is refused and logged, never run", async () => {
    for (const name of ["get_salary", "read_vault", "delete_invoice"]) {
      const r = await chat(owner, `call:${name} {"email":"someone@example.com"}`);
      expect(r.data.toolTrace[0].ok).toBe(false);
      expect((await calls(r.data.runId))[0]).toMatchObject({ tool: name, allowed: 0 });
    }
  });

  it("logs arguments redacted: keeps statuses and flags, drops free text", async () => {
    const r = await chat(staffer, 'call:search_invoices {"status":"overdue","query":"Ama Mensah Ltd"}');
    const args = JSON.parse((await calls(r.data.runId))[0].args);
    expect(args.status).toBe("overdue");
    expect(args.query).toBe("len:14");
    expect(JSON.stringify(args)).not.toContain("Mensah");
  });
});

describe("proposals: prepared by the model, confirmed by the person", () => {
  it("stores the proposal with a server-built preview and runs it once, under the person's name", async () => {
    const r = await chat(staffer, `propose:${create()}`);
    const p = r.data.proposal;
    expect(p).toMatchObject({ kind: "create_task", tier: "T1", needsStepUp: false });
    expect(p.preview.title).toBe("Create a task");
    expect(p.preview.lines.map((l: any) => l.label)).toContain("Title");

    const confirmed = await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: staffer, body: { unitId: UNIT } });
    expect(confirmed.status).toBe(201);
    expect(confirmed.data.ok).toBe(true);
    expect(await proposalRow(p.id)).toMatchObject({ state: "done" });

    const task = await db.prepare("SELECT title, creator_user_id FROM pm_tasks WHERE title = 'Prepare the board pack'").all<any>();
    expect(task.results).toHaveLength(1);

    const entry = await db.prepare("SELECT actor, action, summary FROM activity WHERE action = 'ai.task.created' AND actor = ?").bind(staffer).first<any>();
    expect(entry).toBeTruthy();
    expect(entry.summary).toContain("via Centra AI");
    expect(entry.summary).toContain(p.id.slice(0, 8));

    // A second click does nothing.
    const again = await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: staffer, body: { unitId: UNIT } });
    expect(again.status).toBe(409);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM pm_tasks WHERE title = 'Prepare the board pack'").first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it("a proposal nobody has the access to prepare is refused, and nothing is stored", async () => {
    const before = await db.prepare("SELECT COUNT(*) AS n FROM ai_proposals").first<{ n: number }>();
    const r = await chat(outsider, `propose:${create("No access")}`);
    expect(r.data.proposal).toBeUndefined();
    expect(r.data.reply).toMatch(/can't prepare that/);
    const after = await db.prepare("SELECT COUNT(*) AS n FROM ai_proposals").first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
  });

  it("only the person it was prepared for can confirm or decline it", async () => {
    const p = (await chat(staffer, `propose:${create("Mine")}`)).data.proposal;
    expect((await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: officer, body: { unitId: UNIT } })).status).toBe(404);
    expect((await call("POST", `/api/ai/proposals/${p.id}/decline`, { as: officer })).status).toBe(404);
    expect((await proposalRow(p.id)).state).toBe("pending");
  });

  it("a declined or expired proposal cannot run", async () => {
    const declined = (await chat(staffer, `propose:${create("Declined")}`)).data.proposal;
    expect((await call("POST", `/api/ai/proposals/${declined.id}/decline`, { as: staffer })).data.ok).toBe(true);
    expect((await call("POST", `/api/ai/proposals/${declined.id}/confirm`, { as: staffer, body: { unitId: UNIT } })).status).toBe(409);

    const old = (await chat(staffer, `propose:${create("Expired")}`)).data.proposal;
    await db.prepare("UPDATE ai_proposals SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").bind(old.id).run();
    expect((await call("POST", `/api/ai/proposals/${old.id}/confirm`, { as: staffer, body: { unitId: UNIT } })).status).toBe(410);
    expect((await proposalRow(old.id)).state).toBe("expired");
    expect((await db.prepare("SELECT COUNT(*) AS n FROM pm_tasks WHERE title IN ('Declined','Expired')").first<{ n: number }>())!.n).toBe(0);
  });

  it("access is read again at confirm: a role removed in between stops it", async () => {
    const p = (await chat(staffer, `propose:${create("Role removed")}`)).data.proposal;
    await db.prepare("DELETE FROM module_roles WHERE email_norm = ? AND module = 'projects'").bind(norm(staffer)).run();
    const r = await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: staffer, body: { unitId: UNIT } });
    expect(r.status).toBe(403);
    expect((await proposalRow(p.id)).state).toBe("pending");
    await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'projects', 'staff', 'test', 'now')").bind(norm(staffer), UNIT).run();
  });

  it("the stored arguments are what runs: the client sends no action to alter", async () => {
    const p = (await chat(staffer, `propose:${create("As proposed")}`)).data.proposal;
    const r = await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: staffer, body: { unitId: UNIT, action: { kind: "create_task", title: "Swapped" } } });
    expect(r.status).toBe(201);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM pm_tasks WHERE title = 'Swapped'").first<{ n: number }>())!.n).toBe(0);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM pm_tasks WHERE title = 'As proposed'").first<{ n: number }>())!.n).toBe(1);
  });

  it("leave is proposed as a submission, and says so", async () => {
    const p = (await chat(staffer, `propose:${JSON.stringify({ kind: "submit_leave_request", startDate: "2031-03-03", endDate: "2031-03-04", reason: "Family" })}`)).data.proposal;
    expect(p.tier).toBe("T2");
    expect(p.preview.title).toBe("Submit a leave request");
    expect(p.preview.next).toMatch(/goes to your approver/);
  });

  it("the old draft_leave_request kind and any navigate proposal never become a stored write", async () => {
    const before = await db.prepare("SELECT COUNT(*) AS n FROM ai_proposals").first<{ n: number }>();
    const a = await chat(staffer, `propose:${JSON.stringify({ kind: "draft_leave_request", startDate: "2031-03-03", endDate: "2031-03-04", reason: "x" })}`);
    const b = await chat(staffer, `propose:${JSON.stringify({ kind: "navigate", label: "Open leave", to: "/hr/leave" })}`);
    expect(a.data.proposal).toBeUndefined();
    expect(b.data.proposal).toBeUndefined();
    expect(b.data.navigation).toEqual([{ label: "Open leave", to: "/hr/leave" }]);
    const after = await db.prepare("SELECT COUNT(*) AS n FROM ai_proposals").first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
  });
});

describe("the AI level and the master switch", () => {
  it("only an Admin changes the level; at 'read' no write is proposed or confirmed", async () => {
    expect((await call("PATCH", "/api/ai/settings", { as: staffer, body: { level: "read", unitId: UNIT } })).status).toBe(403);
    const pending = (await chat(staffer, `propose:${create("Before lowering")}`)).data.proposal;
    expect((await call("PATCH", "/api/ai/settings", { as: owner, body: { level: "read", unitId: UNIT } })).data.level).toBe("read");

    const r = await chat(staffer, `propose:${create("After lowering")}`);
    expect(r.data.proposal).toBeUndefined();
    expect((await call("POST", `/api/ai/proposals/${pending.id}/confirm`, { as: staffer, body: { unitId: UNIT } })).status).toBe(403);
    expect((await call("GET", "/api/ai/status", { as: staffer })).data.level).toBe("read");

    expect((await call("PATCH", "/api/ai/settings", { as: owner, body: { level: "draft", unitId: UNIT } })).data.level).toBe("draft");
    expect(await db.prepare("SELECT 1 FROM activity WHERE action = 'ai.level' AND actor = ?").bind(owner).first()).toBeTruthy();
  });

  it("switching AI off stops chat and confirms", async () => {
    const p = (await chat(staffer, `propose:${create("Before off")}`)).data.proposal;
    await call("PATCH", "/api/ai/settings", { as: owner, body: { enabled: false, unitId: UNIT } });
    expect((await chat(staffer, "hi")).data.enabled).toBe(false);
    expect((await call("POST", `/api/ai/proposals/${p.id}/confirm`, { as: staffer, body: { unitId: UNIT } })).status).toBe(403);
    await call("PATCH", "/api/ai/settings", { as: owner, body: { enabled: true, unitId: UNIT } });
  });
});

describe("failure, the run log and limits", () => {
  it("broken model output is never shown to the person", async () => {
    const r = await chat(staffer, "garbage");
    expect(r.status).toBe(200);
    expect(r.data.reply).toMatch(/couldn't work that out/);
    expect(r.data.reply).not.toContain('{"reply"');
  });

  it("a person sees their own runs, only an Admin sees the company's, and no prompts are kept", async () => {
    const mine = await call("GET", "/api/ai/runs", { as: staffer });
    expect(mine.status).toBe(200);
    expect(mine.data.scope).toBe("mine");
    expect(mine.data.runs.length).toBeGreaterThan(3);
    expect(mine.data.runs.every((x: any) => x.person === norm(staffer))).toBe(true);
    expect(JSON.stringify(mine.data)).not.toContain("board pack");

    expect((await call("GET", "/api/ai/runs?scope=company", { as: staffer })).status).toBe(403);
    const all = await call("GET", "/api/ai/runs?scope=company", { as: owner });
    expect(all.status).toBe(200);
    expect(new Set(all.data.runs.map((x: any) => x.person)).size).toBeGreaterThan(1);
  });

  it("the hourly limit holds across instances because it is counted in the database", async () => {
    const who = "ai.limited@gmail.com";
    await person(who, { modules: [["hr", "employee"]] });
    const now = new Date().toISOString();
    for (let i = 0; i < 40; i++) {
      await db.prepare("INSERT INTO ai_runs (id, email_norm, unit_id, model, level, started_at) VALUES (?, ?, ?, 'm', 'draft', ?)").bind(`limit-${i}`, norm(who), UNIT, now).run();
    }
    expect((await chat(who, "hi")).status).toBe(429);
  });
});

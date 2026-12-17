// Release B: offices, units, cost centres and loans, budgets, training, procurement scopes and
// inventory items. One database for the file; each describe block covers one part.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
let mf: Miniflare;
let db: D1Database;
const tokens: Record<string, string> = {};
let emp = "";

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
  mf = new Miniflare({ modules: true, scriptPath: `${root}dist/worker.js`, compatibilityDate: "2025-11-01", d1Databases: { DB: `db-release-b-${Date.now()}` }, bindings: { DEV_AUTH: "1" }, r2Buckets: ["BACKUPS", "FILES"] });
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
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'hr', 'admin', 'test', 'now')").bind(norm(boss), "afh").run();
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'procurement', 'admin', 'test', 'now')").bind(norm(boss), "afh").run();
  await db.prepare("INSERT INTO module_roles (email_norm, entity_id, module, role, granted_by, granted_at) VALUES (?, ?, 'inventory', 'admin', 'test', 'now')").bind(norm(boss), "afh").run();
});

afterAll(async () => {
  await mf.dispose();
});

describe("offices", () => {
  it("names the holding company's second office the Executive Committee Chairperson", async () => {
    const org = (await call("GET", "/api/org", { as: boss })).data;
    const ceo = org.offices.find((o: any) => o.kind === "ceo" && o.unitId === "afh");
    expect(ceo.title).toBe("Executive Committee Chairperson");
    expect(org.offices.find((o: any) => o.kind === "board_chair").title).toBe("Board Chairperson");
  });

  it("lets a keeper add and remove an office of their own, once it is empty", async () => {
    const made = await call("POST", "/api/org/offices", { as: boss, body: { unitId: "gileara", title: "Company Secretary" } });
    expect(made.status).toBe(201);
    expect(made.data.kind).toBe("custom:company-secretary");
    expect((await call("POST", "/api/org/offices", { as: boss, body: { unitId: "gileara", title: "Company Secretary" } })).status).toBe(409);
    expect((await call("POST", "/api/org/offices", { as: staff, body: { unitId: "gileara", title: "Ghost Office" } })).status).toBe(403);

    const id = encodeURIComponent(made.data.id);
    expect((await call("PUT", `/api/org/offices/${id}/holder`, { as: boss, body: { email: staff } })).status).toBe(200);
    expect((await call("DELETE", `/api/org/offices/${id}`, { as: boss })).status).toBe(409);
    expect((await call("POST", `/api/org/offices/${id}/vacate`, { as: boss })).status).toBe(200);
    expect((await call("DELETE", `/api/org/offices/${id}`, { as: boss })).status).toBe(200);
    const org = (await call("GET", "/api/org", { as: boss })).data;
    expect(org.offices.some((o: any) => o.kind === "custom:company-secretary")).toBe(false);
  });

  it("keeps the built-in offices", async () => {
    expect((await call("DELETE", `/api/org/offices/${encodeURIComponent("board_chair@afh")}`, { as: boss })).status).toBe(409);
  });
});

describe("units at intake and the MD as leader", () => {
  let unitId = "";
  it("lets a new hire choose a unit, and refuses one from another company", async () => {
    const made = await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "service", name: "Finance and Accounts" } });
    expect(made.status).toBe(201);
    unitId = made.data.id;

    const invite = await call("POST", "/api/hr/intake", { as: boss, body: { entityId: "gileara", email: "new.hire@gmail.com", firstName: "New", lastName: "Hire", joinedOn: "2026-12-20", sendEmail: false } });
    expect(invite.status).toBe(201);
    const token = new URL(invite.data.link, "http://x").pathname.split("/").pop()!;

    const view = await mf.dispatchFetch(`http://localhost/intake/api/${token}`);
    const seen: any = await view.json();
    expect(seen.units).toEqual([{ id: unitId, name: "Finance and Accounts", type: "service" }]);

    const post = (orgUnitId: string) =>
      mf.dispatchFetch(`http://localhost/intake/api/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firstName: "New", lastName: "Hire", orgUnitId }) });
    expect((await post("nope")).status).toBe(400);
    expect((await post(unitId)).status).toBe(200);
    const row = await db.prepare("SELECT payload FROM staff_intake_invites WHERE id = ?").bind(invite.data.invite.id).first<{ payload: string }>();
    expect(JSON.parse(row!.payload).orgUnitId).toBe(unitId);
  });

  it("names the company MD as the leader of its units", async () => {
    const before = (await call("GET", "/api/departments", { as: boss })).data.companies.find((c: any) => c.id === "gileara");
    expect(before.leader).toBeNull();
    const mdOffice = (await call("GET", "/api/org", { as: boss })).data.offices.find((o: any) => o.kind === "company_md" && o.unitId === "gileara");
    expect(mdOffice).toBeTruthy();
    expect((await call("PUT", `/api/org/offices/${encodeURIComponent(mdOffice.id)}/holder`, { as: boss, body: { email: staff } })).status).toBe(200);
    const after = (await call("GET", "/api/departments", { as: boss })).data.companies.find((c: any) => c.id === "gileara");
    expect(after.leader.email).toBe(staff);
  });
});

describe("cost centres and loans on the HR record", () => {
  it("charges a person to cost centres in shares that total 100, with a loan marked", async () => {
    for (const [id, entity, code, name] of [["cc-home", "gileara", "GIL-OPS", "Operations"], ["cc-away", "afh", "AFH-GRP", "Group projects"]]) {
      await db.prepare("INSERT INTO projects (id, entity_id, code, name, kind, category, created_by, created_at) VALUES (?, ?, ?, ?, 'cost_centre', 'department', 'test', 'now')").bind(id, entity, code, name).run();
    }
    const add = await call("POST", "/api/hr/people", { as: boss, body: { firstName: "Esi", lastName: "Loaned", email: "esi.loaned@gmail.com", joinedOn: "2026-01-05", entityId: "gileara", departmentCode: "", jobTitle: "Analyst", category: "permanent" } });
    expect(add.status).toBe(201);
    emp = add.data.id;
    const put = (splits: unknown) => call("PUT", `/api/hr/people/${emp}/costing`, { as: boss, body: { effectiveFrom: "2026-02-01", splits } });
    expect((await put([{ projectId: "cc-home", percent: 60 }, { projectId: "cc-away", percent: 30 }])).status).toBe(400);
    expect((await put([{ projectId: "cc-home", percent: 50 }, { projectId: "cc-home", percent: 50 }])).status).toBe(400);
    expect((await put([{ projectId: "cc-missing", percent: 100 }])).status).toBe(400);
    expect((await call("PUT", `/api/hr/people/${emp}/costing`, { as: staff, body: { effectiveFrom: "2026-02-01", splits: [{ projectId: "cc-home", percent: 100 }] } })).status).toBeGreaterThanOrEqual(400);

    const ok = await put([{ projectId: "cc-home", percent: 60 }, { projectId: "cc-away", percent: 40 }]);
    expect(ok.status).toBe(200);
    expect(ok.data.current.shares.map((s: any) => [s.code, s.percent, s.loan])).toEqual([["GIL-OPS", 60, false], ["AFH-GRP", 40, true]]);

    const later = await call("PUT", `/api/hr/people/${emp}/costing`, { as: boss, body: { effectiveFrom: "2026-03-01", note: "Back home", splits: [{ projectId: "cc-home", percent: 100 }] } });
    expect(later.data.current.shares).toHaveLength(1);
    expect(later.data.history).toHaveLength(2);
  });
});

describe("budget top-ups, reallocations, cuts and carry-overs", () => {
  const unit = "gileara";
  const lines = (items: [string, string][]) => items.map(([name, amount]) => ({ name, kind: "spend", amount }));
  const budget = async (year: number) => (await call("GET", `/api/budget?year=${year}`, { as: boss, unit })).data;
  const amountOf = (b: any, name: string) => b.lines.find((l: any) => l.name === name).amount;
  const move = (body: Record<string, unknown>) => call("POST", "/api/budget/moves", { as: boss, unit, body: { year: 2027, month: 3, reason: "Approved by the MD", ...body } });

  it("changes the lines and keeps a ledger with reasons", async () => {
    expect((await call("PUT", "/api/budget", { as: boss, unit, body: { year: 2027, lines: lines([["Travel", "12000"], ["Training", "6000"]]) } })).status).toBe(200);

    expect((await move({ kind: "top_up", toLine: "Travel", amount: "1200" })).status).toBe(201);
    expect(amountOf(await budget(2027), "Travel")).toBe("13200.00");

    expect((await move({ kind: "reallocate", fromLine: "Training", toLine: "Travel", amount: "1000" })).status).toBe(201);
    let b = await budget(2027);
    expect(amountOf(b, "Training")).toBe("5000.00");
    expect(amountOf(b, "Travel")).toBe("14200.00");

    expect((await move({ kind: "cut", fromLine: "Travel", amount: "200" })).status).toBe(201);
    b = await budget(2027);
    expect(amountOf(b, "Travel")).toBe("14000.00");
    // The months still add up to the annual amount.
    expect(b.lines.find((l: any) => l.name === "Travel").months.reduce((s: number, m: string) => s + Number(m), 0)).toBeCloseTo(14000, 2);

    const ledger = (await call("GET", "/api/budget/moves?year=2027", { as: boss, unit })).data;
    expect(ledger.moves.map((m: any) => m.kind).sort()).toEqual(["cut", "reallocate", "top_up"]);
  });

  it("refuses bad changes", async () => {
    expect((await move({ kind: "cut", fromLine: "Travel", amount: "999999" })).status).toBe(400);
    expect((await move({ kind: "reallocate", fromLine: "Travel", toLine: "Travel", amount: "10" })).status).toBe(400);
    expect((await move({ kind: "top_up", toLine: "Nowhere", amount: "10" })).status).toBe(400);
    expect((await move({ kind: "top_up", toLine: "Travel", amount: "10", reason: "x" })).status).toBe(400);
    expect((await call("POST", "/api/budget/moves", { as: staff, unit, body: { year: 2027, kind: "top_up", toLine: "Travel", amount: "10", month: 1, reason: "Please let me" } })).status).toBe(403);
  });

  it("carries last year's unspent money in, once, and no more than is left", async () => {
    await call("PUT", "/api/budget", { as: boss, unit, body: { year: 2026, lines: lines([["Travel", "5000"]]) } });
    expect((await call("GET", "/api/budget/moves?year=2027", { as: boss, unit })).data.carryable).toEqual([{ line: "Travel", left: "5000.00" }]);
    expect((await move({ kind: "carry_over", fromLine: "Travel", toLine: "Travel", amount: "6000" })).status).toBe(400);
    expect((await move({ kind: "carry_over", fromLine: "Travel", toLine: "Travel", amount: "3000", month: 1 })).status).toBe(201);
    expect(amountOf(await budget(2027), "Travel")).toBe("17000.00");
    expect((await call("GET", "/api/budget/moves?year=2027", { as: boss, unit })).data.carryable).toEqual([{ line: "Travel", left: "2000.00" }]);
    expect((await move({ kind: "carry_over", fromLine: "Travel", toLine: "Travel", amount: "2500", month: 1 })).status).toBe(400);
  });
});

describe("training scopes and self-paced courses", () => {
  let studio = "";
  let other = "";
  const course = (extra: Record<string, unknown>) =>
    call("POST", "/api/hr/training/courses", { as: boss, body: { entityId: "gileara", provider: "external", providerName: "Udemy", description: "", ...extra } });

  it("offers a course to a group, company, unit, team or one person", async () => {
    studio = (await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "component", name: "Studio" } })).data.id;
    other = (await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "component", name: "Labs" } })).data.id;
    const team = (await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "team", name: "Editors", parentId: studio } })).data.id;
    const mark = await call("POST", "/api/hr/people", { as: boss, body: { firstName: "Mark", lastName: "Staff", email: staff, joinedOn: "2026-01-05", entityId: "gileara", orgUnitId: team, jobTitle: "Editor", category: "permanent" } });
    expect(mark.status).toBe(201);

    const link = "https://www.udemy.com/course/free-editing/";
    const forUnit = await course({ title: "Editing basics", link, selfPaced: true, scopeUnitId: studio });
    expect(forUnit.status).toBe(201);
    expect(forUnit.data.scope).toBe("unit");
    expect((await course({ title: "Lab safety", link, selfPaced: true, scopeUnitId: other })).data.scope).toBe("unit");
    expect((await course({ title: "Only Esi", link, selfPaced: true, scopeEmployeeId: emp })).data.scope).toBe("individual");
    expect((await course({ title: "Team craft", link, selfPaced: true, scopeUnitId: team })).data.scope).toBe("team");
    expect((await course({ title: "Everyone here", link, selfPaced: true })).data.scope).toBe("company");
    expect((await course({ title: "No link", selfPaced: true })).status).toBe(400);
    expect((await course({ title: "Both", link, scopeUnitId: studio, scopeEmployeeId: emp })).status).toBe(400);
    expect((await course({ title: "Foreign unit", link, entityId: "afh", scopeUnitId: studio })).status).toBe(400);

    const titles = (await call("GET", "/api/hr/training/study", { as: staff })).data.courses.map((c: any) => c.title);
    // Mark is in a team of Studio: he sees Studio's, his team's and the company's, not Labs' or Esi's.
    expect(titles).toEqual(["Editing basics", "Everyone here", "Team craft"]);
  });

  it("counts a completion only once someone else has verified it", async () => {
    const id = (await call("GET", "/api/hr/training/study", { as: staff })).data.courses.find((c: any) => c.title === "Editing basics").id;
    const send = (qs: string, bytes: Uint8Array) =>
      mf.dispatchFetch(`http://localhost/api/hr/training/courses/${id}/report?${qs}`, { method: "POST", headers: { Authorization: `Bearer ${tokens[staff]}` }, body: bytes });
    const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

    expect((await send("completedOn=2999-01-01&name=c.pdf", pdf)).status).toBe(400);
    expect((await send("completedOn=2026-12-01&name=c.pdf", new Uint8Array())).status).toBe(400);
    const done = await send("completedOn=2026-12-01&name=cert.pdf&note=Finished%20all%20units", pdf);
    expect(done.status).toBe(201);
    const report: any = await done.json();
    expect(report.status).toBe("reported");
    expect((await send("completedOn=2026-12-01&name=cert.pdf", pdf)).status).toBe(409);

    let mine = (await call("GET", "/api/hr/training/study", { as: staff })).data;
    expect(mine.courses.find((c: any) => c.id === id).state).toBe("waiting");
    expect(mine.toVerify).toHaveLength(0);

    expect((await call("POST", `/api/hr/training/study/${report.id}/decide`, { as: staff, body: { decision: "verified" } })).status).toBe(403);
    const waiting = (await call("GET", "/api/hr/training/study", { as: boss })).data.toVerify;
    expect(waiting.map((r: any) => r.id)).toContain(report.id);
    expect((await call("POST", `/api/hr/training/study/${report.id}/decide`, { as: boss, body: { decision: "declined" } })).status).toBe(400);
    expect((await call("POST", `/api/hr/training/study/${report.id}/decide`, { as: boss, body: { decision: "verified", note: "Certificate checked" } })).status).toBe(200);
    expect((await call("POST", `/api/hr/training/study/${report.id}/decide`, { as: boss, body: { decision: "verified" } })).status).toBe(409);

    mine = (await call("GET", "/api/hr/training/study", { as: staff })).data;
    expect(mine.courses.find((c: any) => c.id === id).state).toBe("done");
  });
});

describe("procurement for a unit, or for the whole group", () => {
  const raise = (extra: Record<string, unknown>) =>
    call("POST", "/api/procurement/requisitions", { as: boss, body: { entityId: "gileara", category: "goods", title: "Laptops", justification: "The team needs them", lines: [{ description: "Laptop", qty: "2", unitPrice: "100" }], ...extra } });

  it("names the unit a company's requisition is for", async () => {
    const unit = (await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "service", name: "Operations" } })).data.id;
    const opts = (await call("GET", "/api/procurement/options", { as: boss })).data;
    expect(opts.orgUnits.some((o: any) => o.id === unit && o.type === "service")).toBe(true);
    expect(opts.holdingId).toBe("afh");

    const made = await raise({ orgUnitId: unit });
    expect(made.status).toBe(201);
    expect(made.data.forLabel).toBe("Operations, a unit of " + made.data.entityName);
    expect((await raise({ orgUnitId: "nope" })).status).toBe(400);
    expect((await raise({ entityId: "afh", orgUnitId: unit })).status).toBe(400);
  });

  it("lets only the holding company buy for the whole group", async () => {
    expect((await raise({ forGroup: true })).status).toBe(400);
    const group = await raise({ entityId: "afh", forGroup: true, title: "Group licence" });
    expect(group.status).toBe(201);
    expect(group.data.forGroup).toBe(true);
    expect(group.data.forLabel).toBe("The whole group");
    const own = await raise({ entityId: "afh", title: "Holding laptop" });
    expect(own.data.forLabel).not.toBe("The whole group");
    const unit = (await call("GET", "/api/procurement/options", { as: boss })).data.orgUnits[0].id;
    expect((await raise({ entityId: "afh", forGroup: true, orgUnitId: unit })).status).toBe(400);
  });
});

describe("basic inventory items", () => {
  const add = (sku: string, extra: Record<string, unknown> = {}) => call("POST", "/api/inventory/items", { as: boss, body: { entityId: "gileara", sku, name: `Item ${sku}`, reorderPoint: 5, ...extra } });

  it("adds, lists with a total on hand, and deletes an item nobody has used", async () => {
    const made = await add("BAS-001");
    expect(made.status).toBe(201);
    const list = await call("GET", "/api/inventory/items?entityId=gileara", { as: boss });
    const row = list.data.items.find((i: any) => i.sku === "BAS-001");
    expect(row.onHand).toBe(0);
    expect(row.reorderPoint).toBe(5);
    const gone = await call("DELETE", `/api/inventory/items/${made.data.id}`, { as: boss });
    expect(gone.status).toBe(200);
    expect((await call("GET", "/api/inventory/items?entityId=gileara", { as: boss })).data.items.some((i: any) => i.sku === "BAS-001")).toBe(false);
  });

  it("keeps an item that has stock, and lets a plain staff member neither add nor delete", async () => {
    const kept = (await add("BAS-002")).data.id;
    const wh = await call("POST", "/api/inventory/warehouses", { as: boss, body: { entityId: "gileara", code: "MAIN", name: "Main store" } });
    expect(wh.status).toBe(201);
    await db.prepare("INSERT INTO inv_stock_levels (id, entity_id, warehouse_id, bin_id, item_id, qty_on_hand, qty_reserved, qty_damaged, reorder_point, updated_at) VALUES (?, 'gileara', ?, NULL, ?, 3, 0, 0, 5, 'now')").bind(crypto.randomUUID(), wh.data.id, kept).run();
    const refused = await call("DELETE", `/api/inventory/items/${kept}`, { as: boss });
    expect(refused.status).toBe(409);
    const row = (await call("GET", "/api/inventory/items?entityId=gileara", { as: boss })).data.items.find((i: any) => i.id === kept);
    expect(row.onHand).toBe(3);
    expect((await call("DELETE", `/api/inventory/items/${kept}`, { as: staff })).status).toBeGreaterThanOrEqual(403);
  });
});

describe("staff ID card shows the unit", () => {
  it("names the unit a person belongs to, and falls back to nothing when they have none", async () => {
    const unit = await call("POST", "/api/departments", { as: boss, body: { entityId: "gileara", type: "service", name: "Card Test Unit" } });
    expect(unit.status).toBe(201);
    const add = await call("POST", "/api/hr/people", { as: boss, body: { firstName: "Yaw", lastName: "Carded", email: "yaw.carded@gmail.com", joinedOn: "2026-01-05", entityId: "gileara", departmentCode: "", jobTitle: "Analyst", category: "permanent" } });
    expect(add.status).toBe(201);
    const issue = await call("PUT", `/api/hr/people/${add.data.id}/id-card`, { as: boss, body: {} });
    expect(issue.status).toBe(200);
    expect(issue.data.unitName).toBeNull();
    await db.prepare("UPDATE employment SET org_unit_id = ? WHERE employee_id = ?").bind(unit.data.id, add.data.id).run();
    const again = await call("PUT", `/api/hr/people/${add.data.id}/id-card`, { as: boss, body: {} });
    expect(again.data.unitName).toBe("Card Test Unit");
  });
});

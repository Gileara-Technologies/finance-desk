// Page logic and page wiring, run with Node's own test runner: pnpm test (or node --test test/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// The page script sets window.DeskLogic; in Node that is globalThis.
await import("../ui/logic.js");
const logic = globalThis.DeskLogic;
const ui = new URL("../ui/", import.meta.url);

test("Home: staff see only their own drafts and returns", () => {
  const requests = [
    { status: "draft", requestedBy: "Me.Staff@gmail.com" },
    { status: "returned", requestedBy: "me.staff@gmail.com" },
    { status: "draft", requestedBy: "other.staff@gmail.com" },
    { status: "endorsement", requestedBy: "me.staff@gmail.com" },
  ];
  const q = logic.dashboardQueues(requests, "staff", "me.staff@gmail.com");
  assert.equal(q.waiting.length, 2);
  assert.equal(q.moving.length, 1);
});

test("Home: an approver never sees their own request in the queue", () => {
  const requests = [
    { status: "endorsement", requestedBy: "boss.approver@gmail.com" },
    { status: "endorsement", requestedBy: "a.staff@gmail.com" },
    { status: "ops", requestedBy: "b.staff@gmail.com" },
    { status: "verification", requestedBy: "c.staff@gmail.com" },
  ];
  const q = logic.dashboardQueues(requests, "approver", "boss.approver@gmail.com");
  assert.deepEqual(q.queue.map((r) => r.requestedBy), ["a.staff@gmail.com", "b.staff@gmail.com"]);
});

test("Home: finance sees every step in flight, including legacy 'submitted'", () => {
  const statuses = ["draft", "submitted", "endorsement", "ops", "verification", "authorisation", "payment", "paid", "reconciled"];
  const q = logic.dashboardQueues(statuses.map((status) => ({ status, requestedBy: "x.staff@gmail.com" })), "finance", "f.finance@gmail.com");
  assert.equal(q.queue.length, 6);
});

test("Budget: amounts accept commas and up to two decimals, nothing else", () => {
  assert.equal(logic.budgetAmount("12,500.50"), "12500.50");
  assert.equal(logic.budgetAmount(" 300 "), "300");
  for (const bad of ["", "abc", "-5", "1.234", "1e3", "GHS 10"]) assert.equal(logic.budgetAmount(bad), null, bad);
});

test("Budget: a line needs a name, a kind and an amount", () => {
  assert.deepEqual(logic.budgetLine(" Sales ", "income", "1,000").line, { name: "Sales", kind: "income", amount: "1000" });
  assert.match(logic.budgetLine("", "income", "10").error, /name/);
  assert.match(logic.budgetLine("Rent", "other", "10").error, /income or spend/);
  assert.match(logic.budgetLine("Rent", "spend", "ten").error, /number/);
});

test("Budget: editing replaces one line, adding appends, and the original list is untouched", () => {
  const lines = [{ name: "A" }, { name: "B" }];
  assert.deepEqual(logic.putLine(lines, 1, { name: "B2" }).map((l) => l.name), ["A", "B2"]);
  assert.deepEqual(logic.putLine(lines, -1, { name: "C" }).map((l) => l.name), ["A", "B", "C"]);
  assert.deepEqual(logic.removeLine(lines, 0).map((l) => l.name), ["B"]);
  assert.deepEqual(lines.map((l) => l.name), ["A", "B"]);
});

test("PDF folders: drop the holding company, strip symbols, stay under 60 characters", () => {
  assert.deepEqual(logic.folderPath(["AFH", "Gileara", "Gileara Marketing"], "Invoices"), ["Gileara", "Gileara Marketing", "Invoices"]);
  assert.deepEqual(logic.folderPath(["AFH", "Bad/Name?."], "Expenditure"), ["BadName", "Expenditure"]);
  const long = logic.folderPath(["AFH", "x".repeat(80)], "Invoices")[0];
  assert.equal(long.length, 60);
  assert.deepEqual(logic.folderPath([], "Invoices"), ["Unassigned", "Invoices"]);
  assert.deepEqual(logic.folderPath(["AFH", "///"], "Invoices"), ["Unit", "Invoices"]);
});

test("Requests: a typed client name finds the saved client regardless of case", () => {
  const clients = [{ id: "c1", name: "Kofi Prints Ltd", tin: "C001" }];
  assert.equal(logic.matchClient(clients, "  kofi prints ltd ").id, "c1");
  assert.equal(logic.matchClient(clients, "Kofi"), null);
  assert.equal(logic.matchClient(clients, ""), null);
});

test("Requests: the form saves the saved client's id and keeps later lines", () => {
  const clients = [{ id: "c1", name: "Kofi Prints Ltd" }];
  const values = { client: "Kofi Prints Ltd", what: "Banner", by: "", wanted: "official", line: "Banner", price: "1,200" };
  const body = logic.requestFromForm(values, clients, [{ description: "old" }, { description: "Second", unitPrice: "5" }]);
  assert.equal(body.clientId, "c1");
  assert.deepEqual(body.lines, [{ description: "Banner", quantity: "1", unitPrice: "1200" }, { description: "Second", unitPrice: "5" }]);
  assert.equal(logic.requestFromForm({ ...values, client: "Someone New" }, clients, []).clientId, "");
});

test("Requests: the form shows a saved request and round-trips it", () => {
  const request = { clientName: "Ama", description: "Design", neededBy: "2026-12-01", wanted: "proforma", lines: [{ description: "Logo", unitPrice: "300" }] };
  const values = logic.formFromRequest(request);
  assert.deepEqual(values, { client: "Ama", what: "Design", by: "2026-12-01", wanted: "proforma", line: "Logo", price: "300" });
  assert.equal(logic.formFromRequest({}).wanted, "official");
});

test("Requests: only drafts and sent-back requests can be changed, by the requester or finance", () => {
  const mine = { status: "returned", requestedBy: "me.staff@gmail.com" };
  assert.equal(logic.canEditRequest(mine, "ME.staff@gmail.com", false), true);
  assert.equal(logic.canEditRequest(mine, "other.staff@gmail.com", false), false);
  assert.equal(logic.canEditRequest(mine, "f.finance@gmail.com", true), true);
  assert.equal(logic.canEditRequest({ ...mine, status: "waiting" }, "me.staff@gmail.com", true), false);
});

test("Every page loads logic.js before shell.js, and its scripts exist", () => {
  const pages = readdirSync(ui).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length > 5);
  const generated = new Set(["config.js", "core.js"]); // written by build-ui.mjs
  for (const page of pages) {
    const html = readFileSync(new URL(page, ui), "utf8");
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    if (scripts.includes("shell.js")) {
      assert.ok(scripts.indexOf("logic.js") > -1 && scripts.indexOf("logic.js") < scripts.indexOf("shell.js"), `${page} must load logic.js before shell.js`);
    }
    for (const src of scripts) {
      if (generated.has(src)) continue;
      assert.doesNotThrow(() => readFileSync(new URL(src, ui)), `${page} loads ${src}, which is missing`);
    }
  }
});

test("Every page script parses", async () => {
  const { Script } = await import("node:vm");
  for (const file of readdirSync(ui).filter((f) => f.endsWith(".js") && f !== "core.js" && f !== "config.js")) {
    assert.doesNotThrow(() => new Script(readFileSync(new URL(file, ui), "utf8"), { filename: file }), file);
  }
});

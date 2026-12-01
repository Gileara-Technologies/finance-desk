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

// ---- What's new ---------------------------------------------------------------------

const notes = [
  { version: "0.9.0", date: "2026-12-10", items: [{ kind: "added", text: "Future" }] },
  { version: "0.8.0", date: "2026-11-30", items: [{ kind: "fixed", text: "B" }, { kind: "added", text: "A" }] },
  { version: "0.7.0", date: "2026-11-30", items: [{ kind: "changed", text: "C" }] },
  { version: "0.6.1", date: "2026-11-29", items: [{ kind: "added", text: "D" }] },
];

test("What's new: versions compare as numbers", () => {
  assert.equal(logic.compareVersions("0.10.0", "0.9.9"), 1);
  assert.equal(logic.compareVersions("1.0", "1.0.0"), 0);
  assert.equal(logic.compareVersions("0.6.1", "0.7.0"), -1);
  assert.equal(logic.compareVersions("", "0.1.0"), -1);
});

test("What's new: shows everything missed since the last version seen, never a future one", () => {
  assert.deepEqual(logic.unseenReleases(notes, "0.6.1", "0.8.0").map((r) => r.version), ["0.8.0", "0.7.0"]);
  assert.deepEqual(logic.unseenReleases(notes, "0.8.0", "0.8.0"), []);
  // A first-time user sees the current release only, not the whole history.
  assert.deepEqual(logic.unseenReleases(notes, "", "0.8.0").map((r) => r.version), ["0.8.0"]);
  // Someone who saw a newer version on a test build is not shown older ones.
  assert.deepEqual(logic.unseenReleases(notes, "0.9.0", "0.8.0"), []);
});

test("What's new: items group as New, Improved, Fixed, in that order", () => {
  const groups = logic.groupItems(notes[1]);
  assert.deepEqual(groups.map((g) => g.label), ["New", "Fixed"]);
  assert.deepEqual(groups[0].items.map((i) => i.text), ["A"]);
});

test("Changelog: problems are spelled out", () => {
  assert.deepEqual(logic.changelogProblems(notes, "0.9.0"), []);
  assert.match(logic.changelogProblems(notes, "1.0.0").join(" "), /Add 1\.0\.0 at the top/);
  const bad = [{ version: "0.8.0", date: "30/11/2026", items: [{ kind: "new", text: "" }] }, { version: "0.8.0", date: "2026-11-29", items: [] }];
  const text = logic.changelogProblems(bad, "0.8.0").join(" ");
  for (const expected of [/date must look like/, /not added, changed or fixed/, /listed twice/, /at least one item/, /newest first/]) assert.match(text, expected);
});

test("Changelog: the shipped changelog is valid for the version being built", () => {
  const changelog = JSON.parse(readFileSync(new URL("changelog.json", ui), "utf8"));
  const version = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).version;
  assert.deepEqual(logic.changelogProblems(changelog, version), []);
});

// ---- Release ------------------------------------------------------------------------

const release = await import("../../../scripts/release.mjs");

test("Release: the tag must match every version and the changelog", () => {
  const found = { "a/package.json": "0.8.0", "b/tauri.conf.json": "0.8.0", "c/Cargo.toml": "0.7.0" };
  const problems = release.releaseProblems("0.8.0", notes.slice(1), found);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Cargo\.toml says 0\.7\.0/);
  assert.deepEqual(release.releaseProblems("0.8.0", notes.slice(1), { x: "0.8.0" }), []);
});

test("Release: notes come from the changelog and end with downloads for every system", () => {
  const text = release.releaseNotes("0.8.0", [{ version: "0.8.0", date: "2026-11-30", title: "Big one", items: [{ kind: "added", text: "Mac" }, { kind: "fixed", text: "Bug" }] }]);
  assert.match(text, /^## Big one/);
  assert.ok(text.indexOf("### New") < text.indexOf("### Fixed"));
  for (const file of ["x64-setup.exe", "universal.dmg", "amd64.deb", "x86_64.rpm", "amd64.AppImage"]) assert.ok(text.includes(file), file);
  // The app's update dialog stops at this heading.
  assert.ok(text.includes("\n## Download\n"));
});

test("Release: latest.json covers Windows, both Macs and Linux, with installer-specific keys", () => {
  const feed = release.updaterJson("0.8.0", {
    "Centra_0.8.0_x64-setup.exe.sig": "sigW\n",
    "Centra_universal.app.tar.gz.sig": "sigM",
    "Centra_0.8.0_amd64.AppImage.sig": "sigA",
    "Centra_0.8.0_amd64.deb.sig": "sigD",
    "Centra-0.8.0-1.x86_64.rpm.sig": "sigR",
  }, "acme/centra", "Notes", "2026-11-30T00:00:00Z");
  assert.equal(feed.version, "0.8.0");
  assert.equal(feed.platforms["windows-x86_64"].signature, "sigW");
  assert.equal(feed.platforms["windows-x86_64"].url, "https://github.com/acme/centra/releases/download/v0.8.0/Centra_0.8.0_x64-setup.exe");
  assert.equal(feed.platforms["darwin-aarch64"].url, feed.platforms["darwin-x86_64"].url);
  assert.equal(feed.platforms["linux-x86_64"].signature, "sigA");
  assert.equal(feed.platforms["linux-x86_64-deb"].signature, "sigD");
  assert.equal(feed.platforms["linux-x86_64-rpm"].signature, "sigR");
  assert.throws(() => release.updaterJson("0.8.0", { "Centra_0.8.0_x64-setup.exe.sig": "s" }, "a/b", ""), /darwin-aarch64/);
});

// ---- Page wiring --------------------------------------------------------------------

test("Every element a page script looks up by id is on that page, or made by the shell", () => {
  const shared = new Set(["config.js", "core.js", "logic.js", "shell.js", "news.js", "signin.js"]);
  const fromShell = ["cx-content", "cx-actions", "cx-crumbs", "cx-news-button", "unit-switch", "unit-switch-top", "sign-out", "currency-switch", "cx-toasts", "fd-boot", "fd-boot-text", "fd-boot-actions"];
  const missing = [];
  for (const page of readdirSync(ui).filter((f) => f.endsWith(".html"))) {
    const html = readFileSync(new URL(page, ui), "utf8");
    const ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]).concat(fromShell));
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !shared.has(s));
    for (const src of scripts) {
      const code = readFileSync(new URL(src, ui), "utf8");
      for (const m of code.matchAll(/\.id = "([\w-]+)"/g)) ids.add(m[1]);
      const used = [...code.matchAll(/(?:getElementById|\bbyId|(?<![\w.])\$)\(\s*"#?([\w-]+)"\s*\)/g)].map((m) => m[1]);
      for (const id of new Set(used)) if (!ids.has(id)) missing.push(`${page} → ${src} looks up #${id}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("Export: CSV that Excel opens safely", () => {
  const csv = logic.toCsv(
    ["Client", "Note", "Amount"],
    [
      ["Osu Hotels, Ltd", 'Said "thanks"', "1200.50"],
      ["=HYPERLINK(\"x\")", "+ bonus for the team", -12.5],
      ["@risk", "-3.00", null],
      ["Two\nlines", true, undefined],
    ],
  );
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "Client,Note,Amount");
  assert.equal(lines[1], '"Osu Hotels, Ltd","Said ""thanks""",1200.50');
  // Formula-like text gets an apostrophe; negative numbers stay numbers.
  assert.equal(lines[2], `"'=HYPERLINK(""x"")",'+ bonus for the team,-12.5`);
  assert.equal(lines[3], "'@risk,-3.00,");
  assert.equal(lines[4], '"Two\nlines",Yes,');
  assert.ok(csv.endsWith("\r\n"));
});

test("Export: file names are short and plain", () => {
  assert.equal(logic.exportName("Invoices", "GMK", "2026-11-30"), "Invoices-GMK-2026-11-30.csv");
  assert.equal(logic.exportName("Overdue invoices", "", ""), "Overdue-invoices.csv");
  assert.equal(logic.exportName("../../evil", "A/B", "x"), "evil-A-B-x.csv");
  assert.ok(logic.exportName("x".repeat(200), "P", "D").length <= 80);
});

test("Files: names the desktop can save", () => {
  assert.equal(logic.diskName("Print Shop quote (2).pdf"), "Print-Shop-quote-2.pdf");
  assert.equal(logic.diskName("Reçu Accra.JPEG"), "Recu-Accra.jpeg");
  assert.equal(logic.diskName("../../x.docx"), "x.docx");
  assert.equal(logic.diskName(".pdf"), "pdf");
  assert.ok(logic.diskName(`${"a".repeat(200)}.xlsx`).length <= 80);
  assert.ok(logic.diskName(`${"a".repeat(200)}.xlsx`).endsWith(".xlsx"));
});

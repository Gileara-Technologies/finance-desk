"use strict";

// The organisation: the org chart, offices and their holders, reporting lines, org units and
// departments, approval chains, and (for the people named) restricted records and the access audit.
const og = { data: null, chains: null, me: null, tab: "chart" };
const $g = (id) => document.getElementById(id);
const S = () => window.DeskShell;

const CLASS_LABEL = { independent_office: "Independent office", group_function: "Group function", business_unit: "Business unit", department: "Department" };
const KIND_LABEL = { holding: "Holding company", subsidiary: "Subsidiary", component: "Component" };
const STEP_LABEL = { initiate: "Initiates", review: "Reviews", recommend: "Recommends", approve: "Approves", dual: "Both approve" };
const MODULE_LABEL = { finance: "Finance", hr: "HR", procurement: "Procurement" };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function button(text, cls, onclick) {
  const b = el("button", cls || "quiet cx-btn-sm", text);
  b.type = "button";
  b.onclick = () => Promise.resolve(onclick()).catch((err) => S().toast(err.message, "error"));
  return b;
}

function emptyRow(table, cols, text) {
  const tr = el("tr");
  const td = el("td", "muted", text);
  td.colSpan = cols;
  tr.append(td);
  table.querySelector("tbody").append(tr);
}

const entityName = (id) => (og.data.entities.find((e) => e.id === id) || {}).name || id;
const keeps = (unitId) => og.data.keeps.includes(unitId);
const keepsAny = () => og.data.keeps.length > 0;
const personName = (email) => {
  const p = og.data.people.find((x) => x.email.toLowerCase() === String(email || "").toLowerCase());
  return p ? p.name || p.email : email;
};
const peopleOptions = (blank = "Choose a person…") => [["", blank], ...og.data.people.map((p) => [p.email, `${p.name || p.email}${p.title ? ` · ${p.title}` : ""}`])];

function who(person) {
  const box = el("span", "org-person");
  if (!person) {
    box.append(el("span", "muted", "Vacant"));
    return box;
  }
  box.append(S().personAvatar(person.email, person.name), el("span", "", person.name || person.email));
  return box;
}

// ---- Tabs -----------------------------------------------------------------------------------

function tabs() {
  const list = [["chart", "Org chart"], ["offices", "Offices"], ["lines", "Reporting lines"], ["units", "Org units"], ["chains", "Approval chains"]];
  const v = og.me.vault || {};
  if (v.open || v.grants || v.audit) list.push(["vault", "Restricted records"]);
  const nav = $g("org-tabs");
  nav.replaceChildren();
  for (const [id, label] of list) {
    const b = el("button", `org-tab${og.tab === id ? " on" : ""}`, label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(og.tab === id));
    b.onclick = () => show(id);
    nav.append(b);
  }
}

function show(id) {
  og.tab = id;
  history.replaceState(null, "", `#${id}`);
  for (const s of document.querySelectorAll("[data-tab]")) s.hidden = s.dataset.tab !== id;
  tabs();
  if (id === "chains" && !og.chains) loadChains().catch((err) => { $g("chains-status").textContent = err.message; });
  if (id === "vault") paintVault().catch((err) => { $g("vault-status").textContent = err.message; });
}

// ---- Chart ----------------------------------------------------------------------------------

function officeLines(unitId, orgUnitId) {
  const list = el("ul", "org-offices");
  const offices = og.data.offices.filter((o) => (orgUnitId ? o.orgUnitId === orgUnitId : o.unitId === unitId && !o.orgUnitId));
  for (const o of offices) {
    const li = el("li");
    li.append(el("span", "org-office-title", o.title), who(o.holder));
    list.append(li);
  }
  return offices.length ? list : null;
}

function chartNode(entity) {
  const li = el("li");
  const card = el("div", `org-node ${entity.kind}`);
  card.append(el("span", "org-kind", KIND_LABEL[entity.kind] || entity.kind), el("strong", "", entity.name));
  if (entity.legalName && entity.legalName !== entity.name) card.append(el("span", "muted small", entity.legalName));
  const offices = officeLines(entity.id, null);
  if (offices) card.append(offices);
  li.append(card);
  const kids = el("ul");
  const units = og.data.orgUnits.filter((u) => u.unitId === entity.id && !u.parentId && u.active);
  const independent = units.filter((u) => u.classification === "independent_office");
  const others = units.filter((u) => u.classification !== "independent_office");
  if (independent.length) {
    const g = el("li");
    const box = el("div", "org-node independent");
    box.append(el("span", "org-kind", "Independent offices"), el("strong", "", "Report to the Board Chairperson"));
    const inner = el("ul", "org-units");
    for (const u of independent) inner.append(orgUnitItem(u));
    box.append(inner);
    g.append(box);
    kids.append(g);
  }
  if (others.length) {
    const g = el("li");
    const box = el("div", "org-node functions");
    box.append(el("span", "org-kind", entity.kind === "holding" ? "Group functions" : "Units"), el("strong", "", entity.kind === "holding" ? "Serve every company" : entity.name));
    const inner = el("ul", "org-units");
    for (const u of others) inner.append(orgUnitItem(u));
    box.append(inner);
    g.append(box);
    kids.append(g);
  }
  for (const child of og.data.entities.filter((e) => e.parentId === entity.id && e.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))) kids.append(chartNode(child));
  if (kids.childElementCount) li.append(kids);
  return li;
}

function orgUnitItem(u) {
  const li = el("li");
  li.append(el("span", "org-unit-name", u.name));
  const offices = officeLines(null, u.id);
  if (offices) li.append(offices);
  return li;
}

function paintChart() {
  const host = $g("chart-host");
  host.replaceChildren();
  const roots = og.data.entities.filter((e) => !e.parentId);
  const tree = el("ul", "org-tree");
  for (const r of roots) tree.append(chartNode(r));
  host.append(tree);
}

// ---- Offices --------------------------------------------------------------------------------

function paintOffices() {
  const filter = $g("office-filter");
  if (filter.options.length === 1) for (const e of og.data.entities) filter.append(new Option(e.name, e.id));
  const f = filter.value;
  const table = $g("offices-table");
  const body = table.querySelector("tbody");
  body.replaceChildren();
  const list = og.data.offices.filter((o) => !f || o.unitId === f);
  for (const o of list) {
    const tr = el("tr");
    const title = el("td", "wrap");
    title.append(el("strong", "", o.title));
    if (o.independent) title.append(el("div", "muted small", "Independent: reports to the Board"));
    const holder = el("td");
    holder.append(who(o.holder));
    if (o.next) holder.append(el("div", "muted small", `${o.next.name || o.next.email} from ${o.next.from}`));
    const act = el("td", "row-actions");
    if (keeps(o.unitId)) {
      act.append(button(o.holder ? "Change" : "Appoint", "quiet cx-btn-sm", () => appoint(o)));
      if (o.holder) act.append(button("Leave empty", "quiet cx-btn-sm", () => vacate(o)));
    }
    tr.append(title, el("td", "", entityName(o.unitId)), holder, el("td", "", o.holder ? o.holder.since : "-"), act);
    body.append(tr);
  }
  if (!list.length) emptyRow(table, 5, "No offices.");
  S().labelCells(table);
}

async function appoint(o) {
  const today = new Date().toISOString().slice(0, 10);
  const done = await S().formDialog(`${o.title}, ${entityName(o.unitId)}`, "Approvals that name this office go to whoever holds it. The person is told.", [
    { name: "email", label: "Held by", options: peopleOptions(), value: o.holder ? o.holder.email : "", focus: true },
    { name: "startsOn", label: "From", type: "date", value: today, attrs: { required: "" } },
  ], "Appoint", (v) => {
    if (!v.email) throw new Error("Choose who holds the office");
    return S().call("PUT", `/api/org/offices/${encodeURIComponent(o.id)}/holder`, v, "");
  });
  if (done) {
    S().toast(`${done.holder.name || done.holder.email} holds the office from ${done.startsOn}.`, "success");
    await load();
  }
}

async function vacate(o) {
  if (!(await S().formDialog(`Leave ${o.title} of ${entityName(o.unitId)} empty from today?`, "Approvals that name this office will wait until someone is appointed.", [], "Leave it empty", () => true))) return;
  await S().call("POST", `/api/org/offices/${encodeURIComponent(o.id)}/vacate`, {}, "");
  await load();
}

// ---- Reporting lines ------------------------------------------------------------------------

function paintLines() {
  const q = $g("lines-search").value.trim().toLowerCase();
  const table = $g("lines-table");
  const body = table.querySelector("tbody");
  body.replaceChildren();
  const ops = new Map(og.data.lines.filter((l) => l.line === "operational").map((l) => [l.email.toLowerCase(), l]));
  const fun = new Map(og.data.lines.filter((l) => l.line === "functional").map((l) => [l.email.toLowerCase(), l]));
  const count = new Map();
  for (const l of og.data.lines) if (l.line === "operational") count.set(l.manager.toLowerCase(), (count.get(l.manager.toLowerCase()) || 0) + 1);
  const people = og.data.people.filter((p) => !q || `${p.name} ${p.email} ${p.title}`.toLowerCase().includes(q));
  for (const p of people) {
    const key = p.email.toLowerCase();
    const tr = el("tr");
    const person = el("td", "wrap");
    person.append(who(p));
    if (p.title) person.append(el("div", "muted small", p.title));
    const op = ops.get(key);
    const fn = fun.get(key);
    const opCell = el("td");
    opCell.append(op ? who({ email: op.manager, name: op.managerName }) : el("span", "muted", "Not set"));
    const fnCell = el("td");
    if (fn) {
      fnCell.append(who({ email: fn.manager, name: fn.managerName }));
      if (fn.functionName) fnCell.append(el("div", "muted small", fn.functionName));
    } else fnCell.append(el("span", "muted", "-"));
    const act = el("td", "row-actions");
    if (keepsAny()) act.append(button("Set", "quiet cx-btn-sm", () => editLine(p.email)));
    tr.append(person, opCell, fnCell, el("td", "num", String(count.get(key) || 0)), act);
    body.append(tr);
  }
  if (!people.length) emptyRow(table, 5, "No one matches.");
  S().labelCells(table);
}

async function editLine(email = "") {
  const op = og.data.lines.find((l) => l.line === "operational" && l.email.toLowerCase() === email.toLowerCase());
  const today = new Date().toISOString().slice(0, 10);
  const done = await S().formDialog("Set a reporting line", "From the date given, the person reports to this manager on that line. Whoever they reported to before hands over that day.", [
    { name: "email", label: "Person", options: peopleOptions(), value: email, focus: !email },
    { name: "line", label: "Line", options: [["operational", "Operational: their line manager"], ["functional", "Functional: their functional supervisor"]] },
    { name: "manager", label: "Reports to", options: [["", "No one (end this line)"], ...peopleOptions().slice(1)], value: op ? op.manager : "", focus: Boolean(email) },
    { name: "functionName", label: "Group function (functional lines)", attrs: { maxlength: "60", placeholder: "e.g. Finance" } },
    { name: "startsOn", label: "From", type: "date", value: today, attrs: { required: "" } },
  ], "Save", async (v) => {
    if (!v.email) throw new Error("Choose the person");
    if (!v.manager) return S().call("POST", "/api/org/lines/end", { email: v.email, line: v.line }, "");
    return S().call("PUT", "/api/org/lines", v, "");
  });
  if (done) {
    S().toast("Reporting line saved.", "success");
    await load();
  }
}

// ---- Org units ------------------------------------------------------------------------------

function paintUnits() {
  const table = $g("units-table");
  const body = table.querySelector("tbody");
  body.replaceChildren();
  for (const u of og.data.orgUnits) {
    const tr = el("tr", u.active ? "" : "muted-row");
    const act = el("td", "row-actions");
    if (keeps(u.unitId)) act.append(button("Edit", "quiet cx-btn-sm", () => editUnit(u)));
    tr.append(el("td", "mono", u.code), el("td", "wrap", `${u.name}${u.active ? "" : " (retired)"}`), el("td", "", CLASS_LABEL[u.classification] || u.classification), el("td", "", entityName(u.unitId)), el("td", "", og.data.officeKinds[u.reportsTo] || "-"), act);
    body.append(tr);
  }
  if (!og.data.orgUnits.length) emptyRow(table, 6, "No org units yet.");
  S().labelCells(table);
  const depts = $g("dept-list");
  depts.replaceChildren();
  for (const d of og.data.departments.filter((x) => x.active)) {
    const chip = el("span", "chip");
    chip.append(el("strong", "mono", d.code), document.createTextNode(` ${d.name}`));
    depts.append(chip);
  }
  $g("unit-add").hidden = !keepsAny();
}

async function editUnit(u = null) {
  const entityOptions = og.data.entities.filter((e) => keeps(e.id)).map((e) => [e.id, e.name]);
  const done = await S().formDialog(u ? `Edit ${u.name}` : "Add an org unit", "A group function, independent office or business unit inside one of the companies.", [
    { name: "name", label: "Name", value: u ? u.name : "", attrs: { required: "", maxlength: "80" }, focus: true },
    { name: "code", label: "Code", value: u ? u.code : "", attrs: { required: "", maxlength: "24", placeholder: "e.g. ORG-GIL-MKT" } },
    { name: "classification", label: "What it is", options: Object.entries(CLASS_LABEL), value: u ? u.classification : "business_unit" },
    { name: "unitId", label: "Sits in", options: entityOptions, value: u ? u.unitId : entityOptions[0] && entityOptions[0][0] },
    { name: "parentId", label: "Under", options: [["", "Directly under the company"], ...og.data.orgUnits.filter((x) => !u || x.id !== u.id).map((x) => [x.id, `${x.name} (${entityName(x.unitId)})`])], value: u ? u.parentId || "" : "" },
    { name: "reportsTo", label: "Reports to", options: [["", "-"], ...Object.entries(og.data.officeKinds)], value: u ? u.reportsTo : "" },
    { name: "active", label: "In use", type: "checkbox", value: u ? u.active : true },
  ], "Save", (v) => S().call("POST", "/api/org/units", { ...v, id: u ? u.id : undefined }, ""));
  if (done) await load();
}

// ---- Approval chains ------------------------------------------------------------------------

async function loadChains() {
  og.chains = await S().call("GET", "/api/approvals", undefined, "");
  paintChains();
  paintTry();
}

function whoText(w) {
  if (w === "requester") return "The person who starts it";
  if (w === "rel:operational") return "Their line manager";
  if (w === "rel:functional") return "Their functional supervisor";
  if (w.startsWith("office:")) return og.chains.offices[w.slice(7)] || w;
  const r = og.chains.roles.find((x) => x.id === w);
  return r ? r.label : w;
}

function conditionsText(c, only = false) {
  const out = [];
  if (c.categories) out.push(`for ${c.categories.join(" or ")} staff`);
  if (c.budgeted === true) out.push("within budget");
  if (c.budgeted === false) out.push("outside the budget");
  if (c.independentOffice) out.push("for independent offices");
  if (c.minDays !== undefined) out.push(`${c.minDays} days or more`);
  if (c.minAmount) out.push(`GHS ${c.minAmount} or more`);
  if (c.maxAmount) out.push(`up to GHS ${c.maxAmount}`);
  if (c.flags) out.push(c.flags.map((f) => f.replace(/_/g, " ")).join(", "));
  return out.length ? `Used ${out.join(", ")}` : only ? "Used for every case" : "Used otherwise";
}

function paintChains() {
  const host = $g("chains-host");
  host.replaceChildren();
  const m = $g("chain-module").value;
  const byArea = new Map();
  for (const c of og.chains.chains.filter((x) => !m || x.module === m)) {
    if (!byArea.has(c.area)) byArea.set(c.area, []);
    byArea.get(c.area).push(c);
  }
  for (const [area, list] of byArea) {
    const info = og.chains.areas[area] || { title: area, module: list[0].module };
    const group = el("section", "chain-area");
    const head = el("div", "chain-area-head");
    head.append(el("h3", "", info.title), el("span", "chip", MODULE_LABEL[info.module] || info.module));
    if (og.chains.editable[info.module]) head.append(button("Add a chain", "quiet cx-btn-sm", () => editChain(null, area)));
    group.append(head);
    for (const c of list) group.append(chainCard(c, list.length === 1));
    host.append(group);
  }
  if (!byArea.size) host.append(el("p", "muted", "No chains."));
}

function chainCard(c, only = false) {
  const card = el("article", `chain-card${c.active ? "" : " off"}`);
  const top = el("div", "chain-head");
  const title = el("div");
  title.append(el("strong", "", c.title), el("div", "muted small", `${conditionsText(c.conditions, only)}${c.active ? "" : " · switched off"}`));
  const act = el("div", "row-actions");
  act.append(button("History", "quiet cx-btn-sm", () => chainHistoryDialog(c)));
  if (og.chains.editable[c.module]) act.append(button("Edit", "quiet cx-btn-sm", () => editChain(c)));
  top.append(title, act);
  const steps = el("ol", "chain-steps");
  for (const st of c.steps) {
    const li = el("li", `step-${st.kind}`);
    li.append(el("span", "chain-kind", STEP_LABEL[st.kind] || st.kind), el("span", "chain-label", st.label), el("span", "muted small", st.who.map(whoText).join(" + ")));
    if (st.note) li.append(el("span", "muted small block", st.note));
    steps.append(li);
  }
  card.append(top, steps);
  if (c.recordKeeper) card.append(el("p", "muted small", `Record kept by: ${whoText(c.recordKeeper)}`));
  return card;
}

function whoOptions() {
  return [
    ["requester", "The person who starts it"],
    ["rel:operational", "Their line manager"],
    ["rel:functional", "Their functional supervisor"],
    ...Object.entries(og.chains.offices).map(([k, t]) => [`office:${k}`, t]),
    ...og.chains.roles.map((r) => [r.id, `Role: ${r.label}`]),
  ];
}

function stepRow(st) {
  const row = el("div", "chain-edit-step");
  const kind = el("select");
  kind.setAttribute("aria-label", "What this step does");
  for (const [v, t] of Object.entries(STEP_LABEL)) kind.append(new Option(t, v));
  kind.value = st.kind || "review";
  const whoA = el("select");
  whoA.setAttribute("aria-label", "Who acts");
  const whoB = el("select");
  whoB.setAttribute("aria-label", "And (for two)");
  whoB.append(new Option("(only one)", ""));
  for (const [v, t] of whoOptions()) {
    whoA.append(new Option(t, v));
    whoB.append(new Option(t, v));
  }
  whoA.value = (st.who || [])[0] || "requester";
  whoB.value = (st.who || [])[1] || "";
  const label = el("input");
  label.maxLength = 120;
  label.placeholder = "What happens, in words";
  label.value = st.label || "";
  label.setAttribute("aria-label", "Step description");
  const drop = button("Remove", "quiet cx-btn-sm", () => row.remove());
  if (st.key) {
    drop.disabled = true;
    drop.title = "Centra looks this step up; change who holds it instead";
  }
  row.dataset.key = st.key || "";
  row.dataset.note = st.note || "";
  row.append(kind, whoA, whoB, label, drop);
  row.read = () => ({ kind: kind.value, who: [whoA.value, whoB.value].filter(Boolean), label: label.value.trim(), key: row.dataset.key || undefined, note: row.dataset.note || undefined });
  return row;
}

async function editChain(c, area = null) {
  const steps = el("div", "chain-edit-steps");
  for (const st of c ? c.steps : [{ kind: "initiate", who: ["requester"], label: "" }, { kind: "approve", who: ["rel:operational"], label: "" }]) steps.append(stepRow(st));
  const add = button("Add a step", "quiet cx-btn-sm", () => steps.append(stepRow({ kind: "review", who: ["requester"] })));
  const wrap = el("div", "field chain-steps-field");
  wrap.append(el("span", "", "Steps, in order: what each does, who acts (two for a dual approval), and the step in words"), steps, add);
  const cond = c ? c.conditions : {};
  const done = await S().formDialog(c ? `Edit: ${c.title}` : `Add a chain: ${(og.chains.areas[area] || {}).title || area}`, "The change takes effect for new cases at once and is recorded with what it replaced.", [
    { name: "title", label: "Name", value: c ? c.title : "", attrs: { required: "", maxlength: "100" }, focus: true },
    { node: wrap },
    { heading: "When this chain is used (leave blank for every case)" },
    { name: "categories", label: "Staff categories (comma separated: subsidiary, group, executive)", value: (cond.categories || []).join(", ") },
    { name: "budgeted", label: "Budget", options: [["", "Either"], ["yes", "Within budget"], ["no", "Outside the budget"]], value: cond.budgeted === true ? "yes" : cond.budgeted === false ? "no" : "" },
    { name: "independentOffice", label: "Only for independent offices", type: "checkbox", value: Boolean(cond.independentOffice) },
    { name: "minAmount", label: "From this amount (GHS)", value: cond.minAmount || "", attrs: { inputmode: "decimal" } },
    { name: "minDays", label: "From this many days", type: "number", value: cond.minDays ?? "", attrs: { min: "0", max: "366" } },
    { name: "flags", label: "Flags (comma separated, e.g. unpaid, suspension, off cycle)", value: (cond.flags || []).join(", ") },
    { name: "sort", label: "Order (lower is checked first)", type: "number", value: c ? c.sort : 50 },
    { name: "recordKeeper", label: "Record kept by", options: [["", "-"], ...whoOptions().filter(([v]) => v !== "requester")], value: c ? c.recordKeeper : "" },
    { name: "active", label: "In use", type: "checkbox", value: c ? c.active : true },
  ], "Save", (v) => {
    const list = (t) => t.split(",").map((x) => x.trim()).filter(Boolean);
    const payload = {
      area: c ? c.area : area,
      title: v.title,
      steps: [...steps.children].map((r) => r.read()),
      conditions: {
        categories: list(v.categories),
        budgeted: v.budgeted === "yes" ? true : v.budgeted === "no" ? false : undefined,
        independentOffice: v.independentOffice || undefined,
        minAmount: v.minAmount || undefined,
        minDays: v.minDays === "" ? undefined : Number(v.minDays),
        flags: list(v.flags),
      },
      sort: Number(v.sort),
      recordKeeper: v.recordKeeper,
      active: v.active,
    };
    return c ? S().call("PUT", `/api/approvals/${encodeURIComponent(c.id)}`, payload, "") : S().call("POST", "/api/approvals", payload, "");
  }, { wide: true });
  if (done) {
    S().toast("Chain saved.", "success");
    await loadChains();
  }
}

async function chainHistoryDialog(c) {
  const h = await S().call("GET", `/api/approvals/${encodeURIComponent(c.id)}/history`, undefined, "");
  const list = el("ol", "chain-history");
  for (const x of h.changes) {
    const li = el("li");
    li.append(el("strong", "", `${String(x.at).slice(0, 16).replace("T", " ")} · ${x.byName}`), el("div", "muted small", x.before ? `${x.after.steps.length} steps (was ${x.before.steps.length}): ${x.after.steps.map((s) => s.label).join(" → ")}` : "Added"));
    list.append(li);
  }
  if (!h.changes.length) list.append(el("li", "muted", "Not changed since Centra set it up from the authority matrix."));
  await S().formDialog(`History: ${c.title}`, "", [{ node: list }], "Close", () => true);
}

function paintTry() {
  const host = $g("chain-try");
  host.replaceChildren();
  const details = el("details");
  details.append(el("summary", "", "Who would approve? Try a case"));
  const form = el("form", "chain-try-form");
  const area = el("select");
  area.setAttribute("aria-label", "Decision");
  for (const [k, a] of Object.entries(og.chains.areas)) area.append(new Option(a.title, k));
  const subject = el("select");
  subject.setAttribute("aria-label", "For whom");
  subject.append(new Option("For me", ""));
  for (const p of og.data.people) subject.append(new Option(p.name || p.email, p.email));
  const amount = el("input");
  amount.placeholder = "Amount (GHS)";
  amount.inputMode = "decimal";
  amount.setAttribute("aria-label", "Amount");
  const days = el("input");
  days.type = "number";
  days.placeholder = "Days";
  days.setAttribute("aria-label", "Days");
  const go = el("button", "cx-btn cx-btn-primary cx-btn-sm", "Show the chain");
  go.type = "submit";
  const out = el("div", "chain-try-out");
  form.append(area, subject, amount, days, go);
  form.onsubmit = async (event) => {
    event.preventDefault();
    out.replaceChildren(el("p", "muted", "Working it out…"));
    try {
      const r = await S().call("POST", "/api/approvals/resolve", { area: area.value, unitId: S().unitId(), subject: subject.value || undefined, facts: { amount: amount.value || undefined, days: days.value ? Number(days.value) : undefined, budgeted: true } }, "");
      out.replaceChildren();
      if (!r) {
        out.append(el("p", "muted", "No chain applies to that case."));
        return;
      }
      out.append(el("p", "", `${r.chain.title} in ${S().current.name}:`));
      const ol = el("ol", "chain-steps");
      for (const st of r.steps) {
        const li = el("li", `step-${st.kind}`);
        li.append(el("span", "chain-kind", STEP_LABEL[st.kind]), el("span", "chain-label", st.label));
        li.append(el("span", "small", st.groups.map((g) => (g.people.length ? `${g.label}: ${(g.names || g.people).slice(0, 4).join(", ")}${g.people.length > 4 ? "…" : ""}` : `${g.label}: nobody yet`)).join(" · ")));
        if (st.unfilled.length) li.classList.add("unfilled");
        ol.append(li);
      }
      out.append(ol);
    } catch (err) {
      out.replaceChildren(el("p", "status-line", err.message));
    }
  };
  details.append(form, out);
  host.append(details);
}

// ---- Restricted records ---------------------------------------------------------------------

async function paintVault() {
  const v = og.me.vault || {};
  const openHost = $g("vault-open");
  openHost.replaceChildren();
  if (v.open) {
    const box = el("div", "vault-box");
    box.append(el("h3", "", "Open a person's restricted record"), el("p", "muted small", v.open === "all" ? "You can open and correct every field." : "As an HR admin you see the emergency contacts only."));
    const form = el("form", "vault-form");
    const person = el("select");
    person.setAttribute("aria-label", "Person");
    for (const [val, t] of peopleOptions()) person.append(new Option(t, val));
    const reason = el("input");
    reason.placeholder = "Why you are opening it (logged)";
    reason.maxLength = 200;
    reason.required = true;
    reason.setAttribute("aria-label", "Reason");
    const go = el("button", "cx-btn cx-btn-primary cx-btn-sm", "Open");
    go.type = "submit";
    const out = el("div", "vault-out");
    form.append(person, reason, go);
    form.onsubmit = async (event) => {
      event.preventDefault();
      try {
        if (!person.value) throw new Error("Choose the person");
        const r = await S().call("POST", "/api/vault/open", { email: person.value, reason: reason.value }, "");
        showRecord(out, r, person.value, reason.value, v.open === "all");
      } catch (err) {
        out.replaceChildren(el("p", "status-line", err.message));
      }
    };
    box.append(form, out);
    openHost.append(box);
  }
  const grantsHost = $g("vault-grants");
  grantsHost.replaceChildren();
  if (v.grants || v.audit) {
    const g = await S().call("GET", "/api/vault/grants", undefined, "");
    const box = el("div", "vault-box");
    box.append(el("h3", "", "Who can open restricted records"));
    const list = el("ul", "vault-grants");
    for (const p of g.grants) {
      const li = el("li");
      li.append(who(p), el("span", "muted small", `${p.title || ""} · since ${String(p.grantedAt).slice(0, 10)}`));
      if (g.canGrant) li.append(button("Remove", "quiet cx-btn-sm", async () => {
        await S().call("POST", "/api/vault/grants/revoke", { email: p.email }, "");
        await paintVault();
      }));
      list.append(li);
    }
    if (!g.grants.length) list.append(el("li", "muted", "No one yet. Name the people the group's classification allows (e.g. Head of HR, CISO, compliance)."));
    box.append(list);
    if (g.canGrant) box.append(button("Give access", "cx-btn cx-btn-secondary cx-btn-sm", async () => {
      const done = await S().formDialog("Give access to restricted records", "They can then open anyone's restricted record, giving a reason each time. Every opening is logged.", [{ name: "email", label: "Person", options: peopleOptions(), focus: true }], "Give access", (val) => {
        if (!val.email) throw new Error("Choose the person");
        return S().call("POST", "/api/vault/grants", val, "");
      });
      if (done) await paintVault();
    }));
    grantsHost.append(box);
  }
  const auditHost = $g("vault-audit");
  auditHost.replaceChildren();
  if (v.audit) {
    const box = el("div", "vault-box");
    box.append(el("h3", "", "Access audit"), el("p", "muted small", "Every opening and change of someone else's restricted record, for the CISO and Internal Audit. The last three months by default."));
    const form = el("form", "vault-form");
    const from = el("input");
    from.type = "date";
    from.setAttribute("aria-label", "From");
    const to = el("input");
    to.type = "date";
    to.setAttribute("aria-label", "To");
    const go = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Show");
    go.type = "submit";
    form.append(from, to, go);
    const table = el("table", "group-table");
    table.innerHTML = "<thead><tr><th>When</th><th>Who</th><th>Whose record</th><th>What</th><th>Reason</th></tr></thead><tbody></tbody>";
    const scroll = el("div", "table-scroll");
    scroll.append(table);
    const fill = async () => {
      const a = await S().call("GET", `/api/vault/audit?from=${encodeURIComponent(from.value)}&to=${encodeURIComponent(to.value)}`, undefined, "");
      from.value = a.from;
      to.value = a.to;
      const body = table.querySelector("tbody");
      body.replaceChildren();
      for (const e of a.entries) {
        const tr = el("tr");
        tr.append(el("td", "", String(e.at).slice(0, 16).replace("T", " ")), el("td", "wrap", e.readerName), el("td", "wrap", e.subjectName), el("td", "wrap", `${e.action === "update" ? "Changed" : "Opened"}${e.fields.length ? ` (${e.fields.length} fields)` : ""}`), el("td", "wrap", e.reason));
        body.append(tr);
      }
      if (!a.entries.length) emptyRow(table, 5, "No one opened a restricted record in this period.");
      S().labelCells(table);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      fill().catch((err) => { $g("vault-status").textContent = err.message; });
    };
    box.append(form, scroll);
    auditHost.append(box);
    await fill();
    S().addExport([{ label: "Access audit", run: async () => {
      const a = await S().call("GET", `/api/vault/audit?from=${encodeURIComponent(from.value)}&to=${encodeURIComponent(to.value)}`, undefined, "");
      return { name: "Restricted-access-audit", headers: ["When", "Who", "Whose record", "What", "Fields", "Reason"], rows: a.entries.map((e) => [String(e.at).slice(0, 16), e.readerName, e.subjectName, e.action, e.fields.join(" "), e.reason]) };
    } }]);
  }
}

function showRecord(out, r, email, reason, canEdit) {
  out.replaceChildren();
  const form = el("form", "vault-record");
  const inputs = {};
  for (const f of r.fields) {
    const label = el("label", "field");
    const input = el(f.key === "notes" || f.key === "homeAddress" ? "textarea" : "input");
    if (f.key === "dateOfBirth") input.type = "date";
    input.value = f.value;
    input.readOnly = !canEdit;
    inputs[f.key] = input;
    label.append(document.createTextNode(f.label), input);
    form.append(label);
  }
  form.append(el("p", "muted small", r.updatedAt ? `Last changed ${String(r.updatedAt).slice(0, 10)}${r.updatedBy ? ` by ${personName(r.updatedBy)}` : ""}.` : "Nothing recorded yet."));
  if (canEdit) {
    const save = el("button", "cx-btn cx-btn-primary cx-btn-sm", "Save changes");
    save.type = "submit";
    form.append(save);
    form.onsubmit = async (event) => {
      event.preventDefault();
      const fields = {};
      for (const f of r.fields) if (inputs[f.key].value !== f.value) fields[f.key] = inputs[f.key].value;
      if (!Object.keys(fields).length) return;
      try {
        await S().call("PUT", "/api/vault/record", { email, reason, fields }, "");
        S().toast("Saved. The change is in the access audit.", "success");
      } catch (err) {
        S().toast(err.message, "error");
      }
    };
  }
  out.append(form);
}

// ---- Loading --------------------------------------------------------------------------------

async function load() {
  og.data = await S().call("GET", "/api/org", undefined, "");
  paintChart();
  paintOffices();
  paintLines();
  paintUnits();
}

window.startDesk = async () => {
  const unit = await S().load();
  if (!unit) return;
  og.me = S().me || (await S().call("GET", "/api/me", undefined, ""));
  $g("office-filter").onchange = paintOffices;
  $g("lines-search").oninput = paintLines;
  $g("line-add").onclick = () => editLine().catch((err) => S().toast(err.message, "error"));
  $g("unit-add").onclick = () => editUnit().catch((err) => S().toast(err.message, "error"));
  $g("chain-module").onchange = () => og.chains && paintChains();
  await load();
  $g("line-add").hidden = !keepsAny();
  const wanted = location.hash.slice(1);
  const TABS = ["chart", "offices", "lines", "units", "chains", "vault"];
  show(TABS.includes(wanted) ? wanted : "chart");
  addEventListener("hashchange", () => {
    const next = location.hash.slice(1);
    if (TABS.includes(next) && next !== og.tab) show(next);
  });
  addEventListener("centra:changed", (event) => {
    if ((event.detail || []).some((c) => c.kind === "org")) load().catch(() => undefined);
  });
};

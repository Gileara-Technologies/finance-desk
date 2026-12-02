"use strict";

// The unit's budget for a year: lines phased by month, and what expenditure requests have
// requested, committed and spent against each spend line.
let lines = [];
let year = null;
/** The budget on screen, for Export. */
let lastBudget = null;

const byId = (id) => document.getElementById(id);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function status(text) {
  byId("budget-status").textContent = text || "";
}

function cell(row, content, className) {
  const td = document.createElement("td");
  if (className) td.className = className;
  if (content instanceof Node) td.append(content);
  else td.textContent = content ?? "";
  row.append(td);
  return td;
}

function smallButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet";
  button.textContent = label;
  button.onclick = () => onClick(button);
  return button;
}

function paint(data) {
  year = data.year;
  lastBudget = data;
  lines = data.lines || [];
  byId("budget-eyebrow").textContent = `Budget · ${data.unitName}`;
  byId("budget-note").textContent = data.assumption;
  byId("budget-control").value = data.control;
  const canEdit = window.DeskShell.atLeast("finance");
  byId("line-add").hidden = !canEdit;
  byId("budget-control").disabled = !canEdit;

  const kpis = byId("budget-kpis");
  kpis.replaceChildren();
  const spendLines = lines.filter((l) => l.kind === "spend");
  const used = spendLines.reduce((s, l) => s + Number(l.committed) + Number(l.spent), 0);
  for (const [label, value, sub] of [
    ["Income budget", data.budget.income, `Invoiced so far ${fmt(data.actual.income)}`],
    ["Spend budget", data.budget.spend, `Committed and spent ${fmt(used)}`],
    ["Spend left for the year", Number(data.budget.spend) - used, spendLines.filter((l) => Number(l.leftToDate) < 0).length ? `${spendLines.filter((l) => Number(l.leftToDate) < 0).length} line(s) over budget to date` : "No line is over budget to date"],
    ["Spend not on a line", data.unlinkedSpend, "Requests that name no budget line"],
  ]) {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = `GHS ${fmt(value)}`;
    box.children[2].textContent = sub;
    kpis.append(box);
  }

  const body = byId("budget-table").querySelector("tbody");
  body.replaceChildren();
  lines.forEach((line, index) => {
    const tr = document.createElement("tr");
    const name = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = line.name;
    const kind = document.createElement("span");
    kind.className = `chip ${line.kind === "income" ? "ok" : ""}`;
    kind.textContent = line.kind === "income" ? "Income" : "Spend";
    name.append(strong, " ", kind);
    cell(tr, name, "wrap");
    cell(tr, fmt(line.amount), "num");
    cell(tr, fmt(line.toDate), "num");
    const spend = line.kind === "spend";
    cell(tr, spend ? fmt(line.requested) : "", "num");
    cell(tr, spend ? fmt(line.committed) : "", "num");
    cell(tr, spend ? fmt(line.spent) : "", "num");
    const left = cell(tr, spend ? fmt(line.leftToDate) : "", "num");
    if (spend && Number(line.leftToDate) < 0) left.classList.add("over");
    const actions = document.createElement("div");
    actions.className = "suggest";
    if (canEdit) actions.append(smallButton("Edit", () => editLine(index)), smallButton("Remove", (b) => removeLine(index, b)));
    cell(tr, actions);
    body.append(tr);
  });
  if (!lines.length) {
    const tr = document.createElement("tr");
    const td = cell(tr, canEdit ? "No budget for this year yet. Add the income and spend lines." : "No budget for this year yet.");
    td.colSpan = 8;
    td.className = "muted";
    body.append(tr);
  }

  const table = byId("month-table");
  const head = document.createElement("tr");
  for (const h of ["Line", ...MONTHS]) {
    const th = document.createElement("th");
    th.textContent = h;
    if (h !== "Line") th.className = "num";
    head.append(th);
  }
  table.tHead.replaceChildren(head);
  table.tBodies[0].replaceChildren();
  for (const line of spendLines) {
    const plan = document.createElement("tr");
    cell(plan, `${line.name}: plan`, "wrap");
    line.months.forEach((m) => cell(plan, fmt(m), "num"));
    const paid = document.createElement("tr");
    paid.className = "muted";
    cell(paid, "paid", "wrap");
    line.spentByMonth.forEach((m, i) => {
      const td = cell(paid, Number(m) ? fmt(m) : "-", "num");
      if (Number(m) > Number(line.months[i])) td.classList.add("over");
    });
    table.tBodies[0].append(plan, paid);
  }
  byId("budget-months").hidden = !spendLines.length;
}

async function save(next, done) {
  if (!next.length) {
    status("A budget needs at least one line. Add the new line first, then remove this one.");
    return false;
  }
  await window.DeskShell.call("PUT", "/api/budget", { year, control: byId("budget-control").value, lines: next.map(({ name, kind, amount, months }) => ({ name, kind, amount, months })) });
  paint(await window.DeskShell.call("GET", `/api/budget?year=${year}`));
  status(done);
  return true;
}

async function removeLine(index, button) {
  button.disabled = true;
  try {
    const name = lines[index].name;
    await save(lines.filter((_, i) => i !== index), `${name} removed.`);
  } catch (err) {
    status(err.message);
    button.disabled = false;
  }
}

/** Add or change a line: its name, kind, and either an annual amount spread evenly or twelve months. */
async function editLine(index = -1) {
  const line = index >= 0 ? lines[index] : { name: "", kind: "spend", amount: "", months: Array(12).fill("") };
  const fields = [
    { name: "name", label: "Line name", value: line.name, attrs: { required: "", maxlength: "80", placeholder: "Printing and stationery" }, focus: true },
    { name: "kind", label: "Kind", value: line.kind, options: [["spend", "Spend"], ["income", "Income"]] },
    { name: "amount", label: "Amount for the year (GHS)", value: line.amount, attrs: { inputmode: "decimal" }, hint: "Leave the months empty to spread this evenly. Or fill in the months and leave this empty." },
    { name: "even", label: "Spread the year's amount evenly over the months", type: "checkbox", value: index < 0 },
    { heading: "By month (GHS)" },
    ...MONTHS.map((m, i) => ({ name: `m${i}`, label: m, value: index >= 0 ? line.months[i] : "", attrs: { inputmode: "decimal" } })),
  ];
  const result = await window.DeskShell.formDialog(index >= 0 ? `Change ${line.name}` : "Add a budget line", "", fields, "Save line", async (v) => {
    const months = MONTHS.map((_, i) => String(v[`m${i}`] || "").replaceAll(",", "").trim());
    const filled = months.some((m) => m !== "");
    const next = { name: v.name, kind: v.kind, amount: String(v.amount || "").replaceAll(",", "").trim() };
    if (!v.even && filled) next.months = months.map((m) => m || "0");
    else if (!next.amount) throw new Error("Enter the amount for the year, or the amounts by month.");
    const list = index >= 0 ? lines.map((l, i) => (i === index ? next : l)) : [...lines, next];
    await save(list, index >= 0 ? `${next.name} changed.` : `${next.name} added.`);
  }, { wide: true });
  return result;
}

async function load(y) {
  paint(await window.DeskShell.call("GET", `/api/budget${y ? `?year=${y}` : ""}`));
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const now = new Date().getFullYear();
  const pick = byId("budget-year");
  for (let y = now + 1; y >= now - 3; y--) pick.append(new Option(String(y), String(y)));
  pick.value = String(now);
  pick.onchange = () => load(pick.value).catch((e) => status(e.message));
  byId("line-add").onclick = () => editLine().catch((e) => status(e.message));
  byId("budget-control").onchange = async () => {
    try {
      await save(lines, byId("budget-control").value === "block" ? "Requests that would go over a line's budget to date are now stopped." : "Requests that would go over are now flagged, not stopped.");
    } catch (err) {
      status(err.message);
    }
  };
  await load(now);
  byId("project-add").hidden = !window.DeskShell.atLeast("finance");
  byId("project-add").onclick = () => editProject().catch((e) => status(e.message));
  await loadProjects().catch((e) => status(e.message));
  window.DeskShell.addExport([{
    label: "Budget",
    run: () => {
      const b = lastBudget;
      return {
        name: `Budget-for-${b.year}`,
        headers: ["Line", "Kind", "Year (GHS)", ...MONTHS.map((m) => `${m} (GHS)`), "To date (GHS)", "Requested (GHS)", "Committed (GHS)", "Spent (GHS)", "Left for the year (GHS)"],
        rows: b.lines.map((l) => [l.name, l.kind === "income" ? "Income" : "Spend", Number(l.amount), ...l.months.map(Number), Number(l.toDate), Number(l.requested), Number(l.committed), Number(l.spent), Number(l.left)]),
      };
    },
  }]);
};

let projectRows = [];
async function loadProjects() {
  const d = await window.DeskShell.call("GET", "/api/projects");
  projectRows = d.projects;
  const body = byId("projects-table").querySelector("tbody");
  body.replaceChildren();
  const canEdit = window.DeskShell.atLeast("finance");
  const standard = byId("project-standard");
  if (standard) {
    standard.hidden = !canEdit;
    standard.onclick = async () => {
      const done = await window.DeskShell.call("POST", "/api/projects/standard", {});
      status(done.made ? `Added ${done.made} cost centres: Finance, HR, Legal and administration, Procurement, IT, and one per service component.` : "The standard cost centres are already there.");
      await loadProjects();
    };
  }
  // Departments and components first, each followed by its projects; loose projects at the end.
  const KIND = { department: "Department", component: "Service component", project: "Project" };
  const tops = d.projects.filter((p) => p.category !== "project" || !p.parentId);
  const ordered = [];
  for (const t of tops.filter((p) => p.category !== "project")) {
    ordered.push([t, 0]);
    for (const c of d.projects.filter((p) => p.parentId === t.id)) ordered.push([c, 1]);
  }
  for (const t of tops.filter((p) => p.category === "project")) ordered.push([t, 0]);
  for (const [p, depth] of ordered) {
    const tr = document.createElement("tr");
    if (!p.active) tr.className = "muted";
    cell(tr, p.code);
    const name = document.createElement("div");
    if (depth) name.className = "cc-child";
    const kind = document.createElement("span");
    kind.className = "chip";
    kind.textContent = KIND[p.category] || (p.kind === "project" ? "Project" : "Cost centre");
    name.append(p.name, " ", kind);
    cell(tr, name, "wrap");
    cell(tr, fmt(p.budget), "num");
    cell(tr, p.kind === "project" ? fmt(p.income) : "", "num");
    cell(tr, fmt(p.spent), "num");
    cell(tr, fmt(p.committed), "num");
    const left = cell(tr, Number(p.budget) ? fmt(p.left) : "", "num");
    if (Number(p.budget) && Number(p.left) < 0) left.classList.add("over");
    cell(tr, p.kind === "project" ? fmt(p.margin) : "", "num");
    cell(tr, canEdit ? smallButton("Edit", () => editProject(p)) : "");
    body.append(tr);
  }
  if (!d.projects.length) {
    const tr = document.createElement("tr");
    const td = cell(tr, "No projects or cost centres yet.");
    td.colSpan = 9;
    td.className = "muted";
    body.append(tr);
  }
}

async function editProject(p = null) {
  const fields = [
    { name: "code", label: "Code", value: p ? p.code : "", attrs: { required: "", maxlength: "20", placeholder: "PRJ-OSU" }, focus: true },
    { name: "name", label: "Name", value: p ? p.name : "", attrs: { required: "", maxlength: "100", placeholder: "Osu office fit-out" } },
    { name: "category", label: "Kind", value: p ? p.category : "project", options: [["department", "Department (HR, Finance, Legal, Procurement, IT…)"], ["component", "Service component (Marketing, Technologies…)"], ["project", "Project (under a department or component)"]] },
    { name: "parentId", label: "Project sits under", value: p ? p.parentId || "" : "", options: [["", "Nothing (a project on its own)"], ...projectRows.filter((x) => x.category !== "project" && (!p || x.id !== p.id)).map((x) => [x.id, `${x.code} ${x.name}`])] },
    { name: "budget", label: "Budget (GHS)", value: p ? p.budget : "0", attrs: { inputmode: "decimal" } },
    { name: "startsOn", label: "Starts", type: "date", value: p ? p.startsOn || "" : "" },
    { name: "endsOn", label: "Ends", type: "date", value: p ? p.endsOn || "" : "" },
  ];
  if (p) fields.push({ name: "active", label: "Still open (closed ones stop being offered)", type: "checkbox", value: p.active });
  const saved = await window.DeskShell.formDialog(p ? `Edit ${p.code}` : "Add a project or cost centre", "", fields, p ? "Save" : "Add", (v) =>
    p ? window.DeskShell.call("PUT", `/api/projects/${p.id}`, v) : window.DeskShell.call("POST", "/api/projects", v), { wide: true });
  if (saved) {
    await loadProjects();
    status(`${saved.code} saved.`);
  }
}

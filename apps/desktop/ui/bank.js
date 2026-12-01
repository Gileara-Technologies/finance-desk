"use strict";

// Bank, MoMo and cash accounts of the legal company; statement import; matching lines to
// payments received and requests paid.
const bank = { accounts: [], current: null, lines: [] };
const $b = (id) => document.getElementById(id);
const money = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const KIND = { bank: "Bank", momo: "MoMo", cash: "Cash" };

function td(tr, content, className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content ?? "";
  tr.append(cell);
  return cell;
}

function btn(label, onClick, className = "quiet") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = label;
  b.onclick = onClick;
  return b;
}

function chip(text, tone = "") {
  const c = document.createElement("span");
  c.className = `chip ${tone}`;
  c.textContent = text;
  return c;
}

const say = (id, text) => { $b(id).textContent = text || ""; };

async function loadAccounts() {
  const data = await window.DeskShell.call("GET", "/api/bank/accounts");
  bank.accounts = data.accounts;
  $b("bank-company").textContent = `Cash and bank · ${data.company}`;
  const active = data.accounts.filter((a) => a.active);
  const toMatch = active.reduce((s, a) => s + a.unmatched, 0);
  const kpis = $b("bank-kpis");
  kpis.replaceChildren();
  const kpi = (label, value, sub) => {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = value;
    box.children[2].textContent = sub || "";
    kpis.append(box);
  };
  kpi("Cash across accounts", `GHS ${money(data.total)}`, `${active.length} active account${active.length === 1 ? "" : "s"}, from imported statements`);
  for (const k of ["bank", "momo", "cash"]) {
    const of = active.filter((a) => a.kind === k);
    if (of.length) kpi(KIND[k], `GHS ${money(of.reduce((s, a) => s + Number(a.balance), 0))}`, `${of.length} account${of.length === 1 ? "" : "s"}`);
  }
  kpi("Lines to match", String(toMatch), toMatch ? "Match them to close the month" : "Everything imported is matched");

  const body = $b("bank-accounts").querySelector("tbody");
  body.replaceChildren();
  for (const a of data.accounts) {
    const tr = document.createElement("tr");
    const name = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = a.name;
    name.append(strong);
    const sub = document.createElement("div");
    sub.className = "muted small";
    sub.textContent = [a.provider, a.number, a.active ? "" : "Closed"].filter(Boolean).join(" · ");
    name.append(sub);
    td(tr, name, "wrap");
    td(tr, KIND[a.kind]);
    td(tr, money(a.balance), "num");
    td(tr, a.lastOn || "No statement yet");
    td(tr, a.lines ? chip(a.unmatched ? `${a.unmatched} to match` : "All matched", a.unmatched ? "warn" : "ok") : "");
    const actions = document.createElement("div");
    actions.className = "suggest";
    actions.append(btn("Open", () => openAccount(a.id)), btn("Edit", () => editAccount(a)));
    td(tr, actions);
    body.append(tr);
  }
  if (!data.accounts.length) {
    const tr = document.createElement("tr");
    const c = td(tr, "No accounts yet. Add the company's bank and MoMo accounts with their opening balances.");
    c.colSpan = 6;
    c.className = "muted";
    body.append(tr);
  }
}

async function editAccount(existing = null) {
  const a = existing || { kind: "bank", openingOn: new Date().toISOString().slice(0, 8) + "01", opening: "0.00", active: true };
  const fields = [
    { name: "kind", label: "Kind", value: a.kind, options: [["bank", "Bank account"], ["momo", "Mobile money wallet"], ["cash", "Cash (petty cash box)"]] },
    { name: "name", label: "Name", value: a.name, attrs: { required: "", maxlength: "80", placeholder: "Current account" }, focus: true },
    { name: "provider", label: "Bank or network", value: a.provider, attrs: { maxlength: "80", placeholder: "Sample Bank, MTN" } },
    { name: "number", label: "Account or wallet number", value: a.number, attrs: { maxlength: "40" } },
    { name: "openingOn", label: "Opening balance date", type: "date", value: a.openingOn, attrs: { required: "" }, hint: "The day before the first statement you will import." },
    { name: "opening", label: "Opening balance (GHS)", value: a.opening, attrs: { required: "", inputmode: "decimal" } },
  ];
  if (existing) fields.push({ name: "active", label: "Still in use", type: "checkbox", value: a.active });
  const saved = await window.DeskShell.formDialog(existing ? `Edit ${a.name}` : "Add an account", "Accounts belong to the legal company and are shared by its units.", fields, existing ? "Save" : "Add account", (values) =>
    existing ? window.DeskShell.call("PUT", `/api/bank/accounts/${existing.id}`, values) : window.DeskShell.call("POST", "/api/bank/accounts", values),
  { wide: true });
  if (saved) {
    say("bank-status", existing ? `Saved ${saved.name}.` : `Added ${saved.name}. Import its first statement next.`);
    await loadAccounts();
    if (!existing) await openAccount(saved.id);
  }
}

async function openAccount(id) {
  bank.current = bank.accounts.find((a) => a.id === id) || { id, name: "Account" };
  $b("lines-panel").hidden = false;
  $b("lines-title").textContent = bank.current.name;
  await loadLines();
  $b("lines-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadLines() {
  if (!bank.current) return;
  const show = $b("lines-show").value;
  const data = await window.DeskShell.call("GET", `/api/bank/accounts/${bank.current.id}/lines${show ? `?show=${show}` : ""}`);
  bank.lines = data.lines;
  bank.open = data.open;
  const acct = bank.accounts.find((a) => a.id === bank.current.id);
  $b("lines-lead").textContent = acct
    ? `Balance GHS ${money(acct.balance)} from an opening balance of GHS ${money(acct.opening)} on ${acct.openingOn}. ${acct.unmatched} line${acct.unmatched === 1 ? "" : "s"} to match.`
    : "";
  const body = $b("lines-table").querySelector("tbody");
  body.replaceChildren();
  for (const l of data.lines) {
    const tr = document.createElement("tr");
    td(tr, l.date);
    const what = document.createElement("div");
    what.textContent = l.description || "-";
    if (l.reference) {
      const ref = document.createElement("div");
      ref.className = "muted small";
      ref.textContent = l.reference;
      what.append(ref);
    }
    td(tr, what, "wrap");
    td(tr, money(l.amount), `num ${Number(l.amount) > 0 ? "amount-in" : "amount-out"}`);
    const match = document.createElement("div");
    if (l.match) {
      match.className = "suggest";
      match.append(chip(l.match.label || l.match.note || "Matched", "ok"), btn("Undo", () => unmatch(l)));
    } else {
      match.className = "suggest";
      for (const s of l.suggestions) match.append(btn(s.label, () => matchTo(l, s.kind, s.id), "quiet"));
      match.append(btn("Other…", () => matchOther(l)), btn("Find…", () => pickItem(l)));
    }
    td(tr, match, "wrap");
    body.append(tr);
  }
  if (!data.lines.length) {
    const tr = document.createElement("tr");
    const c = td(tr, show ? "Every imported line is matched." : "No lines yet. Import a statement.");
    c.colSpan = 4;
    c.className = "muted";
    body.append(tr);
  }
}

async function refresh(message) {
  await loadAccounts();
  await loadLines();
  if (message) say("lines-status", message);
}

async function matchTo(line, kind, id) {
  try {
    await window.DeskShell.call("POST", `/api/bank/lines/${line.id}/match`, { kind, id });
    await refresh(`Matched the ${line.date} line.`);
  } catch (e) {
    say("lines-status", e.message);
  }
}

async function matchOther(line) {
  const done = await window.DeskShell.formDialog("What is this line?", `${line.date} · ${line.description} · GHS ${money(line.amount)}`, [
    { name: "note", label: "Note", value: Number(line.amount) < 0 ? "Bank charges" : "", attrs: { required: "", maxlength: "200" }, hint: "For example bank charges, interest, a transfer between the company's accounts, or a loan.", focus: true },
  ], "Save", (values) => window.DeskShell.call("POST", `/api/bank/lines/${line.id}/match`, { kind: "other", note: values.note }));
  if (done) await refresh("Saved.");
}

async function pickItem(line) {
  const same = (bank.open || []).filter((c) => Math.sign(Number(c.amount)) === Math.sign(Number(line.amount)));
  if (!same.length) {
    say("lines-status", "There is nothing open within 10 days of this line to match it to. Record the payment first, or mark it as something else.");
    return;
  }
  const choice = await window.DeskShell.formDialog("Match to a payment", `${line.date} · GHS ${money(line.amount)}. Only items for exactly this amount can be matched.`, [
    { name: "item", label: "Payment in Centra", options: same.map((c) => [`${c.kind}:${c.id}`, `${c.date} · GHS ${money(c.amount)} · ${c.label}`]) },
  ], "Match", async (values) => {
    const [kind, id] = values.item.split(":");
    await window.DeskShell.call("POST", `/api/bank/lines/${line.id}/match`, { kind, id });
  });
  if (choice) await refresh("Matched.");
}

async function unmatch(line) {
  await window.DeskShell.call("POST", `/api/bank/lines/${line.id}/unmatch`, {});
  await refresh("Undone. The line is open again.");
}

/** Read the CSV, show what Centra found, let the person confirm the columns, then import. */
async function importStatement() {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".csv,text/csv";
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    if (file.size > 3_000_000) {
      say("lines-status", "That file is over 3 MB. Export a shorter period.");
      return;
    }
    const csv = await file.text();
    try {
      const preview = await window.DeskShell.call("POST", `/api/bank/accounts/${bank.current.id}/import`, { csv });
      await confirmImport(file.name, csv, preview);
    } catch (e) {
      say("lines-status", e.message);
    }
  };
  picker.click();
}

async function confirmImport(fileName, csv, preview) {
  const header = preview.preview[Math.max(0, preview.mapping.skip - 1)] || [];
  const cols = [["", "Not in this file"], ...Array.from({ length: preview.columns }, (_, i) => [String(i), `Column ${i + 1}${header[i] ? `: ${header[i]}` : ""}`])];
  const m = preview.mapping;
  const sample = preview.sample.map((l) => `${l.date}  ${Number(l.amount) > 0 ? "+" : ""}${money(l.amount)}  ${l.description}`).join("\n");
  const fields = [
    { name: "date", label: "Date column", value: String(m.date), options: cols.slice(1) },
    { name: "dateFormat", label: "Dates are written", value: m.dateFormat, options: [["dmy", "Day/month/year (31/12/2026)"], ["mdy", "Month/day/year (12/31/2026)"], ["ymd", "Year-month-day (2026-12-31)"]] },
    { name: "description", label: "Description column", value: String(m.description), options: cols.slice(1) },
    { name: "reference", label: "Reference column", value: m.reference === undefined ? "" : String(m.reference), options: cols },
    { name: "amount", label: "One amount column (money in positive)", value: m.amount === undefined ? "" : String(m.amount), options: cols },
    { name: "debit", label: "Or: money out column", value: m.debit === undefined ? "" : String(m.debit), options: cols },
    { name: "credit", label: "And: money in column", value: m.credit === undefined ? "" : String(m.credit), options: cols },
    { name: "skip", label: "Rows before the first transaction", value: String(m.skip), attrs: { inputmode: "numeric" } },
  ];
  const lead = `${fileName}: Centra found ${preview.count} transaction${preview.count === 1 ? "" : "s"}${preview.skipped ? ` and left out ${preview.skipped} other row${preview.skipped === 1 ? "" : "s"}` : ""}. Check the columns, then import.${sample ? `\n\nFirst lines:\n${sample}` : ""}`;
  const result = await window.DeskShell.formDialog("Import statement", lead, fields, "Import", (values) => {
    const mapping = { ...values };
    for (const k of ["reference", "amount", "debit", "credit"]) if (mapping[k] === "") delete mapping[k];
    if (mapping.amount !== undefined) {
      delete mapping.debit;
      delete mapping.credit;
    }
    return window.DeskShell.call("POST", `/api/bank/accounts/${bank.current.id}/import`, { csv, mapping, fileName });
  }, { wide: true });
  if (result) await refresh(`Imported ${result.added} new line${result.added === 1 ? "" : "s"} (${result.from} to ${result.to})${result.duplicates ? `, ${result.duplicates} already here` : ""}. Matched ${result.matched} automatically.`);
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  if (!window.DeskShell.atLeast("finance")) {
    document.querySelector(".dash-main").innerHTML = '<header class="dash-hello"><h1>Bank and MoMo</h1><p class="muted">This needs the finance role on this unit.</p></header>';
    return;
  }
  $b("bank-add").onclick = () => editAccount();
  $b("lines-show").onchange = () => loadLines();
  $b("lines-import").onclick = importStatement;
  $b("lines-auto").onclick = async () => {
    const done = await window.DeskShell.call("POST", `/api/bank/accounts/${bank.current.id}/auto-match`, {});
    await refresh(done.matched ? `Matched ${done.matched} line${done.matched === 1 ? "" : "s"}.` : "Nothing had exactly one match. Match the rest by hand.");
  };
  await loadAccounts();
  $b("cash-scope").onchange = () => loadCash().catch((e) => say("bank-status", e.message));
  await loadCash().catch((e) => say("bank-status", e.message));
  await setUpWhatIf().catch((e) => say("wi-status", e.message));
  if (bank.accounts.length) await openAccount(bank.accounts.find((a) => a.active)?.id || bank.accounts[0].id);
  window.DeskShell.addExport([{
    label: "Statement lines of this account",
    run: async () => ({
      name: `Bank-${(bank.current && bank.current.name) || "account"}`,
      headers: ["Date", "Description", "Reference", "Amount (GHS)", "Matched to", "Note"],
      rows: bank.lines.map((l) => [l.date, l.description, l.reference, Number(l.amount), l.match ? l.match.label : "", l.match ? l.match.note : ""]),
    }),
  }]);
};

/** Cash today (statements and books) and week by week for 13 weeks, with a bar for each week's end. */
async function loadCash() {
  const d = await window.DeskShell.call("GET", `/api/cash?scope=${$b("cash-scope").value}`);
  bank.cash = d;
  const statements = d.position.reduce((s, c) => s + Number(c.statements), 0);
  $b("cash-lead").textContent = d.scope === "group" ? `${d.position.length} compan${d.position.length === 1 ? "y" : "ies"}: ${d.position.map((c) => c.company).join(", ")}` : d.position[0]?.company || "";
  const kpis = $b("cash-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [
    ["Cash in the books today", d.opening, "Including payments recorded but not yet matched"],
    ["On the statements", statements, "From the last statements imported"],
    ["Owed by clients, overdue", d.overdueIncluded, "Counted in the first week"],
    ["Lowest point ahead", d.lowest.amount, `Week of ${d.lowest.week}, if everything in approval is paid`],
  ]) {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = `GHS ${money(value)}`;
    box.children[2].textContent = sub;
    if (label === "Lowest point ahead" && Number(value) < 0) box.children[1].classList.add("over");
    kpis.append(box);
  }
  const peak = Math.max(1, ...d.weeks.map((w) => Math.abs(Number(w.closing))));
  const body = $b("cash-table").querySelector("tbody");
  body.replaceChildren();
  for (const w of d.weeks) {
    const tr = document.createElement("tr");
    td(tr, w.start);
    td(tr, Number(w.inflow) ? money(w.inflow) : "-", "num amount-in");
    td(tr, Number(w.outflow) ? money(w.outflow) : "-", "num");
    td(tr, Number(w.tax) ? money(w.tax) : "-", "num");
    const end = td(tr, money(w.closing), "num");
    if (Number(w.closing) < 0) end.classList.add("over");
    const alt = td(tr, money(w.closingIfApproved), "num muted");
    if (Number(w.closingIfApproved) < 0) alt.classList.add("over");
    const bar = document.createElement("span");
    bar.className = `cash-bar${Number(w.closing) < 0 ? " neg" : ""}`;
    bar.style.width = `${Math.round((Math.abs(Number(w.closing)) / peak) * 100)}%`;
    const wrap = document.createElement("div");
    wrap.className = "cash-bar-wrap";
    wrap.append(bar);
    td(tr, wrap);
    body.append(tr);
  }
  $b("cash-note").textContent = d.assumptions;
}

// ---- What if? ----
const wi = { items: [], saved: [], current: "" };

function describeChange(c) {
  if (c.type === "late") return `${c.client || "Every client"} pays ${c.days} day${Math.abs(c.days) === 1 ? "" : "s"} ${c.days < 0 ? "early" : "late"}`;
  const how = c.repeat === "weekly" ? "every week" : c.repeat === "monthly" ? "every month" : "once";
  return `${c.type === "spend" ? "Spend" : "Receive"} GHS ${money(c.amount)} ${how} from ${c.start}${c.until ? ` to ${c.until}` : ""}: ${c.label}`;
}

function paintChanges() {
  const list = $b("wi-items");
  list.replaceChildren();
  wi.items.forEach((c, i) => {
    const li = document.createElement("li");
    li.append(document.createTextNode(describeChange(c)), btn("Remove", () => { wi.items.splice(i, 1); paintChanges(); }));
    list.append(li);
  });
  if (!wi.items.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "No changes yet. Add one above.";
    list.append(li);
  }
  $b("wi-delete").hidden = !wi.current;
}

async function loadScenarios() {
  wi.saved = (await window.DeskShell.call("GET", "/api/scenarios")).scenarios;
  const pick = $b("wi-saved");
  pick.replaceChildren(new Option("New scenario", ""), ...wi.saved.map((s) => new Option(s.name, s.id)));
  pick.value = wi.current;
}

async function setUpWhatIf() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const clients = () => (bank.cash && bank.cash.clients) || [];
  $b("wi-late").onclick = async () => {
    const c = await window.DeskShell.formDialog("A client pays late", "Their open invoices are moved later by this many days.", [
      { name: "client", label: "Client", options: [["", "Every client"], ...clients().map((n) => [n, n])] },
      { name: "days", label: "Days late", type: "number", value: "30", attrs: { min: "-60", max: "180" } },
    ], "Add", (v) => ({ type: "late", client: v.client, days: Number(v.days) }));
    if (c) { wi.items.push(c); paintChanges(); }
  };
  const money1 = (type, title) => async () => {
    const c = await window.DeskShell.formDialog(title, "", [
      { name: "label", label: "What for", attrs: { maxlength: "80", placeholder: type === "spend" ? "e.g. Two new hires" : "e.g. New retainer" }, focus: true },
      { name: "amount", label: "Amount each time (GHS)", attrs: { required: "", inputmode: "decimal" } },
      { name: "repeat", label: "How often", options: [["once", "Once"], ["weekly", "Every week"], ["monthly", "Every month"]] },
      { name: "start", label: "From", type: "date", value: today },
      { name: "until", label: "Until (optional)", type: "date" },
    ], "Add", (v) => ({ type, ...v }));
    if (c) { wi.items.push(c); paintChanges(); }
  };
  $b("wi-spend").onclick = money1("spend", "Extra spending");
  $b("wi-income").onclick = money1("income", "Extra income");
  $b("wi-run").onclick = () => runWhatIf().catch((e) => say("wi-status", e.message));
  $b("wi-saved").onchange = () => {
    wi.current = $b("wi-saved").value;
    const s = wi.saved.find((x) => x.id === wi.current);
    wi.items = s ? s.items.map((x) => ({ ...x })) : [];
    paintChanges();
    if (s) runWhatIf().catch((e) => say("wi-status", e.message));
  };
  $b("wi-save").onclick = async () => {
    if (!wi.items.length) return say("wi-status", "Add a change first.");
    const current = wi.saved.find((x) => x.id === wi.current);
    const saved = await window.DeskShell.formDialog("Save scenario", "", [{ name: "name", label: "Name", value: current ? current.name : "", attrs: { required: "", maxlength: "60" }, focus: true }], "Save",
      (v) => window.DeskShell.call(current ? "PUT" : "POST", current ? `/api/scenarios/${current.id}` : "/api/scenarios", { name: v.name, items: wi.items }));
    if (!saved) return;
    wi.current = saved.id;
    await loadScenarios();
    paintChanges();
    say("wi-status", `Saved "${saved.name}".`);
  };
  $b("wi-delete").onclick = async () => {
    await window.DeskShell.call("DELETE", `/api/scenarios/${wi.current}`);
    wi.current = "";
    wi.items = [];
    await loadScenarios();
    paintChanges();
    $b("wi-table").hidden = true;
    $b("wi-kpis").replaceChildren();
  };
  await loadScenarios();
  paintChanges();
}

async function runWhatIf() {
  if (!wi.items.length) throw new Error("Add a change first.");
  const d = await window.DeskShell.call("POST", "/api/cash/what-if", { scope: $b("cash-scope").value, items: wi.items });
  const kpis = $b("wi-kpis");
  kpis.replaceChildren();
  const lastBase = d.weeks[d.weeks.length - 1].closing;
  const lastNew = d.scenario.weeks[d.scenario.weeks.length - 1].closing;
  for (const [label, value, sub] of [
    ["Lowest point, as now", d.lowest.amount, `Week of ${d.lowest.week}, if requests in approval are paid`],
    ["Lowest point, with the changes", d.scenario.lowest.amount, `Week of ${d.scenario.lowest.week}, if requests in approval are paid`],
    ["Cash in 13 weeks, with the changes", lastNew, `${Number(lastNew) - Number(lastBase) >= 0 ? "+" : ""}${money(Number(lastNew) - Number(lastBase))} against now`],
  ]) {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = `GHS ${money(value)}`;
    box.children[2].textContent = sub;
    if (Number(value) < 0) box.children[1].classList.add("over");
    kpis.append(box);
  }
  const body = $b("wi-table").querySelector("tbody");
  body.replaceChildren();
  d.weeks.forEach((w, i) => {
    const s = d.scenario.weeks[i];
    const tr = document.createElement("tr");
    td(tr, w.start);
    td(tr, money(w.closing), "num");
    const n = td(tr, money(s.closing), "num");
    if (Number(s.closing) < 0) n.classList.add("over");
    const diff = Number(s.closing) - Number(w.closing);
    td(tr, diff ? `${diff > 0 ? "+" : ""}${money(diff)}` : "-", "num");
    body.append(tr);
  });
  $b("wi-table").hidden = false;
  say("wi-status", "");
}

"use strict";

// Petty cash boxes: top-ups, small payments with receipts, and counts.
const pc = { data: null, current: "" };
const $c = (id) => document.getElementById(id);
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const say = (t) => { $c("pc-status").textContent = t || ""; };
const todayAccra = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

function cEl(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function btn(label, fn, cls = "quiet") {
  const b = cEl("button", cls, label);
  b.type = "button";
  b.onclick = () => fn().catch((e) => say(e.message));
  return b;
}

async function load() {
  pc.data = await window.DeskShell.call("GET", "/api/petty");
  $c("pc-company").textContent = `Petty cash · ${pc.data.company}`;
  $c("pc-new").hidden = !pc.data.finance;
  if (!pc.data.boxes.some((b) => b.id === pc.current)) pc.current = pc.data.boxes[0]?.id || "";
  const tabs = $c("pc-boxes");
  tabs.replaceChildren(...pc.data.boxes.map((b) => {
    const t = btn(b.name + (b.active ? "" : " (closed)"), async () => { pc.current = b.id; paint(); }, b.id === pc.current ? "fd-btn" : "quiet");
    return t;
  }));
  if (!pc.data.boxes.length) tabs.append(cEl("span", "muted", pc.data.finance ? "No petty cash boxes yet. Press New box." : "You do not keep a petty cash box."));
  paint();
}

function paint() {
  const b = pc.data.boxes.find((x) => x.id === pc.current);
  $c("pc-box").hidden = !b;
  if (!b) return;
  for (const t of $c("pc-boxes").children) t.className = t.textContent.startsWith(b.name) ? "fd-btn" : "quiet";
  const kpis = $c("pc-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [["In the box (books)", b.balance, b.lastCountOn ? `Last counted ${b.lastCountOn}` : "Not counted yet"], ["Float", b.float, `Kept by ${b.custodianName}`], ["Top-up due", b.topUpDue, "What was spent since the last top-up"]]) {
    const box = cEl("div", "kpi");
    box.append(cEl("div", "kpi-label", label), cEl("div", "kpi-value", `GHS ${gh(value)}`), cEl("div", "kpi-sub", sub));
    kpis.append(box);
  }
  const act = $c("pc-actions");
  act.replaceChildren();
  if (b.active && b.canSpend) act.append(btn("Record a payment", () => spend(b), "fd-btn"));
  if (b.active && pc.data.finance) act.append(btn("Top up", () => topUp(b)), btn("Count the cash", () => count(b)), btn("Change", () => editBox(b)));
  const names = new Map(pc.data.accounts.map((a) => [a.code, a.name]));
  $c("pc-entries").querySelector("tbody").replaceChildren(...b.entries.map((e) => {
    const tr = cEl("tr", e.kind === "count" && e.variance && Number(e.variance) ? "warn-row" : "");
    const what = e.kind === "count" ? `${e.description}: counted ${gh(e.amount)}${e.variance && Number(e.variance) ? `, ${Number(e.variance) < 0 ? "short" : "over"} by ${gh(Math.abs(Number(e.variance)))}` : ", agrees"}` : e.description;
    for (const [text, cls] of [[e.date, ""], [what, "wrap"], [e.account ? `${e.account} ${names.get(e.account) || ""}` : "", "wrap"], [e.reference || "", ""], [e.kind === "topup" ? gh(e.amount) : "", "num"], [e.kind === "spend" ? gh(e.amount) : "", "num"], [e.recordedBy, "wrap"]]) tr.append(cEl("td", cls, text));
    return tr;
  }));
  if (!b.entries.length) {
    const tr = cEl("tr");
    const td = cEl("td", "muted", "Nothing yet. Top the box up to its float first.");
    td.colSpan = 7;
    tr.append(td);
    $c("pc-entries").querySelector("tbody").append(tr);
  }
}

async function entry(b, kind, title, lead, fields, accept) {
  const done = await window.DeskShell.formDialog(title, lead, fields, accept, (v) => window.DeskShell.call("POST", `/api/petty/${b.id}/entries`, { ...v, kind }));
  if (!done) return;
  say(kind === "count" && done.variance && Number(done.variance) ? `Counted. The box was ${Number(done.variance) < 0 ? "short" : "over"} by GHS ${gh(Math.abs(Number(done.variance)))}; that is now in the books.` : `Saved. The box holds GHS ${gh(done.balance)}.`);
  await load();
}

function spend(b) {
  return entry(b, "spend", "Record a petty cash payment", `The box holds GHS ${gh(b.balance)}. Keep the receipt with the box.`, [
    { name: "description", label: "What for", attrs: { required: "", maxlength: "200", placeholder: "e.g. Drinking water for the office" }, focus: true },
    { name: "amount", label: "Amount (GHS)", attrs: { required: "", inputmode: "decimal" } },
    { name: "account", label: "Expense account", options: pc.data.accounts.map((a) => [a.code, `${a.code} ${a.name}`]), value: "5400" },
    { name: "reference", label: "Receipt number", attrs: { maxlength: "60" } },
    { name: "date", label: "Date", type: "date", value: todayAccra() },
  ], "Record payment");
}

function topUp(b) {
  return entry(b, "topup", "Top up from the bank", `Bringing it back to the float takes GHS ${gh(b.topUpDue)}.`, [
    { name: "amount", label: "Amount (GHS)", value: b.topUpDue, attrs: { required: "", inputmode: "decimal" }, focus: true },
    { name: "reference", label: "Cheque or transfer reference", attrs: { maxlength: "60" } },
    { name: "date", label: "Date", type: "date", value: todayAccra() },
  ], "Top up");
}

function count(b) {
  return entry(b, "count", "Count the cash in the box", `The books say GHS ${gh(b.balance)}. Count the notes and coins and enter what is there.`, [
    { name: "amount", label: "Cash counted (GHS)", attrs: { required: "", inputmode: "decimal" }, focus: true },
    { name: "description", label: "Note (optional)", attrs: { maxlength: "200", placeholder: "e.g. counted with the custodian" } },
    { name: "date", label: "Date", type: "date", value: todayAccra() },
  ], "Save the count");
}

async function editBox(b = null) {
  const people = (await window.DeskShell.call("GET", "/api/colleagues", undefined, "")).people;
  const done = await window.DeskShell.formDialog(b ? `Change ${b.name}` : "New petty cash box", "The custodian keeps the cash and records each payment. The float is what the box is topped back up to.", [
    { name: "name", label: "Name", value: b?.name || "", attrs: { required: "", maxlength: "60", placeholder: "e.g. Front office" }, focus: true },
    { name: "custodian", label: "Custodian", options: people.map((p) => [p.email, p.name ? `${p.name} (${p.email})` : p.email]), value: b?.custodian || "" },
    { name: "float", label: "Float (GHS)", value: b?.float || "", attrs: { required: "", inputmode: "decimal" } },
    ...(b ? [{ name: "active", label: "Box in use", type: "checkbox", value: b.active }] : []),
  ], "Save", (v) => window.DeskShell.call(b ? "PUT" : "POST", b ? `/api/petty/${b.id}` : "/api/petty", v));
  if (!done) return;
  pc.current = done.id;
  await load();
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  $c("pc-new").onclick = () => editBox().catch((e) => say(e.message));
  await load().catch((e) => say(e.message));
  window.DeskShell.addExport([{
    label: "This petty cash box",
    run: async () => {
      const b = pc.data.boxes.find((x) => x.id === pc.current);
      if (!b) throw new Error("Choose a box first.");
      return { name: `Petty-cash-${b.name}`, headers: ["Date", "Kind", "What", "Account", "Receipt", "Amount (GHS)", "Difference (GHS)", "Recorded by"], rows: b.entries.map((e) => [e.date, e.kind, e.description, e.account, e.reference, Number(e.amount), e.variance ? Number(e.variance) : "", e.recordedBy]) };
    },
  }]);
};

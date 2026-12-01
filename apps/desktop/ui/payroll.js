"use strict";

// Payroll imported from the payroll system, the PAYE and SSNIT returns, and payments of each.
let prData = null;
const $r = (id) => document.getElementById(id);
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const rDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const say = (t) => { $r("pr-status").textContent = t || ""; };

function rEl(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function rows(table, list, cells) {
  $r(table).querySelector("tbody").replaceChildren(...list.map((x) => {
    const tr = rEl("tr", x.late ? "warn-row" : "");
    for (const [text, cls] of cells(x)) tr.append(rEl("td", cls, text));
    return tr;
  }));
}

async function load() {
  const d = await window.DeskShell.call("GET", `/api/payroll?month=${$r("pr-month").value}`);
  prData = d;
  $r("pr-company").textContent = `Payroll · ${d.company}`;
  const run = d.run;
  $r("pr-body").hidden = !run;
  $r("pr-pay").hidden = !run;
  $r("pr-pdf").hidden = !run;
  $r("pr-reverse").hidden = !run || d.payments.length > 0;
  $r("pr-import").hidden = Boolean(run);
  $r("pr-lead").textContent = run
    ? `${monthName(d.month)}: imported by ${run.importedBy} on ${rDay(run.importedAt.slice(0, 10))}, posted to the books on the month's last day.`
    : `Nothing is imported for ${monthName(d.month)}. Export the month's payroll summary from the payroll system as a CSV with one row per employee: name, staff ID, TIN, SSNIT number, basic, allowances, gross, SSNIT (5.5% and 13%), PAYE, other deductions and net.`;
  const kpis = $r("pr-kpis");
  kpis.replaceChildren();
  if (run) {
    const t = run.totals;
    for (const [label, value, sub] of [["Gross pay", t.gross, `${t.employees} employee${t.employees === 1 ? "" : "s"}`], ["PAYE", t.paye, "to the GRA by the 15th"], ["SSNIT", Number(t.tier1) + Number(t.tier2), `Tier 1 ${gh(t.tier1)} · Tier 2 ${gh(t.tier2)}`], ["Net pay", t.net, "to the staff"]]) {
      const box = rEl("div", "kpi");
      box.append(rEl("div", "kpi-label", label), rEl("div", "kpi-value", `GHS ${gh(value)}`), rEl("div", "kpi-sub", sub));
      kpis.append(box);
    }
    rows("pr-owed", d.obligations, (o) => [[o.label, ""], [rDay(o.dueOn) + (o.late ? " (late)" : ""), ""], [gh(o.owed), "num"], [gh(o.paid), "num"], [gh(o.left), "num"]]);
    rows("pr-paye", d.paye, (p) => [[p.employee, "wrap"], [p.staffId, ""], [p.tin || "Missing", ""], [gh(p.basic), "num"], [gh(p.allowances), "num"], [gh(p.gross), "num"], [gh(p.ssnit), "num"], [gh(p.paye), "num"]]);
    rows("pr-ssnit", d.ssnit, (s) => [[s.employee, "wrap"], [s.ssnitNo || "Missing", ""], [gh(s.basic), "num"], [gh(s.employee55), "num"], [gh(s.employer13), "num"], [gh(s.tier1), "num"], [gh(s.tier2), "num"]]);
  }
  const warn = $r("pr-warnings");
  const warnings = run ? run.warnings : [];
  warn.hidden = !warnings.length;
  warn.replaceChildren(...warnings.map((w) => rEl("li", "", w)));
  rows("pr-history", d.history, (h) => [[monthName(h.month), ""], [String(h.employees), "num"], [gh(h.gross), "num"], [`${rDay(h.importedAt.slice(0, 10))} by ${h.importedBy}`, "wrap"], [h.reversed ? "Reversed" : "In the books", ""]]);
}

async function importFile(file) {
  const csv = await file.text();
  const done = await window.DeskShell.formDialog(`Import the payroll for ${monthName($r("pr-month").value)}`, `${file.name}. Centra checks every row adds up before anything is posted.`, [
    { name: "payOn", label: "Date salaries are paid", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) },
  ], "Import and post", (v) => window.DeskShell.call("POST", "/api/payroll", { month: $r("pr-month").value, payOn: v.payOn, csv }));
  if (!done) return;
  say(`Imported ${done.totals.employees} employees and posted ${done.journal}.${done.warnings.length ? ` ${done.warnings.length} thing${done.warnings.length === 1 ? "" : "s"} to check are listed.` : ""}`);
  await load();
}

async function pay() {
  const open = prData.obligations.filter((o) => Number(o.left) > 0);
  if (!open.length) throw new Error("Everything for this month is paid.");
  const done = await window.DeskShell.formDialog("Record a payment", "Posted to the books as paid out of cash and bank. Match it to the bank statement on the Bank page.", [
    { name: "kind", label: "What was paid", options: open.map((o) => [o.kind, `${o.label}: GHS ${gh(o.left)} left`]) },
    { name: "amount", label: "Amount (GHS)", value: open[0].left, attrs: { required: "", inputmode: "decimal" } },
    { name: "paidOn", label: "Date paid", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) },
    { name: "reference", label: "Reference (GRA, SSNIT or bank)", attrs: { required: "", maxlength: "80" }, focus: true },
  ], "Record payment", (v) => window.DeskShell.call("POST", "/api/payroll/payments", { ...v, month: prData.month }));
  if (done) await load();
}

async function reverse() {
  const ok = await window.DeskShell.formDialog(`Reverse the payroll for ${monthName(prData.month)}?`, "Its journal is reversed, so a corrected file can be imported. Use this only before anything is paid.", [], "Reverse it", () => window.DeskShell.call("POST", `/api/payroll/${prData.run.id}/reverse`, {}));
  if (ok) await load();
}

async function pdf() {
  const d = prData;
  const t = d.run.totals;
  const where = await window.DeskShell.saveDocPdf("Payroll", `Payroll-returns-${d.month}.pdf`, {
    title: "PAYE and SSNIT returns",
    subtitle: `${d.company} · ${monthName(d.month)}`,
    facts: [["Month", monthName(d.month)], ["Employees", String(t.employees)], ["Gross pay", `GHS ${gh(t.gross)}`], ["PAYE", `GHS ${gh(t.paye)}`], ["SSNIT Tier 1", `GHS ${gh(t.tier1)}`], ["Tier 2", `GHS ${gh(t.tier2)}`]],
    tables: [
      { title: "PAYE (due the 15th)", headers: ["Employee", "TIN", "Gross", "SSNIT 5.5%", "PAYE"], align: ["l", "l", "r", "r", "r"], widths: [3, 1.6, 1.2, 1.2, 1.2], rows: d.paye.map((p) => [p.employee, p.tin || "-", gh(p.gross), gh(p.ssnit), gh(p.paye)]), footer: [["Total", "", gh(t.gross), gh(t.ssnitEmployee), gh(t.paye)]] },
      { title: "SSNIT (due the 14th)", headers: ["Employee", "SSNIT no.", "Basic", "Tier 1", "Tier 2"], align: ["l", "l", "r", "r", "r"], widths: [3, 1.6, 1.2, 1.2, 1.2], rows: d.ssnit.map((s) => [s.employee, s.ssnitNo || "-", gh(s.basic), gh(s.tier1), gh(s.tier2)]), footer: [["Total", "", gh(t.basic), gh(t.tier1), gh(t.tier2)]] },
    ],
    notes: ["From the payroll system's figures, as imported into Centra. File on the GRA and SSNIT portals; Centra does not file."],
    signatures: ["Prepared by", "Approved by"],
  });
  say(window.DeskAuth.isWeb() ? "Downloaded the returns." : `Saved and opened ${where}.`);
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  if (!window.DeskShell.atLeast("finance")) {
    document.querySelector(".dash-main").innerHTML = '<header class="dash-hello"><h1>Payroll</h1><p class="muted">This needs the finance role on this unit.</p></header>';
    return;
  }
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  $r("pr-month").value = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  $r("pr-month").onchange = () => load().catch((e) => say(e.message));
  $r("pr-import").onclick = () => $r("pr-file").click();
  $r("pr-file").onchange = () => {
    const f = $r("pr-file").files[0];
    $r("pr-file").value = "";
    if (f) importFile(f).catch((e) => say(e.message));
  };
  $r("pr-pay").onclick = () => pay().catch((e) => say(e.message));
  $r("pr-reverse").onclick = () => reverse().catch((e) => say(e.message));
  $r("pr-pdf").onclick = () => pdf().catch((e) => say(e.message));
  await load().catch((e) => say(e.message));
  window.DeskShell.addExport([
    { label: "PAYE schedule", run: async () => ({ name: `PAYE-${prData.month}`, headers: ["Employee", "Staff ID", "TIN", "Basic (GHS)", "Allowances (GHS)", "Gross (GHS)", "SSNIT 5.5% (GHS)", "PAYE (GHS)"], rows: (prData.paye || []).map((p) => [p.employee, p.staffId, p.tin, Number(p.basic), Number(p.allowances), Number(p.gross), Number(p.ssnit), Number(p.paye)]) }) },
    { label: "SSNIT schedule", run: async () => ({ name: `SSNIT-${prData.month}`, headers: ["Employee", "SSNIT number", "Basic (GHS)", "Employee 5.5% (GHS)", "Employer 13% (GHS)", "Tier 1 (GHS)", "Tier 2 (GHS)"], rows: (prData.ssnit || []).map((s) => [s.employee, s.ssnitNo, Number(s.basic), Number(s.employee55), Number(s.employer13), Number(s.tier1), Number(s.tier2)]) }) },
  ]);
};

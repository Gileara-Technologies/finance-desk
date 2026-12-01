"use strict";

// The VAT return worksheet for the unit's legal company, by month.
let vatData = null;
const $t = (id) => document.getElementById(id);
const fmt = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nice = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function tr(cells, classes = []) {
  const row = document.createElement("tr");
  cells.forEach((c, i) => {
    const td = document.createElement("td");
    if (classes[i]) td.className = classes[i];
    td.textContent = c ?? "";
    row.append(td);
  });
  return row;
}

async function load() {
  const month = $t("tax-month").value;
  const d = await window.DeskShell.call("GET", `/api/tax/vat-return?month=${month}`);
  vatData = d;
  $t("tax-company").textContent = `Tax · ${d.company}`;
  const paid = d.remitted.reduce((s, r) => s + Number(r.amount), 0);
  $t("tax-lead").textContent = `${monthName(d.month)}: file and pay by ${nice(d.dueOn)}.${d.missingTin ? ` ${d.missingTin} line${d.missingTin === 1 ? " has" : "s have"} no TIN; add them before filing.` : ""}${d.summary.otherSales !== "0.00" ? ` GHS ${fmt(d.summary.otherSales)} of invoices carried no VAT.` : ""}`;
  const kpis = $t("tax-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [
    ["Output tax", d.summary.output, `VAT ${fmt(d.summary.vat)} · NHIL ${fmt(d.summary.nhil)} · GETFund ${fmt(d.summary.getfund)}`],
    ["Input VAT", d.summary.input, `${d.purchases.length} supplier payment${d.purchases.length === 1 ? "" : "s"}`],
    [Number(d.summary.payable) >= 0 ? "To pay the GRA" : "Credit to carry forward", String(Math.abs(Number(d.summary.payable))), `Due ${nice(d.dueOn)}`],
    ["Paid for this month", String(paid), d.remitted.length ? d.remitted.map((r) => r.reference).join(", ") : "Nothing recorded yet"],
  ]) {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = `GHS ${fmt(value)}`;
    box.children[2].textContent = sub;
    kpis.append(box);
  }
  const sales = $t("tax-sales");
  sales.tBodies[0].replaceChildren(...d.sales.map((s) => tr([s.issuedOn, s.number, s.client, s.clientTin || (s.vatCharged ? "Missing" : ""), fmt(s.taxable), fmt(s.nhil), fmt(s.getfund), fmt(s.vat)], ["", "", "wrap", "", "num", "num", "num", "num"])));
  if (!d.sales.length) sales.tBodies[0].append(tr(["No invoices were issued this month."]));
  sales.tFoot.replaceChildren(tr(["Total", "", "", "", fmt(d.summary.standardSales), fmt(d.summary.nhil), fmt(d.summary.getfund), fmt(d.summary.vat)], ["", "", "", "", "num", "num", "num", "num"]));
  const buys = $t("tax-purchases");
  buys.tBodies[0].replaceChildren(...d.purchases.map((p) => tr([p.paidOn, p.number, p.supplier, p.supplierTin || "Missing", fmt(p.gross), fmt(p.inputVat)], ["", "", "wrap", "", "num", "num"])));
  if (!d.purchases.length) buys.tBodies[0].append(tr(["No input VAT was recorded on payments this month. Finance enters it when paying a VAT-registered supplier."]));
  buys.tFoot.replaceChildren(tr(["Total", "", "", "", "", fmt(d.summary.input)], ["", "", "", "", "", "num"]));
  for (const t of [sales, buys]) {
    const first = t.tBodies[0].rows[0];
    if (first && first.cells.length === 1) {
      first.cells[0].colSpan = t.tHead.rows[0].cells.length;
      first.cells[0].className = "muted";
    }
  }
}

async function savePdf() {
  const d = vatData;
  $t("tax-status").textContent = "Preparing the worksheet…";
  const where = await window.DeskShell.saveDocPdf("Tax", `VAT-worksheet-${d.month}.pdf`, {
    title: "VAT return worksheet",
    subtitle: `${monthName(d.month)} · due ${nice(d.dueOn)}`,
    facts: [
      ["Taxable sales (standard rate)", `GHS ${fmt(d.summary.standardSales)}`],
      ["Sales without VAT", `GHS ${fmt(d.summary.otherSales)}`],
      ["VAT on sales", `GHS ${fmt(d.summary.vat)}`],
      ["NHIL", `GHS ${fmt(d.summary.nhil)}`],
      ["GETFund levy", `GHS ${fmt(d.summary.getfund)}`],
      ["Total output tax", `GHS ${fmt(d.summary.output)}`],
      ["Input VAT claimed", `GHS ${fmt(d.summary.input)}`],
      [Number(d.summary.payable) >= 0 ? "Net amount payable" : "Credit carried forward", `GHS ${fmt(Math.abs(Number(d.summary.payable)))}`],
    ],
    tables: [
      { title: "Output tax: invoices issued", headers: ["Issued", "Invoice", "Client", "TIN", "Taxable", "NHIL", "GETFund", "VAT"], align: ["l", "l", "l", "l", "r", "r", "r", "r"], widths: [1, 1.2, 2, 1.2, 1.1, 0.9, 0.9, 1], rows: d.sales.map((s) => [s.issuedOn, s.number, s.client, s.clientTin, fmt(s.taxable), fmt(s.nhil), fmt(s.getfund), fmt(s.vat)]), footer: [["Total", "", "", "", fmt(d.summary.standardSales), fmt(d.summary.nhil), fmt(d.summary.getfund), fmt(d.summary.vat)]] },
      { title: "Input VAT: supplier payments", headers: ["Paid", "Request", "Supplier", "TIN", "Amount paid", "Input VAT"], align: ["l", "l", "l", "l", "r", "r"], widths: [1, 1.3, 2.2, 1.2, 1.2, 1.1], rows: d.purchases.map((p) => [p.paidOn, p.number, p.supplier, p.supplierTin, fmt(p.gross), fmt(p.inputVat)]), footer: [["Total", "", "", "", "", fmt(d.summary.input)]] },
    ],
    notes: [
      "Prepared from Centra's register: invoices by the date they were issued, input VAT as finance recorded it when paying suppliers. Check what input tax may be claimed under the GRA's current rules, and keep the suppliers' VAT invoices with this worksheet.",
    ],
    signatures: ["Prepared by", "Reviewed by"],
  });
  $t("tax-status").textContent = window.DeskAuth.isWeb() ? "Downloaded the worksheet." : `Saved and opened ${where}.`;
}

async function recordPayment() {
  const d = vatData;
  const done = await window.DeskShell.formDialog(`Record the VAT payment for ${monthName(d.month)}`, "After paying on the GRA portal, record it here so the worksheet shows it as paid.", [
    { name: "paidOn", label: "Date paid", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }), attrs: { required: "" } },
    { name: "amount", label: "Amount (GHS)", value: Math.max(0, Number(d.summary.payable)).toFixed(2), attrs: { required: "", inputmode: "decimal" } },
    { name: "reference", label: "Payment reference from the portal", attrs: { required: "", maxlength: "80" }, focus: true },
  ], "Record payment", (values) => window.DeskShell.call("POST", "/api/vat/payments", values));
  if (done) {
    await load();
    $t("tax-status").textContent = "Recorded.";
  }
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  if (!window.DeskShell.atLeast("finance")) {
    document.querySelector(".dash-main").innerHTML = '<header class="dash-hello"><h1>Tax</h1><p class="muted">This needs the finance role on this unit.</p></header>';
    return;
  }
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  $t("tax-month").value = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  $t("tax-month").onchange = () => load().catch((e) => { $t("tax-status").textContent = e.message; });
  $t("tax-pdf").onclick = () => savePdf().catch((e) => { $t("tax-status").textContent = e.message; });
  const settings = await window.DeskShell.call("GET", "/api/settings");
  $t("tax-pay").hidden = !(settings.onlineVatPayments && settings.vatRegistered);
  $t("tax-pay").onclick = () => recordPayment().catch((e) => { $t("tax-status").textContent = e.message; });
  await load();
  window.DeskShell.addExport([
    {
      label: "VAT worksheet: sales",
      run: async () => ({ name: `VAT-sales-${vatData.month}`, headers: ["Issued", "Invoice", "Unit", "Client", "Client TIN", "Taxable (GHS)", "NHIL (GHS)", "GETFund (GHS)", "VAT (GHS)", "Total (GHS)"], rows: vatData.sales.map((s) => [s.issuedOn, s.number, s.unitName, s.client, s.clientTin, Number(s.taxable), Number(s.nhil), Number(s.getfund), Number(s.vat), Number(s.gross)]) }),
    },
    {
      label: "VAT worksheet: input VAT",
      run: async () => ({ name: `VAT-input-${vatData.month}`, headers: ["Paid", "Request", "Supplier", "Supplier TIN", "Amount paid (GHS)", "Input VAT (GHS)"], rows: vatData.purchases.map((p) => [p.paidOn, p.number, p.supplier, p.supplierTin, Number(p.gross), Number(p.inputVat)]) }),
    },
  ]);
};

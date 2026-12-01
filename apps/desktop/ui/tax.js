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
  paintVatCredits(d);
  sales.tFoot.replaceChildren(tr([d.credits && d.credits.length ? "Net of credit notes" : "Total", "", "", "", fmt(d.summary.standardSales), fmt(d.summary.nhil), fmt(d.summary.getfund), fmt(d.summary.vat)], ["", "", "", "", "num", "num", "num", "num"]));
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
  $t("whtr-month").value = $t("tax-month").value;
  $t("whtr-month").onchange = () => loadWht().catch((e) => { $t("whtr-status").textContent = e.message; });
  $t("whtr-pay").onclick = () => payWht().catch((e) => { $t("whtr-status").textContent = e.message; });
  $t("whtr-pdf").onclick = () => whtPdf().catch((e) => { $t("whtr-status").textContent = e.message; });
  await loadWht().catch((e) => { $t("whtr-status").textContent = e.message; });
  window.DeskShell.addExport([
    {
      label: "WHT return: schedule of payees",
      run: async () => ({ name: `WHT-schedule-${whtData.month}`, headers: ["Date paid", "Certificate", "Request", "Unit", "Supplier", "Supplier TIN", "Gross (GHS)", "Rate (%)", "Withheld (GHS)"], rows: whtData.schedule.map((s) => [s.paidOn, s.certificateNumber, s.number, s.unitName, s.supplier, s.supplierTin, Number(s.gross), Number(s.rate), Number(s.withheld)]) }),
    },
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

// ---- Credit notes on the VAT worksheet ----
function paintVatCredits(d) {
  const credits = d.credits || [];
  $t("tax-credits-wrap").hidden = !credits.length;
  const body = $t("tax-credits").querySelector("tbody");
  body.replaceChildren();
  for (const c of credits) body.append(tr([c.issuedOn, c.number, c.invoiceNumber, c.client, fmt(c.taxable), fmt(c.nhil), fmt(c.getfund), fmt(c.vat)], ["", "", "", "wrap", "num", "num", "num", "num"]));
}

// ---- The withholding tax return ----
let whtData = null;

async function loadWht() {
  const d = await window.DeskShell.call("GET", `/api/tax/wht-return?month=${$t("whtr-month").value}`);
  whtData = d;
  $t("whtr-lead").textContent = `${monthName(d.month)}: file and pay by ${nice(d.dueOn)}.${d.overdue ? " This is now late." : ""}${d.missingTin ? ` ${d.missingTin} payee${d.missingTin === 1 ? " has" : "s have"} no TIN; add them on Suppliers before filing.` : ""}`;
  const kpis = $t("whtr-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [
    ["Withheld", d.totals.withheld, `from ${d.schedule.length} payment${d.schedule.length === 1 ? "" : "s"}`],
    ["Paid to the GRA", d.totals.remitted, d.remittances.map((r) => r.reference).join(", ") || "nothing yet"],
    ["Left to pay", d.totals.left, Number(d.totals.left) > 0 ? `by ${nice(d.dueOn)}` : "settled"],
  ]) {
    const k = document.createElement("div");
    k.className = "kpi";
    k.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    k.children[0].textContent = label;
    k.children[1].textContent = `GHS ${fmt(value)}`;
    k.children[2].textContent = sub;
    kpis.append(k);
  }
  const rates = $t("whtr-rates");
  rates.querySelector("tbody").replaceChildren(...d.byRate.map((r) => tr([r.label, String(r.payments), fmt(r.gross), fmt(r.withheld)], ["wrap", "num", "num", "num"])));
  rates.querySelector("tfoot").replaceChildren(tr(["Total", String(d.schedule.length), fmt(d.totals.gross), fmt(d.totals.withheld)], ["", "num", "num", "num"]));
  if (!d.byRate.length) rates.querySelector("tbody").append(tr(["Nothing was withheld this month."], ["muted"]));
  $t("whtr-schedule").querySelector("tbody").replaceChildren(...d.schedule.map((s) => tr([s.paidOn, s.certificateNumber, s.supplier, s.supplierTin || "Missing", fmt(s.gross), `${Number(s.rate)}%`, fmt(s.withheld)], ["", "", "wrap", "", "num", "num", "num"])));
  $t("whtr-pay").hidden = !(Number(d.totals.left) > 0);
}

async function payWht() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const done = await window.DeskShell.formDialog("Record withholding paid to the GRA", `For ${monthName(whtData.month)}. GHS ${fmt(whtData.totals.left)} is left to pay. It is posted to the books as withholding paid out of cash.`, [
    { name: "paidOn", label: "Date paid", type: "date", value: today },
    { name: "amount", label: "Amount (GHS)", value: whtData.totals.left, attrs: { required: "", inputmode: "decimal" } },
    { name: "reference", label: "GRA payment reference", attrs: { required: "", maxlength: "80" }, focus: true },
  ], "Record payment", (v) => window.DeskShell.call("POST", "/api/tax/wht-payments", { ...v, month: whtData.month }));
  if (!done) return;
  $t("whtr-status").textContent = "Payment recorded.";
  await loadWht();
}

async function whtPdf() {
  const d = whtData;
  const where = await window.DeskShell.saveDocPdf("Tax", `WHT-return-${d.month}.pdf`, {
    title: "Withholding tax return",
    subtitle: `${d.company} · ${monthName(d.month)}`,
    facts: [["Month", monthName(d.month)], ["Due", nice(d.dueOn)], ["Withheld", `GHS ${fmt(d.totals.withheld)}`], ["Paid to the GRA", `GHS ${fmt(d.totals.remitted)}`], ["Left to pay", `GHS ${fmt(d.totals.left)}`]],
    tables: [
      { title: "By type", headers: ["Type", "Payments", "Gross paid", "Withheld"], align: ["l", "r", "r", "r"], widths: [3, 1, 1.2, 1.2], rows: d.byRate.map((r) => [r.label, String(r.payments), fmt(r.gross), fmt(r.withheld)]), footer: [["Total", String(d.schedule.length), fmt(d.totals.gross), fmt(d.totals.withheld)]] },
      { title: "Schedule of payees", headers: ["Paid", "Certificate", "Supplier", "TIN", "Gross", "Rate", "Withheld"], align: ["l", "l", "l", "l", "r", "r", "r"], widths: [1.1, 1.6, 2.2, 1.3, 1.1, 0.7, 1.1], rows: d.schedule.map((s) => [s.paidOn, s.certificateNumber, s.supplier, s.supplierTin || "-", fmt(s.gross), `${Number(s.rate)}%`, fmt(s.withheld)]) },
    ],
    notes: ["Prepared by Centra from paid expenditure requests. File it on the GRA portal; Centra does not file."],
    signatures: ["Prepared by", "Reviewed by"],
  });
  $t("whtr-status").textContent = window.DeskAuth.isWeb() ? "Downloaded the return." : `Saved and opened ${where}.`;
}

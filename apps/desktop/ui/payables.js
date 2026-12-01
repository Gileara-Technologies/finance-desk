"use strict";

// Suppliers (on the legal company, shared by its units) and the withholding tax register.
const sup = { list: [], rates: [], wht: null };
const $id = (id) => document.getElementById(id);
const ghsText = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function cell(tr, text, className) {
  const td = document.createElement("td");
  if (className) td.className = className;
  if (text instanceof Node) td.append(text);
  else td.textContent = text ?? "";
  tr.append(td);
  return td;
}

function button(label, onClick, className = "quiet") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = label;
  b.onclick = onClick;
  return b;
}

async function loadSuppliers() {
  const data = await window.DeskShell.call("GET", `/api/suppliers${$id("sup-inactive").checked ? "?all=1" : ""}`);
  sup.list = data.suppliers;
  sup.rates = data.whtRates;
  $id("sup-company").textContent = `Payables · ${data.company}`;
  paintSuppliers();
}

function payBy(s) {
  const ways = [];
  if (s.bankAccountNumber) ways.push(`${s.bankName || "Bank"} ${s.bankAccountNumber}`);
  if (s.momoNumber) ways.push(`${s.momoNetwork || "MoMo"} ${s.momoNumber}`);
  return ways.join(" · ") || "-";
}

function paintSuppliers() {
  const body = $id("sup-table").querySelector("tbody");
  const q = $id("sup-search").value.trim().toLowerCase();
  const finance = window.DeskShell.atLeast("finance");
  body.replaceChildren();
  const shown = sup.list.filter((s) => !q || s.name.toLowerCase().includes(q) || s.tin.toLowerCase().includes(q));
  for (const s of shown) {
    const tr = document.createElement("tr");
    const name = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = s.name;
    name.append(strong);
    const extra = [s.phone, s.email, s.vatRegistered ? "VAT registered" : "", s.active ? "" : "Inactive"].filter(Boolean).join(" · ");
    if (extra) {
      const small = document.createElement("div");
      small.className = "muted small";
      small.textContent = extra;
      name.append(small);
    }
    cell(tr, name, "wrap");
    cell(tr, s.tin || "Missing");
    cell(tr, payBy(s), "wrap");
    cell(tr, (sup.rates.find((r) => r.code === s.whtCode) || {}).label || "-", "wrap");
    cell(tr, finance ? button("Edit", () => editSupplier(s)) : "");
    body.append(tr);
  }
  if (!shown.length) {
    const tr = document.createElement("tr");
    const td = cell(tr, q ? "No supplier matches that." : finance ? "No suppliers yet. Add the ones you pay often." : "No suppliers yet. Finance adds them.");
    td.colSpan = 5;
    td.className = "muted";
    body.append(tr);
  }
}

async function editSupplier(existing = null) {
  const s = existing || { whtCode: "services", active: true };
  const fields = [
    { name: "name", label: "Name", value: s.name, attrs: { required: "", maxlength: "120" }, focus: true },
    { name: "tin", label: "TIN", value: s.tin, attrs: { maxlength: "20", placeholder: "As on their invoices" }, hint: "Needed on withholding certificates and returns." },
    { name: "phone", label: "Phone", value: s.phone, attrs: { maxlength: "40" } },
    { name: "email", label: "Email", type: "email", value: s.email, attrs: { maxlength: "120" } },
    { name: "address", label: "Address", value: s.address, attrs: { maxlength: "300" } },
    { name: "whtCode", label: "Withholding when paying", value: s.whtCode, options: sup.rates.map((r) => [r.code, r.label]) },
    { name: "vatRegistered", label: "Registered for VAT (their invoices carry input VAT)", type: "checkbox", value: s.vatRegistered },
    { heading: "Bank" },
    { name: "bankName", label: "Bank", value: s.bankName, attrs: { maxlength: "80" } },
    { name: "bankBranch", label: "Branch", value: s.bankBranch, attrs: { maxlength: "80" } },
    { name: "bankAccountName", label: "Account name", value: s.bankAccountName, attrs: { maxlength: "120" } },
    { name: "bankAccountNumber", label: "Account number", value: s.bankAccountNumber, attrs: { maxlength: "40", inputmode: "numeric" } },
    { heading: "Mobile money" },
    { name: "momoNetwork", label: "Network", value: s.momoNetwork || "", options: [["", "None"], ["MTN", "MTN"], ["Telecel", "Telecel"], ["AirtelTigo", "AirtelTigo"]] },
    { name: "momoNumber", label: "Number", value: s.momoNumber, attrs: { maxlength: "20", inputmode: "tel" } },
    { name: "momoName", label: "Registered name", value: s.momoName, attrs: { maxlength: "120" } },
    { name: "note", label: "Note", value: s.note, multiline: true, attrs: { maxlength: "500" } },
  ];
  if (existing) fields.push({ name: "active", label: "Active (inactive suppliers are hidden when raising requests)", type: "checkbox", value: s.active });
  const saved = await window.DeskShell.formDialog(existing ? `Edit ${s.name}` : "Add a supplier", "", fields, existing ? "Save" : "Add supplier", (values) =>
    existing
      ? window.DeskShell.call("PUT", `/api/suppliers/${existing.id}`, values)
      : window.DeskShell.call("POST", "/api/suppliers", values),
  { wide: true });
  if (saved) {
    $id("sup-status").textContent = existing ? `Saved ${saved.name}.` : `Added ${saved.name}.`;
    await loadSuppliers();
  }
}

// ---- Withholding register -------------------------------------------------------------

async function loadWithholding() {
  const month = $id("wht-month").value;
  const data = await window.DeskShell.call("GET", `/api/withholding?month=${month}`);
  sup.wht = data;
  const due = new Date(`${data.dueOn}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  $id("wht-lead").textContent = data.rows.length
    ? `GHS ${ghsText(data.totals.withheld)} withheld from ${data.rows.length} payment${data.rows.length === 1 ? "" : "s"}. Pay it to the GRA and file the return by ${due}.${data.missingTin ? ` ${data.missingTin} supplier${data.missingTin === 1 ? " has" : "s have"} no TIN yet.` : ""}`
    : `Nothing was withheld from payments in this month.`;
  const body = $id("wht-table").querySelector("tbody");
  body.replaceChildren();
  for (const r of data.rows) {
    const tr = document.createElement("tr");
    cell(tr, r.paidOn);
    cell(tr, r.number);
    cell(tr, r.supplierName, "wrap");
    cell(tr, r.supplierTin || "Missing");
    cell(tr, ghsText(r.gross), "num");
    cell(tr, `${Number(r.whtRate)}%`, "num");
    cell(tr, ghsText(r.withheld), "num");
    cell(tr, button("Certificate", () => certificate(r.id).catch((e) => { $id("wht-status").textContent = e.message; })));
    body.append(tr);
  }
  const foot = $id("wht-table").querySelector("tfoot");
  foot.replaceChildren();
  if (data.rows.length) {
    const tr = document.createElement("tr");
    const label = cell(tr, "Total");
    label.colSpan = 4;
    cell(tr, ghsText(data.totals.gross), "num");
    cell(tr, "", "num");
    cell(tr, ghsText(data.totals.withheld), "num");
    cell(tr, "");
    foot.append(tr);
  }
}

async function certificate(expenseId) {
  $id("wht-status").textContent = "Preparing the certificate…";
  const c = await window.DeskShell.call("GET", `/api/withholding/${expenseId}/certificate`);
  const where = await window.DeskShell.saveDocPdf("Withholding", `${c.certificateNumber}.pdf`, {
    title: "Withholding tax credit certificate",
    subtitle: "Tax deducted at source from a payment to the supplier named below, under the Income Tax Act, 2015 (Act 896).",
    facts: [
      ["Certificate", c.certificateNumber],
      ["Date of payment", c.paidOn],
      ["Supplier", c.supplierName],
      ["Supplier TIN", c.supplierTin || "Not given"],
      ["Supplier address", c.supplierAddress || "-"],
      ["Our reference", [c.number, c.voucher].filter(Boolean).join(" · ")],
    ],
    tables: [{
      headers: ["Description", "Gross amount (GHS)", "Rate", "Tax withheld (GHS)", "Amount paid (GHS)"],
      align: ["l", "r", "r", "r", "r"],
      widths: [3, 1.4, 0.7, 1.4, 1.4],
      rows: [[c.description, ghsText(c.gross), `${Number(c.whtRate)}%`, ghsText(c.withheld), ghsText(c.net)]],
    }],
    notes: [
      "The tax withheld is paid to the Ghana Revenue Authority on the supplier's behalf. The supplier may claim it as a credit against their income tax.",
    ],
    signatures: ["Authorised signatory", "Date"],
  });
  $id("wht-status").textContent = window.DeskAuth.isWeb() ? `Downloaded ${c.certificateNumber}.pdf.` : `Saved and opened ${where}.`;
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const finance = window.DeskShell.atLeast("finance");
  $id("sup-add").hidden = !finance;
  $id("sup-add").onclick = () => editSupplier();
  $id("sup-search").oninput = paintSuppliers;
  $id("sup-inactive").onchange = () => loadSuppliers();
  await loadSuppliers();
  const exports = [{
    label: "Suppliers",
    run: async () => ({
      name: "Suppliers",
      headers: ["Name", "TIN", "Phone", "Email", "Bank", "Account name", "Account number", "MoMo network", "MoMo number", "Withholding", "VAT registered", "Active"],
      rows: sup.list.map((s) => [s.name, s.tin, s.phone, s.email, s.bankName, s.bankAccountName, s.bankAccountNumber, s.momoNetwork, s.momoNumber, (sup.rates.find((r) => r.code === s.whtCode) || {}).label || "", s.vatRegistered, s.active]),
    }),
  }];
  if (finance) {
    $id("wht-panel").hidden = false;
    const now = new Date();
    $id("wht-month").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    $id("wht-month").onchange = () => loadWithholding().catch((e) => { $id("wht-status").textContent = e.message; });
    await loadWithholding();
    await loadAdvances().catch(() => undefined);
    exports.push({
      label: "Withholding for the month",
      run: async () => ({
        name: `Withholding-${sup.wht.month}`,
        headers: ["Date paid", "Request", "Supplier", "Supplier TIN", "Gross (GHS)", "Rate (%)", "Withheld (GHS)", "Paid to supplier (GHS)"],
        rows: sup.wht.rows.map((r) => [r.paidOn, r.number, r.supplierName, r.supplierTin, Number(r.gross), Number(r.whtRate), Number(r.withheld), Number(r.net)]),
      }),
    });
  }
  window.DeskShell.addExport(exports);
};

/** Staff advances not yet accounted for come first; old ones are flagged. */
async function loadAdvances() {
  const data = await window.DeskShell.call("GET", "/api/advances");
  $id("adv-panel").hidden = false;
  $id("adv-lead").textContent = data.open
    ? `GHS ${ghsText(data.outstanding)} on ${data.open} advance${data.open === 1 ? "" : "s"} is still to be accounted for. Retire each one from its expenditure request.`
    : "Every advance paid has been accounted for.";
  const body = $id("adv-table").querySelector("tbody");
  body.replaceChildren();
  for (const a of data.advances) {
    const tr = document.createElement("tr");
    const link = document.createElement("a");
    link.href = "expenditure.html";
    link.textContent = a.number;
    cell(tr, link);
    cell(tr, a.holder, "wrap");
    cell(tr, a.paidOn);
    cell(tr, ghsText(a.amount), "num");
    cell(tr, ghsText(a.retired), "num");
    const out = cell(tr, ghsText(a.outstanding), "num");
    if (Number(a.outstanding) > 0 && a.days > 30) out.classList.add("over");
    cell(tr, Number(a.outstanding) > 0 ? String(a.days) : "-", "num");
    body.append(tr);
  }
  if (!data.advances.length) {
    const tr = document.createElement("tr");
    const td = cell(tr, "No staff advances have been paid.");
    td.colSpan = 7;
    td.className = "muted";
    body.append(tr);
  }
}

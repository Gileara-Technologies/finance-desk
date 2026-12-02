"use strict";

// Quotes: draft, send (numbered then), accepted or declined, and made into a linked invoice.
const qt = { list: [], current: null, clients: [] };
const $q = (id) => document.getElementById(id);
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const STATE = { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined", invoiced: "Invoiced" };
const say = (t) => { $q("qt-status").textContent = t || ""; };

function qEl(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

async function loadList() {
  qt.list = (await window.DeskShell.call("GET", "/api/quotes")).quotes;
  paintList();
}

function paintList() {
  const q = $q("qt-search").value.trim().toLowerCase();
  const body = $q("qt-list").querySelector("tbody");
  body.replaceChildren();
  for (const r of qt.list.filter((x) => !q || (x.client || "").toLowerCase().includes(q) || (x.number || "").toLowerCase().includes(q))) {
    const tr = qEl("tr", qt.current && qt.current.id === r.id ? "on" : "");
    tr.style.cursor = "pointer";
    tr.onclick = () => openQuote(r.id).catch((e) => say(e.message));
    const state = r.expired ? "Expired" : STATE[r.status];
    for (const [text, cls] of [[r.number || "Draft", ""], [r.client || "-", "wrap"], [qDay(r.validUntil), ""], [state, ""], [r.invoiceNumber || (r.status === "invoiced" ? "Draft invoice" : "-"), ""], [gh(r.gross), "num"]]) tr.append(qEl("td", cls, text));
    body.append(tr);
  }
  if (!body.children.length) {
    const tr = qEl("tr");
    const td = qEl("td", "muted", q ? "No quote matches that." : "No quotes yet. Press New quote.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
}

function lineRow(l = { description: "", quantity: "1", unitPrice: "" }, locked = false) {
  const tr = qEl("tr");
  const cell = (input) => {
    const td = qEl("td");
    td.append(input);
    tr.append(td);
  };
  const desc = qEl("input");
  desc.value = l.description || "";
  desc.maxLength = 240;
  desc.placeholder = "What is being quoted";
  desc.className = "line-desc";
  const qty = qEl("input");
  qty.value = l.quantity || "1";
  qty.inputMode = "decimal";
  qty.className = "num";
  const price = qEl("input");
  price.value = l.unitPrice || "";
  price.inputMode = "decimal";
  price.className = "num";
  for (const x of [desc, qty, price]) x.disabled = locked;
  cell(desc);
  cell(qty);
  cell(price);
  const rm = qEl("button", "quiet cx-btn-sm", "Remove");
  rm.type = "button";
  rm.hidden = locked;
  rm.onclick = () => tr.remove();
  cell(rm);
  tr.dataset.id = l.id || "";
  return tr;
}

function readLines() {
  return [...$q("qt-lines").querySelectorAll("tbody tr")].map((tr, i) => {
    const [d, q, p] = tr.querySelectorAll("input");
    return { id: tr.dataset.id || `line-${String(i + 1).padStart(4, "0")}`, description: d.value.trim(), quantity: q.value.trim() || "1", unitPrice: p.value.trim(), unit: "each" };
  }).filter((l) => l.description || l.unitPrice);
}

function readForm() {
  return {
    client: { name: $q("qt-client").value.trim(), email: $q("qt-email").value.trim(), tin: $q("qt-tin").value.trim(), address: $q("qt-address").value.trim(), phone: "" },
    lines: readLines(),
    discountRate: $q("qt-discount").value.trim() || "0",
    withholdingAgent: $q("qt-wht").checked,
    validUntil: $q("qt-valid").value,
    notes: $q("qt-notes").value.trim(),
  };
}

function button(label, fn, cls = "quiet") {
  const b = qEl("button", cls, label);
  b.type = "button";
  b.onclick = () => fn().catch((e) => say(e.message));
  return b;
}

function show(q) {
  qt.current = q;
  $q("qt-editor").hidden = false;
  const locked = !["draft", "sent"].includes(q.status);
  $q("qt-title").textContent = q.number ? `Quote ${q.number}` : "Draft quote";
  const bits = [q.expired ? "Expired" : STATE[q.status]];
  if (q.sentOn) bits.push(`sent ${qDay(q.sentOn)}`);
  if (q.answeredOn && q.status !== "sent") bits.push(`answered ${qDay(q.answeredOn)}${q.answerNote ? ` (${q.answerNote})` : ""}`);
  if (q.invoice) bits.push(`invoice ${q.invoice.number || "draft"}`);
  $q("qt-sub").textContent = bits.join(" · ");
  $q("qt-client").value = q.client.name || "";
  $q("qt-email").value = q.client.email || "";
  $q("qt-tin").value = q.client.tin || "";
  $q("qt-address").value = q.client.address || "";
  $q("qt-valid").value = q.validUntil || "";
  $q("qt-discount").value = String(q.discountRate || "0").replace(/\.00$/, "");
  $q("qt-wht").checked = Boolean(q.withholdingAgent);
  $q("qt-notes").value = q.notes || "";
  for (const x of $q("qt-form").querySelectorAll("input, textarea")) x.disabled = locked;
  $q("qt-notes").disabled = locked;
  const body = $q("qt-lines").querySelector("tbody");
  body.replaceChildren(...(q.lines.length ? q.lines : [{ description: "", quantity: "1", unitPrice: "" }]).map((l) => lineRow(l, locked)));
  $q("qt-add-line").hidden = locked;
  const t = q.totals;
  const kpis = $q("qt-totals");
  kpis.replaceChildren();
  for (const [label, value] of [["Before tax", t.taxable], ["NHIL, GETFund and VAT", t.totalTax], ["Total", t.gross]]) {
    const box = qEl("div", "kpi");
    box.append(qEl("div", "kpi-label", label), qEl("div", "kpi-value", `GHS ${gh(value)}`));
    kpis.append(box);
  }
  const act = $q("qt-actions");
  act.replaceChildren();
  if (!locked) act.append(button("Save", save, "fd-btn"));
  if (q.status === "draft") act.append(button("Send", () => step("send", "Send the quote? It takes its number now. Email the PDF to the client.")), button("Delete", remove));
  if (q.status === "sent") act.append(button("Accepted", () => answer("accept")), button("Declined", () => answer("decline")));
  if (q.status === "sent" || q.status === "accepted") act.append(button("Make the invoice", () => step("invoice", "Make a draft invoice with this quote's client, lines and discount? Check it and issue it from Invoices.")));
  if (q.invoice) act.append(button("Open the invoice", async () => { location.href = "index.html"; }));
  act.append(button("PDF", pdf));
  window.DeskShell.presence("quote", q.id, $q("qt-presence"), !locked);
  paintList();
}

async function openQuote(id) {
  show(await window.DeskShell.call("GET", `/api/quotes/${id}`));
}

async function save() {
  const saved = await window.DeskShell.call("PUT", `/api/quotes/${qt.current.id}`, readForm());
  show(saved);
  await loadList();
  say("Saved.");
  return saved;
}

async function step(action, question) {
  if (["draft", "sent"].includes(qt.current.status)) await save();
  const ok = await window.DeskShell.formDialog(action === "send" ? "Send the quote" : "Make the invoice", question, [], action === "send" ? "Send" : "Make the invoice", () => window.DeskShell.call("POST", `/api/quotes/${qt.current.id}/${action}`, {}));
  if (!ok) return;
  show(ok);
  await loadList();
  say(action === "send" ? `${ok.number} is ready. Save the PDF and email it to the client.` : "The draft invoice is made. Open Invoices to check and issue it.");
}

async function answer(action) {
  const ok = await window.DeskShell.formDialog(action === "accept" ? "The client accepted" : "The client declined", "", [{ name: "note", label: "Note (optional)", attrs: { maxlength: "300", placeholder: action === "accept" ? "e.g. signed copy received" : "e.g. went with another supplier" } }], "Save", (v) => window.DeskShell.call("POST", `/api/quotes/${qt.current.id}/${action}`, v));
  if (!ok) return;
  show(ok);
  await loadList();
}

async function remove() {
  const ok = await window.DeskShell.formDialog("Delete this draft?", "A draft has no number, so nothing is lost.", [], "Delete", () => window.DeskShell.call("DELETE", `/api/quotes/${qt.current.id}`));
  if (!ok) return;
  qt.current = null;
  $q("qt-editor").hidden = true;
  await loadList();
}

async function pdf() {
  const q = qt.current;
  const t = q.totals;
  const rows = q.lines.map((l) => [l.description, l.quantity, gh(l.unitPrice), gh(l.amount)]);
  const footer = [];
  if (Number(t.discount)) footer.push([`Discount ${Number(t.discountRate)}%`, "", "", `(${gh(t.discount)})`]);
  if (Number(t.totalTax)) footer.push(["Taxable value", "", "", gh(t.taxable)], ["NHIL 2.5%", "", "", gh(t.nhil)], ["GETFund levy 2.5%", "", "", gh(t.getfund)], ["VAT 15%", "", "", gh(t.vat)]);
  footer.push(["Total", "", "", `GHS ${gh(t.gross)}`]);
  const name = `${q.number || "Draft-quote"}.pdf`;
  const where = await window.DeskShell.saveDocPdf("Quotes", name, {
    title: "Quotation",
    subtitle: q.number ? `${q.number}` : "Draft",
    facts: [["Quote", q.number || "Draft"], ["Date", qDay(q.sentOn || new Date().toISOString().slice(0, 10))], ["Valid until", qDay(q.validUntil)], ["For", q.client.name], ["Address", q.client.address || "-"], ["TIN", q.client.tin || "-"]],
    tables: [{ headers: ["Description", "Quantity", "Unit price", "Amount"], align: ["l", "r", "r", "r"], widths: [4, 1, 1.4, 1.4], rows, footer }],
    notes: [q.notes, "This is a quotation, not an invoice. Prices hold until the date above. An invoice follows when the work is agreed."].filter(Boolean),
    signatures: ["For the company", "Accepted by the client"],
  });
  say(window.DeskAuth.isWeb() ? `Downloaded ${name}.` : `Saved and opened ${where}.`);
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const canEdit = window.DeskShell.atLeast("staff");
  $q("qt-new").hidden = !canEdit;
  $q("qt-new").onclick = async () => {
    try {
      show(await window.DeskShell.call("POST", "/api/quotes", {}));
      await loadList();
      $q("qt-client").focus();
    } catch (e) {
      say(e.message);
    }
  };
  $q("qt-search").oninput = paintList;
  const wanted = new URLSearchParams(location.search).get("open");
  if (wanted) {
    history.replaceState(null, "", location.pathname);
    setTimeout(() => openQuote(wanted).catch((e) => say(e.message)), 0);
  }
  $q("qt-add-line").onclick = () => $q("qt-lines").querySelector("tbody").append(lineRow());
  $q("qt-client").onchange = () => {
    const c = qt.clients.find((x) => x.name === $q("qt-client").value);
    if (!c) return;
    $q("qt-email").value = c.email || "";
    $q("qt-tin").value = c.tin || "";
    $q("qt-address").value = c.address || "";
    $q("qt-wht").checked = Boolean(c.withholdingAgent);
  };
  qt.clients = (await window.DeskShell.call("GET", "/api/clients").catch(() => ({ clients: [] }))).clients || [];
  $q("qt-clients").replaceChildren(...qt.clients.map((c) => Object.assign(document.createElement("option"), { value: c.name })));
  await loadList();
  window.DeskShell.addExport([{
    label: "Quotes",
    run: async () => ({ name: "Quotes", headers: ["Quote", "Client", "Valid until", "State", "Invoice", "Amount (GHS)"], rows: qt.list.map((r) => [r.number || "Draft", r.client, r.validUntil, r.expired ? "Expired" : STATE[r.status], r.invoiceNumber || "", Number(r.gross)]) }),
  }]);
};

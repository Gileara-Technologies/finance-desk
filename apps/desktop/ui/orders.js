"use strict";

// Purchase orders: draft, approved by someone else (numbered then), received, paid through a
// linked expenditure request, and closed.
const po = { list: [], current: null, suppliers: [] };
const $o = (id) => document.getElementById(id);
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const oDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const STATE = { draft: "Draft", approved: "Approved", received: "Received", closed: "Closed", cancelled: "Cancelled" };
const say = (t) => { $o("po-status").textContent = t || ""; };

function oEl(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

async function loadList() {
  po.list = (await window.DeskShell.call("GET", "/api/purchase-orders")).orders;
  paintList();
}

function paintList() {
  const q = $o("po-search").value.trim().toLowerCase();
  const body = $o("po-list").querySelector("tbody");
  body.replaceChildren();
  for (const r of po.list.filter((x) => !q || (x.supplier?.name || "").toLowerCase().includes(q) || (x.number || "").toLowerCase().includes(q))) {
    const tr = oEl("tr", po.current && po.current.id === r.id ? "on" : "");
    tr.style.cursor = "pointer";
    tr.onclick = () => openOrder(r.id).catch((e) => say(e.message));
    for (const [text, cls] of [[r.number || "Draft", ""], [r.supplier?.name || "-", "wrap"], [oDay(r.neededBy), ""], [STATE[r.status], ""], [gh(r.total), "num"], [gh(r.paid), "num"]]) tr.append(oEl("td", cls, text));
    body.append(tr);
  }
  if (!body.children.length) {
    const tr = oEl("tr");
    const td = oEl("td", "muted", q ? "No order matches that." : "No purchase orders yet. Press New order.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
}

function lineRow(l = { description: "", qty: "1", unitPrice: "" }, locked = false) {
  const tr = oEl("tr");
  const inputs = [["description", 240, "What is ordered"], ["qty", 12, ""], ["unitPrice", 16, ""]].map(([k, max, ph]) => {
    const x = oEl("input");
    x.value = l[k] || (k === "qty" ? "1" : "");
    x.maxLength = max;
    x.placeholder = ph;
    if (k !== "description") {
      x.inputMode = "decimal";
      x.className = "num";
    }
    x.disabled = locked;
    const td = oEl("td");
    td.append(x);
    tr.append(td);
    return x;
  });
  void inputs;
  const rm = oEl("button", "quiet cx-btn-sm", "Remove");
  rm.type = "button";
  rm.hidden = locked;
  rm.onclick = () => tr.remove();
  const td = oEl("td");
  td.append(rm);
  tr.append(td);
  return tr;
}

function readForm() {
  return {
    supplierId: $o("po-supplier").value,
    neededBy: $o("po-needed").value,
    deliverTo: $o("po-deliver").value.trim(),
    notes: $o("po-notes").value.trim(),
    lines: [...$o("po-lines").querySelectorAll("tbody tr")].map((tr) => {
      const [d, q, p] = tr.querySelectorAll("input");
      return { description: d.value.trim(), qty: q.value.trim() || "1", unitPrice: p.value.trim() };
    }).filter((l) => l.description || l.unitPrice),
  };
}

function button(label, fn, cls = "quiet") {
  const b = oEl("button", cls, label);
  b.type = "button";
  b.onclick = () => fn().catch((e) => say(e.message));
  return b;
}

function show(o) {
  po.current = o;
  $o("po-editor").hidden = false;
  const locked = o.status !== "draft";
  const me = (window.DeskShell.email || "").toLowerCase();
  $o("po-title").textContent = o.number ? `Purchase order ${o.number}` : "Draft purchase order";
  const bits = [STATE[o.status]];
  if (o.approvedBy) bits.push(`approved by ${o.approvedBy} on ${oDay(String(o.approvedAt).slice(0, 10))}`);
  if (o.receivedOn) bits.push(`received ${oDay(o.receivedOn)}${o.receivedNote ? ` (${o.receivedNote})` : ""}`);
  $o("po-sub").textContent = bits.join(" · ");
  $o("po-supplier").value = o.supplierId || "";
  $o("po-needed").value = o.neededBy || "";
  $o("po-deliver").value = o.deliverTo || "";
  $o("po-notes").value = o.notes || "";
  for (const x of [$o("po-supplier"), $o("po-needed"), $o("po-deliver"), $o("po-notes")]) x.disabled = locked;
  $o("po-lines").querySelector("tbody").replaceChildren(...(o.lines.length ? o.lines : [{}]).map((l) => lineRow(l, locked)));
  $o("po-add-line").hidden = locked;
  const kpis = $o("po-totals");
  kpis.replaceChildren();
  for (const [label, value] of [["Ordered", o.total], ["Asked for in requests", o.requested], ["Paid", o.paid]]) {
    const box = oEl("div", "kpi");
    box.append(oEl("div", "kpi-label", label), oEl("div", "kpi-value", `GHS ${gh(value)}`));
    kpis.append(box);
  }
  $o("po-requests-wrap").hidden = !o.requests.length;
  $o("po-requests").querySelector("tbody").replaceChildren(...o.requests.map((r) => {
    const tr = oEl("tr");
    for (const [text, cls] of [[r.number || "Draft", ""], [r.status, ""], [gh(r.requested), "num"], [gh(r.paid), "num"]]) tr.append(oEl("td", cls, text));
    return tr;
  }));
  const act = $o("po-actions");
  act.replaceChildren();
  const S = window.DeskShell;
  if (o.status === "draft") {
    act.append(button("Save", save, "fd-btn"), button("Send for approval", () => step("submit", "Send for approval")));
    if (S.atLeast("approver") && o.createdBy.toLowerCase() !== me) act.append(button("Approve", () => step("approve", "Approve")));
    act.append(button("Cancel order", () => step("cancel", "Cancel the order")));
  }
  if (o.status === "approved") act.append(button("Received", () => receive()), button("Cancel order", () => step("cancel", "Cancel the order")));
  if (o.status === "approved" || o.status === "received") {
    act.append(button("Raise the payment request", raiseRequest, "fd-btn"));
    act.append(button("Close", () => step("close", "Close the order")));
  }
  if (o.number) act.append(button("PDF", pdf));
  S.presence("purchase", o.id, $o("po-presence"), !locked);
  paintList();
}

async function openOrder(id) {
  show(await window.DeskShell.call("GET", `/api/purchase-orders/${id}`));
}

async function save() {
  const body = readForm();
  const saved = po.current && po.current.id
    ? await window.DeskShell.call("PUT", `/api/purchase-orders/${po.current.id}`, body)
    : await window.DeskShell.call("POST", "/api/purchase-orders", body);
  show(saved);
  await loadList();
  say("Saved.");
  return saved;
}

async function step(action, label) {
  if (po.current.status === "draft" && action !== "cancel") await save();
  if (action === "approve") return approve();
  const done = await window.DeskShell.call("POST", `/api/purchase-orders/${po.current.id}/${action}`, {});
  show(done);
  await loadList();
  say(action === "submit" ? "Sent to the approvers." : action === "approve" ? `Approved as ${done.number}. Place the order with the supplier.` : `${label}: done.`);
}

/** Approving is signed: the saved signature, or one drawn now. It is printed on the order. */
async function approve() {
  const S = window.DeskShell;
  const pad = S.signaturePad({ saved: await S.savedSignature() });
  const done = await S.formDialog("Approve this purchase order?", `GHS ${gh(po.current.total)} to ${po.current.supplier?.name || "the supplier"}. It takes its number now, and your signature is printed on the order.`, [{ node: pad.el }], "Approve and sign", async () => {
    const signature = pad.value();
    if (!signature) throw new Error("Sign in the box to approve the order.");
    const saved = await S.call("POST", `/api/purchase-orders/${po.current.id}/approve`, { signature });
    await pad.remember(signature);
    return saved;
  });
  if (!done) return;
  show(await S.call("GET", `/api/purchase-orders/${done.id}`));
  await loadList();
  say(`Approved as ${done.number}. Place the order with the supplier.`);
}

/** A data URL as bytes, for the PDF. */
function dataBytes(url) {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(url || ""));
  if (!m) return undefined;
  return Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
}

async function receive() {
  const done = await window.DeskShell.formDialog("Mark the order received", "", [
    { name: "date", label: "Date received", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) },
    { name: "note", label: "Note (optional)", attrs: { maxlength: "300", placeholder: "e.g. all delivered, delivery note 113" } },
  ], "Received", (v) => window.DeskShell.call("POST", `/api/purchase-orders/${po.current.id}/receive`, v));
  if (done) show(done);
}

async function raiseRequest() {
  const done = await window.DeskShell.call("POST", `/api/purchase-orders/${po.current.id}/request`, {});
  show(done.order);
  say("A draft payment request is made from this order. Open Expenditure to check it, attach the supplier's invoice and submit it.");
}

async function pdf() {
  // The full order, with the approver's signature.
  const o = await window.DeskShell.call("GET", `/api/purchase-orders/${po.current.id}`);
  const name = `${o.number}.pdf`;
  const where = await window.DeskShell.saveDocPdf("Orders", name, {
    title: "Purchase order",
    subtitle: o.number,
    facts: [["Order", o.number], ["Approved", oDay(String(o.approvedAt || "").slice(0, 10))], ["Supplier", o.supplier?.name || ""], ["Supplier TIN", o.supplier?.tin || "-"], ["Needed by", oDay(o.neededBy) || "-"], ["Deliver to", o.deliverTo || "-"]],
    tables: [{ headers: ["Description", "Quantity", "Unit price", "Amount"], align: ["l", "r", "r", "r"], widths: [4, 1, 1.4, 1.4], rows: o.lines.map((l) => [l.description, l.qty, gh(l.unitPrice), gh(Number(l.qty) * Number(l.unitPrice))]), footer: [["Total", "", "", `GHS ${gh(o.total)}`]] }],
    notes: [o.notes, `Please quote ${o.number} on your invoice and delivery note.`].filter(Boolean),
    signatures: [
      { label: "Prepared by", name: o.createdBy, date: oDay(String(o.createdAt || "").slice(0, 10)) },
      { label: "Approved by", name: o.approvedByName || o.approvedBy || "", date: oDay(String(o.approvedAt || "").slice(0, 10)), image: dataBytes(o.approvalSignature) },
      { label: "Received for the supplier" },
    ],
  });
  say(window.DeskAuth.isWeb() ? `Downloaded ${name}.` : `Saved and opened ${where}.`);
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  po.suppliers = (await window.DeskShell.call("GET", "/api/suppliers")).suppliers;
  $o("po-supplier").replaceChildren(new Option("Choose a supplier", ""), ...po.suppliers.map((s) => new Option(s.name, s.id)));
  $o("po-new").hidden = !window.DeskShell.atLeast("staff");
  $o("po-new").onclick = () => show({ id: "", status: "draft", lines: [], requests: [], total: "0", requested: "0", paid: "0", createdBy: window.DeskShell.email || "" });
  $o("po-search").oninput = paintList;
  $o("po-add-line").onclick = () => $o("po-lines").querySelector("tbody").append(lineRow());
  await loadList();
  const wanted = new URLSearchParams(location.search).get("open");
  if (wanted) {
    history.replaceState(null, "", location.pathname);
    await openOrder(wanted).catch(() => undefined);
  }
  window.DeskShell.addExport([{
    label: "Purchase orders",
    run: async () => ({ name: "Purchase-orders", headers: ["Order", "Supplier", "Needed by", "State", "Ordered (GHS)", "Asked (GHS)", "Paid (GHS)"], rows: po.list.map((r) => [r.number || "Draft", r.supplier?.name || "", r.neededBy, STATE[r.status], Number(r.total), Number(r.requested), Number(r.paid)]) }),
  }]);
};

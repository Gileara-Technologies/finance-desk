"use strict";
// Expenditure requests for the current unit. Ported from the expenditure desk; the
// register lives on the server and the official form is drawn here with the unit's brand.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ITEM_ROWS = 4;
const APPROVALS = [
  ["dept", "Departmental endorsement", "Department / component manager — confirms need and purpose"],
  ["ops", "Operational review (if required)", "Authorised operational reviewer"],
];
const STATUS_LABEL = {
  draft: "Draft", returned: "Sent back", endorsement: "Endorsement", ops: "Operational review",
  verification: "Finance verification", authorisation: "Authorisation", payment: "Payment",
  paid: "Paid", reconciled: "Reconciled", rejected: "Rejected", cancelled: "Cancelled",
  submitted: "Endorsement", approved: "Payment",
};
const STEP_LEAD = {
  endorsement: "An approver endorses this, or sends it back. You cannot endorse your own request.",
  ops: "Operational review was marked required.",
  verification: "Finance checks the evidence and the amount.",
  authorisation: "Finance records the approved amount. It can be less than the amount asked for.",
  payment: "Finance records the payment. It cannot exceed the approved amount.",
  returned: "Correct it and submit again. The reference stays the same.",
};
const MISSING_MAP = [
  ["transaction type", ".types:first-of-type"],
  ["what 'other' means", "[name=typeOther]"],
  ["department", "[name=department]"],
  ["requesting officer", "[name=requester]"],
  ["payee", "[name=payee]"],
  ["date funds required", "[name=dateRequired]"],
  ["reason for request", "[name=reason]"],
  ["expenditure line", "#items tr:first-child input"],
  ["supporting documents", "[name=missingEvidence]"],
];

const state = { list: [], current: null, dirty: false, busy: false, email: "", settings: null };
let templateBytes = null;

const api = (method, path, body) => window.DeskShell.call(method, path, body);

function toNumber(text) {
  const clean = String(text || "").replace(/,/g, "").replace(/GHS/i, "").trim();
  if (clean === "") return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
function money(n) {
  return n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function ghanaDate(iso) {
  if (!iso || iso.length !== 10) return iso || "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
const label = (r) => r.number || "Draft";

function showBanner(text, kind = "error") {
  const banner = $("#banner");
  banner.textContent = text;
  banner.className = `banner ${kind}`;
  banner.hidden = false;
  if (kind === "ok") setTimeout(() => { if (banner.textContent === text) banner.hidden = true; }, 6000);
}
function clearBanner() {
  $("#banner").hidden = true;
  $$(".missing").forEach((el) => el.classList.remove("missing"));
}
function setDirty(dirty) {
  state.dirty = dirty;
  const el = $("#save-state");
  el.textContent = dirty ? "Unsaved changes" : (state.current ? "Saved" : "");
  el.classList.toggle("dirty", dirty);
}

function renderList() {
  const list = $("#request-list");
  const query = $("#search").value.trim().toLowerCase();
  const rows = state.list.filter((r) => !query || [r.number, r.payee, r.purpose, r.status].join(" ").toLowerCase().includes(query));
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "list-empty";
    empty.textContent = state.list.length ? "No request matches." : "No requests yet.";
    list.append(empty);
    return;
  }
  for (const r of rows) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "request-item";
    button.setAttribute("role", "listitem");
    button.setAttribute("aria-current", String(state.current?.id === r.id));
    button.innerHTML = `<span class="r-ref"></span><span class="r-total"></span><span class="r-sub"></span><span class="pill"></span>`;
    $(".r-ref", button).textContent = label(r);
    $(".r-total", button).textContent = r.total ? `GHS ${money(Number(r.total))}` : "";
    $(".r-sub", button).textContent = [ghanaDate(r.dateSubmitted), r.payee, r.purpose].filter(Boolean).join(" · ") || "Empty draft";
    const pill = $(".pill", button);
    pill.textContent = STATUS_LABEL[r.status] || r.status;
    pill.classList.add(r.status);
    button.addEventListener("click", () => openRequest(r.id));
    list.append(button);
  }
}

async function refreshList() {
  state.list = (await api("GET", "/api/expenses")).requests;
  renderList();
}

function buildItems() {
  const body = $("#items");
  for (let i = 0; i < ITEM_ROWS; i += 1) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="desc"><input type="text" data-item="description" aria-label="Line ${i + 1} description"></td>
      <td class="qty num"><input type="text" inputmode="decimal" data-item="qty" aria-label="Line ${i + 1} quantity"></td>
      <td class="unit num"><input type="text" inputmode="decimal" data-item="unit" aria-label="Line ${i + 1} unit price in GHS"></td>
      <td class="total num" data-total>—</td>`;
    body.append(tr);
  }
}
function buildApprovals() {
  const holder = $("#approvals");
  const template = $("#approval-template");
  for (const [key, title, role] of APPROVALS) {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.block = key;
    $("h3", node).textContent = title;
    $("h3", node).title = role;
    holder.append(node);
  }
}

function recalc() {
  let grand = 0;
  let any = false;
  let bad = false;
  $$("#items tr").forEach((tr) => {
    const qty = toNumber($("[data-item=qty]", tr).value);
    const unit = toNumber($("[data-item=unit]", tr).value);
    const cell = $("[data-total]", tr);
    [$("[data-item=qty]", tr), $("[data-item=unit]", tr)].forEach((input) => input.classList.toggle("missing", Number.isNaN(toNumber(input.value))));
    if (Number.isNaN(qty) || Number.isNaN(unit)) { cell.textContent = "?"; bad = true; return; }
    if (qty === null || unit === null) { cell.textContent = "—"; return; }
    const total = Math.round(qty * unit * 100) / 100;
    cell.textContent = money(total);
    grand += total;
    any = true;
  });
  $("#grand").textContent = bad ? "check the numbers" : (any ? money(grand) : "0.00");
}

function fillForm(record) {
  const form = $("#sheet");
  for (const el of $$("input[name], textarea[name]", form)) {
    if (el.type === "checkbox") el.checked = record[el.name]?.includes(el.value);
    else if (el.type === "radio") el.checked = (record[el.name] || "") === el.value;
    else el.value = record[el.name] ?? "";
  }
  $("#ref-input").value = label(record);
  $$("#items tr").forEach((tr, i) => {
    const item = record.items[i] || {};
    for (const input of $$("[data-item]", tr)) input.value = item[input.dataset.item] || "";
  });
  for (const section of $$("#approvals .approval")) {
    const block = (record.approvals || {})[section.dataset.block] || {};
    for (const input of $$("[data-field]", section)) input.value = block[input.dataset.field] || "";
  }
  recalc();
}

function collect() {
  const form = $("#sheet");
  const body = { types: $$("input[name=types]:checked", form).map((el) => el.value) };
  // Lets the server refuse this save if someone else saved the request after it was opened.
  if (state.current && state.current.updatedAt) body.expectedUpdatedAt = state.current.updatedAt;
  for (const el of $$("input[name], textarea[name]", form)) {
    if (el.name === "types") continue;
    if (el.type === "radio") { if (el.checked) body[el.name] = el.value; continue; }
    body[el.name] = el.value;
  }
  body.items = $$("#items tr").map((tr) => Object.fromEntries($$("[data-item]", tr).map((input) => [input.dataset.item, input.value])));
  body.approvals = Object.fromEntries($$("#approvals .approval").map((section) => [
    section.dataset.block,
    Object.fromEntries($$("[data-field]", section).map((input) => [input.dataset.field, input.value])),
  ]));
  return body;
}

function ownRequest(record) {
  return String(record.requestedBy || "").toLowerCase() === String(state.email || "").toLowerCase();
}

function paintStep(record) {
  const panel = $("#step-panel");
  const status = record.status;
  const finance = window.DeskShell.atLeast("finance");
  const approver = window.DeskShell.atLeast("approver") && !ownRequest(record);
  const open = ["endorsement", "ops", "verification", "authorisation", "payment"].includes(status);
  const mine = (status === "endorsement" || status === "ops") ? approver : ["verification", "authorisation", "payment"].includes(status) ? finance : false;
  panel.hidden = !open;
  if (!open) return;
  $("#step-title").textContent = STATUS_LABEL[status] || status;
  $("#step-lead").textContent = STEP_LEAD[status] || "";
  $("#step-ops-wrap").hidden = status !== "endorsement";
  $("#step-amount-wrap").hidden = status !== "authorisation";
  $("#step-pay").hidden = status !== "payment";
  $("#step-go").hidden = !mine;
  $("#step-back").hidden = !mine || status === "payment";
  $("#step-reject").hidden = !mine || status === "payment";
  $("#step-evidence").hidden = !window.DeskShell.atLeast("staff");
  $("#evidence-list").textContent = (record.evidence || []).map((item) => item.name).join(", ") || "No document on this request yet.";
  if (status === "authorisation") $("#step-amount").value = record.totals ? record.totals.requested : "";
  if (status === "payment") {
    $("#pay-recipient").value = record.payee || "";
    $("#pay-amount").value = record.approvedAmount || "";
    $("#pay-date").value = new Date().toISOString().slice(0, 10);
  }
}

function signatureData() {
  const canvas = $("#step-sign");
  const blank = document.createElement("canvas");
  blank.width = canvas.width;
  blank.height = canvas.height;
  if (canvas.toDataURL() === blank.toDataURL()) return "";
  return canvas.toDataURL("image/png");
}

async function takeStep(action) {
  if (!state.current) return;
  const body = { action, decision: $("#step-decision").value, opsRequired: $("#step-ops").checked, signature: signatureData() };
  if (action === "authorise") body.approvedAmount = $("#step-amount").value;
  if (action === "pay") {
    body.payment = {
      recipient: $("#pay-recipient").value,
      method: $("#pay-method").value,
      date: $("#pay-date").value,
      amount: $("#pay-amount").value,
      voucher: $("#pay-voucher").value,
    };
  }
  if (action === "addEvidence") body.evidence = { name: $("#evidence-name").value, note: "" };
  const saved = await api("POST", `/api/expenses/${state.current.id}/act`, body);
  $("#step-decision").value = "";
  renderRecord(saved);
}

function allowed(need, record) {
  if (need === "own") return record.requestedBy === state.email || window.DeskShell.atLeast("approver");
  return window.DeskShell.atLeast(need);
}

let filesOnRequest = null;
/** The Files panel on the request. An uploaded file also counts as the request's evidence. */
function expenseFiles() {
  if (!filesOnRequest) {
    filesOnRequest = window.DeskShell.filesPanel($("#expense-files"), {
      beforeUpload: saveIfDirty,
      onChange: async () => {
        if (!state.current) return;
        renderRecord(await api("GET", `/api/expenses/${state.current.id}`));
        await refreshList();
      },
    });
  }
  return filesOnRequest;
}

function renderRecord(record) {
  state.current = record;
  expenseFiles().show("expense", record.id);
  $("#empty").hidden = true;
  $("#sheet").hidden = false;
  fillForm(record);
  const editable = record.status === "draft" || record.status === "returned";
  const canWrite = window.DeskShell.atLeast("staff");
  $("#page-one").disabled = !editable || !canWrite;
  $("#ref").textContent = label(record);
  const pill = $("#status-pill");
  pill.textContent = STATUS_LABEL[record.status] || record.status;
  pill.className = `pill ${record.status}`;
  $("#submit-button").hidden = !editable || !canWrite;
  $("#submit-button").textContent = record.status === "returned" ? "Submit again" : "Submit request";
  $("#delete-button").hidden = record.status !== "draft" || !canWrite;
  $("#save-button").hidden = !editable || !canWrite;
  if (!editable) $("#page-two").open = true;
  paintStep(record);
  $("#history").textContent = "History: " + (record.steps || record.history).map((h) => `${h.step || STATUS_LABEL[h.status] || h.status}${h.on ? " " + ghanaDate(h.on) : ""}`).join(" → ");
  setDirty(false);
  renderList();
}

async function guarded(fn) {
  if (state.busy) return;
  state.busy = true;
  $$(".actions button").forEach((b) => { b.disabled = true; });
  try {
    await fn();
  } catch (err) {
    showBanner(err.message);
  } finally {
    state.busy = false;
    $$(".actions button").forEach((b) => { b.disabled = false; });
  }
}

async function save() {
  if (!state.current) return null;
  const record = await api("PUT", `/api/expenses/${state.current.id}`, collect());
  renderRecord(record);
  await refreshList();
  return record;
}
async function saveIfDirty() {
  if (state.dirty && window.DeskShell.atLeast("staff")) await save();
}

async function openRequest(id) {
  await guarded(async () => {
    if (state.current && state.current.id !== id) await saveIfDirty();
    clearBanner();
    renderRecord(await api("GET", `/api/expenses/${id}`));
    window.scrollTo({ top: 0 });
  });
}

async function createRequest() {
  await guarded(async () => {
    await saveIfDirty();
    clearBanner();
    const record = await api("POST", "/api/expenses");
    await refreshList();
    renderRecord(record);
    $("[name=payee]").focus();
  });
}

async function newRequest() {
  const part = await window.DeskShell.pickPart();
  if (!part) return;
  if (part !== window.DeskShell.unitId()) {
    localStorage.setItem("financeDesk.unit", part);
    sessionStorage.setItem("financeDesk.afterPick", "expenditure");
    location.reload();
    return;
  }
  await createRequest();
}

function highlightMissing(message) {
  const lower = message.toLowerCase();
  let first = null;
  for (const [word, selector] of MISSING_MAP) {
    if (!lower.includes(word)) continue;
    const el = $(selector);
    if (!el) continue;
    el.classList.add("missing");
    first = first || el;
  }
  if (first && first.focus) first.focus();
}

async function submitRequest() {
  await guarded(async () => {
    clearBanner();
    await save();
    try {
      const path = state.current.status === "returned" ? `/api/expenses/${state.current.id}/act` : `/api/expenses/${state.current.id}/submit`;
      const body = state.current.status === "returned" ? { action: "submit", opsRequired: $("#step-ops") && $("#step-ops").checked } : undefined;
      renderRecord(await api("POST", path, body));
    } catch (err) {
      highlightMissing(err.message);
      throw err;
    }
    await refreshList();
    showBanner(`${label(state.current)} submitted. Save the PDF to print or send it for approval.`, "ok");
  });
}

async function changeStatus(status, text) {
  if (status === "cancelled" && !confirm(`Cancel ${label(state.current)}? It stays in the register as cancelled.`)) return;
  await guarded(async () => {
    clearBanner();
    await saveIfDirty();
    renderRecord(await api("POST", `/api/expenses/${state.current.id}/status`, { status }));
    await refreshList();
    showBanner(`${label(state.current)}: ${text.toLowerCase()} done.`, "ok");
  });
}

async function openPdf() {
  await guarded(async () => {
    clearBanner();
    await saveIfDirty();
    if (!templateBytes) templateBytes = new Uint8Array(await (await fetch("expenditure-form.pdf")).arrayBuffer());
    const unit = window.DeskShell.current;
    const bytes = await window.FinanceCore.renderExpenseForm(state.current, templateBytes, {
      unitName: unit.name,
      tagline: state.settings?.tagline || "",
      logo: (await window.DeskShell.image("logo")) || (await window.DeskShell.image("icon")) || undefined,
    });
    const name = `${state.current.number || `draft-${state.current.id.slice(0, 8)}`}.pdf`;
    const path = await window.DeskAuth.savePdf(window.DeskShell.folder("Expenditure"), name, bytes);
    showBanner(`PDF saved to ${path}`, "ok");
  });
}

async function duplicate() {
  await guarded(async () => {
    await saveIfDirty();
    const record = await api("POST", `/api/expenses/${state.current.id}/duplicate`);
    await refreshList();
    renderRecord(record);
    showBanner("Copied into a new draft. Check the dates and amounts.", "ok");
  });
}

async function deleteDraft() {
  if (!confirm("Delete this draft? It has no number yet, so nothing is lost from the register.")) return;
  await guarded(async () => {
    await api("DELETE", `/api/expenses/${state.current.id}`);
    state.current = null;
    setDirty(false);
    $("#sheet").hidden = true;
    $("#empty").hidden = false;
    clearBanner();
    await refreshList();
  });
}

function wire() {
  buildItems();
  buildApprovals();
  $("#new-request").addEventListener("click", newRequest);
  $("#empty-new").addEventListener("click", newRequest);
  $("#sheet").addEventListener("submit", (e) => { e.preventDefault(); guarded(async () => { clearBanner(); await save(); }); });
  $("#submit-button").addEventListener("click", submitRequest);
  $("#step-go").addEventListener("click", () => guarded(async () => {
    const action = { endorsement: "endorse", ops: "review", verification: "verify", authorisation: "authorise", payment: "pay" }[state.current.status];
    await takeStep(action);
  }));
  $("#step-back").addEventListener("click", () => guarded(() => takeStep("sendBack")));
  $("#step-reject").addEventListener("click", () => guarded(() => takeStep("reject")));
  $("#step-evidence").addEventListener("click", () => guarded(() => takeStep("addEvidence")));
  const canvas = $("#step-sign");
  const pen = canvas.getContext("2d");
  let drawing = false;
  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    const src = event.touches ? event.touches[0] : event;
    return [(src.clientX - rect.left) * (canvas.width / rect.width), (src.clientY - rect.top) * (canvas.height / rect.height)];
  };
  canvas.addEventListener("pointerdown", (event) => { drawing = true; const [x, y] = point(event); pen.beginPath(); pen.moveTo(x, y); });
  canvas.addEventListener("pointermove", (event) => { if (!drawing) return; const [x, y] = point(event); pen.lineTo(x, y); pen.stroke(); });
  canvas.addEventListener("pointerup", () => { drawing = false; });
  $("#open-pdf").addEventListener("click", openPdf);
  $("#duplicate-button").addEventListener("click", duplicate);
  $("#delete-button").addEventListener("click", deleteDraft);
  $("#search").addEventListener("input", renderList);
  $("#sheet").addEventListener("input", (e) => {
    if (e.target.closest("#items")) recalc();
    if (e.target.classList.contains("missing") && e.target.value) e.target.classList.remove("missing");
    setDirty(true);
  });
  $("#sheet").addEventListener("change", () => setDirty(true));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && state.current) {
      e.preventDefault();
      guarded(async () => { clearBanner(); await save(); });
    }
  });
}

window.startDesk = async () => {
  wire();
  try {
    const unit = await window.DeskShell.load();
    if (!unit) {
      $("#empty").hidden = true;
      return;
    }
    const me = await api("GET", "/api/me");
    state.email = me.email;
    state.settings = await api("GET", "/api/settings");
    window.DeskShell.addExport([{
      label: "Expenditure requests",
      run: async () => {
        await refreshListForExport();
        return {
          name: "Expenditure",
          headers: ["Number", "Status", "Payee", "Purpose", "Requested by", "Date submitted", "Amount requested (GHS)"],
          rows: state.list.map((r) => [r.number || "Draft", r.status.charAt(0).toUpperCase() + r.status.slice(1), r.payee, r.purpose, r.requestedBy, r.dateSubmitted || "", r.total]),
        };
      },
    }]);
    $("#brand-legal").textContent = state.settings.serviceOf ? `${unit.name}, a service of ${state.settings.serviceOf}` : state.settings.legalName || unit.name;
    $("#unit-eyebrow").textContent = unit.path && unit.path.length ? unit.path.join(" · ") : unit.name;
    const canWrite = window.DeskShell.atLeast("staff");
    $("#new-request").disabled = !canWrite;
    $("#empty-new").disabled = !canWrite;
    const icon = await window.DeskShell.image("icon");
    if (icon) $("#unit-icon").src = URL.createObjectURL(new Blob([icon]));
    await refreshList();
    if (sessionStorage.getItem("financeDesk.afterPick") === "expenditure") {
      sessionStorage.removeItem("financeDesk.afterPick");
      await createRequest();
    } else if (state.list.length) await openRequest(state.list[0].id);
  } catch (err) {
    $("#empty").hidden = false;
    $("#sheet").hidden = true;
    $("#empty p").textContent = err.message;
  }
};

/** The list as it is on the server now, so an export includes what others changed. */
async function refreshListForExport() {
  state.list = (await api("GET", "/api/expenses")).requests;
}

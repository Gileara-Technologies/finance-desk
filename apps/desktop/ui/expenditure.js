"use strict";
// Expenditure requests for the current unit. Ported from the expenditure desk; the
// register lives on the server and the official form is drawn here with the unit's brand.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ITEM_ROWS = 4;
const MAX_ITEMS = 40;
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
  endorsement: "The line manager named on the request approves it, or sends it back. Tick the box below if the Company MD must also see it.",
  ops: "The Company MD gives operational oversight: approve it, or send it back.",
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

const state = { list: [], current: null, dirty: false, busy: false, email: "", settings: null, covering: [], suppliers: [], whtRates: [] };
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
/** Drafts and returned requests save themselves a few seconds after the last change. */
async function autosaveRequest() {
  const r = state.current;
  if (!state.dirty || state.busy || state.autosaving || !r || !["draft", "returned"].includes(r.status) || !window.DeskShell.atLeast("staff")) return;
  if (document.querySelector("dialog[open]")) {
    state.autosaveTimer = setTimeout(autosaveRequest, 2500);
    return;
  }
  const edits = state.edits;
  state.autosaving = true;
  $("#save-state").textContent = "Saving…";
  try {
    const record = await api("PUT", `/api/expenses/${r.id}`, collect());
    // Keep what is on screen (the person may still be typing); take the saved version's stamp.
    state.current = record;
    if (state.edits === edits) setDirty(false);
    else setDirty(true);
    refreshList().catch(() => undefined);
  } catch (err) {
    $("#save-state").textContent = "Not saved";
    showBanner(err.message);
  } finally {
    state.autosaving = false;
  }
}

addEventListener("beforeunload", (event) => {
  if (state.dirty && state.current && ["draft", "returned"].includes(state.current.status)) {
    event.preventDefault();
    event.returnValue = "";
  }
});

function setDirty(dirty) {
  if (dirty) state.edits = (state.edits || 0) + 1;
  clearTimeout(state.autosaveTimer);
  if (dirty) state.autosaveTimer = setTimeout(autosaveRequest, 2500);
  state.dirty = dirty;
  const el = $("#save-state");
  el.textContent = dirty ? "Unsaved changes" : (state.current ? "Saved" : "");
  el.classList.toggle("dirty", dirty);
}

function renderList() {
  const list = $("#request-list");
  const query = $("#search").value.trim().toLowerCase();
  const f = (k) => $(`#exp-filters [data-f=${k}]`).value;
  const status = f("status");
  const from = f("from");
  const to = f("to");
  const OPEN = ["endorsement", "ops", "verification", "authorisation", "payment", "submitted", "approved"];
  const statusOk = (s) => !status || (status === "open" ? OPEN.includes(s) : status === "paid" ? ["paid", "reconciled"].includes(s) : status === "closed" ? ["rejected", "cancelled"].includes(s) : s === status);
  const rows = state.list.filter((r) => (!query || [r.number, r.payee, r.purpose, r.status].join(" ").toLowerCase().includes(query))
    && statusOk(r.status)
    && (!from || String(r.dateSubmitted || "") >= from)
    && (!to || String(r.dateSubmitted || "") <= to));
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

/** The lines table: the form's four rows at least, more as they are added (up to MAX_ITEMS). */
function buildItems(count = ITEM_ROWS) {
  const body = $("#items");
  body.replaceChildren();
  for (let i = 0; i < Math.max(ITEM_ROWS, count); i += 1) body.append(itemRow(i));
  paintItemTools();
}

function itemRow(i) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
      <td class="desc"><input type="text" data-item="description" aria-label="Line ${i + 1} description"></td>
      <td class="qty num"><input type="text" inputmode="decimal" data-item="qty" aria-label="Line ${i + 1} quantity"></td>
      <td class="unit num"><input type="text" inputmode="decimal" data-item="unit" aria-label="Line ${i + 1} unit price in GHS"></td>
      <td class="total num" data-total>—</td>`;
  if (i >= ITEM_ROWS) {
    const drop = document.createElement("button");
    drop.type = "button";
    drop.className = "quiet line-drop";
    drop.textContent = "×";
    drop.setAttribute("aria-label", `Remove line ${i + 1}`);
    drop.onclick = () => {
      tr.remove();
      renumberItems();
      recalc();
      setDirty(true);
    };
    const desc = tr.querySelector("td.desc");
    desc.classList.add("with-drop");
    desc.append(drop);
  }
  return tr;
}

function renumberItems() {
  $$("#items tr").forEach((tr, i) => {
    $("[data-item=description]", tr).setAttribute("aria-label", `Line ${i + 1} description`);
  });
  paintItemTools();
}

function paintItemTools() {
  const count = $$("#items tr").length;
  const add = $("#add-item");
  if (add) add.disabled = count >= MAX_ITEMS;
  const hint = $("#items-hint");
  if (hint) hint.textContent = count > ITEM_ROWS
    ? `${count} lines. The printed form shows the first ${ITEM_ROWS - 1} and a total for the rest, with every line on a schedule page.`
    : `Add more lines if you need them (up to ${MAX_ITEMS}). Past ${ITEM_ROWS}, the printed form adds a schedule page.`;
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
  for (const el of $$("input[name], textarea[name], select[name]", form)) {
    if (el.type === "checkbox") el.checked = record[el.name]?.includes(el.value);
    else if (el.type === "radio") el.checked = (record[el.name] || "") === el.value;
    else el.value = record[el.name] ?? "";
  }
  $("#ref-input").value = label(record);
  buildItems((record.items || []).length);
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
  for (const el of $$("input[name], textarea[name], select[name]", form)) {
    if (el.name === "types") continue;
    if (el.type === "radio") { if (el.checked) body[el.name] = el.value; continue; }
    body[el.name] = el.value;
  }
  // Amounts go without thousands separators; the description goes as typed.
  body.items = $$("#items tr").map((tr) => Object.fromEntries($$("[data-item]", tr).map((input) => [input.dataset.item, input.dataset.item === "description" ? input.value : input.value.replace(/,/g, "").trim()])));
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
  // Name who acts now: the line manager, then the Company MD, then finance.
  const who = status === "endorsement" && record.lineManagerEmail ? ` Waiting for ${record.lineManager || record.lineManagerEmail}.` : status === "ops" && record.mdEmail ? ` Waiting for the Company MD (${record.mdEmail}).` : "";
  const overNote = status === "endorsement" && record.costCentre && record.costCentre.over ? " It is over its cost centre's budget, so it will go to the Company MD." : "";
  $("#step-lead").textContent = `${STEP_LEAD[status] || ""}${who}${overNote}`;
  const opsLabel = $("#step-ops-wrap");
  if (opsLabel && opsLabel.lastChild && opsLabel.lastChild.nodeType === 3) opsLabel.lastChild.textContent = " Needs operational oversight: send it to the Company MD next";
  $("#step-ops-wrap").hidden = status !== "endorsement";
  $("#step-amount-wrap").hidden = status !== "authorisation";
  $("#step-pay").hidden = status !== "payment";
  // Amount rules: named people sign off before finance can authorise.
  const needed = status === "authorisation" ? record.signoffsNeeded || [] : [];
  const given = record.signoffs || [];
  const box = $("#step-signoffs");
  box.hidden = !needed.length && !given.length;
  box.replaceChildren();
  if (!box.hidden) {
    const head = document.createElement("p");
    head.className = "signoffs-head";
    head.textContent = needed.length ? "Its amount needs these sign-offs before finance authorises it." : "Sign-offs given";
    box.append(head);
    for (const s of given) {
      const row = document.createElement("p");
      row.className = "signoff done";
      row.textContent = `✓ ${s.tier}: ${s.decision} — ${s.by}${s.onBehalfOf ? ` for ${s.onBehalfOf}` : ""}, ${s.on}`;
      box.append(row);
    }
    const me = String(state.email || "").toLowerCase();
    for (const tier of needed) {
      const row = document.createElement("div");
      row.className = "signoff waiting";
      const text = document.createElement("span");
      const who = tier.approvers.map((a, i) => (tier.approverNames && tier.approverNames[i]) || a);
      text.textContent = `${tier.label} (over GHS ${Number(tier.over).toLocaleString("en-GH")}): waiting for ${who.join(" or ")}`;
      row.append(text);
      const canSign = !ownRequest(record) && tier.approvers.some((a) => a.toLowerCase() === me || state.covering.includes(a.toLowerCase()));
      if (canSign) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "primary";
        button.textContent = `Sign off as ${tier.label}`;
        button.onclick = () => guarded(() => takeStep("signOff", { tier: tier.label }));
        row.append(button);
      }
      box.append(row);
    }
  }
  $("#step-go").hidden = !mine || needed.length > 0;
  if (needed.length) $("#step-amount-wrap").hidden = true;
  $("#step-back").hidden = !mine || status === "payment";
  $("#step-reject").hidden = !mine || status === "payment";
  $("#step-evidence").hidden = !window.DeskShell.atLeast("staff");
  $("#evidence-list").textContent = (record.evidence || []).map((item) => item.name).join(", ") || "No document on this request yet.";
  if (status === "authorisation") $("#step-amount").value = record.totals ? record.totals.requested : "";
  if (status === "payment") {
    $("#pay-recipient").value = record.payee || "";
    $("#pay-amount").value = record.approvedAmount || "";
    $("#pay-date").value = new Date().toISOString().slice(0, 10);
    // Withholding: the supplier's usual type, which finance can change.
    const supplier = state.suppliers.find((x) => x.id === record.supplierId);
    const usual = supplier ? state.whtRates.find((r) => r.code === supplier.whtCode) : null;
    $("#pay-wht").value = usual ? usual.rate : "0";
    $("#pay-vat").value = "";
    showNet();
  }
}

/** What the supplier receives after withholding, shown while finance fills in the payment. */
function showNet() {
  const gross = Number(String($("#pay-amount").value).replaceAll(",", "")) || 0;
  const rate = Number($("#pay-wht").value) || 0;
  const withheld = Math.round(gross * rate) / 100;
  $("#pay-net").textContent = rate
    ? `Withhold GHS ${money(withheld)} for the GRA and send the supplier GHS ${money(gross - withheld)}. A certificate is ready under Suppliers once paid.`
    : `Send the supplier GHS ${money(gross)}. Nothing is withheld.`;
}

/** A paid staff advance: what is still to be accounted for, and its retirements. */
function paintAdvance(record) {
  const panel = $("#advance-panel");
  const paid = record.status === "paid" || record.status === "reconciled";
  panel.hidden = !(record.advanceOutstanding !== null && record.advanceOutstanding !== undefined && paid);
  if (panel.hidden) return;
  const left = Number(record.advanceOutstanding);
  $("#advance-lead").textContent = left > 0
    ? `GHS ${money(left)} of the GHS ${money(record.payment.amount)} advanced is still to be accounted for. Upload the receipts under Files, then finance records the retirement.`
    : `Fully accounted for: GHS ${money(record.payment.amount)} advanced, all retired.`;
  $("#advance-list").replaceChildren(...(record.retirements || []).map((r) => {
    const li = document.createElement("li");
    li.className = "muted small";
    li.textContent = `${r.date}: spent GHS ${money(r.spent)}, returned GHS ${money(r.returned)}${r.note ? ` · ${r.note}` : ""} · ${r.by}`;
    return li;
  }));
  $("#advance-retire").hidden = !(left > 0 && window.DeskShell.atLeast("finance"));
}

async function recordRetirement() {
  const record = state.current;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const saved = await window.DeskShell.formDialog(`Retire ${record.number}`, `GHS ${money(record.advanceOutstanding)} is still to be accounted for. Enter what the receipts show was spent, and any cash handed back.`, [
    { name: "spent", label: "Spent, with receipts (GHS)", value: record.advanceOutstanding, attrs: { inputmode: "decimal" }, focus: true },
    { name: "returned", label: "Cash returned (GHS)", value: "", attrs: { inputmode: "decimal" } },
    { name: "date", label: "Date", type: "date", value: today, attrs: { required: "", max: today } },
    { name: "note", label: "Note", attrs: { maxlength: "300", placeholder: "Fuel and per diem, receipts attached" } },
  ], "Record retirement", (v) => api("POST", `/api/expenses/${record.id}/act`, { action: "retire", retirement: v }));
  if (saved) renderRecord(saved);
}

/** The unit's spend lines for the year, offered on page 1. */
async function loadBudgetLines() {
  const data = await api("GET", "/api/budget").catch(() => ({ lines: [] }));
  $("#budget-lines").replaceChildren(...(data.lines || []).filter((l) => l.kind === "spend").map((l) => new Option(`${l.name} (GHS ${money(l.left)} left this year)`, l.name)));
}

/** How the request sits against its budget line, as the server last worked it out. */
function paintBudgetCheck(record) {
  const box = $("#budget-check");
  const check = record && record.budgetCheck;
  box.hidden = !check;
  if (!check) return;
  box.textContent = check.found ? `${check.message}${check.over && check.control === "block" ? " It cannot be submitted or authorised until the budget allows it." : ""}` : `${check.message} It will not count against a budget line.`;
  box.classList.toggle("over", Boolean(check.over));
}

/** Suppliers of the unit's legal company, for the picker on page 1 and the withholding at payment. */
/** People who can be named as line manager: colleagues in Centra, not the requester. */
async function loadLineManagers() {
  const pick = $("#line-manager-pick");
  if (!pick) return;
  const people = (await api("GET", "/api/colleagues").catch(() => ({ people: [] }))).people || [];
  state.colleagues = people;
  const keep = pick.value;
  pick.replaceChildren(new Option("Choose your line manager", ""), ...people
    .filter((p) => String(p.email).toLowerCase() !== String(state.email || window.DeskShell.email).toLowerCase())
    .map((p) => new Option(p.name ? `${p.name}${p.title ? `, ${p.title}` : ""}` : p.email, p.email)));
  pick.value = keep;
  pick.onchange = () => {
    const p = people.find((x) => x.email === pick.value);
    const hidden = $("[name=lineManager]");
    if (hidden) hidden.value = p ? `${p.name || p.email}${p.title ? `, ${p.title}` : ""}` : "";
    setDirty(true);
  };
}

/** Under the cost centre box: where the request stands against its budget. */
function paintCostCentre(record) {
  const box = $("#cc-check");
  if (!box) return;
  const c = record.costCentre;
  box.hidden = !c;
  if (!c) return;
  box.textContent = c.message;
  box.classList.toggle("over", Boolean(c.over));
}

async function loadSuppliers() {
  const data = await api("GET", "/api/suppliers").catch(() => ({ suppliers: [], whtRates: [] }));
  state.suppliers = data.suppliers;
  state.whtRates = data.whtRates;
  const pick = $("#supplier-pick");
  pick.replaceChildren(new Option("One-off payee (not in the register)", ""));
  for (const x of data.suppliers) pick.append(new Option(x.tin ? `${x.name} (${x.tin})` : x.name, x.id));
  $("#pay-wht").replaceChildren(...data.whtRates.map((r) => new Option(r.label, r.rate)));
}

const SIGNED_ACTIONS = new Set(["endorse", "review", "verify", "authorise", "signOff"]);
let stepPad = null;

/** The signature pad on the step panel, made once with the saved signature. */
async function mountStepPad() {
  if (stepPad) return stepPad;
  stepPad = window.DeskShell.signaturePad({ saved: await window.DeskShell.savedSignature() });
  $("#step-sign").replaceChildren(stepPad.el);
  return stepPad;
}

function signatureData() {
  return stepPad ? stepPad.value() : "";
}

async function takeStep(action, extra = {}) {
  if (!state.current) return;
  const signature = SIGNED_ACTIONS.has(action) ? signatureData() : "";
  if (SIGNED_ACTIONS.has(action) && !signature) throw new Error("Sign in the box before you take this step.");
  const body = { action, decision: $("#step-decision").value, opsRequired: $("#step-ops").checked, signature, ...extra };
  if (action === "authorise") body.approvedAmount = $("#step-amount").value;
  if (action === "pay") {
    body.payment = {
      recipient: $("#pay-recipient").value,
      method: $("#pay-method").value,
      date: $("#pay-date").value,
      amount: $("#pay-amount").value,
      voucher: $("#pay-voucher").value,
      whtRate: $("#pay-wht").value,
      inputVat: $("#pay-vat").value,
    };
  }
  if (action === "addEvidence") body.evidence = { name: $("#evidence-name").value, note: "" };
  const saved = await api("POST", `/api/expenses/${state.current.id}/act`, body);
  if (signature && stepPad) {
    await stepPad.remember(signature);
    stepPad.reset(await window.DeskShell.savedSignature());
  }
  $("#step-decision").value = "";
  renderRecord(saved);
}

function allowed(need, record) {
  if (need === "own") return record.requestedBy === state.email || window.DeskShell.atLeast("approver");
  return window.DeskShell.atLeast(need);
}

let commentsOnRequest = null;
function expenseComments() {
  if (!commentsOnRequest) commentsOnRequest = window.DeskShell.commentsPanel($("#expense-comments"));
  return commentsOnRequest;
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
  window.DeskShell.presence("expense", record.id, document.getElementById("expense-presence"), ["draft", "returned"].includes(record.status));
  expenseFiles().show("expense", record.id);
  expenseComments().show("expense", record.id);
  $("#empty").hidden = true;
  $("#sheet").hidden = false;
  fillForm(record);
  paintBudgetCheck(record);
  paintCostCentre(record);
  paintAdvance(record);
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
  paintSigned(record);
  mountStepPad().catch(() => undefined);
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
  clearTimeout(state.autosaveTimer);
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
  await guidedRequest();
}

const TYPE_CHOICES = [
  ["allowance", "Allowance", "Per diem, transport or similar paid to staff."],
  ["advance", "Advance", "Money given before spending; retired later with receipts."],
  ["reimbursement", "Reimbursement", "Paying someone back for what they already spent."],
  ["operational", "Operational expense", "Paying a supplier for goods or services."],
  ["other", "Other", "Something else: say what."],
];

/**
 * A new request, one step at a time. The draft is made first (so the requester's details carry
 * over from their last request); closing the steps without finishing deletes that empty draft.
 */
async function guidedRequest() {
  await saveIfDirty();
  clearBanner();
  const S = window.DeskShell;
  const record = await api("POST", "/api/expenses");
  if (!state.suppliers.length) await loadSuppliers().catch(() => undefined);
  if (!state.colleagues) await loadLineManagers().catch(() => undefined);
  const data = {
    types: [...(record.types || [])],
    typeOther: record.typeOther || "",
    requester: record.requester || S.name ? record.requester || `${S.name}${S.title ? `, ${S.title}` : ""}` : "",
    department: record.department || "",
    // No line manager yet: the requester's operational manager from the reporting lines.
    lineManager: record.lineManager || (!record.lineManagerEmail && S.lineManager ? S.lineManager.name || S.lineManager.email : ""),
    lineManagerEmail: record.lineManagerEmail || (S.lineManager ? S.lineManager.email : ""),
    project: record.project || "",
    supplierId: "",
    payee: record.payee || "",
    billCurrency: record.billCurrency || "GHS",
    billAmount: record.billAmount || "",
    billRate: record.billRate || "",
    paymentRoute: record.paymentRoute || "",
    dateRequired: record.dateRequired || "",
    lines: [],
    budgetLine: record.budgetLine || "",
    reason: record.reason || "",
    documents: record.documents || "attached",
    missingEvidence: "",
  };
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const total = () => data.lines.reduce((t, l) => {
    const q = toNumber(l.qty);
    const u = toNumber(l.unitPrice);
    return t + (q && u && !Number.isNaN(q) && !Number.isNaN(u) ? Math.round(q * u * 100) / 100 : 0);
  }, 0);
  const budgetOptions = [...document.querySelectorAll("#budget-lines option")].map((o) => o.value);
  const templates = await myTemplates().catch(() => []);
  const useTemplate = (tpl) => {
    for (const k of ["typeOther", "requester", "department", "lineManager", "project", "supplierId", "payee", "paymentRoute", "budgetLine", "reason", "documents"]) if (tpl[k] !== undefined && tpl[k] !== "") data[k] = tpl[k];
    if (Array.isArray(tpl.types) && tpl.types.length) data.types = [...tpl.types];
    if (Array.isArray(tpl.items) && tpl.items.length) data.lines = tpl.items.map((i) => ({ description: i.description, qty: i.qty || "1", unitPrice: i.unit }));
  };

  const steps = [
    ...(templates.length ? [{
      label: "Start",
      title: "Start from a template?",
      lead: "Your saved templates fill in the payee, lines and reason. You can change anything after.",
      render(body) {
        const list = node("div", "cx-choice-list");
        const options = [["", "A blank request", "Fill in each step yourself."], ...templates.map((t) => [t.id, t.name, [t.payee, t.items && t.items.length ? `${t.items.length} line${t.items.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")])];
        for (const [id, title, sub] of options) {
          const label = node("label", "cx-choice");
          const radio = Object.assign(node("input"), { type: "radio", name: "wiz-template", value: id, checked: (data.templateId || "") === id });
          radio.onchange = () => { data.templateId = id; };
          const text = node("span");
          text.append(node("strong", "", title), node("span", "cx-muted", sub));
          label.append(radio, text);
          if (id) {
            const drop = node("button", "cx-link-btn", "Remove");
            drop.type = "button";
            drop.onclick = async (e) => {
              e.preventDefault();
              await window.DeskShell.call("DELETE", `/api/me/templates/${id}`, undefined, "");
              label.remove();
            };
            label.append(drop);
          }
          list.append(label);
        }
        body.append(list);
      },
      check() {
        const tpl = templates.find((t) => t.id === data.templateId);
        if (tpl && data.appliedTemplate !== tpl.id) {
          useTemplate(tpl);
          data.appliedTemplate = tpl.id;
        }
      },
    }] : []),
    {
      label: "Type",
      title: "What kind of payment is this?",
      lead: "Tick all that apply.",
      render(body) {
        const list = node("div", "cx-choice-list");
        for (const [value, title, sub] of TYPE_CHOICES) {
          const label = node("label", "cx-choice");
          const box = Object.assign(node("input"), { type: "checkbox", value, checked: data.types.includes(value) });
          box.onchange = () => {
            data.types = TYPE_CHOICES.map(([v]) => v).filter((v) => (v === value ? box.checked : data.types.includes(v)));
            other.hidden = !data.types.includes("other");
          };
          const text = node("span");
          text.append(node("strong", "", title), node("span", "cx-muted", sub));
          label.append(box, text);
          list.append(label);
        }
        const other = S.wizField("What is it?", data.typeOther, { attrs: { maxlength: "60" }, onInput: (v) => { data.typeOther = v; } });
        other.hidden = !data.types.includes("other");
        body.append(list, other);
      },
      check() {
        if (!data.types.length) throw new Error("Choose at least one kind of payment.");
        if (data.types.includes("other") && !data.typeOther.trim()) throw new Error("Say what 'Other' means.");
      },
    },
    {
      label: "You",
      title: "Who is asking?",
      lead: "These carry over to your next request.",
      render(body) {
        const grid = node("div", "cx-wiz-grid");
        grid.append(
          S.wizField("Requesting officer and position", data.requester, { attrs: { placeholder: "Name, position" }, onInput: (v) => { data.requester = v; } }),
          S.wizField("Department or component", data.department, { onInput: (v) => { data.department = v; } }),
          S.wizField("Your line manager (approves it first)", data.lineManagerEmail, {
            kind: "select",
            options: [["", "Choose your line manager"], ...(state.colleagues || []).filter((p) => String(p.email).toLowerCase() !== String(S.email).toLowerCase()).map((p) => [p.email, p.name ? `${p.name}${p.title ? `, ${p.title}` : ""}` : p.email]), ...(S.lineManager && !(state.colleagues || []).some((p) => String(p.email).toLowerCase() === S.lineManager.email.toLowerCase()) ? [[S.lineManager.email, S.lineManager.name || S.lineManager.email]] : [])],
            hint: S.lineManager ? "Filled in from your reporting line on the Organisation page. Choose someone else if they are away." : "",
            onInput: (v) => {
              data.lineManagerEmail = v;
              const p = (state.colleagues || []).find((x) => x.email === v);
              data.lineManager = p ? `${p.name || p.email}${p.title ? `, ${p.title}` : ""}` : "";
            },
          }),
          S.wizField("Cost centre or project", data.project, { attrs: { list: "project-list", maxlength: "200", placeholder: "e.g. GIL-MKT" }, hint: "Every request is charged to a cost centre. Over its budget, the Company MD must approve.", onInput: (v) => { data.project = v; } }),
        );
        body.append(grid);
      },
      check() {
        if (!data.requester.trim()) throw new Error("Enter the requesting officer.");
        if (!data.department.trim()) throw new Error("Enter the department or component.");
        if (!data.lineManagerEmail) throw new Error("Choose your line manager. They approve the request first.");
        if (!data.project.trim()) throw new Error("Choose the cost centre or project it is charged to.");
      },
    },
    {
      label: "Payee",
      title: "Who gets paid, and when?",
      render(body) {
        const payee = S.wizField("Payee or recipient", data.payee, { onInput: (v) => { data.payee = v; } });
        if (state.suppliers.length) {
          body.append(S.wizField("Supplier from the register", data.supplierId, {
            kind: "select",
            options: [["", "One-off payee (not in the register)"], ...state.suppliers.map((x) => [x.id, x.tin ? `${x.name} (${x.tin})` : x.name])],
            hint: "Suppliers in the register carry their TIN and withholding.",
            onInput: (id) => {
              data.supplierId = id;
              const x = state.suppliers.find((y) => y.id === id);
              if (x) {
                data.payee = x.name;
                payee.querySelector("input").value = x.name;
              }
            },
          }));
        }
        const grid = node("div", "cx-wiz-grid");
        grid.append(payee, S.wizField("Date funds are needed", data.dateRequired, { kind: "date", onInput: (v) => { data.dateRequired = v; } }));
        body.append(grid, S.wizField("Payment route or account details", data.paymentRoute, { kind: "textarea", attrs: { rows: 2, placeholder: "e.g. MoMo number (name), or bank and account" }, onInput: (v) => { data.paymentRoute = v; } }));
        // A supplier's bill in another currency: the request itself is in cedis at the day's rate.
        const per = (code) => {
          const r = S.rates && S.rates.rates ? S.rates.rates[code] : 0;
          return r ? (1 / r).toFixed(4) : "";
        };
        const fx = node("div", "cx-wiz-grid");
        const amountField = S.wizField("Bill amount", data.billAmount, { attrs: { inputmode: "decimal", placeholder: "As on the supplier's bill" }, onInput: (v) => { data.billAmount = v; } });
        const rateField = S.wizField("Cedis for 1 unit", data.billRate, { attrs: { inputmode: "decimal" }, hint: "Bank of Ghana rate today; change it to the rate you will pay at.", onInput: (v) => { data.billRate = v; } });
        const toggle = () => {
          const foreign = data.billCurrency !== "GHS";
          amountField.hidden = !foreign;
          rateField.hidden = !foreign;
          if (foreign && !data.billRate) {
            data.billRate = per(data.billCurrency);
            rateField.querySelector("input").value = data.billRate;
          }
        };
        fx.append(S.wizField("The supplier's bill is in", data.billCurrency, {
          kind: "select",
          options: [["GHS", "Cedis"], ["USD", "US dollars"], ["EUR", "Euros"], ["GBP", "Pounds sterling"]],
          hint: "For a bill in another currency, the lines are entered in cedis at the rate.",
          onInput: (v) => { data.billCurrency = v; data.billRate = ""; toggle(); },
        }), amountField, rateField);
        body.append(fx);
        toggle();
      },
      check() {
        if (data.billCurrency !== "GHS" && !(Number(String(data.billAmount).replace(/,/g, "")) > 0)) throw new Error("Enter the bill's amount in its currency.");
        if (!data.payee.trim()) throw new Error("Enter who gets paid.");
        if (!data.dateRequired) throw new Error("Enter the date the funds are needed.");
      },
    },
    {
      label: "Lines",
      title: "What is the money for?",
      lead: `One line per cost. Up to ${MAX_ITEMS} lines; past ${ITEM_ROWS}, the printed form adds a schedule page.`,
      render(body) {
        if (data.billCurrency !== "GHS" && Number(data.billAmount) > 0 && Number(data.billRate) > 0) {
          const ghsTotal = (Number(String(data.billAmount).replace(/,/g, "")) * Number(data.billRate)).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          body.append(node("p", "cx-wiz-note", `The bill is ${data.billCurrency} ${data.billAmount} at ${data.billRate}: GHS ${ghsTotal}. Enter the lines in cedis so they add up to this.`));
        }
        if (!data.lines.length) data.lines.push({ description: "", qty: "1", unitPrice: "" });
        const linesBox = S.wizLines(data.lines, { max: MAX_ITEMS });
        body.append(linesBox);
        if (S.me && S.me.receiptReading) body.append(readReceiptButton(data, linesBox, record));
        if (state.list.length) {
          const copy = node("button", "cx-btn cx-btn-secondary cx-btn-sm", "Copy lines from an earlier request");
          copy.type = "button";
          copy.onclick = async () => {
            try {
              const lines = await pickEarlierLines();
              if (!lines) return;
              const blank = data.lines.length === 1 && !data.lines[0].description && !data.lines[0].unitPrice;
              if (blank) data.lines.splice(0, 1);
              data.lines.push(...lines.map((l) => ({ description: l.description, qty: l.qty || "1", unitPrice: l.unit })));
              data.lines.splice(MAX_ITEMS);
              linesBox.repaint();
            } catch (err) {
              window.DeskShell.toast(err.message, "warn");
            }
          };
          body.append(copy);
        }
        body.append(S.wizField("Budget line or funding source (optional)", data.budgetLine, { attrs: { list: "budget-lines", maxlength: "200", placeholder: budgetOptions.length ? "Choose a line from this year's budget" : "" }, onInput: (v) => { data.budgetLine = v; } }));
      },
      check() {
        for (const [i, l] of data.lines.entries()) {
          if (!l.description && !l.unitPrice) continue;
          if (Number.isNaN(toNumber(l.qty)) || Number.isNaN(toNumber(l.unitPrice))) throw new Error(`Check the numbers on line ${i + 1}.`);
        }
        data.lines = data.lines.filter((l) => l.description.trim() || l.unitPrice);
        if (!data.lines.some((l) => l.description.trim() && toNumber(l.unitPrice) > 0)) throw new Error("Add at least one line with a description and an amount.");
      },
    },
    {
      label: "Purpose",
      title: "Why is it needed?",
      render(body) {
        body.append(S.wizField("Reason, how it supports approved work, and any urgency", data.reason, { kind: "textarea", attrs: { rows: 4, maxlength: "2000" }, onInput: (v) => { data.reason = v; } }));
        body.append(node("p", "cx-wiz-sub", "Supporting documents"));
        const list = node("div", "cx-choice-list compact");
        const explain = S.wizField("Why are they not available?", data.missingEvidence, { kind: "textarea", attrs: { rows: 2 }, onInput: (v) => { data.missingEvidence = v; } });
        for (const [value, title] of [["attached", "Attached (add the files after this)"], ["pending", "To follow"], ["not_available", "Not available"]]) {
          const label = node("label", "cx-choice");
          const radio = Object.assign(node("input"), { type: "radio", name: "wiz-docs", value, checked: data.documents === value });
          radio.onchange = () => { data.documents = value; explain.hidden = value !== "not_available"; };
          label.append(radio, node("span", "", title));
          list.append(label);
        }
        explain.hidden = data.documents !== "not_available";
        body.append(list, explain);
      },
      check() {
        if (!data.reason.trim()) throw new Error("Say why the money is needed.");
        if (data.documents === "not_available" && !data.missingEvidence.trim()) throw new Error("Explain why the documents are not available.");
      },
    },
    {
      label: "Review",
      title: "Check it over",
      lead: "Next you see the request on the official form. Change anything there, add receipts, then submit it.",
      render(body) {
        body.append(S.wizSummary([
          ["Kind", data.types.map((t) => (t === "other" ? data.typeOther : TYPE_CHOICES.find(([v]) => v === t)[1])).join(", ")],
          ["Requested by", data.requester],
          ["Department", data.department],
          ["Line manager", data.lineManager || data.lineManagerEmail],
          ["Cost centre", data.project],
          ["Project", data.project],
          ["Payee", data.payee],
          ["Needed by", ghanaDate(data.dateRequired)],
          ["Budget line", data.budgetLine],
          ["Reason", data.reason],
        ]));
        const table = node("table", "cx-wiz-review-lines");
        const head = node("tr");
        for (const h of ["Line", "Qty", "Unit (GHS)", "Total (GHS)"]) head.append(node("th", "", h));
        table.append(head);
        for (const l of data.lines) {
          const tr = node("tr");
          const q = toNumber(l.qty) || 0;
          const u = toNumber(l.unitPrice) || 0;
          tr.append(node("td", "", l.description), node("td", "num", String(l.qty)), node("td", "num", money(u)), node("td", "num", money(Math.round(q * u * 100) / 100)));
          table.append(tr);
        }
        const foot = node("tr", "total");
        foot.append(node("td", "", "Total requested"), node("td"), node("td"), node("td", "num", money(total())));
        table.append(foot);
        body.append(table);
      },
    },
  ];

  let finished = false;
  const saved = await S.stepForm({
    title: "New expenditure request",
    steps,
    data,
    skip: async () => {
      finished = true;
      await refreshList();
      renderRecord(record);
      $("[name=payee]").focus();
    },
    finish: async () => {
      const body = {
        expectedUpdatedAt: record.updatedAt,
        types: data.types,
        typeOther: data.typeOther.trim(),
        requester: data.requester.trim(),
        department: data.department.trim(),
        lineManager: data.lineManager.trim(),
        lineManagerEmail: data.lineManagerEmail,
        project: data.project.trim(),
        supplierId: data.supplierId,
        payee: data.payee.trim(),
        billCurrency: data.billCurrency,
        billAmount: data.billCurrency === "GHS" ? "" : String(data.billAmount).replace(/,/g, ""),
        billRate: data.billCurrency === "GHS" ? "" : String(data.billRate).replace(/,/g, ""),
        paymentRoute: data.paymentRoute.trim(),
        dateRequired: data.dateRequired,
        budgetLine: data.budgetLine.trim(),
        reason: data.reason.trim(),
        documents: data.documents,
        missingEvidence: data.documents === "not_available" ? data.missingEvidence.trim() : "",
        items: data.lines.map((l) => ({ description: l.description.trim(), qty: String(l.qty || "").trim(), unit: String(l.unitPrice || "").trim() })),
      };
      const done = await api("PUT", `/api/expenses/${record.id}`, body);
      finished = true;
      return done;
    },
  });
  if (saved) {
    await refreshList();
    renderRecord(saved);
    window.DeskShell.showPane("desk");
    showBanner("Here is your request on the form. Change anything, add receipts under Files, then submit it.", "ok");
    return;
  }
  if (!finished) {
    // Closed without finishing: the empty draft goes, so the list stays clean.
    await api("DELETE", `/api/expenses/${record.id}`).catch(() => undefined);
    await refreshList();
  }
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
  // Gone from the screen at once; deleted for real after a few seconds unless Undo is pressed.
  const gone = state.current;
  if (!gone) return;
  clearTimeout(state.autosaveTimer);
  setDirty(false);
  state.current = null;
  state.list = state.list.filter((x) => x.id !== gone.id);
  renderList();
  $("#sheet").hidden = true;
  $("#empty").hidden = false;
  clearBanner();
  window.DeskShell.withUndo(`Deleted the draft${gone.payee ? ` for ${gone.payee}` : ""}.`, {
    commit: async () => {
      await api("DELETE", `/api/expenses/${gone.id}`);
      await refreshList();
    },
    undo: async () => {
      await refreshList();
      await openRequest(gone.id);
    },
  });
}

function wire() {
  buildItems();
  $("#add-item").addEventListener("click", () => {
    const body = $("#items");
    if (body.children.length >= MAX_ITEMS) return;
    const tr = itemRow(body.children.length);
    body.append(tr);
    paintItemTools();
    $("[data-item=description]", tr).focus();
  });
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
  $("#pay-amount").addEventListener("input", showNet);
  $("#advance-retire").addEventListener("click", () => guarded(recordRetirement));
  $("#pay-wht").addEventListener("change", showNet);
  $("#supplier-pick").addEventListener("change", () => {
    const x = state.suppliers.find((s) => s.id === $("#supplier-pick").value);
    if (!x) return;
    const form = $("#sheet");
    form.elements.payee.value = x.name;
    const route = [x.bankAccountNumber ? `${x.bankName} ${x.bankAccountName} ${x.bankAccountNumber}`.trim() : "", x.momoNumber ? `${x.momoNetwork} MoMo ${x.momoNumber} (${x.momoName || x.name})` : ""].filter(Boolean).join("; ");
    if (route && form.elements.paymentRoute && !form.elements.paymentRoute.value) form.elements.paymentRoute.value = route;
  });
  $("#step-reject").addEventListener("click", () => guarded(() => takeStep("reject")));
  $("#step-evidence").addEventListener("click", () => guarded(() => takeStep("addEvidence")));
  $("#open-pdf").addEventListener("click", openPdf);
  $("#duplicate-button").addEventListener("click", duplicate);
  $("#template-button").addEventListener("click", () => saveAsTemplate().catch((err) => showBanner(err.message)));
  $("#delete-button").addEventListener("click", deleteDraft);
  $("#search").addEventListener("input", renderList);
  const expViews = window.DeskShell.savedViews($("#exp-views"), "expenditure", () => ({ q: $("#search").value, ...Object.fromEntries($$("#exp-filters [data-f]").map((x) => [x.dataset.f, x.value])) }), (v) => {
    $("#search").value = v.q || "";
    for (const x of $$("#exp-filters [data-f]")) x.value = v[x.dataset.f] || "";
    renderList();
  });
  for (const x of [$("#search"), ...$$("#exp-filters [data-f]")]) x.addEventListener("input", () => { renderList(); expViews.remember(); });
  $("#copy-items").addEventListener("click", () => copyItemsIntoPage().catch((err) => showBanner(err.message)));
  addEventListener("centra:online", () => { if (state.dirty) autosaveRequest(); });
  // Live: someone else moved a request; the list follows, and the open one if it is not being edited.
  addEventListener("centra:changed", async (event) => {
    const changes = (event.detail || []).filter((c) => c.kind === "expense");
    if (!changes.length) return;
    await refreshList().catch(() => undefined);
    if (state.current && changes.some((c) => c.recordId === state.current.id)) {
      if (state.dirty) showBanner("Someone else just changed this request. Save to keep yours, or reload to see theirs.", "warn");
      else if (!document.querySelector("dialog[open]")) await openRequest(state.current.id).catch(() => undefined);
    }
  });
  // Comments, files and the step panel are not part of the request's saved fields.
  const notTheForm = (t) => Boolean(t.closest && t.closest(".comments-panel, .files-panel, #step-panel, dialog"));
  $("#sheet").addEventListener("input", (e) => {
    if (notTheForm(e.target)) return;
    if (e.target.closest("#items")) recalc();
    if (e.target.classList.contains("missing") && e.target.value) e.target.classList.remove("missing");
    setDirty(true);
  });
  $("#sheet").addEventListener("change", (e) => {
    if (!notTheForm(e.target)) setDirty(true);
  });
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
    // Whom I stand in for today, so their sign-offs show a button for me too.
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
    state.covering = ((await api("GET", "/api/stand-ins").catch(() => ({ standIns: [] }))).standIns || [])
      .filter((s) => s.state === "active" && s.standIn.toLowerCase() === me.email.toLowerCase() && s.startsOn <= today)
      .map((s) => s.person.toLowerCase());
    state.settings = await api("GET", "/api/settings");
    await Promise.all([loadSuppliers(), loadLineManagers().catch(() => undefined)]);
    await loadBudgetLines();
    window.DeskShell.call("GET", "/api/projects").then((d) => {
      $("#project-list").replaceChildren(...d.projects.filter((p) => p.active).map((p) => new Option(`${p.name}`, p.code)));
    }).catch(() => undefined);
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
    const wanted = new URLSearchParams(location.search).get("open");
    if (wanted) {
      history.replaceState(null, "", location.pathname);
      await openRequest(wanted);
      window.DeskShell.showPane("desk");
    } else if (sessionStorage.getItem("financeDesk.afterPick") === "expenditure") {
      sessionStorage.removeItem("financeDesk.afterPick");
      await guidedRequest();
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

const STEP_NAME = { endorse: "Endorsed", review: "Operational review", verify: "Verified by finance", authorise: "Authorised", signOff: "Signed off" };

/** The signatures on this request: who signed each step, when, and their signature. */
function paintSigned(record) {
  const box = $("#signed-steps");
  const signed = (record.steps || []).filter((st) => st.signature && STEP_NAME[st.step]);
  box.hidden = !signed.length;
  box.replaceChildren();
  if (!signed.length) return;
  const title = document.createElement("h3");
  title.textContent = "Signatures";
  box.append(title);
  for (const st of signed) {
    const card = document.createElement("figure");
    card.className = "signed-step";
    const img = document.createElement("img");
    img.src = st.signature;
    img.alt = `Signature of ${st.byName || st.by}`;
    const cap = document.createElement("figcaption");
    const strong = document.createElement("strong");
    strong.textContent = STEP_NAME[st.step];
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = `${st.byName || st.by} · ${ghanaDate(st.on)}`;
    cap.append(strong, who);
    if (st.decision) {
      const said = document.createElement("span");
      said.textContent = st.decision;
      cap.append(said);
    }
    const who2 = document.createElement("div");
    who2.className = "signed-who";
    who2.append(window.DeskShell.personAvatar(st.by, st.byName), cap);
    card.append(img, who2);
    box.append(card);
  }
}


// ---- Copy lines from an earlier request -------------------------------------------------
/** Choose one of your earlier requests and get its lines. Resolves with [{description, qty, unit}] or null. */
async function pickEarlierLines() {
  const S = window.DeskShell;
  const earlier = state.list.filter((r) => !state.current || r.id !== state.current.id).slice(0, 40);
  if (!earlier.length) throw new Error("There is no earlier request to copy from yet.");
  const done = await S.formDialog("Copy lines from an earlier request", "Its lines are added after the ones you have. Change the amounts if prices moved.", [
    { name: "id", label: "Request", options: earlier.map((r) => [r.id, `${r.number || "Draft"} · ${r.payee || "no payee"} · ${r.purpose || ""} · GHS ${money(Number(r.total || 0))}`]) },
  ], "Copy lines", async (v) => {
    const r = await api("GET", `/api/expenses/${v.id}`);
    const lines = (r.items || []).filter((i) => i.description || i.unit).map((i) => ({ description: i.description, qty: i.qty, unit: i.unit }));
    if (!lines.length) throw new Error("That request has no lines to copy.");
    return { lines };
  });
  return done ? done.lines : null;
}

async function copyItemsIntoPage() {
  const lines = await pickEarlierLines();
  if (!lines) return;
  const body = $("#items");
  const filled = $$("#items tr").filter((tr) => $$("[data-item]", tr).some((x) => x.value.trim()));
  const keep = filled.map((tr) => Object.fromEntries($$("[data-item]", tr).map((x) => [x.dataset.item, x.value])));
  const all = [...keep, ...lines].slice(0, MAX_ITEMS);
  buildItems(all.length);
  $$("#items tr").forEach((tr, i) => {
    for (const x of $$("[data-item]", tr)) x.value = (all[i] || {})[x.dataset.item] || "";
  });
  recalc();
  setDirty(true);
  showBanner(`Copied ${Math.min(lines.length, MAX_ITEMS - keep.length)} line${lines.length === 1 ? "" : "s"}. Check the amounts.`, "ok");
}

// ---- Templates ------------------------------------------------------------------------
async function myTemplates() {
  return (await window.DeskShell.call("GET", `/api/me/templates?unit=${encodeURIComponent(window.DeskShell.unitId())}`, undefined, "")).templates;
}

/** Save the open request's fields (not its number or approvals) as a template. */
async function saveAsTemplate() {
  if (!state.current) return;
  const request = collect();
  const suggested = request.payee ? `${request.payee}` : "";
  const done = await window.DeskShell.formDialog("Save as a template", "Next time, start a request from it with the payee, lines and reason already filled in.", [
    { name: "name", label: "Template name", value: suggested, attrs: { required: "", maxlength: "60", placeholder: "e.g. Office rent" }, focus: true },
  ], "Save template", (v) => window.DeskShell.call("POST", "/api/me/templates", { unitId: window.DeskShell.unitId(), name: v.name, request }, ""));
  if (done) showBanner(done.replaced ? `Updated the template ${done.name}.` : `Saved the template ${done.name}. Choose it when you start a new request.`, "ok");
}

/**
 * "Read a receipt": a photo of a receipt or supplier invoice, read by Workers AI on the server,
 * fills the payee and the lines for the person to check. The photo is attached to the request.
 */
function readReceiptButton(data, linesBox, record) {
  const S = window.DeskShell;
  const wrap = node("div", "read-receipt");
  const button = node("button", "cx-btn cx-btn-secondary cx-btn-sm", "Read a receipt or bill from a photo");
  button.type = "button";
  const picker = node("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.setAttribute("capture", "environment");
  picker.hidden = true;
  const note = node("p", "muted small");
  note.textContent = "Take or choose a photo; Centra fills in the supplier and lines for you to check.";
  button.onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    button.disabled = true;
    try {
      note.textContent = "Reading the photo…";
      const small = await S.shrinkImage(file, { max: 1600, limit: 700_000, jpeg: true });
      const out = await S.call("POST", "/api/receipts/read", { image: small.data, contentType: "image/jpeg", unitId: S.unitId() });
      const r = out.reading;
      if (!out.found) {
        note.textContent = "Nothing could be read from that photo. Try a sharper, flatter photo, or type the lines in.";
        return;
      }
      // Lines in another currency are entered in cedis at today's Bank of Ghana rate.
      let rate = 1;
      if (r.currency !== "GHS") {
        const per = S.rates && S.rates.rates ? S.rates.rates[r.currency] : 0;
        rate = per ? Number((1 / per).toFixed(4)) : 0;
        data.billCurrency = r.currency;
        data.billAmount = r.total;
        data.billRate = rate ? String(rate) : "";
      }
      if (r.supplier && !data.payee.trim()) data.payee = r.supplier;
      const read = r.lines.length ? r.lines : r.total ? [{ description: r.supplier ? `Bill from ${r.supplier}` : "Bill", qty: "1", unitPrice: r.total }] : [];
      const blank = data.lines.length === 1 && !data.lines[0].description && !data.lines[0].unitPrice;
      if (blank) data.lines.splice(0, 1);
      for (const l of read) data.lines.push({ description: l.description, qty: l.qty || "1", unitPrice: rate && rate !== 1 ? (Number(l.unitPrice) * rate).toFixed(2) : l.unitPrice });
      data.lines.splice(MAX_ITEMS);
      linesBox.repaint();
      note.textContent = `Read ${read.length} line${read.length === 1 ? "" : "s"}${r.supplier ? ` from ${r.supplier}` : ""}${r.total ? `, total ${r.currency} ${r.total}` : ""}${r.currency !== "GHS" && rate ? `, entered in cedis at ${rate}` : ""}. Check every line: a reading can be wrong.`;
      // Keep the photo with the request, as evidence.
      const bytes = Uint8Array.from(atob(small.data), (c) => c.charCodeAt(0));
      const name = `Receipt ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-")}.jpg`;
      await fetch(`${window.DeskAuth.server}/api/attachments?kind=expense&record=${encodeURIComponent(record.id)}&name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg", ...window.DeskAuth.headers(), "X-Unit": S.unitId() },
        body: bytes,
      }).catch(() => undefined);
    } catch (err) {
      note.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
  wrap.append(button, picker, note);
  return wrap;
}

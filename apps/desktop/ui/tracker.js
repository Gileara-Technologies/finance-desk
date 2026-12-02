"use strict";

// The tracker: every expenditure and invoice request you can see, across your units.
//   Needs my action  the next step is yours to take
//   Raised by me     requests you started
//   Everything       all of them
// Each row shows the stage, the next step and how long it has waited there.
const byId = (id) => document.getElementById(id);
let data = { items: [], counts: {} };
let tab = "needs";
/** The rows on screen, for Export. */
let shown = [];
/** Requests ticked for approving together: id → item. */
const picked = new Map();
// Steps that can be taken together from here: endorse, review and verify. Authorising needs an
// approved amount and paying needs payment details, so those open the request.
const BULK = { endorsement: ["endorse", "Endorse"], ops: ["review", "Review"], verification: ["verify", "Verify"] };
const bulkable = (i) => i.type === "expense" && i.actionable && BULK[i.status];

const TABS = [
  ["needs", "Needs my action", (i) => i.actionable],
  ["mine", "Raised by me", (i) => i.mine],
  ["all", "Everything", () => true],
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stat(label, value, detail, onClick) {
  const card = el(onClick ? "button" : "div", "dash-card");
  if (onClick) {
    card.type = "button";
    card.onclick = onClick;
  }
  card.append(el("span", "dash-card-label", label), el("strong", "", String(value)), el("span", "muted", detail));
  return card;
}

function setTab(next) {
  tab = next;
  paint();
}

function stageBar(item) {
  const wrap = el("div", "stage");
  const bar = el("div", "stage-bar");
  const last = item.stages.length - 1;
  item.stages.forEach((name, i) => {
    const step = el("span", "stage-step");
    if (item.open || item.status === "paid" || item.status === "reconciled" || item.status === "issued") {
      if (i < item.stage) step.classList.add("done");
      if (i === item.stage) step.classList.add(item.open ? "now" : "done");
    }
    step.title = name;
    bar.append(step);
  });
  const closedBad = item.status === "rejected" || item.status === "cancelled" || item.status === "declined";
  wrap.append(bar, el("span", closedBad ? "stage-label bad" : "stage-label", item.open ? `${item.statusLabel} · step ${Math.min(item.stage + 1, last + 1)} of ${last + 1}` : item.statusLabel));
  return wrap;
}

function waiting(item) {
  if (!item.open) return el("span", "muted", "Closed");
  const days = item.daysWaiting;
  const text = days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`;
  return el("span", days > 3 ? "cx-pill cx-pill-warn" : "muted", text);
}

function open(item) {
  // Open it in the unit it belongs to.
  try {
    localStorage.setItem("financeDesk.unit", item.unitId);
  } catch {
    /* private window: the page still opens */
  }
  location.href = item.link;
}

function paint() {
  const counts = data.counts;
  byId("track-stats").replaceChildren(
    stat("Needs my action", counts.needsMe || 0, counts.needsMe ? "Waiting for you to act" : "Nothing waiting on you", () => setTab("needs")),
    stat("Raised by me", counts.mine || 0, "Open requests you started", () => setTab("mine")),
    stat("Open", counts.open || 0, "Still moving, in every unit you see", () => setTab("all")),
    stat("Waiting over 3 days", counts.stuck || 0, "Open and untouched since"),
  );
  const tabs = byId("track-tabs");
  tabs.replaceChildren(...TABS.map(([id, label, test]) => {
    const button = el("button", id === tab ? "cx-tab on" : "cx-tab", label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", id === tab ? "true" : "false");
    const n = data.items.filter((i) => test(i) && (i.open || byId("track-closed").checked)).length;
    button.append(el("span", "cx-tab-count", String(n)));
    button.onclick = () => setTab(id);
    return button;
  }));

  const [, , test] = TABS.find(([id]) => id === tab);
  const q = byId("track-search").value.trim().toLowerCase();
  const type = byId("track-type").value;
  const unit = byId("track-unit").value;
  const showClosed = byId("track-closed").checked || tab === "needs";
  const from = byId("track-from").value;
  const to = byId("track-to").value;
  const rows = data.items.filter((i) =>
    test(i) &&
    (showClosed || i.open) &&
    (!type || i.type === type) &&
    (!unit || i.unitId === unit) &&
    (!from || String(i.createdAt || "").slice(0, 10) >= from) &&
    (!to || String(i.createdAt || "").slice(0, 10) <= to) &&
    (!q || `${i.number || ""} ${i.title} ${i.requestedByName} ${i.requestedBy}`.toLowerCase().includes(q)));

  shown = rows;
  const body = byId("track-table").querySelector("tbody");
  body.replaceChildren();
  for (const item of rows) {
    const tr = el("tr", item.actionable ? "row-link mine-to-do" : "row-link");
    tr.tabIndex = 0;
    tr.onclick = () => open(item);
    tr.onkeydown = (event) => { if (event.key === "Enter") open(item); };
    const what = el("td");
    if (bulkable(item)) {
      const tick = el("input", "track-tick");
      tick.type = "checkbox";
      tick.checked = picked.has(item.id);
      tick.setAttribute("aria-label", `Select ${item.number || "this request"} to approve with others`);
      tick.onclick = (event) => event.stopPropagation();
      tick.onchange = () => {
        if (tick.checked) picked.set(item.id, item);
        else picked.delete(item.id);
        paintBulk();
      };
      what.append(tick);
    }
    const ref = el("div", "track-ref");
    ref.append(el("span", `kind-chip ${item.type}`, item.type === "expense" ? "Expenditure" : "Invoice"), el("strong", "", item.number || "Draft"));
    const raised = el("div", "muted small track-by");
    raised.append(window.DeskShell.personAvatar(item.requestedBy, item.requestedByName), document.createTextNode(`Raised by ${item.mine ? "you" : item.requestedByName || item.requestedBy}`));
    what.append(ref, el("div", "track-title", item.title), raised);
    const unitCell = el("td", "", item.unitName);
    const stage = el("td");
    stage.append(stageBar(item));
    const next = el("td", "wrap");
    next.append(item.actionable ? el("span", "next-mine", `Your step: ${item.nextStep}`) : el("span", "muted", item.nextStep));
    const amount = el("td", "num", window.DeskShell.money(item.amount));
    const wait = el("td", "num");
    wait.append(waiting(item));
    tr.append(what, unitCell, stage, next, amount, wait);
    body.append(tr);
  }
  window.DeskShell.labelCells(byId("track-table"));
  for (const id of [...picked.keys()]) if (!rows.some((r) => r.id === id && bulkable(r))) picked.delete(id);
  paintBulk();
  const empty = byId("track-empty");
  empty.hidden = rows.length > 0;
  empty.textContent = tab === "needs" ? "Nothing needs you right now. When a request reaches your step, it appears here and in your notifications." : "No requests match.";
}

window.startDesk = async () => {
  await window.DeskShell.load();
  data = await window.DeskShell.call("GET", "/api/tracker", undefined, "");
  if (!data.counts.needsMe) tab = data.counts.mine ? "mine" : "all";
  const units = byId("track-unit");
  for (const u of window.DeskShell.ordered()) {
    const o = el("option", "", u.name);
    o.value = u.id;
    units.append(o);
  }
  const FILTERS = ["track-search", "track-type", "track-unit", "track-closed", "track-from", "track-to"];
  const views = window.DeskShell.savedViews(byId("track-views"), "tracker", () => ({ tab, ...Object.fromEntries(FILTERS.map((id) => [id, byId(id).type === "checkbox" ? byId(id).checked : byId(id).value])) }), (v) => {
    for (const id of FILTERS) if (id in v) { if (byId(id).type === "checkbox") byId(id).checked = Boolean(v[id]); else byId(id).value = v[id]; }
    if (v.tab) tab = v.tab;
    paint();
  });
  for (const id of FILTERS) byId(id).addEventListener("input", () => { paint(); views.remember(); });
  byId("track-bulk-clear").onclick = () => { picked.clear(); paint(); };
  addEventListener("centra:changed", async () => {
    if (document.querySelector("dialog[open]")) return;
    data = await window.DeskShell.call("GET", "/api/tracker", undefined, "").catch(() => data);
    paint();
  });
  byId("track-bulk-go").onclick = () => approvePicked().catch((err) => window.DeskShell.toast(err.message, "warn"));
  paint();
  window.DeskShell.addExport([{
    label: "Requests in this view",
    run: () => ({
      name: "Tracker",
      groupWide: true,
      headers: ["Kind", "Number", "Title", "Unit", "Raised by", "Stage", "Next step", "Yours to act on", "Amount (GHS)", "Days waiting"],
      rows: shown.map((i) => [
        i.type === "expense" ? "Expenditure" : "Invoice request",
        i.number || "Draft",
        i.title,
        i.unitName,
        i.requestedByName || i.requestedBy,
        i.statusLabel,
        i.nextStep,
        Boolean(i.actionable),
        i.amount,
        i.open ? i.daysWaiting : "",
      ]),
    }),
  }]);
};

function paintBulk() {
  const n = picked.size;
  byId("track-bulk").hidden = !n;
  if (!n) return;
  const kinds = [...new Set([...picked.values()].map((i) => BULK[i.status][1]))];
  byId("track-bulk-count").textContent = `${n} selected`;
  byId("track-bulk-go").textContent = kinds.length === 1 ? `${kinds[0]} ${n} request${n === 1 ? "" : "s"}` : `Approve ${n} requests`;
}

/** Endorse, review or verify the ticked requests together, with one comment and one signature. */
async function approvePicked() {
  const S = window.DeskShell;
  const items = [...picked.values()];
  if (!items.length) return;
  const total = items.reduce((t, i) => t + Number(i.amount || 0), 0);
  const pad = S.signaturePad({ saved: await S.savedSignature() });
  const list = el("ul", "bulk-list");
  for (const i of items) list.append(el("li", "", `${BULK[i.status][1]} ${i.number} · ${i.title} · ${S.money(i.amount)}`));
  let report = null;
  await S.formDialog(`Approve ${items.length} request${items.length === 1 ? "" : "s"}?`, `Together they come to ${S.money(total)}. Each is signed and recorded as if you approved it on its own page.`, [
    { node: list },
    { name: "decision", label: "Comment for each", value: "Ok", attrs: { maxlength: "300" } },
    { node: pad.el },
  ], "Approve and sign", async (v) => {
    const signature = pad.value();
    if (!signature) throw new Error("Sign in the box first.");
    if (!v.decision) throw new Error("Write a comment, e.g. Ok.");
    const done = [];
    const failed = [];
    for (const i of items) {
      try {
        await S.call("POST", `/api/expenses/${i.id}/act`, { action: BULK[i.status][0], decision: v.decision, signature }, i.unitId);
        done.push(i);
      } catch (err) {
        failed.push(`${i.number}: ${err.message}`);
      }
    }
    if (done.length) await pad.remember(signature);
    report = { done, failed };
    return report;
  });
  if (!report) return;
  picked.clear();
  data = await S.call("GET", "/api/tracker", undefined, "");
  paint();
  S.toast(report.failed.length ? `Approved ${report.done.length}. Not approved: ${report.failed.join("; ")}` : `Approved ${report.done.length} request${report.done.length === 1 ? "" : "s"}, signed.`, report.failed.length ? "warn" : "info");
  S.refreshInbox();
}

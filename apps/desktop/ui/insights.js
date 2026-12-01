"use strict";

// Insights: reporting from the register, for the whole group you can see or for one unit.
// Charts are plain SVG (no outside libraries); every figure is also written out in text.
const byId = (id) => document.getElementById(id);
const S = () => window.DeskShell;
const SVG = "http://www.w3.org/2000/svg";
const SERIES = [
  ["invoiced", "Invoiced", "s-invoiced"],
  ["received", "Received", "s-received"],
  ["spent", "Spent", "s-spent"],
];
let scope = "all";
let year = new Date().getFullYear();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

const money = (v) => S().money(v);
const number = (v) => Number(v || 0);

/** 12,500 -> "12.5k" for chart axes; the exact figure is always in the tooltip and text. */
function compact(value) {
  return new Intl.NumberFormat("en-GH", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function kpi(label, value, detail, tone = "") {
  const card = el("div", `dash-card kpi ${tone}`);
  card.append(el("span", "dash-card-label", label), el("strong", "", value), el("span", "muted", detail));
  return card;
}

function table(headers, rows, numeric = []) {
  const wrap = el("div", "table-scroll");
  const t = el("table", "group-table compact");
  const head = el("thead");
  const hr = el("tr");
  headers.forEach((h, i) => hr.append(el("th", numeric.includes(i) ? "num" : "", h)));
  head.append(hr);
  const body = el("tbody");
  for (const row of rows) {
    const tr = el("tr");
    row.forEach((cell, i) => tr.append(el("td", numeric.includes(i) ? "num" : "", cell)));
    body.append(tr);
  }
  t.append(head, body);
  wrap.append(t);
  return wrap;
}

function empty(text) {
  return el("p", "cx-empty-note", text);
}

/** Month-by-month grouped bars: invoiced, received, spent. */
function trend(monthly) {
  const host = byId("ins-trend");
  host.replaceChildren();
  const max = Math.max(1, ...monthly.flatMap((m) => SERIES.map(([k]) => number(m[k]))));
  if (max <= 1 && monthly.every((m) => SERIES.every(([k]) => !number(m[k])))) {
    host.append(empty("Nothing invoiced, received or spent in this year yet."));
    return;
  }
  // Drawn at the box's real width, so labels stay readable on a phone.
  const W = Math.max(300, Math.round(host.clientWidth || 960));
  const narrow = W < 560;
  const H = narrow ? 220 : 280, padL = narrow ? 40 : 56, padB = 28, padT = 12;
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": "Invoiced, received and spent, by month", class: "trend-svg" });
  const innerW = W - padL - 8;
  const innerH = H - padB - padT;
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const y = padT + innerH - (innerH * i) / ticks;
    chart.append(svg("line", { x1: padL, x2: W - 8, y1: y, y2: y, class: "grid" }));
    const label = svg("text", { x: padL - 8, y: y + 4, class: "axis", "text-anchor": "end" });
    label.textContent = compact((max * i) / ticks);
    chart.append(label);
  }
  const group = innerW / monthly.length;
  const barW = Math.min(18, (group - 10) / SERIES.length);
  monthly.forEach((m, i) => {
    const x0 = padL + i * group + (group - barW * SERIES.length) / 2;
    SERIES.forEach(([key, label, cls], j) => {
      const value = number(m[key]);
      const h = (innerH * value) / max;
      const rect = svg("rect", { x: x0 + j * barW, y: padT + innerH - h, width: Math.max(1, barW - 2), height: Math.max(value ? 1.5 : 0, h), rx: 2, class: cls });
      const tip = svg("title");
      tip.textContent = `${monthName(m.month)}: ${label} ${money(m[key])}`;
      rect.append(tip);
      chart.append(rect);
    });
    const label = svg("text", { x: padL + i * group + group / 2, y: H - 8, class: "axis", "text-anchor": "middle" });
    // On a phone, a letter per month (J F M ...).
    label.textContent = narrow ? monthName(m.month, true).charAt(0) : monthName(m.month, true);
    chart.append(label);
  });
  host.append(chart);
  const legend = byId("ins-legend");
  legend.replaceChildren(...SERIES.map(([key, label, cls]) => {
    const total = monthly.reduce((sum, m) => sum + number(m[key]), 0);
    const item = el("span", "legend-item");
    item.append(el("span", `swatch ${cls}`), document.createTextNode(`${label} ${money(total)}`));
    return item;
  }));
}

function monthName(ym, short = false) {
  const [y, m] = ym.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: short ? "short" : "long", ...(short ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** Labelled horizontal bars: every bar has its figure next to it. */
function bars(rows, tone) {
  const max = Math.max(1, ...rows.map((r) => number(r.value)));
  const wrap = el("div", "hbars");
  for (const r of rows) {
    const row = el("div", "hbar");
    const track = el("span", "hbar-track");
    const fill = el("span", `hbar-fill ${r.tone || tone}`);
    fill.style.width = number(r.value) ? `${Math.max(2, (number(r.value) / max) * 100)}%` : "0";
    track.append(fill);
    row.append(el("span", "hbar-label", r.label), track, el("strong", "hbar-value", r.text || money(r.value)));
    wrap.append(row);
  }
  return wrap;
}

let lastMonthly = null;
/** The figures on screen, for Export. */
let lastData = null;
let resizeTimer = 0;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (lastMonthly) trend(lastMonthly); }, 150);
});

function render(d) {
  const k = d.kpis;
  lastData = d;
  lastMonthly = d.monthly;
  byId("ins-kpis").replaceChildren(
    kpi("Invoiced", money(k.invoiced), `${k.invoiceCount} invoices · ${money(k.revenue)} before tax`),
    kpi("Received", money(k.received), `${k.collectionRate}% of what was invoiced`, "good"),
    kpi("Owed to us", money(k.outstanding), number(k.overdue) ? `${money(k.overdue)} of it overdue` : "Nothing overdue", number(k.overdue) ? "warn" : ""),
    kpi("Days to get paid", `${k.dso} days`, "Average, from the last 90 days of invoicing"),
    kpi("Spent", money(k.spent), `${money(k.committed)} authorised, not yet paid`),
    kpi("Net cash", money(k.netCash), "Received less spent this year", number(k.netCash) < 0 ? "warn" : "good"),
  );
  trend(d.monthly);

  const ageing = [
    { label: "Not yet due", value: d.ageing.current, tone: "s-received" },
    { label: "1–30 days late", value: d.ageing.d30, tone: "s-amber" },
    { label: "31–60 days late", value: d.ageing.d60, tone: "s-orange" },
    { label: "61–90 days late", value: d.ageing.d90, tone: "s-red" },
    { label: "Over 90 days late", value: d.ageing.older, tone: "s-dark-red" },
  ];
  byId("ins-ageing").replaceChildren(number(k.outstanding) ? bars(ageing) : empty("No unpaid invoices. Everything issued has been received."));

  byId("ins-debtors").replaceChildren(d.debtors.length
    ? table(["Client", "Invoices", "Oldest", "Owed"], d.debtors.map((x) => [x.client, String(x.invoices), x.oldestDays > 0 ? `${x.oldestDays} days late` : "Not yet due", money(x.balance)]), [1, 3])
    : empty("No one owes anything."));

  byId("ins-overdue").replaceChildren(d.overdue.length
    ? table(["Invoice", "Client", "Unit", "Was due", "Late by", "Owed"], d.overdue.map((o) => [o.number || "—", o.client, o.unitName, o.dueDate, `${o.daysLate} days`, money(o.balance)]), [4, 5])
    : empty("No invoice is overdue."));

  byId("ins-spend").replaceChildren(d.spendByType.length
    ? bars(d.spendByType.map((t) => ({ label: `${t.label} (${t.requests})`, value: t.amount })), "s-spent")
    : empty("No expenditure paid this year yet."));

  const pipeline = Object.entries(d.pipeline);
  const labels = { draft: "Drafts", returned: "Sent back", endorsement: "Endorsement", ops: "Operational review", verification: "Verification", authorisation: "Authorisation", payment: "Awaiting payment", paid: "Paid", reconciled: "Reconciled", rejected: "Rejected", cancelled: "Cancelled" };
  const tax = el("div", "tax-block");
  tax.append(
    bars([
      { label: "Tax charged on invoices", value: k.taxCollected, tone: "s-invoiced" },
      { label: "Paid to the GRA", value: k.taxRemitted, tone: "s-received" },
      { label: "Still to pay", value: d.taxToRemit, tone: number(d.taxToRemit) > 0 ? "s-amber" : "s-received" },
    ]),
    el("h3", "", "Expenditure requests by step"),
    pipeline.length ? bars(pipeline.map(([status, n]) => ({ label: labels[status] || status, value: n, text: String(n) })), "s-invoiced") : empty("No expenditure requests this year."),
  );
  byId("ins-tax").replaceChildren(tax);

  byId("ins-units").replaceChildren(d.byUnit.length
    ? table(["Unit", "Invoiced", "Received", "Spent", "Net"], d.byUnit.map((u) => [`${u.name} (${u.prefix})`, money(u.invoiced), money(u.received), money(u.spent), money(number(u.received) - number(u.spent))]), [1, 2, 3, 4])
    : empty("No unit has figures for this year yet."));
}

async function load() {
  const unit = S().unitId();
  const query = scope === "unit" ? `?scope=unit&unit=${encodeURIComponent(unit)}&year=${year}` : `?scope=all&year=${year}`;
  render(await S().call("GET", `/api/insights${query}`, undefined, ""));
}

window.startDesk = async () => {
  const unit = await S().load();
  S().addExport(exportChoices());
  const tabs = byId("ins-scope");
  const options = [["all", "Everything I can see"]];
  if (unit) options.push(["unit", `${unit.name} and below`]);
  const paintTabs = () => tabs.replaceChildren(...options.map(([id, label]) => {
    const b = el("button", id === scope ? "cx-tab on" : "cx-tab", label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", id === scope ? "true" : "false");
    b.onclick = async () => {
      scope = id;
      paintTabs();
      await load();
    };
    return b;
  }));
  paintTabs();
  const years = byId("ins-year");
  const now = new Date().getFullYear();
  for (let y = now; y >= now - 4; y--) {
    const o = el("option", "", String(y));
    o.value = String(y);
    years.append(o);
  }
  years.onchange = async () => {
    year = Number(years.value);
    await load();
  };
  await load();
};

/** Export: one CSV per table on the page, for the scope and year shown. */
function exportChoices() {
  const d = () => lastData || {};
  const tag = (what) => `${what}-for-${d().year || year}`;
  return [
    { label: "Month by month", run: () => ({ groupWide: scope !== "unit", name: tag("Monthly"), headers: ["Month", "Invoiced (GHS)", "Received (GHS)", "Spent (GHS)"], rows: (d().monthly || []).map((m) => [m.month, m.invoiced, m.received, m.spent]) }) },
    { label: "Who owes us", run: () => ({ groupWide: scope !== "unit", name: "Debtors", headers: ["Client", "Unpaid invoices", "Oldest, days late", "Owed (GHS)"], rows: (d().debtors || []).map((x) => [x.client, x.invoices, Math.max(0, x.oldestDays), x.balance]) }) },
    { label: "Overdue invoices", run: () => ({ groupWide: scope !== "unit", name: "Overdue", headers: ["Invoice", "Client", "Unit", "Was due", "Days late", "Owed (GHS)"], rows: (d().overdue || []).map((o) => [o.number || "", o.client, o.unitName, o.dueDate, o.daysLate, o.balance]) }) },
    {
      label: "Ageing of what is owed",
      run: () => {
        const a = d().ageing || {};
        return { groupWide: scope !== "unit", name: "Ageing", headers: ["Age", "Owed (GHS)"], rows: [["Not yet due", a.current], ["1-30 days late", a.d30], ["31-60 days late", a.d60], ["61-90 days late", a.d90], ["Over 90 days late", a.older]].filter((r) => r[1] !== undefined) };
      },
    },
    { label: "Spend by type", run: () => ({ groupWide: scope !== "unit", name: tag("Spend-by-type"), headers: ["Type", "Requests", "Amount (GHS)"], rows: (d().spendByType || []).map((x) => [x.label, x.requests, x.amount]) }) },
    { label: "Each unit side by side", run: () => ({ groupWide: scope !== "unit", name: tag("By-unit"), headers: ["Unit", "Prefix", "Invoiced (GHS)", "Received (GHS)", "Spent (GHS)"], rows: (d().byUnit || []).map((u) => [u.name, u.prefix, u.invoiced, u.received, u.spent]) }) },
  ];
}

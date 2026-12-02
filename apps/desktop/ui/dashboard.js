"use strict";

const byId = (id) => document.getElementById(id);
const shell = () => window.DeskShell;

function money(value) {
  return Number(value || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function card(title, value, detail, href) {
  const a = document.createElement("a");
  a.className = "dash-card";
  a.href = href;
  a.innerHTML = `<span class="dash-card-label"></span><strong></strong><span class="muted"></span>`;
  a.querySelector(".dash-card-label").textContent = title;
  a.querySelector("strong").textContent = value;
  a.querySelector(".muted").textContent = detail;
  return a;
}

function empty(list, text) {
  const li = document.createElement("li");
  li.className = "dash-empty-row";
  li.textContent = text;
  list.append(li);
}

window.startDesk = async () => {
  const unit = await shell().load();
  if (!unit) return;
  const when = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  byId("dash-date").textContent = when;
  byId("dash-title").textContent = unit.name;
  byId("dash-lead").textContent = unit.legalName && unit.legalName !== unit.name ? `A service of ${unit.legalName}` : "What needs you today.";

  window.DeskNews.renderLatest(byId("news-card"), shell().email);

  const role = shell().role();
  const [invoices, expenses, group, track, activity] = await Promise.all([
    shell().call("GET", "/api/invoices?limit=1").catch(() => ({ invoices: [] })),
    shell().call("GET", "/api/expenses").catch(() => ({ requests: [] })),
    shell().call("GET", "/api/group", undefined, "").catch(() => null),
    shell().call("GET", "/api/tracker", undefined, "").catch(() => null),
    shell().call("GET", `/api/activity?unit=${encodeURIComponent(unit.id)}&limit=8`, undefined, "").catch(() => null),
  ]);
  renderActivity(activity ? activity.activity : []);
  const mine = group && group.units ? group.units.find((u) => u.id === unit.id) : null;
  const outstanding = mine ? mine.total.outstanding : "0.00";
  const requests = expenses.requests || [];
  const { moving, waiting: localWaiting } = window.DeskLogic.dashboardQueues(requests, role, window.DeskShell.email);
  // Across every unit the person can see, when the tracker answered; this unit only otherwise.
  const waiting = track ? track.items.filter((i) => i.actionable) : localWaiting;
  // Each role sees the numbers for its own work first.
  const me = String(window.DeskShell.email || "").toLowerCase();
  const myRequests = requests.filter((r) => String(r.requestedBy || "").toLowerCase() === me);
  const myOpen = myRequests.filter((r) => !["paid", "reconciled", "rejected", "cancelled"].includes(r.status));
  const returned = myRequests.filter((r) => r.status === "returned");
  const myItems = track ? track.items.filter((i) => i.mine && i.open) : myOpen;
  const cards = byId("dash-cards");
  const rank = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 }[role] || 0;
  const S = window.DeskShell;
  if (rank >= 4) {
    cards.replaceChildren(
      card("Outstanding", S.money(outstanding), "Issued invoices not yet received", "group.html"),
      card("Invoices", String(invoices.total ?? (invoices.invoices || []).length), "In this unit", "index.html"),
      card("Expenditure", String(moving.length), "Still moving through approval", "expenditure.html"),
      card("Your step", String(waiting.length), waiting.length ? "Requests waiting for you, in every unit" : "Nothing waiting on you", "tracker.html"),
    );
  } else if (rank === 3) {
    cards.replaceChildren(
      card("Your step", String(waiting.length), waiting.length ? "Requests waiting for your approval" : "Nothing waiting on you", "tracker.html"),
      card("Moving", String(moving.length), "Requests in approval in this unit", "expenditure.html"),
      card("Your requests", String(myItems.length), "Open requests you raised", "tracker.html"),
      card("Budget", "View", "How spending compares with the budget", "budget.html"),
    );
  } else if (rank === 2) {
    cards.replaceChildren(
      card("Your requests", String(myItems.length), myItems.length ? "Open requests you raised" : "None open", "tracker.html"),
      card("Back with you", String(returned.length), returned.length ? "Sent back to correct" : "Nothing to correct", "expenditure.html"),
      card("Drafts", String(myRequests.filter((r) => r.status === "draft").length), "Not submitted yet", "expenditure.html"),
      card("Paid this year", String(myRequests.filter((r) => ["paid", "reconciled"].includes(r.status)).length), "Your requests that were paid", "tracker.html"),
    );
  } else {
    cards.replaceChildren(
      card("Outstanding", S.money(outstanding), "Issued invoices not yet received", "index.html"),
      card("Invoices", String(invoices.total ?? (invoices.invoices || []).length), "In this unit", "index.html"),
      card("Expenditure", String(moving.length), "In approval", "insights.html"),
      card("Insights", "Open", "Income, spending and trends", "insights.html"),
    );
  }
  // Quick actions for the work this role does.
  const quick = byId("dash-quick");
  if (quick) {
    const actions = [];
    if (rank >= 2) actions.push(["expenditure.html", "New expenditure request"], ["request.html", "Ask finance for an invoice"]);
    if (rank >= 2 && S.canSee("orders")) actions.push(["orders.html", "New purchase order"]);
    if (rank >= 4) actions.push(["index.html", "New invoice"], ["quotes.html", "New quote"]);
    if (rank === 1 || rank === 3) actions.push(["insights.html", "See the numbers"]);
    quick.replaceChildren(...actions.map(([href, label], i) => {
      const a = document.createElement("a");
      a.href = href;
      a.className = i === 0 ? "cx-btn cx-btn-primary" : "cx-btn cx-btn-secondary";
      a.textContent = label;
      return a;
    }));
    quick.hidden = !actions.length;
  }
  // Viewers do not take steps; finance and admins see the tax notes.
  const waitPanel = byId("wait-title").closest("section");
  if (waitPanel) waitPanel.hidden = rank === 1;
  const gra = byId("gra-note");
  if (gra) gra.closest("aside").hidden = rank < 4;

  const vat = await shell().call("GET", "/api/vat").catch(() => null);
  const panel = byId("vat-panel");
  if (vat && vat.enabled) {
    panel.hidden = false;
    byId("vat-figures").textContent = `Collected ${window.DeskShell.money(vat.collected)}. Remitted ${window.DeskShell.money(vat.remitted)}. Still to pay ${window.DeskShell.money(vat.balance)}.`;
    byId("vat-date").value = new Date().toISOString().slice(0, 10);
    byId("vat-form").onsubmit = async (event) => {
      event.preventDefault();
      const button = byId("vat-form").querySelector('button[type="submit"], button:not([type])');
      if (button && button.disabled) return;
      if (button) button.disabled = true;
      try {
        const next = await shell().call("POST", "/api/vat/payments", {
          amount: byId("vat-amount").value,
          paidOn: byId("vat-date").value,
          reference: byId("vat-ref").value,
        });
        byId("vat-figures").textContent = `Collected ${window.DeskShell.money(next.collected)}. Remitted ${window.DeskShell.money(next.remitted)}. Still to pay ${window.DeskShell.money(next.balance)}.`;
        byId("vat-status").textContent = "Payment recorded. It was not sent to GRA.";
        byId("vat-amount").value = "";
        byId("vat-ref").value = "";
      } catch (err) {
        byId("vat-status").textContent = err.message;
      } finally {
        if (button) button.disabled = false;
      }
    };
  } else panel.hidden = true;

  const list = byId("wait-list");
  list.replaceChildren();
  const rows = waiting.slice(0, 8);
  if (!rows.length) empty(list, "Nothing is waiting on you.");
  for (const row of rows) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = row.link || "expenditure.html";
    if (row.unitId) a.onclick = () => { try { localStorage.setItem("financeDesk.unit", row.unitId); } catch { /* still opens */ } };
    const title = row.title || row.payee || "No payee";
    a.textContent = row.nextStep
      ? `${row.number || "Draft"} · ${title} · ${row.unitName} · ${row.nextStep}`
      : `${row.number || "Draft"} · ${title} · ${row.status}`;
    li.append(a);
    list.append(li);
  }
  if (waiting.length > rows.length) {
    const li = document.createElement("li");
    const more = document.createElement("a");
    more.href = "tracker.html";
    more.textContent = `See all ${waiting.length} in the tracker`;
    li.append(more);
    list.append(li);
  }
};

/** Who did what in this unit and the units beneath it, most recent first. */
function renderActivity(items) {
  const list = byId("activity-list");
  if (!list) return;
  list.replaceChildren();
  if (!items.length) {
    empty(list, "Nothing has happened here yet.");
    return;
  }
  for (const a of items) {
    const li = document.createElement("li");
    li.className = "activity-item";
    const who = document.createElement("strong");
    who.textContent = a.actorName || a.actor;
    const what = document.createElement("span");
    what.textContent = ` ${a.summary.charAt(0).toLowerCase()}${a.summary.slice(1)}`;
    const when = document.createElement("span");
    when.className = "muted small";
    when.textContent = [a.unitName, window.DeskShell.ago(a.at)].filter(Boolean).join(" · ");
    const line = document.createElement("span");
    line.append(who, what);
    const text = document.createElement("span");
    text.className = "activity-text";
    text.append(line, when);
    li.append(window.DeskShell.personAvatar(a.actor, a.actorName), text);
    list.append(li);
  }
}

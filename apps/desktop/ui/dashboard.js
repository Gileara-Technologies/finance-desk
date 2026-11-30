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

  const role = shell().role();
  const [invoices, expenses, group] = await Promise.all([
    shell().call("GET", "/api/invoices").catch(() => ({ invoices: [] })),
    shell().call("GET", "/api/expenses").catch(() => ({ requests: [] })),
    shell().call("GET", "/api/group", undefined, "").catch(() => null),
  ]);
  const mine = group && group.units ? group.units.find((u) => u.id === unit.id) : null;
  const outstanding = mine ? mine.total.outstanding : "0.00";
  const requests = expenses.requests || [];
  const me = String(window.DeskShell.email || "").toLowerCase();
  const isMine = (r) => String(r.requestedBy || "").toLowerCase() === me;
  const moving = requests.filter((r) => ["endorsement", "ops", "submitted", "verification", "authorisation", "payment"].includes(r.status));
  // Your own drafts and returns are always yours to finish. Approvers never endorse their own request.
  const own = requests.filter((r) => isMine(r) && (r.status === "returned" || r.status === "draft"));
  const queue = requests.filter((r) => {
    if (role === "finance" || role === "admin") return ["endorsement", "ops", "submitted", "verification", "authorisation", "payment"].includes(r.status);
    if (role === "approver") return !isMine(r) && (r.status === "endorsement" || r.status === "ops" || r.status === "submitted");
    return false;
  });
  const waiting = [...own, ...queue];
  const cards = byId("dash-cards");
  cards.replaceChildren(
    card("Outstanding", window.DeskShell.money(outstanding), "Issued invoices not yet received", "group.html"),
    card("Invoices", String((invoices.invoices || []).length), "In this unit", "index.html"),
    card("Expenditure", String(moving.length), "Still moving through approval", "expenditure.html"),
    card("Your step", String(waiting.length), waiting.length ? "Open the queue" : "Nothing waiting", "expenditure.html"),
  );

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
  if (!rows.length) empty(list, "Nothing is waiting on you in this unit.");
  for (const row of rows) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "expenditure.html";
    a.textContent = `${row.number || "Draft"} · ${row.payee || "No payee"} · ${row.status}`;
    li.append(a);
    list.append(li);
  }
};

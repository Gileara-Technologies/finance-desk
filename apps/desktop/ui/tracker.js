"use strict";

const byId = (id) => document.getElementById(id);

function row(kind, item, unit) {
  const li = document.createElement("li");
  const link = document.createElement("a");
  link.href = kind === "Expenditure" ? "expenditure.html" : "request.html";
  const ref = item.number || "Draft";
  const who = item.payee || item.clientName || "No name";
  link.textContent = `${kind} · ${unit.name} · ${ref} · ${who} · ${item.status}`;
  li.append(link);
  return li;
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const email = String(window.DeskShell.email || "").toLowerCase();
  const mine = [];
  const all = [];
  // Ask every unit at once instead of one after another.
  const units = window.DeskShell.units || [];
  const answers = await Promise.all(units.map((u) => Promise.all([
    window.DeskShell.call("GET", "/api/expenses", undefined, u.id).catch(() => ({ requests: [] })),
    window.DeskShell.call("GET", "/api/invoice-requests", undefined, u.id).catch(() => ({ requests: [] })),
  ])));
  units.forEach((u, i) => {
    const [expenses, requests] = answers[i];
    for (const item of expenses.requests || []) {
      const entry = row("Expenditure", item, u);
      all.push(entry);
      if (String(item.requestedBy || "").toLowerCase() === email) mine.push(entry);
    }
    for (const item of requests.requests || []) {
      const entry = row("Invoice", item, u);
      all.push(entry);
      if (String(item.requestedBy || "").toLowerCase() === email) mine.push(entry);
    }
  });
  const list = byId("track-list");
  const show = (items, empty) => {
    list.replaceChildren();
    if (!items.length) {
      const li = document.createElement("li");
      li.textContent = empty;
      list.append(li);
      return;
    }
    items.forEach((item) => list.append(item));
  };
  show(mine, "You have not raised a request yet.");
  const filters = byId("track-filters");
  const mineBtn = document.createElement("button");
  mineBtn.type = "button";
  mineBtn.className = "dash-card";
  mineBtn.innerHTML = `<span class="dash-card-label">Mine</span><strong>${mine.length}</strong>`;
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "dash-card";
  allBtn.innerHTML = `<span class="dash-card-label">Visible to me</span><strong>${all.length}</strong>`;
  mineBtn.onclick = () => show(mine, "You have not raised a request yet.");
  allBtn.onclick = () => show(all, "Nothing has been requested in the units you can see.");
  filters.replaceChildren(mineBtn, allBtn);
};

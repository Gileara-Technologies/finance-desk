"use strict";

const byId = (id) => document.getElementById(id);

async function loadList() {
  const data = await window.DeskShell.call("GET", "/api/invoice-requests");
  const list = byId("req-list");
  list.replaceChildren();
  for (const row of data.requests || []) {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${row.number || "Draft"} · ${row.clientName || "No client"} · ${row.status}${row.documentNumber ? " · " + row.documentNumber : ""}`;
    li.append(text);
    if (window.DeskShell.atLeast("finance") && (row.status === "waiting" || row.status === "proforma")) {
      const issue = document.createElement("button");
      issue.type = "button";
      issue.className = "fd-btn";
      issue.textContent = row.status === "proforma" ? "Issue official" : "Issue";
      issue.onclick = async () => {
        const saved = await window.DeskShell.call("POST", `/api/invoice-requests/${row.id}/act`, { action: "issue" });
        byId("req-status").textContent = `Issued ${saved.documentNumber}. It is not a GRA-certified invoice.`;
        await loadList();
      };
      const proforma = document.createElement("button");
      proforma.type = "button";
      proforma.className = "fd-btn quiet";
      proforma.textContent = "Proforma";
      proforma.hidden = row.status === "proforma";
      proforma.onclick = async () => {
        await window.DeskShell.call("POST", `/api/invoice-requests/${row.id}/act`, { action: "proforma" });
        await loadList();
      };
      li.append(proforma, issue);
    }
    list.append(li);
  }
  if (!list.children.length) {
    const li = document.createElement("li");
    li.textContent = "No requests yet.";
    list.append(li);
  }
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  byId("request-form").onsubmit = async (event) => {
    event.preventDefault();
    const part = await window.DeskShell.pickPart();
    if (!part) return;
    if (part !== window.DeskShell.unitId()) {
      localStorage.setItem("financeDesk.unit", part);
      sessionStorage.setItem("financeDesk.afterPick", "request");
      location.reload();
      return;
    }
    const created = await window.DeskShell.call("POST", "/api/invoice-requests");
    await window.DeskShell.call("PUT", `/api/invoice-requests/${created.id}`, {
      clientName: byId("req-client").value,
      description: byId("req-what").value,
      neededBy: byId("req-by").value,
      wanted: byId("req-wanted").value,
      lines: [{ description: byId("req-line").value, quantity: "1", unitPrice: byId("req-price").value }],
    });
    const sent = await window.DeskShell.call("POST", `/api/invoice-requests/${created.id}/submit`);
    byId("req-status").textContent = `${sent.number} is with finance. It is not an invoice number.`;
    byId("request-form").reset();
    await loadList();
  };
  if (sessionStorage.getItem("financeDesk.afterPick") === "request") sessionStorage.removeItem("financeDesk.afterPick");
  await loadList();
};

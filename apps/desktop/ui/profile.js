"use strict";

// Your profile: your name and job title (how colleagues see you), and your access.
const ROLE_CAN = {
  viewer: "See invoices, requests, budgets and reports",
  staff: "Draft invoices; raise expenditure and invoice requests",
  approver: "Everything staff can; endorse or send back other people's requests",
  finance: "Everything an approver can; issue invoices, verify, authorise and pay",
  admin: "Everything finance can; add units, people and roles",
};
const KIND = { holding: "Holding company", subsidiary: "Subsidiary", component: "Component" };

window.startDesk = async () => {
  await window.DeskShell.load();
  const me = await window.DeskShell.call("GET", "/api/me", undefined, "");
  const byId = (id) => document.getElementById(id);
  byId("profile-name").value = me.name || "";
  byId("profile-title").value = me.title || "";
  byId("profile-email").value = me.email;

  const body = byId("profile-units").querySelector("tbody");
  body.replaceChildren();
  const ordered = window.DeskShell.ordered();
  for (const unit of ordered) {
    const tr = document.createElement("tr");
    const cells = [unit.path && unit.path.length ? unit.path.join(" / ") : unit.name, KIND[unit.kind] || unit.kind, unit.role, ROLE_CAN[unit.role] || ""];
    for (const [i, text] of cells.entries()) {
      const td = document.createElement("td");
      if (i === 2) {
        const chip = document.createElement("span");
        chip.className = `cx-role-chip ${unit.role}`;
        chip.textContent = text;
        td.append(chip);
      } else td.textContent = text;
      if (i === 3) td.className = "wrap";
      tr.append(td);
    }
    body.append(tr);
  }
  if (!ordered.length) byId("profile-access-lead").textContent = "This account has no role on any unit yet. Ask an admin to add you.";

  byId("profile-form").onsubmit = async (event) => {
    event.preventDefault();
    const button = byId("profile-save");
    const status = byId("profile-status");
    button.disabled = true;
    try {
      const saved = await window.DeskShell.call("PUT", "/api/me", { name: byId("profile-name").value, title: byId("profile-title").value }, "");
      window.DeskShell.name = saved.name;
      window.DeskShell.title = saved.title;
      window.DeskShell.paintAccount();
      status.textContent = "Saved. Colleagues now see you as " + (saved.title ? `${saved.name}, ${saved.title}.` : `${saved.name}.`);
    } catch (err) {
      status.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
};

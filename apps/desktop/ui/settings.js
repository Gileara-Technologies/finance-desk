"use strict";

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const settings = await window.DeskShell.call("GET", "/api/settings");
  const legal = !settings.serviceOf;
  document.getElementById("settings-lead").textContent = legal
    ? `${unit.name} keeps its own legal details.`
    : `${unit.name} uses the legal details of ${settings.serviceOf}. VAT switches are saved on that company.`;
  const vat = document.getElementById("set-vat");
  const online = document.getElementById("set-vat-online");
  vat.checked = Boolean(settings.vatRegistered);
  online.checked = Boolean(settings.onlineVatPayments);
  const canSave = window.DeskShell.atLeast("finance") && legal;
  vat.disabled = !canSave;
  online.disabled = !canSave;
  document.querySelector("#settings-form button").hidden = !canSave;
  document.getElementById("settings-form").onsubmit = async (event) => {
    event.preventDefault();
    await window.DeskShell.call("PUT", "/api/settings", { ...settings, vatRegistered: vat.checked, onlineVatPayments: online.checked });
    document.getElementById("settings-status").textContent = "Saved.";
  };
  await paintRules(unit);
};

/** Approval rules by amount: tiers, each with the people who can sign it. Admins edit; others read. */
async function paintRules(unit) {
  const byId = (id) => document.getElementById(id);
  const say = (text) => { byId("rules-status").textContent = text || ""; };
  const admin = window.DeskShell.atLeast("admin");
  const body = byId("rules-table").querySelector("tbody");
  const people = await window.DeskShell.call("GET", "/api/colleagues", undefined, "").catch(() => ({ people: [] }));
  byId("rules-people").replaceChildren(...people.people.map((p) => new Option(p.name || p.email, p.email)));
  byId("rules-actions").hidden = !admin;

  function row(tier = { over: "", label: "", approvers: [] }) {
    const tr = document.createElement("tr");
    const cell = (input) => { const td = document.createElement("td"); td.append(input); tr.append(td); return input; };
    const over = cell(Object.assign(document.createElement("input"), { inputMode: "decimal", value: tier.over ? Number(tier.over).toLocaleString("en-GH") : "", placeholder: "10,000", disabled: !admin }));
    over.dataset.k = "over";
    const label = cell(Object.assign(document.createElement("input"), { value: tier.label, maxLength: 40, placeholder: "Director", disabled: !admin }));
    label.dataset.k = "label";
    const who = cell(Object.assign(document.createElement("input"), { value: tier.approvers.join(", "), placeholder: "name@example.com, another@example.com", disabled: !admin }));
    who.setAttribute("list", "rules-people");
    who.dataset.k = "approvers";
    const td = document.createElement("td");
    if (admin) {
      const drop = Object.assign(document.createElement("button"), { type: "button", className: "quiet", textContent: "Remove" });
      drop.onclick = () => tr.remove();
      td.append(drop);
    }
    tr.append(td);
    body.append(tr);
  }

  function paint(data) {
    body.replaceChildren();
    for (const t of data.tiers) row(t);
    if (!data.tiers.length && admin) row();
    byId("rules-lead").textContent = data.fromUnitId && !data.own
      ? `${unit.name} follows the rules set on ${data.fromUnitName}. Saving rules here replaces them for ${unit.name} and the units beneath it.`
      : data.tiers.length
        ? `Requests above these amounts need the sign-off before finance authorises them. They cover ${unit.name} and every unit beneath it.`
        : `No rules yet: finance authorises any amount. Add a tier, e.g. above 10,000 needs a director.`;
  }

  byId("rules-add").onclick = () => row();
  byId("rules-save").onclick = async () => {
    const tiers = [...body.querySelectorAll("tr")].map((tr) => {
      const get = (k) => tr.querySelector(`[data-k="${k}"]`).value.trim();
      return { over: get("over").replaceAll(",", ""), label: get("label"), approvers: get("approvers").split(/[,;\s]+/).filter(Boolean) };
    }).filter((t) => t.over || t.label || t.approvers.length);
    try {
      const saved = await window.DeskShell.call("PUT", "/api/approval-rules", { tiers });
      paint(saved);
      say(saved.tiers.length ? "Saved. New and returned requests follow these rules from now." : "Rules removed for this unit.");
    } catch (err) {
      say(err.message);
    }
  };
  paint(await window.DeskShell.call("GET", "/api/approval-rules"));
}

// ---- Backups (admins of the holding company) ----
async function paintBackups() {
  const $b = (id) => document.getElementById(id);
  let data;
  try {
    data = await window.DeskShell.call("GET", "/api/backups", undefined, "");
  } catch {
    return;
  }
  $b("backup-panel").hidden = false;
  $b("backup-lead").textContent = `Every night Centra saves the whole register to ${data.separate ? "its own storage bucket, apart from the database" : "storage apart from the database (the files bucket for now; a separate backups bucket is better)"}. The last 35 are kept. Only admins of the holding company see this.`;
  const body = $b("backup-table").querySelector("tbody");
  body.replaceChildren();
  for (const b of data.backups) {
    const tr = document.createElement("tr");
    const cells = [new Date(b.at).toLocaleString("en-GB"), String(b.tables), String(b.rows), `${Math.max(1, Math.round(b.bytes / 1024))} KB`, b.status === "ok" ? "Saved" : `Failed: ${b.error}`];
    cells.forEach((t, i) => {
      const td = document.createElement("td");
      td.textContent = t;
      if (i >= 1 && i <= 3) td.className = "num";
      tr.append(td);
    });
    const td = document.createElement("td");
    if (b.status === "ok") {
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "quiet cx-btn-sm";
      dl.textContent = "Download";
      dl.onclick = async () => {
        try {
          const res = await fetch(`${window.DeskAuth.server}/api/backups/${b.id}/download`, { headers: window.DeskAuth.headers() });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The backup could not be downloaded.");
          const where = await window.DeskAuth.saveFile(window.DeskShell.folder("Backups"), b.name, new Uint8Array(await res.arrayBuffer()), "application/gzip");
          $b("backup-status").textContent = window.DeskAuth.isWeb() ? `Downloaded ${b.name}. Keep it somewhere safe: it holds every company's records.` : `Saved ${where}. Keep it somewhere safe.`;
        } catch (e) {
          $b("backup-status").textContent = e.message;
        }
      };
      td.append(dl);
    }
    tr.append(td);
    body.append(tr);
  }
  if (!data.backups.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "muted";
    td.textContent = "No backups yet. The first runs tonight, or press Back up now.";
    tr.append(td);
    body.append(tr);
  }
  $b("backup-run").onclick = async () => {
    $b("backup-run").disabled = true;
    $b("backup-status").textContent = "Backing up…";
    try {
      const done = await window.DeskShell.call("POST", "/api/backups/run", {}, "");
      $b("backup-status").textContent = `Saved: ${done.tables} tables, ${done.rows} rows.`;
      await paintBackups();
    } catch (e) {
      $b("backup-status").textContent = e.message;
    } finally {
      $b("backup-run").disabled = false;
    }
  };
}
{
  const start = window.startDesk;
  window.startDesk = async (...args) => {
    await start(...args);
    await paintBackups();
  };
}

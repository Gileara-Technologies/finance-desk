"use strict";

const FIELDS = ["legalName", "tin", "mdEmail", "paymentTermsDays", "address", "phone", "email", "tagline", "bankName", "bankBranch", "bankAccountName", "bankAccountNumber", "momoNetwork", "momoNumber", "momoName"];
// Held by the legal company: a service unit shows them but changes them on that company.
const LEGAL_ONLY = ["legalName", "tin", "mdEmail", "bankName", "bankBranch", "bankAccountName", "bankAccountNumber", "momoNetwork", "momoNumber", "momoName"];

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const byId = (id) => document.getElementById(id);
  let settings = await window.DeskShell.call("GET", "/api/settings");
  const legal = Boolean(settings.isLegal);
  const finance = window.DeskShell.atLeast("finance");
  byId("settings-lead").textContent = legal
    ? `${unit.name} keeps its own legal details.`
    : `${unit.name} is a service of ${settings.serviceOf}: its legal name, TIN, bank and VAT come from that company.`;
  const note = byId("company-legal-note");
  note.hidden = legal;
  note.textContent = legal ? "" : `Switch to ${settings.serviceOf} to change its legal name, TIN, bank, mobile money or VAT. The address, phones, email and tagline here are ${unit.name}'s own.`;
  // The Company MD is chosen from the people in Centra.
  const people = (await window.DeskShell.call("GET", "/api/colleagues", undefined, "").catch(() => ({ people: [] }))).people || [];
  byId("co-mdEmail").append(...people.map((p) => new Option(p.name ? `${p.name}${p.title ? `, ${p.title}` : ""}` : p.email, p.email)));
  const vat = byId("set-vat");
  const online = byId("set-vat-online");
  const fill = () => {
    for (const k of FIELDS) {
      const input = byId(`co-${k}`);
      input.value = settings[k] ?? "";
      input.disabled = !finance || (!legal && LEGAL_ONLY.includes(k));
    }
    vat.checked = Boolean(settings.vatRegistered);
    online.checked = Boolean(settings.onlineVatPayments);
    vat.disabled = online.disabled = !finance || !legal;
  };
  fill();
  byId("company-save").hidden = !finance;
  if (!finance) byId("company-lead").textContent = "Printed on every new document. Finance can change them.";
  byId("settings-form").onsubmit = async (event) => {
    event.preventDefault();
    const say = (t) => { byId("settings-status").textContent = t; };
    try {
      const body = { ...settings, vatRegistered: vat.checked, onlineVatPayments: online.checked };
      for (const k of FIELDS) body[k] = byId(`co-${k}`).value.trim();
      settings = await window.DeskShell.call("PUT", "/api/settings", body);
      fill();
      say("Saved. New documents use these details.");
    } catch (err) {
      say(err.message);
    }
  };
  paintBrand(unit);
  await paintRules(unit);
};

/** The unit's logo and icon: previews, and uploads for admins. */
function paintBrand(unit) {
  const byId = (id) => document.getElementById(id);
  const S = window.DeskShell;
  const admin = S.atLeast("admin");
  const show = async (name) => {
    const box = byId(`brand-${name}`);
    const bytes = await fetch(`${window.DeskAuth.server}/api/units/${encodeURIComponent(unit.id)}/assets/${name}`, { headers: window.DeskAuth.headers() }).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
    box.replaceChildren();
    if (bytes) {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(bytes);
      img.alt = `${unit.name} ${name}`;
      box.append(img);
    } else {
      const none = document.createElement("span");
      none.className = "muted small";
      none.textContent = name === "logo" ? "No logo yet" : "No icon yet";
      box.append(none);
    }
  };
  let target = "logo";
  for (const name of ["logo", "icon"]) {
    const btn = byId(`brand-${name}-btn`);
    btn.hidden = !admin;
    btn.onclick = () => {
      target = name;
      byId("brand-file").click();
    };
    show(name);
  }
  if (!admin) byId("brand-lead").textContent += " Admins of this unit can change them.";
  byId("brand-file").onchange = async () => {
    const file = byId("brand-file").files[0];
    byId("brand-file").value = "";
    if (!file) return;
    const say = (t) => { byId("brand-status").textContent = t; };
    try {
      say("Uploading…");
      const image = await S.shrinkImage(file, { max: target === "icon" ? 1024 : 2048 });
      await S.call("PUT", `/api/units/${encodeURIComponent(unit.id)}/assets/${target}`, image, "");
      say(`Saved the ${target}. New documents for ${unit.name}, and units beneath it without their own, use it.`);
      await show(target);
    } catch (err) {
      say(err.message);
    }
  };
}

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
    paintModules();
    paintErrors().catch(() => undefined);
  };
}

/** Modules this unit uses: Finance (always), HR and Procurement. Admins switch them. */
function paintModules() {
  const S = window.DeskShell;
  const host = document.getElementById("module-switches");
  const status = document.getElementById("modules-status");
  const unit = S.current;
  if (!host || !unit) return;
  host.replaceChildren();
  const admin = S.atLeast("admin");
  const mods = unit.modules || { finance: true, hr: true, procurement: true };
  for (const [key, label, about] of [["finance", "Finance", "Invoices, expenditure, the books, payroll and tax."], ["hr", "HR", "Staff records, leave, reviews and recruitment (from 0.17)."], ["procurement", "Procurement", "Requisitions to payment, suppliers and contracts (from 0.18)."]]) {
    const row = document.createElement("label");
    row.className = "cx-check switch-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = mods[key] !== false;
    box.disabled = !admin || key === "finance";
    box.onchange = async () => {
      try {
        await S.call("PUT", `/api/units/${encodeURIComponent(unit.id)}/modules`, { module: key, enabled: box.checked }, "");
        mods[key] = box.checked;
        unit.modules = mods;
        status.textContent = `${label} is ${box.checked ? "on" : "off"} for ${unit.name}.`;
      } catch (err) {
        box.checked = !box.checked;
        status.textContent = err.message;
      }
    };
    const text = document.createElement("span");
    text.innerHTML = "";
    const strong = document.createElement("strong");
    strong.textContent = ` ${label}`;
    const small = document.createElement("span");
    small.className = "muted small block";
    small.textContent = about;
    text.append(strong, small);
    row.append(box, text);
    host.append(row);
  }
  if (!admin) status.textContent = "Only an admin of this unit can switch modules.";
}

/** Problems reported from screens and the server: the group's top admin sees and clears them. */
async function paintErrors() {
  const S = window.DeskShell;
  const $e = (id) => document.getElementById(id);
  const show = $e("errors-show");
  let data;
  try {
    data = await S.call("GET", `/api/errors?show=${show.value}`, undefined, "");
  } catch {
    return;
  }
  $e("errors-panel").hidden = false;
  show.onchange = () => paintErrors().catch(() => undefined);
  $e("errors-status").textContent = data.open ? `${data.open} open, seen ${data.times} time${data.times === 1 ? "" : "s"} in all.` : "Nothing open. Centra has not seen a problem it has not been told is dealt with.";
  const body = $e("errors-table").querySelector("tbody");
  body.replaceChildren();
  for (const e of data.errors) {
    const tr = document.createElement("tr");
    const cell = (text, cls = "") => {
      const td = document.createElement("td");
      td.className = cls;
      td.textContent = text;
      tr.append(td);
      return td;
    };
    cell(new Date(e.lastAt).toLocaleString("en-GB"));
    cell(`${e.source === "server" ? "Server" : "Screen"} · ${e.page || "-"}`, "wrap");
    const what = cell(e.message, "wrap");
    if (e.detail) {
      const more = document.createElement("details");
      const sum = document.createElement("summary");
      sum.textContent = "Details";
      const pre = document.createElement("pre");
      pre.className = "error-detail";
      pre.textContent = `${e.detail}${e.lastEmail ? `

Last seen by ${e.lastEmail}` : ""}${e.userAgent ? `
${e.userAgent}` : ""}`;
      more.append(sum, pre);
      what.append(more);
    }
    cell(String(e.count), "num");
    cell(e.version || "-");
    const act = document.createElement("td");
    if (!e.resolvedAt) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "quiet cx-btn-sm";
      b.textContent = "Dealt with";
      b.onclick = async () => {
        try {
          await S.call("POST", `/api/errors/${encodeURIComponent(e.id)}/resolve`, {}, "");
          await paintErrors();
        } catch (err) {
          $e("errors-status").textContent = err.message;
        }
      };
      act.append(b);
    } else act.textContent = "Dealt with";
    tr.append(act);
    body.append(tr);
  }
  if (!data.errors.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "muted";
    td.textContent = show.value === "open" ? "No open problems." : "No problems reported.";
    tr.append(td);
    body.append(tr);
  }
  S.labelCells($e("errors-table"));
}

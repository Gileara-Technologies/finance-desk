"use strict";

// People and access (admins): who can sign in, their job title, and their role on each unit.
// The server decides what an admin may change; this page only offers what it will accept.
const byId = (id) => document.getElementById(id);
const S = () => window.DeskShell;
const ROLES = ["viewer", "staff", "approver", "finance", "admin"];
const ROLE_LABEL = { viewer: "Viewer", staff: "Staff", approver: "Approver", finance: "Finance", admin: "Admin" };
// HR and Procurement roles, per unit, on top of the Finance role above.
const MODULE_ROLES = { hr: ["employee", "manager", "officer", "admin"], procurement: ["requester", "buyer", "approver", "admin"] };
const MODULE_ROLE_LABEL = { "hr:employee": "Employee", "hr:manager": "Manager", "hr:officer": "HR officer", "hr:admin": "HR admin", "procurement:requester": "Requester", "procurement:buyer": "Buyer", "procurement:approver": "Procurement approver", "procurement:admin": "Procurement admin" };

/** HR and Procurement roles in the person dialog: listed, removed, and given on a unit. */
function moduleRolesBox(p, note, managed) {
  const box = el("div", "module-roles");
  box.append(el("h3", "", "HR and Procurement roles"), el("p", "cx-muted small", "A role in each module, per unit. HR officers keep the organisation and reporting lines; HR admins also change the HR approval chains. Procurement roles are used from 0.18."));
  const list = el("div", "role-rows");
  for (const r of p.moduleRoles || []) {
    const row = el("div", "role-row");
    row.append(el("span", "role-unit", unitName(r.unitId)), el("span", "chip", MODULE_ROLE_LABEL[`${r.module}:${r.role}`] || r.role));
    if (managed.has(r.unitId)) {
      const remove = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Remove");
      remove.type = "button";
      remove.onclick = async () => {
        try {
          await S().call("POST", "/api/people/modules/revoke", { email: p.email, unitId: r.unitId, module: r.module }, "");
          row.remove();
          note.textContent = "Removed.";
        } catch (err) {
          note.textContent = err.message;
        }
      };
      row.append(remove);
    }
    list.append(row);
  }
  const addRow = el("div", "role-row add");
  const unit = select([["", "Give a module role on…"], ...unitOptions()], "");
  unit.setAttribute("aria-label", "Unit");
  const role = select(Object.entries(MODULE_ROLES).flatMap(([m, rs]) => rs.map((r) => [`${m}:${r}`, `${m === "hr" ? "HR" : "Procurement"}: ${MODULE_ROLE_LABEL[`${m}:${r}`]}`])), "hr:employee");
  role.setAttribute("aria-label", "Module role");
  const add = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Add");
  add.type = "button";
  add.onclick = async () => {
    if (!unit.value) return;
    const [module, r] = role.value.split(":");
    try {
      await S().call("PUT", "/api/people/modules", { email: p.email, unitId: unit.value, module, role: r }, "");
      note.textContent = `Added ${MODULE_ROLE_LABEL[role.value]} on ${unitName(unit.value)}.`;
    } catch (err) {
      note.textContent = err.message;
    }
  };
  addRow.append(unit, role, add);
  box.append(list, addRow);
  return box;
}
let data = { people: [], roles: [] };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function status(text) {
  byId("people-status").textContent = text || "";
}

function initials(p) {
  const source = p.name || p.email.split("@")[0];
  return source.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("") || "?";
}

/** Units where the signed-in person is admin: the only ones they can give roles on. */
function adminUnits() {
  return S().ordered().filter((u) => u.role === "admin");
}

function unitName(id) {
  return (S().units.find((u) => u.id === id) || { name: id }).name;
}

function stat(label, value, detail) {
  const card = el("div", "dash-card");
  card.append(el("span", "dash-card-label", label), el("strong", "", String(value)), el("span", "muted", detail));
  return card;
}

function paint() {
  const q = byId("people-search").value.trim().toLowerCase();
  const people = data.people.filter((p) => !q || `${p.name} ${p.title} ${p.email}`.toLowerCase().includes(q));
  const active = data.people.filter((p) => p.active);
  byId("people-stats").replaceChildren(
    stat("People", data.people.length, "With a role on your units"),
    stat("Active", active.length, "Can sign in"),
    stat("Admins", data.people.filter((p) => p.roles.some((r) => r.role === "admin")).length, "Manage units and people"),
    stat("Not signed in yet", data.people.filter((p) => !p.lastSignIn).length, "Added, never used Centra"),
  );
  const body = byId("people-table").querySelector("tbody");
  body.replaceChildren();
  for (const p of people) {
    const tr = el("tr", p.active ? "" : "inactive");
    const who = el("td");
    const ident = el("div", "person-cell");
    const text = el("div");
    text.append(el("strong", "", p.name || "No name yet"), el("span", "muted", p.email));
    ident.append(el("span", "cx-avatar", initials(p)), text);
    who.append(ident);
    const title = el("td", "wrap", p.title || "—");
    const access = el("td", "wrap");
    const chips = el("div", "chip-row");
    for (const r of p.roles) chips.append(el("span", `cx-role-chip ${r.role}`, `${ROLE_LABEL[r.role]} · ${unitName(r.unitId)}`));
    for (const r of p.moduleRoles || []) chips.append(el("span", "chip", `${MODULE_ROLE_LABEL[`${r.module}:${r.role}`] || r.role} · ${unitName(r.unitId)}`));
    access.append(chips);
    const last = el("td", "", p.lastSignIn ? S().ago(p.lastSignIn) : "Never");
    const state = el("td");
    state.append(el("span", p.active ? "cx-pill cx-pill-success" : "cx-pill cx-pill-warn", p.active ? "Active" : "Switched off"));
    const actions = el("td", "num");
    const edit = el("button", "fd-btn quiet cx-btn-sm", "Manage");
    edit.type = "button";
    edit.onclick = () => personDialog(p);
    actions.append(edit);
    tr.append(who, title, access, last, state, actions);
    body.append(tr);
  }
  S().labelCells(byId("people-table"));
  if (!people.length) {
    const tr = el("tr");
    const td = el("td", "muted", q ? "No one matches that search." : "No one yet.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
}

function paintGuide() {
  const host = byId("role-guide");
  host.replaceChildren();
  for (const r of data.roles) {
    const card = el("div", "role-card");
    card.append(el("span", `cx-role-chip ${r.role}`, r.label));
    const list = el("ul");
    for (const line of r.can) list.append(el("li", "", line));
    card.append(list);
    host.append(card);
  }
}

async function load() {
  data = await S().call("GET", "/api/people", undefined, "");
  paint();
  paintGuide();
}

/** A labelled field for the dialogs. */
function field(label, input) {
  const wrap = el("label", "field");
  wrap.append(document.createTextNode(label), input);
  return wrap;
}

function input(value = "", attrs = {}) {
  const node = el("input");
  node.value = value;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function select(options, value) {
  const node = el("select");
  for (const [v, label] of options) {
    const o = el("option", "", label);
    o.value = v;
    o.selected = v === value;
    node.append(o);
  }
  return node;
}

function unitOptions() {
  const units = adminUnits();
  const min = Math.min(...units.map((u) => S().depth(u)));
  return units.map((u) => [u.id, `${" ".repeat(Math.max(0, S().depth(u) - min))}${u.name} (${u.prefix})`]);
}

function roleOptions() {
  return ROLES.map((r) => [r, ROLE_LABEL[r]]);
}

function dialogShell(title, lead) {
  const dialog = el("dialog", "cx-dialog people-dialog");
  dialog.append(el("h2", "", title));
  if (lead) dialog.append(el("p", "cx-muted", lead));
  const note = el("p", "status-line");
  const actions = el("div", "cx-dialog-actions");
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  return { dialog, note, actions };
}

function addDialog() {
  const { dialog, note, actions } = dialogShell("Add a person", "They sign in with a code sent to this email. A role covers the unit and every unit beneath it.");
  const email = input("", { type: "email", required: "", placeholder: "amos.gileara@gmail.com", autocomplete: "off" });
  const name = input("", { maxlength: "120", placeholder: "Amos Mensah" });
  const title = input("", { maxlength: "80", placeholder: "Finance Officer" });
  const unit = select(unitOptions(), adminUnits()[0] && adminUnits()[0].id);
  const role = select(roleOptions(), "staff");
  const form = el("form", "dialog-form");
  form.append(field("Email (name.company@gmail.com)", email), field("Name", name), field("Job title", title), field("Unit", unit), field("Centra role", role));
  const cancel = el("button", "cx-btn cx-btn-secondary", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => dialog.close();
  const save = el("button", "cx-btn cx-btn-primary", "Add person");
  save.type = "submit";
  actions.append(cancel, save);
  form.append(note, actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await S().call("PUT", "/api/people", { email: email.value, name: name.value, title: title.value, unitId: unit.value, role: role.value }, "");
      dialog.close();
      status(`${name.value || email.value} can now sign in with the ${ROLE_LABEL[role.value]} role on ${unitName(unit.value)}. They have been notified.`);
      await load();
    } catch (err) {
      note.textContent = err.message;
      save.disabled = false;
    }
  };
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  email.focus();
}

function personDialog(p) {
  const { dialog, note, actions } = dialogShell(p.name || p.email, p.email);
  const form = el("form", "dialog-form");
  const name = input(p.name, { maxlength: "120" });
  const title = input(p.title, { maxlength: "80" });
  form.append(field("Name", name), field("Job title", title));

  // Roles: change one in place, remove it, or add another unit.
  form.append(el("h3", "", "Access"));
  const roles = el("div", "role-rows");
  const managed = new Set(adminUnits().map((u) => u.id));
  for (const r of p.roles) {
    const row = el("div", "role-row");
    row.append(el("span", "role-unit", unitName(r.unitId)));
    if (managed.has(r.unitId)) {
      const pick = select(roleOptions(), r.role);
      pick.setAttribute("aria-label", `Role on ${unitName(r.unitId)}`);
      pick.onchange = async () => {
        try {
          await S().call("PUT", "/api/people", { email: p.email, unitId: r.unitId, role: pick.value }, "");
          note.textContent = `Now ${ROLE_LABEL[pick.value]} on ${unitName(r.unitId)}.`;
          r.role = pick.value;
        } catch (err) {
          note.textContent = err.message;
          pick.value = r.role;
        }
      };
      const remove = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Remove");
      remove.type = "button";
      remove.onclick = async () => {
        try {
          const res = await S().call("POST", "/api/people/revoke", { email: p.email, unitId: r.unitId }, "");
          row.remove();
          note.textContent = res.remainingRoles ? `Removed from ${unitName(r.unitId)}.` : "That was their last role. They can no longer sign in.";
        } catch (err) {
          note.textContent = err.message;
        }
      };
      row.append(pick, remove);
    } else {
      row.append(el("span", `cx-role-chip ${r.role}`, ROLE_LABEL[r.role]), el("span", "muted", "Managed by another admin"));
    }
    roles.append(row);
  }
  const addRow = el("div", "role-row add");
  const newUnit = select([["", "Give a role on another unit…"], ...unitOptions()], "");
  const newRole = select(roleOptions(), "staff");
  const add = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Add");
  add.type = "button";
  add.onclick = async () => {
    if (!newUnit.value) return;
    try {
      await S().call("PUT", "/api/people", { email: p.email, unitId: newUnit.value, role: newRole.value }, "");
      note.textContent = `Added ${ROLE_LABEL[newRole.value]} on ${unitName(newUnit.value)}.`;
    } catch (err) {
      note.textContent = err.message;
    }
  };
  addRow.append(newUnit, newRole, add);
  form.append(roles, addRow);
  form.append(moduleRolesBox(p, note, managed));

  const activeWrap = el("label", "cx-check switch-row");
  const active = input("", { type: "checkbox" });
  active.checked = p.active;
  activeWrap.append(active, document.createTextNode(" Can sign in to Centra"));
  form.append(activeWrap, el("p", "cx-muted small", "Switching someone off ends their sessions at once. Their records and history stay."));

  // Where they are signed in, and a way to sign them out everywhere (a lost phone, a shared PC).
  const where = el("div", "session-box");
  const whereNote = el("p", "cx-muted small", "Checking where they are signed in…");
  const everywhere = el("button", "fd-btn quiet cx-btn-sm", "Sign out everywhere");
  everywhere.type = "button";
  everywhere.hidden = true;
  where.append(el("h3", "", "Signed in on"), whereNote, everywhere);
  form.append(where);

  // The authenticator app: shown, and removable (a lost phone) by an admin.
  const factor = el("div", "session-box");
  const factorNote = el("p", "cx-muted small", p.secondFactor ? "On: they sign in with the emailed code and a code from their authenticator app." : "Off: they sign in with the emailed code only. They can turn it on under Profile.");
  const dropFactor = el("button", "fd-btn quiet cx-btn-sm", "Remove their authenticator app");
  dropFactor.type = "button";
  dropFactor.hidden = !p.secondFactor;
  dropFactor.onclick = async () => {
    dropFactor.disabled = true;
    try {
      await S().call("POST", "/api/people/second-factor/remove", { email: p.email }, "");
      p.secondFactor = false;
      factorNote.textContent = "Removed. They sign in with the emailed code, and can set it up again under Profile.";
      dropFactor.hidden = true;
    } catch (err) {
      note.textContent = err.message;
    } finally {
      dropFactor.disabled = false;
    }
  };
  factor.append(el("h3", "", "Authenticator app"), factorNote, dropFactor);
  form.append(factor);
  const paintSessions = async () => {
    try {
      const data = await S().call("GET", `/api/people/sessions?email=${encodeURIComponent(p.email)}`, undefined, "");
      whereNote.textContent = data.sessions.length
        ? data.sessions.map((x) => `${x.device}, last used ${S().ago(x.lastSeenAt)}`).join(" · ")
        : "Not signed in anywhere now.";
      everywhere.hidden = !data.sessions.length;
    } catch (err) {
      whereNote.textContent = err.message;
    }
  };
  everywhere.onclick = async () => {
    everywhere.disabled = true;
    try {
      const done = await S().call("POST", "/api/people/sessions/end", { email: p.email }, "");
      note.textContent = `Signed out of ${done.ended} session${done.ended === 1 ? "" : "s"}. They sign in again with a new code.`;
      await paintSessions();
    } catch (err) {
      note.textContent = err.message;
    } finally {
      everywhere.disabled = false;
    }
  };
  paintSessions();

  const close = el("button", "cx-btn cx-btn-secondary", "Close");
  close.type = "button";
  close.onclick = () => dialog.close();
  const save = el("button", "cx-btn cx-btn-primary", "Save");
  save.type = "submit";
  actions.append(close, save);
  form.append(note, actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await S().call("POST", "/api/people/update", { email: p.email, name: name.value, title: title.value, active: active.checked }, "");
      dialog.close();
      status(`Saved ${name.value || p.email}.`);
    } catch (err) {
      note.textContent = err.message;
      save.disabled = false;
    }
  };
  dialog.addEventListener("close", () => load().catch((err) => status(err.message)));
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
}

window.startDesk = async () => {
  await S().load();
  if (!S().isAdminAnywhere()) {
    byId("people-status").textContent = "People and access is for admins. Ask an admin if your role needs to change.";
    byId("people-add").hidden = true;
    return;
  }
  byId("people-search").oninput = paint;
  byId("people-add").onclick = addDialog;
  await load();
  await setUpDuties().catch((e) => { byId("sod-status").textContent = e.message; });
  S().addExport([{
    label: "People and access",
    run: () => ({
      name: "People",
      groupWide: true,
      headers: ["Name", "Email", "Job title", "Access", "Last sign-in", "Can sign in"],
      rows: data.people.map((p) => [
        p.name,
        p.email,
        p.title,
        p.roles.map((r) => `${ROLE_LABEL[r.role]} on ${unitName(r.unitId)}`).join("; "),
        p.lastSignIn ? String(p.lastSignIn).slice(0, 16).replace("T", " ") : "Never",
        Boolean(p.active),
      ]),
    }),
  }]);
};

// ---- Segregation of duties ----
async function setUpDuties() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  byId("sod-from").value = `${today.slice(0, 4)}-01-01`;
  byId("sod-to").value = today;
  byId("sod-from").onchange = () => loadDuties().catch((e) => { byId("sod-status").textContent = e.message; });
  byId("sod-to").onchange = byId("sod-from").onchange;
  await loadDuties();
}

async function loadDuties() {
  const d = await S().call("GET", `/api/duties?from=${byId("sod-from").value}&to=${byId("sod-to").value}`);
  byId("sod-panel").hidden = false;
  byId("sod-lead").textContent = `${d.company}: who can raise a request and also approve or pay it, and the requests where one person did more than one step. Centra never lets someone endorse their own request; finance can still verify, authorise and pay one they raised.`;
  const kpis = byId("sod-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [
    ["People who can do more than one step", d.summary.peopleFlagged, `across ${d.summary.units} unit${d.summary.units === 1 ? "" : "s"}`],
    ["Requests one person took through two steps", d.summary.requestsWithOnePerson, "in the dates chosen"],
    ["Raised and paid by the same person", d.summary.raisedAndPaid, d.summary.raisedAndPaid ? "Worth a look" : "None"],
  ]) {
    const box = el("div", "kpi");
    box.append(el("div", "kpi-label", label), el("div", "kpi-value", String(value)), el("div", "kpi-sub", sub));
    kpis.append(box);
  }
  const body = byId("sod-findings").querySelector("tbody");
  body.replaceChildren();
  for (const f of d.findings) {
    const tr = el("tr", f.raisedAndPaid ? "warn-row" : "");
    for (const [text, cls] of [[f.number, ""], [f.unitName, ""], [f.name, "wrap"], [f.did.join(", "), "wrap"], [f.amount ? Number(f.amount).toLocaleString("en-GH", { minimumFractionDigits: 2 }) : "", "num"], [f.submittedOn, ""]]) tr.append(el("td", cls, text));
    body.append(tr);
  }
  if (!d.findings.length) {
    const tr = el("tr");
    const td = el("td", "muted", "None in these dates.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
  const units = byId("sod-units");
  units.replaceChildren();
  const tick = (b) => (b ? "Yes" : "-");
  for (const u of d.units) {
    const box = el("details", "sod-unit");
    const flagged = u.people.filter((p) => p.flags.length).length;
    box.append(el("summary", "", `${u.name}: ${u.people.length} ${u.people.length === 1 ? "person" : "people"}, ${flagged} who can do more than one step${u.notes.length ? " (see notes)" : ""}`));
    for (const n of u.notes) box.append(el("p", "cx-muted small", n));
    const t = el("table", "group-table");
    const head = el("thead");
    const hr = el("tr");
    for (const h of ["Person", "Role", "Raise", "Endorse", "Verify, authorise, pay", "Sign off by amount", "Why it matters"]) hr.append(el("th", "", h));
    head.append(hr);
    const tb = el("tbody");
    for (const p of u.people) {
      const tr = el("tr");
      for (const [text, cls] of [[p.name, "wrap"], [p.role, ""], [tick(p.raise), ""], [tick(p.endorse), ""], [tick(p.pay), ""], [tick(p.signOff), ""], [p.flags.join(" ") || "-", "wrap"]]) tr.append(el("td", cls, text));
      tb.append(tr);
    }
    t.append(head, tb);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    box.append(wrap);
    units.append(box);
  }
}

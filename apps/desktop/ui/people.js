"use strict";

// People and access (admins): who can sign in, their job title, and their role on each unit.
// The server decides what an admin may change; this page only offers what it will accept.
const byId = (id) => document.getElementById(id);
const S = () => window.DeskShell;
// One role model for every module (2026-12-04): a role per unit (Staff, Manager or Admin) and
// ticks for the module teams a person is on. The server writes the older per-module roles from it.
const ACCESS = [["staff", "Staff"], ["manager", "Manager"], ["admin", "Admin"]];
const ACCESS_LABEL = Object.fromEntries(ACCESS);
const TEAMS = [["finance", "Finance team"], ["hr", "HR team"], ["procurement", "Procurement team"]];
const describe = (a) => [ACCESS_LABEL[a.role], ...TEAMS.filter(([k]) => a.teams && a.teams[k]).map(([, l]) => l)].join(", ");

/** A status line beside the controls it reports on, so the answer is seen without scrolling. */
function say(line, text, ok) {
  line.textContent = text;
  line.className = `status-line ${ok ? "ok" : "error"}`;
}

/** Three ticks, one per module team. */
function teamTicks(teams, label) {
  const box = el("div", "team-ticks");
  const ticks = {};
  for (const [key, text] of TEAMS) {
    const wrap = el("label", "cx-check");
    const tick = input("", { type: "checkbox" });
    tick.checked = Boolean(teams && teams[key]);
    tick.setAttribute("aria-label", `${text}${label ? ` on ${label}` : ""}`);
    wrap.append(tick, document.createTextNode(` ${text.replace(" team", "")}`));
    box.append(wrap);
    ticks[key] = tick;
  }
  const value = () => Object.fromEntries(TEAMS.map(([k]) => [k, ticks[k].checked]));
  return { box, ticks, value };
}

/** The person's role and teams on each unit: changed in place, removed, or given on another unit. */
function accessBox(p, managed) {
  const box = el("div", "access-box");
  box.append(
    el("h3", "", "Role and teams"),
    el("p", "cx-muted small", "One role per company or unit, the same in every module: Staff use Centra, Managers approve and see their company's records, Admins see everything and manage the platform. Tick the module teams they run. A role covers the unit and every unit beneath it."),
  );
  const list = el("div", "role-rows");
  const line = el("p", "status-line");
  const held = (p.access || []).map((a) => ({ ...a, teams: { ...a.teams } }));
  const save = async (unitId, role, teams, done) => {
    try {
      const { granted } = await S().call("PUT", "/api/people", { email: p.email, unitId, role, teams }, "");
      done && done(granted);
      say(line, `${p.name || p.email} is now ${granted.label} on ${unitName(granted.unitId)}.`, true);
      return granted;
    } catch (err) {
      say(line, err.message);
      return null;
    }
  };
  const paint = () => {
    list.replaceChildren();
    if (!held.length) list.append(el("p", "cx-muted small", "No role yet."));
    for (const a of held) {
      const row = el("div", "role-row access-row");
      row.append(el("span", "role-unit", unitName(a.unitId)));
      if (managed.has(a.unitId)) {
        const pick = select(ACCESS, a.role);
        pick.setAttribute("aria-label", `Role on ${unitName(a.unitId)}`);
        const teams = teamTicks(a.teams, unitName(a.unitId));
        const change = async () => {
          const ok = await save(a.unitId, pick.value, teams.value());
          if (ok) Object.assign(a, { role: ok.role, teams: ok.teams });
          else {
            pick.value = a.role;
            for (const [k] of TEAMS) teams.ticks[k].checked = Boolean(a.teams[k]);
          }
        };
        pick.onchange = change;
        for (const [k] of TEAMS) teams.ticks[k].onchange = change;
        const remove = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Remove");
        remove.type = "button";
        remove.onclick = async () => {
          try {
            const res = await S().call("POST", "/api/people/revoke", { email: p.email, unitId: a.unitId }, "");
            held.splice(held.indexOf(a), 1);
            paint();
            say(line, res.remainingRoles ? `Removed from ${unitName(a.unitId)}.` : "That was their last role. They can no longer sign in.", true);
          } catch (err) {
            say(line, err.message);
          }
        };
        row.append(pick, teams.box, remove);
      } else {
        row.append(el("span", "chip", describe(a)), el("span", "muted", "Managed by another admin"));
      }
      list.append(row);
    }
  };
  paint();
  const addRow = el("div", "role-row access-row add");
  const unit = select([["", "Give a role on…"], ...unitOptions()], "");
  unit.setAttribute("aria-label", "Company or unit for the new role");
  const role = select(ACCESS, "staff");
  role.setAttribute("aria-label", "Role");
  const teams = teamTicks(null, "the new role");
  const add = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Give role");
  add.type = "button";
  add.onclick = async () => {
    if (!unit.value) {
      say(line, "Choose the company or unit first: the role covers it and every unit beneath it.");
      unit.focus();
      return;
    }
    add.disabled = true;
    await save(unit.value, role.value, teams.value(), (granted) => {
      const same = held.findIndex((x) => x.unitId === granted.unitId);
      const entry = { unitId: granted.unitId, role: granted.role, teams: granted.teams };
      if (same >= 0) held.splice(same, 1, entry);
      else held.push(entry);
      paint();
      unit.value = "";
    });
    add.disabled = false;
  };
  addRow.append(unit, role, teams.box, add);
  box.append(list, addRow, line);
  if (data.canDeveloper) box.append(developerSwitch(p));
  return box;
}

/** The Developer switch: every part of Centra on every company, but not the private vault. */
function developerSwitch(p) {
  const wrap = el("div", "developer-switch");
  const label = el("label", "cx-check switch-row");
  const tick = input("", { type: "checkbox" });
  tick.checked = Boolean(p.developer);
  label.append(tick, document.createTextNode(" Developer"));
  const line = el("p", "status-line");
  tick.onchange = async () => {
    try {
      await S().call("POST", "/api/people/developer", { email: p.email, on: tick.checked }, "");
      p.developer = tick.checked;
      say(line, tick.checked ? "Developer is on: they reach every part of Centra on every company." : "Developer is off.", true);
    } catch (err) {
      tick.checked = !tick.checked;
      say(line, err.message);
    }
  };
  wrap.append(label, el("p", "cx-muted small", "For the people building Centra: every part of Centra on every company, but not the private vault (pay, TIN, SSNIT and ID numbers keep their own grant). Only the group's top admin can switch it."), line);
  return wrap;
}

const normEmail = (e) => String(e || "").trim().toLowerCase();
let data = { people: [], roles: [], access: [] };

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
    stat("Admins", data.people.filter((p) => (p.access || []).some((a) => a.role === "admin")).length, "See everything, manage the platform"),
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
    for (const a of p.access || []) chips.append(el("span", `cx-role-chip ${a.role === "manager" ? "approver" : a.role}`, `${describe(a)} · ${unitName(a.unitId)}`));
    if (p.developer) chips.append(el("span", "chip", "Developer"));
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
  for (const r of data.access || []) {
    const card = el("div", "role-card");
    card.append(el("span", `cx-role-chip ${r.key === "manager" ? "approver" : r.key === "team" ? "finance" : r.key === "developer" ? "viewer" : r.key}`, r.label));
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
  const { dialog, note, actions } = dialogShell("Add a person", "They sign in with a code sent to this email. The role covers the company or unit and every unit beneath it.");
  const email = input("", { type: "email", required: "", placeholder: "amos.gileara@gmail.com", autocomplete: "off" });
  const name = input("", { maxlength: "120", placeholder: "Amos Mensah" });
  const title = input("", { maxlength: "80", placeholder: "Finance Officer" });
  const unit = select(unitOptions(), adminUnits()[0] && adminUnits()[0].id);
  const role = select(ACCESS, "staff");
  const teams = teamTicks(null, "");
  const teamField = el("div", "field");
  teamField.append(document.createTextNode("Module teams they run (optional)"), teams.box);
  const form = el("form", "dialog-form");
  form.append(field("Email (name.company@gmail.com)", email), field("Name", name), field("Job title", title), field("Company or unit", unit), field("Role", role), teamField);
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
      const { granted } = await S().call("PUT", "/api/people", { email: email.value, name: name.value, title: title.value, unitId: unit.value, role: role.value, teams: teams.value() }, "");
      dialog.close();
      status(`${name.value || email.value} can now sign in as ${granted.label} on ${unitName(unit.value)}. They have been notified.`);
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

  const managed = new Set(adminUnits().map((u) => u.id));
  form.append(accessBox(p, managed));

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
        [...(p.access || []).map((a) => `${describe(a)} on ${unitName(a.unitId)}`), ...(p.developer ? ["Developer"] : [])].join("; "),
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

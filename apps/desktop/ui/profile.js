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
  for (const radio of document.querySelectorAll('input[name="digest"]')) radio.checked = radio.value === (me.digest || "instant");
  await paintAway(me);
  await paintSessions();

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
      const saved = await window.DeskShell.call("PUT", "/api/me", { name: byId("profile-name").value, title: byId("profile-title").value, digest: (document.querySelector('input[name="digest"]:checked') || {}).value || "instant" }, "");
      window.DeskShell.name = saved.name;
      window.DeskShell.title = saved.title;
      window.DeskShell.paintAccount();
      status.textContent = "Saved. Colleagues now see you as " + (saved.title ? `${saved.name}, ${saved.title}.` : `${saved.name}.`) + (saved.digest === "daily" ? " Emails come once a day." : "");
    } catch (err) {
      status.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
};

/** Stand-ins: who covers for me, and whom I cover. */
async function paintAway(me) {
  const byId = (id) => document.getElementById(id);
  const say = (text) => { byId("away-status").textContent = text || ""; };
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  byId("away-from").min = today;
  byId("away-to").min = today;
  if (!byId("away-from").value) byId("away-from").value = today;
  // Colleagues I can choose: everyone visible in People, or at least those on my units' requests.
  const people = await window.DeskShell.call("GET", "/api/colleagues", undefined, "").catch(() => ({ people: [] }));
  const select = byId("away-person");
  const choices = (people.people || []).filter((p) => p.active !== false && p.email.toLowerCase() !== me.email.toLowerCase());
  select.replaceChildren(new Option(choices.length ? "Choose a colleague" : "Ask an admin to set a stand-in", ""));
  for (const p of choices) select.append(new Option(p.name ? `${p.name} (${p.email})` : p.email, p.email));

  async function list() {
    const data = await window.DeskShell.call("GET", "/api/stand-ins", undefined, "");
    const ul = byId("away-list");
    ul.replaceChildren();
    for (const s of data.standIns.filter((x) => !x.cancelled)) {
      const li = document.createElement("li");
      const mine = s.person.toLowerCase() === me.email.toLowerCase();
      const when = s.startsOn === s.endsOn ? s.startsOn : `${s.startsOn} to ${s.endsOn}`;
      const text = document.createElement("span");
      text.textContent = mine ? `${s.standInName || s.standIn} stands in for you, ${when}` : `${s.standIn.toLowerCase() === me.email.toLowerCase() ? "You stand in" : `${s.standInName || s.standIn} stands in`} for ${s.personName || s.person}, ${when}`;
      const chip = document.createElement("span");
      chip.className = `away-state ${s.state}`;
      chip.textContent = s.state === "active" ? "Now" : "Planned";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "quiet";
      cancel.textContent = "Cancel";
      cancel.onclick = async () => {
        try {
          await window.DeskShell.call("POST", `/api/stand-ins/${s.id}/cancel`, {}, "");
          say("Cancelled.");
          await list();
        } catch (err) {
          say(err.message);
        }
      };
      li.append(text, chip, cancel);
      ul.append(li);
    }
    if (!ul.children.length) {
      const li = document.createElement("li");
      li.className = "muted small";
      li.textContent = "No stand-ins set.";
      ul.append(li);
    }
  }

  byId("away-form").onsubmit = async (event) => {
    event.preventDefault();
    byId("away-save").disabled = true;
    try {
      const saved = await window.DeskShell.call("POST", "/api/stand-ins", { standIn: select.value, startsOn: byId("away-from").value, endsOn: byId("away-to").value, note: byId("away-note").value }, "");
      say(`${saved.standInName || saved.standIn} will stand in for you from ${saved.startsOn} to ${saved.endsOn}. They have been told.`);
      byId("away-note").value = "";
      await list();
    } catch (err) {
      say(err.message);
    } finally {
      byId("away-save").disabled = false;
    }
  };
  await list();
}

/** This person's sessions, with the current one marked and the others endable. */
async function paintSessions() {
  const byId = (id) => document.getElementById(id);
  const say = (text) => { byId("sessions-status").textContent = text || ""; };
  const data = await window.DeskShell.call("GET", "/api/sessions", undefined, "");
  const ul = byId("sessions-list");
  ul.replaceChildren();
  for (const x of data.sessions) {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${x.device}${x.appVersion ? ` (Centra ${x.appVersion})` : ""}: signed in ${window.DeskShell.ago(x.signedInAt)}, last used ${window.DeskShell.ago(x.lastSeenAt)}`;
    li.append(text);
    if (x.current) {
      const chip = document.createElement("span");
      chip.className = "away-state active";
      chip.textContent = "This device";
      li.append(chip);
    } else {
      const end = document.createElement("button");
      end.type = "button";
      end.className = "quiet";
      end.textContent = "Sign out";
      end.onclick = async () => {
        try {
          await window.DeskShell.call("POST", `/api/sessions/${x.id}/end`, {}, "");
          say(`Signed out of ${x.device}.`);
          await paintSessions();
        } catch (err) {
          say(err.message);
        }
      };
      li.append(end);
    }
    ul.append(li);
  }
  const others = data.sessions.filter((x) => !x.current).length;
  byId("sessions-others").hidden = !others;
  byId("sessions-others").onclick = async () => {
    const done = await window.DeskShell.call("POST", "/api/sessions/others/end", {}, "");
    say(`Signed out of ${done.ended} other session${done.ended === 1 ? "" : "s"}.`);
    await paintSessions();
  };
}

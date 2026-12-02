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
  paintPhoto(me);
  paintNoticePrefs(me);
  paintSignature().catch(() => undefined);
  paintReporting(me);
  paintPasskeys().catch(() => undefined);
  paintPush().catch(() => undefined);
  paintPrivate().catch((e) => { byId("private-status").textContent = e.message; });
  await paintAway(me);
  await paintSessions();
  await paintFactor().catch((e) => { byId("factor-status").textContent = e.message; });
  await paintReports().catch(() => undefined);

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

// ---- Authenticator app ----
async function paintFactor() {
  const $p = (id) => document.getElementById(id);
  const state = await window.DeskShell.call("GET", "/api/me/second-factor", undefined, "");
  $p("factor-start").hidden = state.enabled;
  $p("factor-remove").hidden = !state.enabled;
  $p("factor-status").textContent = state.enabled ? `On since ${String(state.since).slice(0, 10)}. Signing in asks for a code from the app after the emailed code.` : "";
  $p("factor-start").onclick = () => setUpFactor().catch((e) => { $p("factor-status").textContent = e.message; });
  $p("factor-remove").onclick = async () => {
    const done = await window.DeskShell.formDialog("Remove the authenticator app?", "Signing in will need only the emailed code again.", [
      { name: "code", label: "Code from the app now", attrs: { required: "", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7" }, focus: true },
    ], "Remove it", (v) => window.DeskShell.call("POST", "/api/me/second-factor/remove", v, ""));
    if (done) await paintFactor();
  };
}

async function setUpFactor() {
  const start = await window.DeskShell.call("POST", "/api/me/second-factor/start", {}, "");
  const lead = `1. In your authenticator app, add an account and scan the QR code below (or, on this phone, open the link under Authenticator app). 2. If it cannot scan, type this key: ${start.secret}. 3. Type the 6-digit code the app now shows for Centra.`;
  const box = document.getElementById("factor-status");
  box.replaceChildren();
  const link = document.createElement("a");
  link.href = start.uri;
  link.textContent = "Open in my authenticator app (on a phone)";
  box.append(link);
  let qr = null;
  if (window.FinanceCore && window.FinanceCore.qrSvg) {
    // Made here from the link; nothing leaves the app.
    const svg = new DOMParser().parseFromString(window.FinanceCore.qrSvg(start.uri, 200), "image/svg+xml").documentElement;
    qr = document.createElement("figure");
    qr.className = "qr-figure";
    qr.append(document.importNode(svg, true));
    const cap = document.createElement("figcaption");
    cap.textContent = "Scan this with the authenticator app.";
    qr.append(cap);
  }
  const done = await window.DeskShell.formDialog("Set up an authenticator app", lead, [
    ...(qr ? [{ node: qr }] : []),
    { name: "code", label: "Code from the app", attrs: { required: "", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7", placeholder: "123456" }, focus: true },
  ], "Turn it on", (v) => window.DeskShell.call("POST", "/api/me/second-factor/confirm", v, ""));
  if (done) window.DeskShell.toast("Authenticator app is on. Keep the phone safe; if it is lost, an admin can remove it.");
  await paintFactor();
}

// ---- Reports by email ----
async function paintReports() {
  const $p = (id) => document.getElementById(id);
  const data = await window.DeskShell.call("GET", "/api/reports/subscriptions");
  $p("reports-panel").hidden = !data.allowed && !data.elsewhere.length;
  $p("reports-lead").textContent = data.allowed
    ? `For ${data.company}, sent to you with a PDF. Only people with the finance role on the company can have them; they stop by themselves if that changes.`
    : `You do not have the finance role on ${data.company}, so its reports cannot be sent to you.`;
  const list = $p("reports-list");
  list.replaceChildren();
  for (const r of data.reports) {
    if (!data.allowed) break;
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.className = "withhold";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = r.on;
    box.onchange = async () => {
      try {
        await window.DeskShell.call("PUT", "/api/reports/subscriptions", { report: r.report, on: box.checked });
        $p("reports-status").textContent = box.checked ? `${r.label} will come ${r.when}.` : `${r.label} turned off.`;
      } catch (e) {
        box.checked = !box.checked;
        $p("reports-status").textContent = e.message;
      }
    };
    label.append(box, document.createTextNode(` ${r.label}, ${r.when}${r.lastSentAt ? ` (last sent ${String(r.lastSentAt).slice(0, 10)})` : ""}`));
    const now = document.createElement("button");
    now.type = "button";
    now.className = "quiet cx-btn-sm";
    now.textContent = "Send me one now";
    now.onclick = async () => {
      now.disabled = true;
      try {
        await window.DeskShell.call("POST", "/api/reports/send", { report: r.report });
        $p("reports-status").textContent = `${r.label} sent to your email.`;
      } catch (e) {
        $p("reports-status").textContent = e.message;
      } finally {
        now.disabled = false;
      }
    };
    li.append(label, now);
    list.append(li);
  }
  for (const e of data.elsewhere) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = `${e.label} for ${e.company} (switch to that company to change it)`;
    list.append(li);
  }
}

/** Your photo: shown in the circle; click it or the button to choose another. */
function paintPhoto(me) {
  const byId = (id) => document.getElementById(id);
  const S = window.DeskShell;
  const circle = byId("profile-photo");
  const show = (url) => {
    circle.replaceChildren();
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "Your photo";
      circle.append(img);
    } else circle.textContent = S.initials();
  };
  show(null);
  if (me.photoAt) S.photoUrl(me.email, me.photoAt).then(show);
  const file = byId("profile-photo-file");
  const choose = () => file.click();
  circle.onclick = choose;
  byId("profile-photo-btn").onclick = choose;
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    const status = byId("profile-status");
    try {
      status.textContent = "Uploading your photo…";
      const image = await S.shrinkImage(f, { max: 512, limit: 380_000, square: true, jpeg: true });
      const saved = await S.call("PUT", "/api/me/photo", image, "");
      S.photoAt = saved.photoAt;
      show(`data:${image.contentType};base64,${image.data}`);
      S.paintAccount();
      status.textContent = "Photo saved.";
    } catch (err) {
      status.textContent = err.message;
    }
  };
}

/** Your saved signature: shown, signed again, saved or removed. */
async function paintSignature() {
  const byId = (id) => document.getElementById(id);
  const S = window.DeskShell;
  let saved = await S.savedSignature(true);
  const pad = S.signaturePad({ saved, offerSave: false });
  byId("signature-pad").replaceChildren(pad.el);
  const say = (t) => { byId("signature-status").textContent = t; };
  const paint = () => { byId("signature-remove").hidden = !saved; };
  paint();
  byId("signature-save").onclick = async () => {
    const value = pad.value();
    if (!value) return say("Sign in the box first.");
    if (value === saved) return say("That is already your saved signature. Press Sign again to change it.");
    try {
      saved = await S.saveSignature(value);
      pad.reset(saved);
      paint();
      say("Saved. Your approvals are signed with it.");
    } catch (err) {
      say(err.message);
    }
  };
  byId("signature-remove").onclick = async () => {
    try {
      saved = await S.saveSignature("");
      pad.reset("");
      paint();
      say("Removed. You will sign each approval by hand.");
    } catch (err) {
      say(err.message);
    }
  };
}

/** Per kind of notice: email and Centra, or Centra only. */
function paintNoticePrefs(me) {
  const byId = (id) => document.getElementById(id);
  const host = byId("notice-prefs");
  const cats = me.noticeCategories || {};
  const prefs = me.noticePrefs || {};
  host.replaceChildren();
  for (const [key, label] of Object.entries(cats)) {
    const row = document.createElement("label");
    row.className = "notice-pref";
    const text = document.createElement("span");
    text.textContent = label;
    const pick = document.createElement("select");
    pick.dataset.k = key;
    pick.setAttribute("aria-label", label);
    pick.append(new Option("Email and Centra", "email"), new Option("Centra only", "app"));
    pick.value = prefs[key] === "app" ? "app" : "email";
    row.append(text, pick);
    host.append(row);
  }
  byId("notice-save").onclick = async () => {
    const noticePrefs = Object.fromEntries([...host.querySelectorAll("select")].map((s) => [s.dataset.k, s.value]));
    try {
      await window.DeskShell.call("PUT", "/api/me", { noticePrefs }, "");
      byId("notice-status").textContent = "Saved.";
    } catch (err) {
      byId("notice-status").textContent = err.message;
    }
  };
}

/** Line manager and functional supervisor, from the reporting lines. */
function paintReporting(me) {
  const host = document.getElementById("reporting-lines");
  host.replaceChildren();
  const S = window.DeskShell;
  for (const [label, person] of [["Line manager", me.lineManager], ["Functional supervisor", me.functionalSupervisor]]) {
    const box = document.createElement("div");
    const head = document.createElement("span");
    head.className = "muted small block";
    head.textContent = label;
    box.append(head);
    if (person) {
      const line = document.createElement("span");
      line.className = "org-person";
      const name = document.createElement("span");
      name.textContent = person.name || person.email;
      line.append(S.personAvatar(person.email, person.name), name);
      box.append(line);
    } else {
      const none = document.createElement("span");
      none.className = "muted";
      none.textContent = label === "Line manager" ? "Not set yet" : "None";
      box.append(none);
    }
    host.append(box);
  }
  if (me.reportsCount) {
    const box = document.createElement("div");
    box.innerHTML = '<span class="muted small block">Reporting to you</span>';
    const n = document.createElement("strong");
    n.textContent = `${me.reportsCount} ${me.reportsCount === 1 ? "person" : "people"}`;
    box.append(n);
    host.append(box);
  }
}

/** The person's own restricted details. */
async function paintPrivate() {
  const S = window.DeskShell;
  const form = document.getElementById("private-form");
  const v = await S.call("GET", "/api/me/vault", undefined, "");
  form.replaceChildren();
  const inputs = {};
  for (const f of v.fields) {
    const label = document.createElement("label");
    label.className = "field";
    const input = document.createElement(f.key === "homeAddress" ? "textarea" : "input");
    if (f.key === "dateOfBirth") input.type = "date";
    if (f.key === "idType") input.setAttribute("list", "id-types");
    input.value = f.value;
    input.autocomplete = "off";
    inputs[f.key] = input;
    label.append(document.createTextNode(f.label), input);
    form.append(label);
  }
  const list = document.createElement("datalist");
  list.id = "id-types";
  for (const t of ["Ghana Card", "Passport", "Driver's licence", "Voter ID"]) list.append(new Option(t, t));
  form.append(list);
  const status = document.getElementById("private-status");
  status.textContent = v.updatedAt ? `Last saved ${String(v.updatedAt).slice(0, 10)}.` : "";
  document.getElementById("private-save").onclick = async () => {
    try {
      const body = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()]));
      await S.call("PUT", "/api/me/vault", body, "");
      status.textContent = "Saved.";
    } catch (err) {
      status.textContent = err.message;
    }
  };
}

/** Passkeys on Profile: listed, added on this device, removed. Web app only. */
async function paintPasskeys() {
  const S = window.DeskShell;
  const panel = document.getElementById("passkey-panel");
  if (!window.DeskPasskey || !window.DeskPasskey.supported()) return;
  panel.hidden = false;
  const list = document.getElementById("passkey-list");
  const status = document.getElementById("passkey-status");
  const draw = (data) => {
    list.replaceChildren();
    for (const k of data.passkeys) {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${k.name} · added ${String(k.createdAt).slice(0, 10)}${k.lastUsedAt ? ` · last used ${String(k.lastUsedAt).slice(0, 10)}` : ""}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "quiet cx-btn-sm";
      remove.textContent = "Remove";
      remove.onclick = async () => {
        try {
          draw(await S.call("DELETE", `/api/me/passkeys/${encodeURIComponent(k.id)}`, undefined, ""));
          status.textContent = "Removed. Delete it from the device too, in its passwords or passkeys settings.";
        } catch (err) {
          status.textContent = err.message;
        }
      };
      li.append(text, remove);
      list.append(li);
    }
    if (!data.passkeys.length) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "No passkeys yet.";
      list.append(li);
    }
  };
  draw(await S.call("GET", "/api/me/passkeys", undefined, ""));
  document.getElementById("passkey-add").onclick = async () => {
    try {
      status.textContent = "Follow your device's prompt…";
      const { options, challengeId } = await S.call("POST", "/api/me/passkeys/options", {}, "");
      const response = await window.DeskPasskey.create(options);
      const ua = navigator.userAgent;
      const device = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : "This device";
      draw(await S.call("POST", "/api/me/passkeys", { challengeId, response, name: device }, ""));
      status.textContent = "Passkey added. Next time, choose Sign in with a passkey.";
    } catch (err) {
      status.textContent = err.fromServer ? err.message : window.DeskPasskey.explain(err);
    }
  };
}

/** Lock-screen notices: this device subscribes through the service worker. Web app only. */
async function paintPush() {
  const S = window.DeskShell;
  const web = window.FINANCE_DESK_CONFIG && (window.FINANCE_DESK_CONFIG.platform === "web" || !window.__TAURI__);
  if (!web || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const panel = document.getElementById("push-panel");
  const list = document.getElementById("push-list");
  const status = document.getElementById("push-status");
  const on = document.getElementById("push-on");
  const test = document.getElementById("push-test");
  let state = await S.call("GET", "/api/me/push", undefined, "");
  panel.hidden = false;
  if (!state.enabled) {
    on.disabled = true;
    status.textContent = "Not switched on for Centra yet: the administrator adds the notice keys on the server first.";
    return;
  }
  const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const reg = await navigator.serviceWorker.register("/sw.js");
  const draw = () => {
    list.replaceChildren();
    for (const d of state.devices) {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${d.device || "A device"} · since ${String(d.createdAt).slice(0, 10)}${d.lastOkAt ? ` · last notice ${String(d.lastOkAt).slice(0, 10)}` : ""}`;
      const off = document.createElement("button");
      off.type = "button";
      off.className = "quiet cx-btn-sm";
      off.textContent = "Turn off";
      off.onclick = async () => {
        state = await S.call("DELETE", "/api/me/push", { id: d.id }, "");
        const mine = await reg.pushManager.getSubscription();
        if (mine && !state.devices.length) await mine.unsubscribe().catch(() => undefined);
        draw();
      };
      li.append(text, off);
      list.append(li);
    }
    test.hidden = !state.devices.length;
  };
  draw();
  on.onclick = async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        status.textContent = "Notices are blocked for Centra in this browser. Allow them in the browser's site settings, then try again.";
        return;
      }
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(state.key) }));
      state = await S.call("POST", "/api/me/push", sub.toJSON(), "");
      draw();
      status.textContent = "On. Notices now reach this device's lock screen.";
    } catch (err) {
      status.textContent = err.message;
    }
  };
  test.onclick = async () => {
    await S.call("POST", "/api/me/push/test", {}, "");
    status.textContent = "Sent. It should appear in a few seconds.";
  };
}

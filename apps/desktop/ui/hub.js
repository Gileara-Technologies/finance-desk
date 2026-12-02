"use strict";

// Centra, the central dashboard: a tile for each module, what is waiting for you across them,
// and the pages every module shares.
const $h = (id) => document.getElementById(id);
const S = () => window.DeskShell;

// Where each module stands. A live module shows to the people who hold a role in it; one still
// being built shows to everyone, marked with the release it opens in.
const MODULE_STATE = {
  finance: { live: true },
  hr: { live: false, opens: "0.17", now: "The organisation, offices and reporting lines are ready on the Organisation page." },
  procurement: { live: false, opens: "0.18", now: "Purchase orders and suppliers work today inside Centra Finance." },
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function greeting(name) {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name.split(" ")[0]}` : part;
}

/** Whether the person holds a role in a module on any unit, and whether the current unit uses it. */
function access(key) {
  const units = S().units || [];
  const held = key === "finance" ? units.some((u) => u.role) : units.some((u) => u[key]);
  const cur = S().current;
  const on = !cur || !cur.modules || cur.modules[key] !== false;
  return { held, on };
}

function tile(key, waiting) {
  const m = S().MODULES[key];
  const state = MODULE_STATE[key];
  const { held, on } = access(key);
  if (state.live && !held) return null;
  const a = el(state.live && on ? "a" : "div", `hub-tile hub-${key}${state.live && on ? "" : " soon"}`);
  a.style.setProperty("--tile", m.accent);
  if (state.live && on) a.href = m.home;
  const img = el("img", "hub-tile-mark");
  img.src = m.mark;
  img.alt = "";
  const words = el("div", "hub-tile-words");
  const name = el("p", "hub-tile-name");
  name.append(el("span", "", "Centra "), el("strong", "", m.sub));
  words.append(name, el("p", "hub-tile-about", m.about));
  const foot = el("div", "hub-tile-foot");
  if (!state.live) {
    foot.append(el("span", "chip", `Opens in ${state.opens}`));
    words.append(el("p", "muted small", state.now));
  } else if (!on) {
    foot.append(el("span", "chip warn", `Switched off for ${S().current.name}`));
  } else {
    foot.append(el("span", waiting ? "chip warn" : "chip ok", waiting ? `${waiting} waiting for you` : "Nothing waiting"), el("span", "hub-tile-go", "Open →"));
  }
  a.append(img, words, foot);
  return a;
}

async function paint() {
  const me = S().me || {};
  $h("hub-greeting").textContent = greeting(me.name || S().name);
  $h("hub-date").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const tracker = await S().call("GET", "/api/tracker", undefined, "").catch(() => ({ items: [] }));
  const mine = (tracker.items || []).filter((i) => i.open && i.actionable);
  const tiles = $h("hub-modules");
  tiles.replaceChildren();
  for (const key of ["finance", "hr", "procurement"]) {
    const t = tile(key, key === "finance" ? mine.length : 0);
    if (t) tiles.append(t);
  }

  const list = $h("hub-waiting");
  list.replaceChildren();
  for (const i of mine.sort((a, b) => b.daysWaiting - a.daysWaiting).slice(0, 8)) {
    const li = el("li");
    const a = el("a", "hub-wait");
    a.href = i.link;
    const chip = el("span", "chip hub-chip", "Finance");
    chip.style.setProperty("--tile", S().MODULES.finance.accent);
    const text = el("span", "hub-wait-text");
    text.append(el("strong", "", `${i.number || "Draft"} · ${i.title}`), el("span", "muted small", `${i.nextStep} · ${i.unitName}${i.daysWaiting ? ` · ${i.daysWaiting} day${i.daysWaiting === 1 ? "" : "s"}` : ""}`));
    a.append(chip, text);
    li.append(a);
    list.append(li);
  }
  if (!mine.length) list.append(el("li", "muted", "Nothing is waiting for you. Well done."));
  if (mine.length > 8) list.append(el("li", "muted small", `And ${mine.length - 8} more on the Tracker.`));

  const links = $h("hub-links");
  links.replaceChildren();
  const shared = [
    ["org.html", "Organisation", "Companies, offices, reporting lines and approval chains"],
    ["profile.html", "Your profile", "Your details, signature, private details and stand-ins"],
    ["help.html", "Help", "Guides for each part of Centra"],
  ];
  if (S().isAdminAnywhere()) shared.splice(1, 0, ["people.html", "People and access", "Who can sign in, and their roles in each module"]);
  for (const [href, label, about] of shared) {
    const a = el("a", "hub-link");
    a.href = href;
    a.append(el("strong", "", label), el("span", "muted small", about));
    links.append(a);
  }
  const box = $h("hub-me");
  box.replaceChildren();
  if (me.lineManager) box.append(el("p", "muted small", `You report to ${me.lineManager.name || me.lineManager.email}.`));
  if (me.reportsCount) box.append(el("p", "muted small", `${me.reportsCount} ${me.reportsCount === 1 ? "person reports" : "people report"} to you.`));
}

window.startDesk = async () => {
  const unit = await S().load();
  if (!unit && !(S().units || []).length) return;
  await paint();
  addEventListener("centra:changed", () => paint().catch(() => undefined));
};

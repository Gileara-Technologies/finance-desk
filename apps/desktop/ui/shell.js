// Shared by every page: the unit the person is working in, the unit switcher, the page
// navigation, role checks, unit images, and where PDFs are saved.
(function () {
  const RANK = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };
  const KEY = "financeDesk.unit";
  const byId = (id) => document.getElementById(id);
  const imageCache = new Map();

  const shell = {
    units: [],
    email: "",
    current: null,
    rates: null,

    unitId() {
      return shell.current ? shell.current.id : "";
    },

    role() {
      return shell.current ? shell.current.role : null;
    },

    atLeast(role, unit = shell.current) {
      return Boolean(unit && unit.role) && RANK[unit.role] >= RANK[role];
    },

    isAdminAnywhere() {
      return shell.units.some((u) => u.role === "admin");
    },

    /** GET/POST against the server with the session and the current unit. */
    async call(method, path, body, unitId = shell.unitId()) {
      let res;
      try {
        res = await fetch(window.DeskAuth.server + path, {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${window.DeskAuth.token()}`,
            ...(unitId ? { "X-Unit": unitId } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw new Error("Can't reach the server. Check the internet connection and try again.");
      }
      if (res.status === 401) {
        window.DeskAuth.expired();
        throw new Error("Your session has ended. Sign in again.");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Centra could not do that.");
      return data;
    },

    /** Load the units this person can see and pick the one to work in. */
    async load() {
      const me = await shell.call("GET", "/api/me", undefined, "");
      shell.units = me.units || [];
      shell.email = me.email || "";
      const saved = localStorage.getItem(KEY);
      shell.current =
        shell.units.find((u) => u.id === saved) ||
        shell.units.find((u) => u.kind === "component" && RANK[u.role] >= RANK.staff) ||
        shell.units.find((u) => u.kind !== "holding") ||
        shell.units[0] ||
        null;
      if (shell.current) localStorage.setItem(KEY, shell.current.id);
      await shell.loadRates();
      shell.render(me.email);
      return shell.current;
    },

    boot(message) {
      let screen = document.getElementById("fd-boot");
      if (!screen) {
        screen = document.createElement("div");
        screen.id = "fd-boot";
        screen.setAttribute("role", "status");
        screen.setAttribute("aria-live", "polite");
        screen.innerHTML = '<img src="logo.png" alt=""><p id="fd-boot-text"></p><div class="fd-boot-actions" id="fd-boot-actions"></div>';
        document.body.append(screen);
      }
      screen.hidden = false;
      const text = document.getElementById("fd-boot-text");
      if (text) text.textContent = message || "";
      return screen;
    },

    /** Once per version: show the changelog lines, then remember that this version was seen. */
    async notesIfNew() {
      const version = window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version;
      if (!version || localStorage.getItem("centra.seenVersion") === version) return;
      let notes = [];
      try {
        notes = await fetch("changelog.json").then((res) => res.json());
      } catch {
        return;
      }
      const current = notes.find((note) => note.version === version) || notes[0];
      if (!current) return;
      shell.boot(current.items.map((item) => item.text).join(" "));
      const actions = document.getElementById("fd-boot-actions");
      actions.replaceChildren();
      await new Promise((resolve) => {
        const stay = document.createElement("button");
        stay.type = "button";
        stay.className = "fd-btn";
        stay.textContent = "Continue";
        stay.onclick = () => {
          localStorage.setItem("centra.seenVersion", version);
          resolve();
        };
        const open = document.createElement("a");
        open.className = "fd-btn quiet";
        open.href = "changes.html";
        open.textContent = "What's new";
        open.onclick = () => localStorage.setItem("centra.seenVersion", version);
        actions.append(stay, open);
      });
    },

    hideBoot() {
      const screen = document.getElementById("fd-boot");
      if (screen) screen.hidden = true;
    },

    /** Ask the release feed. Returns the result instead of hiding a failure. */
    async checkForUpdate() {
      if (!window.__TAURI__) return { skipped: true };
      try {
        return await window.__TAURI__.core.invoke("check_update");
      } catch (err) {
        return { error: String(err && err.message ? err.message : err) };
      }
    },

    /** Show an available update or a failed check on the loading screen. Resolves when the person continues. */
    offerUpdate(info) {
      shell.boot(info.available
        ? `Centra ${info.available} is available. You have ${info.current}.`
        : info.error || "Could not check for updates.");
      const actions = document.getElementById("fd-boot-actions");
      actions.replaceChildren();
      return new Promise((resolve) => {
        const later = document.createElement("button");
        later.type = "button";
        later.className = "fd-btn quiet";
        later.textContent = info.available ? "Not now" : "Continue";
        later.onclick = () => resolve();
        actions.append(later);
        if (!info.available) return;
        const install = document.createElement("button");
        install.type = "button";
        install.className = "fd-btn";
        install.textContent = "Install and restart";
        install.onclick = async () => {
          install.disabled = true;
          later.disabled = true;
          shell.boot(`Downloading Centra ${info.available}. Windows may ask to allow the installer.`);
          try {
            await window.__TAURI__.core.invoke("install_update");
          } catch (err) {
            shell.boot(String(err && err.message ? err.message : err));
            later.disabled = false;
          }
        };
        actions.prepend(install);
      });
    },

    depth(unit) {
      let d = 0;
      let cur = unit;
      while (cur && cur.parentId) {
        cur = shell.units.find((u) => u.id === cur.parentId);
        d += 1;
        if (d > 8) break;
      }
      return d;
    },

    /** Units in tree order (parents before children). */
    ordered() {
      const out = [];
      const ids = new Set(shell.units.map((u) => u.id));
      const roots = shell.units.filter((u) => !u.parentId || !ids.has(u.parentId));
      const walk = (u) => {
        out.push(u);
        shell.units.filter((c) => c.parentId === u.id).forEach(walk);
      };
      roots.forEach(walk);
      return out;
    },

    brandOf(unit = shell.current) {
      const known = {
        afh: ["#0B3457", "#27E0D8", "#0B3457"],
        gileara: ["#0B3457", "#2198B0", "#0B3457"],
        "gileara-marketing": ["#2369B1", "#269BE5", "#0B335A"],
        "gileara-technologies": ["#075766", "#27E0D8", "#075766"],
      };
      const colors = (unit && known[unit.id]) || ["#0B3457", "#2198B0", "#0B3457"];
      return { primary: colors[0], accent: colors[1], ink: colors[2] };
    },

    applyBrand() {
      const brand = shell.brandOf();
      const root = document.documentElement;
      root.style.setProperty("--brand", brand.primary);
      root.style.setProperty("--brand-accent", brand.accent);
      root.style.setProperty("--brand-ink", brand.ink);
      root.style.setProperty("--navy", brand.ink);
      root.style.setProperty("--teal", brand.accent);
      root.style.setProperty("--dark-teal", brand.primary);
      const unit = shell.current;
      if (!unit) return;
      const label = unit.path && unit.path.length ? unit.path.join(" · ") : unit.name;
      document.body.dataset.scope = unit.kind === "holding" ? "holding" : "entity";
      document.querySelectorAll(".paper-logo, .empty-logo").forEach((img) => {
        img.alt = unit.name;
      });
      const eyebrow = byId("unit-eyebrow");
      if (eyebrow) eyebrow.textContent = label;
      const caption = byId("paper-brand");
      if (caption) caption.textContent = label;
      shell.image("logo").then((bytes) => {
        const src = bytes ? URL.createObjectURL(new Blob([bytes])) : "";
        if (!src) return;
        document.querySelectorAll(".paper-logo, .empty-logo").forEach((img) => { img.src = src; });
      });
      document.querySelectorAll(".topbar > .brand img, .fd-topbar .brand img, #unit-icon").forEach((img) => {
        img.src = "icon.png";
        img.alt = "";
      });
    },

    /** Ask which part of the group this request belongs to. Returns the unit id, or null if cancelled. */
    pickPart() {
      const groups = [
        ["holding", "Holdings"],
        ["subsidiary", "Subsidiaries"],
        ["component", "Components"],
      ];
      return new Promise((resolve) => {
        const dialog = document.createElement("dialog");
        dialog.className = "part-dialog";
        dialog.setAttribute("aria-labelledby", "part-title");
        const title = document.createElement("h2");
        title.id = "part-title";
        title.textContent = "Which part is this for?";
        const lead = document.createElement("p");
        lead.textContent = "The request and its form use that part's name and design. A Marketing request is not a Technologies form.";
        dialog.append(title, lead);
        let chosen = "";
        for (const [kind, heading] of groups) {
          const units = shell.ordered().filter((u) => u.kind === kind);
          if (!units.length) continue;
          const h = document.createElement("h3");
          h.textContent = heading;
          dialog.append(h);
          const list = document.createElement("div");
          list.className = "part-list";
          for (const unit of units) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "part-choice";
            button.textContent = `${unit.name} · ${unit.prefix}`;
            button.setAttribute("aria-pressed", "false");
            button.onclick = () => {
              chosen = unit.id;
              list.parentElement.querySelectorAll(".part-choice").forEach((el) => el.setAttribute("aria-pressed", "false"));
              dialog.querySelectorAll(".part-choice").forEach((el) => el.setAttribute("aria-pressed", el === button ? "true" : "false"));
              go.disabled = false;
            };
            list.append(button);
          }
          dialog.append(list);
        }
        const actions = document.createElement("div");
        actions.className = "part-actions";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "fd-btn quiet";
        cancel.textContent = "Cancel";
        const go = document.createElement("button");
        go.type = "button";
        go.className = "fd-btn";
        go.textContent = "Use this part";
        go.disabled = true;
        cancel.onclick = () => { dialog.close(); resolve(null); };
        go.onclick = () => { dialog.close(); resolve(chosen || null); };
        actions.append(cancel, go);
        dialog.append(actions);
        document.body.append(dialog);
        dialog.showModal();
        dialog.addEventListener("close", () => dialog.remove(), { once: true });
      });
    },

    render(email) {
      const select = byId("unit-switch");
      if (select) {
        select.replaceChildren();
        const minDepth = Math.min(...shell.units.map((u) => shell.depth(u)));
        for (const u of shell.ordered()) {
          const option = document.createElement("option");
          option.value = u.id;
          option.textContent = `${"\u2003".repeat(Math.max(0, shell.depth(u) - minDepth))}${u.name} (${u.prefix})`;
          option.selected = shell.current && u.id === shell.current.id;
          select.append(option);
        }
        select.disabled = shell.units.length < 2;
        select.onchange = () => {
          localStorage.setItem(KEY, select.value);
          location.reload();
        };
      }
      const who = byId("signed-in-as");
      if (who && email) who.textContent = shell.current ? `${email} · ${shell.current.role}` : email;
      const page = document.body.dataset.page;
      document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === page));
      const noUnits = byId("no-units");
      if (noUnits) noUnits.hidden = Boolean(shell.current);
      shell.applyBrand();
      shell.dock();
      shell.mountCurrency();
    },

    async loadRates() {
      try {
        shell.rates = await shell.call("GET", "/api/rates", undefined, "");
      } catch {
        shell.rates = null;
      }
      return shell.rates;
    },

    currency() {
      const saved = localStorage.getItem("centra.currency") || "GHS";
      return shell.rates && shell.rates.rates && shell.rates.rates[saved] ? saved : "GHS";
    },

    /** Display only. Stored invoices and requests stay in cedis. */
    money(ghs) {
      const code = shell.currency();
      const rate = code === "GHS" ? 1 : Number(shell.rates.rates[code]);
      const shown = (Number(ghs || 0) * rate).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return `${code} ${shown}`;
    },

    mountCurrency() {
      const actions = document.querySelector(".topbar-actions, .fd-topbar");
      if (!actions || document.getElementById("currency-switch")) return;
      const label = document.createElement("label");
      label.className = "unit-switch";
      label.id = "currency-switch";
      label.append(document.createTextNode("Show as "));
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Display currency");
      for (const code of ["GHS", "USD", "EUR", "GBP"]) {
        const option = document.createElement("option");
        option.value = code;
        option.textContent = code;
        option.selected = code === shell.currency();
        select.append(option);
      }
      select.onchange = () => {
        localStorage.setItem("centra.currency", select.value);
        location.reload();
      };
      label.append(select);
      actions.append(label);
      if (shell.currency() !== "GHS" && shell.rates) {
        const note = document.createElement("p");
        note.className = "fx-note";
        note.textContent = `${shell.rates.source}, ${shell.rates.date}. Figures on screen only. Invoices and requests stay in cedis.`;
        const sections = document.getElementById("cfs-sections");
        if (sections) sections.after(note);
      }
    },

    dock() {
      const sections = [
        ["dashboard.html", "home", "Home"],
        ["tracker.html", "tracker", "Tracker"],
        ["request.html", "request", "Request"],
        ["index.html", "invoices", "Invoices"],
        ["expenditure.html", "expenditure", "Expenditure"],
        ["insights.html", "insights", "Insights"],
        ["budget.html", "budget", "Budget"],
        ["group.html", "group", "Group"],
        ["profile.html", "profile", "Profile"],
        ["settings.html", "settings", "Settings"],
        ["changes.html", "changes", "What's new"],
      ];
      const page = document.body.dataset.page || "home";
      let bar = document.getElementById("cfs-sections");
      if (!bar) {
        bar = document.createElement("nav");
        bar.id = "cfs-sections";
        bar.setAttribute("aria-label", "Sections");
      }
      const header = document.querySelector(".fd-topbar, .topbar");
      if (header) header.after(bar);
      else document.body.append(bar);
      bar.replaceChildren();
      for (const [href, id, label] of sections) {
        const tab = document.createElement("a");
        tab.href = href;
        tab.className = id === page ? "on" : "";
        tab.textContent = label;
        if (id === page) tab.setAttribute("aria-current", "page");
        bar.append(tab);
      }
    },

    /** The unit's image (icon or logo), inherited from above if it has none; bundled fallback. */
    async image(name, unitId = shell.unitId()) {
      const key = `${unitId}:${name}`;
      if (imageCache.has(key)) return imageCache.get(key);
      let bytes = null;
      try {
        const res = await fetch(`${window.DeskAuth.server}/api/units/${encodeURIComponent(unitId)}/assets/${name}`, {
          headers: { Authorization: `Bearer ${window.DeskAuth.token()}` },
        });
        if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        bytes = null;
      }
      if (!bytes && name === "icon") {
        const res = await fetch("icon.png");
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      imageCache.set(key, bytes);
      return bytes;
    },

    /** Documents\FinanceDesk\<Subsidiary>\<Unit>\<kind>: the chain below the holding company. */
    folder(kind, unit = shell.current) {
      const path = unit && unit.path && unit.path.length ? unit.path : [unit ? unit.name : "Unassigned"];
      const below = path.length > 1 ? path.slice(1) : path; // drop the holding company
      // The desktop shell refuses folder names over 60 characters.
      const clean = below.map((n) => n.replace(/[^\p{L}\p{N} &\-_,'()]/gu, "").slice(0, 60).trim() || "Unit");
      return [...clean.slice(-3), kind];
    },  };

  window.DeskShell = shell;
})();

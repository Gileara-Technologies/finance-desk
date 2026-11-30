// Shared by every page: the app frame (sidebar, top bar, one scrolling content area), the
// unit the person is working in, role checks, unit images, dialogs, and where PDFs are saved.
//
// Each page's HTML keeps its own content. On load the shell lifts the page's old header
// controls (unit picker, sign out, page actions) into the frame and moves everything else
// into the content area, so every page has the same frame and nothing spills outside the window.
(function () {
  const RANK = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };
  const KEY = "financeDesk.unit";
  const COLLAPSED_KEY = "centra.sidebarCollapsed";
  const RATES_WAIT_MS = 2500;
  const byId = (id) => document.getElementById(id);
  const imageCache = new Map();

  const ICONS = {
    home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    tracker: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
    request: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9 14h6",
    invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h4",
    expenditure: "M3 7a2 2 0 0 1 2-2h14v4M3 7v10a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1-2-2zM17 14h.01",
    insights: "M4 20V10M10 20V4M16 20v-7M22 20H2",
    budget: "M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z",
    group: "M4 21V7l8-4 8 4v14M9 21v-5h6v5M8 10h.01M12 10h.01M16 10h.01M8 13h.01M12 13h.01M16 13h.01",
    profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
    settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    changes: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z",
    bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10.3 21a1.9 1.9 0 0 0 3.4 0",
    collapse: "M15 6l-6 6 6 6",
    signout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  };

  const SECTIONS = [
    ["Overview", [
      ["dashboard.html", "home", "Home"],
      ["tracker.html", "tracker", "Tracker"],
      ["insights.html", "insights", "Insights"],
      ["group.html", "group", "Group"],
    ]],
    ["Work", [
      ["request.html", "request", "Requests"],
      ["index.html", "invoices", "Invoices"],
      ["expenditure.html", "expenditure", "Expenditure"],
      ["budget.html", "budget", "Budget"],
    ]],
    ["Account", [
      ["profile.html", "profile", "Profile"],
      ["settings.html", "settings", "Settings"],
    ]],
  ];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "cx-icon");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", ICONS[name] || ICONS.home);
    svg.append(path);
    return svg;
  }

  function store(fn) {
    try {
      return fn(localStorage);
    } catch {
      return null;
    }
  }

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
  }

  let modalChain = Promise.resolve();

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

    /**
     * Load the units this person can see and pick the one to work in. Exchange rates load
     * alongside; if they are slow the page opens in cedis rather than waiting.
     */
    async load() {
      const [me] = await Promise.all([
        shell.call("GET", "/api/me", undefined, ""),
        withTimeout(shell.loadRates(), RATES_WAIT_MS),
      ]);
      shell.units = me.units || [];
      shell.email = me.email || "";
      const saved = store((s) => s.getItem(KEY));
      shell.current =
        shell.units.find((u) => u.id === saved) ||
        shell.units.find((u) => u.kind === "component" && RANK[u.role] >= RANK.staff) ||
        shell.units.find((u) => u.kind !== "holding") ||
        shell.units[0] ||
        null;
      if (shell.current) store((s) => s.setItem(KEY, shell.current.id));
      shell.render(me.email);
      return shell.current;
    },

    boot(message) {
      let screen = byId("fd-boot");
      if (!screen) {
        screen = el("div");
        screen.id = "fd-boot";
        screen.setAttribute("role", "status");
        screen.setAttribute("aria-live", "polite");
        const logo = el("img");
        logo.src = "logo.png";
        logo.alt = "";
        const text = el("p");
        text.id = "fd-boot-text";
        const bar = el("div", "fd-boot-bar");
        const actions = el("div", "fd-boot-actions");
        actions.id = "fd-boot-actions";
        screen.append(logo, bar, text, actions);
        document.body.append(screen);
      }
      screen.hidden = false;
      const text = byId("fd-boot-text");
      if (text) text.textContent = message || "";
      return screen;
    },

    hideBoot() {
      const screen = byId("fd-boot");
      if (screen) screen.hidden = true;
    },

    /** Run dialogs one after another, so an update offer never lands on top of What's new. */
    queueModal(open) {
      modalChain = modalChain.then(() => open()).catch(() => undefined);
      return modalChain;
    },

    /** A short message at the bottom of the window that goes away by itself. */
    toast(message, tone = "info") {
      let host = byId("cx-toasts");
      if (!host) {
        host = el("div", "cx-toasts");
        host.id = "cx-toasts";
        host.setAttribute("role", "status");
        host.setAttribute("aria-live", "polite");
        document.body.append(host);
      }
      const note = el("p", `cx-toast ${tone}`, message);
      host.append(note);
      setTimeout(() => note.remove(), 8000);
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

    /** Offer an available update in a dialog, with what it changes. Resolves when it closes. */
    offerUpdate(info) {
      return shell.queueModal(() => new Promise((resolve) => {
        const dialog = el("dialog", "cx-dialog cx-update");
        dialog.setAttribute("aria-labelledby", "cx-update-title");
        const title = el("h2", "", `Centra ${info.available} is ready to install`);
        title.id = "cx-update-title";
        const lead = el("p", "cx-muted", `You have ${info.current}. Installing closes Centra and opens the new version. Your work is saved on the server.`);
        const notes = el("div", "cx-update-notes");
        // The release notes end with a Download section for the website; the app stops before it.
        for (const line of String(info.notes || "").split("\n")) {
          if (/^#+\s*(download|install)/i.test(line)) break;
          const text = line.replace(/^#+\s*/, "").replace(/^[-*]\s+/, "").trim();
          if (!text) continue;
          notes.append(el(/^#/.test(line) ? "h3" : "p", "", text));
        }
        const status = el("p", "cx-status-line");
        const actions = el("div", "cx-dialog-actions");
        const later = el("button", "cx-btn cx-btn-secondary", "Later");
        later.type = "button";
        later.onclick = () => dialog.close();
        const install = el("button", "cx-btn cx-btn-primary", "Install and restart");
        install.type = "button";
        install.onclick = async () => {
          install.disabled = true;
          later.disabled = true;
          status.textContent = `Downloading Centra ${info.available}. Your system may ask you to allow the installer.`;
          try {
            await window.__TAURI__.core.invoke("install_update");
          } catch (err) {
            status.textContent = String(err && err.message ? err.message : err);
            later.disabled = false;
            install.disabled = false;
          }
        };
        actions.append(later, install);
        dialog.append(title, lead);
        if (notes.children.length) dialog.append(notes);
        dialog.append(status, actions);
        dialog.addEventListener("close", () => { dialog.remove(); resolve(); }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
        install.focus();
      }));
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
    },

    /** Ask which part of the group this request belongs to. Returns the unit id, or null if cancelled. */
    pickPart() {
      const groups = [
        ["holding", "Holdings"],
        ["subsidiary", "Subsidiaries"],
        ["component", "Components"],
      ];
      return new Promise((resolve) => {
        const dialog = el("dialog", "part-dialog cx-dialog");
        dialog.setAttribute("aria-labelledby", "part-title");
        const title = el("h2", "", "Which part is this for?");
        title.id = "part-title";
        const lead = el("p", "cx-muted", "The request and its form use that part's name and design. A Marketing request is not a Technologies form.");
        dialog.append(title, lead);
        let chosen = "";
        const go = el("button", "cx-btn cx-btn-primary", "Use this part");
        go.type = "button";
        go.disabled = true;
        for (const [kind, heading] of groups) {
          const units = shell.ordered().filter((u) => u.kind === kind);
          if (!units.length) continue;
          dialog.append(el("h3", "", heading));
          const list = el("div", "part-list");
          for (const unit of units) {
            const button = el("button", "part-choice", `${unit.name} · ${unit.prefix}`);
            button.type = "button";
            button.setAttribute("aria-pressed", "false");
            button.onclick = () => {
              chosen = unit.id;
              dialog.querySelectorAll(".part-choice").forEach((b) => b.setAttribute("aria-pressed", b === button ? "true" : "false"));
              go.disabled = false;
            };
            list.append(button);
          }
          dialog.append(list);
        }
        const actions = el("div", "part-actions cx-dialog-actions");
        const cancel = el("button", "cx-btn cx-btn-secondary", "Cancel");
        cancel.type = "button";
        cancel.onclick = () => { dialog.close(); resolve(null); };
        go.onclick = () => { dialog.close(); resolve(chosen || null); };
        actions.append(cancel, go);
        dialog.append(actions);
        document.body.append(dialog);
        dialog.showModal();
        dialog.addEventListener("close", () => dialog.remove(), { once: true });
      });
    },

    /** The page's own name, from the section list. */
    pageLabel() {
      const page = document.body.dataset.page || "home";
      if (page === "changes") return "What's new";
      for (const [, items] of SECTIONS) for (const [, id, label] of items) if (id === page) return label;
      return "Centra";
    },

    /**
     * Build the frame once: sidebar | (top bar / content). The page's old header is removed
     * after its controls are moved, so their ids and event handlers keep working.
     */
    mountLayout() {
      const app = byId("app");
      if (!app || app.dataset.cx) return;
      app.dataset.cx = "1";
      document.body.classList.add("cx");
      if (store((s) => s.getItem(COLLAPSED_KEY)) === "1") document.body.classList.add("cx-collapsed");
      const page = document.body.dataset.page || "home";

      const oldHeaders = [...app.children].filter((n) => n.matches("header.topbar, header.fd-topbar"));
      let unitSelect = byId("unit-switch");
      if (!unitSelect) {
        unitSelect = el("select");
        unitSelect.id = "unit-switch";
      }
      unitSelect.setAttribute("aria-label", "Unit you are working in");
      let signOut = byId("sign-out");
      if (!signOut) {
        signOut = el("button");
        signOut.type = "button";
        signOut.id = "sign-out";
      }
      const pageActions = [byId("open-settings")].filter(Boolean);

      // Sidebar
      const side = el("aside", "cx-side");
      side.setAttribute("aria-label", "Centra");
      const brand = el("a", "cx-brand");
      brand.href = "dashboard.html";
      const mark = el("img");
      mark.src = "icon.png";
      mark.alt = "";
      const words = el("span", "cx-brand-words");
      words.append(el("span", "cx-brand-name", "Centra"), el("span", "cx-brand-sub", "Holdings Finance"));
      brand.append(mark, words);
      const collapse = el("button", "cx-collapse");
      collapse.type = "button";
      collapse.title = "Collapse the sidebar";
      collapse.setAttribute("aria-label", "Collapse the sidebar");
      collapse.append(icon("collapse"));
      collapse.onclick = () => {
        const on = document.body.classList.toggle("cx-collapsed");
        store((s) => s.setItem(COLLAPSED_KEY, on ? "1" : "0"));
      };
      const brandRow = el("div", "cx-brand-row");
      brandRow.append(brand, collapse);

      const unitBox = el("label", "cx-unit");
      unitBox.append(el("span", "cx-unit-label", "Working in"), unitSelect);

      const nav = el("nav", "cx-nav");
      nav.setAttribute("aria-label", "Sections");
      for (const [heading, items] of SECTIONS) {
        nav.append(el("p", "cx-nav-heading", heading));
        for (const [href, id, label] of items) {
          const link = el("a", id === page ? "cx-nav-link on" : "cx-nav-link");
          link.href = href;
          link.title = label;
          if (id === page) link.setAttribute("aria-current", "page");
          link.append(icon(id), el("span", "cx-nav-text", label));
          nav.append(link);
        }
      }
      const foot = el("div", "cx-side-foot");
      const news = el("a", page === "changes" ? "cx-nav-link on" : "cx-nav-link");
      news.href = "changes.html";
      news.title = "What's new";
      news.append(icon("changes"), el("span", "cx-nav-text", "What's new"));
      const version = window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version;
      foot.append(news, el("p", "cx-version", version ? `Version ${version}` : ""));
      side.append(brandRow, unitBox, nav, foot);

      // Top bar
      const top = el("header", "cx-top");
      const titles = el("div", "cx-top-titles");
      const crumbs = el("p", "cx-crumbs");
      crumbs.id = "cx-crumbs";
      titles.append(crumbs, el("h1", "cx-page-title", shell.pageLabel()));
      const actions = el("div", "cx-top-actions");
      actions.id = "cx-actions";
      // A second unit picker, shown in the top bar only while the sidebar is collapsed.
      const topUnit = el("label", "cx-top-unit");
      const topSelect = el("select");
      topSelect.id = "unit-switch-top";
      topSelect.setAttribute("aria-label", "Unit you are working in");
      topUnit.append(topSelect);
      actions.append(topUnit);
      for (const button of pageActions) {
        button.className = "cx-btn cx-btn-secondary cx-btn-sm";
        actions.append(button);
      }
      const newsButton = el("a", "cx-icon-btn");
      newsButton.id = "cx-news-button";
      newsButton.href = "changes.html";
      newsButton.title = "What's new";
      newsButton.setAttribute("aria-label", "What's new");
      newsButton.append(icon("bell"), el("span", "cx-dot"));
      const user = el("details", "cx-user");
      const summary = el("summary", "cx-user-chip");
      summary.append(el("span", "cx-avatar"), el("span", "cx-user-text"));
      const menu = el("div", "cx-user-menu");
      menu.append(el("p", "cx-user-email"), el("p", "cx-user-role"));
      signOut.className = "cx-menu-item";
      signOut.replaceChildren(icon("signout"), document.createTextNode("Sign out"));
      menu.append(signOut);
      user.append(summary, menu);
      document.addEventListener("click", (event) => {
        if (user.open && !user.contains(event.target)) user.open = false;
      });
      actions.append(newsButton, user);
      top.append(titles, actions);

      // Content: everything the page brought, minus its old header.
      const main = el("div", "cx-main");
      const content = el("div", "cx-content");
      content.id = "cx-content";
      // Old headers are kept out of sight, not deleted: page scripts still write to elements
      // in them (brand line, signed-in text), and a missing element would stop the page.
      const parked = el("div", "cx-parked");
      parked.hidden = true;
      oldHeaders.forEach((h) => parked.append(h));
      while (app.firstChild) content.append(app.firstChild);
      content.append(parked);
      if (content.querySelector(":scope > .workspace")) document.body.dataset.layout = "split";
      main.append(top, content);
      app.append(side, main);
    },

    render(email) {
      shell.mountLayout();
      for (const select of document.querySelectorAll("#unit-switch, #unit-switch-top")) {
        select.replaceChildren();
        const minDepth = Math.min(...shell.units.map((u) => shell.depth(u)));
        for (const u of shell.ordered()) {
          const option = el("option", "", `${" ".repeat(Math.max(0, shell.depth(u) - minDepth))}${u.name} (${u.prefix})`);
          option.value = u.id;
          option.selected = Boolean(shell.current && u.id === shell.current.id);
          select.append(option);
        }
        select.disabled = shell.units.length < 2;
        select.onchange = () => {
          store((s) => s.setItem(KEY, select.value));
          location.reload();
        };
      }
      const unit = shell.current;
      const crumbs = byId("cx-crumbs");
      if (crumbs) crumbs.textContent = unit ? (unit.path && unit.path.length ? unit.path.join("  /  ") : unit.name) : "";
      const shown = email || shell.email;
      const initials = String(shown || "?").split("@")[0].split(/[._-]/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";
      document.querySelectorAll(".cx-avatar").forEach((n) => { n.textContent = initials; });
      document.querySelectorAll(".cx-user-text").forEach((n) => { n.textContent = unit ? unit.role : ""; });
      document.querySelectorAll(".cx-user-email").forEach((n) => { n.textContent = shown || ""; });
      document.querySelectorAll(".cx-user-role").forEach((n) => { n.textContent = unit ? `${unit.role} · ${unit.name}` : "No unit"; });
      const who = byId("signed-in-as");
      if (who && shown) who.textContent = unit ? `${shown} · ${unit.role}` : shown;
      const noUnits = byId("no-units");
      if (noUnits) noUnits.hidden = Boolean(unit);
      shell.applyBrand();
      shell.mountCurrency();
      if (window.DeskNews) window.DeskNews.paintBadge(shown);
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
      const saved = store((s) => s.getItem("centra.currency")) || "GHS";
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
      const actions = byId("cx-actions");
      if (!actions || byId("currency-switch")) return;
      const label = el("label", "cx-currency");
      label.id = "currency-switch";
      label.title = "Show figures in another currency. Invoices and requests stay in cedis.";
      const select = el("select");
      select.setAttribute("aria-label", "Show figures in");
      for (const code of ["GHS", "USD", "EUR", "GBP"]) {
        const option = el("option", "", code);
        option.value = code;
        option.selected = code === shell.currency();
        select.append(option);
      }
      select.onchange = () => {
        store((s) => s.setItem("centra.currency", select.value));
        location.reload();
      };
      label.append(select);
      actions.prepend(label);
      if (shell.currency() !== "GHS" && shell.rates) {
        const note = el("p", "fx-note", `Shown in ${shell.currency()} at the ${shell.rates.source}, ${shell.rates.date}. On screen only; invoices and requests stay in cedis.`);
        const content = byId("cx-content");
        if (content) content.prepend(note);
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
      return window.DeskLogic.folderPath(path, kind);
    },
  };

  window.DeskShell = shell;
})();

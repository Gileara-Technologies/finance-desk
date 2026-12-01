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
    people: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
    menu: "M4 6h16M4 12h16M4 18h16",
    chevrons: "M7 9l5-5 5 5M7 15l5 5 5-5",
    check: "M5 12l5 5L20 7",
    search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
    download: "M12 4v11M7 10l5 5 5-5M5 20h14",
    holding: "M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6",
    subsidiary: "M4 21V9l8-6 8 6v12M9 21v-5h6v5",
    component: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
    suppliers: "M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
    bank: "M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18",
    tax: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 14l6-6M9.5 8.5h.01M14.5 13.5h.01",
    statements: "M7 3h10l4 4v14H7zM17 3v4h4M10 12h8M10 16h8M3 7v14h4",
    books: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21a2 2 0 0 1 2-2h13v2M8 7h7M8 11h7",
    quotes: "M7 3h10l4 4v14H3V3zM8 10h8M8 14h8M8 18h5M12 3v4",
    orders: "M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.3a1 1 0 0 0 1-.8L21 8H6.2M10 20h.01M17 20h.01",
    petty: "M3 7h18v12H3zM3 11h18M7 15h3M16 4l2 3M8 4 6 7",
    payroll: "M16 11a4 4 0 1 0-8 0M4 21a8 8 0 0 1 16 0M12 7V3M9 5h6",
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
      ["quotes.html", "quotes", "Quotes"],
      ["index.html", "invoices", "Invoices"],
      ["orders.html", "orders", "Purchase orders"],
      ["expenditure.html", "expenditure", "Expenditure"],
      ["budget.html", "budget", "Budget"],
    ]],
    ["Finance", [
      ["statements.html", "statements", "Client statements"],
      ["payables.html", "suppliers", "Suppliers"],
      ["bank.html", "bank", "Bank", "finance"],
      ["petty.html", "petty", "Petty cash"],
      ["payroll.html", "payroll", "Payroll", "finance"],
      ["tax.html", "tax", "Tax", "finance"],
      ["books.html", "books", "Books", "finance"],
    ]],
    ["Account", [
      ["profile.html", "profile", "Profile"],
      ["people.html", "people", "People", "admin"],
      ["settings.html", "settings", "Settings"],
    ]],
  ];
  const KIND_LABEL = { holding: "Holding company", subsidiary: "Subsidiary", component: "Component" };
  const ROLE_LABEL = { viewer: "Viewer", staff: "Staff", approver: "Approver", finance: "Finance", admin: "Admin" };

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
    /** The person's display name and job title (their role in the company). */
    name: "",
    title: "",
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
            ...window.DeskAuth.headers(),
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
      shell.name = me.name || "";
      shell.title = me.title || "";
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

      // The unit picker: a button showing where you are working, opening a searchable list.
      // The plain select stays in the page (hidden) for anything that still reads it.
      const unitBox = el("div", "cx-unit");
      unitBox.append(el("span", "cx-unit-label", "Working in"), shell.unitButton("cx-unit-btn"));
      unitSelect.hidden = true;
      unitBox.append(unitSelect);

      const nav = el("nav", "cx-nav");
      nav.setAttribute("aria-label", "Sections");
      for (const [heading, items] of SECTIONS) {
        const visible = items.filter(([, , , only]) => !only || (only === "admin" && shell.isAdminAnywhere()) || (only === "finance" && shell.atLeast("finance")));
        if (!visible.length) continue;
        nav.append(el("p", "cx-nav-heading", heading));
        for (const [href, id, label] of visible) {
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
      // A compact unit picker, shown in the top bar only while the sidebar is collapsed.
      const topUnit = el("div", "cx-top-unit");
      topUnit.append(shell.unitButton("cx-unit-btn compact"));
      actions.append(topUnit);
      for (const button of pageActions) {
        button.className = "cx-btn cx-btn-secondary cx-btn-sm";
        actions.append(button);
      }
      const newsButton = el("a", "cx-icon-btn");
      newsButton.id = "cx-news-button";
      newsButton.href = "changes.html";
      newsButton.title = "What's new in Centra";
      newsButton.setAttribute("aria-label", "What's new");
      newsButton.append(icon("changes"), el("span", "cx-dot"));

      // Notifications: things that need you, with a count.
      const inbox = el("div", "cx-inbox");
      const inboxButton = el("button", "cx-icon-btn");
      inboxButton.type = "button";
      inboxButton.id = "cx-inbox-button";
      inboxButton.title = "Notifications";
      inboxButton.setAttribute("aria-label", "Notifications");
      inboxButton.setAttribute("aria-haspopup", "dialog");
      inboxButton.setAttribute("aria-expanded", "false");
      inboxButton.append(icon("bell"), el("span", "cx-count"));
      const inboxPanel = el("div", "cx-pop cx-inbox-panel");
      inboxPanel.hidden = true;
      inboxPanel.setAttribute("role", "dialog");
      inboxPanel.setAttribute("aria-label", "Notifications");
      inboxButton.onclick = () => (inboxPanel.hidden ? shell.openInbox() : shell.closeInbox());
      inbox.append(inboxButton, inboxPanel);

      // The account menu: who you are, your job title, your roles here.
      const user = el("details", "cx-user");
      const summary = el("summary", "cx-user-chip");
      const chipText = el("span", "cx-user-text");
      chipText.append(el("span", "cx-user-name"), el("span", "cx-user-job"));
      summary.append(el("span", "cx-avatar"), chipText);
      const menu = el("div", "cx-user-menu");
      const head = el("div", "cx-user-head");
      head.append(el("span", "cx-avatar lg"), el("div", "cx-user-ident"));
      menu.append(head);
      const profile = el("a", "cx-menu-item");
      profile.href = "profile.html";
      profile.append(icon("profile"), document.createTextNode("Your profile"));
      menu.append(profile);
      if (shell.isAdminAnywhere()) {
        const people = el("a", "cx-menu-item");
        people.href = "people.html";
        people.append(icon("people"), document.createTextNode("People and access"));
        menu.append(people);
      }
      signOut.className = "cx-menu-item danger-item";
      signOut.replaceChildren(icon("signout"), document.createTextNode("Sign out"));
      menu.append(signOut);
      user.append(summary, menu);
      document.addEventListener("click", (event) => {
        if (user.open && !user.contains(event.target)) user.open = false;
        if (!inboxPanel.hidden && !inbox.contains(event.target)) shell.closeInbox();
      });
      actions.append(newsButton, inbox, user);
      // Phones: a menu button opens the sidebar as a drawer; Back returns from a document to its list.
      const menuButton = el("button", "cx-icon-btn cx-menu-btn");
      menuButton.type = "button";
      menuButton.setAttribute("aria-label", "Open the menu");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.append(icon("menu"));
      menuButton.onclick = () => shell.toggleDrawer(true);
      const backButton = el("button", "cx-icon-btn cx-back-btn");
      backButton.type = "button";
      backButton.setAttribute("aria-label", "Back to the list");
      backButton.append(icon("collapse"));
      backButton.onclick = () => shell.showPane("list");
      top.append(menuButton, backButton, titles, actions);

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
      shell.mountMobile(side, page);
    },

    /**
     * The phone layout (below 760 px, see theme.css): the sidebar slides in as a drawer over a
     * backdrop, a tab bar at the bottom reaches the everyday sections in one tap, and pages with
     * a list and a document show one at a time.
     */
    mountMobile(side, page) {
      side.id = "cx-side";
      const backdrop = el("div", "cx-backdrop");
      backdrop.onclick = () => shell.toggleDrawer(false);
      document.body.append(backdrop);
      side.addEventListener("click", (event) => {
        if (event.target.closest("a")) shell.toggleDrawer(false);
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && document.body.classList.contains("cx-drawer-open")) shell.toggleDrawer(false);
      });

      const tabs = el("nav", "cx-tabbar");
      tabs.setAttribute("aria-label", "Main sections");
      for (const [href, id, label] of [["dashboard.html", "home", "Home"], ["tracker.html", "tracker", "Tracker"], ["request.html", "request", "Requests"], ["expenditure.html", "expenditure", "Spend"]]) {
        const link = el("a", id === page ? "cx-tab-link on" : "cx-tab-link");
        link.href = href;
        if (id === page) link.setAttribute("aria-current", "page");
        link.append(icon(id), el("span", "", label));
        tabs.append(link);
      }
      const more = el("button", "cx-tab-link");
      more.type = "button";
      more.append(icon("menu"), el("span", "", "Menu"));
      more.onclick = () => shell.toggleDrawer(true);
      tabs.append(more);
      byId("app").append(tabs);

      // List or document: tapping a record in the list opens it full screen.
      if (document.body.dataset.layout === "split") {
        shell.showPane("list");
        const rail = document.querySelector(".workspace > .rail");
        if (rail) {
          rail.addEventListener("click", (event) => {
            if (event.target.closest("button")) setTimeout(() => shell.showPane("desk"), 0);
          });
        }
        for (const id of ["empty-new"]) {
          const button = byId(id);
          if (button) button.addEventListener("click", () => shell.showPane("desk"));
        }
      }
    },

    toggleDrawer(open) {
      document.body.classList.toggle("cx-drawer-open", open);
      const button = document.querySelector(".cx-menu-btn");
      if (button) button.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        const first = document.querySelector("#cx-side .cx-unit-btn, #cx-side a");
        if (first) first.focus();
      }
    },

    /** "list" or "desk", for pages with both. Only changes what a phone shows. */
    showPane(pane) {
      document.body.dataset.pane = pane;
      const content = byId("cx-content");
      if (content) content.scrollTop = 0;
      document.querySelectorAll(".workspace > .rail, .workspace > main").forEach((n) => { n.scrollTop = 0; });
    },

    /** Copy each column heading onto its cells, so a table can show as cards on a phone. */
    labelCells(table) {
      if (!table) return;
      const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
      for (const row of table.querySelectorAll("tbody tr")) {
        [...row.children].forEach((cell, i) => {
          if (heads[i]) cell.dataset.label = heads[i];
        });
      }
    },

    render(email) {
      shell.mountLayout();
      const unit = shell.current;
      const crumbs = byId("cx-crumbs");
      if (crumbs) crumbs.textContent = unit ? (unit.path && unit.path.length ? unit.path.join("  /  ") : unit.name) : "";
      shell.paintUnitButtons();
      shell.paintAccount();
      const shown = email || shell.email;
      const who = byId("signed-in-as");
      if (who && shown) who.textContent = unit ? `${shell.displayName()} · ${unit.role}` : shell.displayName();
      const noUnits = byId("no-units");
      if (noUnits) noUnits.hidden = Boolean(unit);
      shell.applyBrand();
      shell.mountCurrency();
      if (window.DeskNews) window.DeskNews.paintBadge(shown);
      shell.watchInbox();
    },

    /** The name colleagues know: the saved name, or the email until one is set. */
    displayName() {
      return shell.name || shell.email || "";
    },

    initials() {
      const source = shell.name || String(shell.email || "").split("@")[0];
      return source.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";
    },

    paintAccount() {
      const unit = shell.current;
      const role = unit ? ROLE_LABEL[unit.role] || unit.role : "";
      document.querySelectorAll(".cx-avatar").forEach((n) => { n.textContent = shell.initials(); });
      document.querySelectorAll(".cx-user-name").forEach((n) => { n.textContent = shell.name || String(shell.email || "").split("@")[0]; });
      document.querySelectorAll(".cx-user-job").forEach((n) => { n.textContent = shell.title || role; });
      document.querySelectorAll(".cx-user-ident").forEach((box) => {
        const lines = [
          el("strong", "", shell.displayName()),
          el("span", "", shell.title || "Add your job title in your profile"),
          el("span", "cx-muted", shell.email),
        ];
        if (unit) lines.push(el("span", "cx-pill cx-pill-info", `${role} · ${unit.name}`));
        box.replaceChildren(...lines);
      });
      // Nudge once, on Home, if the account has no name yet.
      if (!shell.name && document.body.dataset.page === "home" && store((s) => s.getItem("centra.askedName")) !== "1") {
        store((s) => s.setItem("centra.askedName", "1"));
        shell.toast("Add your name and job title in Your profile, so colleagues see who did what.");
      }
    },

    /** A button showing the unit you are working in. Clicking it opens the picker. */
    unitButton(className) {
      const button = el("button", className);
      button.type = "button";
      button.setAttribute("aria-haspopup", "listbox");
      button.setAttribute("aria-expanded", "false");
      const badge = el("span", "cx-unit-mark");
      const text = el("span", "cx-unit-text");
      text.append(el("span", "cx-unit-name"), el("span", "cx-unit-meta"));
      button.append(badge, text, icon("chevrons"));
      button.onclick = (event) => {
        event.stopPropagation();
        shell.openUnitPicker(button);
      };
      return button;
    },

    paintUnitButtons() {
      const unit = shell.current;
      document.querySelectorAll(".cx-unit-btn").forEach((button) => {
        button.disabled = shell.units.length < 2;
        button.querySelector(".cx-unit-mark").textContent = unit ? unit.prefix.slice(0, 3) : "–";
        button.querySelector(".cx-unit-name").textContent = unit ? unit.name : "No unit";
        button.querySelector(".cx-unit-meta").textContent = unit ? `${KIND_LABEL[unit.kind] || unit.kind} · ${ROLE_LABEL[unit.role] || unit.role}` : "";
        button.title = unit ? `${unit.path && unit.path.length ? unit.path.join(" / ") : unit.name} (${ROLE_LABEL[unit.role]})` : "";
      });
      // The plain select, for anything that still reads it.
      const select = byId("unit-switch");
      if (select) {
        select.replaceChildren(...shell.ordered().map((u) => {
          const option = el("option", "", `${u.name} (${u.prefix})`);
          option.value = u.id;
          option.selected = Boolean(unit && u.id === unit.id);
          return option;
        }));
      }
    },

    switchUnit(id) {
      if (!id || (shell.current && id === shell.current.id)) return;
      store((s) => s.setItem(KEY, id));
      location.reload();
    },

    /** The unit picker: every unit you can see, as a tree, with a search box and your role on each. */
    openUnitPicker(anchor) {
      const existing = byId("cx-unit-pop");
      if (existing) {
        existing.remove();
        return;
      }
      const pop = el("div", "cx-pop cx-unit-pop");
      pop.id = "cx-unit-pop";
      const searchRow = el("label", "cx-pop-search");
      const search = el("input");
      search.type = "search";
      search.placeholder = "Find a unit";
      search.setAttribute("aria-label", "Find a unit");
      searchRow.append(icon("search"), search);
      const list = el("div", "cx-unit-list");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", "Units");
      pop.append(searchRow, list);
      const minDepth = Math.min(...shell.units.map((u) => shell.depth(u)));
      const rows = shell.ordered().map((u) => {
        const row = el("button", "cx-unit-row");
        row.type = "button";
        row.setAttribute("role", "option");
        const current = Boolean(shell.current && u.id === shell.current.id);
        row.setAttribute("aria-selected", current ? "true" : "false");
        row.style.paddingLeft = `${10 + Math.max(0, shell.depth(u) - minDepth) * 16}px`;
        const name = el("span", "cx-unit-row-name");
        name.append(icon(u.kind), el("span", "", u.name), el("span", "cx-unit-prefix", u.prefix));
        row.append(name, el("span", `cx-role-chip ${u.role}`, ROLE_LABEL[u.role] || u.role));
        if (current) row.append(icon("check"));
        row.onclick = () => shell.switchUnit(u.id);
        row.dataset.search = `${u.name} ${u.prefix} ${(u.path || []).join(" ")}`.toLowerCase();
        list.append(row);
        return row;
      });
      const visible = () => rows.filter((r) => !r.hidden);
      search.oninput = () => {
        const q = search.value.trim().toLowerCase();
        rows.forEach((r) => { r.hidden = Boolean(q) && !r.dataset.search.includes(q); });
      };
      pop.onkeydown = (event) => {
        const items = visible();
        const at = items.indexOf(document.activeElement);
        if (event.key === "ArrowDown") { event.preventDefault(); (items[at + 1] || items[0])?.focus(); }
        if (event.key === "ArrowUp") { event.preventDefault(); (at <= 0 ? search : items[at - 1]).focus(); }
        if (event.key === "Enter" && document.activeElement === search && items.length === 1) items[0].click();
        if (event.key === "Escape") close();
      };
      const place = () => {
        const box = anchor.getBoundingClientRect();
        const width = Math.min(Math.max(340, box.width), innerWidth - 16);
        pop.style.width = `${width}px`;
        pop.style.left = `${Math.min(Math.max(8, box.left), innerWidth - width - 8)}px`;
        pop.style.top = `${box.bottom + 6}px`;
        pop.style.maxHeight = `${Math.max(200, innerHeight - box.bottom - 24)}px`;
      };
      const close = () => {
        pop.remove();
        anchor.setAttribute("aria-expanded", "false");
        document.removeEventListener("click", outside, true);
        removeEventListener("resize", place);
        anchor.focus();
      };
      const outside = (event) => {
        if (!pop.contains(event.target) && !anchor.contains(event.target)) close();
      };
      document.body.append(pop);
      place();
      anchor.setAttribute("aria-expanded", "true");
      addEventListener("resize", place);
      setTimeout(() => document.addEventListener("click", outside, true));
      search.focus();
    },

    // ---- Notifications --------------------------------------------------------------

    inbox: { unread: 0, notifications: [] },

    async refreshInbox() {
      try {
        shell.inbox = await shell.call("GET", "/api/notifications", undefined, "");
      } catch {
        return;
      }
      const count = document.querySelector("#cx-inbox-button .cx-count");
      const button = byId("cx-inbox-button");
      if (count) count.textContent = shell.inbox.unread > 99 ? "99+" : shell.inbox.unread ? String(shell.inbox.unread) : "";
      if (button) {
        button.classList.toggle("has-count", shell.inbox.unread > 0);
        button.setAttribute("aria-label", shell.inbox.unread ? `Notifications: ${shell.inbox.unread} unread` : "Notifications");
      }
      const panel = document.querySelector(".cx-inbox-panel");
      if (panel && !panel.hidden) shell.paintInbox(panel);
    },

    /** Check for new notices now and every minute while the window is in front. */
    watchInbox() {
      if (shell.inboxTimer) return;
      shell.refreshInbox();
      shell.inboxTimer = setInterval(() => {
        if (document.visibilityState === "visible") shell.refreshInbox();
      }, 60_000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") shell.refreshInbox();
      });
    },

    openInbox() {
      const panel = document.querySelector(".cx-inbox-panel");
      const button = byId("cx-inbox-button");
      if (!panel) return;
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      shell.paintInbox(panel);
      shell.refreshInbox();
    },

    closeInbox() {
      const panel = document.querySelector(".cx-inbox-panel");
      if (panel) panel.hidden = true;
      const button = byId("cx-inbox-button");
      if (button) button.setAttribute("aria-expanded", "false");
    },

    paintInbox(panel) {
      const head = el("div", "cx-pop-head");
      head.append(el("strong", "", "Notifications"));
      if (shell.inbox.unread) {
        const all = el("button", "cx-link-btn", "Mark all read");
        all.type = "button";
        all.onclick = async () => {
          shell.inbox = await shell.call("POST", "/api/notifications/read", {}, "");
          shell.refreshInbox();
        };
        head.append(all);
      }
      const list = el("div", "cx-inbox-list");
      if (!shell.inbox.notifications.length) list.append(el("p", "cx-empty-note", "Nothing yet. When something needs you, it shows here and in your email."));
      for (const n of shell.inbox.notifications) {
        const item = el("button", `cx-inbox-item${n.read ? "" : " unread"}`);
        item.type = "button";
        const unitName = (shell.units.find((u) => u.id === n.unitId) || {}).name || "";
        item.append(el("span", "cx-inbox-title", n.title), el("span", "cx-inbox-meta", [unitName, shell.ago(n.createdAt)].filter(Boolean).join(" · ")));
        item.onclick = async () => {
          if (!n.read) await shell.call("POST", "/api/notifications/read", { ids: [n.id] }, "").catch(() => undefined);
          // Open it in the unit it belongs to.
          if (n.unitId && shell.units.some((u) => u.id === n.unitId)) store((s) => s.setItem(KEY, n.unitId));
          location.href = n.link || "dashboard.html";
        };
        if (n.kind === "expense" && n.recordId && n.unitId && /waiting for|Reminder:/.test(n.title)) {
          const row = el("div", "cx-inbox-row");
          const review = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Review");
          review.type = "button";
          review.onclick = (e) => {
            e.stopPropagation();
            shell.closeInbox();
            shell.reviewExpense(n).catch((err) => shell.toast(err.message, "error"));
          };
          row.append(item, review);
          list.append(row);
        } else list.append(item);
      }
      panel.replaceChildren(head, list);
    },

    /** "just now", "5 minutes ago", "3 days ago". */
    ago(iso) {
      const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
      if (!Number.isFinite(seconds)) return "";
      if (seconds < 60) return "just now";
      const steps = [[60, "minute"], [3600, "hour"], [86400, "day"], [604800, "week"]];
      let unit = steps[0];
      for (const step of steps) if (seconds >= step[0]) unit = step;
      const n = Math.floor(seconds / unit[0]);
      return `${n} ${unit[1]}${n === 1 ? "" : "s"} ago`;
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
      // Phones: the same choice in the drawer, since the top bar has no room for it.
      const foot = document.querySelector("#cx-side .cx-side-foot");
      if (foot) {
        const sideLabel = el("label", "cx-currency cx-side-currency");
        sideLabel.append(el("span", "", "Show figures in"));
        const sideSelect = select.cloneNode(true);
        sideSelect.value = select.value;
        sideSelect.onchange = () => {
          store((s) => s.setItem("centra.currency", sideSelect.value));
          location.reload();
        };
        sideLabel.append(sideSelect);
        foot.prepend(sideLabel);
      }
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
          headers: window.DeskAuth.headers(),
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

    /**
     * The files on one record (receipts, quotes, contracts), as a panel inside `host`.
     * Returns { show(kind, recordId), hide() }. `onChange` runs after a file is added or
     * removed, for pages whose record changes too (an expenditure request gains evidence);
     * `beforeUpload` runs first (to save unsaved edits, so the upload does not make them stale).
     */
    filesPanel(host, { onChange, beforeUpload } = {}) {
      const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt";
      const MAX = 10 * 1024 * 1024;
      let current = null;
      host.classList.add("files-panel");
      const head = el("div", "files-head");
      const titles = el("div");
      titles.append(el("h2", "files-title", "Files"), el("p", "muted small files-lead", "Receipts, quotes, contracts and delivery notes. PDF, images, Word, Excel, CSV or text, up to 10 MB each."));
      const add = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Add files");
      add.type = "button";
      const picker = el("input");
      picker.type = "file";
      picker.multiple = true;
      picker.accept = ACCEPT;
      picker.hidden = true;
      head.append(titles, add, picker);
      const note = el("p", "status-line files-note");
      const list = el("ul", "files-list");
      host.replaceChildren(head, list, note);

      const say = (text) => { note.textContent = text || ""; };
      const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
      const kindOf = (type) => (type.startsWith("image/") ? "Image" : type === "application/pdf" ? "PDF" : type.includes("word") ? "Word" : type.includes("sheet") ? "Excel" : type === "text/csv" ? "CSV" : "Text");

      async function request(method, path, body, type) {
        let res;
        try {
          res = await fetch(window.DeskAuth.server + path, {
            method,
            headers: { ...window.DeskAuth.headers(), "X-Unit": shell.unitId(), ...(type ? { "Content-Type": type } : {}) },
            body,
          });
        } catch {
          throw new Error("Can't reach the server. Check the internet connection and try again.");
        }
        if (res.status === 401) {
          window.DeskAuth.expired();
          throw new Error("Your session has ended. Sign in again.");
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Centra could not do that.");
        }
        return res;
      }

      async function download(file) {
        say(`Downloading ${file.name}…`);
        const bytes = new Uint8Array(await (await request("GET", `/api/attachments/${file.id}`)).arrayBuffer());
        const where = await window.DeskAuth.saveFile(shell.folder("Attachments"), file.name, bytes, file.contentType);
        say(window.DeskAuth.isWeb() ? `Downloaded ${file.name}.` : `Saved and opened ${where}.`);
      }

      async function remove(file) {
        if (!(await confirmRemove(file.name))) return;
        await shell.call("POST", `/api/attachments/${file.id}/remove`);
        say(`Removed ${file.name}.`);
        await paint(true);
        if (onChange) await onChange();
      }

      function confirmRemove(name) {
        return new Promise((resolve) => {
          const box = el("dialog", "cx-dialog");
          box.append(el("h2", "", "Remove this file?"), el("p", "cx-muted", `${name} leaves this record's list. It is kept, with who removed it, in case it is needed later.`));
          const row = el("div", "cx-dialog-actions");
          const no = el("button", "cx-btn cx-btn-secondary", "Cancel");
          const yes = el("button", "cx-btn cx-btn-primary", "Remove file");
          no.type = yes.type = "button";
          no.onclick = () => box.close("no");
          yes.onclick = () => box.close("yes");
          row.append(no, yes);
          box.append(row);
          box.addEventListener("close", () => {
            resolve(box.returnValue === "yes");
            box.remove();
          }, { once: true });
          document.body.append(box);
          box.showModal();
        });
      }

      async function upload(files) {
        if (!current || !files.length) return;
        const chosen = [...files];
        if (beforeUpload) await beforeUpload();
        let done = 0;
        for (const file of chosen) {
          if (file.size > MAX) {
            say(`${file.name} is over 10 MB. Scan it at a lower resolution or split it.`);
            continue;
          }
          say(chosen.length > 1 ? `Uploading ${done + 1} of ${chosen.length}: ${file.name}…` : `Uploading ${file.name}…`);
          try {
            const q = `kind=${current.kind}&record=${encodeURIComponent(current.id)}&name=${encodeURIComponent(file.name)}`;
            await request("POST", `/api/attachments?${q}`, file, file.type || "application/octet-stream");
            done += 1;
          } catch (err) {
            say(`${file.name}: ${err.message}`);
            await paint(true);
            return;
          }
        }
        if (done) say(done === 1 ? "File added." : `${done} files added.`);
        await paint(true);
        if (done && onChange) await onChange();
      }

      async function paint(keepNote = false) {
        if (!current) return;
        const shown = current;
        const data = await shell.call("GET", `/api/attachments?kind=${shown.kind}&record=${encodeURIComponent(shown.id)}`);
        if (current !== shown) return;
        const canAdd = data.storage && !data.closed && shell.atLeast("staff");
        add.hidden = !canAdd;
        host.classList.toggle("can-drop", canAdd);
        list.replaceChildren();
        for (const file of data.attachments) {
          const li = el("li", "file-row");
          const badge = el("span", "file-kind", kindOf(file.contentType));
          const text = el("div", "file-text");
          const name = el("button", "file-name", file.name);
          name.type = "button";
          name.title = `Download ${file.name}`;
          name.onclick = () => download(file).catch((err) => say(err.message));
          const when = String(file.uploadedAt).slice(0, 10);
          text.append(name, el("span", "muted small", `${size(file.size)} · added by ${file.uploadedByName || file.uploadedBy} on ${when}`));
          const actions = el("div", "file-actions");
          const get = el("button", "quiet cx-btn-sm", "Download");
          get.type = "button";
          get.onclick = () => download(file).catch((err) => say(err.message));
          actions.append(get);
          const mine = String(file.uploadedBy).toLowerCase() === String(shell.email).toLowerCase();
          if (!data.closed && (mine || shell.atLeast("finance"))) {
            const drop = el("button", "quiet cx-btn-sm", "Remove");
            drop.type = "button";
            drop.onclick = () => remove(file).catch((err) => say(err.message));
            actions.append(drop);
          }
          li.append(badge, text, actions);
          list.append(li);
        }
        if (!data.attachments.length) list.append(el("li", "muted small files-empty", canAdd ? "No files yet. Add one, or drop it here." : "No files on this record."));
        if (!keepNote) say(data.storage ? (data.closed ? "This record is closed, so its files cannot change." : "") : "File storage is not set up on the server yet, so files cannot be added.");
      }

      add.onclick = () => picker.click();
      picker.onchange = () => {
        upload(picker.files).catch((err) => say(err.message));
        picker.value = "";
      };
      host.addEventListener("dragover", (event) => {
        if (!host.classList.contains("can-drop")) return;
        event.preventDefault();
        host.classList.add("dragging");
      });
      host.addEventListener("dragleave", () => host.classList.remove("dragging"));
      host.addEventListener("drop", (event) => {
        host.classList.remove("dragging");
        if (!host.classList.contains("can-drop")) return;
        event.preventDefault();
        upload(event.dataTransfer.files).catch((err) => say(err.message));
      });

      return {
        show(kind, id) {
          // Showing the same record again (after its page reloads it) keeps the last message.
          const same = current && current.kind === kind && current.id === id;
          current = { kind, id };
          host.hidden = false;
          if (!same) say("");
          return paint(same).catch((err) => say(err.message));
        },
        hide() {
          current = null;
          host.hidden = true;
        },
      };
    },

    /**
     * Draw a plain document PDF (certificate, statement, worksheet, report) with this unit's
     * legal details and logo, and save it to Documents\FinanceDesk\...\<folder>.
     */
    async saveDocPdf(folder, name, spec) {
      const settings = await shell.call("GET", "/api/settings");
      const bytes = await window.FinanceCore.renderDocPdf({
        company: { legalName: settings.legalName, tin: settings.tin, address: settings.address, phone: String(settings.phone || "").split(/\n/)[0], email: settings.email },
        icon: (await shell.image("logo")) || (await shell.image("icon")) || undefined,
        footer: `${settings.legalName} · made in Centra`,
        ...spec,
      });
      return window.DeskAuth.savePdf(shell.folder(folder), window.DeskLogic.diskName(name), bytes);
    },

    /**
     * A dialog with a form. fields: { name, label, type, value, options: [[value, label]],
     * multiline, hint, attrs, focus } or { heading } for a section title, or { node } to show an element. A checkbox field gives
     * true or false. onSubmit(values) may throw to show the message and keep the dialog open.
     */
    formDialog(title, lead, fields, acceptLabel, onSubmit, { wide = false } = {}) {
      return new Promise((resolve) => {
        const dialog = el("dialog", `cx-dialog pay-dialog${wide ? " wide-dialog" : ""}`);
        const form = el("form", "dialog-form");
        dialog.append(el("h2", "", title));
        if (lead) dialog.append(el("p", "cx-muted", lead));
        const inputs = {};
        for (const f of fields) {
          if (f.heading) {
            form.append(el("h3", "", f.heading));
            continue;
          }
          if (f.node) {
            form.append(f.node);
            continue;
          }
          const wrap = el("label", f.type === "checkbox" ? "withhold" : "field");
          let input;
          if (f.options) {
            input = el("select");
            for (const [v, label] of f.options) input.append(new Option(label, v));
          } else {
            input = el(f.multiline ? "textarea" : "input");
            if (!f.multiline) input.type = f.type || "text";
            if (f.multiline) input.rows = 3;
          }
          for (const [k, v] of Object.entries(f.attrs || {})) input.setAttribute(k, v);
          if (f.type === "checkbox") input.checked = Boolean(f.value);
          else input.value = f.value ?? (f.options && f.options.length ? f.options[0][0] : "");
          inputs[f.name] = input;
          if (f.type === "checkbox") wrap.append(input, document.createTextNode(` ${f.label}`));
          else wrap.append(document.createTextNode(f.label), input);
          if (f.hint) wrap.append(el("span", "muted small block", f.hint));
          form.append(wrap);
        }
        const note = el("p", "status-line");
        const actions = el("div", "cx-dialog-actions");
        const cancel = el("button", "cx-btn cx-btn-secondary", "Cancel");
        cancel.type = "button";
        cancel.onclick = () => dialog.close();
        const ok = el("button", "cx-btn cx-btn-primary", acceptLabel);
        ok.type = "submit";
        actions.append(cancel, ok);
        form.append(note, actions);
        dialog.append(form);
        let result = null;
        form.onsubmit = async (event) => {
          event.preventDefault();
          ok.disabled = true;
          note.textContent = "";
          try {
            const values = Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, x.type === "checkbox" ? x.checked : x.value.trim()]));
            result = (await onSubmit(values)) ?? values;
            dialog.close();
          } catch (error) {
            note.textContent = error.message;
            ok.disabled = false;
          }
        };
        dialog.addEventListener("close", () => { dialog.remove(); resolve(result); }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
        const first = fields.find((f) => f.focus) || fields.find((f) => f.name);
        if (first) inputs[first.name].focus();
      });
    },

    /**
     * Comments on one record, as a panel inside `host`. Returns { show(kind, id), hide() }.
     * "Mention" adds someone who can see the record; they are notified when it is posted.
     */
    commentsPanel(host) {
      let current = null;
      let people = null;
      const mentions = new Map();
      host.classList.add("comments-panel");
      const list = el("ol", "comment-list");
      const box = el("textarea");
      box.rows = 3;
      box.maxLength = 2000;
      box.placeholder = "Write a comment. Mention someone to let them know.";
      const pick = el("select", "comment-mention");
      const post = el("button", "cx-btn cx-btn-primary cx-btn-sm", "Post comment");
      post.type = "button";
      const note = el("p", "status-line");
      const row = el("div", "comment-actions");
      row.append(pick, post);
      host.replaceChildren(el("h2", "files-title", "Comments"), list, box, row, note);

      const say = (t) => { note.textContent = t || ""; };
      async function loadPeople() {
        if (people) return;
        people = (await shell.call("GET", "/api/comments/people")).people;
        pick.replaceChildren(new Option("Mention someone…", ""), ...people.filter((p) => p.email.toLowerCase() !== String(shell.email).toLowerCase()).map((p) => new Option(p.name ? `${p.name} (${p.email})` : p.email, p.email)));
      }
      pick.onchange = () => {
        const p = (people || []).find((x) => x.email === pick.value);
        pick.value = "";
        if (!p) return;
        const label = `@${p.name || p.email.split("@")[0]}`;
        mentions.set(p.email, label);
        box.value = `${box.value}${box.value && !box.value.endsWith(" ") ? " " : ""}${label} `;
        box.focus();
      };

      async function paint() {
        if (!current) return;
        const shown = current;
        const data = await shell.call("GET", `/api/comments?kind=${shown.kind}&record=${encodeURIComponent(shown.id)}`);
        if (current !== shown) return;
        list.replaceChildren();
        for (const c of data.comments) {
          const li = el("li", c.removed ? "comment removed" : "comment");
          const head = el("div", "comment-head");
          head.append(el("strong", "", c.authorName || c.author), el("span", "muted small", shell.ago(c.createdAt)));
          li.append(head);
          li.append(el("p", "comment-body", c.removed ? "Comment removed by its author." : c.body));
          if (!c.removed && c.author.toLowerCase() === String(shell.email).toLowerCase()) {
            const drop = el("button", "quiet cx-btn-sm", "Remove");
            drop.type = "button";
            drop.onclick = async () => {
              await shell.call("POST", `/api/comments/${c.id}/remove`, {});
              await paint();
            };
            head.append(drop);
          }
          list.append(li);
        }
        if (!data.comments.length) list.append(el("li", "muted small comment-empty", "No comments yet."));
      }

      post.onclick = async () => {
        if (!current) return;
        const text = box.value.trim();
        if (!text) return say("Write the comment first.");
        post.disabled = true;
        try {
          // Only the people still named in the text are mentioned.
          const named = [...mentions.entries()].filter(([, label]) => text.includes(label)).map(([email]) => email);
          await shell.call("POST", `/api/comments?kind=${current.kind}&record=${encodeURIComponent(current.id)}`, { body: text, mentions: named });
          box.value = "";
          mentions.clear();
          say(named.length ? `Posted. ${named.length === 1 ? "They have" : "They have all"} been told.` : "Posted.");
          await paint();
        } catch (err) {
          say(err.message);
        } finally {
          post.disabled = false;
        }
      };

      return {
        show(kind, id) {
          current = { kind, id };
          host.hidden = false;
          say("");
          loadPeople().catch(() => undefined);
          return paint().catch((err) => say(err.message));
        },
        hide() {
          current = null;
          host.hidden = true;
        },
      };
    },

    /** Comments on a record, in a dialog (for lists without a detail view). */
    commentsDialog(kind, id, title) {
      const dialog = el("dialog", "cx-dialog files-dialog");
      dialog.append(el("h2", "", title));
      const host = el("section");
      const close = el("button", "cx-btn cx-btn-secondary", "Close");
      close.type = "button";
      close.onclick = () => dialog.close();
      const actions = el("div", "cx-dialog-actions");
      actions.append(close);
      dialog.append(host, actions);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      const panel = shell.commentsPanel(host);
      dialog.showModal();
      panel.show(kind, id);
    },

    /**
     * Email an invoice or a reminder to the client. Shows exactly what will be sent; nothing goes
     * until finance presses Send. `pdf` is an async function giving the invoice PDF's bytes.
     */
    async emailInvoiceDialog(invoiceId, kind = "invoice", { pdf = null, fileName = "invoice.pdf", onSent = null } = {}) {
      const data = await shell.call("GET", `/api/invoices/${invoiceId}/email?kind=${kind}`);
      const d = data.draft;
      const dialog = el("dialog", "cx-dialog pay-dialog wide-dialog");
      const form = el("form", "dialog-form");
      form.style.display = "block";
      dialog.append(el("h2", "", kind === "invoice" ? `Email ${d.number} to the client` : `Remind ${d.client || "the client"} about ${d.number}`));
      dialog.append(el("p", "cx-muted", `Replies go to ${d.replyTo || "the company's email address in Settings"}.${kind === "invoice" ? " The invoice PDF is attached." : ""}`));
      const to = Object.assign(el("input"), { type: "email", required: true, value: d.to, placeholder: "accounts@client.com" });
      const toWrap = el("label", "field");
      toWrap.append("Send to", to);
      const note = Object.assign(el("textarea"), { rows: 2, maxLength: 1000, placeholder: "Optional: a line of your own, added to the message" });
      const noteWrap = el("label", "field");
      noteWrap.append("Your note", note);
      const pay = Object.assign(el("input"), { type: "checkbox", checked: d.canPayOnline && kind === "reminder" });
      const payWrap = el("label", "withhold");
      payWrap.append(pay, " Include a payment link (mobile money or card). A new link replaces any earlier one.");
      payWrap.hidden = !d.canPayOnline;
      const preview = el("pre", "email-preview", d.text);
      const history = el("ul", "attempts");
      for (const e of data.emails) {
        history.append(el("li", "muted small", `${String(e.sentAt).slice(0, 16).replace("T", " ")} · ${e.kind} to ${e.to} · ${e.status === "failed" ? "not sent" : e.openedAt ? `opened ${String(e.openedAt).slice(0, 16).replace("T", " ")}` : "not seen opened yet"}`));
      }
      const msg = el("p", "status-line");
      const actions = el("div", "cx-dialog-actions");
      const cancel = Object.assign(el("button", "cx-btn cx-btn-secondary", "Cancel"), { type: "button" });
      const send = Object.assign(el("button", "cx-btn cx-btn-primary", "Send"), { type: "submit" });
      cancel.onclick = () => dialog.close();
      actions.append(cancel, send);
      form.append(toWrap, noteWrap, payWrap, el("h3", "", "The message"), preview);
      if (data.emails.length) form.append(el("h3", "", "Sent before"), history);
      form.append(msg, actions);
      dialog.append(form);
      form.onsubmit = async (event) => {
        event.preventDefault();
        send.disabled = true;
        msg.textContent = "Sending…";
        try {
          const body = { kind, to: to.value.trim(), note: note.value.trim(), payLink: pay.checked };
          if (pdf) {
            const bytes = await pdf();
            let bin = "";
            for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            body.pdf = btoa(bin);
            body.fileName = fileName;
          }
          const sent = await shell.call("POST", `/api/invoices/${invoiceId}/email`, body);
          dialog.close();
          if (onSent) onSent(sent);
        } catch (err) {
          msg.textContent = err.message;
          send.disabled = false;
        }
      };
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
      to.focus();
    },

    /** The files on a record, in a dialog (for lists without a detail view). */
    filesDialog(kind, id, title) {
      const dialog = el("dialog", "cx-dialog files-dialog");
      dialog.append(el("h2", "", title));
      const host = el("section");
      const close = el("button", "cx-btn cx-btn-secondary", "Close");
      close.type = "button";
      close.onclick = () => dialog.close();
      const actions = el("div", "cx-dialog-actions");
      actions.append(close);
      dialog.append(host, actions);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      const panel = shell.filesPanel(host);
      dialog.showModal();
      panel.show(kind, id);
    },

    /**
     * Save rows as a CSV file that Excel opens. On the desktop it goes to
     * Documents\FinanceDesk\<Subsidiary>\<Unit>\Exports and opens; on the web it downloads.
     */
    async exportCsv(what, headers, rows, { groupWide = false } = {}, unit = shell.current) {
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      // A group-wide export (every unit you can see) is not named after the unit you are in.
      const name = window.DeskLogic.exportName(what, unit && !groupWide ? unit.prefix : "", today);
      const where = await window.DeskAuth.saveExport(shell.folder("Exports", unit), name, window.DeskLogic.toCsv(headers, rows));
      shell.toast(window.DeskAuth.isWeb() ? `Downloaded ${name}. It opens in Excel.` : `Saved and opened ${where}.`);
    },

    /**
     * An Export button in the top bar. Each choice is { label, run } where run returns
     * { name, headers, rows, groupWide? }. One choice: the button runs it. Several: a short menu.
     */
    addExport(choices) {
      const host = byId("cx-actions");
      if (!host || byId("cx-export") || !choices.length) return;
      const wrap = el("div", "cx-export");
      const button = el("button", "cx-icon-btn");
      button.type = "button";
      button.id = "cx-export";
      button.title = choices.length === 1 ? `Export ${choices[0].label.toLowerCase()} to Excel (CSV)` : "Export to Excel (CSV)";
      button.setAttribute("aria-label", button.title);
      button.append(icon("download"));
      wrap.append(button);
      host.insertBefore(wrap, byId("cx-news-button"));
      const run = async (choice) => {
        button.disabled = true;
        try {
          const out = await choice.run();
          if (!out || !out.rows) return;
          if (!out.rows.length) {
            shell.toast(`There is nothing to export in ${choice.label.toLowerCase()} yet.`, "warn");
            return;
          }
          await shell.exportCsv(out.name || choice.label, out.headers, out.rows, { groupWide: Boolean(out.groupWide) });
        } catch (err) {
          shell.toast(`Could not export: ${(err && err.message) || err}`, "warn");
        } finally {
          button.disabled = false;
        }
      };
      if (choices.length === 1) {
        button.onclick = () => run(choices[0]);
        return;
      }
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      const menu = el("div", "cx-export-menu");
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      menu.append(el("p", "cx-export-head", "Export to Excel (CSV)"));
      const close = () => {
        menu.hidden = true;
        button.setAttribute("aria-expanded", "false");
      };
      for (const choice of choices) {
        const item = el("button", "cx-export-item", choice.label);
        item.type = "button";
        item.setAttribute("role", "menuitem");
        item.onclick = () => {
          close();
          run(choice);
        };
        menu.append(item);
      }
      wrap.append(menu);
      button.onclick = (event) => {
        event.stopPropagation();
        menu.hidden = !menu.hidden;
        button.setAttribute("aria-expanded", String(!menu.hidden));
        if (!menu.hidden) menu.querySelector(".cx-export-item").focus();
      };
      document.addEventListener("click", (event) => { if (!wrap.contains(event.target)) close(); });
      document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
    },

    /** Documents\FinanceDesk\<Subsidiary>\<Unit>\<kind>: the chain below the holding company. */
    folder(kind, unit = shell.current) {
      const path = unit && unit.path && unit.path.length ? unit.path : [unit ? unit.name : "Unassigned"];
      return window.DeskLogic.folderPath(path, kind);
    },
  };

  window.DeskShell = shell;
})();

// ---- 0.15: who else has a record open, and reviewing a request from a notification ----
(function () {
  const S = window.DeskShell;
  let timer = null;
  let current = null;

  /**
   * Tell the server this record is open (every 20 seconds) and show in `host` anyone else who has
   * it open or is editing it. Call again with another record, or with no id to stop.
   */
  S.presence = function presence(kind, id, host, editing = false) {
    if (timer) clearInterval(timer);
    timer = null;
    const leaving = current;
    current = id ? { kind, id } : null;
    if (leaving && (!id || leaving.id !== id)) S.call("POST", "/api/presence", { ...leaving, leaving: true }).catch(() => undefined);
    if (!host) return;
    host.hidden = true;
    if (!id) return;
    const beat = async () => {
      if (document.hidden) return;
      try {
        const r = await S.call("POST", "/api/presence", { kind, id, editing });
        if (!current || current.id !== id) return;
        host.hidden = !r.others.length;
        host.textContent = r.others.map((o) => `${o.name} ${o.editing ? "is editing this now" : "also has this open"}`).join(" · ") + (editing && r.others.some((o) => o.editing) ? ". Agree who changes it, so one of you does not overwrite the other." : "");
      } catch {
        /* never get in the way */
      }
    };
    beat();
    timer = setInterval(beat, 20000);
  };
  addEventListener("pagehide", () => {
    if (current) S.call("POST", "/api/presence", { ...current, leaving: true }).catch(() => undefined);
  });

  const STEP = { endorsement: ["endorse", "Endorse"], ops: ["review", "Reviewed"], verification: ["verify", "Verify"] };

  /** A short look at a request from a notification, with the step that can be taken from a phone. */
  S.reviewExpense = async function reviewExpense(n) {
    const r = await S.call("GET", `/api/expenses/${n.recordId}`, undefined, n.unitId);
    const amount = Number(r.approvedAmount || r.totals?.requested || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const purpose = (r.items || []).map((i) => i.description).filter(Boolean).join("; ") || r.reason || "";
    const unitName = (S.units.find((u) => u.id === n.unitId) || {}).name || "";
    const step = STEP[r.status];
    const lead = `${r.number || "Request"} · ${unitName}. GHS ${amount} to ${r.payee || "-"}: ${purpose}. Raised by ${r.requester || r.requestedBy}. Needed by ${r.dateRequired || "-"}.`;
    if (!step) {
      const SAID = { authorisation: "waiting for authorisation, which needs the full form (approved amount and signature)", payment: "waiting for payment, which needs the full form", paid: "already paid", reconciled: "already paid and reconciled", rejected: "rejected", cancelled: "cancelled", returned: "back with the requester for corrections", draft: "a draft" };
      const open = await S.formDialog("Open the request", `${lead} It is ${SAID[r.status] || r.status}, so there is nothing to answer from here.`, [], "Open it", () => true);
      if (open) {
        try { localStorage.setItem("financeDesk.unit", n.unitId); } catch { /* private window */ }
        location.href = "expenditure.html";
      }
      return;
    }
    const done = await S.formDialog(`${step[1]} ${r.number}?`, lead, [
      { name: "choice", label: "Your answer", options: [[step[0], step[1]], ["sendBack", "Send back to the requester"]] },
      { name: "decision", label: "Comment (needed to send back)", attrs: { maxlength: "300" }, value: "Ok", focus: true },
    ], "Save", async (v) => {
      if (v.choice === "sendBack" && (!v.decision || v.decision === "Ok")) throw new Error("Say what needs correcting before sending it back.");
      return S.call("POST", `/api/expenses/${n.recordId}/act`, { action: v.choice, decision: v.decision }, n.unitId);
    });
    if (done) {
      S.toast(`${r.number}: ${done.status === "returned" ? "sent back" : "done"}.`);
      S.refreshInbox();
    }
  };
})();

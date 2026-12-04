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
    online: "M2 7h20v12H2zM2 11h20M6 15h4",
    help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01",
    refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
    update: "M12 3v12M7 10l5 5 5-5M4 21h16",
    org: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
    hub: "M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z",
  };

  // Who sees each page, by their role in the unit they are working in. The server checks every
  // request anyway; this keeps each person's menu to the work they do. Viewers read reports;
  // staff raise and follow requests; approvers also approve and watch budgets; finance runs the books.
  const ANY = () => true;
  const PAGE_ACCESS = {
    home: ANY,
    profile: ANY,
    changes: ANY,
    tracker: (r) => r >= RANK.staff,
    insights: (r) => r === RANK.viewer || r >= RANK.approver,
    // Managers (approver; the old read-only viewer) see their companies' records, as Viewers did.
    group: (r, s) => (r === RANK.viewer || r >= RANK.approver) && s.units.length > 1,
    request: (r) => r >= RANK.staff,
    quotes: (r) => r >= RANK.finance,
    invoices: (r) => r === RANK.viewer || r >= RANK.approver,
    orders: (r) => r >= RANK.staff,
    expenditure: (r) => r >= RANK.staff,
    budget: (r) => r === RANK.viewer || r >= RANK.approver,
    statements: (r) => r === RANK.viewer || r >= RANK.approver,
    suppliers: (r) => r >= RANK.finance,
    bank: (r) => r >= RANK.finance,
    online: (r) => r >= RANK.finance,
    help: ANY,
    org: ANY,
    hub: ANY,
    hr: ANY,
    procurement: ANY,
    petty: (r, s) => r >= RANK.finance || s.pettyCustodian,
    payroll: (r) => r >= RANK.finance,
    tax: (r) => r >= RANK.finance,
    books: (r) => r >= RANK.finance,
    people: (r, s) => s.isAdminAnywhere(),
    settings: (r, s) => r >= RANK.finance || s.isAdminAnywhere(),
  };

  // Centra is a hub with modules. Each module has its own home, menu, logo and colour; the hub
  // holds what is shared (organisation, people, profile, help). New modules are added here.
  const MODULES = {
    centra: { title: "Centra", sub: "", home: "hub.html", mark: "brand/centra-mark.svg", accent: "#2198b0", about: "The central dashboard" },
    finance: { title: "Centra Finance", sub: "Finance", home: "dashboard.html", mark: "brand/finance-mark.svg", accent: "#1f9d68", about: "Invoices, expenditure, the books, payroll and tax" },
    hr: { title: "Centra HR", sub: "HR", home: "hr.html", mark: "brand/hr-mark.svg", accent: "#d9693e", about: "Staff records, leave, reviews and recruitment" },
    procurement: { title: "Centra Procurement", sub: "Procurement", home: "procurement.html", mark: "brand/procurement-mark.svg", accent: "#6d5ce8", about: "Requisitions to payment, suppliers and contracts" },
  };
  const CENTRA_PAGES = new Set(["hub", "org", "people", "profile", "help", "changes"]);
  const moduleOf = (page) => (CENTRA_PAGES.has(page) ? "centra" : page === "hr" ? "hr" : page === "procurement" ? "procurement" : "finance");

  const MODULE_SECTIONS = {
    centra: [
      ["Centra", [
        ["hub.html", "hub", "Centra home"],
        ["org.html", "org", "Organisation"],
        ["people.html", "people", "People and access"],
        ["profile.html", "profile", "Profile"],
        ["help.html", "help", "Help"],
      ]],
    ],
    finance: [
      ["Overview", [
        ["dashboard.html", "home", "Finance home"],
        ["tracker.html", "tracker", "Tracker"],
        ["insights.html", "insights", "Insights"],
        ["group.html", "group", "Group"],
      ]],
      ["Work", [
        ["request.html", "request", "Invoice tickets"],
        ["quotes.html", "quotes", "Quotes"],
        ["index.html", "invoices", "Invoices"],
        ["orders.html", "orders", "Purchase orders"],
        ["expenditure.html", "expenditure", "Expenditure"],
        ["budget.html", "budget", "Budget"],
      ]],
      ["Finance", [
        ["statements.html", "statements", "Client statements"],
        ["payables.html", "suppliers", "Suppliers"],
        ["bank.html", "bank", "Bank"],
        ["online.html", "online", "Online payments"],
        ["petty.html", "petty", "Petty cash"],
        ["payroll.html", "payroll", "Payroll"],
        ["tax.html", "tax", "Tax"],
        ["books.html", "books", "Books"],
      ]],
      ["Setup", [
        ["settings.html", "settings", "Company settings"],
        ["help.html", "help", "Help"],
      ]],
    ],
    hr: [
      ["Centra HR", [
        ["hr.html", "hr", "HR home"],
        ["org.html", "org", "Organisation"],
        ["help.html", "help", "Help"],
      ]],
    ],
    procurement: [
      ["Centra Procurement", [
        ["procurement.html", "procurement", "Procurement home"],
        ["help.html", "help", "Help"],
      ]],
    ],
  };
  const SECTIONS = Object.values(MODULE_SECTIONS).flat();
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

  // Light, dark, or the system's choice; applied before anything draws where possible.
  const THEME_KEY = "centra.theme";
  const darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function applyTheme(choice = store((st) => st.getItem(THEME_KEY)) || "system") {
    const root = document.documentElement;
    // Auto follows the system's light or dark setting, and changes with it.
    const dark = choice === "dark" || (choice === "system" && darkQuery && darkQuery.matches);
    root.dataset.theme = dark ? "dark" : "light";
    root.dataset.themeChoice = choice;
  }
  applyTheme();
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener("change", () => applyTheme());

  // Words people meet on invoices, payroll and the books, explained in one or two sentences.
  const GLOSSARY = [
    [/\bNHIL\b/, "NHIL", "National Health Insurance Levy: 2.5% of the taxable value, charged by VAT-registered businesses and paid to the GRA with VAT."],
    [/\bGETFund\b/i, "GETFund levy", "Ghana Education Trust Fund levy: 2.5% of the taxable value, charged and paid with VAT."],
    [/\bVAT\b/, "VAT", "Value added tax: 15% under the VAT Act 2025 (Act 1151), charged on the taxable value once a business is registered with the GRA."],
    [/\bwithholding\b|\bWHT\b/i, "Withholding tax", "Tax a client keeps back from a payment and pays to the GRA for you (7.5% on most services). It is not extra: you receive the rest, and the GRA counts it as tax you paid."],
    [/\bPAYE\b/, "PAYE", "Pay As You Earn: income tax taken from staff salaries each month and paid to the GRA by the 15th of the next month."],
    [/\bSSNIT\b/, "SSNIT", "Social Security: 13% from the employer and 5.5% from the employee each month, paid by the 14th. 13.5% of basic goes to Tier 1 (SSNIT), the rest to Tier 2."],
    [/\bTier 2\b/, "Tier 2", "The occupational pension part of SSNIT contributions (5% of basic), paid to the company's Tier 2 trustee."],
    [/\btaxable value\b/i, "Taxable value", "The price after any discount, before VAT and levies. NHIL, GETFund and VAT are each worked out on it."],
    [/\bproforma\b/i, "Proforma", "A quote laid out like an invoice, for a client to approve or pay against. It has no invoice number and is not a tax invoice."],
    [/\bimprest\b/i, "Imprest", "A petty cash method: the box is topped back up to a fixed float by exactly what was spent, so receipts plus cash always equal the float."],
    [/\bfloat\b/i, "Float", "The fixed amount a petty cash box is topped back up to."],
    [/\bTIN\b/, "TIN", "Taxpayer Identification Number from the GRA. Businesses that claim VAT or withhold tax need the other side's TIN on the invoice."],
    [/\baccrual/i, "Accrual", "A cost recorded in the month it belongs to before the bill arrives; it reverses when the bill is entered."],
    [/\bprepayment/i, "Prepayment", "Something paid in advance (rent, insurance) and released into expenses month by month."],
    [/\breconcil/i, "Reconcile", "Matching the books to the bank statement line by line, so every payment in and out is accounted for."],
    [/\bcredit note\b/i, "Credit note", "A document that reduces or cancels an issued invoice. Issued invoices are never edited; a credit note corrects them."],
  ];

  const shell = {
    MODULES,
    moduleOf,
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

    /** Whether this person's role here includes the page (by its data-page id). */
    canSee(page) {
      const rule = PAGE_ACCESS[page];
      if (!rule) return true;
      return Boolean(rule(shell.current ? RANK[shell.current.role] || 0 : 0, shell));
    },

    /** GET/POST against the server with the session and the current unit. */
    async call(method, path, body, unitId = shell.unitId()) {
      const done = shell.busy(method, path);
      try {
        return await shell.callNow(method, path, body, unitId);
      } finally {
        done();
      }
    },

    /** What a request is doing, in words: "Loading invoices", "Saving". */
    whatFor(method, path) {
      const p = path.replace(/^\/api\//, "").split(/[/?]/)[0];
      const THING = { invoices: "invoices", expenses: "expenditure requests", "invoice-requests": "invoice tickets", quotes: "quotes", "purchase-orders": "purchase orders", tracker: "the tracker", me: "your profile and companies", rates: "exchange rates", notifications: "notices", settings: "company details", projects: "cost centres", bootstrap: "invoices and clients", insights: "the numbers", group: "the group's figures", activity: "recent activity", suppliers: "suppliers", petty: "petty cash", payroll: "payroll", bank: "the bank", books: "the books", budget: "the budget", colleagues: "colleagues", search: "results", "online-payments": "online payments", attachments: "files", comments: "comments", org: "the organisation", approvals: "approval chains", vault: "restricted records" };
      const thing = THING[p] || "";
      if (method === "GET") return thing ? `Loading ${thing}` : "Loading";
      if (/\/act$|\/submit$|\/issue$/.test(path)) return "Taking the step";
      if (method === "DELETE") return "Removing";
      return "Saving";
    },

    /**
     * Errors on this screen reach the server, so admins hear of problems before anyone reports
     * them. Refusals the server explained, lost connections and repeats are left out; at most ten
     * per page.
     */
    watchErrors() {
      if (shell.errorsWatched) return;
      shell.errorsWatched = true;
      const seen = new Set();
      const send = (message, detail) => {
        const text = String(message || "").slice(0, 300);
        if (!text || seen.has(text) || seen.size >= 10) return;
        if (/ResizeObserver loop|Script error\.?$|Can't reach the server|Failed to fetch|NetworkError|Load failed|session has ended/i.test(text)) return;
        seen.add(text);
        const version = window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version;
        fetch(window.DeskAuth.server + "/api/errors", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...window.DeskAuth.headers() },
          body: JSON.stringify({ message: text, detail: String(detail || "").slice(0, 3000), page: location.pathname + location.hash, version }),
        }).catch(() => undefined);
      };
      addEventListener("error", (event) => {
        const e = event.error;
        send(event.message || (e && e.message), e && e.stack ? e.stack : `${event.filename || ""}:${event.lineno || ""}:${event.colno || ""}`);
      });
      addEventListener("unhandledrejection", (event) => {
        const e = event.reason;
        if (e && e.fromServer) return;
        send(e && e.message ? e.message : String(e), e && e.stack ? e.stack : "");
      });
    },

    /** Count calls in flight; after a moment, show the line and the words. Returns the "done" function. */
    busy(method, path) {
      // Background checks (notices, who else is editing) never show the line.
      if (/^\/api\/(notifications|presence|changes|people\/photo)/.test(path)) return () => {};
      shell.inFlight = (shell.inFlight || 0) + 1;
      const words = shell.whatFor(method, path);
      const boot = byId("fd-boot");
      const text = byId("fd-boot-text");
      if (boot && !boot.hidden && text) text.textContent = `${words}…`;
      clearTimeout(shell.busyTimer);
      shell.busyTimer = setTimeout(() => {
        if (!shell.inFlight) return;
        let bar = byId("cx-busy");
        if (!bar) {
          bar = el("div", "cx-busy");
          bar.id = "cx-busy";
          bar.setAttribute("role", "status");
          bar.setAttribute("aria-live", "polite");
          bar.append(el("span", "cx-busy-line"), el("span", "cx-busy-text"));
          document.body.append(bar);
        }
        bar.querySelector(".cx-busy-text").textContent = `${words}…`;
        bar.hidden = false;
      }, 350);
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        shell.inFlight = Math.max(0, shell.inFlight - 1);
        if (!shell.inFlight) {
          clearTimeout(shell.busyTimer);
          const bar = byId("cx-busy");
          if (bar) bar.hidden = true;
        }
      };
    },

    async callNow(method, path, body, unitId = shell.unitId()) {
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
        shell.setOffline(true);
        throw new Error("Can't reach the server. Check the internet connection and try again.");
      }
      if (shell.offline) shell.setOffline(false);
      if (res.status === 401) {
        window.DeskAuth.expired();
        throw new Error("Your session has ended. Sign in again.");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // A refusal the server explained is not a fault in the app: it is not reported.
        const refused = new Error(data.error || "Centra could not do that.");
        refused.fromServer = true;
        throw refused;
      }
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
      // The Finance pages work on units with a Finance role. Units reached only through an HR or
      // Procurement role come with role null, and someone with no Finance role at all goes to
      // Centra, which shows the modules they do have.
      shell.units = (me.units || []).filter((u) => u.role);
      const centraPage = CENTRA_PAGES.has(document.body.dataset.page || "home");
      if (!shell.units.length && !centraPage) {
        location.replace("/next/");
        return new Promise(() => {});
      }
      shell.email = me.email || "";
      shell.name = me.name || "";
      shell.title = me.title || "";
      shell.photoAt = me.photoAt || null;
      shell.pettyCustodian = Boolean(me.pettyCustodian);
      shell.lineManager = me.lineManager || null;
      shell.me = me;
      const saved = store((s) => s.getItem(KEY));
      shell.current =
        shell.units.find((u) => u.id === saved) ||
        shell.units.find((u) => u.kind === "component" && RANK[u.role] >= RANK.staff) ||
        shell.units.find((u) => u.kind !== "holding") ||
        shell.units[0] ||
        null;
      if (shell.current) store((s) => s.setItem(KEY, shell.current.id));
      shell.render(me.email);
      shell.wrapPdfSaving();
      shell.watchAmounts();
      shell.watchKeys();
      shell.watchConnection();
      shell.watchTips();
      shell.watchSession(me.sessionEndsAt);
      shell.watchChanges();
      shell.watchErrors();
      // First sign-in: set up the profile (name, job title, photo) before anything else.
      if (!me.onboarded) await shell.onboard(me);
      const page = document.body.dataset.page || "home";
      if (shell.current && !shell.canSee(page)) {
        shell.notForRole();
        // The page's own script stops here: nothing on it is for this role.
        return new Promise(() => {});
      }
      return shell.current;
    },

    /**
     * First sign-in: a few steps to set up the profile colleagues see. Name and job title, a photo
     * (required: approvals and comments show faces), and how notices arrive. It cannot be skipped,
     * but each step saves as it goes, so closing the app keeps what was done.
     */
    onboard(me) {
      return new Promise((resolve) => {
        const state = { name: me.name || "", title: me.title || "", digest: me.digest || "instant", photoAt: me.photoAt || null, photoUrl: null, step: 0, signature: "", pad: null };
        const dialog = el("dialog", "cx-dialog cx-onboard");
        dialog.setAttribute("aria-labelledby", "cx-onboard-title");
        dialog.addEventListener("cancel", (event) => event.preventDefault());
        const progress = el("ol", "cx-steps");
        const body = el("div", "cx-onboard-body");
        const status = el("p", "cx-status-line");
        const actions = el("div", "cx-dialog-actions");
        const back = el("button", "cx-btn cx-btn-secondary", "Back");
        back.type = "button";
        const next = el("button", "cx-btn cx-btn-primary", "Continue");
        next.type = "button";
        const out = el("button", "cx-link-btn cx-onboard-out", "Not you? Sign out");
        out.type = "button";
        out.id = "sign-out";
        actions.append(out, back, next);
        dialog.append(progress, body, status, actions);
        const say = (t) => { status.textContent = t || ""; };
        const units = shell.ordered();
        const roleLine = units.length === 1
          ? `You are ${ROLE_LABEL[units[0].role] || units[0].role} on ${units[0].name}.`
          : `You work in ${units.length} parts of the group. Your role in each shows beside it in the unit picker.`;

        const steps = [
          {
            label: "Welcome",
            paint() {
              const hero = el("div", "cx-onboard-hero");
              hero.innerHTML = shell.spinnerMarkup().replace("fd-spin", "fd-spin still");
              body.append(hero, el("h2", "", "Welcome to Centra"));
              body.lastChild.id = "cx-onboard-title";
              body.append(el("p", "cx-muted", `Let's set up your profile. It takes a minute. ${roleLine}`), el("p", "cx-muted", "Colleagues see your name, job title and photo on requests, approvals, comments and the activity log."));
            },
            async save() {},
          },
          {
            label: "About you",
            paint() {
              body.append(el("h2", "", "Who are you?"));
              body.lastChild.id = "cx-onboard-title";
              const name = Object.assign(el("input"), { value: state.name, maxLength: 120, required: true, autocomplete: "name", placeholder: "e.g. Ama Mensah" });
              const title = Object.assign(el("input"), { value: state.title, maxLength: 80, required: true, autocomplete: "organization-title", placeholder: "e.g. Accounts officer" });
              const a = el("label", "field", "Your name, as colleagues know it");
              a.append(name);
              const b = el("label", "field", "Job title");
              b.append(title);
              body.append(a, b);
              name.oninput = () => { state.name = name.value; };
              title.oninput = () => { state.title = title.value; };
              setTimeout(() => (state.name ? title : name).focus());
            },
            async save() {
              if (!state.name.trim()) throw new Error("Enter your name.");
              if (!state.title.trim()) throw new Error("Enter your job title.");
              const saved = await shell.call("PUT", "/api/me", { name: state.name.trim(), title: state.title.trim() }, "");
              shell.name = saved.name;
              shell.title = saved.title;
            },
          },
          {
            label: "Photo",
            paint() {
              body.append(el("h2", "", "Add a profile photo"));
              body.lastChild.id = "cx-onboard-title";
              body.append(el("p", "cx-muted", "A clear photo of your face. It is cropped to a circle; on a phone you can take one now."));
              const circle = el("div", "cx-photo-pick");
              const show = (url) => {
                circle.replaceChildren();
                if (url) {
                  const img = el("img");
                  img.src = url;
                  img.alt = "Your photo";
                  circle.append(img);
                } else circle.append(el("span", "", shell.initials()));
              };
              show(state.photoUrl);
              if (!state.photoUrl && state.photoAt) shell.photoUrl(shell.email, state.photoAt).then((url) => { state.photoUrl = url; show(url); });
              const picker = Object.assign(el("input"), { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
              picker.setAttribute("capture", "user");
              const choose = el("button", "cx-btn cx-btn-secondary", state.photoAt ? "Choose another photo" : "Choose a photo");
              choose.type = "button";
              choose.onclick = () => picker.click();
              picker.onchange = async () => {
                const file = picker.files[0];
                picker.value = "";
                if (!file) return;
                try {
                  say("Uploading…");
                  choose.disabled = true;
                  const image = await shell.shrinkImage(file, { max: 512, limit: 380_000, square: true, jpeg: true });
                  const saved = await shell.call("PUT", "/api/me/photo", image, "");
                  state.photoAt = saved.photoAt;
                  shell.photoAt = saved.photoAt;
                  state.photoUrl = `data:${image.contentType};base64,${image.data}`;
                  show(state.photoUrl);
                  choose.textContent = "Choose another photo";
                  say("");
                  shell.paintAccount();
                } catch (err) {
                  say(err.message);
                } finally {
                  choose.disabled = false;
                }
              };
              circle.onclick = () => picker.click();
              const row = el("div", "cx-photo-row");
              row.append(circle, choose, picker);
              body.append(row);
            },
            async save() {
              if (!state.photoAt) throw new Error("Add a photo to continue.");
            },
          },
          ...(shell.units.some((u) => RANK[u.role] >= RANK.approver) ? [{
            label: "Signature",
            paint() {
              body.append(el("h2", "", "Your signature"));
              body.lastChild.id = "cx-onboard-title";
              body.append(el("p", "cx-muted", "You approve things in Centra, and each approval is signed. Sign once here and Centra uses it each time; you can still sign fresh on any step. You can skip this and sign when you first approve."));
              state.pad = shell.signaturePad({ saved: state.signature || "", offerSave: false });
              body.append(state.pad.el);
            },
            async save() {
              const value = state.pad ? state.pad.value() : "";
              if (value && value !== state.signature) state.signature = await shell.saveSignature(value);
            },
          }] : []),
          {
            label: "Notices",
            paint() {
              body.append(el("h2", "", "How should Centra tell you things?"));
              body.lastChild.id = "cx-onboard-title";
              body.append(el("p", "cx-muted", "When something needs you (a request to approve, an invoice to issue), it shows under the bell in Centra. By email you can have:"));
              const list = el("div", "cx-choice-list");
              for (const [value, title, sub] of [["instant", "An email each time", "Best if you approve or pay things."], ["daily", "One email a day", "A morning summary of what is waiting."]]) {
                const label = el("label", "cx-choice");
                const radio = Object.assign(el("input"), { type: "radio", name: "cx-digest", value, checked: state.digest === value });
                radio.onchange = () => { state.digest = value; };
                const text = el("span");
                text.append(el("strong", "", title), el("span", "cx-muted", sub));
                label.append(radio, text);
                list.append(label);
              }
              body.append(list);
            },
            async save() {
              await shell.call("PUT", "/api/me", { digest: state.digest }, "");
            },
          },
          {
            label: "Done",
            paint() {
              body.append(el("h2", "", `You're set, ${state.name.trim().split(/\s+/)[0]}`));
              body.lastChild.id = "cx-onboard-title";
              const pages = [];
              for (const [, items] of SECTIONS) for (const [, id, label] of items) if (shell.canSee(id) && id !== "profile") pages.push(label);
              body.append(el("p", "cx-muted", `Your menu shows the pages for your role: ${pages.join(", ")}.`), el("p", "cx-muted", "You can change your name, photo and notices at any time under Your profile."));
            },
            async save() {
              await shell.call("POST", "/api/me/onboarded", {}, "");
            },
          },
        ];

        const paint = () => {
          const step = steps[state.step];
          progress.replaceChildren(...steps.map((x, i) => el("li", i < state.step ? "done" : i === state.step ? "on" : "", x.label)));
          body.replaceChildren();
          step.paint();
          back.hidden = state.step === 0;
          next.textContent = state.step === 0 ? "Get started" : state.step === steps.length - 1 ? "Open Centra" : "Continue";
          say("");
        };
        back.onclick = () => { state.step = Math.max(0, state.step - 1); paint(); };
        next.onclick = async () => {
          next.disabled = true;
          try {
            await steps[state.step].save();
            if (state.step === steps.length - 1) {
              dialog.close();
              return;
            }
            state.step += 1;
            paint();
          } catch (err) {
            say(err.message);
          } finally {
            next.disabled = false;
          }
        };
        dialog.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && event.target.tagName === "INPUT" && event.target.type !== "file") {
            event.preventDefault();
            next.click();
          }
        });
        dialog.addEventListener("close", () => {
          dialog.remove();
          shell.paintAccount();
          resolve();
        }, { once: true });
        document.body.append(dialog);
        paint();
        dialog.showModal();
      });
    },

    /**
     * A form in steps: one question at a time, then a review, then `finish(data)` makes the record
     * and the page opens it as a preview to edit. steps: [{ label, title, lead, render(body, data),
     * check(data) }]; check throws to stay on the step. `skip` offers the full form instead.
     * Resolves with what finish returned, or null if closed.
     */
    stepForm({ title, steps, data, finish, finishLabel = "Create and preview", skip, skipLabel = "Use the full form instead" }) {
      return new Promise((resolve) => {
        let at = 0;
        let result = null;
        const dialog = el("dialog", "cx-dialog cx-wizard");
        dialog.setAttribute("aria-label", title);
        const top = el("div", "cx-wizard-top");
        const heading = el("p", "cx-wizard-eyebrow", title);
        const close = el("button", "cx-icon-btn cx-wizard-close");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.textContent = "×";
        close.onclick = () => dialog.close();
        top.append(heading, close);
        const progress = el("ol", "cx-steps");
        const stepTitle = el("h2", "cx-wizard-title");
        const lead = el("p", "cx-muted cx-wizard-lead");
        const body = el("div", "cx-wizard-body");
        const status = el("p", "cx-status-line");
        const actions = el("div", "cx-dialog-actions");
        const skipBtn = el("button", "cx-link-btn cx-wizard-skip", skipLabel);
        skipBtn.type = "button";
        skipBtn.hidden = !skip;
        skipBtn.onclick = () => {
          result = "skip";
          dialog.close();
        };
        const back = el("button", "cx-btn cx-btn-secondary", "Back");
        back.type = "button";
        const next = el("button", "cx-btn cx-btn-primary", "Continue");
        next.type = "button";
        actions.append(skipBtn, back, next);
        dialog.append(top, progress, stepTitle, lead, body, status, actions);
        const say = (t) => { status.textContent = t || ""; };
        const paint = () => {
          const step = steps[at];
          progress.replaceChildren(...steps.map((x, i) => {
            const li = el("li", i < at ? "done" : i === at ? "on" : "", x.label);
            if (i < at) {
              li.tabIndex = 0;
              li.onclick = () => { at = i; paint(); };
            }
            return li;
          }));
          stepTitle.textContent = step.title || step.label;
          lead.textContent = step.lead || "";
          lead.hidden = !step.lead;
          body.replaceChildren();
          step.render(body, data);
          back.hidden = at === 0;
          next.textContent = at === steps.length - 1 ? finishLabel : "Continue";
          say("");
          const first = body.querySelector("input:not([type=checkbox]):not([type=radio]), select, textarea");
          if (first) setTimeout(() => first.focus());
        };
        back.onclick = () => { at = Math.max(0, at - 1); paint(); };
        next.onclick = async () => {
          next.disabled = back.disabled = true;
          try {
            if (steps[at].check) await steps[at].check(data);
            if (at < steps.length - 1) {
              at += 1;
              paint();
            } else {
              say("Working…");
              result = await finish(data);
              dialog.close();
            }
          } catch (err) {
            say(err.message);
          } finally {
            next.disabled = back.disabled = false;
          }
        };
        dialog.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && event.target.tagName === "INPUT" && !["checkbox", "radio", "file"].includes(event.target.type) && !event.target.closest("[data-no-enter]")) {
            event.preventDefault();
            next.click();
          }
        });
        dialog.addEventListener("close", () => {
          dialog.remove();
          if (result === "skip") Promise.resolve(skip()).then(() => resolve(null), () => resolve(null));
          else resolve(result);
        }, { once: true });
        document.body.append(dialog);
        paint();
        dialog.showModal();
      });
    },

    /** A labelled input for a step form. kind: text | textarea | date | number | select | email. */
    wizField(label, value, { kind = "text", options = [], hint = "", attrs = {}, onInput } = {}) {
      const wrap = el("label", "field cx-wiz-field");
      wrap.append(el("span", "", label));
      let input;
      if (kind === "select") {
        input = el("select");
        for (const [v, l] of options) input.append(new Option(l, v));
      } else if (kind === "textarea") {
        input = el("textarea");
        input.rows = attrs.rows || 3;
      } else {
        input = el("input");
        input.type = kind === "number" ? "text" : kind;
        if (kind === "number") input.inputMode = "decimal";
      }
      for (const [k, v] of Object.entries(attrs)) if (k !== "rows") input.setAttribute(k, v);
      input.value = value ?? "";
      if (onInput) input.addEventListener(kind === "select" ? "change" : "input", () => onInput(input.value, input));
      wrap.append(input);
      if (hint) wrap.append(el("span", "cx-hint", hint));
      return wrap;
    },

    /**
     * A small table of lines (description, qty, unit price) for step forms, with add and remove.
     * lines: [{ description, qty, unitPrice }] (edited in place). Returns the element.
     */
    wizLines(lines, { max = 40, onChange, emptyNote = "No lines yet." } = {}) {
      const box = el("div", "cx-wiz-lines");
      const table = el("div", "cx-wiz-line-list");
      const foot = el("div", "cx-wiz-lines-foot");
      const total = el("strong", "cx-wiz-total");
      const add = el("button", "cx-btn cx-btn-secondary cx-btn-sm", "Add a line");
      add.type = "button";
      const amount = (l) => {
        const q = Number(String(l.qty || "").replace(/,/g, ""));
        const u = Number(String(l.unitPrice || "").replace(/,/g, ""));
        return Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) / 100 : 0;
      };
      const fmt = (n) => n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const sum = () => {
        total.textContent = `Total GHS ${fmt(lines.reduce((t, l) => t + amount(l), 0))}`;
        if (onChange) onChange();
      };
      const paint = () => {
        table.replaceChildren();
        if (!lines.length) table.append(el("p", "cx-muted cx-wiz-empty", emptyNote));
        lines.forEach((l, i) => {
          const row = el("div", "cx-wiz-line");
          row.dataset.noEnter = "";
          const desc = Object.assign(el("input"), { value: l.description || "", placeholder: "What it is for", maxLength: 300 });
          desc.setAttribute("aria-label", `Line ${i + 1} description`);
          const qty = Object.assign(el("input"), { value: l.qty ?? "1", inputMode: "decimal", placeholder: "Qty" });
          qty.setAttribute("aria-label", `Line ${i + 1} quantity`);
          const price = Object.assign(el("input"), { value: l.unitPrice || "", inputMode: "decimal", placeholder: "Unit price" });
          price.setAttribute("aria-label", `Line ${i + 1} unit price in GHS`);
          const lineTotal = el("span", "cx-wiz-line-total", fmt(amount(l)));
          const drop = el("button", "cx-icon-btn cx-wiz-drop", "×");
          drop.type = "button";
          drop.setAttribute("aria-label", `Remove line ${i + 1}`);
          drop.onclick = () => { lines.splice(i, 1); paint(); sum(); };
          const update = () => {
            l.description = desc.value;
            l.qty = qty.value;
            l.unitPrice = price.value;
            lineTotal.textContent = fmt(amount(l));
            sum();
          };
          for (const input of [desc, qty, price]) input.addEventListener("input", update);
          if (l.locked) price.readOnly = true;
          row.append(el("span", "cx-wiz-line-n", String(i + 1)), desc, qty, price, lineTotal, drop);
          table.append(row);
        });
        add.disabled = lines.length >= max;
      };
      add.onclick = () => {
        lines.push({ description: "", qty: "1", unitPrice: "" });
        paint();
        sum();
        const inputs = table.querySelectorAll(".cx-wiz-line input:first-of-type");
        if (inputs.length) inputs[inputs.length - 1].focus();
      };
      const head = el("div", "cx-wiz-line cx-wiz-line-head");
      head.append(el("span", "", "#"), el("span", "", "Description"), el("span", "", "Qty"), el("span", "", "Unit (GHS)"), el("span", "", "Total"), el("span", "", ""));
      foot.append(add, total);
      box.append(head, table, foot);
      box.repaint = () => { paint(); sum(); };
      paint();
      sum();
      return box;
    },

    /** A read-only summary list for the review step: [[label, value], ...]. */
    wizSummary(rows) {
      const dl = el("dl", "cx-wiz-summary");
      for (const [k, v] of rows) {
        if (v === undefined || v === null || v === "") continue;
        dl.append(el("dt", "", k), el("dd", "", String(v)));
      }
      return dl;
    },

    /** Your saved signature (a PNG data URL), or "". Cached for the page. */
    async savedSignature(fresh = false) {
      if (fresh || shell.signatureCache === undefined) {
        shell.signatureCache = await shell.call("GET", "/api/me/signature", undefined, "").then((d) => d.signature || "").catch(() => "");
      }
      return shell.signatureCache;
    },

    async saveSignature(dataUrl) {
      const saved = await shell.call("PUT", "/api/me/signature", { signature: dataUrl || "" }, "");
      shell.signatureCache = saved.signature || "";
      return shell.signatureCache;
    },

    /**
     * A signature pad: sign with a finger, pen or mouse. Shows the saved signature when there is one,
     * with "Sign again" to draw a new one. pad.value() gives a trimmed PNG data URL, or "" if empty.
     * Options: saved (data URL to start from), offerSave (show "Save as my signature").
     */
    signaturePad({ saved = "", offerSave = true, label = "Your signature" } = {}) {
      const box = el("div", "cx-sign");
      const head = el("div", "cx-sign-head");
      head.append(el("span", "cx-sign-label", label));
      const tools = el("span", "cx-sign-tools");
      const clear = el("button", "cx-link-btn", "Clear");
      clear.type = "button";
      const again = el("button", "cx-link-btn", "Sign again");
      again.type = "button";
      tools.append(again, clear);
      head.append(tools);
      const area = el("div", "cx-sign-area");
      const canvas = el("canvas");
      canvas.setAttribute("aria-label", "Sign here");
      canvas.setAttribute("role", "img");
      const line = el("span", "cx-sign-line", "Sign above the line");
      const shown = el("img", "cx-sign-saved");
      shown.alt = "Your saved signature";
      area.append(canvas, line, shown);
      const keepWrap = el("label", "withhold cx-sign-keep");
      const keep = Object.assign(el("input"), { type: "checkbox", checked: !saved });
      keepWrap.append(keep, document.createTextNode(" Save as my signature for next time"));
      keepWrap.hidden = !offerSave;
      box.append(head, area, keepWrap);

      const pen = canvas.getContext("2d");
      let drawn = false;
      let usingSaved = Boolean(saved);
      let last = null;
      const size = () => {
        const ratio = Math.max(1, window.devicePixelRatio || 1);
        const w = area.clientWidth || 420;
        const h = area.clientHeight || 140;
        if (canvas.width === Math.round(w * ratio) && canvas.height === Math.round(h * ratio)) return;
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
        pen.setTransform(ratio, 0, 0, ratio, 0, 0);
        pen.lineCap = "round";
        pen.lineJoin = "round";
        pen.strokeStyle = "#0b1f3a";
        drawn = false;
      };
      const mode = () => {
        box.classList.toggle("has-saved", usingSaved);
        shown.hidden = !usingSaved;
        canvas.hidden = usingSaved;
        line.hidden = usingSaved;
        again.hidden = !usingSaved;
        clear.hidden = false;
        if (usingSaved) shown.src = saved;
        keepWrap.hidden = !offerSave || usingSaved;
      };
      const pos = (event) => {
        const r = canvas.getBoundingClientRect();
        return { x: event.clientX - r.left, y: event.clientY - r.top, p: event.pressure || 0.5 };
      };
      canvas.addEventListener("pointerdown", (event) => {
        size();
        canvas.setPointerCapture(event.pointerId);
        last = pos(event);
        pen.beginPath();
        pen.arc(last.x, last.y, 1.1, 0, Math.PI * 2);
        pen.fillStyle = "#0b1f3a";
        pen.fill();
        drawn = true;
        event.preventDefault();
      });
      canvas.addEventListener("pointermove", (event) => {
        if (!last) return;
        const now = pos(event);
        const dist = Math.hypot(now.x - last.x, now.y - last.y);
        // Faster strokes come out thinner, like ink.
        pen.lineWidth = Math.max(1.2, Math.min(3.2, 3.4 - dist * 0.06));
        pen.beginPath();
        pen.moveTo(last.x, last.y);
        pen.quadraticCurveTo(last.x, last.y, (last.x + now.x) / 2, (last.y + now.y) / 2);
        pen.lineTo(now.x, now.y);
        pen.stroke();
        last = now;
        event.preventDefault();
      });
      const stop = () => { last = null; };
      canvas.addEventListener("pointerup", stop);
      canvas.addEventListener("pointercancel", stop);
      canvas.style.touchAction = "none";
      // Clear wipes the box: a drawing, or the saved signature shown in it (to sign afresh).
      clear.onclick = () => {
        if (usingSaved) {
          usingSaved = false;
          keep.checked = true;
          mode();
          requestAnimationFrame(size);
        }
        pen.clearRect(0, 0, canvas.width, canvas.height);
        drawn = false;
      };
      again.onclick = () => {
        usingSaved = false;
        keep.checked = true;
        mode();
        requestAnimationFrame(size);
      };
      mode();
      requestAnimationFrame(size);

      /** Crop to the ink and scale to at most 600 x 200, so it is small enough to stamp on each step. */
      const trimmed = () => {
        const { width, height } = canvas;
        const pixels = pen.getImageData(0, 0, width, height).data;
        let minX = width, minY = height, maxX = -1, maxY = -1;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            if (pixels[(y * width + x) * 4 + 3] > 10) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX < 0) return "";
        const pad = 6;
        minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
        maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
        const w = maxX - minX + 1;
        const h = maxY - minY + 1;
        const scale = Math.min(1, 600 / w, 200 / h);
        const out = el("canvas");
        out.width = Math.max(1, Math.round(w * scale));
        out.height = Math.max(1, Math.round(h * scale));
        const ctx = out.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(canvas, minX, minY, w, h, 0, 0, out.width, out.height);
        return out.toDataURL("image/png");
      };
      return {
        el: box,
        /** The signature to send: the saved one, or what was drawn ("" when nothing). */
        value() {
          if (usingSaved) return saved;
          return drawn ? trimmed() : "";
        },
        /** After a successful step: keep the new drawing as the saved signature if asked. */
        async remember(dataUrl) {
          if (!offerSave || usingSaved || !keep.checked || !dataUrl) return;
          saved = await shell.saveSignature(dataUrl).catch(() => saved);
        },
        reset(newSaved = saved) {
          saved = newSaved;
          usingSaved = Boolean(saved);
          pen.clearRect(0, 0, canvas.width, canvas.height);
          drawn = false;
          keep.checked = !saved;
          mode();
          requestAnimationFrame(size);
        },
      };
    },

    /** Search everything this person can see: records, suppliers, clients and people. */
    openSearch() {
      if (byId("cx-search")) return;
      const dialog = el("dialog", "cx-dialog cx-search");
      dialog.id = "cx-search";
      dialog.setAttribute("aria-label", "Search everything");
      const row = el("label", "cx-search-row");
      const input = el("input");
      input.type = "search";
      input.placeholder = "Search invoices, requests, quotes, orders, suppliers, clients, people";
      input.setAttribute("aria-label", "Search everything");
      input.autocomplete = "off";
      row.append(icon("search"), input, el("kbd", "", "Esc"));
      const results = el("div", "cx-search-results");
      results.setAttribute("role", "listbox");
      const hint = el("p", "cx-search-hint", "Type at least two letters. A number (GMK-2026-003), a client, a payee, a supplier or a colleague.");
      dialog.append(row, results, hint);
      const KIND = { invoice: ["invoices", "Invoice"], quote: ["quotes", "Quote"], expense: ["expenditure", "Expenditure"], request: ["request", "Invoice request"], order: ["orders", "Purchase order"], supplier: ["suppliers", "Supplier"], client: ["people", "Client"], person: ["profile", "Person"] };
      let timer = 0;
      let seq = 0;
      let items = [];
      let at = -1;
      const go = (hit) => {
        if (hit.type === "person") {
          dialog.close();
          shell.personCard(hit);
          return;
        }
        if (hit.unitId && shell.units.some((u) => u.id === hit.unitId)) store((st) => st.setItem(KEY, hit.unitId));
        location.href = shell.pageHref(hit.link);
      };
      const mark = () => items.forEach((b, i) => b.setAttribute("aria-selected", i === at ? "true" : "false"));
      const run = async () => {
        const q = input.value.trim();
        const mine = ++seq;
        if (q.length < 2) {
          results.replaceChildren();
          hint.hidden = false;
          items = [];
          return;
        }
        let data;
        try {
          data = await shell.call("GET", `/api/search?q=${encodeURIComponent(q)}`, undefined, "");
        } catch (err) {
          hint.hidden = false;
          hint.textContent = err.message;
          return;
        }
        if (mine !== seq) return;
        results.replaceChildren();
        items = [];
        at = -1;
        hint.hidden = data.hits.length > 0;
        if (!data.hits.length) {
          hint.textContent = `Nothing matches "${q}".`;
          return;
        }
        let group = "";
        for (const hit of data.hits) {
          const [ico, label] = KIND[hit.type] || ["home", hit.type];
          if (label !== group) {
            group = label;
            results.append(el("p", "cx-search-group", label === "Person" ? "People" : `${label}s`));
          }
          const b = el("button", "cx-search-hit");
          b.type = "button";
          b.setAttribute("role", "option");
          const pic = hit.type === "person" ? shell.personAvatar(hit.id, hit.title) : (() => { const s2 = el("span", "cx-search-ico"); s2.append(icon(ico)); return s2; })();
          const text = el("span", "cx-search-text2");
          text.append(el("strong", "", hit.title), el("span", "", [hit.sub, hit.unitName].filter(Boolean).join(" · ")));
          b.append(pic, text);
          b.onclick = () => go(hit);
          b.onmouseenter = () => { at = items.indexOf(b); mark(); };
          results.append(b);
          items.push(b);
        }
      };
      input.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(run, 180);
      };
      dialog.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && items.length) { event.preventDefault(); at = (at + 1) % items.length; mark(); items[at].scrollIntoView({ block: "nearest" }); }
        if (event.key === "ArrowUp" && items.length) { event.preventDefault(); at = at <= 0 ? items.length - 1 : at - 1; mark(); items[at].scrollIntoView({ block: "nearest" }); }
        if (event.key === "Enter" && items.length) { event.preventDefault(); items[Math.max(0, at)].click(); }
      });
      dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
      input.focus();
    },

    /** A small card for a colleague found in search: photo, name, job title, email. */
    personCard(hit) {
      const dialog = el("dialog", "cx-dialog cx-person");
      const head = el("div", "cx-person-head");
      const pic = shell.personAvatar(hit.id, hit.title);
      pic.classList.add("xl");
      const text = el("div");
      text.append(el("h2", "", hit.title), el("p", "cx-muted", hit.sub));
      head.append(pic, text);
      const mail = el("a", "cx-btn cx-btn-secondary", "Email");
      mail.href = `mailto:${hit.id}`;
      const close = el("button", "cx-btn cx-btn-primary", "Close");
      close.type = "button";
      close.onclick = () => dialog.close();
      const actions = el("div", "cx-dialog-actions");
      actions.append(mail, close);
      dialog.append(head, actions);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
    },

    /** Who has a photo (email → version), loaded once per page. */
    photoMap() {
      if (!shell.photoMapPromise) {
        shell.photoMapPromise = shell.call("GET", "/api/people/photos", undefined, "").then((d) => d.photos || {}).catch(() => ({}));
      }
      return shell.photoMapPromise;
    },

    /** A round avatar for anyone: their photo when they have one, else their initials. */
    personAvatar(email, name = "") {
      const node = el("span", "cx-avatar person");
      const source = name && !String(name).includes("@") ? name : String(email || "").split("@")[0];
      node.textContent = source.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";
      node.title = name || email || "";
      const key = String(email || "").trim().toLowerCase();
      shell.photoMap().then((map) => {
        const version = map[key];
        if (!version) return;
        shell.photoUrl(email, version).then((url) => {
          if (!url) return;
          const img = el("img");
          img.src = url;
          img.alt = "";
          node.replaceChildren(img);
          node.classList.add("has-photo");
        });
      });
      return node;
    },

    /** Show a PDF before it is saved. Resolves true to save, false to close. */
    previewPdf(name, bytes) {
      return new Promise((resolve) => {
        const dialog = el("dialog", "cx-dialog cx-pdf");
        dialog.setAttribute("aria-label", `Preview of ${name}`);
        const top = el("div", "cx-pdf-top");
        top.append(el("strong", "", name));
        const actions = el("div", "cx-pdf-actions");
        const close = el("button", "cx-btn cx-btn-secondary", "Close");
        close.type = "button";
        const save = el("button", "cx-btn cx-btn-primary", window.DeskAuth && window.DeskAuth.isWeb() ? "Download" : "Save and open");
        save.type = "button";
        actions.append(close, save);
        top.append(actions);
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        const frame = el("iframe", "cx-pdf-frame");
        frame.title = `Preview of ${name}`;
        frame.src = `${url}#toolbar=0&navpanes=0&view=FitH`;
        dialog.append(top, frame);
        let answer = false;
        close.onclick = () => dialog.close();
        save.onclick = () => { answer = true; dialog.close(); };
        dialog.addEventListener("close", () => {
          dialog.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          resolve(answer);
        }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
        save.focus();
      });
    },

    /** Every saved PDF is previewed first; closing the preview saves nothing. */
    wrapPdfSaving() {
      if (!window.DeskAuth || window.DeskAuth.previewWrapped) return;
      const original = window.DeskAuth.savePdf;
      window.DeskAuth.savePdf = async (folder, name, bytes) => {
        if (!(await shell.previewPdf(name, bytes))) {
          const stop = new Error("");
          stop.cancelled = true;
          throw stop;
        }
        return original(folder, name, bytes);
      };
      window.DeskAuth.previewWrapped = true;
    },

    /**
     * Do something that can be taken back for a few seconds: `commit` runs after the wait (or when
     * the page closes), `undo` runs if Undo is pressed first. Used for deleting drafts.
     */
    withUndo(message, { commit, undo, seconds = 10 }) {
      let host = byId("cx-toasts");
      if (!host) {
        host = el("div", "cx-toasts");
        host.id = "cx-toasts";
        host.setAttribute("role", "status");
        host.setAttribute("aria-live", "polite");
        document.body.append(host);
      }
      const note = el("div", "cx-toast cx-toast-undo");
      const text = el("span", "", message);
      const back = el("button", "cx-toast-btn", "Undo");
      back.type = "button";
      note.append(text, back);
      host.append(note);
      let done = false;
      const finish = async () => {
        if (done) return;
        done = true;
        removeEventListener("pagehide", finish);
        note.remove();
        try {
          await commit();
        } catch (err) {
          shell.toast(err.message, "warn");
          if (undo) await undo();
        }
      };
      const timer = setTimeout(finish, seconds * 1000);
      addEventListener("pagehide", finish);
      back.onclick = async () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        removeEventListener("pagehide", finish);
        note.remove();
        if (undo) await undo();
        shell.toast("Put back.");
      };
    },

    /** Format money inputs with thousands separators once you leave them; plain digits while editing. */
    watchAmounts() {
      if (shell.amountsWatched) return;
      shell.amountsWatched = true;
      const MONEY = ".line-price, #received, #items [data-item=unit], .cx-wiz-line input[aria-label*='unit price'], .cx-dialog input[inputmode=decimal]:not([data-plain]), .cx-wiz-field input[inputmode=decimal]:not([data-plain])";
      const PLAIN = "[data-plain], [aria-label*='quantity' i], [placeholder='Qty'], #discount, #terms";
      const isMoney = (t) => t instanceof HTMLInputElement && t.matches(MONEY) && !t.matches(PLAIN) && !t.readOnly;
      document.addEventListener("focusout", (event) => {
        const t = event.target;
        if (!isMoney(t)) return;
        const raw = t.value.replace(/,/g, "").trim();
        if (!/^\d+(\.\d+)?$/.test(raw)) return;
        t.value = Number(raw).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      });
      document.addEventListener("focusin", (event) => {
        const t = event.target;
        if (!isMoney(t)) return;
        if (/,/.test(t.value)) t.value = t.value.replace(/,/g, "");
      });
    },

    // ---- Keyboard shortcuts --------------------------------------------------------
    SHORTCUTS: [
      ["Ctrl K", "Search everything"],
      ["N", "New invoice, request, quote or order on this page"],
      ["Ctrl S", "Save what you are editing"],
      ["G then C", "Go to Centra, the central dashboard"],
      ["G then H", "Go to Finance home"],
      ["G then T", "Go to the Tracker"],
      ["G then I", "Go to Invoices"],
      ["G then E", "Go to Expenditure"],
      ["G then P", "Go to your profile"],
      ["?", "Show these shortcuts"],
      ["Esc", "Close a dialog or list"],
    ],

    watchKeys() {
      if (shell.keysWatched) return;
      shell.keysWatched = true;
      let leader = 0;
      const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      const visible = (sel) => [...document.querySelectorAll(sel)].find((b) => !b.disabled && b.offsetParent !== null);
      document.addEventListener("keydown", (event) => {
        if (event.defaultPrevented) return;
        const key = event.key.toLowerCase();
        if ((event.ctrlKey || event.metaKey) && key === "s") {
          const save = visible("#save-button, #qt-save, #po-save, #company-save, #profile-save");
          if (save) {
            event.preventDefault();
            save.click();
          }
          return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target) || document.querySelector("dialog[open]")) return;
        if (leader && Date.now() - leader < 1200) {
          leader = 0;
          const go = { c: "hub.html", h: "dashboard.html", t: "tracker.html", i: "index.html", e: "expenditure.html", p: "profile.html" }[key];
          if (go) {
            event.preventDefault();
            location.href = go;
          }
          return;
        }
        if (key === "g") { leader = Date.now(); return; }
        if (event.key === "?") { event.preventDefault(); shell.showShortcuts(); return; }
        if (key === "n") {
          const add = visible("#new-invoice, #new-request, #qt-new, #po-new, #pc-new, #empty-new");
          if (add) {
            event.preventDefault();
            add.click();
          }
        }
      });
    },

    showShortcuts() {
      if (byId("cx-keys")) return;
      const dialog = el("dialog", "cx-dialog cx-keys");
      dialog.id = "cx-keys";
      dialog.setAttribute("aria-labelledby", "cx-keys-title");
      const title = el("h2", "", "Keyboard shortcuts");
      title.id = "cx-keys-title";
      const list = el("dl", "cx-keys-list");
      for (const [k, what] of shell.SHORTCUTS) {
        const dt = el("dt");
        for (const part of k.split(" ")) dt.append(part === "then" ? document.createTextNode(" then ") : el("kbd", "", part));
        list.append(dt, el("dd", "", what));
      }
      const close = el("button", "cx-btn cx-btn-primary", "Close");
      close.type = "button";
      close.onclick = () => dialog.close();
      const actions = el("div", "cx-dialog-actions");
      actions.append(close);
      dialog.append(title, list, actions);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
    },

    // ---- Offline ----------------------------------------------------------------------
    offline: false,

    watchConnection() {
      if (shell.connectionWatched) return;
      shell.connectionWatched = true;
      addEventListener("offline", () => shell.setOffline(true));
      addEventListener("online", () => shell.setOffline(false));
      if (navigator.onLine === false) shell.setOffline(true);
    },

    /** A banner while the connection is down; when it is back, pages save what is waiting. */
    setOffline(down) {
      if (down === shell.offline) return;
      shell.offline = down;
      let bar = byId("cx-offline");
      if (!bar) {
        bar = el("div", "cx-offline");
        bar.id = "cx-offline";
        bar.setAttribute("role", "status");
        bar.setAttribute("aria-live", "polite");
        document.body.append(bar);
      }
      bar.textContent = "You are offline. Keep working: what you change saves when the connection is back.";
      bar.hidden = !down;
      document.body.classList.toggle("cx-is-offline", down);
      if (!down) {
        shell.toast("Back online.");
        dispatchEvent(new Event("centra:online"));
        shell.refreshInbox();
      }
    },

    // ---- Session ending -----------------------------------------------------------------
    watchSession(endsAt) {
      clearTimeout(shell.sessionTimer);
      const end = Date.parse(endsAt || "");
      if (!Number.isFinite(end)) return;
      const warnAt = end - 10 * 60_000 - Date.now();
      if (warnAt > 2 ** 31 - 1) return;
      shell.sessionTimer = setTimeout(() => shell.warnSessionEnding(end), Math.max(0, warnAt));
    },

    warnSessionEnding(end) {
      const at = new Date(end).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      const minutes = Math.max(1, Math.round((end - Date.now()) / 60_000));
      const dialog = el("dialog", "cx-dialog");
      dialog.setAttribute("aria-labelledby", "cx-session-title");
      const title = el("h2", "", `Your sign-in ends in ${minutes} minute${minutes === 1 ? "" : "s"}`);
      title.id = "cx-session-title";
      dialog.append(title, el("p", "cx-muted", `At ${at} Centra signs you out, for safety. Save what you are working on now. To keep going after that, sign in again with a new code.`));
      const save = el("button", "cx-btn cx-btn-secondary", "Save now");
      save.type = "button";
      save.onclick = () => {
        const btn = [...document.querySelectorAll("#save-button, #qt-save, #po-save")].find((b) => !b.disabled && b.offsetParent !== null);
        if (btn) btn.click();
        dialog.close();
      };
      const again = el("button", "cx-btn cx-btn-secondary", "Sign in again now");
      again.type = "button";
      again.onclick = () => byId("sign-out") && byId("sign-out").click();
      const ok = el("button", "cx-btn cx-btn-primary", "OK");
      ok.type = "button";
      ok.onclick = () => dialog.close();
      const actions = el("div", "cx-dialog-actions");
      actions.append(again, save, ok);
      dialog.append(actions);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      shell.queueModal(() => new Promise((resolve) => {
        dialog.addEventListener("close", resolve, { once: true });
        document.body.append(dialog);
        dialog.showModal();
      }));
    },

    // ---- Help tips ---------------------------------------------------------------------
    watchTips() {
      const content = byId("cx-content");
      if (!content || shell.tipsWatched) return;
      shell.tipsWatched = true;
      let timer = 0;
      const run = () => shell.addTips(content);
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(run, 250);
      }).observe(content, { childList: true, subtree: true });
      run();
    },

    /** Put a small "?" after tax and accounting words in labels, headings and totals. */
    addTips(root) {
      const targets = root.querySelectorAll("label > span:first-child, label.field, th, dt, .kpi-label, .dash-card-label, .totals .label, .totals td:first-child, .totals span:first-child, h2, h3, legend");
      let added = 0;
      for (const node of targets) {
        if (added > 40) break;
        if (node.dataset.tipped || node.closest(".cx-tip-pop, dialog.cx-search, .cx-wiz-review-lines, .paying-sheet")) continue;
        // A label with its own text before the box: only that text counts.
        const own = node.tagName === "LABEL" ? [...node.childNodes].find((c) => c.nodeType === 3 && c.textContent.trim()) : null;
        if (node.tagName === "LABEL" && !own) { node.dataset.tipped = "1"; continue; }
        const text = own ? own.textContent : node.textContent || "";
        const found = GLOSSARY.find(([re]) => re.test(text));
        node.dataset.tipped = "1";
        if (!found) continue;
        const [, term, meaning] = found;
        const tip = el("button", "cx-tip", "?");
        tip.type = "button";
        tip.setAttribute("aria-label", `What is ${term}?`);
        tip.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          shell.showTip(tip, term, meaning);
        };
        if (own) own.after(tip);
        else node.append(tip);
        added += 1;
      }
    },

    showTip(anchor, term, meaning) {
      const old = byId("cx-tip-pop");
      if (old) old.remove();
      const pop = el("div", "cx-tip-pop");
      pop.id = "cx-tip-pop";
      pop.setAttribute("role", "tooltip");
      pop.append(el("strong", "", term), el("p", "", meaning));
      document.body.append(pop);
      const box = anchor.getBoundingClientRect();
      const w = Math.min(300, innerWidth - 16);
      pop.style.width = `${w}px`;
      pop.style.left = `${Math.min(Math.max(8, box.left - 20), innerWidth - w - 8)}px`;
      const below = box.bottom + 8 + pop.offsetHeight < innerHeight;
      pop.style.top = `${below ? box.bottom + 8 : Math.max(8, box.top - pop.offsetHeight - 8)}px`;
      const close = (event) => {
        if (event && (pop.contains(event.target) || event.target === anchor)) return;
        pop.remove();
        document.removeEventListener("click", close, true);
        document.removeEventListener("keydown", esc, true);
      };
      const esc = (event) => { if (event.key === "Escape") close(); };
      setTimeout(() => {
        document.addEventListener("click", close, true);
        document.addEventListener("keydown", esc, true);
      });
    },

    // ---- The tour ---------------------------------------------------------------------
    /** A few steps pointing at the parts of Centra this person uses. Once, unless asked again. */
    tour(force) {
      const key = `centra.tour1:${String(shell.email).toLowerCase()}`;
      if (!force && store((st) => st.getItem(key))) return Promise.resolve();
      if (!force && (document.body.dataset.page || "home") !== "home") return Promise.resolve();
      const rank = shell.current ? RANK[shell.current.role] || 0 : 0;
      const steps = [
        [".cx-nav", "Your pages", "The menu shows the pages for your role here. Switch company and it changes to match."],
        ["#cx-side .cx-unit-btn, .cx-top-unit .cx-unit-btn", "Where you are working", "Choose the company or component. Documents and numbers follow it."],
        [".cx-search-btn", "Find anything", "Search invoices, requests, suppliers and people. Press Ctrl K from anywhere."],
        ["#dash-quick", "Start new work", rank >= 4 ? "New invoices, quotes and requests start here, a step at a time." : "Raise an expenditure request or ask finance for an invoice, a step at a time."],
        ...(rank >= 3 ? [["a.cx-nav-link[href='tracker.html']", "Your step", "Everything waiting for you is in the Tracker. Tick several to approve them together, signed once."]] : [["a.cx-nav-link[href='tracker.html']", "Follow your requests", "See where each request is and how long it has waited."]]),
        ["#cx-inbox-button", "Notices", "When something needs you, it shows here and by email. Choose which come by email in your profile."],
        [".cx-user-chip", "You", "Your profile, signature, appearance (light or dark), shortcuts and this tour again."],
      ].filter(([sel]) => {
        const n = document.querySelector(sel);
        return n && n.offsetParent !== null;
      });
      if (!steps.length) return Promise.resolve();
      store((st) => st.setItem(key, "1"));
      let finished = () => {};
      const done = new Promise((resolve) => { finished = resolve; });
      let at = 0;
      const layer = el("div", "cx-tour");
      const ring = el("div", "cx-tour-ring");
      const card = el("div", "cx-tour-card");
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");
      card.setAttribute("aria-labelledby", "cx-tour-title");
      layer.append(ring, card);
      document.body.append(layer);
      const end = () => {
        finished();
        layer.remove();
        removeEventListener("resize", paint);
        document.removeEventListener("keydown", keys, true);
      };
      const keys = (event) => {
        if (event.key === "Escape") end();
        if (event.key === "ArrowRight") next();
        if (event.key === "ArrowLeft" && at > 0) { at -= 1; paint(); }
      };
      const next = () => {
        if (at >= steps.length - 1) return end();
        at += 1;
        paint();
      };
      function paint() {
        const [, title, text] = steps[at];
        const h = el("h2", "", title);
        h.id = "cx-tour-title";
        const skip = el("button", "cx-link-btn", "Skip the tour");
        skip.type = "button";
        skip.onclick = end;
        const go = el("button", "cx-btn cx-btn-primary cx-btn-sm", at === steps.length - 1 ? "Done" : "Next");
        go.type = "button";
        go.onclick = next;
        const row = el("div", "cx-tour-row");
        row.append(el("span", "cx-muted", `${at + 1} of ${steps.length}`), skip, go);
        card.replaceChildren(h, el("p", "", text), row);
        place();
        // The frame may still be sliding into place; measure again once it settles.
        setTimeout(place, 350);
        setTimeout(place, 900);
        go.focus();
      }
      function place() {
        const target = document.querySelector(steps[at][0]);
        if (!target) return;
        const box = target.getBoundingClientRect();
        ring.style.left = `${box.left - 6}px`;
        ring.style.top = `${box.top - 6}px`;
        ring.style.width = `${box.width + 12}px`;
        ring.style.height = `${Math.min(box.height, innerHeight - box.top - 10) + 12}px`;
        const w = Math.min(320, innerWidth - 24);
        card.style.width = `${w}px`;
        const right = box.right + 16 + w < innerWidth;
        const left = right ? box.right + 16 : Math.min(Math.max(12, box.left), innerWidth - w - 12);
        const top = right ? Math.min(Math.max(12, box.top), innerHeight - 200) : Math.min(box.bottom + 16, innerHeight - 200);
        card.style.left = `${left}px`;
        card.style.top = `${top}px`;
      }
      addEventListener("resize", paint);
      document.addEventListener("keydown", keys, true);
      paint();
      return done;
    },

    // ---- Saved views on lists ----------------------------------------------------------
    /**
     * Saved filters for a list: chips to apply a saved view, "Save this view" to keep the current
     * filters under a name. read() gives the filter values; apply(values) sets them. Stored for this
     * person in this browser. The last filters used are remembered too.
     */
    savedViews(host, key, read, apply) {
      const storeKey = `centra.views:${key}:${String(shell.email).toLowerCase()}`;
      const lastKey = `centra.lastview:${key}:${String(shell.email).toLowerCase()}`;
      const load = () => { try { return JSON.parse(store((st) => st.getItem(storeKey)) || "[]"); } catch { return []; } };
      const save = (list) => store((st) => st.setItem(storeKey, JSON.stringify(list.slice(0, 12))));
      const bar = el("div", "cx-views");
      const paint = () => {
        const views = load();
        bar.replaceChildren(el("span", "cx-views-label", "Views"));
        for (const v of views) {
          const chip = el("span", "cx-view-chip");
          const use = el("button", "cx-view-use", v.name);
          use.type = "button";
          use.onclick = () => { apply(v.values); remember(); };
          const drop = el("button", "cx-view-drop", "×");
          drop.type = "button";
          drop.setAttribute("aria-label", `Remove the view ${v.name}`);
          drop.onclick = () => { save(load().filter((x) => x.name !== v.name)); paint(); };
          chip.append(use, drop);
          bar.append(chip);
        }
        const add = el("button", "cx-link-btn", "Save this view");
        add.type = "button";
        add.onclick = async () => {
          const done = await shell.formDialog("Save this view", "Keeps the filters you have now under a name, for this list.", [
            { name: "name", label: "Name", attrs: { required: "", maxlength: "30", placeholder: "e.g. Waiting over a week" }, focus: true },
          ], "Save view", (vals) => vals);
          if (!done || !done.name) return;
          save([...load().filter((x) => x.name !== done.name), { name: done.name, values: read() }]);
          paint();
        };
        bar.append(add);
      };
      const remember = () => store((st) => st.setItem(lastKey, JSON.stringify(read())));
      host.append(bar);
      paint();
      try {
        const last = JSON.parse(store((st) => st.getItem(lastKey)) || "null");
        if (last) apply(last);
      } catch { /* nothing remembered */ }
      return { remember };
    },

    // ---- Live changes ---------------------------------------------------------------------
    /**
     * Every 15 seconds while the window is in front, ask what changed. Someone else's change sends a
     * "centra:changed" event (pages refresh their lists and the open record) and a quiet toast.
     */
    watchChanges() {
      if (shell.changesWatched) return;
      shell.changesWatched = true;
      shell.changesSince = new Date().toISOString();
      const me = String(shell.email).toLowerCase();
      const tick = async () => {
        if (document.visibilityState !== "visible" || shell.offline) return;
        let d;
        try {
          const res = await fetch(`${window.DeskAuth.server}/api/changes?since=${encodeURIComponent(shell.changesSince)}`, { headers: window.DeskAuth.headers() });
          if (!res.ok) return;
          d = await res.json();
        } catch {
          return;
        }
        shell.changesSince = d.now || shell.changesSince;
        const theirs = (d.changes || []).filter((c) => String(c.actor).toLowerCase() !== me);
        if (!theirs.length) return;
        dispatchEvent(new CustomEvent("centra:changed", { detail: theirs }));
        shell.refreshInbox();
      };
      setInterval(tick, 15_000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
    },

    /** Replace the page with a short note when the person's role does not include it. */
    notForRole() {
      const content = byId("cx-content");
      if (!content) return;
      const box = el("section", "cx-empty-page");
      box.append(icon("profile"), el("h2", "", `${shell.pageLabel()} is not part of your role here`), el("p", "cx-muted", `As ${ROLE_LABEL[shell.current.role] || shell.current.role} on ${shell.current.name}, your menu shows the pages for your work. If you need this one, ask an admin to change your role.`));
      const home = el("a", "cx-btn cx-btn-primary", "Back to Centra");
      home.href = "hub.html";
      box.append(home);
      content.replaceChildren(box);
      shell.hideBoot();
    },

    boot(message) {
      let screen = byId("fd-boot");
      if (!screen) {
        screen = el("div");
        screen.id = "fd-boot";
        screen.setAttribute("role", "status");
        screen.setAttribute("aria-live", "polite");
        screen.innerHTML = shell.spinnerMarkup();
        const text = el("p");
        text.id = "fd-boot-text";
        const actions = el("div", "fd-boot-actions");
        actions.id = "fd-boot-actions";
        screen.append(text, actions);
        document.body.append(screen);
      }
      screen.classList.remove("leaving");
      screen.hidden = false;
      const text = byId("fd-boot-text");
      if (text) text.textContent = message || "";
      return screen;
    },

    hideBoot() {
      const screen = byId("fd-boot");
      if (!screen || screen.hidden) return;
      screen.classList.add("leaving");
      setTimeout(() => {
        if (screen.classList.contains("leaving")) screen.hidden = true;
      }, 220);
    },

    /** Centra's mark inside a spinning ring. Also written into each page so it shows before scripts run. */
    spinnerMarkup() {
      return '<div class="fd-spin" aria-hidden="true"><svg class="fd-ring" viewBox="0 0 100 100"><circle class="fd-ring-track" cx="50" cy="50" r="46"/><circle class="fd-ring-arc" cx="50" cy="50" r="46"/></svg><img src="icon.svg" alt=""></div>';
    },

    /** Check for a new version now, from the menu. Says the answer either way. */
    async checkNow() {
      const version = (window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version) || "";
      if (window.DeskAuth && window.DeskAuth.isWeb()) {
        shell.toast(`The web app is always the newest version${version ? ` (${version})` : ""}. Refresh the page to load it.`);
        return;
      }
      shell.toast("Checking for updates…");
      const update = await shell.checkForUpdate();
      if (update.available) shell.offerUpdate(update);
      else if (update.error) shell.toast(`Could not check for updates: ${update.error}`, "warn");
      else shell.toast(`You have the newest version of Centra${version ? `, ${version}` : ""}.`);
    },

    /** Run dialogs one after another, so an update offer never lands on top of What's new. */
    queueModal(open) {
      modalChain = modalChain.then(() => open()).catch(() => undefined);
      return modalChain;
    },

    /** A short message at the bottom of the window that goes away by itself. */
    toast(message, tone = "info") {
      if (!message) return;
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

    /**
     * Where a stored link goes. Pages of the new app ("next/hr/tasks") are its own addresses on
     * the desktop, where it is a bundled file told apart by the part after the #.
     */
    pageHref(link) {
      const m = /^\/?next(\/.*)?$/.exec(String(link || ""));
      if (!m) return link;
      const path = m[1] || "/";
      return window.__TAURI__ ? `next/index.html#${path}` : `/next${path}`;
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
      const writable = shell.units.filter((u) => RANK[u.role] >= RANK.staff);
      if (writable.length === 1) return Promise.resolve(writable[0].id);
      const last = store((st) => st.getItem("centra.lastPart"));
      const preferred = (writable.find((u) => u.id === last) || writable.find((u) => shell.current && u.id === shell.current.id) || {}).id || "";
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
            button.setAttribute("aria-pressed", unit.id === preferred ? "true" : "false");
            if (unit.id === preferred) chosen = unit.id;
            if (RANK[unit.role] < RANK.staff) {
              button.disabled = true;
              button.title = "Your role here does not take new work";
            }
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
        go.disabled = !chosen;
        go.onclick = () => {
          if (chosen) store((st) => st.setItem("centra.lastPart", chosen));
          dialog.close();
          resolve(chosen || null);
        };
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
      const moduleKey = moduleOf(page);
      const mod = MODULES[moduleKey];
      document.body.dataset.module = moduleKey;
      document.body.style.setProperty("--cx-module", mod.accent);
      brand.href = mod.home;
      brand.title = `${mod.title} home`;
      const mark = el("img");
      mark.src = mod.mark;
      mark.alt = "";
      const words = el("span", "cx-brand-words");
      words.append(el("span", "cx-brand-name", "Centra"));
      if (mod.sub) words.append(el("span", "cx-brand-sub cx-module-sub", mod.sub));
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
      if (moduleKey !== "centra") {
        const back = el("a", "cx-nav-link cx-hub-link");
        back.href = "hub.html";
        back.title = "Back to Centra, the central dashboard";
        const hubMark = el("img", "cx-nav-mark");
        hubMark.src = "brand/centra-mark.svg";
        hubMark.alt = "";
        back.append(hubMark, el("span", "cx-nav-text", "All of Centra"));
        nav.append(back);
      }
      for (const [heading, items] of MODULE_SECTIONS[moduleKey]) {
        const visible = items.filter(([, id]) => shell.canSee(id));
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
      if (moduleKey === "centra") {
        nav.append(el("p", "cx-nav-heading", "Modules"));
        for (const key of ["finance", "hr", "procurement"]) {
          const m = MODULES[key];
          const link = el("a", "cx-nav-link");
          link.href = m.home;
          link.title = m.title;
          const img = el("img", "cx-nav-mark");
          img.src = m.mark;
          img.alt = "";
          link.append(img, el("span", "cx-nav-text", m.title));
          nav.append(link);
        }
      }
      const foot = el("div", "cx-side-foot");
      const news = el("a", page === "changes" ? "cx-nav-link on" : "cx-nav-link");
      news.href = "changes.html";
      news.title = "What's new";
      news.append(icon("changes"), el("span", "cx-nav-text", "What's new"));
      const version = window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version;
      const versionLine = el("p", "cx-version", version ? `Version ${version}` : "");
      const checkLink = el("button", "cx-link-btn cx-version-check", "Check for updates");
      checkLink.type = "button";
      checkLink.onclick = () => shell.checkNow();
      versionLine.append(checkLink);
      foot.append(news, versionLine);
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
      const searchButton = el("button", "cx-search-btn");
      searchButton.type = "button";
      searchButton.title = "Search everything (Ctrl+K)";
      searchButton.setAttribute("aria-label", "Search everything");
      searchButton.append(icon("search"), el("span", "cx-search-text", "Search"), el("kbd", "", navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"));
      searchButton.onclick = () => shell.openSearch();
      const refreshButton = el("button", "cx-icon-btn cx-refresh");
      refreshButton.type = "button";
      refreshButton.title = "Refresh (F5)";
      refreshButton.setAttribute("aria-label", "Refresh");
      refreshButton.append(icon("refresh"));
      refreshButton.onclick = () => {
        refreshButton.classList.add("spinning");
        location.reload();
      };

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
      const updates = el("button", "cx-menu-item");
      updates.type = "button";
      updates.append(icon("update"), document.createTextNode("Check for updates"));
      updates.onclick = () => {
        user.open = false;
        shell.checkNow();
      };
      menu.append(updates);
      const themeRow = el("div", "cx-menu-theme");
      themeRow.append(el("span", "", "Appearance"));
      const themeChoices = el("div", "cx-seg");
      themeChoices.setAttribute("role", "radiogroup");
      themeChoices.setAttribute("aria-label", "Appearance");
      for (const [value, label] of [["system", "Auto"], ["light", "Light"], ["dark", "Dark"]]) {
        const b = el("button", "cx-seg-btn", label);
        b.type = "button";
        b.setAttribute("role", "radio");
        const current = (store((st) => st.getItem(THEME_KEY)) || "system") === value;
        b.setAttribute("aria-checked", current ? "true" : "false");
        b.onclick = () => {
          store((st) => st.setItem(THEME_KEY, value));
          applyTheme(value);
          themeChoices.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false"));
        };
        themeChoices.append(b);
      }
      themeRow.append(themeChoices);
      const keys = el("button", "cx-menu-item");
      keys.type = "button";
      keys.append(icon("search"), document.createTextNode("Keyboard shortcuts"));
      keys.onclick = () => { user.open = false; shell.showShortcuts(); };
      const tour = el("button", "cx-menu-item");
      tour.type = "button";
      tour.append(icon("changes"), document.createTextNode("Take the tour"));
      tour.onclick = () => { user.open = false; shell.tour(true); };
      menu.append(themeRow, keys, tour);
      signOut.className = "cx-menu-item danger-item";
      signOut.replaceChildren(icon("signout"), document.createTextNode("Sign out"));
      menu.append(signOut);
      user.append(summary, menu);
      document.addEventListener("click", (event) => {
        if (user.open && !user.contains(event.target)) user.open = false;
        if (!inboxPanel.hidden && !inbox.contains(event.target)) shell.closeInbox();
      });
      actions.append(searchButton, refreshButton, newsButton, inbox, user);
      document.addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          shell.openSearch();
        }
      });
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
      content.setAttribute("role", "main");
      content.tabIndex = -1;
      const skip = el("a", "cx-skip", "Skip to the page");
      skip.href = "#cx-content";
      skip.onclick = (event) => { event.preventDefault(); content.focus(); };
      document.body.prepend(skip);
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
      const everyday = moduleOf(page) === "finance"
        ? [["dashboard.html", "home", "Home"], ["tracker.html", "tracker", "Tracker"], ["request.html", "request", "Requests"], ["expenditure.html", "expenditure", "Spend"], ["insights.html", "insights", "Insights"], ["index.html", "invoices", "Invoices"], ["budget.html", "budget", "Budget"]]
        : [["hub.html", "hub", "Centra"], ["tracker.html", "tracker", "Tracker"], ["org.html", "org", "Organisation"], ["profile.html", "profile", "Profile"]];
      for (const [href, id, label] of everyday.filter(([, id]) => shell.canSee(id)).slice(0, 4)) {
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
      document.querySelectorAll(".cx-avatar").forEach((n) => shell.paintAvatar(n, shell.email, shell.initials(), shell.photoAt));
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

    /** Fill an avatar circle: the person's photo when they have one, else their initials. */
    paintAvatar(node, email, initials, photoAt) {
      node.textContent = initials;
      if (!photoAt || !email) return;
      shell.photoUrl(email, photoAt).then((url) => {
        if (!url) return;
        const img = el("img");
        img.src = url;
        img.alt = "";
        node.replaceChildren(img);
        node.classList.add("has-photo");
      });
    },

    /** A profile photo as an object URL, cached per person and version. */
    photoUrl(email, version = "") {
      const key = `photo:${String(email).toLowerCase()}:${version}`;
      if (!imageCache.has(key)) {
        imageCache.set(key, fetch(`${window.DeskAuth.server}/api/people/photo?email=${encodeURIComponent(email)}`, { headers: window.DeskAuth.headers() })
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => (blob ? URL.createObjectURL(blob) : null))
          .catch(() => null));
      }
      return imageCache.get(key);
    },

    /** A unit's own icon (or the nearest one above it) as an object URL, or null. No bundled fallback. */
    unitPicture(unitId) {
      const key = `unitpic:${unitId}`;
      if (!imageCache.has(key)) {
        imageCache.set(key, fetch(`${window.DeskAuth.server}/api/units/${encodeURIComponent(unitId)}/assets/icon`, { headers: window.DeskAuth.headers() })
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => (blob ? URL.createObjectURL(blob) : null))
          .catch(() => null));
      }
      return imageCache.get(key);
    },

    /** Put the unit's picture into a badge, keeping the letters until (or unless) it loads. */
    paintUnitMark(node, unit) {
      if (!unit) return;
      shell.unitPicture(unit.id).then((url) => {
        if (!url) return;
        const img = el("img");
        img.src = url;
        img.alt = "";
        node.replaceChildren(img);
        node.classList.add("has-picture");
      });
    },

    /**
     * Shrink an image file in the browser before upload. Returns { contentType, data } (base64).
     * `square` crops to the middle square (profile photos); `max` is the longest side in pixels;
     * `limit` is the base64 length the server accepts. Logos stay PNG (sharp edges, transparency).
     */
    async shrinkImage(file, { max = 2048, limit = 1_350_000, square = false, jpeg = false } = {}) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
          i.src = url;
        });
        const side = Math.min(img.width, img.height);
        const sx = square ? (img.width - side) / 2 : 0;
        const sy = square ? (img.height - side) / 2 : 0;
        const sw = square ? side : img.width;
        const sh = square ? side : img.height;
        for (const m of [max, Math.round(max * 0.75), Math.round(max * 0.5), Math.round(max * 0.35)]) {
          const scale = Math.min(1, m / Math.max(sw, sh));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(sw * scale));
          canvas.height = Math.max(1, Math.round(sh * scale));
          const ctx = canvas.getContext("2d");
          ctx.imageSmoothingQuality = "high";
          if (jpeg) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          const type = jpeg ? "image/jpeg" : "image/png";
          const dataUrl = canvas.toDataURL(type, 0.9);
          const data = dataUrl.split(",")[1];
          if (data.length < limit) return { contentType: type, data };
        }
        throw new Error("The image is still too large after shrinking. Use a smaller file.");
      } finally {
        URL.revokeObjectURL(url);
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
        const markNode = button.querySelector(".cx-unit-mark");
        markNode.textContent = unit ? unit.prefix.slice(0, 3) : "–";
        markNode.classList.remove("has-picture");
        shell.paintUnitMark(markNode, unit);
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
        const pic = el("span", "cx-unit-pic");
        pic.append(icon(u.kind));
        shell.paintUnitMark(pic, u);
        name.append(pic, el("span", "", u.name), el("span", "cx-unit-prefix", u.prefix));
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
          location.href = shell.pageHref(n.link || "dashboard.html");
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
      label.title = "Show cedi figures in another currency, for reading only. To bill in USD, EUR or GBP, choose the currency on the invoice itself.";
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
      const snap = el("button", "cx-btn cx-btn-secondary cx-btn-sm cx-snap", "Take a photo");
      snap.type = "button";
      snap.title = "Photograph a receipt with the camera";
      const camera = el("input");
      camera.type = "file";
      camera.accept = "image/*";
      camera.setAttribute("capture", "environment");
      camera.hidden = true;
      const picker = el("input");
      picker.type = "file";
      picker.multiple = true;
      picker.accept = ACCEPT;
      picker.hidden = true;
      const buttons = el("div", "files-buttons");
      buttons.append(snap, add);
      head.append(titles, buttons, picker, camera);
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
        snap.hidden = !canAdd;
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
      snap.onclick = () => camera.click();
      camera.onchange = async () => {
        const file = camera.files[0];
        camera.value = "";
        if (!file) return;
        try {
          say("Preparing the photo…");
          // Phone photos are large; a receipt reads well at 2000 pixels as a JPEG.
          const small = await shell.shrinkImage(file, { max: 2000, limit: 13_000_000, jpeg: true });
          const bytes = Uint8Array.from(atob(small.data), (c) => c.charCodeAt(0));
          const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
          await upload([new File([bytes], `Receipt ${stamp}.jpg`, { type: "image/jpeg" })]);
        } catch (err) {
          say(err.message);
        }
      };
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
        dialog.setAttribute("aria-label", title);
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
            const values = Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, x.type === "checkbox" ? x.checked : x.inputMode === "decimal" ? x.value.trim().replace(/,/g, "") : x.value.trim()]));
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
      box.placeholder = "Write a comment. Type @ to mention someone and let them know.";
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
      // Typing "@" suggests people; Enter, Tab or a click picks one.
      const suggest = el("div", "comment-suggest");
      suggest.hidden = true;
      suggest.setAttribute("role", "listbox");
      box.after(suggest);
      let choices = [];
      let pickAt = 0;
      const token = () => {
        const upto = box.value.slice(0, box.selectionStart);
        const m = /(^|\s)@([^\s@]{0,30})$/.exec(upto);
        return m ? { start: upto.length - m[2].length - 1, text: m[2].toLowerCase() } : null;
      };
      const closeSuggest = () => { suggest.hidden = true; choices = []; };
      const choose = (p) => {
        const t = token();
        if (!t) return closeSuggest();
        const label = `@${p.name || p.email.split("@")[0]}`;
        mentions.set(p.email, label);
        box.value = `${box.value.slice(0, t.start)}${label} ${box.value.slice(box.selectionStart)}`;
        const caret = t.start + label.length + 1;
        box.setSelectionRange(caret, caret);
        closeSuggest();
        box.focus();
      };
      const paintSuggest = () => {
        suggest.replaceChildren(...choices.map((p, i) => {
          const b = el("button", i === pickAt ? "comment-suggest-row on" : "comment-suggest-row");
          b.type = "button";
          b.append(shell.personAvatar(p.email, p.name), el("span", "", p.name || p.email), el("span", "muted small", p.name ? p.email : ""));
          b.onmousedown = (e) => { e.preventDefault(); choose(p); };
          return b;
        }));
      };
      box.addEventListener("input", () => {
        const t = token();
        if (!t || !people) return closeSuggest();
        choices = people.filter((p) => p.email.toLowerCase() !== String(shell.email).toLowerCase() && `${p.name} ${p.email}`.toLowerCase().includes(t.text)).slice(0, 6);
        pickAt = 0;
        suggest.hidden = !choices.length;
        paintSuggest();
      });
      box.addEventListener("keydown", (e) => {
        if (suggest.hidden || !choices.length) return;
        if (e.key === "ArrowDown") { e.preventDefault(); pickAt = (pickAt + 1) % choices.length; paintSuggest(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); pickAt = (pickAt - 1 + choices.length) % choices.length; paintSuggest(); }
        else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(choices[pickAt]); }
        else if (e.key === "Escape") { e.preventDefault(); closeSuggest(); }
      });
      box.addEventListener("blur", () => setTimeout(closeSuggest, 150));

      async function paint() {
        if (!current) return;
        const shown = current;
        const data = await shell.call("GET", `/api/comments?kind=${shown.kind}&record=${encodeURIComponent(shown.id)}`);
        if (current !== shown) return;
        list.replaceChildren();
        for (const c of data.comments) {
          const li = el("li", c.removed ? "comment removed" : "comment");
          const head = el("div", "comment-head");
          head.append(shell.personAvatar(c.author, c.authorName), el("strong", "", c.authorName || c.author), el("span", "muted small", shell.ago(c.createdAt)));
          li.append(head);
          const bodyNode = el("p", "comment-body");
          if (c.removed) bodyNode.textContent = "Comment removed by its author.";
          else {
            // Mentions stand out: "@Name" for each person mentioned.
            const labels = (c.mentions || []).map((m) => {
              const p = (people || []).find((x) => x.email.toLowerCase() === m.toLowerCase());
              return `@${p && p.name ? p.name : m.split("@")[0]}`;
            }).filter(Boolean).sort((a, b) => b.length - a.length);
            let rest = c.body;
            while (rest) {
              let hitAt = -1;
              let hit = "";
              for (const label of labels) {
                const i = rest.indexOf(label);
                if (i >= 0 && (hitAt < 0 || i < hitAt)) { hitAt = i; hit = label; }
              }
              if (hitAt < 0) { bodyNode.append(rest); break; }
              bodyNode.append(rest.slice(0, hitAt), el("span", "comment-mention-tag", hit));
              rest = rest.slice(hitAt + hit.length);
            }
          }
          li.append(bodyNode);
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
      const cc = Object.assign(el("input"), { type: "text", placeholder: "e.g. md@client.com, procurement@client.com", maxLength: 500 });
      cc.setAttribute("autocomplete", "off");
      const ccWrap = el("label", "field");
      ccWrap.append("Copy to (optional, up to five, separated by commas)", cc);
      // Paystack: clients can pay from the email, so the link is in by default when it is set up.
      const pay = Object.assign(el("input"), { type: "checkbox", checked: Boolean(d.canPayOnline) });
      const payWrap = el("label", "withhold");
      payWrap.append(pay, " Include a Pay online button (mobile money, card or bank). A new link replaces any earlier one.");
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
      form.append(toWrap, ccWrap, noteWrap, payWrap, el("h3", "", "The message"), preview);
      if (data.emails.length) form.append(el("h3", "", "Sent before"), history);
      form.append(msg, actions);
      dialog.append(form);
      form.onsubmit = async (event) => {
        event.preventDefault();
        send.disabled = true;
        msg.textContent = "Sending…";
        try {
          const body = { kind, to: to.value.trim(), cc: cc.value.trim(), note: note.value.trim(), payLink: pay.checked };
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
    const pad = S.signaturePad({ saved: await S.savedSignature() });
    const done = await S.formDialog(`${step[1]} ${r.number}?`, lead, [
      { name: "choice", label: "Your answer", options: [[step[0], step[1]], ["sendBack", "Send back to the requester"]] },
      { name: "decision", label: "Comment (needed to send back)", attrs: { maxlength: "300" }, value: "Ok", focus: true },
      { node: pad.el },
    ], "Save", async (v) => {
      if (v.choice === "sendBack" && (!v.decision || v.decision === "Ok")) throw new Error("Say what needs correcting before sending it back.");
      const signature = v.choice === "sendBack" ? "" : pad.value();
      if (v.choice !== "sendBack" && !signature) throw new Error(`Sign to ${step[1].toLowerCase()} it.`);
      const saved = await S.call("POST", `/api/expenses/${n.recordId}/act`, { action: v.choice, decision: v.decision, signature }, n.unitId);
      await pad.remember(signature);
      return saved;
    });
    if (done) {
      S.toast(`${r.number}: ${done.status === "returned" ? "sent back" : "done"}.`);
      S.refreshInbox();
    }
  };
})();

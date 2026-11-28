// Shared by every page: the unit the person is working in, the unit switcher, the page
// navigation, role checks, unit images, and where PDFs are saved.
(function () {
  const RANK = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };
  const KEY = "financeDesk.unit";
  const byId = (id) => document.getElementById(id);
  const imageCache = new Map();

  const shell = {
    units: [],
    current: null,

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
      if (!res.ok) throw new Error(data.error || "Finance Desk could not do that.");
      return data;
    },

    /** Load the units this person can see and pick the one to work in. */
    async load() {
      const me = await shell.call("GET", "/api/me", undefined, "");
      shell.units = me.units || [];
      const saved = localStorage.getItem(KEY);
      shell.current =
        shell.units.find((u) => u.id === saved) ||
        shell.units.find((u) => u.kind === "component" && RANK[u.role] >= RANK.staff) ||
        shell.units.find((u) => u.kind !== "holding") ||
        shell.units[0] ||
        null;
      if (shell.current) localStorage.setItem(KEY, shell.current.id);
      shell.render(me.email);
      shell.checkForUpdate();
      return shell.current;
    },

    /** Once per session: ask the release feed for a newer version and offer it. */
    async checkForUpdate() {
      if (!window.__TAURI__ || sessionStorage.getItem("financeDesk.updateChecked")) return;
      sessionStorage.setItem("financeDesk.updateChecked", "1");
      let info;
      try {
        info = await window.__TAURI__.core.invoke("check_update");
      } catch {
        return; // offline or the feed is unreachable: try again next session
      }
      if (!info || !info.available) return;
      const bar = document.createElement("div");
      bar.className = "update-bar";
      bar.setAttribute("role", "status");
      const text = document.createElement("span");
      text.textContent = `Finance Desk ${info.available} is available (you have ${info.current}).`;
      const install = document.createElement("button");
      install.type = "button";
      install.className = "fd-btn";
      install.textContent = "Install and restart";
      const later = document.createElement("button");
      later.type = "button";
      later.className = "fd-btn quiet";
      later.textContent = "Later";
      later.onclick = () => bar.remove();
      install.onclick = async () => {
        install.disabled = true;
        later.disabled = true;
        text.textContent = `Downloading Finance Desk ${info.available}… Windows may ask to allow the installer.`;
        try {
          await window.__TAURI__.core.invoke("install_update");
        } catch (err) {
          text.textContent = String(err && err.message ? err.message : err);
          later.disabled = false;
        }
      };
      bar.append(text, install, later);
      document.body.prepend(bar);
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
      const clean = below.map((n) => n.replace(/[^\p{L}\p{N} &\-_,'()]/gu, "").trim() || "Unit");
      return [...clean.slice(-3), kind];
    },  };

  window.DeskShell = shell;
})();

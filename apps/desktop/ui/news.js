// What's new: one source (changelog.json), four places it shows.
//   1. A dialog after sign-in, once per release, for each person on this computer.
//   2. A button in the top bar with a dot while something is unread.
//   3. A "Latest update" card on Home.
//   4. The full timeline on the What's new page.
// The rules (what counts as unseen, grouping, ordering) live in logic.js and are tested.
(function () {
  "use strict";

  const LEGACY_KEY = "centra.seenVersion";
  let notes = null;

  const L = () => window.DeskLogic;
  const version = () => (window.FINANCE_DESK_CONFIG && window.FINANCE_DESK_CONFIG.version) || "";
  const keyFor = (email) => `centra.seen:${String(email || "").trim().toLowerCase()}`;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function store(fn) {
    try {
      return fn(localStorage);
    } catch {
      return null;
    }
  }

  function longDate(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y) return iso || "";
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  }

  const news = {
    /** Fetched once per page, even when several parts ask at the same moment. */
    load() {
      if (!notes) {
        notes = fetch("changelog.json", { cache: "no-store" })
          .then((res) => res.json())
          .catch(() => []);
      }
      return notes;
    },

    /** The last release this person saw here. Carries over the old shared key once. */
    lastSeen(email) {
      return store((s) => s.getItem(keyFor(email)) || s.getItem(LEGACY_KEY)) || "";
    },

    markSeen(email, seen = version()) {
      store((s) => s.setItem(keyFor(email), seen));
      news.paintBadge(email);
    },

    async unseen(email) {
      return L().unseenReleases(await news.load(), news.lastSeen(email), version());
    },

    /** Show the dot on the top-bar button while something is unread. */
    async paintBadge(email) {
      const button = document.getElementById("cx-news-button");
      if (!button) return;
      const count = (await news.unseen(email)).length;
      button.classList.toggle("has-unread", count > 0);
      button.setAttribute("aria-label", count ? `What's new: ${count} unread` : "What's new");
    },

    /** After sign-in: open the dialog if this person has not seen the release they are running. */
    async showIfNew(email) {
      const fresh = await news.unseen(email);
      await news.paintBadge(email);
      if (!fresh.length) return;
      await news.dialog(fresh, email);
    },

    /** The dialog. Newest release in full; older unseen ones listed under it. */
    dialog(releases, email) {
      return new Promise((resolve) => {
        const [latest, ...older] = releases;
        const dialog = el("dialog", "cx-news");
        dialog.setAttribute("aria-labelledby", "cx-news-title");
        const head = el("header", "cx-news-head");
        head.append(el("p", "cx-eyebrow", `What's new · ${longDate(latest.date)}`));
        const title = el("h2", "", latest.title || `Centra ${latest.version}`);
        title.id = "cx-news-title";
        head.append(title, el("p", "cx-news-version", `Version ${latest.version}`));
        const body = el("div", "cx-news-body");
        body.append(news.groups(latest));
        if (older.length) {
          const more = el("details", "cx-news-older");
          more.append(el("summary", "", `Also since your last visit: ${older.map((r) => r.version).join(", ")}`));
          for (const release of older) {
            more.append(el("h3", "", `${release.title || `Centra ${release.version}`} · ${release.version}`), news.groups(release));
          }
          body.append(more);
        }
        const actions = el("footer", "cx-news-actions");
        const all = el("a", "cx-btn cx-btn-secondary", "See all updates");
        all.href = "changes.html";
        const done = el("button", "cx-btn cx-btn-primary", "Got it");
        done.type = "button";
        done.onclick = () => dialog.close();
        actions.append(all, done);
        dialog.append(head, body, actions);
        dialog.addEventListener("close", () => {
          news.markSeen(email);
          dialog.remove();
          resolve();
        }, { once: true });
        all.addEventListener("click", () => news.markSeen(email));
        document.body.append(dialog);
        dialog.showModal();
        done.focus();
      });
    },

    /** New / Improved / Fixed lists for one release. */
    groups(release) {
      const wrap = el("div", "cx-change-groups");
      for (const group of L().groupItems(release)) {
        const section = el("section", `cx-change-group ${group.kind}`);
        section.append(el("h4", "", group.label));
        const list = el("ul");
        for (const item of group.items) list.append(el("li", "", item.text));
        section.append(list);
        wrap.append(section);
      }
      return wrap;
    },

    /** Home: the latest release in a card, with a link to the rest. */
    async renderLatest(host, email) {
      if (!host) return;
      const list = await news.load();
      const latest = list.find((r) => L().compareVersions(r.version, version()) <= 0);
      if (!latest) {
        host.hidden = true;
        return;
      }
      const unread = (await news.unseen(email)).length > 0;
      host.hidden = false;
      host.replaceChildren();
      const head = el("div", "cx-card-head");
      const titles = el("div");
      titles.append(el("p", "cx-eyebrow", `Latest update · ${longDate(latest.date)}`), el("h2", "", latest.title || `Centra ${latest.version}`));
      head.append(titles);
      if (unread) head.append(el("span", "cx-pill cx-pill-info", "New"));
      const groups = L().groupItems(latest);
      const lines = el("ul", "cx-news-summary");
      for (const group of groups) {
        for (const item of group.items.slice(0, 2)) {
          const li = el("li");
          li.append(el("span", `cx-kind ${group.kind}`, group.label), document.createTextNode(item.text));
          lines.append(li);
        }
      }
      const link = el("a", "cx-link", `Read all of version ${latest.version}`);
      link.href = "changes.html";
      host.append(head, lines, link);
    },

    /** The What's new page: every release, newest first, as a timeline. */
    async renderTimeline(host, email) {
      const list = (await news.load()).filter((r) => L().compareVersions(r.version, version()) <= 0);
      const seen = news.lastSeen(email);
      host.replaceChildren();
      host.className = "cx-timeline";
      if (!list.length) {
        host.append(el("p", "cx-muted", "No release notes yet."));
        return;
      }
      for (const release of list) {
        const item = el("article", "cx-release");
        const marker = el("div", "cx-release-marker");
        const card = el("div", "cx-card");
        const head = el("div", "cx-card-head");
        const titles = el("div");
        titles.append(el("p", "cx-eyebrow", `${longDate(release.date)} · Version ${release.version}`), el("h2", "", release.title || `Centra ${release.version}`));
        head.append(titles);
        if (release.version === version()) head.append(el("span", "cx-pill cx-pill-success", "You have this"));
        if (!seen || L().compareVersions(release.version, seen) > 0) head.append(el("span", "cx-pill cx-pill-info", "New"));
        card.append(head, news.groups(release));
        item.append(marker, card);
        host.append(item);
      }
      news.markSeen(email);
    },
  };

  window.DeskNews = news;
})();

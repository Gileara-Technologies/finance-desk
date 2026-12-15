/*
 * Layout check. Run it on the app itself (signed in, dev server or preview), once per screen width:
 * 375, 700, 1024, 1280 and 1600. Paste this file into the browser console, then read
 * window.layoutReport when it says done. An empty report is a pass.
 * It opens every page and each of its tabs, and measures what is on screen:
 *   gap      a filter row that stops short of the edge
 *   narrow   a filter control too small to read
 *   uneven   filter controls of different heights
 *   overlap  two controls on top of each other
 *   spill    text against or past the edge of its card
 *   wrapped  a button label broken over two lines
 *   sideways the page itself scrolls sideways
 *   overflow a table wider than its box (the table rule: it must fit, see lib/fitTables.ts)
 *   collide  a table cell running into its neighbour
 *   squeezed text crushed into a sliver
 * Pages with no data show little, and pop-up forms and single records are not opened.
 */
(async () => {
  const ROUTES = ["","changes","finance","finance/bank","finance/books","finance/budget","finance/expenditure","finance/group","finance/insights","finance/internal-billing","finance/invoices","finance/online","finance/payables","finance/payroll","finance/petty","finance/quotes","finance/request","finance/settings","finance/statements","finance/tax","finance/tracker","help","hr","hr/approvals","hr/attendance","hr/cases","hr/changes","hr/checklists","hr/contract-templates","hr/contracts","hr/documents","hr/id-cards","hr/interviews","hr/leave","hr/leave/approvals","hr/leave/calendar","hr/leave/settings","hr/lifecycle","hr/lines","hr/me","hr/open-roles","hr/pay","hr/people","hr/people/new","hr/performance","hr/recruitment","hr/reports","hr/reviews","hr/tasks","hr/team","hr/timesheets","hr/training","hr/training/me","integrations","inventory","inventory/assets","inventory/movements","inventory/requisitions","inventory/stock","inventory/stocktakes","org","people","procurement","procurement/approvals","procurement/frameworks","procurement/orders","procurement/policy","procurement/reports","procurement/requisitions","procurement/requisitions/new","procurement/sourcing","procurement/suppliers","profile","projects","projects/archive","projects/board","projects/feedback","projects/notifications","projects/projects","projects/roadmap","projects/tasks","projects/teams"];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // checkVisibility also leaves out the inside of a closed <details>.
  const shown = (el) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true });
  const name = (el) => (el.getAttribute("aria-label") || el.id || el.textContent || el.tagName).trim().slice(0, 30);
  const scrolls = (el) => {
    for (let e = el; e && e.tagName !== "MAIN"; e = e.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(e).overflowX)) return true;
    }
    return false;
  };

  function measure() {
    const bad = new Set();
    const main = document.querySelector("main");
    if (!main) return [];
    if (document.documentElement.scrollWidth > innerWidth + 1 || main.scrollWidth > main.clientWidth + 1) bad.add("sideways");

    for (const row of main.querySelectorAll(".cx-filter-fields")) {
      const box = row.getBoundingClientRect();
      const lines = [];
      for (const child of [...row.children].filter(shown)) {
        const r = child.getBoundingClientRect();
        let line = lines.find((l) => r.top < l.bottom - 4 && r.bottom > l.top + 4);
        if (!line) lines.push((line = { top: r.top, bottom: r.bottom, right: 0, field: null }));
        line.bottom = Math.max(line.bottom, r.bottom);
        line.right = Math.max(line.right, r.right);
        if (child.matches("select, input:not([type=checkbox]), :has(select, input:not([type=checkbox]), [role=combobox])")) line.field = child;
      }
      for (const l of lines) if (l.field && box.right - l.right > 48) bad.add("gap after " + name(l.field) + " (" + Math.round(box.right - l.right) + "px)");
    }

    for (const bar of main.querySelectorAll(".cx-filter")) {
      const controls = [...bar.querySelectorAll("select, input:not([type=checkbox], [type=radio], [type=file]), [role=combobox]")].filter(shown);
      for (const c of controls) if (c.type !== "number" && c.getBoundingClientRect().width < 130) bad.add("narrow " + name(c));
      if (new Set(controls.map((c) => Math.round(c.getBoundingClientRect().height))).size > 1) bad.add("uneven controls in " + name(controls[0]));
    }

    const hit = [...main.querySelectorAll("button, a, select, input, [role=combobox]")].filter((e) => shown(e) && !scrolls(e) && !e.closest("table, .sr-only"));
    const rects = hit.map((e) => e.getBoundingClientRect());
    hit.forEach((a, i) => {
      for (let j = i + 1; j < hit.length; j++) {
        const x = Math.min(rects[i].right, rects[j].right) - Math.max(rects[i].left, rects[j].left);
        const y = Math.min(rects[i].bottom, rects[j].bottom) - Math.max(rects[i].top, rects[j].top);
        if (x > 4 && y > 4 && !a.contains(hit[j]) && !hit[j].contains(a)) bad.add("overlap " + name(a) + " / " + name(hit[j]));
      }
      const label = a.textContent.trim();
      // Rows that act as buttons, and round initials, are meant to be tall.
      if (a.tagName === "BUTTON" && label.length > 3 && ![...a.children].some((c) => c.tagName !== "svg") && rects[i].height > 44) bad.add("wrapped " + name(a));
    });

    for (const card of main.querySelectorAll("[data-card], .cx-filter")) {
      const box = card.getBoundingClientRect();
      const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement;
        if (!n.textContent.trim() || el.closest("table, option, .sr-only, [role=tablist], .truncate, [class*=line-clamp]") || scrolls(el)) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        if (r.width && (r.left - box.left < 9 || box.right - r.right < 9)) bad.add("spill " + n.textContent.trim().slice(0, 30));
      }
    }
    for (const table of main.querySelectorAll("table")) {
      if (!shown(table) || table.closest(".markdown, [data-no-fit], .sr-only")) continue;
      const over = table.offsetWidth - table.parentElement.clientWidth;
      if (over > 1) bad.add("overflow " + (table.tHead?.textContent ?? name(table)).trim().slice(0, 30) + " (" + over + "px)");
    }
    for (const cell of main.querySelectorAll("tbody td")) {
      if (!shown(cell)) continue;
      const box = cell.getBoundingClientRect();
      for (const el of cell.querySelectorAll("*")) {
        if (!shown(el) || el.closest(".truncate, .sr-only")) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.right > box.right + 2) bad.add("collide " + name(el));
      }
    }

    for (const el of main.querySelectorAll("p, li, dd")) {
      if (!shown(el) || scrolls(el) || el.closest("table") || el.querySelector("p, div, ul")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 110 && el.textContent.trim().length > 40) bad.add("squeezed " + name(el));
    }
    return [...bad].slice(0, 8);
  }

  const report = (window.layoutReport = {});
  for (const route of ROUTES) {
    history.pushState({}, "", "/next/" + route);
    dispatchEvent(new PopStateEvent("popstate"));
    await wait(1300);
    const found = measure();
    if (found.length) report["/" + route] = found;
    const tabs = [...document.querySelectorAll("main [role=tab], [data-page-header] [role=tab]")].length;
    for (let i = 1; i < tabs; i++) {
      const tab = [...document.querySelectorAll("main [role=tab], [data-page-header] [role=tab]")][i];
      if (!tab) break;
      tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      tab.click();
      await wait(700);
      const more = measure();
      if (more.length) report["/" + route + " › " + name(tab)] = more;
    }
  }
  window.layoutReport.done = ROUTES.length + " pages at " + innerWidth + "px";
})();

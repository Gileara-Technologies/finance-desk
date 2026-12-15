// Card spacing check: run in the browser console on the built app (see docs/UX-PRINCIPLES.md, "Card spacing").
// Reports pairs of stacked cards that sit closer than the minimum gap (12px), page by page.
(async () => {
  const ROUTES = ["","changes","finance","finance/bank","finance/books","finance/budget","finance/expenditure","finance/group","finance/insights","finance/internal-billing","finance/invoices","finance/online","finance/payables","finance/payroll","finance/petty","finance/quotes","finance/request","finance/settings","finance/statements","finance/tax","finance/tracker","help","hr","hr/approvals","hr/attendance","hr/cases","hr/changes","hr/checklists","hr/contract-templates","hr/contracts","hr/documents","hr/id-cards","hr/interviews","hr/leave","hr/leave/approvals","hr/leave/calendar","hr/leave/settings","hr/lifecycle","hr/lines","hr/me","hr/open-roles","hr/pay","hr/people","hr/people/new","hr/performance","hr/recruitment","hr/reports","hr/reviews","hr/tasks","hr/team","hr/timesheets","hr/training","hr/training/me","integrations","inventory","inventory/assets","inventory/movements","inventory/requisitions","inventory/stock","inventory/stocktakes","org","people","procurement","procurement/approvals","procurement/frameworks","procurement/orders","procurement/policy","procurement/reports","procurement/requisitions","procurement/requisitions/new","procurement/sourcing","procurement/suppliers","profile","projects","projects/archive","projects/board","projects/feedback","projects/notifications","projects/projects","projects/roadmap","projects/tasks","projects/teams"];
  const MIN = 11.5; // stat tiles inside one strip are 12px apart on purpose
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true });
  const num = (v) => parseFloat(v) || 0;
  const isCard = (el) => {
    const s = getComputedStyle(el);
    if (!/^(DIV|SECTION|ASIDE|ARTICLE|FORM|UL)$/.test(el.tagName)) return false;
    if (num(s.borderTopWidth) < 0.3 || num(s.borderTopLeftRadius) < 10 || s.backgroundColor === "rgba(0, 0, 0, 0)") return false;
    const r = el.getBoundingClientRect();
    return r.width > 120 && r.height > 36;
  };
  const report = (window.cardGapReport = {});
  for (const route of ROUTES) {
    history.pushState({}, "", "/next/" + route);
    dispatchEvent(new PopStateEvent("popstate"));
    await wait(1100);
    const main = document.querySelector("main");
    if (!main) continue;
    const cards = [...main.querySelectorAll("div,section,aside,article,form,ul")].filter((e) => shown(e) && isCard(e));
    const rects = cards.map((c) => c.getBoundingClientRect());
    const bad = [];
    for (let i = 0; i < cards.length; i++) {
      for (let j = 0; j < cards.length; j++) {
        if (i === j || cards[i].contains(cards[j]) || cards[j].contains(cards[i])) continue;
        const a = rects[i], b = rects[j];
        const gap = b.top - a.bottom;
        if (gap < -1 || gap >= MIN) continue;
        const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        if (overlap < Math.min(a.width, b.width) * 0.5) continue;
        bad.push(Math.round(gap) + "px: " + (cards[i].textContent || "").trim().slice(0, 24) + " / " + (cards[j].textContent || "").trim().slice(0, 24));
      }
    }
    if (bad.length) report["/" + route] = [...new Set(bad)].slice(0, 6);
  }
  report.done = ROUTES.length + " pages at " + innerWidth + "px";
})();

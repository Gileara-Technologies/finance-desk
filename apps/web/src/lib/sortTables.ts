/**
 * Lets any table be sorted by clicking a column heading, using the text on screen.
 * DataGrid columns that sort themselves (their heading holds a button) are left to the grid.
 * ponytail: sorts the rows that are on screen only, so a paged list sorts its current page;
 * move a table to DataGrid with a sortValue when it needs more than that.
 */
import { cellText } from "./fitTables";

type Sort = { col: number; dir: 1 | -1; original: HTMLTableRowElement[] };

const sorts = new WeakMap<HTMLTableElement, Sort>();

/** A figure or a date becomes a number; anything else stays text. */
export function sortValue(text: string): number | string {
  const t = text.trim();
  const figure = t.replace(/GHS|GH₵|[,%\s]/g, "").replace(/^\((.*)\)$/, "-$1").replace(/^[−+]/, (s) => (s === "+" ? "" : "-"));
  if (/^-?\d+(\.\d+)?$/.test(figure)) return Number(figure);
  if (/^(\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]{3,} \d{4})/.test(t)) {
    const at = Date.parse(t.replace(/\bSept\b/, "Sep"));
    if (!Number.isNaN(at)) return at;
  }
  return t;
}

export function compareCells(a: string, b: string, dir: 1 | -1): number {
  const empty = (s: string) => /^\s*[—–-]?\s*$/.test(s);
  // Blank cells stay at the foot whichever way the column runs.
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
  const x = sortValue(a);
  const y = sortValue(b);
  if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
  return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" }) * dir;
}

const headings = (table: HTMLTableElement) => [...(table.tHead?.rows[table.tHead.rows.length - 1]?.cells ?? [])];

/** A record list can be re-ordered. A form, a grouped statement or a running balance cannot. */
function sortable(table: HTMLTableElement): boolean {
  const body = table.tBodies[0];
  if (!table.tHead || table.tBodies.length !== 1 || !body || body.rows.length < 2 || table.closest("[data-no-sort], .markdown")) return false;
  if (body.querySelector('input:not([type="checkbox"], [type="radio"]), select, textarea, [colspan]')) return false;
  return !headings(table).some((th) => /balance/i.test(th.textContent ?? ""));
}

function apply(table: HTMLTableElement, sort: Sort) {
  const body = table.tBodies[0];
  if (!body) return;
  const rows = [...body.rows];
  const text = (r: HTMLTableRowElement) => cellText(r.cells[sort.col]);
  const next = [...rows].sort((a, b) => compareCells(text(a), text(b), sort.dir));
  if (next.some((r, i) => r !== rows[i])) body.append(...next);
}

function reset(table: HTMLTableElement) {
  const sort = sorts.get(table);
  if (!sort) return;
  sorts.delete(table);
  headings(table).forEach((th) => th.hasAttribute("data-sort") && th.removeAttribute("aria-sort"));
  const body = table.tBodies[0];
  if (body && sort.original.length === body.rows.length && sort.original.every((r) => r.parentElement === body)) body.append(...sort.original);
}

export function sortTables(): () => void {
  const scan = () => {
    document.querySelectorAll("table").forEach((table) => {
      const can = sortable(table);
      headings(table).forEach((th) => {
        const label = th.textContent?.trim() ?? "";
        const on = can && label !== "" && !/^actions?$/i.test(label) && !th.querySelector("button, input, select, a");
        if (th.hasAttribute("data-sort") !== on) th.toggleAttribute("data-sort", on);
        if (on && !th.hasAttribute("tabindex")) th.setAttribute("tabindex", "0");
      });
      const sort = sorts.get(table);
      if (sort && can) apply(table, sort);
    });
  };

  const choose = (event: Event) => {
    const target = event.target as Element;
    const th = target.closest?.("th");
    const table = th?.closest("table");
    if (!th || !table) return;
    if (!th.hasAttribute("data-sort")) {
      // The grid is about to sort by itself: hand it the rows back in its own order.
      if (target.closest("button")) reset(table);
      return;
    }
    if (event instanceof KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
    }
    const before = sorts.get(table);
    const sort: Sort = {
      col: th.cellIndex,
      dir: before?.col === th.cellIndex && before.dir === 1 ? -1 : 1,
      original: before?.original ?? [...(table.tBodies[0]?.rows ?? [])],
    };
    sorts.set(table, sort);
    headings(table).forEach((h) => h.hasAttribute("data-sort") && h.removeAttribute("aria-sort"));
    th.setAttribute("aria-sort", sort.dir === 1 ? "ascending" : "descending");
    apply(table, sort);
  };

  scan();
  const observer = new MutationObserver(scan);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener("click", choose, true);
  document.addEventListener("keydown", choose, true);
  return () => {
    observer.disconnect();
    document.removeEventListener("click", choose, true);
    document.removeEventListener("keydown", choose, true);
  };
}

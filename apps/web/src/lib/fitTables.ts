/**
 * The table rule: a table is never wider than its box (docs/UX-PRINCIPLES.md).
 * It stays a real table. When it does not fit, its cells wrap first; then columns are dropped,
 * least important first, and what they held is written under the row's title.
 * A column with a button, link or field is never dropped. `data-no-fit` opts a table out.
 */
const KEY = /amount|total|value|status|balance|qty|quantity|on hand|change|due/i;

/** The order columns are dropped in: ordinary ones from the right, then figures and status. */
export function dropOrder(heads: readonly string[], title: number, locked: ReadonlySet<number>): number[] {
  const free = heads.map((_, i) => i).filter((i) => i > title && !locked.has(i)).reverse();
  return [...free.filter((i) => !KEY.test(heads[i] ?? "")), ...free.filter((i) => KEY.test(heads[i] ?? ""))];
}

/** A cell's own text, without what was folded into it. */
export function cellText(cell: Element | null | undefined): string {
  if (!cell) return "";
  const more = cell.querySelector(":scope > .cx-more");
  if (!more) return cell.textContent ?? "";
  return [...cell.childNodes].filter((n) => n !== more).map((n) => n.textContent ?? "").join("");
}

const seen = new WeakMap<HTMLTableElement, string>();

/** Each cell of a row with the first column it covers, allowing for spans. */
function columns(row: HTMLTableRowElement): { cell: HTMLTableCellElement; from: number; span: number }[] {
  let from = 0;
  return [...row.cells].map((cell) => {
    const span = Number(cell.dataset.span) || cell.colSpan || 1;
    const at = { cell, from, span };
    from += span;
    return at;
  });
}

function reset(table: HTMLTableElement) {
  table.removeAttribute("data-fit");
  table.querySelectorAll(".cx-more").forEach((el) => el.remove());
  table.querySelectorAll("[data-col-hidden]").forEach((el) => el.removeAttribute("data-col-hidden"));
  table.querySelectorAll<HTMLTableCellElement>("[data-span]").forEach((cell) => {
    cell.colSpan = Number(cell.dataset.span);
    delete cell.dataset.span;
  });
}

function drop(table: HTMLTableElement, column: number, title: number, label: string) {
  for (const row of table.rows) {
    const cells = columns(row);
    const at = cells.find((c) => column >= c.from && column < c.from + c.span);
    if (!at) continue;
    if (at.span > 1) {
      at.cell.dataset.span ||= String(at.span);
      at.cell.colSpan = Math.max(1, at.cell.colSpan - 1);
      continue;
    }
    at.cell.setAttribute("data-col-hidden", "");
    const value = at.cell.textContent?.trim() ?? "";
    if (row.parentElement === table.tHead || !value || /^[—–-]$/.test(value)) continue;
    const home = (cells.find((c) => title >= c.from && title < c.from + c.span) ?? cells[0])!.cell;
    let more = home.querySelector(":scope > .cx-more");
    if (!more) {
      more = document.createElement("span");
      more.className = "cx-more";
      home.append(more);
    }
    const item = document.createElement("span");
    const name = document.createElement("span");
    name.textContent = label ? `${label} ` : "";
    const figure = document.createElement("b");
    figure.textContent = value;
    item.append(name, figure);
    more.prepend(item);
  }
}

export function fitTable(table: HTMLTableElement) {
  const box = table.parentElement;
  if (!box?.clientWidth) return;
  const state = () => `${box.clientWidth}|${table.rows.length}|${table.querySelectorAll("th, td").length}|${table.querySelectorAll(".cx-more").length}|${[...table.rows].map((r) => [...r.cells].map(cellText).join("\t")).join("\n")}`;
  if (seen.get(table) === state()) return;
  reset(table);
  const fits = () => table.offsetWidth <= box.clientWidth + 1;
  // On a phone a form stacks into fields instead; prose tables keep their own shape.
  const stacked = table.classList.contains("stack-table") && window.innerWidth < 768;
  if (!stacked && !table.closest(".markdown, [data-no-fit]") && !fits()) {
    table.setAttribute("data-fit", "");
    const head = table.tHead?.rows.length === 1 ? [...table.tHead.rows[0]!.cells] : [];
    if (!fits() && head.length && head.every((th) => th.colSpan === 1)) {
      const heads = head.map((th) => th.textContent?.trim() ?? "");
      const title = Math.max(0, heads.findIndex((h) => h !== ""));
      const locked = new Set<number>();
      for (const body of table.tBodies) {
        for (const row of body.rows) {
          for (const { cell, from } of columns(row)) if (cell.querySelector("button, a, input, select, textarea")) locked.add(from);
        }
      }
      for (const column of dropOrder(heads, title, locked)) {
        drop(table, column, title, heads[column] ?? "");
        if (fits()) break;
      }
    }
    if (!fits()) table.setAttribute("data-fit", "tight");
  }
  seen.set(table, state());
}

export function fitTables(): () => void {
  let frame = 0;
  const boxes = new WeakSet<Element>();
  const schedule = () => {
    frame ||= requestAnimationFrame(run);
  };
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  const changes = new MutationObserver(schedule);
  function run() {
    frame = 0;
    for (const table of document.querySelectorAll("table")) {
      const box = table.parentElement;
      if (box && sizes && !boxes.has(box)) {
        boxes.add(box);
        sizes.observe(box);
      }
      fitTable(table);
    }
    // Our own edits are not news.
    changes.takeRecords();
  }
  changes.observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    sizes?.disconnect();
    changes.disconnect();
  };
}

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataGrid, type DataGridColumn } from "./index";

interface RowItem {
  id: string;
  name: string;
  amount: number;
  locked?: boolean;
}

const SAMPLE_ROWS: RowItem[] = [
  { id: "r2", name: "Beta Corp", amount: 2500 },
  { id: "r1", name: "Alpha Ltd", amount: 500 },
  { id: "r3", name: "Gamma Inc", amount: 1200, locked: true },
];

const COLUMNS: DataGridColumn<RowItem>[] = [
  {
    key: "name",
    header: "Name",
    render: (r) => r.name,
    sortable: true,
    sortValue: (r) => r.name,
    stickyLeft: true,
    hideable: false,
  },
  {
    key: "amount",
    header: "Amount",
    render: (r) => `$${r.amount.toLocaleString("en-US")}`,
    align: "right",
    sortable: true,
    sortValue: (r) => r.amount,
  },
];

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("DataGrid", () => {
  beforeEach(() => {
    const store = createMemoryStorage();
    Object.defineProperty(window, "localStorage", { value: store, configurable: true, writable: true });
    Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders rows, sticky thead, tabular-nums, toolbarLeft, and empty state", () => {
    const { container, rerender } = render(
      <DataGrid
        id="invoices-test"
        columns={COLUMNS}
        rows={SAMPLE_ROWS}
        rowKey={(r) => r.id}
        toolbarLeft={<span>3 items</span>}
        empty={<div>Nothing here</div>}
      />,
    );

    expect(screen.getByText("3 items")).toBeTruthy();
    expect(screen.getByText("Beta Corp")).toBeTruthy();
    expect(screen.getByText("$2,500")).toBeTruthy();

    const table = container.querySelector("table")!;
    expect(table.className).toContain("tabular-nums");
    const thead = container.querySelector("thead")!;
    expect(thead.className).toContain("sticky");
    expect(thead.className).toContain("top-0");
    expect(thead.className).toContain("z-[2]");
    expect(thead.className).toContain("bg-surface-2");

    rerender(
      <DataGrid
        id="invoices-test"
        columns={COLUMNS}
        rows={[]}
        rowKey={(r) => r.id}
        empty={<div>Nothing here</div>}
      />,
    );

    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(container.querySelector("table")).toBeNull();
  });

  it("sorts rows ascending then descending when clicking sortable column headers", () => {
    const { container } = render(
      <DataGrid id="sort-test" columns={COLUMNS} rows={SAMPLE_ROWS} rowKey={(r) => r.id} />,
    );

    const getRenderedNames = () =>
      Array.from(container.querySelectorAll("tbody tr")).map((tr) => tr.children[0]?.textContent);

    expect(getRenderedNames()).toEqual(["Beta Corp", "Alpha Ltd", "Gamma Inc"]);

    const amountSortBtn = screen.getByRole("button", { name: "Amount" });
    fireEvent.click(amountSortBtn);
    expect(amountSortBtn.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    expect(getRenderedNames()).toEqual(["Alpha Ltd", "Gamma Inc", "Beta Corp"]);

    fireEvent.click(amountSortBtn);
    expect(amountSortBtn.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    expect(getRenderedNames()).toEqual(["Beta Corp", "Gamma Inc", "Alpha Ltd"]);

    const nameSortBtn = screen.getByRole("button", { name: "Name" });
    fireEvent.click(nameSortBtn);
    expect(nameSortBtn.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    expect(getRenderedNames()).toEqual(["Alpha Ltd", "Beta Corp", "Gamma Inc"]);
  });

  it("switches density and persists preference to localStorage under centra.grid.<id>", () => {
    const { container, unmount } = render(
      <DataGrid id="density-test" columns={COLUMNS} rows={SAMPLE_ROWS} rowKey={(r) => r.id} />,
    );

    const root = container.querySelector("[data-grid-id='density-test']")!;
    expect(root.getAttribute("data-density")).toBe("compact");
    expect(screen.getByRole("button", { name: "Compact" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Comfortable" }));
    expect(root.getAttribute("data-density")).toBe("comfortable");
    expect(screen.getByRole("button", { name: "Comfortable" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Tall" }));
    expect(root.getAttribute("data-density")).toBe("tall");

    const stored = JSON.parse(localStorage.getItem("centra.grid.density-test") || "{}");
    expect(stored.density).toBe("tall");

    unmount();

    const remount = render(
      <DataGrid id="density-test" columns={COLUMNS} rows={SAMPLE_ROWS} rowKey={(r) => r.id} />,
    );
    expect(
      remount.container.querySelector("[data-grid-id='density-test']")?.getAttribute("data-density"),
    ).toBe("tall");
  });

  it("supports bulk selection, respects selectable predicate, and renders bulk action bar with Clear", () => {
    const onApprove = vi.fn();

    function Harness() {
      const [selected, setSelected] = useState<Set<string>>(() => new Set());
      return (
        <DataGrid
          id="bulk-test"
          columns={COLUMNS}
          rows={SAMPLE_ROWS}
          rowKey={(r) => r.id}
          selectable={(r) => !r.locked}
          selectedKeys={selected}
          onSelectedChange={setSelected}
          bulkActions={
            <button type="button" onClick={() => onApprove(Array.from(selected))}>
              Approve
            </button>
          }
        />
      );
    }

    render(<Harness />);

    expect(screen.queryByRole("region", { name: "Bulk actions" })).toBeNull();

    // Locked row checkbox is disabled
    const lockedCheckbox = screen.getByRole("checkbox", { name: "Select row r3" }) as HTMLInputElement;
    expect(lockedCheckbox.disabled).toBe(true);

    // Select one row
    fireEvent.click(screen.getByRole("checkbox", { name: "Select row r1" }));
    const bulkBar = screen.getByRole("region", { name: "Bulk actions" });
    expect(within(bulkBar).getByText("1 selected")).toBeTruthy();

    // Select all selectable rows (r1 and r2, not locked r3)
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    expect(within(bulkBar).getByText("2 selected")).toBeTruthy();

    fireEvent.click(within(bulkBar).getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith(["r1", "r2"]);

    // Clear empties selection and hides bar
    fireEvent.click(within(bulkBar).getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Bulk actions" })).toBeNull();
  });

  it("opens rows on click and via J/K + Enter keyboard navigation", () => {
    const onRowOpen = vi.fn();

    render(
      <DataGrid
        id="kb-test"
        columns={COLUMNS}
        rows={SAMPLE_ROWS}
        rowKey={(r) => r.id}
        onRowOpen={onRowOpen}
      />,
    );

    fireEvent.click(screen.getByText("Alpha Ltd"));
    expect(onRowOpen).toHaveBeenCalledWith(SAMPLE_ROWS[1]);

    onRowOpen.mockClear();
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onRowOpen).toHaveBeenCalledWith(SAMPLE_ROWS[0]);
  });
});

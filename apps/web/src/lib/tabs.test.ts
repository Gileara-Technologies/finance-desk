// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { _resetPinsStoreForTest, isPinned, togglePin, usePinnedNav } from "./pins";
import {
  _resetTabsStoreForTest,
  activateTab,
  closeTab,
  openInNewTab,
  reopenClosedTab,
  syncActiveTab,
  useRecentRoutes,
  useWorkspaceTabs,
} from "./tabs";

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
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("workspace tabs & recents store", () => {
  beforeEach(() => {
    vi.stubGlobal("sessionStorage", createMemoryStorage());
    vi.stubGlobal("localStorage", createMemoryStorage());
    _resetTabsStoreForTest();
  });

  it("opens, activates, closes, and reopens tabs in LIFO order", () => {
    const { result } = renderHook(() => useWorkspaceTabs());
    expect(result.current.tabs).toEqual([]);
    expect(result.current.activeId).toBeNull();

    let t1!: ReturnType<typeof openInNewTab>;
    let t2!: ReturnType<typeof openInNewTab>;
    let t3!: ReturnType<typeof openInNewTab>;

    act(() => {
      t1 = openInNewTab("/finance/invoices", "Invoices", "finance");
      t2 = openInNewTab("/hr/leave", "My leave", "hr");
      t3 = openInNewTab("/projects/board", "Board", "projects");
    });

    expect(result.current.tabs).toHaveLength(3);
    expect(result.current.activeId).toBe(t3.id);

    // Activate middle tab
    let activated: ReturnType<typeof activateTab>;
    act(() => {
      activated = activateTab(t2.id);
    });
    expect(activated?.path).toBe("/hr/leave");
    expect(result.current.activeId).toBe(t2.id);
    expect(activateTab("missing-id")).toBeUndefined();

    // Close active middle tab -> right neighbor (t3) becomes active
    let nextActive: ReturnType<typeof closeTab>;
    act(() => {
      nextActive = closeTab(t2.id);
    });
    expect(nextActive?.id).toBe(t3.id);
    expect(result.current.tabs.map((t) => t.id)).toEqual([t1.id, t3.id]);
    expect(result.current.activeId).toBe(t3.id);

    // Close inactive first tab -> t3 stays active
    act(() => {
      nextActive = closeTab(t1.id);
    });
    expect(nextActive?.id).toBe(t3.id);
    expect(result.current.tabs.map((t) => t.id)).toEqual([t3.id]);

    // Reopen closed tabs in LIFO order (t1 first, then t2)
    let reopened: ReturnType<typeof reopenClosedTab>;
    act(() => {
      reopened = reopenClosedTab();
    });
    expect(reopened?.path).toBe("/finance/invoices");
    expect(result.current.activeId).toBe(reopened?.id);
    expect(result.current.tabs).toHaveLength(2);

    act(() => {
      reopened = reopenClosedTab();
    });
    expect(reopened?.path).toBe("/hr/leave");
    expect(result.current.tabs).toHaveLength(3);

    // Closed stack is now empty
    expect(reopenClosedTab()).toBeUndefined();

    // Persisted to sessionStorage under centra.tabs.v1
    const raw = sessionStorage.getItem("centra.tabs.v1");
    expect(raw).toBeTruthy();
    const persisted = JSON.parse(raw!) as { tabs: { path: string }[]; activeId: string };
    expect(persisted.tabs).toHaveLength(3);
    expect(persisted.activeId).toBe(result.current.activeId);
  });

  it("syncs active tab in place and caps recent routes at 6 deduplicated entries", () => {
    const { result: tabsHook } = renderHook(() => useWorkspaceTabs());
    const { result: recentsHook } = renderHook(() => useRecentRoutes());

    act(() => {
      syncActiveTab("/finance", "Finance home", "finance");
    });
    expect(tabsHook.current.tabs).toHaveLength(1);
    const firstId = tabsHook.current.tabs[0]!.id;

    // Subsequent sync updates the same active tab rather than opening another
    act(() => {
      syncActiveTab("/finance/invoices", "Invoices", "finance");
      syncActiveTab("/hr/leave", "My leave", "hr");
      syncActiveTab("/procurement/orders", "Purchase orders", "procurement");
      syncActiveTab("/inventory/stock", "Stock & Catalogue", "inventory");
      syncActiveTab("/projects/board", "Board", "projects");
      syncActiveTab("/org", "Organisation", "centra");
      syncActiveTab("/finance/invoices", "Invoices", "finance");
    });

    expect(tabsHook.current.tabs).toHaveLength(1);
    expect(tabsHook.current.tabs[0]?.id).toBe(firstId);
    expect(tabsHook.current.tabs[0]?.path).toBe("/finance/invoices");

    // Recents has max 6 items, deduplicated with most recent first
    expect(recentsHook.current).toHaveLength(6);
    expect(recentsHook.current.map((r) => r.path)).toEqual([
      "/finance/invoices",
      "/org",
      "/projects/board",
      "/inventory/stock",
      "/procurement/orders",
      "/hr/leave",
    ]);

    const stored = JSON.parse(localStorage.getItem("centra.recents.v1")!) as { path: string }[];
    expect(stored).toHaveLength(6);
    expect(stored[0]?.path).toBe("/finance/invoices");
  });

  it("returns undefined when closing the final remaining tab", () => {
    const tab = openInNewTab("/finance", "Finance home", "finance");
    const next = closeTab(tab.id);
    expect(next).toBeUndefined();
  });
});

describe("pinned sidebar nav store", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    _resetPinsStoreForTest();
  });

  it("toggles pins on and off and persists to localStorage", () => {
    const { result } = renderHook(() => usePinnedNav());
    expect(result.current.pins).toEqual([]);
    expect(result.current.isPinned("/finance/invoices")).toBe(false);

    act(() => {
      result.current.togglePin({ to: "/finance/invoices", label: "Invoices", module: "finance" });
      togglePin({ to: "/hr/leave", label: "My leave", module: "hr" });
    });

    expect(result.current.pins).toEqual([
      { to: "/finance/invoices", label: "Invoices", module: "finance" },
      { to: "/hr/leave", label: "My leave", module: "hr" },
    ]);
    expect(result.current.isPinned("/finance/invoices")).toBe(true);
    expect(isPinned("/hr/leave")).toBe(true);

    // Persisted under centra.sidebar.pins.v1
    const raw = localStorage.getItem("centra.sidebar.pins.v1");
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toHaveLength(2);

    // Toggle off
    act(() => {
      result.current.togglePin({ to: "/finance/invoices", label: "Invoices", module: "finance" });
    });
    expect(result.current.pins).toEqual([{ to: "/hr/leave", label: "My leave", module: "hr" }]);
    expect(result.current.isPinned("/finance/invoices")).toBe(false);
  });
});

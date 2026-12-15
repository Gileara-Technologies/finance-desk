import { useSyncExternalStore } from "react";
import type { ModuleKey } from "@/lib/modules";

export interface WorkspaceTab {
  id: string;
  path: string;
  title: string;
  module: ModuleKey;
}

export interface RecentRoute {
  path: string;
  title: string;
  module: ModuleKey;
}

export interface WorkspaceTabsSnapshot {
  tabs: WorkspaceTab[];
  activeId: string | null;
}

const TABS_STORAGE_KEY = "centra.tabs.v1";
const RECENTS_STORAGE_KEY = "centra.recents.v1";
const MAX_RECENTS = 6;
const MAX_CLOSED_STACK = 20;

const VALID_MODULES: ReadonlySet<string> = new Set<ModuleKey>([
  "centra",
  "finance",
  "hr",
  "procurement",
  "inventory",
  "projects",
]);

function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === "string" && VALID_MODULES.has(value);
}

function isValidTab(value: unknown): value is WorkspaceTab {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    v.id.length > 0 &&
    typeof v.path === "string" &&
    v.path.length > 0 &&
    typeof v.title === "string" &&
    isModuleKey(v.module)
  );
}

function isValidRecent(value: unknown): value is RecentRoute {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.path === "string" &&
    v.path.length > 0 &&
    typeof v.title === "string" &&
    isModuleKey(v.module)
  );
}

function loadTabsSnapshot(): WorkspaceTabsSnapshot {
  try {
    if (typeof sessionStorage === "undefined") return { tabs: [], activeId: null };
    const raw = sessionStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) return { tabs: [], activeId: null };
    const parsed = JSON.parse(raw) as { tabs?: unknown; activeId?: unknown };
    const tabs = Array.isArray(parsed?.tabs) ? parsed.tabs.filter(isValidTab) : [];
    const activeId =
      typeof parsed?.activeId === "string" && tabs.some((t) => t.id === parsed.activeId)
        ? parsed.activeId
        : (tabs[0]?.id ?? null);
    return { tabs, activeId };
  } catch {
    return { tabs: [], activeId: null };
  }
}

function saveTabsSnapshot(snapshot: WorkspaceTabsSnapshot): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore private-mode or quota errors
  }
}

function loadRecents(): RecentRoute[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isValidRecent).slice(0, MAX_RECENTS) : [];
  } catch {
    return [];
  }
}

function saveRecents(recents: RecentRoute[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(recents));
  } catch {
    // ignore private-mode or quota errors
  }
}

let tabSeq = 0;
function nextTabId(): string {
  tabSeq += 1;
  return `tab-${Date.now().toString(36)}-${tabSeq}`;
}

let tabsState: WorkspaceTabsSnapshot = loadTabsSnapshot();
let closedStack: WorkspaceTab[] = [];
let recentsState: RecentRoute[] = loadRecents();

const tabsListeners = new Set<() => void>();
const recentsListeners = new Set<() => void>();

function emitTabs(): void {
  saveTabsSnapshot(tabsState);
  for (const listener of tabsListeners) listener();
}

function emitRecents(): void {
  saveRecents(recentsState);
  for (const listener of recentsListeners) listener();
}

function recordRecent(path: string, title: string, module: ModuleKey): void {
  if (!path) return;
  const first = recentsState[0];
  if (first && first.path === path && first.title === title && first.module === module) {
    return;
  }
  const filtered = recentsState.filter((r) => r.path !== path);
  recentsState = [{ path, title, module }, ...filtered].slice(0, MAX_RECENTS);
  emitRecents();
}

function subscribeTabs(listener: () => void): () => void {
  tabsListeners.add(listener);
  return () => {
    tabsListeners.delete(listener);
  };
}

function getTabsSnapshot(): WorkspaceTabsSnapshot {
  return tabsState;
}

const EMPTY_TABS_SNAPSHOT: WorkspaceTabsSnapshot = { tabs: [], activeId: null };

function getServerTabsSnapshot(): WorkspaceTabsSnapshot {
  return EMPTY_TABS_SNAPSHOT;
}

function subscribeRecents(listener: () => void): () => void {
  recentsListeners.add(listener);
  return () => {
    recentsListeners.delete(listener);
  };
}

function getRecentsSnapshot(): RecentRoute[] {
  return recentsState;
}

const EMPTY_RECENTS: RecentRoute[] = [];

function getServerRecentsSnapshot(): RecentRoute[] {
  return EMPTY_RECENTS;
}

/** React hook returning the current multi-tab workspace state (`tabs` and `activeId`). */
export function useWorkspaceTabs(): WorkspaceTabsSnapshot {
  return useSyncExternalStore(subscribeTabs, getTabsSnapshot, getServerTabsSnapshot);
}

/** React hook returning the user's recently visited routes (most recent first, max 6). */
export function useRecentRoutes(): RecentRoute[] {
  return useSyncExternalStore(subscribeRecents, getRecentsSnapshot, getServerRecentsSnapshot);
}

/**
 * Syncs the active workspace tab with the current route (or opens the first tab if none exist),
 * and records the route in the recent routes list (max 6).
 */
export function syncActiveTab(path: string, title: string, module: ModuleKey): void {
  recordRecent(path, title, module);

  const { tabs, activeId } = tabsState;
  if (tabs.length === 0) {
    const first: WorkspaceTab = { id: nextTabId(), path, title, module };
    tabsState = { tabs: [first], activeId: first.id };
    emitTabs();
    return;
  }

  const activeIndex = activeId ? tabs.findIndex((t) => t.id === activeId) : -1;
  const targetIndex = activeIndex >= 0 ? activeIndex : 0;
  const current = tabs[targetIndex];
  if (
    current &&
    current.path === path &&
    current.title === title &&
    current.module === module &&
    activeId === current.id
  ) {
    return;
  }

  const updated: WorkspaceTab = { ...current, path, title, module };
  const nextTabs = tabs.slice();
  nextTabs[targetIndex] = updated;
  tabsState = { tabs: nextTabs, activeId: updated.id };
  emitTabs();
}

/** Adds a new workspace tab, activates it, and records the route in recents. */
export function openInNewTab(path: string, title: string, module: ModuleKey): WorkspaceTab {
  const created: WorkspaceTab = { id: nextTabId(), path, title, module };
  tabsState = {
    tabs: [...tabsState.tabs, created],
    activeId: created.id,
  };
  emitTabs();
  recordRecent(path, title, module);
  return created;
}

/** Activates an existing workspace tab by ID, returning it if found. */
export function activateTab(id: string): WorkspaceTab | undefined {
  const found = tabsState.tabs.find((t) => t.id === id);
  if (!found) return undefined;
  if (tabsState.activeId !== found.id) {
    tabsState = { tabs: tabsState.tabs, activeId: found.id };
    emitTabs();
  }
  return found;
}

/**
 * Closes a workspace tab by ID, pushes it onto the closed-tab stack,
 * and returns the next active tab (if any remain).
 */
export function closeTab(id: string): WorkspaceTab | undefined {
  const index = tabsState.tabs.findIndex((t) => t.id === id);
  if (index < 0) return undefined;

  const [removed] = tabsState.tabs.slice(index, index + 1);
  if (removed) {
    closedStack = [...closedStack, removed].slice(-MAX_CLOSED_STACK);
  }

  const nextTabs = tabsState.tabs.filter((t) => t.id !== id);
  let nextActiveId = tabsState.activeId;
  if (tabsState.activeId === id) {
    if (nextTabs.length === 0) {
      nextActiveId = null;
    } else {
      const nextIndex = Math.min(index, nextTabs.length - 1);
      nextActiveId = nextTabs[nextIndex]?.id ?? null;
    }
  }

  tabsState = { tabs: nextTabs, activeId: nextActiveId };
  emitTabs();

  return nextActiveId ? nextTabs.find((t) => t.id === nextActiveId) : undefined;
}

/** Reopens the most recently closed workspace tab and activates it. */
export function reopenClosedTab(): WorkspaceTab | undefined {
  if (closedStack.length === 0) return undefined;
  const restored = closedStack[closedStack.length - 1];
  closedStack = closedStack.slice(0, -1);
  if (!restored) return undefined;

  // Ensure unique ID in case it somehow collides
  const tab: WorkspaceTab = tabsState.tabs.some((t) => t.id === restored.id)
    ? { ...restored, id: nextTabId() }
    : restored;

  tabsState = {
    tabs: [...tabsState.tabs, tab],
    activeId: tab.id,
  };
  emitTabs();
  return tab;
}

/** Re-hydrates in-memory tab and recent state from Web Storage (primarily for unit tests). */
export function _resetTabsStoreForTest(): void {
  closedStack = [];
  tabsState = loadTabsSnapshot();
  recentsState = loadRecents();
  for (const listener of tabsListeners) listener();
  for (const listener of recentsListeners) listener();
}

import { useCallback, useSyncExternalStore } from "react";
import type { ModuleKey } from "@/lib/modules";

export interface PinnedNavItem {
  to: string;
  label: string;
  module: ModuleKey;
}

const PINS_STORAGE_KEY = "centra.sidebar.pins.v1";

const VALID_MODULES: ReadonlySet<string> = new Set<ModuleKey>([
  "centra",
  "finance",
  "hr",
  "procurement",
  "inventory",
  "projects",
]);

function isValidPin(value: unknown): value is PinnedNavItem {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.to === "string" &&
    v.to.length > 0 &&
    typeof v.label === "string" &&
    v.label.length > 0 &&
    typeof v.module === "string" &&
    VALID_MODULES.has(v.module)
  );
}

function loadPins(): PinnedNavItem[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isValidPin) : [];
  } catch {
    return [];
  }
}

function savePins(pins: PinnedNavItem[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // ignore private-mode or quota errors
  }
}

let pinsState: PinnedNavItem[] = loadPins();
const listeners = new Set<() => void>();

function emit(): void {
  savePins(pinsState);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PinnedNavItem[] {
  return pinsState;
}

const EMPTY_PINS: PinnedNavItem[] = [];

function getServerSnapshot(): PinnedNavItem[] {
  return EMPTY_PINS;
}

/** Toggles a sidebar nav item in the user's pinned list and persists to localStorage. */
export function togglePin(item: PinnedNavItem): void {
  const exists = pinsState.some((p) => p.to === item.to);
  pinsState = exists
    ? pinsState.filter((p) => p.to !== item.to)
    : [...pinsState, { to: item.to, label: item.label, module: item.module }];
  emit();
}

/** Returns whether a route path is currently pinned. */
export function isPinned(to: string): boolean {
  return pinsState.some((p) => p.to === to);
}

/** React hook for reading and toggling pinned sidebar routes across all modules. */
export function usePinnedNav(): {
  pins: PinnedNavItem[];
  togglePin: (item: PinnedNavItem) => void;
  isPinned: (to: string) => boolean;
} {
  const pins = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const checkPinned = useCallback((to: string) => pins.some((p) => p.to === to), [pins]);
  return { pins, togglePin, isPinned: checkPinned };
}

/** Re-hydrates in-memory pins state from localStorage (primarily for unit tests). */
export function _resetPinsStoreForTest(): void {
  pinsState = loadPins();
  for (const listener of listeners) listener();
}

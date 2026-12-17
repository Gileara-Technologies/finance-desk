// What the signed-in person opens: kept on this device, per account, to show "recently used" and
// "used most" on Home. Only page addresses and times, never what was on the page.
import { useSyncExternalStore } from "react";
import type { ModuleKey } from "@/lib/modules";

export interface Visit {
  to: string;
  label: string;
  module: ModuleKey;
  /** When it was opened, newest last, at most 30 days back. */
  at: number[];
}

const KEEP_MS = 30 * 86400_000;
const MAX_TIMES = 50;
const listeners = new Set<() => void>();
const EMPTY: Visit[] = [];
const cache = new Map<string, Visit[]>();

const keyOf = (email: string) => `centra.recent.v1:${email.toLowerCase()}`;

function read(email: string): Visit[] {
  const key = keyOf(email);
  let list = cache.get(key);
  if (!list) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]") as unknown;
      list = Array.isArray(parsed) ? (parsed as Visit[]).filter((v) => v && typeof v.to === "string" && Array.isArray(v.at)) : [];
    } catch {
      list = [];
    }
    cache.set(key, list);
  }
  return list;
}

export function recordVisit(email: string, page: { to: string; label: string; module: ModuleKey }, now = Date.now()) {
  if (!email) return;
  const old = read(email);
  const before = old.find((v) => v.to === page.to);
  // The same page again within a minute is one use.
  if (before && now - before.at[before.at.length - 1] < 60_000) return;
  const at = [...(before?.at ?? []), now].filter((t) => now - t < KEEP_MS).slice(-MAX_TIMES);
  const next = [...old.filter((v) => v.to !== page.to && now - (v.at[v.at.length - 1] ?? 0) < KEEP_MS), { ...page, at }];
  cache.set(keyOf(email), next);
  try {
    localStorage.setItem(keyOf(email), JSON.stringify(next));
  } catch {
    // Private mode or a full store: it lasts until the page closes.
  }
  for (const l of listeners) l();
}

const lastOf = (v: Visit) => v.at[v.at.length - 1] ?? 0;

/** Newest first, and by how often in the last 30 days (only pages used more than once). */
export function rank(visits: Visit[], limit = 6) {
  const recent = [...visits].sort((a, b) => lastOf(b) - lastOf(a)).slice(0, limit);
  const most = visits.filter((v) => v.at.length > 1).sort((a, b) => b.at.length - a.at.length || lastOf(b) - lastOf(a)).slice(0, limit);
  return { recent, most };
}

export function useVisits(email: string): Visit[] {
  return useSyncExternalStore(
    (on) => {
      listeners.add(on);
      return () => listeners.delete(on);
    },
    () => (email ? read(email) : EMPTY),
    () => EMPTY,
  );
}

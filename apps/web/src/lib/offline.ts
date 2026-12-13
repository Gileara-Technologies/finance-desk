// Offline storage, connectivity tracking, and FIFO mutation sync queue for Centra.
// Uses native IndexedDB ("centra_offline_v1") with two stores:
//   - read_cache:     cached GET API responses (7-day TTL)
//   - mutation_queue: safe offline-queueable writes replayed sequentially with X-Idempotency-Key
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { address, requestInit } from "./platform";

const DB_NAME = "centra_offline_v1";
const DB_VERSION = 1;
const STORE_READS = "read_cache";
const STORE_MUTATIONS = "mutation_queue";
const READ_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface CachedReadEntry {
  key: string;
  data: unknown;
  updatedAt: number;
}

export interface QueuedMutation {
  id: string;
  method: string;
  path: string;
  body?: unknown;
  unit: string;
  idempotencyKey: string;
  label: string;
  createdAt: number;
  status: "pending" | "syncing" | "failed";
  error?: string;
}

export type EnqueueMutationInput = Omit<QueuedMutation, "id" | "idempotencyKey" | "createdAt" | "status"> &
  Partial<Pick<QueuedMutation, "id" | "idempotencyKey" | "createdAt" | "status">>;

export const OFFLINE_QUEUE_EVENT = "centra:offline-queue";

// ---------------------------------------------------------------------------
// IndexedDB helpers
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_READS)) {
          db.createObjectStore(STORE_READS, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_MUTATIONS)) {
          db.createObjectStore(STORE_MUTATIONS, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// Route classification: read caching & offline-queueable writes
// ---------------------------------------------------------------------------

/** Returns true if a GET path is safe to persist in the local offline read cache. */
export function isReadCacheable(path: string): boolean {
  const clean = path.split("?")[0];
  if (!clean.startsWith("/api/")) return false;
  if (clean === "/api/me/sessions" || clean.startsWith("/api/me/sessions/")) return false;
  if (/^\/api\/hr\/people\/[^/]+\/pay(\/|$)/.test(clean)) return false;
  if (clean === "/api/vault" || clean.startsWith("/api/vault/")) return false;
  if (clean === "/api/changes") return false;
  return true;
}

/**
 * Returns true ONLY for safe offline-queueable writes.
 * Financial approvals, invoice issuing, payments, contract signing, role changes, and auth
 * remain strictly online-only.
 */
export function isOfflineQueueable(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const clean = path.split("?")[0];
  if (m === "POST") {
    if (clean === "/api/timesheets") return true;
    if (clean === "/api/projects/tasks") return true;
    if (/^\/api\/projects\/tasks\/[^/]+\/comments$/.test(clean)) return true;
    if (clean === "/api/hr/attendance/clock") return true;
    if (clean === "/api/expenses") return true;
    if (clean === "/api/invoices") return true;
    if (clean === "/api/inventory/requisitions") return true;
    return false;
  }
  if (m === "PUT") {
    if (/^\/api\/timesheets\/[^/]+$/.test(clean)) return true;
    if (/^\/api\/projects\/tasks\/[^/]+$/.test(clean)) return true;
    return false;
  }
  return false;
}

/** Human-readable label for a queued mutation. */
export function describeOfflineMutation(method: string, path: string): string {
  const m = method.toUpperCase();
  const clean = path.split("?")[0];
  if (clean.startsWith("/api/timesheets")) return m === "PUT" ? "Timesheet update" : "Timesheet entry";
  if (/^\/api\/projects\/tasks\/[^/]+\/comments$/.test(clean)) return "Task comment";
  if (clean.startsWith("/api/projects/tasks")) return m === "PUT" ? "Task update" : "New task";
  if (clean === "/api/hr/attendance/clock") return "Attendance clock";
  if (clean === "/api/expenses") return "Expense";
  if (clean === "/api/invoices") return "Invoice draft";
  if (clean === "/api/inventory/requisitions") return "Inventory requisition";
  return `${m} ${clean}`;
}

// ---------------------------------------------------------------------------
// Read cache (read_cache store, 7-day eviction)
// ---------------------------------------------------------------------------

let lastEvictionAt = 0;

async function evictExpiredReads(db: IDBDatabase): Promise<void> {
  const now = Date.now();
  if (now - lastEvictionAt < 60 * 60 * 1000) return; // at most once per hour
  lastEvictionAt = now;
  try {
    const tx = db.transaction(STORE_READS, "readwrite");
    const store = tx.objectStore(STORE_READS);
    const all = await idbReq<CachedReadEntry[]>(store.getAll());
    for (const entry of all) {
      if (now - entry.updatedAt > READ_TTL_MS) {
        store.delete(entry.key);
      }
    }
  } catch {
    /* ignore cleanup failure */
  }
}

export async function cacheRead(key: string, data: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_READS, "readwrite");
    const entry: CachedReadEntry = { key, data, updatedAt: Date.now() };
    await idbReq(tx.objectStore(STORE_READS).put(entry));
    void evictExpiredReads(db);
  } catch {
    /* storage quota or private mode */
  }
}

export async function getCachedRead<T = unknown>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_READS, "readonly");
    const entry = await idbReq<CachedReadEntry | undefined>(tx.objectStore(STORE_READS).get(key));
    if (!entry) return null;
    if (Date.now() - entry.updatedAt > READ_TTL_MS) {
      try {
        const delTx = db.transaction(STORE_READS, "readwrite");
        delTx.objectStore(STORE_READS).delete(key);
      } catch {
        /* ignore */
      }
      return null;
    }
    return entry.data as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Mutation queue (mutation_queue store)
// ---------------------------------------------------------------------------

let cachedQueueCount = 0;
let syncingState = false;
const queueListeners = new Set<() => void>();
const syncListeners = new Set<() => void>();

function emitQueueChange() {
  queueListeners.forEach((l) => l());
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT, { detail: { count: cachedQueueCount } }));
  }
}

function setSyncing(next: boolean) {
  if (syncingState === next) return;
  syncingState = next;
  syncListeners.forEach((l) => l());
}

async function refreshQueueCount(): Promise<number> {
  const items = await getQueuedMutations();
  cachedQueueCount = items.length;
  emitQueueChange();
  return cachedQueueCount;
}

export async function enqueueMutation(item: EnqueueMutationInput): Promise<QueuedMutation> {
  const record: QueuedMutation = {
    id: item.id ?? makeId(),
    method: item.method.toUpperCase(),
    path: item.path,
    body: item.body,
    unit: item.unit,
    idempotencyKey: item.idempotencyKey ?? makeId(),
    label: item.label || describeOfflineMutation(item.method, item.path),
    createdAt: item.createdAt ?? Date.now(),
    status: item.status ?? "pending",
    error: item.error,
  };
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_MUTATIONS, "readwrite");
      await idbReq(tx.objectStore(STORE_MUTATIONS).put(record));
    } catch {
      /* ignore */
    }
  }
  await refreshQueueCount();
  return record;
}

export async function getQueuedMutations(): Promise<QueuedMutation[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_MUTATIONS, "readonly");
    const items = await idbReq<QueuedMutation[]>(tx.objectStore(STORE_MUTATIONS).getAll());
    return items.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

async function updateQueuedMutation(record: QueuedMutation): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_MUTATIONS, "readwrite");
    await idbReq(tx.objectStore(STORE_MUTATIONS).put(record));
  } catch {
    /* ignore */
  }
}

export async function removeQueuedMutation(id: string): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_MUTATIONS, "readwrite");
      await idbReq(tx.objectStore(STORE_MUTATIONS).delete(id));
    } catch {
      /* ignore */
    }
  }
  await refreshQueueCount();
}

export function useOfflineQueueCount(): number {
  useEffect(() => {
    void refreshQueueCount();
  }, []);
  return useSyncExternalStore(
    (l) => {
      queueListeners.add(l);
      return () => queueListeners.delete(l);
    },
    () => cachedQueueCount,
    () => 0,
  );
}

export function useOfflineSyncState(): boolean {
  return useSyncExternalStore(
    (l) => {
      syncListeners.add(l);
      return () => syncListeners.delete(l);
    },
    () => syncingState,
    () => false,
  );
}

// ---------------------------------------------------------------------------
// Sequential FIFO queue flush
// ---------------------------------------------------------------------------

let activeFlush: Promise<{ synced: number; failed: number }> | null = null;

export async function flushOfflineQueue(
  sender: (item: QueuedMutation) => Promise<void>,
): Promise<{ synced: number; failed: number }> {
  if (activeFlush) return activeFlush;
  activeFlush = (async () => {
    const items = await getQueuedMutations();
    if (!items.length) return { synced: 0, failed: 0 };
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { synced: 0, failed: 0 };
    }

    setSyncing(true);
    let synced = 0;
    let failed = 0;
    try {
      for (const item of items) {
        await updateQueuedMutation({ ...item, status: "syncing", error: undefined });
        try {
          await sender(item);
          await removeQueuedMutation(item.id);
          synced += 1;
        } catch (err) {
          const status = typeof err === "object" && err !== null && "status" in err ? Number((err as { status: unknown }).status) : 0;
          const isNetwork = status === 0 || (typeof navigator !== "undefined" && !navigator.onLine);
          if (isNetwork) {
            await updateQueuedMutation({ ...item, status: "pending" });
            break;
          }
          const message = err instanceof Error ? err.message : String(err);
          await updateQueuedMutation({ ...item, status: "failed", error: message });
          failed += 1;
        }
      }
    } finally {
      setSyncing(false);
      await refreshQueueCount();
      activeFlush = null;
    }
    return { synced, failed };
  })();
  return activeFlush;
}

// ---------------------------------------------------------------------------
// Online status store & hook
// ---------------------------------------------------------------------------

let onlineSnapshot = typeof navigator === "undefined" ? true : navigator.onLine;
const onlineListeners = new Set<() => void>();
let onlineEventsBound = false;

function setOnline(next: boolean) {
  if (onlineSnapshot === next) return;
  onlineSnapshot = next;
  onlineListeners.forEach((l) => l());
}

function ensureOnlineListeners() {
  if (onlineEventsBound || typeof window === "undefined") return;
  onlineEventsBound = true;
  window.addEventListener("online", () => setOnline(true));
  window.addEventListener("offline", () => setOnline(false));
}

export async function checkConnectionNow(): Promise<boolean> {
  try {
    const res = await fetch(address("/health"), requestInit({ method: "GET", cache: "no-store" }));
    const ok = res.ok;
    setOnline(ok);
    return ok;
  } catch {
    setOnline(false);
    return false;
  }
}

export function useOnlineStatus() {
  ensureOnlineListeners();
  const online = useSyncExternalStore(
    (l) => {
      onlineListeners.add(l);
      return () => onlineListeners.delete(l);
    },
    () => onlineSnapshot,
    () => true,
  );
  const [checking, setChecking] = useState(false);

  const checkNow = useCallback(async () => {
    setChecking(true);
    try {
      return await checkConnectionNow();
    } finally {
      setChecking(false);
    }
  }, []);

  return { online, checking, checkNow };
}

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { CloudUpload, RefreshCw, WifiOff } from "lucide-react";
import { useEffect } from "react";
import { replayQueuedMutation } from "@/lib/api";
import { flushOfflineQueue, useOfflineQueueCount, useOfflineSyncState, useOnlineStatus } from "@/lib/offline";
import { toast } from "@/lib/toast";

/** Flushes queued offline mutations, displays a summary toast, and refreshes cached queries. */
export async function syncOfflineChanges(queryClient: QueryClient): Promise<{ synced: number; failed: number }> {
  const result = await flushOfflineQueue(replayQueuedMutation);
  if (result.synced > 0) {
    toast(`Synced ${result.synced} offline change${result.synced === 1 ? "" : "s"}.`);
    void queryClient.invalidateQueries();
  }
  if (result.failed > 0) {
    toast(
      `${result.failed} offline change${result.failed === 1 ? "" : "s"} could not be synced and need attention.`,
      "warn",
    );
  }
  return result;
}

/**
 * Full-page Centra "You are not connected" screen shown when the app cannot load
 * because there is no internet connection and no cached session is available.
 */
export function OfflineScreen({
  onRetry,
  checking = false,
}: {
  onRetry?: () => void;
  checking?: boolean;
}) {
  const handleRetry = onRetry ?? (() => window.location.reload());

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-bg px-6 py-12 text-text">
      <div className="flex w-full max-w-md flex-col items-center rounded-2xl border border-border bg-surface px-8 py-12 text-center shadow-sm">
        <img
          src="/brand/centra-logo.svg"
          alt="Centra"
          className="mb-8 h-9 w-auto dark:hidden"
        />
        <img
          src="/brand/centra-logo-white.svg"
          alt="Centra"
          className="mb-8 hidden h-9 w-auto dark:block"
        />

        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-surface-2 text-accent ring-1 ring-border">
          <WifiOff className="h-7 w-7" aria-hidden="true" />
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-text">
          You are not connected
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Check your internet connection. Centra will reconnect automatically as soon as you're back online.
        </p>

        <button
          type="button"
          onClick={handleRetry}
          disabled={checking}
          className="mt-8 inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} aria-hidden="true" />
          {checking ? "Checking connection…" : "Try again"}
        </button>
      </div>
    </div>
  );
}

/**
 * Slim, non-intrusive connectivity bar mounted at the top of AppShell whenever
 * the user is offline, syncing, or has saved offline changes waiting to sync.
 */
export function OfflineBanner() {
  const { online, checking, checkNow } = useOnlineStatus();
  const queuedCount = useOfflineQueueCount();
  const syncing = useOfflineSyncState();
  const qc = useQueryClient();

  if (online && queuedCount === 0 && !syncing) return null;

  const handleRetry = async () => {
    const ok = await checkNow();
    if (ok) {
      await syncOfflineChanges(qc);
    }
  };

  const handleSyncNow = () => {
    void syncOfflineChanges(qc);
  };

  if (!online) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-warn/30 bg-warn-bg px-4 py-1.5 text-xs font-medium text-warn"
      >
        <span className="inline-flex items-center gap-1.5">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            You are offline — viewing saved data
            {queuedCount > 0 ? ` (${queuedCount} saved change${queuedCount === 1 ? "" : "s"} queued)` : ""}
          </span>
        </span>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={checking}
          className="inline-flex items-center gap-1 rounded border border-warn/40 bg-surface/80 px-2 py-0.5 text-xs font-semibold text-warn transition hover:bg-surface disabled:opacity-60"
        >
          <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} aria-hidden="true" />
          {checking ? "Checking…" : "Retry"}
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-info/30 bg-info-bg px-4 py-1.5 text-xs font-medium text-info"
    >
      <span className="inline-flex items-center gap-1.5">
        <CloudUpload className={`h-3.5 w-3.5 shrink-0 ${syncing ? "animate-pulse" : ""}`} aria-hidden="true" />
        <span>
          {syncing
            ? `Back online — syncing ${queuedCount || 1} saved change${queuedCount === 1 ? "" : "s"}…`
            : `Back online — syncing ${queuedCount} saved change${queuedCount === 1 ? "" : "s"}…`}
        </span>
      </span>
      <button
        type="button"
        onClick={handleSyncNow}
        disabled={syncing}
        className="inline-flex items-center gap-1 rounded border border-info/40 bg-surface/80 px-2 py-0.5 text-xs font-semibold text-info transition hover:bg-surface disabled:opacity-60"
      >
        <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
        {syncing ? "Syncing…" : "Sync now"}
      </button>
    </div>
  );
}

/**
 * Global online listener mounted in __root.tsx: automatically flushes queued offline
 * mutations when connectivity returns and refreshes React Query caches.
 */
export function OfflineSyncManager() {
  const qc = useQueryClient();

  useEffect(() => {
    const onOnline = () => {
      void syncOfflineChanges(qc);
    };
    window.addEventListener("online", onOnline);
    // Also flush any leftover queued mutations if the app starts while online.
    if (typeof navigator === "undefined" || navigator.onLine) {
      void syncOfflineChanges(qc);
    }
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [qc]);

  return null;
}

import { describeAccess } from "@finance-desk/contracts";
import { MessageSquareText, WifiOff } from "lucide-react";
import { UnitAvatar } from "@/components/ui/unit-avatar";
import { appVersion } from "@/lib/news";
import { useOfflineQueueCount, useOfflineSyncState, useOnlineStatus } from "@/lib/offline";
import { modKey } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";

export interface StatusBarProps {
  onOpenPalette: () => void;
  onToggleAi: () => void;
  onOpenShortcuts: () => void;
  aiOpen: boolean;
}

/**
 * Slim 24px desktop OS status bar anchored along the bottom edge of AppShell.
 * Surfaces active workspace/role, live sync state, quick command/AI triggers, and version.
 */
export function StatusBar({ onOpenPalette, onToggleAi, onOpenShortcuts, aiOpen }: StatusBarProps) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const { online } = useOnlineStatus();
  const queuedCount = useOfflineQueueCount();
  const syncing = useOfflineSyncState();

  const roleText = me?.developer ? "Developer" : unit?.access ? describeAccess(unit.access) : "";

  return (
    <footer
      aria-label="Workspace status"
      className="cx-statusbar cx-titlebar hidden h-6 shrink-0 select-none items-center justify-between gap-3 border-t border-white/[0.06] px-3 text-[11px] text-side-muted md:flex print:hidden"
    >
      {/* Left: Workspace + Sync state */}
      <div className="flex min-w-0 items-center gap-3">
        {unit && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-side-text/90" title={roleText ? `${unit.name} · ${roleText}` : unit.name}>
            <UnitAvatar unit={unit} size="xs" />
            <span className="truncate font-medium">{unit.name}</span>
            {roleText && <span className="hidden truncate text-side-muted lg:inline">· {roleText}</span>}
          </span>
        )}

        <span className="h-3 w-px bg-white/10" aria-hidden="true" />

        {!online ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-amber-300">
            <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Offline{queuedCount > 0 ? ` · ${queuedCount} queued` : ""}</span>
          </span>
        ) : syncing ? (
          <span className="inline-flex items-center gap-1.5 text-sky-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" aria-hidden="true" />
            <span>Syncing…</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-side-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            <span>In sync</span>
          </span>
        )}
      </div>

      {/* Right: Quick triggers & version */}
      <div className="flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenPalette}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-side-muted transition-colors hover:bg-white/10 hover:text-white"
        >
          <span>Command</span>
          <span className="text-[11px] opacity-75">{modKey}K</span>
        </button>
        <button
          type="button"
          onClick={onToggleAi}
          className={`inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-white/10 hover:text-white ${
            aiOpen ? "text-white" : "text-side-muted"
          }`}
        >
          <MessageSquareText className="h-3 w-3 text-[var(--cx-module)]" aria-hidden="true" />
          <span>AI</span>
          <span className="text-[11px] opacity-75">{modKey}J</span>
        </button>
        <button
          type="button"
          onClick={onOpenShortcuts}
          className="rounded px-1 py-0.5 text-side-muted transition-colors hover:bg-white/10 hover:text-white"
          title="Keyboard shortcuts (?)"
        >
          Shortcuts ?
        </button>
        <span className="h-3 w-px bg-white/10" aria-hidden="true" />
        <span className="tabular-nums opacity-80">v{appVersion()}</span>
      </div>
    </footer>
  );
}

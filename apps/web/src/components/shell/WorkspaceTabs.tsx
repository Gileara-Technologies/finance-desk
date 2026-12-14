import { useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { MODULES } from "@/lib/modules";
import { modKey } from "@/lib/platform";
import { activateTab, closeTab, useWorkspaceTabs } from "@/lib/tabs";

/**
 * Slim 32px desktop workspace tab strip (Arc / VS Code style).
 * Hidden when only 0–1 tabs are open so single-page browsing stays uncluttered.
 */
export function WorkspaceTabs() {
  const { tabs, activeId } = useWorkspaceTabs();
  const navigate = useNavigate();

  if (tabs.length <= 1) return null;

  const handleActivate = (id: string) => {
    const tab = activateTab(id);
    if (tab) void navigate({ to: tab.path });
  };

  const handleClose = (id: string) => {
    const wasActive = id === activeId;
    const next = closeTab(id);
    if (wasActive && next) {
      void navigate({ to: next.path });
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Open workspace tabs"
      className="hidden h-8 shrink-0 select-none items-center gap-1 overflow-x-auto border-b border-border bg-surface-2/85 px-1.5 md:flex print:hidden"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        const accent = MODULES[tab.module]?.accent ?? "var(--cx-module)";

        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            title={tab.title}
            onClick={() => handleActivate(tab.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleActivate(tab.id);
              }
            }}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                handleClose(tab.id);
              }
            }}
            className={`group relative flex h-[26px] max-w-[200px] min-w-[96px] shrink-0 cursor-pointer items-center gap-2 rounded-md border px-2 text-[12px] transition-colors ${
              isActive
                ? "border-border bg-surface font-medium text-text shadow-[inset_0_-2px_0_var(--cx-module)]"
                : "border-transparent text-muted hover:bg-surface/65 hover:text-text"
            }`}
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: accent }}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">{tab.title}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Close ${tab.title}`}
              title={`Close tab (${modKey}+W)`}
              onClick={(e) => {
                e.stopPropagation();
                handleClose(tab.id);
              }}
              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded transition-opacity hover:bg-surface-2 hover:text-text ${
                isActive
                  ? "opacity-75 hover:opacity-100"
                  : "opacity-0 group-hover:opacity-75 group-focus-within:opacity-75 hover:!opacity-100"
              }`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

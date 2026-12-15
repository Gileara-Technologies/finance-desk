import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ChevronRight, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, MessageSquareText, ShieldAlert } from "lucide-react";
import { NotificationsBell } from "@/components/NotificationsBell";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { findBreadcrumb, MODULE_HOME, type NavItem } from "@/lib/nav";
import { desktop, modKey, windowToggleMaximize } from "@/lib/platform";
import { useDesktopOs, WindowControls } from "./WindowControls";

export interface TitleBarProps {
  module: ModuleKey;
  nav: NavItem[];
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenMobileMenu: () => void;
  onOpenPalette: () => void;
  onToggleAi: () => void;
  aiOpen: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  isSandbox: boolean;
}

/**
 * Unified 38px desktop titlebar (48px on mobile).
 * On Windows/Linux Tauri, hosts the drag region and custom Min/Max/Close buttons.
 * On macOS Tauri, reserves 76px on the left for native Overlay traffic lights.
 */
export function TitleBar({
  module,
  nav,
  sidebarOpen,
  onToggleSidebar,
  onOpenMobileMenu,
  onOpenPalette,
  onToggleAi,
  aiOpen,
  onRefresh,
  refreshing,
  isSandbox,
}: TitleBarProps) {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const os = useDesktopOs();
  const mod = MODULES[module];
  const crumb = findBreadcrumb(pathname, module, nav);

  const onBarDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!desktop) return;
    if ((e.target as HTMLElement).closest("button, a, input, [role='button']")) return;
    void windowToggleMaximize();
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={onBarDoubleClick}
      className="cx-titlebar flex h-12 shrink-0 select-none items-center gap-2 text-side-text md:h-[38px]"
    >
      {/* Left: Mobile menu / Sidebar toggle / History / Breadcrumbs */}
      <div
        data-tauri-drag-region
        className={`flex min-w-0 items-center gap-1 pl-2 md:pl-2.5 ${desktop && os === "macos" ? "md:pl-[76px]" : ""}`}
      >
        <button
          type="button"
          aria-label="Open navigation"
          onClick={onOpenMobileMenu}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-side-text hover:bg-white/10 hover:text-white md:hidden"
        >
          <MenuIcon className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          title={`${sidebarOpen ? "Collapse" : "Expand"} sidebar (${modKey}+B)`}
          onClick={onToggleSidebar}
          className="hidden h-7 w-7 items-center justify-center rounded-md text-side-text/80 transition-colors hover:bg-white/10 hover:text-white md:inline-flex"
        >
          {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
        </button>

        <div className="hidden items-center gap-0.5 sm:flex">
          <button
            type="button"
            title="Back (Alt+←)"
            aria-label="Back"
            onClick={() => router.history.back()}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-side-text/75 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Forward (Alt+→)"
            aria-label="Forward"
            onClick={() => router.history.forward()}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-side-text/75 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div data-tauri-drag-region className="ml-1 flex min-w-0 items-center gap-1.5 text-[13px]">
          <Link
            to="/"
            title="Centra Home"
            aria-label="Go to Centra Home"
            data-tap
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-white/10"
          >
            <img src={mod.mark} alt="" className="h-4 w-4" />
          </Link>
          <Link
            to={MODULE_HOME[module]}
            title={`Go to ${mod.title}`}
            className="truncate rounded px-1 py-0.5 font-semibold text-white/90 transition-colors hover:bg-white/10 hover:text-white"
          >
            {crumb.moduleTitle}
          </Link>
          {crumb.pageLabel && crumb.pageLabel !== "Overview" && crumb.pageLabel !== "Home" && crumb.pageLabel !== `${crumb.moduleTitle} home` && crumb.pageLabel !== "Centra home" && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-side-muted/70" />
              <span data-tauri-drag-region className="hidden truncate text-side-text sm:inline">
                {crumb.pageLabel}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Center: Linear / VS Code style Command Palette trigger */}
      <div data-tauri-drag-region className="flex flex-1 items-center justify-center px-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title={`Command palette (${modKey}+K)`}
          className="group hidden h-[26px] w-full max-w-[360px] items-center gap-2 rounded-md border border-white/[0.09] bg-white/[0.05] px-2.5 text-left text-xs text-side-muted transition-colors hover:border-white/[0.16] hover:bg-white/[0.09] hover:text-side-text md:flex"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-side-muted group-hover:text-side-text" />
          <span className="min-w-0 flex-1 truncate">Search or jump to…</span>
          <kbd className="cx-kbd border border-white/15 bg-white/[0.06] text-[11px] text-side-text/80">{modKey} K</kbd>
        </button>
      </div>

      {/* Right: Mobile Search, Sandbox pill, Soft Refresh, Notifications, OS Window Controls */}
      <div className="flex h-full shrink-0 items-center gap-1 pr-2 md:pr-0">
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Search or jump to"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-side-text hover:bg-white/10 hover:text-white md:hidden"
        >
          <Search className="h-4 w-4" />
        </button>

        {isSandbox && (
          <span
            role="status"
            title="Sandbox environment: test data only, isolated from live production"
            className="inline-flex items-center gap-1 rounded bg-amber-400/90 px-1.5 py-0.5 text-[11px] font-bold text-amber-950"
          >
            <ShieldAlert className="h-3 w-3 shrink-0" />
            <span className="hidden sm:inline">Sandbox</span>
          </span>
        )}

        <button
          type="button"
          title={`Centra AI (${modKey}+J)`}
          aria-label="Toggle Centra AI panel"
          aria-pressed={aiOpen}
          onClick={onToggleAi}
          className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors ${
            aiOpen
              ? "bg-white/15 text-white"
              : "text-side-text/85 hover:bg-white/10 hover:text-white"
          }`}
        >
          <MessageSquareText className="h-3.5 w-3.5 text-[var(--cx-module)]" />
          <span className="hidden lg:inline">AI</span>
        </button>

        <button
          type="button"
          title="Refresh data (F5)"
          aria-label="Refresh data"
          onClick={onRefresh}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-side-text/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-white" : ""}`} />
        </button>

        <div className="flex items-center pr-1 md:pr-2">
          <NotificationsBell variant="chrome" />
        </div>

        <WindowControls />
      </div>
    </header>
  );
}

import { PasskeyGate } from "@/components/PasskeyGate";
import { SessionExpired } from "@/components/SessionExpired";
import { useModuleColours } from "@/lib/theme";
import { recordVisit } from "@/lib/recent";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmHost } from "@/lib/confirm";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AiAssistant } from "@/components/AiAssistant";
import { OfflineBanner } from "@/components/OfflineScreen";
import { CommandPalette, ShortcutsModal } from "@/components/shell/CommandPalette";
import { MobileDrawer } from "@/components/shell/MobileDrawer";
import { ModuleRail } from "@/components/shell/ModuleRail";
import { ModuleSidebar } from "@/components/shell/ModuleSidebar";
import { StatusBar } from "@/components/shell/StatusBar";
import { TitleBar } from "@/components/shell/TitleBar";
import { WorkspaceTabs } from "@/components/shell/WorkspaceTabs";
import { sortTables } from "@/lib/sortTables";
import { fitTables } from "@/lib/fitTables";
import { api } from "@/lib/api";
import type { ModuleKey } from "@/lib/modules";
import { accessibleModules, findBreadcrumb, MODULE_HOME, navForModule } from "@/lib/nav";
import { address, desktop, onTrayNavigate, requestInit } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { closeTab, reopenClosedTab, syncActiveTab, useWorkspaceTabs } from "@/lib/tabs";
import { Toaster } from "@/lib/toast";

const SIDEBAR_OPEN_KEY = "centra.sidebar.open";
const SIDEBAR_WIDTH_KEY = "centra.sidebar.width";
const DEFAULT_SIDEBAR_WIDTH = 224;
const MIN_SIDEBAR_WIDTH = 188;
const MAX_SIDEBAR_WIDTH = 304;

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function loadWidth(): number {
  try {
    const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(n) && n >= MIN_SIDEBAR_WIDTH && n <= MAX_SIDEBAR_WIDTH) return n;
  } catch {
    // ignore
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function AppShell({ module = "centra", children }: { module?: ModuleKey; children: ReactNode }) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const coloured = useModuleColours();
  const nav = navForModule(module, me, unit);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { tabs, activeId } = useWorkspaceTabs();
  const tabCount = tabs.length;
  const cleanPath = pathname.replace(/^\/next(?=\/|$)/, "") || "/";
  const crumb = findBreadcrumb(pathname, module, nav);
  const pageTitle =
    crumb.pageLabel === "Overview"
      ? `${crumb.moduleTitle} overview`
      : crumb.pageLabel === "Home"
        ? "Centra home"
        : (crumb.pageLabel ?? crumb.moduleTitle);

  const email = me?.email ?? "";
  const visited = crumb.pageLabel && !["/", "/next"].includes(cleanPath) ? crumb.pageLabel : "";
  useEffect(() => {
    // Only the pages in the menus: a record's own address is not remembered.
    const item = nav.find((n) => n.to === cleanPath);
    if (email && visited && item) recordVisit(email, { to: item.to, label: item.label === "Overview" ? pageTitle : item.label, module });
  }, [email, cleanPath, visited]);

  const [sidebarOpen, setSidebarOpen] = useState(() => loadBool(SIDEBAR_OPEN_KEY, true));
  const [sidebarWidth, setSidebarWidth] = useState(loadWidth);
  const [resizing, setResizing] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshTimerRef = useRef<number | null>(null);

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await fetch(address("/health"), requestInit({ method: "GET" }));
      if (!res.ok) return { ok: false, environment: "production" };
      return (await res.json()) as { ok: boolean; environment?: string };
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const winEnv =
    typeof window !== "undefined" ? (window as { CENTRA_CONFIG?: { environment?: string } }).CENTRA_CONFIG?.environment : undefined;
  const isSandbox = (health?.environment ?? winEnv) === "sandbox";
  const isHolding = unit?.kind === "holding";
  const myEmail = (me?.email ?? "").toLowerCase();

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_OPEN_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  /** Soft data refresh: invalidates active queries cleanly instead of flashing a full page reload. */
  const softRefresh = useCallback(() => {
    setRefreshing(true);
    void qc.invalidateQueries().finally(() => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => setRefreshing(false), 450);
    });
  }, [qc]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
    };
  }, []);

  // Apply the active module theme hue (centra, finance, hr, procurement, inventory, projects) on <html>
  // so light and dark tokens adapt cleanly to each module while Centra Home stays default dark blue.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.module = coloured ? module : "centra";
    return () => {
      root.dataset.module = "centra";
    };
  }, [module, coloured]);

  // Keep the active workspace tab and recent routes list synced with route changes.
  useEffect(() => {
    syncActiveTab(cleanPath, pageTitle, module);
  }, [cleanPath, pageTitle, module]);

  // Drag-to-resize sidebar width (Linear-style)
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      const next = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = (ev: MouseEvent) => {
      const finalW = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, startW + (ev.clientX - startX)));
      setSidebarWidth(finalW);
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(finalW));
      } catch {
        // ignore
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Other people's changes arrive every 15 seconds while the app is visible.
  useEffect(() => {
    let since = new Date().toISOString();
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      let d;
      try {
        d = await api("GET /api/changes", { query: { since } });
      } catch {
        return;
      }
      since = d.now || since;
      const theirs = d.changes.filter((c) => c.actor.toLowerCase() !== myEmail);
      if (!theirs.length) return;
      window.dispatchEvent(new CustomEvent("centra:changed", { detail: theirs }));
      // Keep a dialog the person has open untouched.
      if (!document.querySelector("[role='dialog']")) void qc.invalidateQueries();
    };
    const timer = window.setInterval(tick, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [myEmail, qc]);

  // Records stay tables at every width, sortable by their headings. A table that is a form stacks on a phone (styles.css).
  useEffect(() => {
    const mark = (cell: Element, name: string, on: boolean) => {
      if (cell.hasAttribute(name) !== on) cell.toggleAttribute(name, on);
    };
    const stack = () => {
      document.querySelectorAll("table").forEach((table) => {
        const form = Boolean(table.querySelector('tbody :is(input:not([type="checkbox"], [type="radio"]), select, textarea)'));
        table.classList.toggle("stack-table", form);
        const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        if (!heads.length) return;
        table.querySelectorAll("tbody tr, tfoot tr").forEach((tr) => {
          const total = tr.parentElement?.tagName === "TFOOT";
          let column = 0;
          [...tr.children].forEach((cell, i) => {
            const span = (cell as HTMLTableCellElement).colSpan || 1;
            const head = /^actions?$/i.test(heads[column] ?? "") ? "" : (heads[column] ?? "");
            column += span;
            const title = i === 0 && span < heads.length && (total || (cell.textContent?.trim() ?? "") !== "");
            mark(cell, "data-stack-title", title);
            const label = title || span >= heads.length ? "" : head;
            if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
            mark(cell, "data-actions", !title && !head && !!cell.querySelector("button, a"));
          });
        });
      });
    };
    stack();
    const observer = new MutationObserver(stack);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => sortTables(), []);
  useEffect(() => fitTables(), []);

  // System tray quick-launch navigation (Windows/macOS/Linux Tauri)
  useEffect(() => {
    return onTrayNavigate((path) => {
      void navigate({ to: path });
    });
  }, [navigate]);

  // No browser right-click menu on the app's own furniture (everywhere in Tauri; in a browser
  // only the rail, sidebar and bars, so links and page content keep theirs). Inputs and selected
  // text always keep copy and paste.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (isEditableTarget(e.target)) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!desktop && (!el?.closest(".cx-rail") || el.closest("main, a"))) return;
      const selection = window.getSelection()?.toString();
      if (selection && selection.length > 0) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Global desktop keyboard shortcuts (Ctrl/Cmd+K, Ctrl/Cmd+B, Ctrl/Cmd+J, Ctrl/Cmd+W, Ctrl/Cmd+Shift+T, Ctrl/Cmd+1..6, Alt+Left/Right, F5, ?)
  useEffect(() => {
    const mods = accessibleModules(me, unit);
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setAiOpen((prev) => !prev);
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
        if (tabCount > 1 && activeId) {
          e.preventDefault();
          const next = closeTab(activeId);
          if (next) void navigate({ to: next.path });
        }
        return;
      }

      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "t") {
        const restored = reopenClosedTab();
        if (restored) {
          e.preventDefault();
          void navigate({ to: restored.path });
        }
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "6") {
        const target = mods[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          void navigate({ to: MODULE_HOME[target] });
        }
        return;
      }

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        router.history.back();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        router.history.forward();
        return;
      }

      if (e.key === "F5") {
        e.preventDefault();
        if (e.shiftKey) window.location.reload();
        else softRefresh();
        return;
      }

      if (desktop && mod && e.key.toLowerCase() === "r") {
        e.preventDefault();
        if (e.shiftKey) window.location.reload();
        else softRefresh();
        return;
      }

      if (e.key === "?" && !mod && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [me, unit, navigate, router, toggleSidebar, softRefresh, tabCount, activeId]);

  return (
    <div
      className="cx-rail flex h-full w-full flex-col overflow-hidden"
      style={isHolding && coloured ? { ["--cx-module" as string]: "#d4af37" } : undefined}
    >
      {isSandbox && <div className="h-[2px] w-full shrink-0 bg-amber-400" aria-hidden="true" />}

      {/* Unified 38px Desktop Titlebar / 48px Mobile Top Bar */}
      <TitleBar
        module={module}
        nav={nav}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={toggleSidebar}
        onOpenMobileMenu={() => setMobileOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleAi={() => setAiOpen((prev) => !prev)}
        aiOpen={aiOpen}
        onRefresh={softRefresh}
        refreshing={refreshing}
        isSandbox={isSandbox}
      />

      <OfflineBanner />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Toaster />
        <ConfirmHost />

        {/* Discord-style 56px Persistent Module Rail (desktop) */}
        <div className="hidden md:flex">
          <ModuleRail activeModule={module} onOpenShortcuts={() => setShortcutsOpen(true)} />
        </div>

        {/* Linear-style Resizable & Collapsible Sidebar (desktop) */}
        {sidebarOpen && (
          <aside
            style={{ width: sidebarWidth }}
            className="cx-sidebar relative hidden shrink-0 flex-col border-r border-white/[0.06] md:flex"
          >
            <ModuleSidebar module={module} nav={nav} />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={startResize}
              className={`absolute inset-y-0 right-0 z-20 w-1 cursor-col-resize transition-colors ${
                resizing ? "bg-[var(--cx-module)]" : "hover:bg-[var(--cx-module)]/60"
              }`}
            />
          </aside>
        )}

        {/* Inset Rounded Workspace Canvas */}
        <div className="cx-canvas flex min-w-0 flex-1 overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <WorkspaceTabs />
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain">{children}</main>
          </div>
          <AiAssistant open={aiOpen} onOpenChange={setAiOpen} />
        </div>
      </div>

      {/* Slim 24px Desktop OS Status Bar */}
      <StatusBar
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleAi={() => setAiOpen((prev) => !prev)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        aiOpen={aiOpen}
      />

      {/* Mobile Dual-Pane Drawer (Rail + Sidebar) */}
      <MobileDrawer
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        module={module}
        nav={nav}
        isHolding={isHolding}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {/* Linear-style Command Palette & Shortcuts Overlay */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onToggleSidebar={toggleSidebar}
        onRefresh={softRefresh}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <SessionExpired />
      <PasskeyGate />
    </div>
  );
}

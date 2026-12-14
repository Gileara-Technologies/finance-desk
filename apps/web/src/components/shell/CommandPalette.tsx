import * as Dialog from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, Contrast, CornerDownLeft, Keyboard, LogOut, Monitor, Moon, PanelLeft, RefreshCw, Search, Sun, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { checkForUpdates } from "@/components/DesktopUpdate";
import { UnitAvatar } from "@/components/ui/unit-avatar";
import { auth, rememberUnit } from "@/lib/api";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { allAccessibleNav } from "@/lib/nav";
import { clearSeen } from "@/lib/news";
import { modKey } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { openInNewTab, useRecentRoutes } from "@/lib/tabs";
import { useTheme } from "@/lib/theme";

interface PaletteItem {
  id: string;
  section: "Recent" | "Pages" | "Workspaces" | "Actions";
  module?: ModuleKey;
  label: string;
  subtitle?: string;
  accent?: string;
  icon: ReactNode;
  shortcut?: string;
  searchText: string;
  active?: boolean;
  run: () => void;
  openInNewTab?: () => void;
}

interface PrefixHint {
  prefix: string;
  label: string;
  module?: ModuleKey;
  section?: "Workspaces" | "Actions";
}

const PREFIX_HINTS: PrefixHint[] = [
  { prefix: "/f", label: "Finance", module: "finance" },
  { prefix: "/h", label: "HR", module: "hr" },
  { prefix: "/p", label: "Projects", module: "projects" },
  { prefix: "/r", label: "Procurement", module: "procurement" },
  { prefix: "/i", label: "Inventory", module: "inventory" },
  { prefix: "/u", label: "Units", section: "Workspaces" },
  { prefix: ">", label: "Actions", section: "Actions" },
];

interface ParsedQuery {
  prefixLabel?: string;
  moduleFilter?: ModuleKey;
  sectionFilter?: "Workspaces" | "Actions";
  terms: string[];
  isEmpty: boolean;
}

function parseQuery(raw: string): ParsedQuery {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { terms: [], isEmpty: true };
  }

  if (trimmed.startsWith(">")) {
    const rest = trimmed.slice(1).trim().toLowerCase();
    return {
      prefixLabel: "Actions",
      sectionFilter: "Actions",
      terms: rest ? rest.split(/\s+/).filter(Boolean) : [],
      isEmpty: false,
    };
  }

  const slashMatch = trimmed.match(/^(\/[fhpriu])(?:\s+(.*))?$/i);
  if (slashMatch) {
    const code = slashMatch[1].toLowerCase();
    const match = PREFIX_HINTS.find((h) => h.prefix === code);
    const rest = (slashMatch[2] ?? "").trim().toLowerCase();
    if (match) {
      return {
        prefixLabel: match.label,
        moduleFilter: match.module,
        sectionFilter: match.section,
        terms: rest ? rest.split(/\s+/).filter(Boolean) : [],
        isEmpty: false,
      };
    }
  }

  return {
    terms: trimmed.toLowerCase().split(/\s+/).filter(Boolean),
    isEmpty: false,
  };
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggleSidebar: () => void;
  onRefresh: () => void;
  onOpenShortcuts: () => void;
}

/**
 * Linear-style Ctrl+K / Cmd+K command palette v2:
 * shows recent routes, supports quick module/section prefixes (/f, /h, /p, /r, /i, /u, >),
 * opens highlighted pages in a new workspace tab with Ctrl/Cmd+Enter,
 * switches companies/units, or runs workspace actions without touching the mouse.
 */
export function CommandPalette({ open, onOpenChange, onToggleSidebar, onRefresh, onOpenShortcuts }: CommandPaletteProps) {
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const [theme, setTheme] = useTheme();
  const recentRoutes = useRecentRoutes();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const recentItems = useMemo<PaletteItem[]>(() => {
    const close = () => onOpenChange(false);
    return recentRoutes.map((r) => {
      const m = MODULES[r.module];
      const modName = r.module === "centra" ? "Centra" : m.sub;
      return {
        id: `recent:${r.path}`,
        section: "Recent",
        module: r.module,
        label: r.title,
        subtitle: modName,
        icon: (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.accent }} />
          </span>
        ),
        searchText: `${r.title} ${modName} ${r.path}`.toLowerCase(),
        run: () => {
          close();
          void navigate({ to: r.path });
        },
        openInNewTab: () => {
          close();
          openInNewTab(r.path, r.title, r.module);
          void navigate({ to: r.path });
        },
      };
    });
  }, [recentRoutes, navigate, onOpenChange]);

  const items = useMemo<PaletteItem[]>(() => {
    const close = () => onOpenChange(false);

    const pageItems: PaletteItem[] = allAccessibleNav(me, currentUnit).map((nav) => {
      const m = MODULES[nav.module];
      const modName = nav.module === "centra" ? "Centra" : m.sub;
      return {
        id: `page:${nav.to}`,
        section: "Pages",
        module: nav.module,
        label: nav.label,
        subtitle: `${modName} · ${nav.group}`,
        accent: m.accent,
        icon: nav.icon,
        searchText: `${nav.label} ${modName} ${m.title} ${nav.group} ${(nav.keywords ?? []).join(" ")}`.toLowerCase(),
        run: () => {
          close();
          void navigate({ to: nav.to });
        },
        openInNewTab: () => {
          close();
          openInNewTab(nav.to, nav.label, nav.module);
          void navigate({ to: nav.to });
        },
      };
    });

    const unitItems: PaletteItem[] = (me?.units ?? []).map((u) => ({
      id: `unit:${u.id}`,
      section: "Workspaces",
      label: u.name,
      subtitle: u.kind === "holding" ? "Holding company" : u.kind === "subsidiary" ? "Company" : "Component",
      icon: <UnitAvatar unit={u} size="xs" />,
      active: u.id === currentUnit?.id,
      searchText: `${u.name} ${u.kind} switch workspace company unit`.toLowerCase(),
      run: () => {
        close();
        rememberUnit(u.id);
        void qc.invalidateQueries();
      },
    }));

    const actionItems: PaletteItem[] = [
      {
        id: "action:refresh",
        section: "Actions",
        label: "Refresh workspace data",
        subtitle: "Reload live data without restarting the window",
        icon: <RefreshCw className="h-4 w-4 shrink-0" />,
        shortcut: "F5",
        searchText: "refresh reload sync data f5",
        run: () => {
          close();
          onRefresh();
        },
      },
      {
        id: "action:sidebar",
        section: "Actions",
        label: "Toggle sidebar",
        icon: <PanelLeft className="h-4 w-4 shrink-0" />,
        shortcut: `${modKey}+B`,
        searchText: "toggle collapse expand sidebar navigation",
        run: () => {
          close();
          onToggleSidebar();
        },
      },
      {
        id: "action:theme-light",
        section: "Actions",
        label: "Switch to Light theme",
        icon: <Sun className="h-4 w-4 shrink-0" />,
        active: theme === "light",
        searchText: "theme light appearance bright mode",
        run: () => {
          close();
          setTheme("light");
        },
      },
      {
        id: "action:theme-dark",
        section: "Actions",
        label: "Switch to Dark theme",
        icon: <Moon className="h-4 w-4 shrink-0" />,
        active: theme === "dark",
        searchText: "theme dark appearance night mode",
        run: () => {
          close();
          setTheme("dark");
        },
      },
      {
        id: "action:theme-high-contrast",
        section: "Actions",
        label: "Switch to High-Contrast theme",
        icon: <Contrast className="h-4 w-4 shrink-0" />,
        active: theme === "high-contrast",
        searchText: "theme high contrast accessibility a11y appearance",
        run: () => {
          close();
          setTheme("high-contrast");
        },
      },
      {
        id: "action:theme-system",
        section: "Actions",
        label: "Use System theme",
        icon: <Monitor className="h-4 w-4 shrink-0" />,
        active: theme === "system",
        searchText: "theme auto system appearance",
        run: () => {
          close();
          setTheme("system");
        },
      },
      {
        id: "action:updates",
        section: "Actions",
        label: "Check for updates",
        icon: <RefreshCw className="h-4 w-4 shrink-0" />,
        searchText: "check updates version release",
        run: () => {
          close();
          void checkForUpdates();
        },
      },
      {
        id: "action:shortcuts",
        section: "Actions",
        label: "Keyboard shortcuts",
        icon: <Keyboard className="h-4 w-4 shrink-0" />,
        shortcut: "?",
        searchText: "keyboard shortcuts hotkeys keys help",
        run: () => {
          close();
          onOpenShortcuts();
        },
      },
      {
        id: "action:signout",
        section: "Actions",
        label: "Sign out",
        icon: <LogOut className="h-4 w-4 shrink-0 text-danger" />,
        searchText: "sign out logout exit account",
        run: () => {
          close();
          void auth
            .signOut()
            .catch(() => undefined)
            .finally(() => {
              clearSeen();
              qc.clear();
              void navigate({ to: "/signin" });
            });
        },
      },
    ];

    return [...pageItems, ...unitItems, ...actionItems];
  }, [me, currentUnit, theme, navigate, qc, onOpenChange, onRefresh, onToggleSidebar, onOpenShortcuts, setTheme]);

  const parsed = useMemo(() => parseQuery(query), [query]);

  const filtered = useMemo(() => {
    if (parsed.isEmpty) {
      return [...recentItems, ...items.slice(0, 28)];
    }

    let pool = items;
    if (parsed.moduleFilter) {
      pool = pool.filter((item) => item.section === "Pages" && item.module === parsed.moduleFilter);
    } else if (parsed.sectionFilter) {
      pool = pool.filter((item) => item.section === parsed.sectionFilter);
    }

    if (parsed.terms.length === 0) {
      return pool.slice(0, 40);
    }
    return pool.filter((item) => parsed.terms.every((t) => item.searchText.includes(t))).slice(0, 40);
  }, [items, recentItems, parsed]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-palette-idx="${selectedIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = filtered[selectedIndex];
      if (!item) return;
      if ((e.ctrlKey || e.metaKey) && item.openInNewTab) {
        item.openInNewTab();
      } else {
        item.run();
      }
    }
  };

  const applyPrefix = (prefix: string) => {
    setQuery(`${prefix} `);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // Group filtered items by section while preserving flat index
  const grouped: { section: string; entries: { item: PaletteItem; flatIndex: number }[] }[] = [];
  filtered.forEach((item, flatIndex) => {
    const existing = grouped.find((g) => g.section === item.section);
    if (existing) existing.entries.push({ item, flatIndex });
    else grouped.push({ section: item.section, entries: [{ item, flatIndex }] });
  });

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content
          onKeyDown={onKeyDown}
          className="fixed left-1/2 top-[13%] z-50 flex max-h-[72vh] w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl outline-none"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Dialog.Description className="sr-only">Jump to any page, switch workspace, or run an action</Dialog.Description>

          {/* Search header */}
          <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-muted" />
            {parsed.prefixLabel && (
              <span className="inline-flex shrink-0 items-center rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-text">
                {parsed.prefixLabel}
              </span>
            )}
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to page, type /f /h /p /u or > for actions…"
              className="w-full min-w-0 bg-transparent text-sm text-text placeholder:text-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-text"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <kbd className="cx-kbd border border-border bg-surface-2 text-[10px] text-muted">Esc</kbd>
          </div>

          {/* Compact prefix hint strip when query is empty */}
          {parsed.isEmpty && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-surface-2/40 px-3.5 py-1.5 text-[11px] text-muted">
              {PREFIX_HINTS.map((hint, idx) => (
                <span key={hint.prefix} className="inline-flex items-center gap-1.5">
                  {idx > 0 && <span aria-hidden="true" className="text-border-strong">·</span>}
                  <button
                    type="button"
                    onClick={() => applyPrefix(hint.prefix)}
                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-surface-2 hover:text-text"
                  >
                    <code className="font-mono text-[10.5px] font-semibold text-text/85">{hint.prefix}</code>
                    <span>{hint.label}</span>
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Results list */}
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {grouped.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted">No matching pages, workspaces, or commands.</p>
            ) : (
              grouped.map((group) => (
                <div key={group.section} className="mb-1.5 last:mb-0">
                  <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{group.section}</p>
                  {group.entries.map(({ item, flatIndex }) => {
                    const selected = flatIndex === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-palette-idx={flatIndex}
                        onMouseEnter={() => setSelectedIndex(flatIndex)}
                        onClick={(e) => {
                          if ((e.ctrlKey || e.metaKey) && item.openInNewTab) {
                            item.openInNewTab();
                          } else {
                            item.run();
                          }
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                          selected ? "bg-surface-2 text-text" : "text-text/85 hover:bg-surface-2/60"
                        }`}
                      >
                        <span className={selected ? "text-accent" : "text-muted"}>{item.icon}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                        {item.subtitle && (
                          <span className="hidden items-center gap-1.5 truncate text-xs text-muted sm:inline-flex">
                            {item.accent && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.accent }} />}
                            {item.subtitle}
                          </span>
                        )}
                        {item.active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                        {item.shortcut && (
                          <kbd className="cx-kbd border border-border bg-surface text-[10px] text-muted">{item.shortcut}</kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Footer hints */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border bg-surface-2/60 px-3.5 py-1.5 text-[11px] text-muted">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">↑</kbd>
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">↓</kbd>
                Navigate
              </span>
              <span aria-hidden="true" className="text-border-strong">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">
                  <CornerDownLeft className="h-2.5 w-2.5" />
                </kbd>
                Open
              </span>
              <span aria-hidden="true" className="text-border-strong">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">{modKey}</kbd>
                <span>+</span>
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">
                  <CornerDownLeft className="h-2.5 w-2.5" />
                </kbd>
                New tab
              </span>
              <span aria-hidden="true" className="text-border-strong">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="cx-kbd border border-border bg-surface text-[10px]">Esc</kbd>
                Close
              </span>
            </div>
            <span className="tabular-nums">{filtered.length} result{filtered.length === 1 ? "" : "s"}</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Keyboard shortcuts reference overlay (opened via ? or the Rail keyboard icon). */
export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const rows: { keys: string[]; label: string }[] = [
    { keys: [modKey, "K"], label: "Open command palette (jump anywhere)" },
    { keys: [modKey, "Enter"], label: "Open in new tab" },
    { keys: [modKey, "W"], label: "Close tab" },
    { keys: [modKey, "Shift", "T"], label: "Reopen closed tab" },
    { keys: [modKey, "J"], label: "Toggle docked Centra AI panel" },
    { keys: [modKey, "B"], label: "Collapse or expand sidebar" },
    { keys: [modKey, "1–6"], label: "Switch directly between modules" },
    { keys: ["Alt", "← / →"], label: "Navigate back / forward" },
    { keys: ["J", "K"], label: "Move up / down in registers & lists" },
    { keys: ["Enter"], label: "Open highlighted row" },
    { keys: ["F5"], label: "Soft refresh workspace data" },
    { keys: ["Shift", "F5"], label: "Hard reload window" },
    { keys: ["?"], label: "Show keyboard shortcuts" },
  ];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[82vh] w-[min(28rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border-strong bg-surface p-5 shadow-2xl outline-none">
          <div className="flex items-center justify-between pb-3">
            <div className="flex items-center gap-2">
              <Keyboard className="h-4 w-4 text-accent" />
              <Dialog.Title className="text-sm font-semibold text-text">Keyboard shortcuts</Dialog.Title>
            </div>
            <Dialog.Close aria-label="Close" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-text">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">Global desktop keyboard shortcuts for Centra</Dialog.Description>
          <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {rows.map((r) => (
              <div key={r.label} className="flex items-center justify-between gap-4 py-2 text-[13px]">
                <span className="text-text/90">{r.label}</span>
                <div className="flex shrink-0 items-center gap-1">
                  {r.keys.map((k) => (
                    <kbd key={k} className="cx-kbd border border-border bg-surface-2 text-muted">
                      {k}
                    </kbd>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

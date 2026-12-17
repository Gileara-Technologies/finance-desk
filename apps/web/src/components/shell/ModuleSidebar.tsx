import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Contrast, LogOut, Monitor, Moon, Pin, PinOff, RefreshCw, Megaphone, Settings, Sun, User, Palette } from "lucide-react";
import { useEffect, useState } from "react";
import { checkForUpdates } from "@/components/DesktopUpdate";
import { UnitPicker } from "@/components/UnitPicker";
import { auth, serverUrl } from "@/lib/api";
import { MODULES, type ModuleKey } from "@/lib/modules";
import type { NavItem } from "@/lib/nav";
import { appVersion, clearSeen } from "@/lib/news";
import { usePinnedNav } from "@/lib/pins";
import { useCurrentUnit, useMe } from "@/lib/session";
import { setModuleColours, useModuleColours, useTheme } from "@/lib/theme";

const COLLAPSED_GROUPS_KEY = "centra.sidebar.collapsedGroups";

function loadCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSED_GROUPS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export interface ModuleSidebarProps {
  module: ModuleKey;
  nav: NavItem[];
  onNavigate?: () => void;
}

const navRowClass =
  "flex h-[30px] items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-side-text/90 transition-colors hover:bg-white/[0.06] hover:text-white";

/**
 * Linear-style compact sidebar with collapsible section groups and a
 * Discord-style bottom workspace & user dock.
 */
export function ModuleSidebar({ module, nav, onNavigate }: ModuleSidebarProps) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const mod = MODULES[module];
  const [theme, setTheme] = useTheme();
  const coloured = useModuleColours();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsedGroups);
  const { pins, togglePin, isPinned } = usePinnedNav();

  const toggleCollapsedKey = (key: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (group: string) => {
    toggleCollapsedKey(`${module}:${group}`);
  };

  const cycleTheme = () => {
    setTheme(
      theme === "light"
        ? "dark"
        : theme === "dark"
          ? "high-contrast"
          : theme === "high-contrast"
            ? "system"
            : "light",
    );
  };

  const signOut = async () => {
    await auth.signOut().catch(() => undefined);
    clearSeen();
    qc.clear();
    void navigate({ to: "/signin" });
  };

  // Group items preserving order
  const groups: { name: string; items: NavItem[] }[] = [];
  for (const item of nav) {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) last.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }

  const ThemeIcon =
    theme === "light" ? Sun : theme === "dark" ? Moon : theme === "high-contrast" ? Contrast : Monitor;
  const themeLabel =
    theme === "light" ? "Light" : theme === "dark" ? "Dark" : theme === "high-contrast" ? "High contrast" : "Auto";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col select-none">
      {/* Module header */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: "var(--cx-module)" }} />
          <span className="truncate text-sm font-semibold tracking-[-0.01em] text-white">{mod.title}</span>
        </div>
        {unit?.kind === "holding" && (
          <span className="shrink-0 rounded bg-[#d4af37]/20 px-1.5 py-0.5 text-[11px] font-semibold text-[#f3d46b]">
            Holding
          </span>
        )}
      </div>

      {/* Collapsible nav groups */}
      <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-2.5" aria-label={mod.title}>
        {pins.length > 0 && (
          <div className="flex flex-col gap-0.5 border-b border-white/[0.06] pb-2.5">
            <button
              type="button"
              onClick={() => toggleCollapsedKey("global:PINNED")}
              aria-expanded={!collapsed["global:PINNED"]}
              className="group flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-side-muted transition-colors hover:text-side-text"
            >
              {collapsed["global:PINNED"] ? (
                <ChevronRight className="h-3 w-3 shrink-0 opacity-70" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
              )}
              <span className="truncate">Pinned</span>
            </button>
            {!collapsed["global:PINNED"] && (
              <div className="flex flex-col gap-0.5">
                {pins.map((pin) => {
                  const accent = MODULES[pin.module]?.accent ?? "var(--cx-module)";
                  return (
                    <div key={pin.to} className="group/pin relative">
                      <Link
                        to={pin.to}
                        onClick={onNavigate}
                        className={`${navRowClass} pr-7`}
                        activeProps={{
                          className:
                            "bg-white/[0.11] !text-white shadow-[inset_2.5px_0_0_var(--cx-module)]",
                        }}
                        activeOptions={{ exact: pin.to === "/" || pin.to === `/${pin.module}` }}
                      >
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: accent }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{pin.label}</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => togglePin(pin)}
                        aria-label={`Unpin ${pin.label}`}
                        title="Unpin"
                        className="absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-side-muted opacity-0 transition-opacity hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover/pin:opacity-100"
                      >
                        <PinOff className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {groups.map((group) => {
          const isFolded = Boolean(collapsed[`${module}:${group.name}`]);
          return (
            <div key={group.name} className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => toggleGroup(group.name)}
                aria-expanded={!isFolded}
                className="group flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-side-muted transition-colors hover:text-side-text"
              >
                {isFolded ? (
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-70" />
                ) : (
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                )}
                <span className="truncate">{group.name}</span>
              </button>
              {!isFolded && (
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const pinned = isPinned(item.to);
                    return (
                      <div key={item.to} className="group/row relative">
                        <Link
                          to={item.to}
                          onClick={onNavigate}
                          className={`${navRowClass} pr-7`}
                          activeProps={{
                            className:
                              "bg-white/[0.11] !text-white shadow-[inset_2.5px_0_0_var(--cx-module)]",
                          }}
                          activeOptions={{ exact: Boolean(item.exact) }}
                        >
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => togglePin({ to: item.to, label: item.label, module: item.module })}
                          aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                          aria-pressed={pinned}
                          title={pinned ? "Unpin from sidebar" : "Pin to sidebar"}
                          className={`absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded transition-opacity hover:bg-white/10 hover:text-white focus-visible:opacity-100 ${
                            pinned
                              ? "text-[var(--cx-module)] opacity-85 hover:opacity-100"
                              : "text-side-muted opacity-0 group-hover/row:opacity-100"
                          }`}
                        >
                          <Pin className={`h-3 w-3 ${pinned ? "fill-current" : ""}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Discord-style bottom workspace & user dock */}
      <div className="shrink-0 space-y-1.5 border-t border-white/[0.07] bg-black/15 p-2">
        <UnitPicker variant="sidebar" />

        <div className="flex items-center gap-1.5 rounded-md px-1 py-0.5">
          <Menu.Root>
            <Menu.Trigger
              aria-label="Your account"
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-left transition-colors hover:bg-white/[0.08]"
            >
              {me?.photoAt ? (
                <Photo
                  src={`/api/people/photo?email=${encodeURIComponent(me.email)}&v=${encodeURIComponent(me.photoAt)}`}
                  alt=""
                  className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-white/15"
                />
              ) : (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white ring-1 ring-white/15">
                  {(me?.name || me?.email || "?").slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13px] font-medium text-white/95">{me?.name || me?.email}</p>
                <p className="truncate text-[11px] text-side-muted">{me?.title || `Centra ${appVersion()}`}</p>
              </div>
            </Menu.Trigger>

            <Menu.Portal>
              <Menu.Content
                side="top"
                align="start"
                sideOffset={8}
                collisionPadding={8}
                className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-xl"
              >
                <div className="px-2.5 py-2">
                  <p className="text-sm font-medium text-text">{me?.name || me?.email}</p>
                  {me?.title && <p className="text-xs text-muted">{me.title}</p>}
                  <p className="mt-0.5 text-[11px] text-muted">Centra {appVersion()}</p>
                </div>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item
                  onSelect={() => {
                    void navigate({ to: "/profile" });
                    onNavigate?.();
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  <User className="h-4 w-4" />
                  Your profile
                </Menu.Item>
                <Menu.Item
                  onSelect={() => {
                    void navigate({ to: "/changes" });
                    onNavigate?.();
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  <Megaphone className="h-4 w-4" />
                  What's new
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Label className="px-2.5 py-1 text-[11px] font-semibold text-muted">Appearance</Menu.Label>
                {(
                  [
                    ["light", "Light", <Sun key="s" className="h-3.5 w-3.5" />],
                    ["dark", "Dark", <Moon key="m" className="h-3.5 w-3.5" />],
                    ["high-contrast", "High contrast", <Contrast key="hc" className="h-3.5 w-3.5" />],
                    ["system", "Auto", <Monitor key="a" className="h-3.5 w-3.5" />],
                  ] as const
                ).map(([value, label, ic]) => (
                  <Menu.Item
                    key={value}
                    onSelect={() => setTheme(value)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2"
                  >
                    {ic}
                    <span className="flex-1">{label}</span>
                    {theme === value && <span className="text-xs font-medium text-accent">On</span>}
                  </Menu.Item>
                ))}
                <Menu.CheckboxItem
                  checked={coloured}
                  onCheckedChange={(on) => setModuleColours(Boolean(on))}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  <Palette className="h-3.5 w-3.5" />
                  <span className="flex-1">A colour per module</span>
                  {coloured && <span className="text-xs font-medium text-accent">On</span>}
                </Menu.CheckboxItem>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item
                  onSelect={() => void checkForUpdates()}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2"
                >
                  <RefreshCw className="h-4 w-4" />
                  Check for updates
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item
                  onSelect={signOut}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-danger outline-none data-[highlighted]:bg-surface-2"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>

          <button
            type="button"
            onClick={cycleTheme}
            title={`Theme: ${themeLabel} (click to switch)`}
            aria-label={`Theme: ${themeLabel}`}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-side-muted transition-colors hover:bg-white/10 hover:text-white"
          >
            <ThemeIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              void navigate({ to: "/profile" });
              onNavigate?.();
            }}
            title="Profile & preferences"
            aria-label="Profile and preferences"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-side-muted transition-colors hover:bg-white/10 hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** A picture from the server; on the desktop it is fetched with the sign-in token. */
function Photo({ src, ...rest }: { src: string; alt: string; className?: string }) {
  const [url, setUrl] = useState(() => serverUrl(src).direct);
  useEffect(() => {
    const { direct, fetchBlob } = serverUrl(src);
    if (direct) return setUrl(direct);
    let gone = false;
    let made = "";
    fetchBlob().then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => undefined);
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [src]);
  return url ? <img src={url} {...rest} /> : <span className={rest.className} />;
}

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleHelp, Keyboard } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "@/lib/api";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { accessibleModules, MODULE_HOME } from "@/lib/nav";
import { modKey } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";

export interface ModuleRailProps {
  activeModule: ModuleKey;
  onOpenShortcuts: () => void;
  onSelect?: () => void;
}

/** Official Centra module brand mark. */
export function ModuleGlyph({ module, className = "h-5 w-5" }: { module: ModuleKey; className?: string }): ReactNode {
  return <img src={MODULES[module].mark} alt="" className={className} />;
}

/**
 * Discord-style 56px persistent module rail.
 * Each module carries a distinct, color-coded glyph (never 6 identical C circles),
 * left-edge active pills, live waiting/alert badges, and zero-reload SPA switching.
 */
export function ModuleRail({ activeModule, onOpenShortcuts, onSelect }: ModuleRailProps) {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const navigate = useNavigate();
  const modules = accessibleModules(me, unit);

  const hasFinance = modules.includes("finance");
  const hasInventory = modules.includes("inventory");
  const hasProjects = modules.includes("projects");

  const tracker = useQuery({
    queryKey: ["tracker"],
    queryFn: () => api("GET /api/tracker"),
    enabled: hasFinance,
    staleTime: 60_000,
    retry: false,
  });
  const invDash = useQuery({
    queryKey: ["inv", "dashboard", unit?.id ?? ""],
    queryFn: () => api("GET /api/inventory/dashboard"),
    enabled: hasInventory,
    staleTime: 60_000,
    retry: false,
  });
  const projDash = useQuery({
    queryKey: ["pm", "dashboard", unit?.id ?? ""],
    queryFn: () => api("GET /api/projects/dashboard"),
    enabled: hasProjects,
    staleTime: 60_000,
    retry: false,
  });

  const badgeCount = (key: ModuleKey): number => {
    if (key === "finance") return (tracker.data?.items ?? []).filter((i) => i.open && i.actionable).length;
    if (key === "inventory") return (invDash.data?.kpis.waitingForMe ?? 0) + (invDash.data?.kpis.openAlerts ?? 0);
    if (key === "projects") return (projDash.data?.kpis.overdue ?? 0) || (projDash.data?.kpis.assigned ?? 0);
    return 0;
  };

  const go = (key: ModuleKey) => {
    void navigate({ to: MODULE_HOME[key] });
    onSelect?.();
  };

  return (
    <aside
      aria-label="Centra modules"
      className="cx-rail flex w-14 shrink-0 select-none flex-col items-center border-r border-white/[0.06] py-2"
    >
      <div className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto overflow-x-visible px-1">
        {modules.map((key, idx) => {
          const m = MODULES[key];
          const active = key === activeModule;
          const count = badgeCount(key);
          const shortcutHint = idx < 6 ? `${modKey}+${idx + 1}` : "";
          return (
            <div key={key} className="flex w-full flex-col items-center">
              {idx === 1 && <div className="my-1 h-px w-6 bg-white/12" aria-hidden="true" />}
              <button
                type="button"
                onClick={() => go(key)}
                aria-label={m.title}
                aria-current={active ? "page" : undefined}
                title={shortcutHint ? `${m.title} (${shortcutHint})` : m.title}
                className="group relative flex h-10 w-12 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                {/* Discord-style left edge indicator pill */}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-1/2 w-[3px] -translate-y-1/2 rounded-r-full transition-all duration-150 ${
                    active ? "h-5 opacity-100" : "h-2.5 opacity-0 group-hover:opacity-75"
                  }`}
                  style={{ backgroundColor: active ? m.accent : "#ffffff" }}
                />

                {/* Official module brand mark tile */}
                <span
                  className={`relative flex h-9 w-9 items-center justify-center transition-all duration-150 ${
                    active
                      ? "rounded-xl bg-white/[0.14] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]"
                      : "rounded-2xl bg-white/[0.05] group-hover:rounded-xl group-hover:bg-white/[0.11]"
                  }`}
                >
                  <ModuleGlyph module={key} />
                  {count > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#b42318] px-1 text-[11px] font-bold leading-none text-white tabular-nums ring-2 ring-[var(--cx-rail-bg)]">
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Bottom utilities */}
      <div className="mt-2 flex flex-col items-center gap-1 border-t border-white/[0.07] pt-2">
        <button
          type="button"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-side-muted transition-colors hover:bg-white/10 hover:text-white"
        >
          <Keyboard className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            void navigate({ to: "/help", search: { topic: undefined } });
            onSelect?.();
          }}
          title="Help & guides"
          aria-label="Help"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-side-muted transition-colors hover:bg-white/10 hover:text-white"
        >
          <CircleHelp className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
}

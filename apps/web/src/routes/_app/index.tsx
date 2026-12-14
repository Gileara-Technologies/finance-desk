import type { ActivityItem, ModuleId, TrackerItem } from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Building, CircleHelp, Clock, Inbox, User, Users } from "lucide-react";
import { AiAssistant } from "@/components/AiAssistant";
import { DonutChart, MiniBarChart } from "@/components/charts";
import type { DonutSegment, MiniBarItem } from "@/components/charts";
import { PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { api, rememberUnit } from "@/lib/api";
import { useListKeyboardNav } from "@/lib/keyboard";
import { MODULES, MODULE_STATE } from "@/lib/modules";
import { MODULE_HOME } from "@/lib/nav";
import { modKey, pageLink } from "@/lib/platform";
import { greeting, useCurrentUnit, useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/")({ component: Hub });

/** Centra Command Center: Paystack-style two-panel Insights + embedded Centra AI bento workspace. */
function Hub() {
  const me = useMe().data;
  const current = useCurrentUnit();
  const navigate = useNavigate();

  const tracker = useQuery({ queryKey: ["tracker"], queryFn: () => api("GET /api/tracker") });
  const activity = useQuery({
    queryKey: ["activity", "hub"],
    queryFn: () => api("GET /api/activity", { query: { limit: "12" } }),
    refetchInterval: 60_000,
  });

  const mine = (tracker.data?.items ?? [])
    .filter((i) => i.open && i.actionable)
    .sort((a, b) => b.daysWaiting - a.daysWaiting);

  const units = me?.units ?? [];
  const isAdmin = units.some((u) => u.role === "admin");
  const hasInventory = units.some((u) => Boolean(u.inventory)) && (!current?.modules || current.modules.inventory !== false);
  const invDash = useQuery({
    queryKey: ["inv", "dashboard", current?.id ?? ""],
    queryFn: () => api("GET /api/inventory/dashboard"),
    enabled: hasInventory,
    retry: false,
    staleTime: 60_000,
  });

  const hasProjects = units.some((u) => Boolean(u.projects)) && (!current?.modules || current.modules.projects !== false);
  const projDash = useQuery({
    queryKey: ["pm", "dashboard", current?.id ?? ""],
    queryFn: () => api("GET /api/projects/dashboard"),
    enabled: hasProjects,
    retry: false,
    staleTime: 60_000,
  });

  const invWaiting = invDash.data?.kpis.waitingForMe ?? 0;
  const invAlerts = invDash.data?.kpis.openAlerts ?? 0;
  const projAssigned = projDash.data?.kpis.assigned ?? 0;
  const projOverdue = projDash.data?.kpis.overdue ?? 0;
  const projOpen = projDash.data?.kpis.open ?? 0;
  const activityItems = activity.data?.activity ?? [];

  const tiles = (["finance", "hr", "procurement", "inventory", "projects"] as ModuleId[]).flatMap((key) => {
    const held = key === "finance" ? units.some((u) => u.role) : units.some((u) => u[key]);
    const on = !current?.modules || current.modules[key] !== false;
    const state = MODULE_STATE[key];
    const noRole = state.live && !held;
    if (noRole && !isAdmin) return [];

    const waiting =
      key === "finance"
        ? mine.length
        : key === "inventory"
          ? invWaiting + invAlerts
          : key === "projects"
            ? projOverdue > 0
              ? projOverdue
              : projAssigned
            : 0;

    let statusText = waiting ? `${waiting} waiting` : "All clear";
    if (key === "inventory") {
      if (invWaiting > 0 && invAlerts > 0) statusText = `${invWaiting} waiting · ${invAlerts} alert${invAlerts === 1 ? "" : "s"}`;
      else if (invWaiting > 0) statusText = `${invWaiting} waiting`;
      else if (invAlerts > 0) statusText = `${invAlerts} alert${invAlerts === 1 ? "" : "s"}`;
      else statusText = "All clear";
    } else if (key === "projects") {
      if (projAssigned > 0 && projOverdue > 0) statusText = `${projAssigned} assigned · ${projOverdue} overdue`;
      else if (projAssigned > 0) statusText = `${projAssigned} assigned`;
      else if (projOpen > 0) statusText = `${projOpen} open`;
      else statusText = "All clear";
    }
    return [{ key, on, state, noRole, waiting, statusText }];
  });

  const totalWaiting = mine.length + (hasInventory ? invWaiting + invAlerts : 0) + (hasProjects ? projOverdue : 0);

  const donutSegments: DonutSegment[] = [
    { label: "Finance queue", value: mine.length, color: MODULES.finance.accent },
    ...(hasInventory
      ? [{ label: "Inventory alerts", value: invWaiting + invAlerts, color: MODULES.inventory.accent }]
      : []),
    ...(hasProjects
      ? [{ label: "Projects assigned", value: projAssigned, color: MODULES.projects.accent }]
      : []),
    { label: "Recent activity", value: activityItems.length, color: MODULES.centra.accent },
  ];

  const workloadBars: MiniBarItem[] = [
    {
      label: "Finance waiting",
      value: mine.length,
      tone: mine.length > 0 ? "warn" : "ok",
    },
    ...(hasInventory
      ? [
          {
            label: "Inventory alerts",
            value: invWaiting + invAlerts,
            tone: (invWaiting + invAlerts > 0 ? "warn" : "ok") as MiniBarItem["tone"],
          },
        ]
      : []),
    ...(hasProjects
      ? [
          {
            label: "Open project tasks",
            value: projOpen,
            tone: (projOverdue > 0 ? "danger" : "accent") as MiniBarItem["tone"],
          },
        ]
      : []),
    {
      label: "Accessible modules",
      value: tiles.filter((t) => t.state.live && t.on && !t.noRole).length,
      formatted: `${tiles.filter((t) => t.state.live && t.on && !t.noRole).length}/${tiles.length}`,
      tone: "accent",
    },
  ];

  const openItem = (item: TrackerItem) => {
    rememberUnit(item.unitId);
    const link = item.link || "/next/finance/tracker";
    const inApp = /^\/?next(\/.*)?$/.exec(link.replace(/^\/+/, ""));
    if (inApp) {
      void navigate({ to: inApp[1] || "/finance/tracker" });
    } else {
      location.href = pageLink(link);
    }
  };

  const visibleQueue = mine.slice(0, 5);
  const { rowProps } = useListKeyboardNav({ items: visibleQueue, onOpen: openItem });

  const todayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const quickLinks = [
    ["/org", "Organisation", Building],
    ...(isAdmin ? ([["/people", "People", Users]] as const) : []),
    ["/profile", "Profile", User],
    ["/help", "Help", CircleHelp],
  ] as const;

  return (
    <PageShell>
      <PageHeader
        title={greeting(me?.name ?? "")}
        subtitle={todayLabel}
        actions={
          <div className="hidden items-center gap-1.5 text-xs text-muted sm:flex">
            <kbd className="cx-kbd border border-border bg-surface-2 text-text">{modKey} K</kbd>
          </div>
        }
      />

      <PageBody>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)]">
          {/* Left Panel: Insights */}
          <section
            aria-label="Insights"
            className="flex min-w-0 flex-col space-y-6 rounded-xl border border-border/80 bg-surface p-6"
          >
            {/* Panel Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-text">Insights</h2>
                {current && (
                  <Badge tone="neutral" className="font-normal">
                    {current.name}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={totalWaiting > 0 ? "warn" : "ok"}>
                  {totalWaiting > 0 ? `${totalWaiting} waiting` : "All clear"}
                </Badge>
                <Link
                  to="/finance/tracker"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text transition hover:bg-surface-2"
                >
                  Tracker
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </div>

            {/* Cross-Module Infographics */}
            <div className="grid gap-6 border-y border-border/70 py-5 sm:grid-cols-2">
              <DonutChart
                title="Workspace pulse"
                totalLabel={totalWaiting > 0 ? "Active items" : "Events"}
                segments={donutSegments}
                size={118}
                thickness={14}
              />
              <MiniBarChart title="Cross-module snapshot" items={workloadBars} />
            </div>

            {/* Module Launcher Grid */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">Modules</span>
                <span className="text-[11px] tabular-nums text-muted">{tiles.length} available</span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {tiles.map(({ key, on, state, noRole, waiting, statusText }) => {
                  const m = MODULES[key];
                  const open = state.live && on && !noRole;
                  const inner = (
                    <>
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-surface-2/60">
                          <img src={m.mark} alt="" className="h-4.5 w-4.5 shrink-0" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold text-text">{m.sub}</p>
                        </div>
                        {open && (
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-text" />
                        )}
                      </div>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        {!state.live ? (
                          <Badge>Opens in {state.opens}</Badge>
                        ) : noRole ? (
                          <Badge tone="warn">No role</Badge>
                        ) : !on ? (
                          <Badge tone="warn">Off for unit</Badge>
                        ) : (
                          <Badge tone={waiting ? "warn" : "ok"}>{statusText}</Badge>
                        )}
                      </div>
                    </>
                  );
                  const cls =
                    "group flex min-w-0 flex-col justify-between rounded-lg border border-border/80 bg-surface px-3.5 py-3 transition-colors";
                  return open ? (
                    <Link
                      key={key}
                      to={MODULE_HOME[key]}
                      className={`${cls} hover:border-border-strong hover:bg-surface-2/45 active:translate-y-[0.5px]`}
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div key={key} className={`${cls} opacity-65`}>
                      {inner}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Actionable Queue (shown when items are waiting) */}
            {visibleQueue.length > 0 && (
              <div className="space-y-2.5 border-t border-border/70 pt-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Inbox className="h-3.5 w-3.5 text-accent" />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
                      Waiting for you
                    </span>
                    <Badge tone="warn">{mine.length}</Badge>
                  </div>
                  {mine.length > visibleQueue.length && (
                    <Link to="/finance/tracker" className="text-xs font-medium text-accent hover:underline">
                      +{mine.length - visibleQueue.length} more
                    </Link>
                  )}
                </div>
                <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
                  {visibleQueue.map((item: TrackerItem, idx: number) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        {...rowProps(idx)}
                        onClick={() => openItem(item)}
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2/60"
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: MODULES.finance.accent }}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className="shrink-0 font-mono text-[11px] font-medium text-muted">
                              {item.number || "Draft"}
                            </span>
                            <span className="truncate text-[13px] font-medium text-text">{item.title}</span>
                          </span>
                          <span className="block truncate text-[11.5px] text-muted">
                            {item.nextStep} · {item.unitName}
                          </span>
                        </span>
                        {item.daysWaiting > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-muted">
                            <Clock className="h-3 w-3" />
                            {item.daysWaiting}d
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Recent Activity + Compact Workspace Links */}
            <div className="space-y-3 border-t border-border/70 pt-5">
              <span className="block text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
                Recent activity
              </span>
              <RecentActivityList items={activityItems.slice(0, 5)} isLoading={activity.isLoading} />
            </div>

            <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border/70 pt-4">
              {quickLinks.map(([to, label, Icon]) => (
                <Link
                  key={to}
                  to={to}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-surface-2/40 px-2.5 py-1.5 text-xs font-medium text-muted transition hover:border-border-strong hover:text-text"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{label}</span>
                </Link>
              ))}
              {me?.lineManager && (
                <span className="ml-auto hidden text-[11.5px] text-muted sm:inline">
                  Reports to <strong className="font-medium text-text">{me.lineManager.name || me.lineManager.email}</strong>
                </span>
              )}
            </div>
          </section>

          {/* Right Panel: Sticky Embedded Centra AI */}
          <div className="min-w-0 lg:sticky lg:top-6 lg:h-[calc(100vh-196px)] lg:max-h-[680px]">
            <AiAssistant embedded />
          </div>
        </div>
      </PageBody>
    </PageShell>
  );
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  if (s < 60) return "just now";
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  if (s < 30 * 86400) return rtf.format(-Math.round(s / 86400), "day");
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
};

function RecentActivityList({ items, isLoading }: { items: ActivityItem[]; isLoading: boolean }) {
  if (isLoading) {
    return <p className="py-2 text-xs text-muted">Loading…</p>;
  }
  if (items.length === 0) {
    return <p className="py-2 text-xs text-muted">No recent activity yet.</p>;
  }
  return (
    <ul className="divide-y divide-border/70">
      {items.map((a) => {
        const who = a.actorName || a.actor;
        return (
          <li key={a.id} className="flex items-center gap-2.5 py-2 text-[12.5px]">
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/90 text-[10px] font-semibold text-white"
              aria-hidden="true"
            >
              {who.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate text-text/90">
              <strong className="font-medium text-text">{who}</strong>{" "}
              {a.summary.charAt(0).toLowerCase() + a.summary.slice(1)}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted">{ago(a.at)}</span>
          </li>
        );
      })}
    </ul>
  );
}

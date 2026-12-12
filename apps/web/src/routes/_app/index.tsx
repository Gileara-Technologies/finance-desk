import type { ModuleId, TrackerItem } from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { api, rememberUnit } from "@/lib/api";
import { MODULES, MODULE_STATE } from "@/lib/modules";
import { pageLink } from "@/lib/platform";
import { greeting, useCurrentUnit, useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/")({ component: Hub });

/** Centra, the central dashboard: a tile for each module and what is waiting for you. */
function Hub() {
  const me = useMe().data;
  const current = useCurrentUnit();
  const tracker = useQuery({ queryKey: ["tracker"], queryFn: () => api("GET /api/tracker") });
  const mine = (tracker.data?.items ?? []).filter((i) => i.open && i.actionable).sort((a, b) => b.daysWaiting - a.daysWaiting);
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

  const tiles = (["finance", "hr", "procurement", "inventory", "projects"] as ModuleId[]).flatMap((key) => {
    const held = key === "finance" ? units.some((u) => u.role) : units.some((u) => u[key]);
    const on = !current?.modules || current.modules[key] !== false;
    const state = MODULE_STATE[key];
    // A live module shows only to those with a role in it, except that an admin, who gives the
    // roles, sees it with the way to give one (a Finance role is not an HR role).
    const noRole = state.live && !held;
    if (noRole && !isAdmin) return [];
    const invWaiting = key === "inventory" ? (invDash.data?.kpis.waitingForMe ?? 0) : 0;
    const invAlerts = key === "inventory" ? (invDash.data?.kpis.openAlerts ?? 0) : 0;
    const projAssigned = key === "projects" ? (projDash.data?.kpis.assigned ?? 0) : 0;
    const projOverdue = key === "projects" ? (projDash.data?.kpis.overdue ?? 0) : 0;
    const projOpen = key === "projects" ? (projDash.data?.kpis.open ?? 0) : 0;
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
    let statusText = waiting ? `${waiting} waiting for you` : "Nothing waiting";
    if (key === "inventory") {
      if (invWaiting > 0 && invAlerts > 0) statusText = `${invWaiting} waiting · ${invAlerts} alert${invAlerts === 1 ? "" : "s"}`;
      else if (invWaiting > 0) statusText = `${invWaiting} waiting for you`;
      else if (invAlerts > 0) statusText = `${invAlerts} open alert${invAlerts === 1 ? "" : "s"}`;
      else statusText = "Nothing waiting";
    } else if (key === "projects") {
      if (projAssigned > 0 && projOverdue > 0) statusText = `${projAssigned} assigned · ${projOverdue} overdue`;
      else if (projAssigned > 0) statusText = `${projAssigned} assigned to you`;
      else if (projOpen > 0) statusText = `${projOpen} open task${projOpen === 1 ? "" : "s"}`;
      else statusText = "No open tasks";
    }
    return [{ key, on, state, noRole, waiting, statusText }];
  });

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      <header className="grid gap-1">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-accent">
          {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        </p>
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-text">{greeting(me?.name ?? "")}</h1>
        <p className="max-w-[70ch] text-sm text-muted">
          Choose where to work. Each module is its own system; underneath they share one set of people, companies, budgets and approvals, so what you enter in one is there in the others.
        </p>
      </header>

      <section
        aria-label="Modules"
        className={`mt-8 grid gap-4 ${tiles.length >= 5 ? "sm:grid-cols-2 lg:grid-cols-3" : tiles.length === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : tiles.length === 2 ? "sm:grid-cols-2" : "md:grid-cols-3"}`}
      >
        {tiles.map(({ key, on, state, noRole, waiting, statusText }) => {
          const m = MODULES[key];
          const open = state.live && on && !noRole;
          const body = (
            <>
              <img src={m.mark} alt="" className="h-11 w-11" />
              <div className="mt-4 flex-1">
                <p className="text-lg">
                  <span className="text-muted">Centra </span>
                  <strong>{m.sub}</strong>
                </p>
                <p className="mt-1 text-sm text-muted">{m.about}</p>
                {!state.live && <p className="mt-2 text-xs text-muted">{state.now}</p>}
                {noRole && (
                  <p className="mt-2 text-xs text-muted">
                    You have no {m.sub} role yet. Give yourself and your team one under{" "}
                    <Link to="/people" className="text-accent hover:underline">
                      People and access
                    </Link>
                    , then open Centra again.
                  </p>
                )}
              </div>
              <div className="mt-5 flex items-center justify-between">
                {!state.live ? (
                  <Badge>Opens in {state.opens}</Badge>
                ) : noRole ? (
                  <Badge tone="warn">No {m.sub} role yet</Badge>
                ) : !on ? (
                  <Badge tone="warn">Switched off for {current?.name}</Badge>
                ) : (
                  <Badge tone={waiting ? "warn" : "ok"}>{statusText}</Badge>
                )}
                {open && (
                  <span className="inline-flex items-center gap-1 text-sm font-medium" style={{ color: m.accent }}>
                    Open <ArrowRight className="h-4 w-4" />
                  </span>
                )}
              </div>
            </>
          );
          const cls = "flex min-w-0 flex-col rounded-xl border border-border bg-surface p-5 border-t-4 shadow-xs transition-all";
          return open ? (
            <a key={key} href={pageLink(m.home)} className={`${cls} hover:-translate-y-0.5 hover:shadow-md`} style={{ borderTopColor: m.accent }}>
              {body}
            </a>
          ) : (
            <div key={key} className={`${cls} opacity-80`} style={{ borderTopColor: m.accent }}>
              {body}
            </div>
          );
        })}
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Waiting for you</CardTitle>
            <Link to="/finance/tracker" className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-text hover:bg-surface-2">
              Open the Tracker
            </Link>
          </CardHeader>
          <ul>
            {tracker.isLoading && <li className="px-5 py-4 text-sm text-muted">Loading…</li>}
            {mine.slice(0, 8).map((i: TrackerItem) => (
              <li key={i.id} className="border-b border-border last:border-0">
                <button
                  type="button"
                  onClick={() => {
                    rememberUnit(i.unitId);
                    location.href = pageLink(i.link || "/next/finance/tracker");
                  }}
                  className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-surface-2"
                >
                  <Badge className="mt-0.5 text-white" style={{ background: MODULES.finance.accent }}>
                    Finance
                  </Badge>
                  <span className="min-w-0">
                    <strong className="block truncate text-sm">
                      {i.number || "Draft"} · {i.title}
                    </strong>
                    <span className="text-xs text-muted">
                      {i.nextStep} · {i.unitName}
                      {i.daysWaiting ? ` · ${i.daysWaiting} day${i.daysWaiting === 1 ? "" : "s"}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {tracker.isSuccess && !mine.length && <li className="px-5 py-4 text-sm text-muted">Nothing is waiting for you. Well done.</li>}
            {mine.length > 8 && <li className="px-5 py-3 text-xs text-muted">And {mine.length - 8} more on the Tracker.</li>}
          </ul>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Across Centra</CardTitle>
          </CardHeader>
          <CardBody className="flex flex-col gap-1">
            {(
              [
                ["/org", "Organisation", "Companies, offices, reporting lines and approval chains"],
                ...(isAdmin ? ([["/people", "People and access", "Who can sign in, and their roles in each module"]] as const) : []),
                ["/profile", "Your profile", "Your details, signature, private details and stand-ins"],
                ["/help", "Help", "Guides for each part of Centra"],
              ] as const
            ).map(([to, label, about]) => (
              <Link key={to} to={to} className="rounded-md px-2 py-2 hover:bg-surface-2">
                <strong className="block text-sm">{label}</strong>
                <span className="text-xs text-muted">{about}</span>
              </Link>
            ))}
            {me?.lineManager && <p className="mt-3 text-xs text-muted">You report to {me.lineManager.name || me.lineManager.email}.</p>}
            {!!me?.reportsCount && (
              <p className="text-xs text-muted">
                {me.reportsCount} {me.reportsCount === 1 ? "person reports" : "people report"} to you.
              </p>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

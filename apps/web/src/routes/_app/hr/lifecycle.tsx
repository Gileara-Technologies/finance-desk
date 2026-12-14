import { createFileRoute, Link } from "@tanstack/react-router";
import { PackageCheck, Settings2, UserMinus, UserPlus } from "lucide-react";
import { ChecklistStatus, checklistTitle } from "@/components/hr/ChecklistParts";
import {
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { day, useLifecycleBoard } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/lifecycle")({ component: Board });

/** HR's view: every onboarding and exit under way where they keep records, and items overdue for return. */
function Board() {
  const { data, isLoading, error } = useLifecycleBoard();
  const onboarding = data?.open.filter((c) => c.kind === "onboarding") ?? [];
  const exits = data?.open.filter((c) => c.kind === "exit") ?? [];
  return (
    <PageShell>
      <PageHeader
        title="Onboarding and exits"
        subtitle="Under way in the companies you keep HR records for. Start an onboarding or an exit from the person's record."
        actions={
          <Link
            to="/hr/checklists"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0" /> Checklist settings
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading onboarding and exits…" description="Fetching open checklists and held assets." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Joining" value={onboarding.length} tone={onboarding.length ? "accent" : "default"} />
              <MetricTile label="Leaving" value={exits.length} tone={exits.length ? "warn" : "default"} />
              <MetricTile
                label="Items overdue"
                value={data.assetsOverdue.length}
                hint={`${data.assetsHeld} held in all`}
                tone={data.assetsOverdue.length ? "danger" : "ok"}
              />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection
                    title="Items not back"
                    action={<span className="text-[11px] tabular-nums text-muted">{data.assetsHeld} held</span>}
                  >
                    {data.assetsOverdue.length === 0 ? (
                      <div className="flex items-start gap-2.5 py-2 text-xs text-muted">
                        <PackageCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                        <span>Nothing is overdue for return.</span>
                      </div>
                    ) : (
                      <ul className="divide-y divide-border">
                        {data.assetsOverdue.map((a) => (
                          <li key={a.id} className="space-y-1 py-2.5 first:pt-0 last:pb-0 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-medium text-text">
                                {a.item}
                                {a.serial && <span className="ml-1 font-mono text-[11px] font-normal text-muted">{a.serial}</span>}
                              </span>
                              <Badge tone="warn">Due {day(a.expectedReturnOn)}</Badge>
                            </div>
                            <p className="text-muted">
                              <Link to="/hr/people/$id" params={{ id: a.employeeId }} className="hover:text-accent hover:underline">
                                {a.employeeName}
                              </Link>
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </InspectorSection>
                </InspectorRail>
              }
            >
              {(
                [
                  ["Joining", onboarding, "Nobody is being onboarded.", <UserPlus key="join" className="h-3.5 w-3.5" />],
                  ["Leaving", exits, "Nobody is leaving.", <UserMinus key="leave" className="h-3.5 w-3.5" />],
                ] as const
              ).map(([title, list, empty, icon]) => (
                <FlatSection key={title} title={title} icon={icon} badge={<Badge>{list.length}</Badge>}>
                  {list.length === 0 ? (
                    <div className="py-4">
                      <EmptyState compact title={empty} />
                    </div>
                  ) : (
                    <ul className="divide-y divide-border">
                      {list.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm transition-colors hover:bg-surface-2/40">
                          <div className="min-w-0">
                            <Link to="/hr/people/$id" params={{ id: c.employeeId }} className="font-medium text-text hover:text-accent hover:underline">
                              {c.employeeName}
                            </Link>
                            <span className="text-muted"> · {c.entityName}</span>
                            <p className="mt-0.5 text-xs text-muted">
                              {checklistTitle(c)}
                              {c.nextDue && ` · next: ${c.nextDue.title}, ${day(c.nextDue.dueOn)}`}
                            </p>
                            {c.can.complete && <p className="mt-0.5 text-xs font-medium text-success">Ready to complete</p>}
                          </div>
                          <ChecklistStatus c={c} />
                        </li>
                      ))}
                    </ul>
                  )}
                </FlatSection>
              ))}
            </SplitCanvas>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

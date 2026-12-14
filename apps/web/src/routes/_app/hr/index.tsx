import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, UserPlus } from "lucide-react";
import { DonutChart, MiniBarChart } from "@/components/charts";
import {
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
import { Skeleton, StatStripSkeleton } from "@/components/ui/skeleton";
import { HrDashboard } from "@/components/hr/HrDashboard";
import { day, daysText, useChangesForHr, useDue, useHrApprovals, useMyReviews, useHrOptions, useLeaveApprovals, useLifecycleBoard, useMyLeave, useMyTasks, useMyRecord, usePeople } from "@/lib/hr";
import { greeting, useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/hr/")({ component: HrHome });

/** Centra HR's home: your own record, and for HR the staff register. */
function HrHome() {
  const me = useMe().data;
  const options = useHrOptions().data;
  const mine = useMyRecord();
  const keeps = options?.role === "officer" || options?.role === "admin";
  const people = usePeople({});
  const waiting = useChangesForHr(keeps).data?.pending.length ?? 0;
  const due = useDue(keeps).data;
  const dueCount = due ? due.contractsEnding.length + due.probationsEnding.length + due.documentsExpiring.length + due.documentsToVerify.length : 0;
  const rec = mine.data?.record;
  const leave = useMyLeave(new Date().getFullYear()).data;
  const toApprove = useLeaveApprovals().data?.waiting.length ?? 0;
  const tasks = useMyTasks().data?.tasks ?? [];
  const lateTasks = tasks.filter((t) => t.overdue).length;
  const board = useLifecycleBoard(keeps).data;
  const flows = useHrApprovals().data?.waiting.length ?? 0;
  const toWrite = useMyReviews().data;
  const reviewsDue = (toWrite?.toReview.filter((r) => r.can.manager).length ?? 0) + (toWrite?.mine.filter((r) => r.can.self || r.can.acknowledge).length ?? 0);
  const byCompany = new Map<string, number>();
  for (const p of people.data?.people ?? []) byCompany.set(p.entityName, (byCompany.get(p.entityName) ?? 0) + 1);
  const lifecycleCount = board ? board.open.length + board.assetsOverdue.length : 0;
  const joiningCount = board ? board.open.filter((c) => c.kind === "onboarding").length : 0;
  const leavingCount = board ? board.open.filter((c) => c.kind === "exit").length : 0;
  const overdueAssetsCount = board?.assetsOverdue.length ?? 0;
  const companyBars = [...byCompany]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({
      label: name,
      value: count,
      formatted: `${count}`,
      tone: "accent" as const,
    }));

  return (
    <PageShell>
      <PageHeader
        icon={<UserPlus />}
        title={greeting(me?.name ?? "")}
        subtitle="Centra HR"
        actions={
          keeps ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/hr/people" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
                Everyone <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link to="/hr/people/new" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary-hover">
                <UserPlus className="h-3.5 w-3.5" /> Add employee
              </Link>
            </div>
          ) : undefined
        }
      />

      <PageBody flush>
        {(toApprove > 0 || flows > 0 || reviewsDue > 0 || tasks.length > 0) && (
          <div className="divide-y divide-warn/20 overflow-hidden rounded-lg border border-warn/25 bg-warn-bg/60">
            {toApprove > 0 && (
              <Link to="/hr/leave/approvals" className="flex items-center justify-between px-4 py-2.5 text-sm text-warn hover:bg-warn-bg hover:underline">
                <span>
                  {toApprove} leave request{toApprove === 1 ? " is" : "s are"} waiting for you
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            )}

            {flows > 0 && (
              <Link to="/hr/approvals" className="flex items-center justify-between px-4 py-2.5 text-sm text-warn hover:bg-warn-bg hover:underline">
                <span>
                  {flows} HR approval{flows === 1 ? " is" : "s are"} waiting for you
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            )}

            {reviewsDue > 0 && (
              <Link to="/hr/reviews" className="flex items-center justify-between px-4 py-2.5 text-sm text-warn hover:bg-warn-bg hover:underline">
                <span>
                  {reviewsDue} review{reviewsDue === 1 ? " needs" : "s need"} your part
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            )}

            {tasks.length > 0 && (
              <Link to="/hr/tasks" className="flex items-center justify-between px-4 py-2.5 text-sm text-warn hover:bg-warn-bg hover:underline">
                <span>
                  {tasks.length} onboarding or exit step{tasks.length === 1 ? " is" : "s are"} yours to do{lateTasks ? `, ${lateTasks} overdue` : ""}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            )}
          </div>
        )}

        {keeps &&
          (people.isLoading ? (
            <StatStripSkeleton cols={4} />
          ) : (
            <StatStrip cols={4}>
              <MetricTile
                label="Active staff"
                value={people.data?.people.length ?? 0}
                hint="Across companies you manage"
                tone="accent"
                to="/hr/people"
              />
              <MetricTile
                label="Detail changes"
                value={waiting}
                hint={waiting === 1 ? "1 request waiting" : `${waiting} requests waiting`}
                tone={waiting > 0 ? "warn" : "default"}
                to="/hr/changes"
              />
              <MetricTile
                label="Contracts & docs due"
                value={dueCount}
                hint={dueCount > 0 ? "Need attention" : "All up to date"}
                tone={dueCount > 0 ? "warn" : "ok"}
                to="/hr/contracts"
              />
              <MetricTile
                label="Lifecycle open"
                value={lifecycleCount}
                hint={board ? `${board.open.filter((c) => c.kind === "onboarding").length} joining · ${board.open.filter((c) => c.kind === "exit").length} leaving` : "Onboarding & exits"}
                tone={board?.assetsOverdue.length ? "warn" : "default"}
                to="/hr/lifecycle"
              />
            </StatStrip>
          ))}

        {keeps ? (
          <SplitCanvas
            rail={
              <InspectorRail>
                <InspectorSection
                  title="My record"
                  action={
                    rec && (
                      <Link to="/hr/me" className="text-xs font-medium text-accent hover:underline">
                        Open
                      </Link>
                    )
                  }
                >
                  {mine.isLoading ? (
                    <div className="space-y-2.5" role="status" aria-label="Loading your record">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="h-3.5 w-32" />
                      <Skeleton className="mt-3 h-3.5 w-full" />
                      <Skeleton className="h-8 w-full" />
                    </div>
                  ) : rec ? (
                    <>
                      <p className="font-mono text-xs text-muted">{rec.id}</p>
                      <p className="mt-1 font-medium text-text">{rec.current?.jobTitle}</p>
                      <p className="text-xs text-muted">{rec.current?.entityName}</p>
                      <p className="mt-3 text-xs leading-relaxed text-text">
                        {rec.lineManager ? `You report to ${rec.lineManager.name || rec.lineManager.email}.` : "No line manager is set yet."}
                      </p>
                      <p className="mt-1 text-xs text-muted">With the group since {day(rec.joinedOn)}.</p>
                      {leave?.balances.map((b) => (
                        <Link key={b.typeId} to="/hr/leave" className="mt-2.5 block rounded-md border border-border bg-surface px-3 py-2 text-xs hover:bg-surface-2 hover:underline">
                          {b.typeName}: <span className="font-medium tabular-nums">{daysText(b.available)}</span> available in {b.year}
                        </Link>
                      ))}
                    </>
                  ) : (
                    <p className="text-xs text-muted">HR has not added your staff record yet. When they do, it shows here.</p>
                  )}
                </InspectorSection>
              </InspectorRail>
            }
          >
            <FlatSection title="Workforce & compliance" padded>
              <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-border">
                <MiniBarChart title="Active staff by company" items={companyBars} />
                <div className="md:pl-6">
                  <DonutChart
                    title="Lifecycle & contracts health"
                    totalLabel="Open items"
                    segments={[
                      { label: "Onboarding", value: joiningCount, tone: "accent" },
                      { label: "Exits", value: leavingCount, tone: "info" },
                      { label: "Contracts & docs due", value: dueCount, tone: "warn" },
                      { label: "Detail changes", value: waiting, tone: "neutral" },
                      { label: "Overdue assets", value: overdueAssetsCount, tone: "danger" },
                    ]}
                  />
                </div>
              </div>
            </FlatSection>

            <FlatSection
              title="Staff register"
              padded
              action={
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <Link to="/hr/people/new" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                    <UserPlus className="h-3.5 w-3.5" /> Add an employee
                  </Link>
                  <Link to="/hr/people" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                    Everyone <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              }
            >
              {people.isLoading ? (
                <Skeleton className="h-8 w-14" />
              ) : (
                <p className="text-2xl font-semibold tabular-nums">{people.data?.people.length ?? 0}</p>
              )}
              <p className="text-sm text-muted">active employees in the companies you keep records for</p>
              {waiting > 0 && (
                <Link to="/hr/changes" className="mt-3 flex items-center justify-between rounded-md bg-warn-bg px-3 py-2 text-sm text-warn hover:underline">
                  {waiting} {waiting === 1 ? "person has" : "people have"} asked for their details to be changed
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              {dueCount > 0 && (
                <Link to="/hr/contracts" className="mt-2 flex items-center justify-between rounded-md bg-warn-bg px-3 py-2 text-sm text-warn hover:underline">
                  {dueCount} {dueCount === 1 ? "contract or document needs" : "contracts and documents need"} attention
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              {board && board.open.length + board.assetsOverdue.length > 0 && (
                <Link to="/hr/lifecycle" className="mt-2 flex items-center justify-between rounded-md bg-surface-2 px-3 py-2 text-sm hover:underline">
                  {[board.open.filter((c) => c.kind === "onboarding").length && `${board.open.filter((c) => c.kind === "onboarding").length} joining`, board.open.filter((c) => c.kind === "exit").length && `${board.open.filter((c) => c.kind === "exit").length} leaving`, board.assetsOverdue.length && `${board.assetsOverdue.length} item${board.assetsOverdue.length === 1 ? "" : "s"} not back`].filter(Boolean).join(" · ")}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <ul className="mt-3.5 flex flex-wrap gap-1.5">
                {[...byCompany].map(([name, n]) => (
                  <li key={name}>
                    <Badge>{`${name}: ${n}`}</Badge>
                  </li>
                ))}
              </ul>
            </FlatSection>

            <HrDashboard />
          </SplitCanvas>
        ) : (
          <FlatSection
            title="My record"
            padded
            action={
              rec && (
                <Link to="/hr/me" className="text-xs font-medium text-accent hover:underline">
                  Open
                </Link>
              )
            }
          >
            {mine.isLoading ? (
              <div className="max-w-md space-y-2.5" role="status" aria-label="Loading your record">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="mt-3 h-3.5 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : rec ? (
              <div className="max-w-md">
                <p className="font-mono text-xs text-muted">{rec.id}</p>
                <p className="mt-1 font-medium">{rec.current?.jobTitle}</p>
                <p className="text-sm text-muted">{rec.current?.entityName}</p>
                <p className="mt-3 text-sm">{rec.lineManager ? `You report to ${rec.lineManager.name || rec.lineManager.email}.` : "No line manager is set yet."}</p>
                <p className="mt-1 text-xs text-muted">With the group since {day(rec.joinedOn)}.</p>
                {leave?.balances.map((b) => (
                  <Link key={b.typeId} to="/hr/leave" className="mt-2.5 block rounded-md bg-surface-2 px-3 py-2 text-sm hover:underline">
                    {b.typeName}: <span className="font-medium tabular-nums">{daysText(b.available)}</span> available in {b.year}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">HR has not added your staff record yet. When they do, it shows here.</p>
            )}
          </FlatSection>
        )}
      </PageBody>
    </PageShell>
  );
}

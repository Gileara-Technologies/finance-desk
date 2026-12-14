import { createFileRoute, Link } from "@tanstack/react-router";
import { ChecklistStatus, checklistTitle, TaskRow } from "@/components/hr/ChecklistParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { day, useMyTasks } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/tasks")({ component: MyTasks });

/** Onboarding and exit steps waiting for the signed-in person, and their own checklists. */
function MyTasks() {
  const { data, isLoading, error } = useMyTasks();
  const overdueCount = data?.tasks.filter((t) => t.overdue).length ?? 0;

  return (
    <PageShell>
      <PageHeader
        title="My tasks"
        subtitle="Onboarding and exit steps that are yours to do: as the person joining or leaving, their line manager, an office holder, or because HR handed you one."
        badge={
          data ? (
            <Badge tone={overdueCount ? "warn" : data.tasks.length ? "neutral" : "ok"}>{data.tasks.length}</Badge>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-6">
            <StatStripSkeleton cols={3} />
            <TableSkeleton rows={4} />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile
                label="Waiting for you"
                value={data.tasks.length}
                tone={data.tasks.length ? "accent" : "ok"}
              />
              <MetricTile
                label="Overdue"
                value={overdueCount}
                tone={overdueCount ? "danger" : "default"}
              />
              <MetricTile label="Your checklists" value={data.mine.length} tone="default" />
            </StatStrip>

            <FlatSection
              title="Waiting for you"
              badge={<Badge tone={overdueCount ? "warn" : data.tasks.length ? "neutral" : "ok"}>{data.tasks.length}</Badge>}
            >
              {data.tasks.length === 0 ? (
                <div className="py-6">
                  <EmptyState compact title="Nothing is waiting for you." />
                </div>
              ) : (
                <ul>
                  {data.tasks.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      who={
                        <span className="text-xs">
                          <Link to="/hr/people/$id" params={{ id: t.employeeId }} className="font-medium hover:underline">
                            {t.employeeName}
                          </Link>
                          <span className="text-muted">
                            {" "}
                            · {t.kind === "exit" ? `leaving ${day(t.anchorOn)}` : `starting ${day(t.anchorOn)}`}
                          </span>
                        </span>
                      }
                    />
                  ))}
                </ul>
              )}
            </FlatSection>

            {data.mine.map((c) => (
              <FlatSection
                key={c.id}
                title={`Your ${c.kind === "exit" ? "exit" : "onboarding"}`}
                badge={<ChecklistStatus c={c} />}
              >
                <p className="border-b border-border py-2.5 text-xs text-muted">
                  {checklistTitle(c)}. Every step, including the ones others do for you.
                </p>
                <ul>
                  {c.tasks.map((t) => (
                    <TaskRow key={t.id} task={t} />
                  ))}
                </ul>
              </FlatSection>
            ))}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

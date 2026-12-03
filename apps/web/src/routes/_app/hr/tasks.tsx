import { createFileRoute, Link } from "@tanstack/react-router";
import { ChecklistStatus, checklistTitle, TaskRow } from "@/components/hr/ChecklistParts";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { day, useMyTasks } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/tasks")({ component: MyTasks });

/** Onboarding and exit steps waiting for the signed-in person, and their own checklists. */
function MyTasks() {
  const { data, isLoading, error } = useMyTasks();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">My tasks</h1>
      <p className="mt-1 text-sm text-muted">Onboarding and exit steps that are yours to do: as the person joining or leaving, their line manager, an office holder, or because HR handed you one.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Waiting for you</CardTitle>
              <Badge tone={data.tasks.some((t) => t.overdue) ? "warn" : data.tasks.length ? "neutral" : "ok"}>{data.tasks.length}</Badge>
            </CardHeader>
            {data.tasks.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Nothing is waiting for you.</p>}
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
                      <span className="text-muted"> · {t.kind === "exit" ? `leaving ${day(t.anchorOn)}` : `starting ${day(t.anchorOn)}`}</span>
                    </span>
                  }
                />
              ))}
            </ul>
          </Card>
          {data.mine.map((c) => (
            <Card key={c.id} className="mt-6">
              <CardHeader>
                <CardTitle>Your {c.kind === "exit" ? "exit" : "onboarding"}</CardTitle>
                <ChecklistStatus c={c} />
              </CardHeader>
              <p className="px-5 pb-2 text-sm text-muted">{checklistTitle(c)}. Every step, including the ones others do for you.</p>
              <ul className="border-t border-border">
                {c.tasks.map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}

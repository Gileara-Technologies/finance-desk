import type { PmMyPerson } from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ListTodo, UserRoundCheck } from "lucide-react";
import { useState } from "react";
import { EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useCurrentUnit } from "@/lib/session";

export const Route = createFileRoute("/_app/projects/my-people")({ component: MyPeoplePage });

const GROUPS: { id: PmMyPerson["relationship"]; label: string }[] = [
  { id: "direct", label: "Report to you" },
  { id: "indirect", label: "Further down your line" },
  { id: "functional", label: "Dotted line to you" },
  { id: "department", label: "In a department you head" },
];

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** The people the signed-in person line-manages, with their load, ready to be given work. */
function MyPeoplePage() {
  const unit = useCurrentUnit();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { data, isLoading, error } = useQuery({
    queryKey: ["projects", "my-people", unit?.id ?? ""],
    queryFn: () => api("GET /api/projects/my-people", { unit: unit?.id }),
  });
  const people = data?.people ?? [];
  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <PageShell>
      <PageHeader
        icon={<UserRoundCheck />}
        title="My people"
        actions={
          picked.size > 0 && (
            <Link to="/projects/tasks" search={{ assignee: [...picked].join(",") }}>
              <Button size="sm">
                <ListTodo className="h-4 w-4" aria-hidden /> Assign one task to {picked.size}
              </Button>
            </Link>
          )
        }
      />
      <PageBody>
        {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
        {isLoading && <TableSkeleton rows={5} />}
        {data && !people.length && <EmptyState title="Nobody reports to you yet" description="Reporting lines are set in HR, under Reporting lines. People in a department or team you head also appear here." />}
        <div className="flex flex-col gap-4 md:gap-6">
          {GROUPS.map((g) => {
            const list = people.filter((p) => p.relationship === g.id);
            if (!list.length) return null;
            return (
              <Card key={g.id}>
                <CardHeader>
                  <CardTitle>{g.label}</CardTitle>
                  <span className="text-xs tabular-nums text-muted">{list.length}</span>
                </CardHeader>
                <CardBody className="p-0 md:p-0">
                  <ul className="divide-y divide-border">
                    {list.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(p.id)} onChange={() => toggle(p.id)} className="h-4 w-4 accent-[var(--cx-module)]" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{p.name}</p>
                          <p className="truncate text-xs text-muted">{p.title || p.email}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {p.onLeaveUntil && <Badge tone="warn">On leave until {day(p.onLeaveUntil)}</Badge>}
                          {!p.onLeaveUntil && p.nextLeaveFrom && <Badge tone="neutral">Leave from {day(p.nextLeaveFrom)}</Badge>}
                          <Badge tone="neutral">{p.openTasks} open</Badge>
                          {p.overdueTasks > 0 && <Badge tone="danger">{p.overdueTasks} overdue</Badge>}
                        </div>
                        <Link to="/projects/tasks" search={{ assignee: p.id }}>
                          <Button size="sm" variant="secondary">
                            Assign a task
                          </Button>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            );
          })}
        </div>
      </PageBody>
    </PageShell>
  );
}

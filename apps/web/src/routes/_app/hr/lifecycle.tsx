import { createFileRoute, Link } from "@tanstack/react-router";
import { ChecklistStatus, checklistTitle } from "@/components/hr/ChecklistParts";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { day, useLifecycleBoard } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/lifecycle")({ component: Board });

/** HR's view: every onboarding and exit under way where they keep records, and items overdue for return. */
function Board() {
  const { data, isLoading, error } = useLifecycleBoard();
  const onboarding = data?.open.filter((c) => c.kind === "onboarding") ?? [];
  const exits = data?.open.filter((c) => c.kind === "exit") ?? [];
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Onboarding and exits</h1>
          <p className="mt-1 text-sm text-muted">Under way in the companies you keep HR records for. Start an onboarding or an exit from the person's record.</p>
        </div>
        <Link to="/hr/checklists" className="text-sm text-accent hover:underline">
          Checklist settings
        </Link>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          {[
            ["Joining", onboarding, "Nobody is being onboarded."],
            ["Leaving", exits, "Nobody is leaving."],
          ].map(([title, list, empty]) => (
            <Card key={title as string} className="mt-6">
              <CardHeader>
                <CardTitle>{title as string}</CardTitle>
                <Badge>{(list as typeof onboarding).length}</Badge>
              </CardHeader>
              {(list as typeof onboarding).length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty as string}</p>}
              <ul>
                {(list as typeof onboarding).map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
                    <div>
                      <Link to="/hr/people/$id" params={{ id: c.employeeId }} className="font-medium hover:underline">
                        {c.employeeName}
                      </Link>
                      <span className="text-muted"> · {c.entityName}</span>
                      <p className="text-xs text-muted">
                        {checklistTitle(c)}
                        {c.nextDue && ` · next: ${c.nextDue.title}, ${day(c.nextDue.dueOn)}`}
                      </p>
                      {c.can.complete && <p className="text-xs font-medium text-success">Ready to complete</p>}
                    </div>
                    <ChecklistStatus c={c} />
                  </li>
                ))}
              </ul>
            </Card>
          ))}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Items not back</CardTitle>
              <span className="text-sm text-muted">{data.assetsHeld} held in all</span>
            </CardHeader>
            {data.assetsOverdue.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Nothing is overdue for return.</p>}
            <ul>
              {data.assetsOverdue.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
                  <span>
                    <span className="font-medium">{a.item}</span>
                    {a.serial && <span className="font-mono text-xs text-muted"> {a.serial}</span>} ·{" "}
                    <Link to="/hr/people/$id" params={{ id: a.employeeId }} className="hover:underline">
                      {a.employeeName}
                    </Link>
                  </span>
                  <Badge tone="warn">Due back {day(a.expectedReturnOn)}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

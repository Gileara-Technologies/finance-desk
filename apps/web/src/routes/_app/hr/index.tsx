import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { HrDashboard } from "@/components/hr/HrDashboard";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-sm font-medium" style={{ color: "var(--cx-module)" }}>
        Centra HR
      </p>
      <h1 className="text-2xl font-semibold">{greeting(me?.name ?? "")}</h1>

      {toApprove > 0 && (
        <Link to="/hr/leave/approvals" className="mt-6 flex items-center justify-between rounded-md bg-warn-bg px-4 py-3 text-sm text-warn hover:underline">
          {toApprove} leave request{toApprove === 1 ? " is" : "s are"} waiting for you
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}

      {flows > 0 && (
        <Link to="/hr/approvals" className="mt-3 flex items-center justify-between rounded-md bg-warn-bg px-4 py-3 text-sm text-warn hover:underline">
          {flows} HR approval{flows === 1 ? " is" : "s are"} waiting for you
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}

      {reviewsDue > 0 && (
        <Link to="/hr/reviews" className="mt-3 flex items-center justify-between rounded-md bg-warn-bg px-4 py-3 text-sm text-warn hover:underline">
          {reviewsDue} review{reviewsDue === 1 ? " needs" : "s need"} your part
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}

      {tasks.length > 0 && (
        <Link to="/hr/tasks" className="mt-3 flex items-center justify-between rounded-md bg-warn-bg px-4 py-3 text-sm text-warn hover:underline">
          {tasks.length} onboarding or exit step{tasks.length === 1 ? " is" : "s are"} yours to do{lateTasks ? `, ${lateTasks} overdue` : ""}
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>My record</CardTitle>
            {rec && (
              <Link to="/hr/me" className="text-sm text-accent hover:underline">
                Open
              </Link>
            )}
          </CardHeader>
          <CardBody>
            {mine.isLoading ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : rec ? (
              <>
                <p className="font-mono text-xs text-muted">{rec.id}</p>
                <p className="mt-1 font-medium">{rec.current?.jobTitle}</p>
                <p className="text-sm text-muted">{rec.current?.entityName}</p>
                <p className="mt-3 text-sm">{rec.lineManager ? `You report to ${rec.lineManager.name || rec.lineManager.email}.` : "No line manager is set yet."}</p>
                <p className="mt-1 text-xs text-muted">With the group since {day(rec.joinedOn)}.</p>
                {leave?.balances.map((b) => (
                  <Link key={b.typeId} to="/hr/leave" className="mt-3 block rounded-md bg-surface-2 px-3 py-2 text-sm hover:underline">
                    {b.typeName}: <span className="font-medium">{daysText(b.available)}</span> available in {b.year}
                  </Link>
                ))}
              </>
            ) : (
              <p className="text-sm text-muted">HR has not added your staff record yet. When they do, it shows here.</p>
            )}
          </CardBody>
        </Card>

        {keeps && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Staff register</CardTitle>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Link to="/hr/people/new" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
                  <UserPlus className="h-4 w-4" /> Add an employee
                </Link>
                <Link to="/hr/people" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
                  Everyone <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </CardHeader>
            <CardBody>
              <p className="text-3xl font-semibold">{people.data?.people.length ?? "…"}</p>
              <p className="text-sm text-muted">active employees in the companies you keep records for</p>
              {waiting > 0 && (
                <Link to="/hr/changes" className="mt-4 flex items-center justify-between rounded-md bg-warn-bg px-3 py-2 text-sm text-warn hover:underline">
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
              <ul className="mt-4 flex flex-wrap gap-2">
                {[...byCompany].map(([name, n]) => (
                  <li key={name}>
                    <Badge>
                      {name}: {n}
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        )}

        {keeps && <HrDashboard />}
      </div>
    </div>
  );
}

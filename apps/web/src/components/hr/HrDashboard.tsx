import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { useHrDashboard } from "@/lib/hr";

const TONE = { warn: "bg-warn-bg text-warn", danger: "bg-danger/10 text-danger", neutral: "bg-surface-2" } as const;

/** Figures, movements and what needs attention, for the companies HR keeps records for. */
export function HrDashboard() {
  const { data, error } = useHrDashboard();
  if (error) return <p className="text-sm text-danger lg:col-span-3">{error.message}</p>;
  if (!data) return null;
  const f = data.figures;
  const tiles: [string, string | number, string?][] = [
    ["Headcount", f.headcount],
    ["Joined this month", f.joinersThisMonth],
    ["Left this month", f.leaversThisMonth],
    ["Turnover, 12 months", `${f.turnover12m}%`],
    ["Open vacancies", f.openVacancies, "/hr/recruitment"],
    ["On leave today", f.onLeaveToday, "/hr/leave/calendar"],
    ["Clocked in today", `${f.presentToday}${f.lateToday ? ` (${f.lateToday} late)` : ""}`, "/hr/attendance"],
    ["Reviews in progress", f.reviewsInProgress, "/hr/performance"],
    ["Onboarding and exits", f.openChecklists, "/hr/lifecycle"],
    ...(f.openCases !== null ? ([["Open cases", f.openCases, "/hr/cases"]] as [string, number, string][]) : []),
  ];
  const peak = Math.max(1, ...data.movements.flatMap((m) => [m.joiners, m.leavers]));
  return (
    <Card className="lg:col-span-3">
      <CardHeader>
        <CardTitle>HR dashboard</CardTitle>
        <Link to="/hr/reports" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
          Reports <ArrowRight className="h-4 w-4" />
        </Link>
      </CardHeader>
      <CardBody>
        {data.alerts.length > 0 && (
          <ul className="mb-5 grid gap-2 sm:grid-cols-2">
            {data.alerts.map((a) => (
              <li key={a.text}>
                <Link to={a.link} className={`flex items-center justify-between rounded-md px-3 py-2 text-sm hover:underline ${TONE[a.tone]}`}>
                  {a.text}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {tiles.map(([label, value, link]) => {
            const body = (
              <>
                <p className="text-xs text-muted">{label}</p>
                <p className="mt-1 text-2xl font-semibold">{value}</p>
              </>
            );
            return link ? (
              <Link key={label} to={link} className="rounded-lg border border-border p-3 hover:border-accent">
                {body}
              </Link>
            ) : (
              <div key={label} className="rounded-lg border border-border p-3">
                {body}
              </div>
            );
          })}
        </div>
        <div className="mt-6 grid gap-6 md:grid-cols-3">
          <div className="md:col-span-2">
            <p className="text-sm font-medium">Joiners and leavers, last 12 months</p>
            <div className="mt-3 flex h-28 items-end gap-1.5" role="img" aria-label="Joiners and leavers by month">
              {data.movements.map((m) => (
                <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: ${m.joiners} joined, ${m.leavers} left`}>
                  <div className="flex h-24 w-full items-end justify-center gap-0.5">
                    <span className="w-1/2 rounded-t bg-primary" style={{ height: `${(m.joiners / peak) * 100}%` }} />
                    <span className="w-1/2 rounded-t bg-danger/70" style={{ height: `${(m.leavers / peak) * 100}%` }} />
                  </div>
                  <span className="text-[10px] text-muted">{new Date(`${m.month}-01T12:00:00`).toLocaleDateString("en-GB", { month: "short" })}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 flex gap-4 text-xs text-muted">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-primary" /> Joined
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-danger/70" /> Left
              </span>
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">By company</p>
            <ul className="mt-2 grid gap-1 text-sm">
              {data.byCompany.map((c) => (
                <li key={c.name} className="flex justify-between">
                  <span>{c.name}</span>
                  <span className="font-medium">{c.headcount}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm font-medium">By category</p>
            <ul className="mt-2 grid gap-1 text-sm">
              {data.byCategory.map((c) => (
                <li key={c.category} className="flex justify-between">
                  <span>{c.category}</span>
                  <span className="font-medium">{c.headcount}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

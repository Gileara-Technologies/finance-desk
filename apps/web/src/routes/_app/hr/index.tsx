import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { day, useHrOptions, useMyRecord, usePeople } from "@/lib/hr";
import { greeting, useMe } from "@/lib/session";

export const Route = createFileRoute("/_app/hr/")({ component: HrHome });

/** Centra HR's home: your own record, and for HR the staff register. */
function HrHome() {
  const me = useMe().data;
  const options = useHrOptions().data;
  const mine = useMyRecord();
  const keeps = options?.role === "officer" || options?.role === "admin";
  const people = usePeople({});
  const rec = mine.data?.record;
  const byCompany = new Map<string, number>();
  for (const p of people.data?.people ?? []) byCompany.set(p.entityName, (byCompany.get(p.entityName) ?? 0) + 1);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-sm font-medium" style={{ color: "var(--cx-module)" }}>
        Centra HR
      </p>
      <h1 className="text-2xl font-semibold">{greeting(me?.name ?? "")}</h1>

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
              <div className="flex items-center gap-3">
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

        <Card className={keeps ? "lg:col-span-3" : "lg:col-span-2"}>
          <CardHeader>
            <CardTitle>Coming to Centra HR in 0.17</CardTitle>
          </CardHeader>
          <CardBody>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {["Contracts and expiry alerts, documents", "Leave: balances, requests and the team calendar", "Onboarding and exit checklists, assets", "Pay, salary bands and payroll from HR", "Recruitment, probation and performance reviews", "Cases, attendance and HR reports"].map((t) => (
                <li key={t} className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "var(--cx-module)" }} />
                  {t}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

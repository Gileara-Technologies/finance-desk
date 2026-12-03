import type { LinePerson } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { UserCog } from "lucide-react";
import { useState } from "react";
import { ActingDialog, ActingList, LineDialog, Managers, PersonLink, RequestList } from "@/components/hr/LineParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { useMyTeam } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/team")({ component: Team });

/** The people who report to the signed-in person, and who stands in for them. */
function Team() {
  const { data, isLoading, error } = useMyTeam();
  const [asking, setAsking] = useState<LinePerson | null>(null);
  const [acting, setActing] = useState(false);
  // Functional reports: this person is one of their functional managers but not their line manager.
  const functionalOnly = (p: LinePerson) => !!data?.me && p.lineManager?.employeeId !== data.me && p.functional.some((m) => m.employeeId === data.me);
  const direct = data?.people.filter((p) => !functionalOnly(p)) ?? [];
  const functional = data?.people.filter(functionalOnly) ?? [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">My team</h1>
      <p className="mt-1 text-sm text-muted">The people who report to you. To change who someone reports to, ask HR; they approve it.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Report to you</CardTitle>
              <Badge>{direct.length}</Badge>
            </CardHeader>
            <PeopleList rows={direct} empty="Nobody reports to you on Centra." onAsk={setAsking} />
          </Card>

          {functional.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Functional reports</CardTitle>
                <Badge>{functional.length}</Badge>
              </CardHeader>
              <PeopleList rows={functional} empty="" onAsk={setAsking} />
            </Card>
          )}

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Standing in for you</CardTitle>
              {data.me && (
                <Button size="sm" variant="secondary" onClick={() => setActing(true)}>
                  <UserCog className="h-4 w-4" /> Name someone
                </Button>
              )}
            </CardHeader>
            <ActingList rows={data.coveredBy} empty="Nobody. Name someone before you go on leave, and your team's approvals go to them." />
          </Card>

          {data.covering.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>You stand in for</CardTitle>
              </CardHeader>
              <ActingList rows={data.covering} empty="" />
            </Card>
          )}

          {data.requests.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Changes you asked for</CardTitle>
              </CardHeader>
              <RequestList rows={data.requests} empty="" />
            </Card>
          )}

          <LineDialog person={asking} choices={data.choices} mode="ask" onClose={() => setAsking(null)} />
          {data.me && <ActingDialog open={acting} managerId={data.me} choices={data.choices} onClose={() => setActing(false)} />}
        </>
      )}
    </div>
  );
}

function PeopleList({ rows, empty, onAsk }: { rows: LinePerson[]; empty: string; onAsk: (p: LinePerson) => void }) {
  if (!rows.length) return <p className="px-5 py-4 text-sm text-muted">{empty}</p>;
  return (
    <ul>
      {rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
          <div className="min-w-0">
            <p className="text-sm">
              <PersonLink id={p.id} name={p.name} /> <span className="text-muted">· {p.jobTitle}</span>
              {!p.hasSignIn && <span className="text-xs text-muted"> · no sign-in</span>}
            </p>
            <Managers p={p} />
          </div>
          <Button size="sm" variant="ghost" onClick={() => onAsk(p)}>
            Ask for a change
          </Button>
        </li>
      ))}
    </ul>
  );
}

import type { LinePerson } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { UserCog, Users } from "lucide-react";
import { useState } from "react";
import { ActingDialog, ActingList, LineDialog, Managers, PersonLink, RequestList } from "@/components/hr/LineParts";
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
import { Button } from "@/components/ui/button";
import { Skeleton, StatStripSkeleton } from "@/components/ui/skeleton";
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
    <PageShell>
      <PageHeader
        icon={<Users />}
        title="My team"
        subtitle="The people who report to you. To change who someone reports to, ask HR; they approve it."
        actions={
          data?.me ? (
            <Button size="sm" variant="primary" onClick={() => setActing(true)}>
              <UserCog className="h-3.5 w-3.5" /> Name acting
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-6" role="status" aria-label="Loading your team">
            <StatStripSkeleton cols={3} />
            <Skeleton className="h-44 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Direct reports" value={direct.length} tone="accent" />
              <MetricTile label="Functional reports" value={functional.length} tone="default" />
              <MetricTile label="Standing in for you" value={data.coveredBy.length} tone="default" />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection
                    title="Standing in for you"
                    action={
                      data.me ? (
                        <Button size="sm" variant="secondary" onClick={() => setActing(true)}>
                          <UserCog className="h-3.5 w-3.5" /> Name one
                        </Button>
                      ) : undefined
                    }
                  >
                    <ActingList rows={data.coveredBy} empty="Nobody. Name someone before you go on leave, and your team's approvals go to them." />
                  </InspectorSection>

                  {data.covering.length > 0 && (
                    <InspectorSection title="You stand in for">
                      <ActingList rows={data.covering} empty="" />
                    </InspectorSection>
                  )}
                </InspectorRail>
              }
            >
              <FlatSection title="Report to you" badge={<Badge>{direct.length}</Badge>}>
                <PeopleList rows={direct} empty="Nobody reports to you on Centra." onAsk={setAsking} />
              </FlatSection>

              {functional.length > 0 && (
                <FlatSection title="Functional reports" badge={<Badge>{functional.length}</Badge>}>
                  <PeopleList rows={functional} empty="" onAsk={setAsking} />
                </FlatSection>
              )}

              {data.requests.length > 0 && (
                <FlatSection title="Changes you asked for">
                  <RequestList rows={data.requests} empty="" />
                </FlatSection>
              )}
            </SplitCanvas>

            <LineDialog person={asking} choices={data.choices} mode="ask" onClose={() => setAsking(null)} />
            {data.me && <ActingDialog open={acting} managerId={data.me} choices={data.choices} onClose={() => setActing(false)} />}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function PeopleList({ rows, empty, onAsk }: { rows: LinePerson[]; empty: string; onAsk: (p: LinePerson) => void }) {
  if (!rows.length) {
    return (
      <div className="py-4">
        <EmptyState compact title={empty} />
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-surface-2/40">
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

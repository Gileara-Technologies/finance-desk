import { createFileRoute } from "@tanstack/react-router";
import { Award } from "lucide-react";
import { GoalList, ReviewItem } from "@/components/hr/ReviewParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { useMyReviews } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/reviews")({ component: MyReviewsPage });

/** This person's reviews and goals, and the reviews they are to write for others. */
function MyReviewsPage() {
  const { data, isLoading, error } = useMyReviews();
  const goalPeople = data ? [...(data.employeeId ? [{ id: data.employeeId, name: "Me" }] : []), ...data.team] : [];
  const waiting = data?.toReview.filter((r) => r.can.manager).length ?? 0;
  return (
    <PageShell>
      <PageHeader
        title="Reviews and goals"
        subtitle="Each review goes from the employee to the reviewer and back for acknowledgement. Probation reviews start with the reviewer."
        badge={waiting > 0 ? <Badge tone="warn">{waiting} ready</Badge> : undefined}
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<Award />} title="Loading reviews and goals…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Ready to write" value={waiting} tone={waiting ? "warn" : "ok"} />
              <MetricTile label="Your reviews" value={data.mine.length} tone="accent" />
              <MetricTile label="Goals" value={data.goals.length} tone="default" />
            </StatStrip>

            {data.toReview.length > 0 && (
              <FlatSection title="Reviews you write" badge={<Badge tone={waiting ? "warn" : "ok"}>{waiting} ready for you</Badge>}>
                <ul>
                  {data.toReview.map((r) => (
                    <ReviewItem key={r.id} review={r} showPerson />
                  ))}
                </ul>
              </FlatSection>
            )}

            <FlatSection title="Your reviews" badge={<Badge>{data.mine.length}</Badge>}>
              {data.mine.length === 0 ? (
                <div className="py-4">
                  <EmptyState compact icon={<Award />} title="No reviews yet." />
                </div>
              ) : (
                <ul>
                  {data.mine.map((r) => (
                    <ReviewItem key={r.id} review={r} />
                  ))}
                </ul>
              )}
            </FlatSection>

            <FlatSection title="Goals" badge={<Badge>{data.goals.length}</Badge>}>
              <GoalList goals={data.goals} people={goalPeople} showPerson={data.team.length > 0} />
            </FlatSection>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

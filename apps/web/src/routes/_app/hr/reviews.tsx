import { createFileRoute } from "@tanstack/react-router";
import { GoalList, ReviewItem } from "@/components/hr/ReviewParts";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { useMyReviews } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/reviews")({ component: MyReviewsPage });

/** This person's reviews and goals, and the reviews they are to write for others. */
function MyReviewsPage() {
  const { data, isLoading, error } = useMyReviews();
  const goalPeople = data ? [...(data.employeeId ? [{ id: data.employeeId, name: "Me" }] : []), ...data.team] : [];
  const waiting = data?.toReview.filter((r) => r.can.manager).length ?? 0;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Reviews and goals</h1>
      <p className="mt-1 text-sm text-muted">Each review goes from the employee to the reviewer and back for acknowledgement. Probation reviews start with the reviewer.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          {data.toReview.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Reviews you write</CardTitle>
                <Badge tone={waiting ? "warn" : "ok"}>{waiting} ready for you</Badge>
              </CardHeader>
              <ul>
                {data.toReview.map((r) => (
                  <ReviewItem key={r.id} review={r} showPerson />
                ))}
              </ul>
            </Card>
          )}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Your reviews</CardTitle>
            </CardHeader>
            {data.mine.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No reviews yet.</p>}
            <ul>
              {data.mine.map((r) => (
                <ReviewItem key={r.id} review={r} />
              ))}
            </ul>
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Goals</CardTitle>
            </CardHeader>
            <GoalList goals={data.goals} people={goalPeople} showPerson={data.team.length > 0} />
          </Card>
        </>
      )}
    </div>
  );
}

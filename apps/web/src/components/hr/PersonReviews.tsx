import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { usePersonReviews } from "@/lib/hr";
import { GoalList, ReviewItem } from "./ReviewParts";

/** Reviews and goals on an employee's record, for the person, their managers and HR. */
export function PersonReviews({ employeeId, name }: { employeeId: string; name: string }) {
  const { data } = usePersonReviews(employeeId);
  const qc = useQueryClient();
  const start = useMutation({ mutationFn: () => api("POST /api/hr/people/:id/probation-reviews", { params: { id: employeeId }, body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "perf"] }) });
  if (!data) return null;
  const hasProbation = data.reviews.some((r) => r.kind.startsWith("probation"));
  const canEditGoals = data.goals.some((g) => g.can.edit) || data.can.startProbation;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Reviews and goals</CardTitle>
        {data.can.startProbation && !hasProbation && (
          <Button variant="secondary" size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
            <ClipboardList className="h-4 w-4" /> Set up probation reviews
          </Button>
        )}
      </CardHeader>
      {start.error && <p className="px-5 pb-2 text-sm text-danger">{start.error.message}</p>}
      {data.reviews.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No reviews yet.{data.can.startProbation && !hasProbation ? " Probation reviews fall 30, 60 and 90 days after joining, written by the line manager." : ""}</p>}
      <ul>
        {data.reviews.map((r) => (
          <ReviewItem key={r.id} review={r} />
        ))}
      </ul>
      <p className="border-t border-border px-5 pt-4 pb-2 text-sm font-medium">Goals</p>
      <GoalList goals={data.goals} people={canEditGoals ? [{ id: employeeId, name }] : []} />
    </Card>
  );
}

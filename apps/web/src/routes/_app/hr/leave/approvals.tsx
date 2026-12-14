import type { LeaveRequest } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { RequestRow } from "@/components/hr/LeaveParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useLeaveApprovals } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/approvals")({ component: Approvals });

/** Leave requests waiting for this person at their step of the chain, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useLeaveApprovals();
  const [declining, setDeclining] = useState<LeaveRequest | null>(null);
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) =>
      api("POST /api/hr/leave/requests/:id/decide", { params: { id }, body: { decision, note } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      setDeclining(null);
    },
  });

  const who = (r: LeaveRequest) => (
    <>
      <Link to="/hr/people/$id" params={{ id: r.employeeId }} className="font-medium hover:underline">
        {r.employeeName}
      </Link>{" "}
      <span className="text-muted">· {r.entityName}</span>
    </>
  );

  return (
    <PageShell>
      <PageHeader
        title="Leave to approve"
        subtitle="Requests waiting for you at your step of the leave chain. Each moves to the next step once you approve."
        badge={data?.waiting.length ? <Badge tone="warn">{data.waiting.length} waiting</Badge> : undefined}
      />
      <PageBody flush>
        {decide.error && !declining && <p className="text-sm text-danger">{decide.error.message}</p>}
        {isLoading && (
          <div className="space-y-6">
            <StatStripSkeleton cols={2} />
            <TableSkeleton rows={4} />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={2}>
              <MetricTile label="Waiting for you" value={data.waiting.length} tone={data.waiting.length ? "warn" : "ok"} />
              <MetricTile label="Decided lately" value={data.recent.length} tone="default" />
            </StatStrip>

            <FlatSection
              title="Waiting for you"
              badge={<Badge tone={data.waiting.length ? "warn" : "ok"}>{data.waiting.length}</Badge>}
            >
              {data.waiting.length === 0 ? (
                <div className="py-6">
                  <EmptyState compact title="Nothing is waiting for you." />
                </div>
              ) : (
                <ul>
                  {data.waiting.map((r) => (
                    <RequestRow
                      key={r.id}
                      request={r}
                      who={who(r)}
                      actions={
                        <>
                          <Button variant="secondary" size="sm" onClick={() => setDeclining(r)}>
                            <X className="h-3.5 w-3.5" /> Decline
                          </Button>
                          <Button
                            size="sm"
                            disabled={decide.isPending}
                            onClick={() => decide.mutate({ id: r.id, decision: "approve" })}
                          >
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                        </>
                      }
                    />
                  ))}
                </ul>
              )}
            </FlatSection>

            <FlatSection title="You decided lately" badge={<Badge tone="neutral">{data.recent.length}</Badge>}>
              {data.recent.length === 0 ? (
                <div className="py-6">
                  <EmptyState compact title="None yet." />
                </div>
              ) : (
                <ul>
                  {data.recent.map((r) => (
                    <RequestRow key={r.id} request={r} who={who(r)} />
                  ))}
                </ul>
              )}
            </FlatSection>
          </>
        )}

        {declining && (
          <Decline
            request={declining}
            busy={decide.isPending}
            error={decide.error?.message}
            onClose={() => setDeclining(null)}
            onDecline={(note) => decide.mutate({ id: declining.id, decision: "decline", note })}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function Decline({
  request,
  busy,
  error,
  onClose,
  onDecline,
}: {
  request: LeaveRequest;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onDecline: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Decline leave"
      description={`${request.employeeName}: ${request.typeName.toLowerCase()}. They see your reason.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="decline-leave-form" variant="danger" loading={busy} disabled={!note.trim()}>
            Decline
          </Button>
        </>
      }
    >
      <form
        id="decline-leave-form"
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="dl-note">
          <Input id="dl-note" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
      </form>
    </Dialog>
  );
}

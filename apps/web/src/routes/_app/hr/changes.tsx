import type { DetailChange } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ChangeDiff } from "@/components/hr/ChangeDiff";
import {
  EmptyState,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { day, hrKeys, useChangesForHr } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/changes")({ component: Changes });

/** Changes people asked for to their own details, for HR to check and approve or decline. */
function Changes() {
  const { data, isLoading, error } = useChangesForHr();
  const [declining, setDeclining] = useState<DetailChange | null>(null);
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) =>
      api("POST /api/hr/changes/:id/decide", { params: { id }, body: { decision, note } }),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: hrKeys.changes });
      qc.invalidateQueries({ queryKey: hrKeys.person(saved.employeeId) });
      qc.invalidateQueries({ queryKey: ["hr", "people"] });
      setDeclining(null);
    },
  });

  return (
    <PageShell>
      <PageHeader
        title="Detail changes"
        subtitle="People asked for these changes to their own records. Check each against their documents before approving."
        badge={data?.pending.length ? <Badge tone="warn">{data.pending.length} waiting</Badge> : undefined}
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
              <MetricTile
                label="Waiting"
                value={data.pending.length}
                tone={data.pending.length ? "warn" : "ok"}
              />
              <MetricTile label="Decided recently" value={data.recent.length} tone="default" />
            </StatStrip>

            <FlatSection
              title="Waiting"
              badge={<Badge tone={data.pending.length ? "warn" : "ok"}>{data.pending.length}</Badge>}
            >
              {!data.pending.length ? (
                <div className="py-6">
                  <EmptyState compact title="Nothing waiting." />
                </div>
              ) : (
                <ul>
                  {data.pending.map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-start justify-between gap-4 border-b border-border py-3.5 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm">
                          <Link to="/hr/people/$id" params={{ id: c.employeeId }} className="font-medium hover:underline">
                            {c.employeeName}
                          </Link>{" "}
                          <span className="text-muted">
                            · {c.entityName} · asked {day(c.createdAt)}
                          </span>
                        </p>
                        <div className="mt-2">
                          <ChangeDiff change={c} />
                        </div>
                        {c.note && <p className="mt-2 text-sm italic text-muted">“{c.note}”</p>}
                      </div>
                      <div className="flex gap-2">
                        <Button variant="secondary" size="sm" onClick={() => setDeclining(c)}>
                          <X className="h-3.5 w-3.5" /> Decline
                        </Button>
                        <Button
                          size="sm"
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ id: c.id, decision: "approve" })}
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </FlatSection>

            {data.recent.length > 0 && (
              <FlatSection title="Decided recently" badge={<Badge tone="neutral">{data.recent.length}</Badge>}>
                <ul>
                  {data.recent.map((c) => (
                    <li key={c.id} className="border-b border-border py-2.5 text-sm last:border-0">
                      <Badge tone={c.status === "approved" ? "ok" : "danger"}>
                        {c.status === "approved" ? "Approved" : "Declined"}
                      </Badge>{" "}
                      <strong>{c.employeeName}</strong>{" "}
                      <span className="text-muted">
                        · by {c.decidedBy} on {day(c.decidedAt)}
                        {c.decisionNote ? ` · ${c.decisionNote}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </FlatSection>
            )}
          </>
        )}

        <DeclineDialog
          change={declining}
          onClose={() => setDeclining(null)}
          onDecline={(note) => declining && decide.mutate({ id: declining.id, decision: "decline", note })}
          pending={decide.isPending}
          error={declining ? decide.error?.message : undefined}
        />
      </PageBody>
    </PageShell>
  );
}

function DeclineDialog({
  change,
  onClose,
  onDecline,
  pending,
  error,
}: {
  change: DetailChange | null;
  onClose: () => void;
  onDecline: (note: string) => void;
  pending: boolean;
  error?: string;
}) {
  const [note, setNote] = useState("");
  useEffect(() => {
    if (change) setNote("");
  }, [change]);

  return (
    <Dialog
      open={Boolean(change)}
      onOpenChange={(o) => !o && onClose()}
      title="Decline the change"
      description={change ? `${change.employeeName} will see your reason.` : undefined}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="decline-change-form" variant="danger" loading={pending} disabled={!note.trim()}>
            Decline
          </Button>
        </>
      }
    >
      <form
        id="decline-change-form"
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="decline-note" hint="For example: The name does not match the Ghana Card">
          <Input id="decline-note" required autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
      </form>
    </Dialog>
  );
}

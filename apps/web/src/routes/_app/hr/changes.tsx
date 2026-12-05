import type { DetailChange } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { ChangeDiff } from "@/components/hr/ChangeDiff";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, hrKeys, useChangesForHr } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/changes")({ component: Changes });

/** Changes people asked for to their own details, for HR to check and approve or decline. */
function Changes() {
  const { data, isLoading, error } = useChangesForHr();
  const [declining, setDeclining] = useState<DetailChange | null>(null);
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) => api("POST /api/hr/changes/:id/decide", { params: { id }, body: { decision, note } }),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: hrKeys.changes });
      qc.invalidateQueries({ queryKey: hrKeys.person(saved.employeeId) });
      qc.invalidateQueries({ queryKey: ["hr", "people"] });
      setDeclining(null);
    },
  });
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Detail changes</h1>
      <p className="mt-1 text-sm text-muted">People asked for these changes to their own records. Check each against their documents before approving.</p>
      {decide.error && !declining && <p className="mt-4 text-sm text-danger">{decide.error.message}</p>}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Waiting</CardTitle>
          <Badge tone={data?.pending.length ? "warn" : "ok"}>{data?.pending.length ?? 0}</Badge>
        </CardHeader>
        {isLoading && <p className="px-5 py-4 text-sm text-muted">Loading…</p>}
        {error && <p className="px-5 py-4 text-sm text-danger">{error.message}</p>}
        <ul>
          {data?.pending.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 last:border-0">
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
                  <X className="h-4 w-4" /> Decline
                </Button>
                <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: c.id, decision: "approve" })}>
                  <Check className="h-4 w-4" /> Approve
                </Button>
              </div>
            </li>
          ))}
          {data && !data.pending.length && <li className="px-5 py-6 text-center text-sm text-muted">Nothing waiting.</li>}
        </ul>
      </Card>

      {!!data?.recent.length && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Decided recently</CardTitle>
          </CardHeader>
          <ul>
            {data.recent.map((c) => (
              <li key={c.id} className="border-b border-border px-5 py-3 text-sm last:border-0">
                <Badge tone={c.status === "approved" ? "ok" : "danger"}>{c.status === "approved" ? "Approved" : "Declined"}</Badge> <strong>{c.employeeName}</strong>{" "}
                <span className="text-muted">
                  · by {c.decidedBy} on {day(c.decidedAt)}
                  {c.decisionNote ? ` · ${c.decisionNote}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <DeclineDialog change={declining} onClose={() => setDeclining(null)} onDecline={(note) => declining && decide.mutate({ id: declining.id, decision: "decline", note })} pending={decide.isPending} error={declining ? decide.error?.message : undefined} />
    </div>
  );
}

function DeclineDialog({ change, onClose, onDecline, pending, error }: { change: DetailChange | null; onClose: () => void; onDecline: (note: string) => void; pending: boolean; error?: string }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open={!!change} onOpenChange={(o) => !o && onClose()} title="Decline the change" description={change ? `${change.employeeName} will see your reason.` : undefined}>
      <form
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
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={pending || !note.trim()}>
            Decline
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import type { LeaveRequest } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { RequestRow } from "@/components/hr/LeaveParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useLeaveApprovals } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/approvals")({ component: Approvals });

/** Leave requests waiting for this person at their step of the chain, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useLeaveApprovals();
  const [declining, setDeclining] = useState<LeaveRequest | null>(null);
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) => api("POST /api/hr/leave/requests/:id/decide", { params: { id }, body: { decision, note } }),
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
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Leave to approve</h1>
      <p className="mt-1 text-sm text-muted">Requests waiting for you at your step of the leave chain. Each moves to the next step once you approve.</p>
      {decide.error && !declining && <p className="mt-4 text-sm text-danger">{decide.error.message}</p>}
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Waiting for you</CardTitle>
          <Badge tone={data?.waiting.length ? "warn" : "ok"}>{data?.waiting.length ?? 0}</Badge>
        </CardHeader>
        {isLoading && <p className="px-5 pb-4 text-sm text-muted">Loading…</p>}
        {error && <p className="px-5 pb-4 text-sm text-danger">{error.message}</p>}
        {data && data.waiting.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Nothing is waiting for you.</p>}
        <ul>
          {data?.waiting.map((r) => (
            <RequestRow
              key={r.id}
              request={r}
              who={who(r)}
              actions={
                <>
                  <Button variant="secondary" size="sm" onClick={() => setDeclining(r)}>
                    <X className="h-4 w-4" /> Decline
                  </Button>
                  <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: "approve" })}>
                    <Check className="h-4 w-4" /> Approve
                  </Button>
                </>
              }
            />
          ))}
        </ul>
      </Card>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>You decided lately</CardTitle>
        </CardHeader>
        {data && data.recent.length === 0 && <p className="px-5 pb-4 text-sm text-muted">None yet.</p>}
        <ul>
          {data?.recent.map((r) => (
            <RequestRow key={r.id} request={r} who={who(r)} />
          ))}
        </ul>
      </Card>
      {declining && <Decline request={declining} busy={decide.isPending} error={decide.error?.message} onClose={() => setDeclining(null)} onDecline={(note) => decide.mutate({ id: declining.id, decision: "decline", note })} />}
    </div>
  );
}

function Decline({ request, busy, error, onClose, onDecline }: { request: LeaveRequest; busy: boolean; error?: string; onClose: () => void; onDecline: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Decline leave" description={`${request.employeeName}: ${request.typeName.toLowerCase()}. They see your reason.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="dl-note">
          <Input id="dl-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={busy || !note.trim()}>
            Decline
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

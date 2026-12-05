import { PROC_APPROVAL_KIND_LABEL, type ProcApproval } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Undo2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, useProcApprovals } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/approvals")({ component: Approvals });

const STATUS = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], declined: ["Declined", "danger"], withdrawn: ["Withdrawn", "neutral"] } as const;

/** Requisitions and awards waiting for this person, the ones they raised, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useProcApprovals();
  const [declining, setDeclining] = useState<ProcApproval | null>(null);
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["proc"] });
    setDeclining(null);
  };
  const decide = useMutation({ mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) => api("POST /api/procurement/approvals/:id/decide", { params: { id }, body: { decision, note } }), onSuccess: done });
  const withdraw = useMutation({ mutationFn: (id: string) => api("POST /api/procurement/approvals/:id/withdraw", { params: { id } }), onSuccess: done });
  const failed = (!declining && decide.error) || withdraw.error;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Procurement approvals</h1>
      <p className="mt-1 text-sm text-muted">Requisitions and contract awards, each decided through its chain by value. Chains are kept on the Organisation page.</p>
      {failed && <p className="mt-4 text-sm text-danger">{failed.message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Section title="Waiting for you" items={data.waiting} empty="Nothing is waiting for you." count>
            {(a) => (
              <>
                <Button variant="secondary" size="sm" onClick={() => setDeclining(a)}>
                  <X className="h-4 w-4" /> Decline
                </Button>
                <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, decision: "approve" })}>
                  <Check className="h-4 w-4" /> Approve
                </Button>
              </>
            )}
          </Section>
          <Section title="You raised" items={data.mine} empty="Nothing you raised is on a chain.">
            {(a) =>
              a.can.withdraw ? (
                <Button variant="secondary" size="sm" disabled={withdraw.isPending} onClick={() => confirm(`Withdraw “${a.title}”?`) && withdraw.mutate(a.id)}>
                  <Undo2 className="h-4 w-4" /> Withdraw
                </Button>
              ) : null
            }
          </Section>
          <Section title="Decided lately" items={data.recent} empty="None yet." />
        </>
      )}
      {declining && <Decline approval={declining} busy={decide.isPending} error={decide.error?.message} onClose={() => setDeclining(null)} onDecline={(note) => decide.mutate({ id: declining.id, decision: "decline", note })} />}
    </div>
  );
}

function Section({ title, items, empty, count, children }: { title: string; items: ProcApproval[]; empty: string; count?: boolean; children?: (a: ProcApproval) => ReactNode }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {count && <Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge>}
      </CardHeader>
      {items.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty}</p>}
      <ul>
        {items.map((a) => (
          <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 last:border-0">
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                {a.kind === "requisition" ? (
                  <Link to="/procurement/requisitions/$id" params={{ id: a.recordId }} className="font-medium hover:underline">
                    {a.title}
                  </Link>
                ) : (
                  <Link to="/procurement/sourcing/$id" params={{ id: a.recordId }} className="font-medium hover:underline">
                    {a.title}
                  </Link>
                )}
                <Badge>{PROC_APPROVAL_KIND_LABEL[a.kind]}</Badge>
                <Badge tone={STATUS[a.status][1]}>{STATUS[a.status][0]}</Badge>
              </p>
              <p className="mt-1 text-muted">
                {a.entityName} · raised by {a.requestedByName} on {day(a.createdAt)} · {a.chainTitle}
              </p>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {a.details.map((d) => (
                  <div key={d.label} className="contents">
                    <dt className="text-muted">{d.label}</dt>
                    <dd>{d.value}</dd>
                  </div>
                ))}
              </dl>
              <ChainSteps steps={a.steps} step={a.status === "pending" ? a.step : null} />
              {a.decisionNote && <p className="mt-1 text-xs text-muted">“{a.decisionNote}”</p>}
            </div>
            {children && <div className="flex flex-wrap gap-2">{children(a)}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Decline({ approval, busy, error, onClose, onDecline }: { approval: ProcApproval; busy: boolean; error?: string; onClose: () => void; onDecline: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Decline" description={`${approval.title}. The person who raised it sees your reason.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="pa-note">
          <Input id="pa-note" value={note} onChange={(e) => setNote(e.target.value)} />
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

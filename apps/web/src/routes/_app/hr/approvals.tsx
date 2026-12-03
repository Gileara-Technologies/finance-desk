import { APPROVAL_KIND_LABEL, type HrApproval } from "@finance-desk/contracts";
import { pageLink } from "@/lib/platform";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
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
import { day, useHrApprovals } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/approvals")({ component: Approvals });

const STATUS = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], declined: ["Declined", "danger"], withdrawn: ["Withdrawn", "neutral"] } as const;

/** Pay changes, vacancies and offers waiting for this person, the ones they asked for, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useHrApprovals();
  const [declining, setDeclining] = useState<HrApproval | null>(null);
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ["hr"] });
    setDeclining(null);
  };
  const decide = useMutation({ mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) => api("POST /api/hr/approvals/:id/decide", { params: { id }, body: { decision, note } }), onSuccess: done });
  const withdraw = useMutation({ mutationFn: (id: string) => api("POST /api/hr/approvals/:id/withdraw", { params: { id } }), onSuccess: done });
  const failed = (!declining && decide.error) || withdraw.error;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">HR approvals</h1>
      <p className="mt-1 text-sm text-muted">Pay changes, vacancies and offers, each decided through its own approval chain. Leave has its own page.</p>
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
          <Section title="You asked for" items={data.mine} empty="Nothing you asked for is open.">
            {(a) =>
              a.can.withdraw ? (
                <Button variant="secondary" size="sm" disabled={withdraw.isPending} onClick={() => confirm(`Withdraw “${a.title}”? The people on the chain are no longer asked.`) && withdraw.mutate(a.id)}>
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

function Section({ title, items, empty, count, children }: { title: string; items: HrApproval[]; empty: string; count?: boolean; children?: (a: HrApproval) => ReactNode }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {count && <Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge>}
      </CardHeader>
      {items.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty}</p>}
      <ul>
        {items.map((a) => (
          <ApprovalRow key={a.id} approval={a} actions={children?.(a)} />
        ))}
      </ul>
    </Card>
  );
}

export function ApprovalRow({ approval: a, actions }: { approval: HrApproval; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 last:border-0">
      <div className="min-w-0 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{a.link ? <a href={pageLink(`next${a.link}`)} className="hover:underline">{a.title}</a> : a.title}</span>
          <Badge>{APPROVAL_KIND_LABEL[a.kind]}</Badge>
          <Badge tone={STATUS[a.status][1]}>{STATUS[a.status][0]}</Badge>
        </p>
        <p className="mt-1 text-muted">
          {a.entityName} · asked by {a.requestedBy} on {day(a.createdAt)} · {a.chainTitle}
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
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}

function Decline({ approval, busy, error, onClose, onDecline }: { approval: HrApproval; busy: boolean; error?: string; onClose: () => void; onDecline: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Decline" description={`${approval.title}. The person who asked sees your reason.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="ha-note">
          <Input id="ha-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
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

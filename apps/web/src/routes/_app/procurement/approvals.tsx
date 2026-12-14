import { PROC_APPROVAL_KIND_LABEL, type ProcApproval } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Stamp, Undo2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { day, useProcApprovals } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/approvals")({ component: Approvals });

const STATUS = {
  pending: ["Waiting", "warn"],
  approved: ["Approved", "ok"],
  declined: ["Declined", "danger"],
  withdrawn: ["Withdrawn", "neutral"],
} as const;

/** Requisitions and awards waiting for this person, the ones they raised, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useProcApprovals();
  const [declining, setDeclining] = useState<ProcApproval | null>(null);
  const [withdrawing, setWithdrawing] = useState<ProcApproval | null>(null);
  const qc = useQueryClient();

  const done = () => {
    qc.invalidateQueries({ queryKey: ["proc"] });
    setDeclining(null);
    setWithdrawing(null);
  };

  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) =>
      api("POST /api/procurement/approvals/:id/decide", { params: { id }, body: { decision, note } }),
    onSuccess: done,
  });

  const withdraw = useMutation({
    mutationFn: (id: string) => api("POST /api/procurement/approvals/:id/withdraw", { params: { id } }),
    onSuccess: done,
  });

  const failed = (!declining && decide.error) || (!withdrawing && withdraw.error);

  return (
    <PageShell>
      <PageHeader
        title="Procurement approvals"
        subtitle="Requisitions and contract awards, each decided through its chain by value. Chains are kept on the Organisation page."
        icon={<Stamp />}
      />
      <PageBody flush>
        {failed && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {failed.message}
          </p>
        )}
        {isLoading && <TableSkeleton rows={4} />}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {error.message}
          </p>
        )}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Waiting for you" value={data.waiting.length} tone={data.waiting.length ? "warn" : "ok"} />
              <MetricTile label="You raised" value={data.mine.length} />
              <MetricTile label="Decided lately" value={data.recent.length} />
            </StatStrip>

            <ApprovalSection title="Waiting for you" items={data.waiting} empty="Nothing is waiting for you." count>
              {(a) => (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setDeclining(a)}>
                    <X className="h-3.5 w-3.5" aria-hidden="true" /> Decline
                  </Button>
                  <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, decision: "approve" })}>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                  </Button>
                </>
              )}
            </ApprovalSection>

            <ApprovalSection title="You raised" items={data.mine} empty="Nothing you raised is on a chain.">
              {(a) =>
                a.can.withdraw ? (
                  <Button variant="secondary" size="sm" disabled={withdraw.isPending} onClick={() => setWithdrawing(a)}>
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Withdraw
                  </Button>
                ) : null
              }
            </ApprovalSection>

            <ApprovalSection title="Decided lately" items={data.recent} empty="None yet." />
          </>
        )}

        {declining && (
          <DeclineDialog
            approval={declining}
            busy={decide.isPending}
            error={decide.error?.message}
            onClose={() => setDeclining(null)}
            onDecline={(note) => decide.mutate({ id: declining.id, decision: "decline", note })}
          />
        )}

        <Dialog
          open={Boolean(withdrawing)}
          onOpenChange={(open) => !open && setWithdrawing(null)}
          size="sm"
          title="Withdraw approval request?"
          description={withdrawing ? `“${withdrawing.title}” will be removed from its approval chain.` : undefined}
          footer={
            <>
              <Button variant="ghost" onClick={() => setWithdrawing(null)} disabled={withdraw.isPending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={withdraw.isPending}
                onClick={() => withdrawing && withdraw.mutate(withdrawing.id)}
              >
                Withdraw
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-sm text-muted">
            <p>You can re-submit this record later if needed.</p>
            {withdraw.error && (
              <p role="alert" className="text-danger">
                {withdraw.error.message}
              </p>
            )}
          </div>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

function ApprovalSection({
  title,
  items,
  empty,
  count,
  children,
}: {
  title: string;
  items: ProcApproval[];
  empty: string;
  count?: boolean;
  children?: (a: ProcApproval) => ReactNode;
}) {
  return (
    <FlatSection
      title={title}
      badge={count ? <Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge> : <Badge>{items.length}</Badge>}
    >
      {items.length === 0 ? (
        <div className="py-4">
          <EmptyState compact icon={<Stamp />} title={empty} />
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 py-3.5 transition-colors hover:bg-surface-2/30">
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  {a.kind === "requisition" ? (
                    <Link to="/procurement/requisitions/$id" params={{ id: a.recordId }} className="font-medium text-text hover:underline">
                      {a.title}
                    </Link>
                  ) : (
                    <Link to="/procurement/sourcing/$id" params={{ id: a.recordId }} className="font-medium text-text hover:underline">
                      {a.title}
                    </Link>
                  )}
                  <Badge>{PROC_APPROVAL_KIND_LABEL[a.kind]}</Badge>
                  <Badge tone={STATUS[a.status][1]}>{STATUS[a.status][0]}</Badge>
                </p>
                <p className="mt-1 text-xs text-muted">
                  {a.entityName} · raised by {a.requestedByName} on {day(a.createdAt)} · {a.chainTitle}
                </p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                  {a.details.map((d) => (
                    <div key={d.label} className="contents">
                      <dt className="text-muted">{d.label}</dt>
                      <dd className="tabular-nums text-text">{d.value}</dd>
                    </div>
                  ))}
                </dl>
                <ChainSteps steps={a.steps} step={a.status === "pending" ? a.step : null} />
                {a.decisionNote && <p className="mt-1.5 text-xs text-muted">“{a.decisionNote}”</p>}
              </div>
              {children && <div className="flex flex-wrap items-center gap-2">{children(a)}</div>}
            </li>
          ))}
        </ul>
      )}
    </FlatSection>
  );
}

function DeclineDialog({
  approval,
  busy,
  error,
  onClose,
  onDecline,
}: {
  approval: ProcApproval;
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
      size="sm"
      title="Decline approval"
      description={`${approval.title}. The person who raised it sees your reason.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="pa-decline-form" variant="danger" loading={busy} disabled={!note.trim()}>
            Decline
          </Button>
        </>
      }
    >
      <form
        id="pa-decline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="pa-note">
          <Input id="pa-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="State why this is declined" />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

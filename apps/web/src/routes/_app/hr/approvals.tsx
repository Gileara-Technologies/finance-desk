import { APPROVAL_KIND_LABEL, type HrApproval } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Undo2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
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
import { day, useHrApprovals } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/approvals")({ component: Approvals });

const STATUS = {
  pending: ["Waiting", "warn"],
  approved: ["Approved", "ok"],
  declined: ["Declined", "danger"],
  withdrawn: ["Withdrawn", "neutral"],
} as const;

/** Pay changes, vacancies and offers waiting for this person, the ones they asked for, and what they decided lately. */
function Approvals() {
  const { data, isLoading, error } = useHrApprovals();
  const [declining, setDeclining] = useState<HrApproval | null>(null);
  const [withdrawing, setWithdrawing] = useState<HrApproval | null>(null);
  const qc = useQueryClient();

  const done = () => {
    qc.invalidateQueries({ queryKey: ["hr"] });
    setDeclining(null);
    setWithdrawing(null);
  };

  const decide = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "decline"; note?: string }) =>
      api("POST /api/hr/approvals/:id/decide", { params: { id }, body: { decision, note } }),
    onSuccess: done,
  });

  const withdraw = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/approvals/:id/withdraw", { params: { id } }),
    onSuccess: done,
  });

  const failed = (!declining && decide.error) || (!withdrawing && withdraw.error);

  return (
    <PageShell>
      <PageHeader
        title="HR approvals"
        subtitle="Pay changes, vacancies and offers, each decided through its own approval chain. Leave has its own page."
        badge={data?.waiting.length ? <Badge tone="warn">{data.waiting.length} waiting</Badge> : undefined}
      />
      <PageBody flush>
        {failed && <p className="text-sm text-danger">{failed.message}</p>}
        {isLoading && (
          <div className="space-y-6">
            <StatStripSkeleton cols={3} />
            <TableSkeleton rows={4} />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile
                label="Waiting for you"
                value={data.waiting.length}
                tone={data.waiting.length ? "warn" : "ok"}
              />
              <MetricTile label="You asked for" value={data.mine.length} tone="default" />
              <MetricTile label="Decided lately" value={data.recent.length} tone="default" />
            </StatStrip>

            <Section title="Waiting for you" items={data.waiting} empty="Nothing is waiting for you." count>
              {(a) => (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setDeclining(a)}>
                    <X className="h-3.5 w-3.5" /> Decline
                  </Button>
                  <Button
                    size="sm"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: a.id, decision: "approve" })}
                  >
                    <Check className="h-3.5 w-3.5" /> Approve
                  </Button>
                </>
              )}
            </Section>

            <Section title="You asked for" items={data.mine} empty="Nothing you asked for is open.">
              {(a) =>
                a.can.withdraw ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={withdraw.isPending}
                    onClick={() => setWithdrawing(a)}
                  >
                    <Undo2 className="h-3.5 w-3.5" /> Withdraw
                  </Button>
                ) : null
              }
            </Section>

            <Section title="Decided lately" items={data.recent} empty="None yet." />
          </>
        )}

        {declining && (
          <Decline
            approval={declining}
            busy={decide.isPending}
            error={decide.error?.message}
            onClose={() => setDeclining(null)}
            onDecline={(note) => decide.mutate({ id: declining.id, decision: "decline", note })}
          />
        )}

        <Dialog
          open={Boolean(withdrawing)}
          onOpenChange={(o) => !o && setWithdrawing(null)}
          title="Withdraw request"
          description={
            withdrawing
              ? `Withdraw “${withdrawing.title}”? The people on the chain are no longer asked.`
              : undefined
          }
          size="sm"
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
          {withdraw.error && <p className="text-sm text-danger">{withdraw.error.message}</p>}
          <p className="text-sm text-muted">This removes the request from every remaining approver&apos;s queue.</p>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

function Section({
  title,
  items,
  empty,
  count,
  children,
}: {
  title: string;
  items: HrApproval[];
  empty: string;
  count?: boolean;
  children?: (a: HrApproval) => ReactNode;
}) {
  return (
    <FlatSection
      title={title}
      badge={count ? <Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge> : undefined}
    >
      {items.length === 0 ? (
        <div className="py-6">
          <EmptyState compact title={empty} />
        </div>
      ) : (
        <ul>
          {items.map((a) => (
            <ApprovalRow key={a.id} approval={a} actions={children?.(a)} />
          ))}
        </ul>
      )}
    </FlatSection>
  );
}

export function ApprovalRow({ approval: a, actions }: { approval: HrApproval; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 border-b border-border py-3.5 last:border-0">
      <div className="min-w-0 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">
            {a.link ? (
              <Link to={a.link as "/hr"} className="hover:underline">
                {a.title}
              </Link>
            ) : (
              a.title
            )}
          </span>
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

function Decline({
  approval,
  busy,
  error,
  onClose,
  onDecline,
}: {
  approval: HrApproval;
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
      title="Decline"
      description={`${approval.title}. The person who asked sees your reason.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="decline-hr-approval-form" variant="danger" loading={busy} disabled={!note.trim()}>
            Decline
          </Button>
        </>
      }
    >
      <form
        id="decline-hr-approval-form"
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(note);
        }}
        className="grid gap-4"
      >
        <Field label="Reason" htmlFor="ha-note">
          <Input id="ha-note" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
      </form>
    </Dialog>
  );
}

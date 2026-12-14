import {
  DIRECT_GROUND_LABEL,
  EVENT_STATUS_LABEL,
  PROC_CATEGORY_LABEL,
  PROC_METHOD_LABEL,
  REQUISITION_STATUS_LABEL,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, AlertTriangle, ArrowLeft, ClipboardList, Gavel, MoreHorizontal, Pencil, Send, X } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { ChainSteps } from "@/components/hr/LeaveParts";
import {
  ActionMenu,
  type ActionMenuItem,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { RequisitionForm } from "@/components/procurement/RequisitionForm";
import { SourcingForm } from "@/components/procurement/SourcingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { STATUS_TONE, cedis, day, useRequisition } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/requisitions/$id")({ component: RequisitionPage });

type ReqLineRow = {
  idx: number;
  description: string;
  qty: string;
  unitPrice: string;
  total: string;
};

function RequisitionPage() {
  const { id } = Route.useParams();
  const { data: r, isLoading, error } = useRequisition(id);
  const [editing, setEditing] = useState(false);
  const [sourcing, setSourcing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const act = useMutation({
    mutationFn: (what: "submit" | "cancel") =>
      what === "submit"
        ? api("POST /api/procurement/requisitions/:id/submit", { params: { id } })
        : api("POST /api/procurement/requisitions/:id/cancel", { params: { id } }),
    onSuccess: () => {
      setConfirmCancel(false);
      qc.invalidateQueries({ queryKey: ["proc"] });
    },
  });

  const lineRows: ReqLineRow[] = useMemo(
    () => (r?.lines ?? []).map((l, idx) => ({ idx, ...l })),
    [r?.lines],
  );

  const lineColumns: DataGridColumn<ReqLineRow>[] = useMemo(
    () => [
      {
        key: "description",
        header: "Item",
        minWidth: 220,
        render: (l) => <span className="text-text">{l.description}</span>,
      },
      {
        key: "qty",
        header: "Qty",
        align: "right",
        width: 90,
        render: (l) => <span className="whitespace-nowrap tabular-nums text-muted">{l.qty}</span>,
      },
      {
        key: "unitPrice",
        header: "Unit price",
        align: "right",
        width: 130,
        render: (l) => <span className="whitespace-nowrap tabular-nums text-muted">{cedis(l.unitPrice)}</span>,
      },
      {
        key: "total",
        header: "Total",
        align: "right",
        width: 140,
        render: (l) => <span className="whitespace-nowrap font-medium tabular-nums">{cedis(l.total)}</span>,
      },
    ],
    [],
  );

  if (isLoading) {
    return (
      <PageShell>
        <PageHeader title="Requisition" icon={<ClipboardList />} />
        <PageBody flush>
          <StatStripSkeleton cols={4} />
          <TableSkeleton rows={4} />
        </PageBody>
      </PageShell>
    );
  }

  if (error || !r) {
    return (
      <PageShell>
        <PageHeader
          title="Requisition"
          icon={<ClipboardList />}
          actions={
            <Link to="/procurement/requisitions">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" /> Requisitions
              </Button>
            </Link>
          }
        />
        <PageBody flush>
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error?.message ?? "Requisition not found."}</span>
          </div>
        </PageBody>
      </PageShell>
    );
  }

  const secondaryItems: ActionMenuItem[] = [];
  if (r.can.edit) {
    secondaryItems.push({
      label: "Change requisition",
      description: "Update title, items, or procurement method",
      icon: <Pencil />,
      onSelect: () => setEditing(true),
    });
  }
  if (r.can.source && r.can.submit) {
    secondaryItems.push({
      label: "Start sourcing",
      description: "Create a draft RFQ, tender, or call-off",
      icon: <Gavel />,
      onSelect: () => setSourcing(true),
    });
  }
  if (r.can.cancel) {
    secondaryItems.push({
      label: "Cancel requisition",
      description: "Withdraw this requisition permanently",
      icon: <X />,
      danger: true,
      onSelect: () => setConfirmCancel(true),
    });
  }

  return (
    <PageShell>
      <PageHeader
        title={r.title}
        icon={<ClipboardList />}
        badge={<Badge tone={STATUS_TONE[r.status]}>{REQUISITION_STATUS_LABEL[r.status]}</Badge>}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {r.number && <span className="font-mono">{r.number} ·</span>}
            {r.entityName} · raised by {r.requestedByName} on {day(r.createdAt)}
          </span>
        }
        actions={
          <>
            <Link to="/procurement/requisitions">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" /> Requisitions
              </Button>
            </Link>
            {secondaryItems.length === 1 && !secondaryItems[0].danger ? (
              <Button size="sm" variant="secondary" onClick={secondaryItems[0].onSelect}>
                {r.can.edit ? <Pencil className="h-3.5 w-3.5" /> : <Gavel className="h-3.5 w-3.5" />}
                {r.can.edit ? "Change" : "Start sourcing"}
              </Button>
            ) : secondaryItems.length > 0 ? (
              <ActionMenu label="More" size="sm" icon={<MoreHorizontal className="h-3.5 w-3.5" />} items={secondaryItems} />
            ) : null}
            {r.can.submit ? (
              <Button size="sm" loading={act.isPending} onClick={() => act.mutate("submit")}>
                <Send className="h-3.5 w-3.5" /> Send for approval
              </Button>
            ) : r.can.source ? (
              <Button size="sm" onClick={() => setSourcing(true)}>
                <Gavel className="h-3.5 w-3.5" /> Start sourcing
              </Button>
            ) : null}
          </>
        }
      />
      <PageBody flush>
        {act.error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{act.error.message}</span>
          </div>
        )}
        {r.splitWarning && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{r.splitWarning}</span>
          </div>
        )}

        <StatStrip cols={4}>
          <MetricTile
            label="Estimated value"
            value={cedis(r.estimate)}
            hint={`${r.band} band`}
            tone="accent"
          />
          <MetricTile
            label="Method"
            value={PROC_METHOD_LABEL[r.method]}
            hint={
              r.method !== r.suggestedMethod
                ? `Policy suggests ${PROC_METHOD_LABEL[r.suggestedMethod].toLowerCase()}`
                : "Matches policy"
            }
          />
          <MetricTile label="Category" value={PROC_CATEGORY_LABEL[r.category]} />
          <MetricTile
            label="Needed by"
            value={r.neededBy ? day(r.neededBy) : "Not set"}
            hint={r.costCentre ? `Cost centre ${r.costCentre}` : undefined}
          />
        </StatStrip>

        <SplitCanvas
          rail={
            <InspectorRail>
              <InspectorSection title="Context">
                <dl className="grid gap-3 text-xs">
                  {r.number && <Item label="Number" value={r.number} mono />}
                  <Item label="Company / unit" value={r.entityName} />
                  <Item label="Requested by" value={r.requestedByName} />
                  <Item label="Raised on" value={day(r.createdAt)} />
                  {r.costCentre && <Item label="Cost centre" value={r.costCentre} mono />}
                  {r.directGround && <Item label="Direct ground" value={DIRECT_GROUND_LABEL[r.directGround]} />}
                </dl>
              </InspectorSection>

              {r.flow && (
                <InspectorSection title="Approval">
                  <p className="mb-2.5 text-xs text-muted">{r.flow.chainTitle}</p>
                  <div className="text-sm">
                    <ChainSteps steps={r.flow.steps} step={r.flow.status === "pending" ? r.flow.step : null} />
                    {r.flow.decisionNote && <p className="mt-2.5 text-xs text-muted">“{r.flow.decisionNote}”</p>}
                  </div>
                </InspectorSection>
              )}
            </InspectorRail>
          }
        >
          <FlatSection title="Justification" padded>
            <p className="whitespace-pre-line text-sm leading-relaxed text-text">{r.justification}</p>
            {r.directEvidence && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="text-xs font-medium text-muted">Direct procurement evidence</p>
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-text">{r.directEvidence}</p>
              </div>
            )}
          </FlatSection>

          <FlatSection title="Line items" badge={<Badge>{r.lines.length}</Badge>}>
            <DataGrid
              flush
              id="proc-req-lines"
              columns={lineColumns}
              rows={lineRows}
              rowKey={(l) => String(l.idx)}
            />
          </FlatSection>

          {r.events.length > 0 && (
            <FlatSection title="Sourcing events" badge={<Badge>{r.events.length}</Badge>}>
              <ul className="divide-y divide-border text-sm">
                {r.events.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2.5">
                    <Link
                      to="/procurement/sourcing/$id"
                      params={{ id: e.id }}
                      className="font-mono text-sm font-medium text-accent hover:underline"
                    >
                      {e.number}
                    </Link>
                    <Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>
                  </li>
                ))}
              </ul>
            </FlatSection>
          )}
        </SplitCanvas>

        {editing && (
          <Dialog
            open
            onOpenChange={(o) => !o && setEditing(false)}
            title="Change the requisition"
            size="lg"
            footer={
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Close
              </Button>
            }
          >
            <RequisitionForm existing={r} onSaved={() => setEditing(false)} />
          </Dialog>
        )}

        {sourcing && (
          <Dialog
            open
            onOpenChange={(o) => !o && setSourcing(false)}
            title={`Source ${r.number}`}
            description="A draft first: open it once the invitations and panel are right."
            size="lg"
            footer={
              <Button variant="ghost" onClick={() => setSourcing(false)}>
                Close
              </Button>
            }
          >
            <SourcingForm
              requisition={r}
              onSaved={(e) => void navigate({ to: "/procurement/sourcing/$id", params: { id: e.id } })}
            />
          </Dialog>
        )}

        <Dialog
          open={confirmCancel}
          onOpenChange={setConfirmCancel}
          title="Cancel this requisition?"
          description="This withdraws the requisition and stops any pending approval. You cannot undo this action."
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmCancel(false)} disabled={act.isPending}>
                Keep requisition
              </Button>
              <Button variant="danger" loading={act.isPending} onClick={() => act.mutate("cancel")}>
                Cancel requisition
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {r.number ? <span className="font-mono text-text">{r.number}</span> : "This draft"} — <strong className="text-text">{r.title}</strong> ({cedis(r.estimate)}) will be marked as cancelled.
          </p>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className={mono ? "mt-0.5 font-mono text-text" : "mt-0.5 text-text"}>{value}</dd>
    </div>
  );
}

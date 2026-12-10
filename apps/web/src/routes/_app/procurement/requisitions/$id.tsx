import { DIRECT_GROUND_LABEL, EVENT_STATUS_LABEL, PROC_CATEGORY_LABEL, PROC_METHOD_LABEL, REQUISITION_STATUS_LABEL } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Gavel, Pencil, Send, X } from "lucide-react";
import { useState } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
import { RequisitionForm } from "@/components/procurement/RequisitionForm";
import { SourcingForm } from "@/components/procurement/SourcingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { STATUS_TONE, cedis, day, useRequisition } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/requisitions/$id")({ component: RequisitionPage });

function RequisitionPage() {
  const { id } = Route.useParams();
  const { data: r, isLoading, error } = useRequisition(id);
  const [editing, setEditing] = useState(false);
  const [sourcing, setSourcing] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const act = useMutation({
    mutationFn: (what: "submit" | "cancel") => (what === "submit" ? api("POST /api/procurement/requisitions/:id/submit", { params: { id } }) : api("POST /api/procurement/requisitions/:id/cancel", { params: { id } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["proc"] }),
  });
  if (isLoading) return <p className="p-8 text-sm text-muted">Loading…</p>;
  if (error || !r) return <p className="p-8 text-sm text-danger">{error?.message}</p>;
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <p className="text-sm">
        <Link to="/procurement/requisitions" className="text-muted hover:underline">
          Requisitions
        </Link>
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{r.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            {r.number && <span className="font-mono">{r.number}</span>}
            <Badge tone={STATUS_TONE[r.status]}>{REQUISITION_STATUS_LABEL[r.status]}</Badge>
            {r.entityName} · raised by {r.requestedByName} on {day(r.createdAt)}
          </p>
        </div>
        <div className="cx-actions cx-panel flex flex-wrap gap-2">
          {r.can.edit && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" /> Change
            </Button>
          )}
          {r.can.submit && (
            <Button disabled={act.isPending} onClick={() => act.mutate("submit")}>
              <Send className="h-4 w-4" /> Send for approval
            </Button>
          )}
          {r.can.source && (
            <Button onClick={() => setSourcing(true)}>
              <Gavel className="h-4 w-4" /> Start sourcing
            </Button>
          )}
          {r.can.cancel && (
            <Button variant="secondary" disabled={act.isPending} onClick={() => confirm("Cancel this requisition?") && act.mutate("cancel")}>
              <X className="h-4 w-4" /> Cancel
            </Button>
          )}
        </div>
      </div>
      {act.error && <p className="mt-3 text-sm text-danger">{act.error.message}</p>}
      {r.splitWarning && (
        <p className="mt-4 flex items-start gap-2 rounded-md border border-danger/40 bg-danger-bg p-3 text-sm text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {r.splitWarning}
        </p>
      )}
      <Card className="mt-6">
        <dl className="grid gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2">
          <Item label="Category" value={PROC_CATEGORY_LABEL[r.category]} />
          <Item label="Estimated value" value={`${cedis(r.estimate)} (${r.band} band)`} />
          <Item label="Method" value={PROC_METHOD_LABEL[r.method] + (r.method !== r.suggestedMethod ? ` (the policy suggests ${PROC_METHOD_LABEL[r.suggestedMethod].toLowerCase()})` : "")} />
          <Item label="Needed by" value={r.neededBy ? day(r.neededBy) : "Not set"} />
          {r.costCentre && <Item label="Cost centre" value={r.costCentre} />}
          {r.directGround && <Item label="Ground" value={DIRECT_GROUND_LABEL[r.directGround]} />}
          <div className="sm:col-span-2">
            <dt className="text-muted">Why</dt>
            <dd className="whitespace-pre-line">{r.justification}</dd>
          </div>
          {r.directEvidence && (
            <div className="sm:col-span-2">
              <dt className="text-muted">Evidence</dt>
              <dd className="whitespace-pre-line">{r.directEvidence}</dd>
            </div>
          )}
        </dl>
        <div className="overflow-x-auto">
          <table className="w-full border-t border-border text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="px-5 py-2 font-normal">Item</th>
                <th className="px-3 py-2 text-right font-normal">Qty</th>
                <th className="px-3 py-2 text-right font-normal">Unit price</th>
                <th className="px-5 py-2 text-right font-normal">Total</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="px-5 py-2">{l.description}</td>
                  <td className="px-3 py-2 text-right">{l.qty}</td>
                  <td className="px-3 py-2 text-right">{cedis(l.unitPrice)}</td>
                  <td className="px-5 py-2 text-right">{cedis(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {r.flow && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Approval</CardTitle>
            <span className="text-sm text-muted">{r.flow.chainTitle}</span>
          </CardHeader>
          <div className="px-5 pb-4 text-sm">
            <ChainSteps steps={r.flow.steps} step={r.flow.status === "pending" ? r.flow.step : null} />
            {r.flow.decisionNote && <p className="mt-2 text-muted">“{r.flow.decisionNote}”</p>}
          </div>
        </Card>
      )}
      {r.events.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Sourcing</CardTitle>
          </CardHeader>
          <ul className="px-5 pb-4 text-sm">
            {r.events.map((e) => (
              <li key={e.id} className="flex items-center gap-2 py-1">
                <Link to="/procurement/sourcing/$id" params={{ id: e.id }} className="font-mono hover:underline">
                  {e.number}
                </Link>
                <Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(false)} title="Change the requisition">
          <RequisitionForm existing={r} onSaved={() => setEditing(false)} />
        </Dialog>
      )}
      {sourcing && (
        <Dialog open onOpenChange={(o) => !o && setSourcing(false)} title={`Source ${r.number}`} description="A draft first: open it once the invitations and panel are right.">
          <SourcingForm requisition={r} onSaved={(e) => navigate({ to: "/procurement/sourcing/$id", params: { id: e.id } })} />
        </Dialog>
      )}
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

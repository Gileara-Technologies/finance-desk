import { EVENT_STATUS_LABEL, PROC_METHOD_LABEL } from "@finance-desk/contracts";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { SourcingForm } from "@/components/procurement/SourcingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { STATUS_TONE, cedis, day, useEvents } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/sourcing/")({ component: Sourcing });

/** RFQs, tenders, RFPs, direct purchases and call-offs this person runs, sits on the panel for, or decides. */
function Sourcing() {
  const { data, isLoading, error } = useEvents();
  const [starting, setStarting] = useState(false);
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Sourcing</h1>
          <p className="mt-1 text-sm text-muted">Quotes, tenders, proposals, direct purchases and call-offs. Most start from an approved requisition.</p>
        </div>
        <div className="cx-actions">
          {data?.team && (
            <Button variant="secondary" onClick={() => setStarting(true)}>
              <Plus className="h-4 w-4" /> Start without a requisition
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Events</CardTitle>
            <span className="text-sm text-muted">{data.events.length}</span>
          </CardHeader>
          {data.events.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Nothing yet.</p>}
          <ul>
            {data.events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
                <div>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted">{e.number}</span>
                    <Link to="/procurement/sourcing/$id" params={{ id: e.id }} className="font-medium hover:underline">
                      {e.title}
                    </Link>
                    <Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>
                    {e.me.onPanel && <Badge>On the panel</Badge>}
                  </p>
                  <p className="mt-1 text-muted">
                    {e.entityName} · {PROC_METHOD_LABEL[e.method]}
                    {e.closesOn && ` · closes ${day(e.closesOn)}`}
                    {e.requisitionNumber && ` · ${e.requisitionNumber}`}
                  </p>
                </div>
                <span className="font-medium">{e.recommendation ? cedis(e.recommendation.amount) : e.estimate ? `est. ${cedis(e.estimate)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {starting && (
        <Dialog open onOpenChange={(o) => !o && setStarting(false)} title="Start sourcing without a requisition" description="For a direct purchase or a call-off from a framework agreement that needs no requisition, or an event the team runs itself.">
          <SourcingForm onSaved={(e) => navigate({ to: "/procurement/sourcing/$id", params: { id: e.id } })} />
        </Dialog>
      )}
    </div>
  );
}

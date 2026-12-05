import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ClipboardList, FileSignature, Gavel, Plus, ShieldCheck, Stamp } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cedis, useProcHome } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/")({ component: ProcurementHome });

/** Centra Procurement's home: what is waiting for this person, and for the team the year's spend. */
function ProcurementHome() {
  const { data, isLoading, error } = useProcHome();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Centra Procurement</h1>
          <p className="mt-1 text-sm text-muted">Buying goods and services for the group: from the request, through quotes, tenders and proposals, to the order, under the group's procurement policy.</p>
        </div>
        <div className="cx-actions">
          <Link to="/procurement/requisitions/new">
            <Button>
              <Plus className="h-4 w-4" /> Raise a requisition
            </Button>
          </Link>
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile to="/procurement/requisitions" icon={<ClipboardList className="h-5 w-5" />} label="Your open requisitions" value={data.counts.myOpen} />
            <Tile to="/procurement/approvals" icon={<Stamp className="h-5 w-5" />} label="Waiting for your approval" value={data.counts.toApprove} tone={data.counts.toApprove ? "warn" : undefined} />
            {data.team && <Tile to="/procurement/requisitions" icon={<ClipboardList className="h-5 w-5" />} label="Approved, to source" value={data.counts.withProcurement} tone={data.counts.withProcurement ? "warn" : undefined} />}
            <Tile to="/procurement/sourcing" icon={<Gavel className="h-5 w-5" />} label="Open for bids" value={data.counts.openEvents} />
            <Tile to="/procurement/sourcing" icon={<Gavel className="h-5 w-5" />} label="In evaluation or award" value={data.counts.evaluating} />
            {data.team && <Tile to="/procurement/suppliers" icon={<ShieldCheck className="h-5 w-5" />} label="Suppliers to vet" value={data.counts.suppliersToVet} tone={data.counts.suppliersToVet ? "warn" : undefined} />}
            {data.team && <Tile to="/procurement/suppliers" icon={<AlertTriangle className="h-5 w-5" />} label="Clearances expiring" value={data.counts.expiring} tone={data.counts.expiring ? "warn" : undefined} />}
          </div>
          {data.team && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Awarded in {data.spend.year}</CardTitle>
              </CardHeader>
              <dl className="grid gap-4 px-5 pb-5 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted">Awarded</dt>
                  <dd className="text-lg font-semibold">{cedis(data.spend.awarded)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Direct / single source</dt>
                  <dd className="text-lg font-semibold">
                    {cedis(data.spend.direct)} <span className="text-sm font-normal text-muted">({data.spend.directShare}%)</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Saved against estimates (competed)</dt>
                  <dd className="text-lg font-semibold">{cedis(data.spend.savings)}</dd>
                </div>
              </dl>
            </Card>
          )}
          {data.alerts.length > 0 && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Needs attention</CardTitle>
              </CardHeader>
              <ul className="px-5 pb-4 text-sm">
                {data.alerts.map((a) => (
                  <li key={a.text} className="flex items-start gap-2 border-b border-border py-2 last:border-0">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                    <Link to={a.link as "/procurement"} className="hover:underline">
                      {a.text}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>How buying works here</CardTitle>
            </CardHeader>
            <ol className="grid gap-2 px-5 pb-5 text-sm text-muted">
              <li>
                <strong className="text-text">1. Raise a requisition.</strong> Say what is needed, why and roughly how much. Centra suggests the method from the value; your line manager approves it (and over GHS 50,000, Finance and the Company MD).
              </li>
              <li>
                <strong className="text-text">2. Procurement sources it.</strong> Quotes (RFQ), a tender (RFT), proposals (RFP), a direct purchase with its reason, or a call-off from a framework agreement.
              </li>
              <li>
                <strong className="text-text">3. The award is approved</strong> by value, through the approval chain, and the purchase order is raised. Finance pays from the order.
              </li>
            </ol>
            <p className="px-5 pb-5 text-sm">
              <Link to="/procurement/policy" className="inline-flex items-center gap-1 text-accent hover:underline">
                <FileSignature className="h-4 w-4" /> Read the procurement policy
              </Link>
            </p>
          </Card>
        </>
      )}
    </div>
  );
}

function Tile({ to, icon, label, value, tone }: { to: string; icon: ReactNode; label: string; value: number; tone?: "warn" }) {
  return (
    <Link to={to as "/procurement"} className="rounded-lg border border-border bg-surface p-4 hover:border-accent">
      <div className={`flex items-center gap-2 text-sm ${tone ? "text-warn" : "text-muted"}`}>
        {icon} {label}
      </div>
      <p className="mt-2 text-2xl font-semibold">{value}</p>
    </Link>
  );
}

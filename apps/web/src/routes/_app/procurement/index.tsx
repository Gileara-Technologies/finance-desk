import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertCircle, AlertTriangle, ClipboardList, FileSignature, Gavel, Plus, ShieldCheck, Stamp } from "lucide-react";
import { DonutChart, MiniBarChart } from "@/components/charts";
import {
  EmptyState,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { cedis, useProcHome } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/")({ component: ProcurementHome });

/** Centra Procurement's home: what is waiting for this person, and for the team the year's spend. */
function ProcurementHome() {
  const { data, isLoading, error } = useProcHome();
  return (
    <PageShell>
      <PageHeader
        title="Centra Procurement"
        icon={<ClipboardList />}
        actions={
          <Link to="/procurement/requisitions/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" /> Raise a requisition
            </Button>
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && (
          <>
            <StatStripSkeleton cols={4} />
            <TableSkeleton rows={4} />
          </>
        )}
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error.message}</span>
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile
                to="/procurement/requisitions"
                label="Your open requisitions"
                value={data.counts.myOpen}
                badge={<ClipboardList className="h-3.5 w-3.5 text-muted" />}
              />
              <MetricTile
                to="/procurement/approvals"
                label="Waiting for your approval"
                value={data.counts.toApprove}
                tone={data.counts.toApprove ? "warn" : "default"}
                badge={<Stamp className="h-3.5 w-3.5 text-muted" />}
              />
              <MetricTile
                to="/procurement/sourcing"
                label="Open for bids"
                value={data.counts.openEvents}
                badge={<Gavel className="h-3.5 w-3.5 text-muted" />}
              />
              <MetricTile
                to="/procurement/sourcing"
                label="In evaluation or award"
                value={data.counts.evaluating}
                badge={<Gavel className="h-3.5 w-3.5 text-muted" />}
              />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection title="How buying works here">
                    <ol className="space-y-2.5 text-xs leading-relaxed text-muted">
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
                    <p className="mt-3.5 border-t border-border pt-3 text-xs">
                      <Link to="/procurement/policy" className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline">
                        <FileSignature className="h-3.5 w-3.5" /> Read the procurement policy
                      </Link>
                    </p>
                  </InspectorSection>
                </InspectorRail>
              }
            >
              <FlatSection title="Procurement overview" padded>
                <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-border">
                  <DonutChart
                    title="Open requisitions & sourcing"
                    totalLabel="Active"
                    segments={[
                      { label: "Your open reqs", value: data.counts.myOpen, tone: "accent" },
                      { label: "Awaiting approval", value: data.counts.toApprove, tone: "warn" },
                      { label: "Open for bids", value: data.counts.openEvents, tone: "info" },
                      { label: "In evaluation", value: data.counts.evaluating, tone: "ok" },
                      ...(data.team
                        ? [{ label: "To source", value: data.counts.withProcurement, tone: "neutral" as const }]
                        : []),
                    ]}
                  />
                  <div className="md:pl-6">
                    {data.team ? (
                      <MiniBarChart
                        title={`Spend mix (${data.spend.year})`}
                        items={[
                          {
                            label: "Competed awards",
                            value: Math.max(0, (Number(data.spend.awarded) || 0) - (Number(data.spend.direct) || 0)),
                            formatted: cedis(
                              Math.max(0, (Number(data.spend.awarded) || 0) - (Number(data.spend.direct) || 0)),
                            ),
                            tone: "accent",
                          },
                          {
                            label: "Direct / single source",
                            value: Number(data.spend.direct) || 0,
                            formatted: cedis(data.spend.direct),
                            tone: data.spend.directShare > 20 ? "warn" : "neutral",
                          },
                          {
                            label: "Saved vs estimates",
                            value: Number(data.spend.savings) || 0,
                            formatted: cedis(data.spend.savings),
                            tone: "ok",
                          },
                        ]}
                      />
                    ) : (
                      <MiniBarChart
                        title="Pipeline summary"
                        items={[
                          { label: "Your open requisitions", value: data.counts.myOpen, tone: "accent" },
                          { label: "Waiting for approval", value: data.counts.toApprove, tone: "warn" },
                          { label: "Open for bids", value: data.counts.openEvents, tone: "neutral" },
                          { label: "In evaluation", value: data.counts.evaluating, tone: "ok" },
                        ]}
                      />
                    )}
                  </div>
                </div>
              </FlatSection>

              {data.team && (
                <FlatSection title="Procurement team queue">
                  <StatStrip cols={3} className="border-t-0">
                    <MetricTile
                      to="/procurement/requisitions"
                      label="Approved, to source"
                      value={data.counts.withProcurement}
                      tone={data.counts.withProcurement ? "warn" : "default"}
                      badge={<ClipboardList className="h-3.5 w-3.5 text-muted" />}
                    />
                    <MetricTile
                      to="/procurement/suppliers"
                      label="Suppliers to vet"
                      value={data.counts.suppliersToVet}
                      tone={data.counts.suppliersToVet ? "warn" : "default"}
                      badge={<ShieldCheck className="h-3.5 w-3.5 text-muted" />}
                    />
                    <MetricTile
                      to="/procurement/suppliers"
                      label="Clearances expiring"
                      value={data.counts.expiring}
                      tone={data.counts.expiring ? "warn" : "default"}
                      badge={<AlertTriangle className="h-3.5 w-3.5 text-muted" />}
                    />
                  </StatStrip>
                </FlatSection>
              )}

              {data.team && (
                <FlatSection title={`Awarded in ${data.spend.year}`}>
                  <StatStrip cols={3} className="border-t-0">
                    <MetricTile label="Awarded" value={cedis(data.spend.awarded)} tone="accent" />
                    <MetricTile
                      label="Direct / single source"
                      value={cedis(data.spend.direct)}
                      hint={`${data.spend.directShare}% of awarded spend`}
                      tone={data.spend.directShare > 20 ? "warn" : "default"}
                    />
                    <MetricTile
                      label="Saved against estimates"
                      value={cedis(data.spend.savings)}
                      hint="Competed awards"
                      tone="ok"
                    />
                  </StatStrip>
                </FlatSection>
              )}

              <FlatSection
                title="Needs attention"
                badge={data.alerts.length > 0 ? <Badge tone="warn">{data.alerts.length}</Badge> : undefined}
              >
                {data.alerts.length > 0 ? (
                  <ul className="divide-y divide-border text-sm">
                    {data.alerts.map((a) => (
                      <li key={a.text} className="flex items-start gap-2.5 py-2.5 transition-colors hover:bg-surface-2/50">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                        <Link to={a.link as "/procurement"} className="hover:underline">
                          {a.text}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="py-4">
                    <EmptyState
                      compact
                      icon={<ClipboardList />}
                      title="All clear"
                      description="Nothing is waiting for your attention right now."
                    />
                  </div>
                )}
              </FlatSection>
            </SplitCanvas>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

import { CONTRACT_TYPE_LABEL, DOCUMENT_CATEGORY_LABEL, RENEWAL_LABEL, TIER_LABEL, type HrDue } from "@finance-desk/contracts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, CalendarClock, FileCheck2, FileWarning, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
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
import { day, useDue } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/contracts")({ component: Due });

const when = (days: number) => (days === 0 ? "today" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} ago` : `in ${days} day${days === 1 ? "" : "s"}`);
const daysTo = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86_400_000);

/** For HR: contracts and probations ending, documents expiring, and documents people added that need checking. */
function Due() {
  const { data, isLoading, error } = useDue();
  const totalAttention = data
    ? data.contractsEnding.length + data.probationsEnding.length + data.documentsExpiring.length + data.documentsToVerify.length
    : 0;

  return (
    <PageShell>
      <PageHeader
        title="Due and expiring"
        actions={
          <Link
            to="/hr/documents"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
          >
            Contract documents
            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && (
          <EmptyState compact title="Loading HR reminders…" description="Checking contracts, probations, and expiring documents." />
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile
                label="Contracts ending"
                value={data.contractsEnding.length}
                hint="Next 60 days"
                tone={data.contractsEnding.length ? "warn" : "ok"}
              />
              <MetricTile
                label="Probations ending"
                value={data.probationsEnding.length}
                hint="Next 14 days"
                tone={data.probationsEnding.length ? "warn" : "ok"}
              />
              <MetricTile
                label="Docs expiring"
                value={data.documentsExpiring.length}
                hint="Expired or next 30d"
                tone={data.documentsExpiring.length ? "danger" : "ok"}
              />
              <MetricTile
                label="Docs to check"
                value={data.documentsToVerify.length}
                hint="Pending verification"
                tone={data.documentsToVerify.length ? "warn" : "ok"}
              />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection title="Summary">
                    <dl className="space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted">Items needing attention</dt>
                        <dd className="font-medium tabular-nums text-text">{totalAttention}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted">Daily digest</dt>
                        <dd className="text-text">Sent each morning</dd>
                      </div>
                    </dl>
                  </InspectorSection>
                  <InspectorSection title="Related HR pages">
                    <ul className="space-y-1.5 text-xs">
                      <li>
                        <Link to="/hr/documents" className="flex items-center justify-between rounded-md px-2 py-1.5 text-text transition-colors hover:bg-surface-2">
                          <span>Contracts &amp; signable documents</span>
                          <ArrowRight className="h-3.5 w-3.5 text-muted" />
                        </Link>
                      </li>
                      <li>
                        <Link to="/hr/contract-templates" className="flex items-center justify-between rounded-md px-2 py-1.5 text-text transition-colors hover:bg-surface-2">
                          <span>Contract templates</span>
                          <ArrowRight className="h-3.5 w-3.5 text-muted" />
                        </Link>
                      </li>
                      <li>
                        <Link to="/hr/lifecycle" className="flex items-center justify-between rounded-md px-2 py-1.5 text-text transition-colors hover:bg-surface-2">
                          <span>Onboarding and exits</span>
                          <ArrowRight className="h-3.5 w-3.5 text-muted" />
                        </Link>
                      </li>
                    </ul>
                  </InspectorSection>
                </InspectorRail>
              }
            >
              <Section
                title="Contracts ending in the next 60 days"
                icon={<CalendarClock className="h-3.5 w-3.5" />}
                items={data.contractsEnding}
                empty="No contract ends in the next 60 days."
              >
                {(c) => (
                  <Line key={c.id} who={c}>
                    {CONTRACT_TYPE_LABEL[c.type]} {c.reference && <span className="font-mono text-xs">{c.reference}</span>} · ends {day(c.endsOn)} ({when(c.daysLeft ?? 0)})
                    <Badge tone={c.renewal === "undecided" ? "warn" : "neutral"} className="ml-2">
                      {RENEWAL_LABEL[c.renewal]}
                    </Badge>
                  </Line>
                )}
              </Section>

              <Section
                title="Probations ending"
                icon={<ShieldAlert className="h-3.5 w-3.5" />}
                items={data.probationsEnding}
                empty="No probation is due to end in the next two weeks."
              >
                {(c) => (
                  <Line key={c.id} who={c}>
                    Probation of {c.probationMonths} month{c.probationMonths === 1 ? "" : "s"} {daysTo(c.probationEndsOn!) < 0 ? "ended" : "ends"} {day(c.probationEndsOn)} ({when(daysTo(c.probationEndsOn!))}) · not confirmed
                  </Line>
                )}
              </Section>

              <Section
                title="Documents expiring or expired"
                icon={<FileWarning className="h-3.5 w-3.5" />}
                items={data.documentsExpiring}
                empty="No document expires in the next 30 days."
              >
                {(d) => (
                  <Line key={d.id} who={d}>
                    {d.title} ({DOCUMENT_CATEGORY_LABEL[d.category].toLowerCase()}) · {d.state === "expired" ? "expired" : "expires"} {day(d.expiresOn)}
                    <Badge tone={d.state === "expired" ? "danger" : "warn"} className="ml-2">
                      {d.state === "expired" ? "Expired" : "Expiring"}
                    </Badge>
                  </Line>
                )}
              </Section>

              <Section
                title="Documents to check"
                icon={<FileCheck2 className="h-3.5 w-3.5" />}
                items={data.documentsToVerify}
                empty="Nothing waiting to be checked."
              >
                {(d) => (
                  <Line key={d.id} who={d}>
                    {d.title} ({DOCUMENT_CATEGORY_LABEL[d.category].toLowerCase()}, {TIER_LABEL[d.tier].toLowerCase()}) · added {day(d.uploadedAt)}
                  </Line>
                )}
              </Section>
            </SplitCanvas>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

type Who = HrDue["contractsEnding"][number] | HrDue["documentsToVerify"][number];

function Section<T extends Who>({
  title,
  icon,
  items,
  empty,
  children,
}: {
  title: string;
  icon?: ReactNode;
  items: T[];
  empty: string;
  children: (item: T) => ReactNode;
}) {
  return (
    <FlatSection title={title} icon={icon} badge={<Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge>}>
      {items.length === 0 ? (
        <div className="py-4">
          <EmptyState compact title={empty} />
        </div>
      ) : (
        <ul className="divide-y divide-border">{items.map(children)}</ul>
      )}
    </FlatSection>
  );
}

function Line({ who, children }: { who: Who; children: ReactNode }) {
  return (
    <li className="py-3 transition-colors hover:bg-surface-2/40">
      <p className="text-sm">
        <Link to="/hr/people/$id" params={{ id: who.employeeId }} className="font-medium text-text hover:text-accent hover:underline">
          {who.employeeName}
        </Link>{" "}
        <span className="text-muted">· {who.entityName}</span>
      </p>
      <p className="mt-0.5 text-sm text-muted">{children}</p>
    </li>
  );
}

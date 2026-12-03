import { CONTRACT_TYPE_LABEL, DOCUMENT_CATEGORY_LABEL, RENEWAL_LABEL, TIER_LABEL, type HrDue } from "@finance-desk/contracts";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { day, useDue } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/contracts")({ component: Due });

const when = (days: number) => (days === 0 ? "today" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} ago` : `in ${days} day${days === 1 ? "" : "s"}`);
const daysTo = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86_400_000);

/** For HR: contracts and probations ending, documents expiring, and documents people added that need checking. */
function Due() {
  const { data, isLoading, error } = useDue();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Contracts and documents</h1>
      <p className="mt-1 text-sm text-muted">What needs HR in the companies you keep records for. Centra also sends these as notices each morning.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Section title="Contracts ending in the next 60 days" items={data.contractsEnding} empty="No contract ends in the next 60 days.">
            {(c) => (
              <Line key={c.id} who={c}>
                {CONTRACT_TYPE_LABEL[c.type]} {c.reference && <span className="font-mono text-xs">{c.reference}</span>} · ends {day(c.endsOn)} ({when(c.daysLeft ?? 0)})
                <Badge tone={c.renewal === "undecided" ? "warn" : "neutral"} className="ml-2">
                  {RENEWAL_LABEL[c.renewal]}
                </Badge>
              </Line>
            )}
          </Section>
          <Section title="Probations ending" items={data.probationsEnding} empty="No probation is due to end in the next two weeks.">
            {(c) => (
              <Line key={c.id} who={c}>
                Probation of {c.probationMonths} month{c.probationMonths === 1 ? "" : "s"} {daysTo(c.probationEndsOn!) < 0 ? "ended" : "ends"} {day(c.probationEndsOn)} ({when(daysTo(c.probationEndsOn!))}) · not confirmed
              </Line>
            )}
          </Section>
          <Section title="Documents expiring or expired" items={data.documentsExpiring} empty="No document expires in the next 30 days.">
            {(d) => (
              <Line key={d.id} who={d}>
                {d.title} ({DOCUMENT_CATEGORY_LABEL[d.category].toLowerCase()}) · {d.state === "expired" ? "expired" : "expires"} {day(d.expiresOn)}
                <Badge tone={d.state === "expired" ? "danger" : "warn"} className="ml-2">
                  {d.state === "expired" ? "Expired" : "Expiring"}
                </Badge>
              </Line>
            )}
          </Section>
          <Section title="Documents to check" items={data.documentsToVerify} empty="Nothing waiting to be checked.">
            {(d) => (
              <Line key={d.id} who={d}>
                {d.title} ({DOCUMENT_CATEGORY_LABEL[d.category].toLowerCase()}, {TIER_LABEL[d.tier].toLowerCase()}) · added {day(d.uploadedAt)}
              </Line>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

type Who = HrDue["contractsEnding"][number] | HrDue["documentsToVerify"][number];

function Section<T extends Who>({ title, items, empty, children }: { title: string; items: T[]; empty: string; children: (item: T) => ReactNode }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <Badge tone={items.length ? "warn" : "ok"}>{items.length}</Badge>
      </CardHeader>
      {items.length === 0 ? <p className="px-5 pb-4 text-sm text-muted">{empty}</p> : <ul>{items.map(children)}</ul>}
    </Card>
  );
}

function Line({ who, children }: { who: Who; children: ReactNode }) {
  return (
    <li className="border-b border-border px-5 py-3 last:border-0">
      <p className="text-sm">
        <Link to="/hr/people/$id" params={{ id: who.employeeId }} className="font-medium hover:underline">
          {who.employeeName}
        </Link>{" "}
        <span className="text-muted">· {who.entityName}</span>
      </p>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </li>
  );
}

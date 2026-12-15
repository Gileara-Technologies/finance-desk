import { SectionTabs } from "@/components/ui/section-tabs";
import type { Insights } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ChartFrame, ChartTable, MonthChart } from "@/components/charts/MonthChart";
import {
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorRow,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Select } from "@/components/ui/field";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, type Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/insights")({ component: InsightsPage });

type Scope = "all" | "unit";
const STEP_LABEL: Record<string, string> = {
  draft: "Drafts",
  returned: "Sent back",
  endorsement: "Endorsement",
  ops: "Operational review",
  verification: "Verification",
  authorisation: "Authorisation",
  payment: "Awaiting payment",
  paid: "Paid",
  reconciled: "Reconciled",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

const n = (v: string | number | undefined) => Number(v || 0);
/** Reporting from the register: invoiced, received and spent, what is owed and for how long, and where money goes. */
function InsightsPage() {
  const unit = useCurrentUnit();
  const thisYear = new Date().getFullYear();
  const [scope, setScope] = useState<Scope>("all");
  const [year, setYear] = useState(thisYear);
  const { data: d, isLoading, error } = useQuery({
    queryKey: ["insights", scope, scope === "unit" ? unit?.id : "", year],
    queryFn: () =>
      api("GET /api/insights", {
        query: { scope, unit: scope === "unit" ? unit?.id : undefined, year: String(year) },
        unit: unit?.id,
      }),
    enabled: Boolean(unit),
    placeholderData: keepPreviousData,
  });

  const k = d?.kpis ?? {};
  const scopes: [Scope, string][] = [
    ["all", "Everything I can see"],
    ...(unit ? ([["unit", `${unit.name} and below`]] as [Scope, string][]) : []),
  ];

  return (
    <PageShell>
      <PageHeader
        icon={<BarChart3 />}
        title="Insights"
        subtitle="Not a GRA filing."
        actions={
          <>
            <Select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-8 w-24 text-xs">
              {Array.from({ length: 5 }, (_, i) => thisYear - i).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
            {d && <ExportMenu d={d} groupWide={scope !== "unit"} unit={unit} />}
          </>
        }
        tabs={<SectionTabs label="Which units" items={scopes.map(([id, label]) => ({ id, label }))} value={scope} onChange={setScope} />}
      />

      <PageBody flush>
        {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(error as Error).message}</p>}
        {isLoading && (
          <div className="space-y-4 px-5 py-4 md:px-6">
            <StatStripSkeleton cols={3} />
            <TableSkeleton rows={5} />
          </div>
        )}

        {d && (
          <>
            <StatStrip aria-label="Key figures" cols={3}>
              <MetricTile
                label="Invoiced"
                value={cedis(k.invoiced ?? 0)}
                hint={`${k.invoiceCount ?? 0} invoices · ${cedis(k.revenue ?? 0)} before tax`}
                tone="accent"
              />
              <MetricTile
                label="Received"
                value={cedis(k.received ?? 0)}
                hint={`${k.collectionRate ?? 0}% of what was invoiced`}
                tone="ok"
              />
              <MetricTile
                label="Owed to us"
                value={cedis(k.outstanding ?? 0)}
                hint={n(k.overdue) ? `${cedis(k.overdue!)} of it overdue` : "Nothing overdue"}
                tone={n(k.overdue) ? "warn" : "default"}
              />
              <MetricTile label="Days to get paid" value={`${k.dso ?? 0} days`} hint="Average, from the last 90 days of invoicing" />
              <MetricTile label="Spent" value={cedis(k.spent ?? 0)} hint={`${cedis(k.committed ?? 0)} authorised, not yet paid`} />
              <MetricTile
                label="Net cash"
                value={cedis(k.netCash ?? 0)}
                tone={n(k.netCash) < 0 ? "warn" : "default"}
              />
            </StatStrip>

            <SplitCanvas
              rail={
                <InspectorRail className="lg:w-[300px]">
                  <InspectorSection title="Scope summary">
                    <InspectorRow label="Reporting year" value={d.year} />
                    <InspectorRow label="Scope" value={scope === "all" ? "All visible units" : unit?.name ?? "Unit"} />
                    <InspectorRow label="Units included" value={d.unitCount} />
                    <InspectorRow label="Collection rate" value={`${k.collectionRate ?? 0}%`} />
                    <InspectorRow label="Average DSO" value={`${k.dso ?? 0} days`} />
                  </InspectorSection>

                  <InspectorSection title="Tax & GRA summary">
                    <InspectorRow label="Tax charged" value={cedis(k.taxCollected ?? "0")} />
                    <InspectorRow label="Paid to GRA" value={cedis(k.taxRemitted ?? "0")} />
                    <InspectorRow
                      label="Still to pay"
                      value={
                        <span className={cn(n(d.taxToRemit) > 0 && "text-warn")}>
                          {cedis(d.taxToRemit)}
                        </span>
                      }
                    />
                  </InspectorSection>

                  <InspectorSection title="Expenditure pipeline">
                    {Object.keys(d.pipeline).length ? (
                      <div>
                        {Object.entries(d.pipeline).map(([status, count]) => (
                          <InspectorRow key={status} label={STEP_LABEL[status] || status} value={count} />
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">No expenditure requests this year.</p>
                    )}
                  </InspectorSection>
                </InspectorRail>
              }
            >
              {/* Padded chart canvas: only charts use subtle bordered frames */}
              <div className="space-y-5 border-b border-border p-5 md:p-6">
                <MonthChart monthly={d.monthly} />

                <div className="grid gap-5 xl:grid-cols-2">
                  <ChartFrame title="Who owes what, and for how long">
                    {n(k.outstanding) ? (
                      <HBars
                        rows={[
                          { label: "Not yet due", value: d.ageing.current },
                          { label: "1–30 days late", value: d.ageing.d30 },
                          { label: "31–60 days late", value: d.ageing.d60 },
                          { label: "61–90 days late", value: d.ageing.d90 },
                          { label: "Over 90 days late", value: d.ageing.older },
                        ]}
                        shades={["#84b9f3", "#519ced", "#257de0", "#1b64be", "#1757ac"]}
                      />
                    ) : (
                      <Empty>No unpaid invoices. Everything issued has been received.</Empty>
                    )}
                  </ChartFrame>

                  <ChartFrame title="Where the money went">
                    {d.spendByType.length ? (
                      <HBars rows={d.spendByType.map((t) => ({ label: `${t.label} (${t.requests})`, value: t.amount }))} />
                    ) : (
                      <Empty>No expenditure paid this year yet.</Empty>
                    )}
                  </ChartFrame>
                </div>
              </div>

              <FlatSection title="Largest balances">
                {d.debtors.length ? (
                  <ChartTable
                    headers={["Client", "Invoices", "Oldest", "Owed"]}
                    numeric={[1, 3]}
                    rows={d.debtors.map((x) => [
                      x.client,
                      x.invoices,
                      x.oldestDays > 0 ? `${x.oldestDays} days late` : "Not yet due",
                      cedis(x.balance),
                    ])}
                  />
                ) : (
                  <div className="px-5 py-5 md:px-6">
                    <Empty>No one owes anything.</Empty>
                  </div>
                )}
              </FlatSection>

              <FlatSection title="Overdue invoices">
                {d.overdue.length ? (
                  <ChartTable
                    headers={["Invoice", "Client", "Unit", "Was due", "Late by", "Owed"]}
                    numeric={[4, 5]}
                    rows={d.overdue.map((o) => [
                      o.number || "–",
                      o.client,
                      o.unitName,
                      o.dueDate,
                      `${o.daysLate} days`,
                      cedis(o.balance),
                    ])}
                  />
                ) : (
                  <div className="px-5 py-5 md:px-6">
                    <Empty>No invoice is overdue.</Empty>
                  </div>
                )}
              </FlatSection>

              <FlatSection title="By unit">
                {d.byUnit.length ? (
                  <ChartTable
                    headers={["Unit", "Invoiced", "Received", "Spent", "Net"]}
                    numeric={[1, 2, 3, 4]}
                    rows={d.byUnit.map((u) => [
                      `${u.name} (${u.prefix})`,
                      cedis(u.invoiced),
                      cedis(u.received),
                      cedis(u.spent),
                      cedis(n(u.received) - n(u.spent)),
                    ])}
                  />
                ) : (
                  <div className="px-5 py-5 md:px-6">
                    <Empty>No unit has figures for this year yet.</Empty>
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

const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact title={children} />;

/** Labelled horizontal bars; every bar has its figure written beside it. */
function HBars({ rows, shades }: { rows: { label: string; value: string | number; text?: string }[]; shades?: string[] }) {
  const max = Math.max(1, ...rows.map((r) => n(r.value)));
  return (
    <ul className="grid gap-3">
      {rows.map((r, i) => (
        <li key={r.label} className="text-[13px]">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-muted">{r.label}</span>
            <strong className="whitespace-nowrap font-medium tabular-nums text-text">{r.text ?? cedis(r.value)}</strong>
          </span>
          <span className="mt-1 block h-2 rounded-r bg-surface-2">
            <span
              className="block h-2 rounded-r"
              style={{
                width: n(r.value) ? `${Math.max(1, (n(r.value) / max) * 100)}%` : 0,
                background: shades?.[i] ?? "var(--color-series-1)",
              }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Export: one CSV per table on the page, for the scope and year shown. */
function ExportMenu({ d, groupWide, unit }: { d: Insights; groupWide: boolean; unit: ReturnType<typeof useCurrentUnit> }) {
  const tag = (what: string) => `${what}-for-${d.year}`;
  const a = d.ageing;
  const choices: [string, string, string[], Cell[][]][] = [
    ["Month by month", tag("Monthly"), ["Month", "Invoiced (GHS)", "Received (GHS)", "Spent (GHS)"], d.monthly.map((m) => [m.month, m.invoiced, m.received, m.spent])],
    ["Who owes us", "Debtors", ["Client", "Unpaid invoices", "Oldest, days late", "Owed (GHS)"], d.debtors.map((x) => [x.client, x.invoices, Math.max(0, x.oldestDays), x.balance])],
    ["Overdue invoices", "Overdue", ["Invoice", "Client", "Unit", "Was due", "Days late", "Owed (GHS)"], d.overdue.map((o) => [o.number || "", o.client, o.unitName, o.dueDate, o.daysLate, o.balance])],
    ["Ageing of what is owed", "Ageing", ["Age", "Owed (GHS)"], [["Not yet due", a.current], ["1-30 days late", a.d30], ["31-60 days late", a.d60], ["61-90 days late", a.d90], ["Over 90 days late", a.older]]],
    ["Spend by type", tag("Spend-by-type"), ["Type", "Requests", "Amount (GHS)"], d.spendByType.map((x) => [x.label, x.requests, x.amount])],
    ["Each unit side by side", tag("By-unit"), ["Unit", "Prefix", "Invoiced (GHS)", "Received (GHS)", "Spent (GHS)"], d.byUnit.map((u) => [u.name, u.prefix, u.invoiced, u.received, u.spent])],
  ];
  const run = async (name: string, headers: string[], rows: Cell[][]) => {
    try {
      toast(await exportCsv(name, headers, rows, { unit, groupWide }));
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };
  return (
    <Menu.Root>
      <Menu.Trigger className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium hover:bg-surface-2">
        <Download className="h-3.5 w-3.5" aria-hidden /> Export
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
          {choices.map(([label, name, headers, rows]) => (
            <Menu.Item
              key={label}
              onSelect={() => void run(name, headers, rows)}
              className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
            >
              {label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

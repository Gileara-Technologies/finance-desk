import { SectionTabs } from "@/components/ui/section-tabs";
import type { Insights } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, Download } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
type Monthly = Insights["monthly"][number];
const SERIES = [
  { key: "invoiced", label: "Invoiced", color: "var(--color-series-1)" },
  { key: "received", label: "Received", color: "var(--color-series-2)" },
  { key: "spent", label: "Spent", color: "var(--color-series-3)" },
] as const;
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
const compact = (v: number) => new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const monthName = (ym: string, short = false) => {
  const [y, m] = ym.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: short ? "short" : "long",
    ...(short ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y!, (m || 1) - 1, 1)));
};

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
        subtitle="Figures from the register: invoiced, received, spent, ageing, and where money goes. Nothing here is a GRA filing."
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
                hint="Received less spent this year"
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
                <Trend monthly={d.monthly} />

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
                  <Table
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
                  <Table
                    headers={["Invoice", "Client", "Unit", "Was due", "Late by", "Owed"]}
                    numeric={[4, 5]}
                    rows={d.overdue.map((o) => [
                      o.number || "—",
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
                  <Table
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

function ChartFrame({ title, headerRight, children }: { title: string; headerRight?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
        {headerRight}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact title={children} />;

function Table({ headers, rows, numeric = [] }: { headers: string[]; rows: Cell[][]; numeric?: number[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-border bg-surface-2/35 text-left text-[11px] uppercase tracking-[0.04em] text-muted">
            {headers.map((h, i) => (
              <th
                key={h}
                className={cn(
                  "py-2 pr-3 font-medium first:pl-5 last:pr-5 md:first:pl-6 md:last:pr-6",
                  numeric.includes(i) && "text-right",
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, r) => (
            <tr key={r} className="transition-colors hover:bg-surface-2/40">
              {row.map((cell, i) => (
                <td
                  key={i}
                  className={cn(
                    "py-2.5 pr-3 first:pl-5 last:pr-5 md:first:pl-6 md:last:pr-6",
                    i > 0 && "whitespace-nowrap",
                    numeric.includes(i) && "text-right tabular-nums",
                  )}
                >
                  {String(cell ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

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

/** A bar with 4px rounded ends at the top, anchored square to the baseline. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Month by month: invoiced, received and spent as grouped bars, with a tooltip per month and a table view. */
function Trend({ monthly }: { monthly: Monthly[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [asTable]);

  const totals = SERIES.map((s) => monthly.reduce((sum, m) => sum + n(m[s.key]), 0));
  const nothing = totals.every((t) => !t);
  const max = Math.max(1, ...monthly.flatMap((m) => SERIES.map((s) => n(m[s.key]))));
  const narrow = width < 560;
  const H = narrow ? 220 : 270;
  const padL = narrow ? 40 : 56;
  const padB = 28;
  const padT = 12;
  const innerW = width - padL - 8;
  const innerH = H - padB - padT;
  const group = innerW / monthly.length;
  const barW = Math.max(3, Math.min(18, (group - 10) / SERIES.length));
  const x0 = (i: number) => padL + i * group + (group - barW * SERIES.length) / 2;

  return (
    <ChartFrame
      title="Month by month"
      headerRight={
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {SERIES.map((s, i) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label} <span className="tabular-nums text-muted">{cedis(totals[i]!)}</span>
            </span>
          ))}
          <button type="button" onClick={() => setAsTable((v) => !v)} className="font-medium text-accent hover:underline">
            {asTable ? "Show chart" : "Show table"}
          </button>
        </div>
      }
    >
      {nothing ? (
        <Empty>Nothing invoiced, received or spent in this year yet.</Empty>
      ) : asTable ? (
        <div className="-mx-4 -my-4">
          <Table
            headers={["Month", ...SERIES.map((s) => s.label)]}
            numeric={[1, 2, 3]}
            rows={monthly.map((m) => [monthName(m.month), ...SERIES.map((s) => cedis(m[s.key]))])}
          />
        </div>
      ) : (
        <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
          <svg
            viewBox={`0 0 ${width} ${H}`}
            width={width}
            height={H}
            role="img"
            aria-label="Invoiced, received and spent, by month"
            className="block max-w-full"
          >
            {Array.from({ length: 5 }, (_, i) => {
              const y = padT + innerH - (innerH * i) / 4;
              return (
                <g key={i}>
                  <line x1={padL} x2={width - 8} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={i ? 1 : 1.5} />
                  <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-muted text-[11px]">
                    {compact((max * i) / 4)}
                  </text>
                </g>
              );
            })}
            {monthly.map((m, i) => (
              <g key={m.month}>
                {hover === i && <rect x={padL + i * group} y={padT} width={group} height={innerH} fill="var(--color-surface-2)" />}
                {SERIES.map((s, j) => {
                  const v = n(m[s.key]);
                  const h = (innerH * v) / max;
                  if (!v) return null;
                  return (
                    <path
                      key={s.key}
                      d={barPath(x0(i) + j * barW, padT + innerH - Math.max(1.5, h), Math.max(1, barW - 2), Math.max(1.5, h))}
                      fill={s.color}
                    />
                  );
                })}
                <text x={padL + i * group + group / 2} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                  {narrow ? monthName(m.month, true).charAt(0) : monthName(m.month, true)}
                </text>
                <rect
                  x={padL + i * group}
                  y={padT}
                  width={group}
                  height={innerH + padB}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  tabIndex={0}
                  aria-label={`${monthName(m.month)}: ${SERIES.map((s) => `${s.label} ${cedis(m[s.key])}`).join(", ")}`}
                />
              </g>
            ))}
          </svg>
          {hover !== null && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-2 z-10 w-60 rounded-md border border-border bg-surface p-3 text-sm shadow-lg"
              style={{ left: Math.min(Math.max(0, padL + hover * group + group / 2 - 120), width - 240) }}
            >
              <p className="mb-1 font-medium">{monthName(monthly[hover]!.month)}</p>
              {SERIES.map((s) => (
                <p key={s.key} className="flex items-center justify-between gap-4">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                    {s.label}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{cedis(monthly[hover]![s.key])}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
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

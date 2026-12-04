import type { Insights } from "@finance-desk/contracts";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/field";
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
  return new Intl.DateTimeFormat("en-GB", { month: short ? "short" : "long", ...(short ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(Date.UTC(y!, (m || 1) - 1, 1)));
};

/** Reporting from the register: invoiced, received and spent, what is owed and for how long, and where money goes. */
function InsightsPage() {
  const unit = useCurrentUnit();
  const thisYear = new Date().getFullYear();
  const [scope, setScope] = useState<Scope>("all");
  const [year, setYear] = useState(thisYear);
  const { data: d, isLoading, error } = useQuery({
    queryKey: ["insights", scope, scope === "unit" ? unit?.id : "", year],
    queryFn: () => api("GET /api/insights", { query: { scope, unit: scope === "unit" ? unit?.id : undefined, year: String(year) }, unit: unit?.id }),
    enabled: Boolean(unit),
    placeholderData: keepPreviousData,
  });

  const k = d?.kpis ?? {};
  const scopes: [Scope, string][] = [["all", "Everything I can see"], ...(unit ? ([["unit", `${unit.name} and below`]] as [Scope, string][]) : [])];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">Reporting</p>
      <h1 className="text-2xl font-semibold">Insights</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Figures from the register: what was invoiced, received and spent, what is owed and for how long, and where money goes. Nothing here is a GRA filing.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Which units" className="inline-flex rounded-md border border-border bg-surface p-0.5">
          {scopes.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={scope === id}
              onClick={() => setScope(id)}
              className={cn("rounded px-3 py-1.5 text-sm", scope === id ? "bg-primary text-white" : "text-muted hover:text-text")}
            >
              {label}
            </button>
          ))}
        </div>
        <Select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-9 w-28">
          {Array.from({ length: 5 }, (_, i) => thisYear - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
        <div className="flex-1" />
        {d && <ExportMenu d={d} groupWide={scope !== "unit"} unit={unit} />}
      </div>

      {error && <p className="mt-6 text-sm text-danger">{(error as Error).message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {d && (
        <>
          <section aria-label="Key figures" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Kpi label="Invoiced" value={cedis(k.invoiced ?? 0)} detail={`${k.invoiceCount ?? 0} invoices · ${cedis(k.revenue ?? 0)} before tax`} />
            <Kpi label="Received" value={cedis(k.received ?? 0)} detail={`${k.collectionRate ?? 0}% of what was invoiced`} />
            <Kpi label="Owed to us" value={cedis(k.outstanding ?? 0)} detail={n(k.overdue) ? `${cedis(k.overdue!)} of it overdue` : "Nothing overdue"} tone={n(k.overdue) ? "warn" : undefined} />
            <Kpi label="Days to get paid" value={`${k.dso ?? 0} days`} detail="Average, from the last 90 days of invoicing" />
            <Kpi label="Spent" value={cedis(k.spent ?? 0)} detail={`${cedis(k.committed ?? 0)} authorised, not yet paid`} />
            <Kpi label="Net cash" value={cedis(k.netCash ?? 0)} detail="Received less spent this year" tone={n(k.netCash) < 0 ? "warn" : undefined} />
          </section>

          <Trend monthly={d.monthly} />

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title="Who owes what, and for how long">
              {n(k.outstanding) ? (
                <HBars
                  rows={[
                    { label: "Not yet due", value: d.ageing.current },
                    { label: "1–30 days late", value: d.ageing.d30 },
                    { label: "31–60 days late", value: d.ageing.d60 },
                    { label: "61–90 days late", value: d.ageing.d90 },
                    { label: "Over 90 days late", value: d.ageing.older },
                  ]}
                  // Older is darker: one hue, light to dark, so lateness reads as more.
                  shades={["#84b9f3", "#519ced", "#257de0", "#1b64be", "#1757ac"]}
                />
              ) : (
                <Empty>No unpaid invoices. Everything issued has been received.</Empty>
              )}
            </Panel>
            <Panel title="Largest balances">
              {d.debtors.length ? (
                <Table headers={["Client", "Invoices", "Oldest", "Owed"]} numeric={[1, 3]} rows={d.debtors.map((x) => [x.client, x.invoices, x.oldestDays > 0 ? `${x.oldestDays} days late` : "Not yet due", cedis(x.balance)])} />
              ) : (
                <Empty>No one owes anything.</Empty>
              )}
            </Panel>
          </div>

          <Panel title="Overdue invoices" className="mt-6">
            {d.overdue.length ? (
              <Table
                headers={["Invoice", "Client", "Unit", "Was due", "Late by", "Owed"]}
                numeric={[4, 5]}
                rows={d.overdue.map((o) => [o.number || "—", o.client, o.unitName, o.dueDate, `${o.daysLate} days`, cedis(o.balance)])}
              />
            ) : (
              <Empty>No invoice is overdue.</Empty>
            )}
          </Panel>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title="Where the money went">
              {d.spendByType.length ? <HBars rows={d.spendByType.map((t) => ({ label: `${t.label} (${t.requests})`, value: t.amount }))} /> : <Empty>No expenditure paid this year yet.</Empty>}
            </Panel>
            <Panel title="Tax and approvals">
              <HBars
                rows={[
                  { label: "Tax charged on invoices", value: k.taxCollected ?? "0" },
                  { label: "Paid to the GRA", value: k.taxRemitted ?? "0" },
                  { label: "Still to pay", value: d.taxToRemit },
                ]}
              />
              <h3 className="mb-2 mt-5 text-sm font-semibold">Expenditure requests by step</h3>
              {Object.keys(d.pipeline).length ? (
                <HBars rows={Object.entries(d.pipeline).map(([status, count]) => ({ label: STEP_LABEL[status] || status, value: count, text: String(count) }))} />
              ) : (
                <Empty>No expenditure requests this year.</Empty>
              )}
            </Panel>
          </div>

          <Panel title="By unit" className="mt-6">
            {d.byUnit.length ? (
              <Table
                headers={["Unit", "Invoiced", "Received", "Spent", "Net"]}
                numeric={[1, 2, 3, 4]}
                rows={d.byUnit.map((u) => [`${u.name} (${u.prefix})`, cedis(u.invoiced), cedis(u.received), cedis(u.spent), cedis(n(u.received) - n(u.spent))])}
              />
            ) : (
              <Empty>No unit has figures for this year yet.</Empty>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-surface p-4", tone === "warn" ? "border-warn/60" : "border-border")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className={cn("text-sm", tone === "warn" ? "text-warn" : "text-muted")}>{detail}</span>
    </div>
  );
}

function Panel({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <h2 className="font-semibold">{title}</h2>
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;

function Table({ headers, rows, numeric = [] }: { headers: string[]; rows: Cell[][]; numeric?: number[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            {headers.map((h, i) => (
              <th key={h} className={cn("py-2 pr-3 font-medium last:pr-0", numeric.includes(i) && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-border last:border-0">
              {row.map((cell, i) => (
                <td key={i} className={cn("py-2 pr-3 last:pr-0", i > 0 && "whitespace-nowrap", numeric.includes(i) && "text-right tabular-nums")}>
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
        <li key={r.label} className="text-sm">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-muted">{r.label}</span>
            <strong className="whitespace-nowrap font-medium tabular-nums">{r.text ?? cedis(r.value)}</strong>
          </span>
          <span className="mt-1 block h-2 rounded-r bg-surface-2">
            <span
              className="block h-2 rounded-r"
              style={{ width: n(r.value) ? `${Math.max(1, (n(r.value) / max) * 100)}%` : 0, background: shades?.[i] ?? "var(--color-series-1)" }}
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
  const [width, setWidth] = useState(960);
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
  const H = narrow ? 220 : 280;
  const padL = narrow ? 40 : 56;
  const padB = 28;
  const padT = 12;
  const innerW = width - padL - 8;
  const innerH = H - padB - padT;
  const group = innerW / monthly.length;
  const barW = Math.max(3, Math.min(18, (group - 10) / SERIES.length));
  const x0 = (i: number) => padL + i * group + (group - barW * SERIES.length) / 2;

  return (
    <Card className="mt-6">
      <CardHeader className="flex-wrap gap-3">
        <h2 className="font-semibold">Month by month</h2>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {SERIES.map((s, i) => (
            <span key={s.key} className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label} <span className="tabular-nums text-muted">{cedis(totals[i]!)}</span>
            </span>
          ))}
          <button type="button" onClick={() => setAsTable((v) => !v)} className="text-accent hover:underline">
            {asTable ? "Show the chart" : "Show as a table"}
          </button>
        </div>
      </CardHeader>
      <CardBody>
        {nothing ? (
          <Empty>Nothing invoiced, received or spent in this year yet.</Empty>
        ) : asTable ? (
          <Table headers={["Month", ...SERIES.map((s) => s.label)]} numeric={[1, 2, 3]} rows={monthly.map((m) => [monthName(m.month), ...SERIES.map((s) => cedis(m[s.key]))])} />
        ) : (
          <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
            <svg viewBox={`0 0 ${width} ${H}`} width={width} height={H} role="img" aria-label="Invoiced, received and spent, by month" className="block max-w-full">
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
                    // A 2px gap between neighbouring bars.
                    return <path key={s.key} d={barPath(x0(i) + j * barW, padT + innerH - Math.max(1.5, h), Math.max(1, barW - 2), Math.max(1.5, h))} fill={s.color} />;
                  })}
                  <text x={padL + i * group + group / 2} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                    {narrow ? monthName(m.month, true).charAt(0) : monthName(m.month, true)}
                  </text>
                  {/* The hover target is the whole month's column, larger than the bars. */}
                  <rect x={padL + i * group} y={padT} width={group} height={innerH + padB} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${monthName(m.month)}: ${SERIES.map((s) => `${s.label} ${cedis(m[s.key])}`).join(", ")}`} />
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
      </CardBody>
    </Card>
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
      <Menu.Trigger className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm hover:bg-surface-2">
        <Download className="h-4 w-4" aria-hidden /> Export
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-lg">
          {choices.map(([label, name, headers, rows]) => (
            <Menu.Item key={label} onSelect={() => void run(name, headers, rows)} className="cursor-pointer rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
              {label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

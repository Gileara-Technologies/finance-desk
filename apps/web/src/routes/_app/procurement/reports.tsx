import {
  CHECK_LABEL,
  DIRECT_GROUND_LABEL,
  type ProcQuarterlyReport,
} from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, BarChart3, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { ApiError, currentUnitId } from "@/lib/api";
import { address, requestInit, saveBlob } from "@/lib/platform";
import { cedis, day, today } from "@/lib/procurement";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/procurement/reports")({
  component: ProcurementReportsPage,
});

type ReportTab = "summary" | "direct" | "suppliers" | "risks";
type DirectPurchaseRow = ProcQuarterlyReport["directPurchases"][number];
type SupplierPerfRow = ProcQuarterlyReport["supplierPerformance"][number];
type ExpiringFrameworkRow = ProcQuarterlyReport["expiringFrameworks"][number];
type ExpiringClearanceRow = ProcQuarterlyReport["expiringClearances"][number];
type OverdueDeliveryRow = ProcQuarterlyReport["overdueDeliveries"][number];

function currentQuarterKey(): string {
  const now = new Date();
  const q = Math.floor(now.getMonth() / 3) + 1;
  return `${now.getFullYear()}-Q${q}`;
}

function quarterOptions(): { value: string; label: string }[] {
  const now = new Date();
  const year = now.getFullYear();
  const currentQ = Math.floor(now.getMonth() / 3) + 1;
  const items: { value: string; label: string }[] = [];
  for (let i = 0; i < 8; i++) {
    const offset = currentQ - 1 - i;
    const y = year + Math.floor(offset / 4);
    const q = (((offset % 4) + 4) % 4) + 1;
    items.push({ value: `${y}-Q${q}`, label: `Q${q} ${y}` });
  }
  items.push({ value: "custom", label: "Custom date range" });
  return items;
}

function quarterRange(quarter: string): { from: string; to: string } {
  const m = /^(\d{4})-Q([1-4])$/.exec(quarter);
  if (!m) {
    const t = today();
    return { from: `${t.slice(0, 4)}-01-01`, to: t };
  }
  const y = Number(m[1]);
  const q = Number(m[2]);
  const startMonth = (q - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(y, endMonth, 0).getDate();
  return {
    from: `${y}-${String(startMonth).padStart(2, "0")}-01`,
    to: `${y}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  };
}

function buildReportQuery(quarter: string, from: string, to: string): string {
  const params = new URLSearchParams();
  if (quarter === "custom") {
    if (from) params.set("from", from);
    if (to) params.set("to", to);
  } else {
    params.set("quarter", quarter);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

async function fetchQuarterlyReport(
  quarter: string,
  from: string,
  to: string,
): Promise<ProcQuarterlyReport> {
  const unitId = currentUnitId();
  const url = address(`/api/procurement/reports/quarterly${buildReportQuery(quarter, from, to)}`);
  let res: Response;
  try {
    res = await fetch(
      url,
      requestInit({
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(unitId ? { "X-Unit": unitId } : {}),
        },
      }),
    );
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || `The server answered ${res.status}`), res.status, d);
  }
  return data as ProcQuarterlyReport;
}

function ProcurementReportsPage() {
  const unit = useCurrentUnit();
  const quarters = useMemo(() => quarterOptions(), []);
  const defaultQuarter = useMemo(() => currentQuarterKey(), []);
  const defaultRange = useMemo(() => quarterRange(defaultQuarter), [defaultQuarter]);

  const [tab, setTab] = useState<ReportTab>("summary");
  const [quarter, setQuarter] = useState<string>(defaultQuarter);
  const [from, setFrom] = useState<string>(defaultRange.from);
  const [to, setTo] = useState<string>(defaultRange.to);
  const [exporting, setExporting] = useState(false);

  const customValid = quarter !== "custom" || (Boolean(from) && Boolean(to) && from <= to);

  const { data, isLoading, error } = useQuery({
    queryKey: [
      "proc",
      "reports",
      "quarterly",
      unit?.id ?? "",
      quarter,
      quarter === "custom" ? from : "",
      quarter === "custom" ? to : "",
    ],
    queryFn: () => fetchQuarterlyReport(quarter, from, to),
    enabled: customValid,
  });

  const risksCount = data
    ? data.expiringFrameworks.length + data.expiringClearances.length + data.overdueDeliveries.length
    : 0;

  const handleQuarterChange = (next: string) => {
    setQuarter(next);
    if (next !== "custom") {
      const r = quarterRange(next);
      setFrom(r.from);
      setTo(r.to);
    }
  };

  const handleExportCsv = async () => {
    if (!customValid || exporting) return;
    setExporting(true);
    try {
      const unitId = currentUnitId();
      const url = address(`/api/procurement/reports/quarterly.csv${buildReportQuery(quarter, from, to)}`);
      const res = await fetch(
        url,
        requestInit({
          method: "GET",
          headers: {
            Accept: "text/csv, application/json",
            ...(unitId ? { "X-Unit": unitId } : {}),
          },
        }),
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new Error(String(body.error || `Could not export CSV (${res.status})`));
      }
      const blob = await res.blob();
      const periodTag = quarter === "custom" ? `${from}-to-${to}` : quarter;
      const filename = `procurement-report-${periodTag}.csv`;
      const where = await saveBlob(blob, filename, ["Centra", "Exports"]);
      toast(`Exported ${where}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not export CSV.", "warn");
    } finally {
      setExporting(false);
    }
  };

  const competedShare = data ? Math.max(0, 100 - data.totals.directSharePercent) : 0;
  const competedCount = data ? Math.max(0, data.totals.awardedCount - data.totals.directCount) : 0;

  const directColumns = useMemo<DataGridColumn<DirectPurchaseRow>[]>(
    () => [
      {
        key: "number",
        header: "Reference",
        sortable: true,
        sortValue: (item) => item.number,
        width: 130,
        render: (item) => (
          <Link
            to="/procurement/sourcing/$id"
            params={{ id: item.eventId }}
            className="font-mono text-xs text-accent hover:underline"
          >
            {item.number}
          </Link>
        ),
      },
      {
        key: "title",
        header: "Title & evidence",
        sortable: true,
        sortValue: (item) => item.title.toLowerCase(),
        render: (item) => (
          <div className="min-w-0">
            <p className="font-medium text-text">{item.title}</p>
            {item.evidence && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{item.evidence}</p>}
          </div>
        ),
      },
      {
        key: "supplier",
        header: "Supplier",
        sortable: true,
        sortValue: (item) => item.supplierName.toLowerCase(),
        render: (item) => item.supplierName,
      },
      {
        key: "ground",
        header: "Ground",
        render: (item) => (
          <Badge tone="warn">
            {item.groundLabel || (item.ground ? DIRECT_GROUND_LABEL[item.ground] : "Not specified")}
          </Badge>
        ),
      },
      {
        key: "awardedAt",
        header: "Awarded",
        sortable: true,
        sortValue: (item) => item.awardedAt,
        width: 120,
        render: (item) => <span className="whitespace-nowrap tabular-nums text-muted">{day(item.awardedAt)}</span>,
      },
      {
        key: "amount",
        header: "Value (GHS)",
        align: "right",
        sortable: true,
        sortValue: (item) => Number(item.amount || 0),
        width: 140,
        render: (item) => <span className="whitespace-nowrap font-medium tabular-nums">{cedis(item.amount)}</span>,
      },
    ],
    [],
  );

  const supplierColumns = useMemo<DataGridColumn<SupplierPerfRow>[]>(
    () => [
      {
        key: "supplierName",
        header: "Supplier",
        sortable: true,
        sortValue: (s) => s.supplierName.toLowerCase(),
        render: (s) => <span className="font-medium text-text">{s.supplierName}</span>,
      },
      {
        key: "ordersCount",
        header: "Orders",
        align: "right",
        sortable: true,
        sortValue: (s) => s.ordersCount,
        width: 90,
        render: (s) => <span className="tabular-nums">{s.ordersCount}</span>,
      },
      {
        key: "totalSpend",
        header: "Total spend (GHS)",
        align: "right",
        sortable: true,
        sortValue: (s) => Number(s.totalSpend || 0),
        width: 150,
        render: (s) => <span className="whitespace-nowrap tabular-nums">{cedis(s.totalSpend)}</span>,
      },
      {
        key: "avgQuality",
        header: "Quality",
        align: "right",
        sortable: true,
        sortValue: (s) => s.avgQuality ?? -1,
        width: 90,
        render: (s) => <span className="tabular-nums">{s.avgQuality != null ? s.avgQuality.toFixed(1) : "—"}</span>,
      },
      {
        key: "avgTimeliness",
        header: "Timeliness",
        align: "right",
        sortable: true,
        sortValue: (s) => s.avgTimeliness ?? -1,
        width: 100,
        render: (s) => (
          <span className="tabular-nums">{s.avgTimeliness != null ? s.avgTimeliness.toFixed(1) : "—"}</span>
        ),
      },
      {
        key: "avgService",
        header: "Service",
        align: "right",
        sortable: true,
        sortValue: (s) => s.avgService ?? -1,
        width: 90,
        render: (s) => <span className="tabular-nums">{s.avgService != null ? s.avgService.toFixed(1) : "—"}</span>,
      },
      {
        key: "avgOverall",
        header: "Overall",
        align: "right",
        sortable: true,
        sortValue: (s) => s.avgOverall ?? -1,
        width: 130,
        render: (s) =>
          s.avgOverall != null ? (
            <Badge tone={s.avgOverall >= 4 ? "ok" : s.avgOverall >= 3 ? "warn" : "danger"}>
              {s.avgOverall.toFixed(1)} / 5 ({s.ratingCount})
            </Badge>
          ) : (
            <span className="text-muted">Unrated</span>
          ),
      },
    ],
    [],
  );

  const frameworkRiskColumns = useMemo<DataGridColumn<ExpiringFrameworkRow>[]>(
    () => [
      {
        key: "title",
        header: "Framework",
        render: (fw) => (
          <span>
            <span className="font-mono text-xs text-muted">{fw.number}</span>{" "}
            <span className="font-medium text-text">{fw.title}</span>
          </span>
        ),
      },
      {
        key: "supplierName",
        header: "Supplier",
        render: (fw) => fw.supplierName,
      },
      {
        key: "endsOn",
        header: "Ends",
        width: 120,
        render: (fw) => <span className="whitespace-nowrap tabular-nums">{day(fw.endsOn)}</span>,
      },
      {
        key: "daysRemaining",
        header: "Time left",
        width: 120,
        render: (fw) => (
          <Badge tone={fw.daysRemaining <= 14 ? "danger" : fw.daysRemaining <= 60 ? "warn" : "neutral"}>
            {fw.daysRemaining <= 0 ? "Expired" : `${fw.daysRemaining}d left`}
          </Badge>
        ),
      },
      {
        key: "usedPercent",
        header: "Ceiling used",
        align: "right",
        render: (fw) => (
          <span className="whitespace-nowrap tabular-nums">
            <Badge tone={fw.usedPercent >= 90 ? "danger" : fw.usedPercent >= 80 ? "warn" : "neutral"}>
              {fw.usedPercent.toFixed(0)}%
            </Badge>{" "}
            <span className="text-xs text-muted">
              ({cedis((fw.usedPesewas / 100).toFixed(2))} / {cedis((fw.ceilingPesewas / 100).toFixed(2))})
            </span>
          </span>
        ),
      },
    ],
    [],
  );

  const clearanceRiskColumns = useMemo<DataGridColumn<ExpiringClearanceRow>[]>(
    () => [
      {
        key: "supplierName",
        header: "Supplier",
        render: (cl) => (
          <Link to="/procurement/suppliers" className="font-medium text-accent hover:underline">
            {cl.supplierName}
          </Link>
        ),
      },
      {
        key: "check",
        header: "Clearance",
        render: (cl) => cl.checkLabel || CHECK_LABEL[cl.check],
      },
      {
        key: "expiresOn",
        header: "Expires",
        width: 120,
        render: (cl) => <span className="whitespace-nowrap tabular-nums">{day(cl.expiresOn)}</span>,
      },
      {
        key: "status",
        header: "Status",
        align: "right",
        width: 160,
        render: (cl) => (
          <Badge tone={cl.lapsed ? "danger" : "warn"}>
            {cl.lapsed ? `Lapsed (${Math.abs(cl.daysRemaining)}d ago)` : `Expires in ${cl.daysRemaining}d`}
          </Badge>
        ),
      },
    ],
    [],
  );

  const overdueColumns = useMemo<DataGridColumn<OverdueDeliveryRow>[]>(
    () => [
      {
        key: "poNumber",
        header: "Purchase order",
        width: 140,
        render: (po) => (
          <Link
            to="/procurement/orders"
            search={{ open: po.poId }}
            className="font-mono text-xs text-accent hover:underline"
          >
            {po.poNumber || po.poId}
          </Link>
        ),
      },
      {
        key: "supplierName",
        header: "Supplier",
        render: (po) => <span className="font-medium text-text">{po.supplierName}</span>,
      },
      {
        key: "neededBy",
        header: "Needed by",
        width: 120,
        render: (po) => <span className="whitespace-nowrap tabular-nums">{day(po.neededBy)}</span>,
      },
      {
        key: "daysOverdue",
        header: "Overdue",
        width: 120,
        render: (po) => <Badge tone="danger">{po.daysOverdue}d overdue</Badge>,
      },
      {
        key: "received",
        header: "Received / Total",
        align: "right",
        render: (po) => (
          <span className="whitespace-nowrap tabular-nums">
            {cedis(po.received)} / {cedis(po.total)}
          </span>
        ),
      },
      {
        key: "status",
        header: "Status",
        align: "right",
        width: 110,
        render: (po) => <Badge tone="warn">{po.status}</Badge>,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        title="Procurement reports"
        subtitle="Quarterly spend by method, direct purchases, supplier ratings, and compliance risks."
        icon={<BarChart3 />}
        actions={
          <Button
            size="sm"
            variant="primary"
            disabled={exporting || !customValid || isLoading}
            loading={exporting}
            onClick={() => void handleExportCsv()}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        }
        tabs={
          <SectionTabs<ReportTab>
            label="Procurement report sections"
            value={tab}
            onChange={setTab}
            items={[
              { id: "summary", label: "Quarterly Summary" },
              {
                id: "direct",
                label: (
                  <>
                    Direct Purchases
                    {data && data.directPurchases.length > 0 && (
                      <Badge tone="warn">{data.directPurchases.length}</Badge>
                    )}
                  </>
                ),
              },
              {
                id: "suppliers",
                label: (
                  <>
                    Supplier Performance
                    {data && data.supplierPerformance.length > 0 && (
                      <Badge>{data.supplierPerformance.length}</Badge>
                    )}
                  </>
                ),
              },
              {
                id: "risks",
                label: (
                  <>
                    Reminders & Risks
                    {risksCount > 0 && <Badge tone="danger">{risksCount}</Badge>}
                  </>
                ),
              },
            ]}
          />
        }
      />

      <PageBody flush>
        <FilterBar
          actions={
            data ? (
              <span className="text-xs text-muted">
                <span className="font-medium text-text">{data.entityName}</span> · {day(data.from)} to {day(data.to)}
              </span>
            ) : undefined
          }
        >
          <Field label="Period" htmlFor="pr-quarter">
            <Select
              id="pr-quarter"
              value={quarter}
              onChange={(e) => handleQuarterChange(e.target.value)}
              className="h-8 w-full sm:w-48"
            >
              {quarters.map((q) => (
                <option key={q.value} value={q.value}>
                  {q.label}
                </option>
              ))}
            </Select>
          </Field>
          {quarter === "custom" && (
            <>
              <Field label="From" htmlFor="pr-from">
                <Input
                  id="pr-from"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="h-8 w-full sm:w-40"
                />
              </Field>
              <Field label="To" htmlFor="pr-to">
                <Input
                  id="pr-to"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="h-8 w-full sm:w-40"
                />
              </Field>
            </>
          )}
        </FilterBar>

        {!customValid && (
          <p role="alert" className="rounded-lg border border-warn/30 bg-warn-bg px-4 py-3 text-sm text-warn">
            Choose a valid date range where the start date is on or before the end date.
          </p>
        )}

        {isLoading && <TableSkeleton rows={5} />}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {error instanceof Error ? error.message : "Could not load procurement report."}
          </p>
        )}

        {data && !isLoading && (
          <>
            {tab === "summary" && (
              <>
                <StatStrip cols={4}>
                  <MetricTile
                    label="Total spend"
                    value={cedis(data.totals.awarded)}
                    hint={`${data.totals.awardedCount} ${data.totals.awardedCount === 1 ? "award" : "awards"}`}
                    tone="accent"
                  />
                  <MetricTile
                    label="Savings vs estimate"
                    value={cedis(data.totals.savings)}
                    hint={`${data.totals.savingsPercent.toFixed(1)}% vs ${cedis(data.totals.estimate)} est.`}
                    tone="ok"
                  />
                  <MetricTile
                    label="Competed spend"
                    value={data.totals.awardedCount > 0 ? `${competedShare.toFixed(1)}%` : "0.0%"}
                    hint={`${competedCount} ${competedCount === 1 ? "competed award" : "competed awards"}`}
                  />
                  <MetricTile
                    label="Direct / single source"
                    value={`${data.totals.directSharePercent.toFixed(1)}%`}
                    hint={`${cedis(data.totals.direct)} (${data.totals.directCount})`}
                    tone={data.totals.directSharePercent > 20 ? "warn" : "default"}
                  />
                </StatStrip>

                <FlatSection
                  title="Spend by method"
                  badge={<Badge>{data.spendByMethod.length} methods</Badge>}
                >
                  {data.spendByMethod.length === 0 ? (
                    <div className="py-6">
                      <EmptyState compact icon={<BarChart3 />} title="No awards recorded in this period." />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs text-muted">
                            <th className="py-2.5 pr-4 font-medium">Method</th>
                            <th className="px-4 py-2.5 text-right font-medium">Awards</th>
                            <th className="px-4 py-2.5 text-right font-medium">Total spend (GHS)</th>
                            <th className="py-2.5 pl-4 text-right font-medium">Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {data.spendByMethod.map((row) => (
                            <tr key={row.method} className="transition-colors hover:bg-surface-2/30">
                              <td className="py-3 pr-4 font-medium text-text">{row.label}</td>
                              <td className="px-4 py-3 text-right tabular-nums">{row.count}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{cedis(row.total)}</td>
                              <td className="whitespace-nowrap py-3 pl-4 text-right tabular-nums">
                                {row.sharePercent.toFixed(1)}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-border bg-surface-2/50 font-semibold">
                            <td className="py-3 pr-4">Total</td>
                            <td className="px-4 py-3 text-right tabular-nums">{data.totals.awardedCount}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                              {cedis(data.totals.awarded)}
                            </td>
                            <td className="whitespace-nowrap py-3 pl-4 text-right tabular-nums">100.0%</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </FlatSection>
              </>
            )}

            {tab === "direct" && (
              <FlatSection
                title="Direct & single-source purchases"
                badge={
                  <Badge tone={data.directPurchases.length ? "warn" : "neutral"}>
                    {data.directPurchases.length} awards · {cedis(data.totals.direct)}
                  </Badge>
                }
              >
                <DataGrid
                  id="proc-reports-direct"
                  flush
                  columns={directColumns}
                  rows={data.directPurchases}
                  rowKey={(item) => item.eventId}
                  empty={
                    <EmptyState
                      compact
                      icon={<BarChart3 />}
                      title="No direct or single-source awards in this period."
                    />
                  }
                />
              </FlatSection>
            )}

            {tab === "suppliers" && (
              <FlatSection
                title="Supplier performance"
                badge={<Badge>{data.supplierPerformance.length} suppliers</Badge>}
              >
                <DataGrid
                  id="proc-reports-suppliers"
                  flush
                  columns={supplierColumns}
                  rows={data.supplierPerformance}
                  rowKey={(sup) => sup.supplierId}
                  empty={
                    <EmptyState
                      compact
                      icon={<BarChart3 />}
                      title="No supplier orders or ratings recorded in this period."
                    />
                  }
                />
              </FlatSection>
            )}

            {tab === "risks" && (
              <div className="flex flex-col gap-6">
                <FlatSection
                  title="Expiring framework agreements"
                  icon={<AlertTriangle className="text-warn" />}
                  badge={
                    <Badge tone={data.expiringFrameworks.length ? "warn" : "neutral"}>
                      {data.expiringFrameworks.length}
                    </Badge>
                  }
                  action={
                    <span className="text-xs text-muted">Within 60 days or ≥ 80% ceiling used</span>
                  }
                >
                  <DataGrid
                    id="proc-reports-risk-frameworks"
                    flush
                    columns={frameworkRiskColumns}
                    rows={data.expiringFrameworks}
                    rowKey={(fw) => fw.id}
                    empty={
                      <EmptyState
                        compact
                        title="No framework agreements near expiry or ceiling."
                      />
                    }
                  />
                </FlatSection>

                <FlatSection
                  title="Expiring GRA & SSNIT clearances"
                  icon={<AlertTriangle className="text-warn" />}
                  badge={
                    <Badge tone={data.expiringClearances.length ? "warn" : "neutral"}>
                      {data.expiringClearances.length}
                    </Badge>
                  }
                  action={<span className="text-xs text-muted">Expiring within 30 days or lapsed</span>}
                >
                  <DataGrid
                    id="proc-reports-risk-clearances"
                    flush
                    columns={clearanceRiskColumns}
                    rows={data.expiringClearances}
                    rowKey={(cl) => `${cl.supplierId}-${cl.check}-${cl.expiresOn}`}
                    empty={
                      <EmptyState
                        compact
                        title="No supplier clearances expiring soon or lapsed."
                      />
                    }
                  />
                </FlatSection>

                <FlatSection
                  title="Overdue purchase order deliveries"
                  icon={<AlertTriangle className="text-danger" />}
                  badge={
                    <Badge tone={data.overdueDeliveries.length ? "danger" : "neutral"}>
                      {data.overdueDeliveries.length} overdue
                    </Badge>
                  }
                >
                  <DataGrid
                    id="proc-reports-risk-overdue"
                    flush
                    columns={overdueColumns}
                    rows={data.overdueDeliveries}
                    rowKey={(po) => po.poId}
                    empty={
                      <EmptyState compact title="No overdue purchase order deliveries." />
                    }
                  />
                </FlatSection>
              </div>
            )}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

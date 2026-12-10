import {
  CHECK_LABEL,
  DIRECT_GROUND_LABEL,
  type ProcQuarterlyReport,
} from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { ApiError, currentUnitId } from "@/lib/api";
import { address, requestInit, saveBlob } from "@/lib/platform";
import { cedis, day, today } from "@/lib/procurement";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/procurement/reports")({
  component: ProcurementReportsPage,
});

type ReportTab = "summary" | "direct" | "suppliers" | "risks";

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

/**
 * Quarterly Procurement Report:
 * 1. Heading with Export CSV primary CTA
 * 2. SectionTabs: Quarterly Summary, Direct Purchases, Supplier Performance, Reminders & Risks
 * 3. Toolbar with quarter / custom date range selector
 * 4. stack-table records
 */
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
    queryKey: ["proc", "reports", "quarterly", unit?.id ?? "", quarter, quarter === "custom" ? from : "", quarter === "custom" ? to : ""],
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

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8">
      {/* Zone 1: Heading with single primary CTA */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Procurement reports</h1>
          <p className="mt-1 text-sm text-muted">
            Quarterly spend by method, direct purchases, supplier ratings, and compliance risks.
          </p>
        </div>
        <div className="cx-actions">
          <Button
            variant="primary"
            disabled={exporting || !customValid || isLoading}
            onClick={() => void handleExportCsv()}
          >
            <Download className="h-4 w-4" />
            {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        </div>
      </div>

      {/* Zone 2: SectionTabs */}
      <div className="mt-6">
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
      </div>

      {/* Zone 3: Toolbar with quarter / date selector */}
      <Toolbar>
        <Field label="Period" htmlFor="pr-quarter">
          <Select
            id="pr-quarter"
            value={quarter}
            onChange={(e) => handleQuarterChange(e.target.value)}
            className="w-full sm:w-48"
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
                className="w-full sm:w-40"
              />
            </Field>
            <Field label="To" htmlFor="pr-to">
              <Input
                id="pr-to"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="w-full sm:w-40"
              />
            </Field>
          </>
        )}
      </Toolbar>

      {!customValid && (
        <p className="mt-4 rounded-lg bg-warn-bg px-4 py-3 text-sm text-warn">
          Choose a valid date range where the start date is on or before the end date.
        </p>
      )}

      {isLoading && <p className="mt-6 text-sm text-muted">Loading procurement report…</p>}
      {error && (
        <p className="mt-6 rounded-lg bg-danger-bg px-4 py-3 text-sm text-danger">
          {error instanceof Error ? error.message : "Could not load procurement report."}
        </p>
      )}

      {/* Zone 5: Records */}
      {data && !isLoading && (
        <div className="mt-6 grid gap-6">
          {tab === "summary" && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>
                    {data.entityName} · {data.quarter || `${day(data.from)} – ${day(data.to)}`}
                  </CardTitle>
                  <span className="text-xs text-muted">
                    {day(data.from)} to {day(data.to)}
                  </span>
                </CardHeader>
                <dl className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-muted">Total spend</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">
                      {cedis(data.totals.awarded)}
                    </dd>
                    <dd className="text-xs text-muted">
                      {data.totals.awardedCount} {data.totals.awardedCount === 1 ? "award" : "awards"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Savings vs estimate</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">
                      {cedis(data.totals.savings)}
                    </dd>
                    <dd className="text-xs text-muted">
                      {data.totals.savingsPercent.toFixed(1)}% vs {cedis(data.totals.estimate)} est.
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Competed spend</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">
                      {data.totals.awardedCount > 0 ? `${competedShare.toFixed(1)}%` : "0.0%"}
                    </dd>
                    <dd className="text-xs text-muted">
                      {competedCount} {competedCount === 1 ? "competed award" : "competed awards"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Direct / single source</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">
                      {data.totals.directSharePercent.toFixed(1)}%
                    </dd>
                    <dd className="text-xs text-muted">
                      {cedis(data.totals.direct)} ({data.totals.directCount})
                    </dd>
                  </div>
                </dl>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Spend by method</CardTitle>
                  <span className="text-xs text-muted">{data.spendByMethod.length} methods</span>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium first:pl-5">Method</th>
                        <th className="px-4 py-2.5 text-right font-medium">Awards</th>
                        <th className="px-4 py-2.5 text-right font-medium">Total spend (GHS)</th>
                        <th className="px-4 py-2.5 text-right font-medium last:pr-5">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.spendByMethod.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-5 py-6 text-center text-muted">
                            No awards recorded in this period.
                          </td>
                        </tr>
                      ) : (
                        data.spendByMethod.map((row) => (
                          <tr key={row.method} className="border-b border-border last:border-0">
                            <td className="px-4 py-3 font-medium first:pl-5">{row.label}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{row.count}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{cedis(row.total)}</td>
                            <td className="px-4 py-3 text-right tabular-nums last:pr-5">
                              {row.sharePercent.toFixed(1)}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {data.spendByMethod.length > 0 && (
                      <tfoot>
                        <tr className="border-t border-border bg-surface-2/60 font-semibold">
                          <td className="px-4 py-3 first:pl-5">Total</td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {data.totals.awardedCount}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {cedis(data.totals.awarded)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums last:pr-5">100.0%</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </Card>
            </>
          )}

          {tab === "direct" && (
            <Card>
              <CardHeader>
                <CardTitle>Direct & single-source purchases</CardTitle>
                <span className="text-xs text-muted">
                  {data.directPurchases.length} awards · {cedis(data.totals.direct)}
                </span>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium first:pl-5">Reference</th>
                      <th className="px-4 py-2.5 font-medium">Title & evidence</th>
                      <th className="px-4 py-2.5 font-medium">Supplier</th>
                      <th className="px-4 py-2.5 font-medium">Ground</th>
                      <th className="px-4 py-2.5 font-medium">Awarded</th>
                      <th className="px-4 py-2.5 text-right font-medium last:pr-5">Value (GHS)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.directPurchases.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-6 text-center text-muted">
                          No direct or single-source awards in this period.
                        </td>
                      </tr>
                    ) : (
                      data.directPurchases.map((item) => (
                        <tr key={item.eventId} className="border-b border-border last:border-0">
                          <td className="px-4 py-3 font-mono text-xs first:pl-5">
                            <Link
                              to="/procurement/sourcing/$id"
                              params={{ id: item.eventId }}
                              className="text-accent hover:underline"
                            >
                              {item.number}
                            </Link>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium">{item.title}</p>
                            {item.evidence && (
                              <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                                {item.evidence}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3">{item.supplierName}</td>
                          <td className="px-4 py-3">
                            <Badge tone="warn">
                              {item.groundLabel ||
                                (item.ground ? DIRECT_GROUND_LABEL[item.ground] : "Not specified")}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 tabular-nums text-muted">
                            {day(item.awardedAt)}
                          </td>
                          <td className="px-4 py-3 text-right font-medium tabular-nums last:pr-5">
                            {cedis(item.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === "suppliers" && (
            <Card>
              <CardHeader>
                <CardTitle>Supplier performance</CardTitle>
                <span className="text-xs text-muted">
                  {data.supplierPerformance.length} suppliers
                </span>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="px-4 py-2.5 font-medium first:pl-5">Supplier</th>
                      <th className="px-4 py-2.5 text-right font-medium">Orders</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total spend (GHS)</th>
                      <th className="px-4 py-2.5 text-right font-medium">Quality</th>
                      <th className="px-4 py-2.5 text-right font-medium">Timeliness</th>
                      <th className="px-4 py-2.5 text-right font-medium">Service</th>
                      <th className="px-4 py-2.5 text-right font-medium last:pr-5">Overall</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.supplierPerformance.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-5 py-6 text-center text-muted">
                          No supplier orders or ratings recorded in this period.
                        </td>
                      </tr>
                    ) : (
                      data.supplierPerformance.map((sup) => (
                        <tr key={sup.supplierId} className="border-b border-border last:border-0">
                          <td className="px-4 py-3 font-medium first:pl-5">{sup.supplierName}</td>
                          <td className="px-4 py-3 text-right tabular-nums">{sup.ordersCount}</td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {cedis(sup.totalSpend)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {sup.avgQuality != null ? sup.avgQuality.toFixed(1) : "—"}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {sup.avgTimeliness != null ? sup.avgTimeliness.toFixed(1) : "—"}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {sup.avgService != null ? sup.avgService.toFixed(1) : "—"}
                          </td>
                          <td className="px-4 py-3 text-right last:pr-5">
                            {sup.avgOverall != null ? (
                              <Badge
                                tone={
                                  sup.avgOverall >= 4
                                    ? "ok"
                                    : sup.avgOverall >= 3
                                      ? "warn"
                                      : "danger"
                                }
                              >
                                {sup.avgOverall.toFixed(1)} / 5 ({sup.ratingCount})
                              </Badge>
                            ) : (
                              <span className="text-muted">Unrated</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === "risks" && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-warn" />
                    Expiring framework agreements
                  </CardTitle>
                  <span className="text-xs text-muted">
                    Within 60 days or ≥ 80% ceiling used ({data.expiringFrameworks.length})
                  </span>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium first:pl-5">Framework</th>
                        <th className="px-4 py-2.5 font-medium">Supplier</th>
                        <th className="px-4 py-2.5 font-medium">Ends</th>
                        <th className="px-4 py-2.5 font-medium">Time left</th>
                        <th className="px-4 py-2.5 text-right font-medium last:pr-5">
                          Ceiling used
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.expiringFrameworks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-5 py-6 text-center text-muted">
                            No framework agreements near expiry or ceiling.
                          </td>
                        </tr>
                      ) : (
                        data.expiringFrameworks.map((fw) => (
                          <tr key={fw.id} className="border-b border-border last:border-0">
                            <td className="px-4 py-3 first:pl-5">
                              <span className="font-mono text-xs text-muted">{fw.number}</span>{" "}
                              <span className="font-medium">{fw.title}</span>
                            </td>
                            <td className="px-4 py-3">{fw.supplierName}</td>
                            <td className="px-4 py-3 tabular-nums">{day(fw.endsOn)}</td>
                            <td className="px-4 py-3">
                              <Badge
                                tone={
                                  fw.daysRemaining <= 14
                                    ? "danger"
                                    : fw.daysRemaining <= 60
                                      ? "warn"
                                      : "neutral"
                                }
                              >
                                {fw.daysRemaining <= 0
                                  ? "Expired"
                                  : `${fw.daysRemaining}d left`}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums last:pr-5">
                              <Badge tone={fw.usedPercent >= 90 ? "danger" : fw.usedPercent >= 80 ? "warn" : "neutral"}>
                                {fw.usedPercent.toFixed(0)}%
                              </Badge>{" "}
                              <span className="text-xs text-muted">
                                ({cedis((fw.usedPesewas / 100).toFixed(2))} /{" "}
                                {cedis((fw.ceilingPesewas / 100).toFixed(2))})
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-warn" />
                    Expiring GRA & SSNIT clearances
                  </CardTitle>
                  <span className="text-xs text-muted">
                    Expiring within 30 days or lapsed ({data.expiringClearances.length})
                  </span>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium first:pl-5">Supplier</th>
                        <th className="px-4 py-2.5 font-medium">Clearance</th>
                        <th className="px-4 py-2.5 font-medium">Expires</th>
                        <th className="px-4 py-2.5 text-right font-medium last:pr-5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.expiringClearances.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-5 py-6 text-center text-muted">
                            No supplier clearances expiring soon or lapsed.
                          </td>
                        </tr>
                      ) : (
                        data.expiringClearances.map((cl, idx) => (
                          <tr
                            key={`${cl.supplierId}-${cl.check}-${idx}`}
                            className="border-b border-border last:border-0"
                          >
                            <td className="px-4 py-3 font-medium first:pl-5">
                              <Link
                                to="/procurement/suppliers"
                                className="text-accent hover:underline"
                              >
                                {cl.supplierName}
                              </Link>
                            </td>
                            <td className="px-4 py-3">
                              {cl.checkLabel || CHECK_LABEL[cl.check]}
                            </td>
                            <td className="px-4 py-3 tabular-nums">{day(cl.expiresOn)}</td>
                            <td className="px-4 py-3 text-right last:pr-5">
                              <Badge tone={cl.lapsed ? "danger" : "warn"}>
                                {cl.lapsed
                                  ? `Lapsed (${Math.abs(cl.daysRemaining)}d ago)`
                                  : `Expires in ${cl.daysRemaining}d`}
                              </Badge>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-danger" />
                    Overdue purchase order deliveries
                  </CardTitle>
                  <span className="text-xs text-muted">{data.overdueDeliveries.length} overdue</span>
                </CardHeader>
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium first:pl-5">Purchase order</th>
                        <th className="px-4 py-2.5 font-medium">Supplier</th>
                        <th className="px-4 py-2.5 font-medium">Needed by</th>
                        <th className="px-4 py-2.5 font-medium">Overdue</th>
                        <th className="px-4 py-2.5 text-right font-medium">Received / Total</th>
                        <th className="px-4 py-2.5 text-right font-medium last:pr-5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.overdueDeliveries.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-5 py-6 text-center text-muted">
                            No overdue purchase order deliveries.
                          </td>
                        </tr>
                      ) : (
                        data.overdueDeliveries.map((po) => (
                          <tr key={po.poId} className="border-b border-border last:border-0">
                            <td className="px-4 py-3 font-mono text-xs first:pl-5">
                              <Link
                                to="/procurement/orders"
                                search={{ open: po.poId }}
                                className="text-accent hover:underline"
                              >
                                {po.poNumber || po.poId}
                              </Link>
                            </td>
                            <td className="px-4 py-3 font-medium">{po.supplierName}</td>
                            <td className="px-4 py-3 tabular-nums">{day(po.neededBy)}</td>
                            <td className="px-4 py-3">
                              <Badge tone="danger">{po.daysOverdue}d overdue</Badge>
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {cedis(po.received)} / {cedis(po.total)}
                            </td>
                            <td className="px-4 py-3 text-right last:pr-5">
                              <Badge tone="warn">{po.status}</Badge>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}

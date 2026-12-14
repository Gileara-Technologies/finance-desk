import { REPORTS, type ReportKey } from "@finance-desk/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, Download, Lock } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorSection,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { downloadText, useReport } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/reports")({ component: Reports });

// Payroll is not part of 0.17 (docs/HR-0.17-PLAN.md): the payroll cost report stays on the server, off the screen.
const SHOWN = REPORTS.filter((r) => r.key !== "payroll_cost");

type IndexedRow = { idx: number; cells: (string | number)[] };

/** HR reports for the companies this person keeps records for, each downloadable as CSV. */
function Reports() {
  const [key, setKey] = useState<ReportKey | null>(null);
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const meta = REPORTS.find((r) => r.key === key);
  const { data, error, isFetching } = useReport(key ?? "headcount", meta?.range ? from : "", meta?.range ? to : "", Boolean(key));

  const gridRows: IndexedRow[] = useMemo(
    () => (data ? data.rows.slice(0, 500).map((cells, idx) => ({ idx, cells })) : []),
    [data],
  );

  const columns: DataGridColumn<IndexedRow>[] = useMemo(() => {
    if (!data) return [];
    const sample = data.rows[0];
    return data.columns.map((col, j) => {
      const isNumeric = sample !== undefined && typeof sample[j] === "number";
      return {
        key: `col-${j}`,
        header: col,
        align: isNumeric ? "right" : "left",
        sortable: true,
        sortValue: (row) => row.cells[j] ?? "",
        render: (row) => {
          const v = row.cells[j];
          return <span className={typeof v === "number" ? "whitespace-nowrap tabular-nums" : undefined}>{v}</span>;
        },
      };
    });
  }, [data]);

  return (
    <PageShell>
      <PageHeader
        title="HR reports"
        subtitle="For the companies you keep HR records for. Reports marked with a lock need a vault grant, and running them is logged."
        actions={
          meta ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={!data?.rows.length}
              onClick={() => data && downloadText(data.csv, `hr-${data.key}${data.from ? `-${data.from}-to-${data.to}` : ""}.csv`)}
            >
              <Download className="h-4 w-4" /> Download CSV
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        <SplitCanvas
          rail={
            <InspectorRail>
              <InspectorSection title="Report catalog" action={<span className="text-[11px] tabular-nums text-muted">{SHOWN.length}</span>}>
                <div className="space-y-1.5">
                  {SHOWN.map((r) => {
                    const active = key === r.key;
                    return (
                      <button
                        key={r.key}
                        type="button"
                        onClick={() => setKey(r.key)}
                        className={cn(
                          "w-full rounded-md border px-3 py-2.5 text-left transition-colors",
                          active
                            ? "border-accent bg-surface-2 text-text"
                            : "border-transparent bg-transparent text-text hover:border-border hover:bg-surface-2/50",
                        )}
                      >
                        <p className="flex items-center gap-1.5 text-xs font-medium">
                          <span className="truncate">{r.title}</span>
                          {r.vault && <Lock className="h-3 w-3 shrink-0 text-muted" aria-label="Requires vault grant" />}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-4 text-muted">{r.about}</p>
                      </button>
                    );
                  })}
                </div>
              </InspectorSection>
            </InspectorRail>
          }
        >
          {!meta ? (
            <div className="py-12">
              <EmptyState
                icon={<BarChart3 className="h-5 w-5" />}
                title="Choose a report"
                description="Pick an HR report from the catalog to preview rows and export as CSV."
              />
            </div>
          ) : (
            <FlatSection
              title={meta.title}
              badge={
                <span className="inline-flex items-center gap-1.5">
                  {meta.vault && <Badge tone="warn">Vault</Badge>}
                  {data && !isFetching && <Badge>{data.rows.length} rows</Badge>}
                </span>
              }
            >
              {meta.range && (
                <FilterBar>
                  <Field label="From" htmlFor="r-from">
                    <Input id="r-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
                  </Field>
                  <Field label="To" htmlFor="r-to">
                    <Input id="r-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
                  </Field>
                </FilterBar>
              )}

              {isFetching && (
                <div className="py-6">
                  <EmptyState compact title="Working it out…" description="Running report query." />
                </div>
              )}

              {error && (
                <div role="alert" className="my-3 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
                  {error.message}
                </div>
              )}

              {data && !isFetching && (
                <>
                  <DataGrid
                    id={`hr-report-${data.key}`}
                    flush
                    columns={columns}
                    rows={gridRows}
                    rowKey={(row) => String(row.idx)}
                    empty={<EmptyState compact title="Nothing to show." />}
                  />
                  {data.rows.length > 500 && (
                    <p className="py-3 text-xs text-muted">Showing 500 of {data.rows.length} rows. The CSV has them all.</p>
                  )}
                </>
              )}
            </FlatSection>
          )}
        </SplitCanvas>
      </PageBody>
    </PageShell>
  );
}

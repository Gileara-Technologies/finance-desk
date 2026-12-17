import {
  PROC_METHOD_LABEL,
  ProcMethod,
  REQUISITION_STATUS_LABEL,
} from "@finance-desk/contracts";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ClipboardList, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { STATUS_TONE, cedis, day, useRequisitions } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/requisitions/")({ component: Requisitions });

/** The person's own requisitions, those they decide, and for the Procurement team every one in its companies. */
function Requisitions() {
  const { data, isLoading, error } = useRequisitions();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState<string>("");

  const allReqs = data?.requisitions ?? [];

  const counts = useMemo(() => {
    let open = 0;
    let pending = 0;
    let sourcing = 0;
    let openValue = 0;
    for (const r of allReqs) {
      if (["draft", "pending", "approved", "sourcing"].includes(r.status)) {
        open += 1;
        openValue += Number(r.estimate) || 0;
      }
      if (r.status === "draft" || r.status === "pending") pending += 1;
      if (r.status === "approved" || r.status === "sourcing") sourcing += 1;
    }
    return { open, pending, sourcing, openValue };
  }, [allReqs]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allReqs.filter((r) => {
      if (filter === "open" && !["draft", "pending", "approved", "sourcing"].includes(r.status)) return false;
      if (methodFilter && r.method !== methodFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.number?.toLowerCase().includes(q) ?? false) ||
        r.entityName.toLowerCase().includes(q) ||
        r.forLabel.toLowerCase().includes(q) ||
        r.requestedByName.toLowerCase().includes(q)
      );
    });
  }, [allReqs, filter, methodFilter, search]);

  type RequisitionRow = (typeof allReqs)[number];

  const columns: DataGridColumn<RequisitionRow>[] = useMemo(
    () => [
      {
        key: "number",
        header: "Number",
        width: 130,
        sortable: true,
        sortValue: (r) => r.number ?? "",
        render: (r) => <span className="font-mono text-xs text-muted">{r.number || "Draft"}</span>,
      },
      {
        key: "title",
        header: "Requisition",
        minWidth: 260,
        sortable: true,
        sortValue: (r) => r.title,
        render: (r) => (
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                to="/procurement/requisitions/$id"
                params={{ id: r.id }}
                onClick={(ev) => ev.stopPropagation()}
                className="font-medium text-text hover:underline"
              >
                {r.title}
              </Link>
              {r.splitWarning && <Badge tone="danger">Possible splitting</Badge>}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted">
              {r.forLabel} · by {r.requestedByName}
            </p>
          </div>
        ),
      },
      {
        key: "method",
        header: "Method",
        width: 160,
        sortable: true,
        sortValue: (r) => PROC_METHOD_LABEL[r.method],
        render: (r) => <span className="text-muted">{PROC_METHOD_LABEL[r.method]}</span>,
      },
      {
        key: "status",
        header: "Status",
        width: 140,
        sortable: true,
        sortValue: (r) => REQUISITION_STATUS_LABEL[r.status],
        render: (r) => <Badge tone={STATUS_TONE[r.status]}>{REQUISITION_STATUS_LABEL[r.status]}</Badge>,
      },
      {
        key: "createdAt",
        header: "Raised",
        width: 120,
        sortable: true,
        sortValue: (r) => r.createdAt,
        render: (r) => <span className="whitespace-nowrap text-muted">{day(r.createdAt)}</span>,
      },
      {
        key: "estimate",
        header: "Estimate",
        align: "right",
        width: 140,
        sortable: true,
        sortValue: (r) => Number(r.estimate) || 0,
        render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">{cedis(r.estimate)}</span>,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        title="Requisitions"
        icon={<ClipboardList />}
        actions={
          <Link to="/procurement/requisitions/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" /> Raise a requisition
            </Button>
          </Link>
        }
        tabs={
          <SectionTabs
            label="Which requisitions"
            items={[
              { id: "open", label: "Open" },
              { id: "all", label: "All" },
            ]}
            value={filter}
            onChange={setFilter}
          />
        }
      />
      <PageBody flush>
        {isLoading && (
          <>
            <StatStripSkeleton cols={4} />
            <TableSkeleton rows={6} />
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
              <MetricTile label="Open requisitions" value={counts.open} />
              <MetricTile
                label="Draft & pending"
                value={counts.pending}
                tone={counts.pending > 0 ? "warn" : "default"}
              />
              <MetricTile label="Approved & sourcing" value={counts.sourcing} />
              <MetricTile label="Open estimated value" value={cedis(counts.openValue)} tone="accent" />
            </StatStrip>

            <FilterBar
              actions={
                <span className="text-xs tabular-nums text-muted">
                  {list.length} {list.length === 1 ? "requisition" : "requisitions"}
                </span>
              }
            >
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search number, title, company, requester…"
                  className="h-8 pl-8 text-xs"
                  aria-label="Search requisitions"
                />
              </div>
              <Select
                aria-label="Filter by method"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="h-8 w-auto min-w-[160px] text-xs"
              >
                <option value="">All methods</option>
                {ProcMethod.options.map((m) => (
                  <option key={m} value={m}>
                    {PROC_METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
              {(search || methodFilter) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearch("");
                    setMethodFilter("");
                  }}
                >
                  Clear
                </Button>
              )}
            </FilterBar>

            <DataGrid
              flush
              id="proc-requisitions"
              columns={columns}
              rows={list}
              rowKey={(r) => r.id}
              onRowOpen={(r) => void navigate({ to: "/procurement/requisitions/$id", params: { id: r.id } })}
              empty={
                <EmptyState
                  compact
                  icon={<ClipboardList />}
                  title="No requisitions here"
                  description={
                    search || methodFilter
                      ? "No requisitions match your current filters."
                      : filter === "open"
                        ? "No open requisitions right now."
                        : "No requisitions have been raised yet."
                  }
                  action={
                    <Link to="/procurement/requisitions/new">
                      <Button size="sm">
                        <Plus className="h-3.5 w-3.5" /> Raise a requisition
                      </Button>
                    </Link>
                  }
                />
              }
            />
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

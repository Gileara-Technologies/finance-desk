import {
  INV_STOCKTAKE_STATUS_LABEL,
  type InvOptions,
  type InvStocktake,
  type InvStocktakeStatus,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Ban, CheckCircle2, ClipboardList, Plus, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/inventory/stocktakes")({
  component: InventoryStocktakesPage,
});

type TabId = "active" | "reconciled" | "all";

const STATUS_TONE: Record<InvStocktakeStatus, "neutral" | "ok" | "warn" | "danger"> = {
  open: "warn",
  counted: "warn",
  reconciled: "ok",
  cancelled: "neutral",
};

function formatDateTime(iso?: string | null) {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMoneyPesewas(pesewas: number) {
  const sign = pesewas < 0 ? "-" : "";
  const abs = Math.abs(pesewas) / 100;
  return `${sign}GHS ${abs.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function InventoryStocktakesPage() {
  const qc = useQueryClient();
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const meEmail = (me?.email || "").toLowerCase();

  const [tab, setTab] = useState<TabId>("active");
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [startOpen, setStartOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["inventory", "options"],
    queryFn: () => api("GET /api/inventory/options"),
    staleTime: 60_000,
  });

  const listQuery = useQuery({
    queryKey: ["inventory", "stocktakes", warehouseFilter],
    queryFn: () =>
      api("GET /api/inventory/stocktakes", {
        query: warehouseFilter ? { warehouseId: warehouseFilter } : undefined,
      }),
  });

  const options = optionsQuery.data;
  const sessions = listQuery.data?.stocktakes ?? [];

  const personName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of options?.people ?? []) {
      map.set(p.email.toLowerCase(), p.name || p.email);
    }
    return (email?: string | null) => {
      if (!email) return "—";
      return map.get(email.toLowerCase()) || email;
    };
  }, [options?.people]);

  const warehouseName = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of options?.warehouses ?? []) {
      map.set(w.id, w.name);
    }
    return (st: InvStocktake) => st.warehouseName || map.get(st.warehouseId) || st.warehouseId;
  }, [options?.warehouses]);

  const defaultEntityId = useMemo(() => {
    const units = options?.units ?? [];
    if (currentUnit) {
      const match = units.find((u) => u.id === currentUnit.id);
      if (match) return match.legalId;
    }
    return units[0]?.legalId ?? "";
  }, [options?.units, currentUnit]);

  const counts = useMemo(() => {
    let active = 0;
    let reconciled = 0;
    for (const s of sessions) {
      if (s.status === "open" || s.status === "counted") active++;
      if (s.status === "reconciled") reconciled++;
    }
    return { active, reconciled, all: sessions.length };
  }, [sessions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (tab === "active" && s.status !== "open" && s.status !== "counted") return false;
      if (tab === "reconciled" && s.status !== "reconciled") return false;
      if (q) {
        const hay = [s.countNo, warehouseName(s), s.note, personName(s.countedBy), personName(s.approvedBy)]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, tab, search, warehouseName, personName]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["inventory", "stocktakes"] });
    qc.invalidateQueries({ queryKey: ["inventory", "levels"] });
    qc.invalidateQueries({ queryKey: ["inventory", "movements"] });
    qc.invalidateQueries({ queryKey: ["inventory", "dashboard"] });
  };

  const columns = useMemo<DataGridColumn<InvStocktake>[]>(
    () => [
      {
        key: "session",
        header: "Session",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (s) => s.countNo,
        minWidth: 190,
        render: (s) => (
          <div>
            <div className="font-mono text-sm font-semibold text-text">{s.countNo}</div>
            {s.note && <div className="mt-0.5 text-xs text-muted">{s.note}</div>}
          </div>
        ),
      },
      {
        key: "warehouse",
        header: "Warehouse",
        sortable: true,
        sortValue: (s) => warehouseName(s),
        width: 175,
        minWidth: 130,
        render: (s) => <span>{warehouseName(s)}</span>,
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (s) => s.status,
        width: 120,
        minWidth: 100,
        render: (s) => <Badge tone={STATUS_TONE[s.status]}>{INV_STOCKTAKE_STATUS_LABEL[s.status]}</Badge>,
      },
      {
        key: "countedBy",
        header: "Counted by",
        sortable: true,
        sortValue: (s) => personName(s.countedBy),
        width: 160,
        minWidth: 120,
        render: (s) => <span>{personName(s.countedBy)}</span>,
      },
      {
        key: "approvedBy",
        header: "Approved by",
        sortable: true,
        sortValue: (s) => personName(s.approvedBy),
        width: 160,
        minWidth: 120,
        render: (s) => <span>{personName(s.approvedBy)}</span>,
      },
      {
        key: "action",
        header: "Action",
        align: "right",
        hideable: false,
        width: 145,
        minWidth: 115,
        render: (s) => {
          const actionLabel =
            s.status === "open"
              ? "Enter counts"
              : s.status === "counted"
                ? "Review variances"
                : "View report";
          return (
            <Button
              variant="secondary"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedId(s.id);
              }}
            >
              {actionLabel}
            </Button>
          );
        },
      },
    ],
    [personName, warehouseName],
  );

  if (selectedId) {
    return (
      <StocktakeDetailView
        id={selectedId}
        meEmail={meEmail}
        options={options}
        personName={personName}
        warehouseName={warehouseName}
        onBack={() => setSelectedId(null)}
        onChanged={invalidateAll}
      />
    );
  }

  return (
    <PageShell>
      <PageHeader
        icon={<ClipboardList />}
        title="Physical Stocktakes"
        subtitle="Snapshot warehouse stock levels, record physical counts with live variance previews, and reconcile approved adjustments."
        badge={<Badge tone="neutral">{counts.all}</Badge>}
        actions={
          (options?.canOperate || options?.canManage) ? (
            <Button size="sm" onClick={() => setStartOpen(true)}>
              <Plus className="h-4 w-4" /> Start stocktake
            </Button>
          ) : undefined
        }
        tabs={
          <SectionTabs<TabId>
            label="Stocktake views"
            value={tab}
            onChange={setTab}
            items={[
              {
                id: "active",
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    Open &amp; Counted
                    {counts.active > 0 && <Badge tone="warn">{counts.active}</Badge>}
                  </span>
                ),
              },
              { id: "reconciled", label: `Reconciled (${counts.reconciled})` },
              { id: "all", label: `All Sessions (${counts.all})` },
            ]}
          />
        }
      />

      <PageBody flush>
        <FilterBar>
          <Field label="Search" htmlFor="st-search" className="min-w-[200px] flex-1">
            <Input
              id="st-search"
              placeholder="Count no, warehouse, note, counter…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <Field label="Warehouse" htmlFor="st-wh" className="min-w-[180px]">
            <Select id="st-wh" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
              <option value="">All warehouses</option>
              {(options?.warehouses ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>

        {listQuery.error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {listQuery.error.message}
          </p>
        )}

        {listQuery.isLoading ? (
          <TableSkeleton rows={6} />
        ) : !listQuery.error ? (
          <DataGrid
            flush
            id="inventory-stocktakes"
            columns={columns}
            rows={filtered}
            rowKey={(s) => s.id}
            onRowOpen={(s) => setSelectedId(s.id)}
            toolbarLeft={
              <span className="text-xs font-medium tabular-nums text-muted">
                {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "session" : "sessions"}
              </span>
            }
            empty={
              <EmptyState
                compact
                icon={<ClipboardList />}
                title="No stocktake sessions in this view"
                description={
                  search || warehouseFilter
                    ? "Try clearing your search or warehouse filter."
                    : "Start a physical stocktake to snapshot current warehouse balances and record shelf counts."
                }
                action={
                  !search && !warehouseFilter && (options?.canOperate || options?.canManage) ? (
                    <Button size="sm" onClick={() => setStartOpen(true)}>
                      <Plus className="h-4 w-4" /> Start stocktake
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        ) : null}
      </PageBody>

      {startOpen && options && (
        <StartStocktakeDialog
          options={options}
          defaultEntityId={defaultEntityId}
          onClose={() => setStartOpen(false)}
          onCreated={(st) => {
            invalidateAll();
            setStartOpen(false);
            setSelectedId(st.id);
            toast(`Stocktake ${st.countNo} opened with system snapshot.`);
          }}
        />
      )}
    </PageShell>
  );
}

function StartStocktakeDialog({
  options,
  defaultEntityId,
  onClose,
  onCreated,
}: {
  options: InvOptions;
  defaultEntityId: string;
  onClose: () => void;
  onCreated: (st: InvStocktake) => void;
}) {
  const entities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const u of options.units) {
      if (!seen.has(u.legalId)) seen.set(u.legalId, u.path[0] || u.name);
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [options.units]);

  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || "");
  const [warehouseId, setWarehouseId] = useState(() => {
    const w = options.warehouses.find((x) => x.active && (x.entityId === defaultEntityId || x.isShared));
    return w?.id || options.warehouses[0]?.id || "";
  });
  const [note, setNote] = useState("");

  const availableWarehouses = useMemo(
    () => options.warehouses.filter((w) => w.active && (!entityId || w.entityId === entityId || w.isShared)),
    [options.warehouses, entityId],
  );

  const selectedEntity = entities.find((e) => e.id === entityId);
  const selectedWarehouse = availableWarehouses.find((w) => w.id === warehouseId);

  const startMut = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/stocktakes", {
        body: { entityId, warehouseId, note: note.trim() },
      }),
    onSuccess: (st) => onCreated(st),
  });

  const steps: StepModalStep[] = [
    {
      id: "scope",
      title: "Scope & warehouse",
      subtitle: "Select the company and warehouse to snapshot for physical counting.",
      validate: () => {
        if (!entityId) return "Choose the company.";
        if (!warehouseId) return "Choose the warehouse to count.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Company" htmlFor="nst-entity">
              <Select
                id="nst-entity"
                value={entityId}
                onChange={(e) => {
                  setEntityId(e.target.value);
                  setWarehouseId("");
                }}
              >
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Warehouse" htmlFor="nst-wh">
              <Select id="nst-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Select warehouse…</option>
                {availableWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Session note" htmlFor="nst-note" hint="Optional — e.g. Q4 cycle count or year-end physical audit.">
            <Textarea
              id="nst-note"
              className="min-h-20"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
      ),
    },
    {
      id: "confirm",
      title: "Confirm snapshot",
      subtitle: "Review the count session scope before taking a system stock snapshot.",
      content: (
        <div className="grid gap-4">
          <dl className="grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Company</dt>
              <dd className="mt-0.5 font-medium text-text">{selectedEntity?.name || "—"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Warehouse</dt>
              <dd className="mt-0.5 font-medium text-text">
                {selectedWarehouse ? `${selectedWarehouse.name} (${selectedWarehouse.code})` : "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Session note</dt>
              <dd className="mt-0.5 text-text">{note.trim() || "—"}</dd>
            </div>
          </dl>

          <p className="rounded-lg border border-border bg-surface-2/30 px-3.5 py-2.5 text-xs text-muted">
            Opening this stocktake captures current system quantities for every stocked item in the selected warehouse. No stock adjustments are posted until counts are submitted and reconciled by an approver.
          </p>

          {startMut.error && (
            <p role="alert" className="text-sm text-danger">
              {startMut.error.message}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Start physical stocktake"
      description="Snapshots current system quantities for every stocked item in the selected warehouse."
      size="md"
      steps={steps}
      loading={startMut.isPending}
      finishLabel="Open count session"
      onFinish={async () => {
        await startMut.mutateAsync().catch(() => undefined);
      }}
    />
  );
}

function StocktakeDetailView({
  id,
  meEmail,
  options,
  personName,
  warehouseName,
  onBack,
  onChanged,
}: {
  id: string;
  meEmail: string;
  options?: InvOptions;
  personName: (email?: string | null) => string;
  warehouseName: (st: InvStocktake) => string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const detailQuery = useQuery({
    queryKey: ["inventory", "stocktake", id],
    queryFn: () => api("GET /api/inventory/stocktakes/:id", { params: { id } }),
  });

  const st = detailQuery.data;
  const [countsMap, setCountsMap] = useState<Record<string, string>>({});
  const [reasonsMap, setReasonsMap] = useState<Record<string, string>>({});
  const [submitNote, setSubmitNote] = useState("");
  const [approveNote, setApproveNote] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    if (!st?.lines) return;
    setCountsMap((prev) => {
      const next = { ...prev };
      for (const l of st.lines ?? []) {
        if (next[l.id] === undefined) {
          next[l.id] = l.qtyCounted !== null ? String(l.qtyCounted) : String(l.qtySystem);
        }
      }
      return next;
    });
    setReasonsMap((prev) => {
      const next = { ...prev };
      for (const l of st.lines ?? []) {
        if (next[l.id] === undefined) {
          next[l.id] = l.reason || "";
        }
      }
      return next;
    });
  }, [st?.id, st?.lines]);

  const refresh = (updated: InvStocktake) => {
    qc.setQueryData(["inventory", "stocktake", id], updated);
    onChanged();
  };

  const countMut = useMutation({
    mutationFn: () => {
      const lines = (st?.lines ?? []).map((l) => ({
        lineId: l.id,
        qtyCounted: Number(countsMap[l.id] ?? l.qtySystem),
        reason: (reasonsMap[l.id] ?? "").trim(),
      }));
      return api("POST /api/inventory/stocktakes/:id/count", {
        params: { id },
        body: { lines, note: submitNote.trim() },
      });
    },
    onSuccess: (u) => {
      refresh(u);
      toast(`Physical counts submitted for ${u.countNo}.`);
    },
  });

  const approveMut = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/stocktakes/:id/approve", {
        params: { id },
        body: { note: approveNote.trim() },
      }),
    onSuccess: (u) => {
      refresh(u);
      toast(`Stocktake ${u.countNo} reconciled and variance movements posted.`);
    },
  });

  const cancelMut = useMutation({
    mutationFn: () => api("POST /api/inventory/stocktakes/:id/cancel", { params: { id } }),
    onSuccess: (u) => {
      setConfirmCancel(false);
      refresh(u);
      toast(`Stocktake ${u.countNo} cancelled.`);
    },
  });

  const lines = st?.lines ?? [];
  const canCount = Boolean(st && st.status === "open" && (options?.canOperate || options?.canManage));
  const isCounter = Boolean(st?.countedBy && st.countedBy.toLowerCase() === meEmail);
  const canApprove = Boolean(st && st.status === "counted" && options?.canManage && !isCounter);
  const canCancel = Boolean(st && (st.status === "open" || st.status === "counted") && options?.canManage);

  const summary = useMemo(() => {
    let varianceLines = 0;
    let netQty = 0;
    let netValuePesewas = 0;
    for (const l of lines) {
      const counted = canCount
        ? Number(countsMap[l.id] ?? l.qtySystem)
        : (l.qtyCounted ?? l.qtySystem);
      const v = Number.isFinite(counted) ? counted - l.qtySystem : 0;
      if (v !== 0) varianceLines++;
      netQty += v;
      netValuePesewas += Math.round(v * l.unitCostPesewas);
    }
    return { totalLines: lines.length, varianceLines, netQty, netValuePesewas };
  }, [lines, countsMap, canCount]);

  function handleSubmitCounts() {
    setValidationError("");
    if (lines.length === 0) return setValidationError("This stocktake has no items to count.");
    for (const l of lines) {
      const raw = countsMap[l.id];
      const val = Number(raw);
      if (raw === "" || !Number.isFinite(val) || val < 0) {
        return setValidationError(`Enter a valid non-negative count for ${l.itemName || l.sku || l.itemId}.`);
      }
    }
    countMut.mutate();
  }

  const anyError = validationError || countMut.error?.message || approveMut.error?.message || cancelMut.error?.message;

  return (
    <PageShell>
      <PageHeader
        icon={<ClipboardList />}
        title={st ? <span className="font-mono">{st.countNo}</span> : "Stocktake session"}
        badge={st ? <Badge tone={STATUS_TONE[st.status]}>{INV_STOCKTAKE_STATUS_LABEL[st.status]}</Badge> : undefined}
        subtitle={
          st
            ? `${warehouseName(st)} · Opened ${formatDateTime(st.createdAt)}${st.note ? ` · ${st.note}` : ""}`
            : undefined
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" /> Back to stocktakes
            </Button>
            {st && canCancel && !confirmCancel && (
              <Button variant="secondary" size="sm" onClick={() => setConfirmCancel(true)}>
                <Ban className="h-4 w-4" /> Cancel session
              </Button>
            )}
          </>
        }
      />

      <PageBody flush>
        {detailQuery.isLoading && <TableSkeleton rows={6} />}
        {detailQuery.error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {detailQuery.error.message}
          </p>
        )}

        {st && (
          <>
            {confirmCancel && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm">
                <span className="text-danger">Cancel stocktake {st.countNo}? No stock adjustments will be posted.</span>
                <div className="cx-actions flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setConfirmCancel(false)}>
                    Keep open
                  </Button>
                  <Button variant="danger" size="sm" disabled={cancelMut.isPending} onClick={() => cancelMut.mutate()}>
                    Confirm cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Live variance summary */}
            <StatStrip cols={4}>
              <MetricTile label="Items in snapshot" value={summary.totalLines.toLocaleString("en-GB")} />
              <MetricTile
                label="Lines with variance"
                value={summary.varianceLines.toLocaleString("en-GB")}
                tone={summary.varianceLines > 0 ? "warn" : "ok"}
              />
              <MetricTile
                label="Net qty variance"
                value={summary.netQty > 0 ? `+${summary.netQty}` : String(summary.netQty)}
                tone={summary.netQty > 0 ? "ok" : summary.netQty < 0 ? "danger" : "default"}
              />
              <MetricTile
                label="Net value variance"
                value={formatMoneyPesewas(summary.netValuePesewas)}
                tone={summary.netValuePesewas > 0 ? "ok" : summary.netValuePesewas < 0 ? "danger" : "default"}
              />
            </StatStrip>

            {/* Audit actors */}
            {(st.countedBy || st.approvedBy) && (
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
                {st.countedBy && (
                  <span>
                    Counted by <strong className="text-text">{personName(st.countedBy)}</strong> on {formatDateTime(st.countedAt)}
                  </span>
                )}
                {st.approvedBy && (
                  <span>
                    Reconciled by <strong className="text-text">{personName(st.approvedBy)}</strong> on {formatDateTime(st.approvedAt)}
                  </span>
                )}
              </div>
            )}

            {/* SoD warning */}
            {st.status === "counted" && isCounter && (
              <p className="rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
                Segregation of duties: you submitted the physical count for this session, so another inventory manager or admin must approve and reconcile the variances.
              </p>
            )}

            {/* Lines table */}
            <FlatSection
              title="Count sheet"
              action={
                <span className="text-xs text-muted">
                  {canCount ? "Enter actual physical quantities counted on the shelf." : "Recorded counts vs system snapshot."}
                </span>
              }
            >
              {lines.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<ClipboardList />}
                    title="No stocked items in snapshot"
                    description="No stocked items were in this warehouse when the snapshot was taken."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Item</th>
                        <th className="px-3 py-2.5 text-right font-semibold">System qty</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Physical count</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Variance</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Variance value</th>
                        <th className="py-2.5 pl-3 font-semibold">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => {
                        const countedVal = canCount
                          ? Number(countsMap[l.id] ?? l.qtySystem)
                          : (l.qtyCounted ?? l.qtySystem);
                        const variance = Number.isFinite(countedVal) ? countedVal - l.qtySystem : 0;
                        const valueVar = Math.round(variance * l.unitCostPesewas);
                        return (
                          <tr key={l.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td data-stack-title="" className="py-2.5 pr-4">
                              <div className="font-medium text-text">{l.itemName || l.itemId}</div>
                              {l.sku && <div className="font-mono text-xs text-muted">{l.sku}</div>}
                            </td>
                            <td data-label="System qty" className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">
                              {l.qtySystem}
                            </td>
                            <td data-label="Physical count" className="px-3 py-2.5 text-right">
                              {canCount ? (
                                <Input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`Physical count for ${l.itemName || l.itemId}`}
                                  className="ml-auto h-9 w-28 text-right font-mono tabular-nums"
                                  value={countsMap[l.id] ?? String(l.qtySystem)}
                                  onChange={(e) => setCountsMap((p) => ({ ...p, [l.id]: e.target.value }))}
                                />
                              ) : (
                                <span className="font-mono tabular-nums">{l.qtyCounted ?? "—"}</span>
                              )}
                            </td>
                            <td
                              data-label="Variance"
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-mono font-medium tabular-nums ${
                                variance > 0 ? "text-success" : variance < 0 ? "text-danger" : "text-muted"
                              }`}
                            >
                              {variance > 0 ? `+${variance}` : variance}
                            </td>
                            <td
                              data-label="Variance value"
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums ${
                                valueVar > 0 ? "text-success" : valueVar < 0 ? "text-danger" : "text-muted"
                              }`}
                            >
                              {formatMoneyPesewas(valueVar)}
                            </td>
                            <td data-label="Reason" className="py-2.5 pl-3">
                              {canCount ? (
                                <Input
                                  placeholder={variance !== 0 ? "Explain variance…" : "Optional"}
                                  aria-label={`Variance reason for ${l.itemName || l.itemId}`}
                                  className="h-9 min-w-[160px]"
                                  value={reasonsMap[l.id] ?? ""}
                                  onChange={(e) => setReasonsMap((p) => ({ ...p, [l.id]: e.target.value }))}
                                />
                              ) : (
                                <span className="text-muted">{l.reason || "—"}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </FlatSection>

            {anyError && (
              <p role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
                {anyError}
              </p>
            )}

            {/* Submit counts panel */}
            {canCount && lines.length > 0 && (
              <FlatSection title="Submit physical counts" padded>
                <div className="grid max-w-3xl gap-3">
                  <Field label="Count submission note" htmlFor="st-sub-note">
                    <Input
                      id="st-sub-note"
                      placeholder="Optional summary of count findings"
                      value={submitNote}
                      onChange={(e) => setSubmitNote(e.target.value)}
                    />
                  </Field>
                  <div className="cx-actions flex justify-end">
                    <Button disabled={countMut.isPending} onClick={handleSubmitCounts}>
                      <Save className="h-4 w-4" /> Submit physical counts
                    </Button>
                  </div>
                </div>
              </FlatSection>
            )}

            {/* Manager approve & reconcile panel */}
            {canApprove && (
              <FlatSection title="Approve & reconcile variances" padded>
                <div className="grid max-w-3xl gap-3">
                  <Field
                    label="Reconciliation approval note"
                    htmlFor="st-app-note"
                    hint="Approving posts immutable stocktake variance movements to the stock ledger and updates warehouse stock levels."
                  >
                    <Input
                      id="st-app-note"
                      placeholder="Optional manager approval note"
                      value={approveNote}
                      onChange={(e) => setApproveNote(e.target.value)}
                    />
                  </Field>
                  <div className="cx-actions flex justify-end">
                    <Button disabled={approveMut.isPending} onClick={() => approveMut.mutate()}>
                      <CheckCircle2 className="h-4 w-4" /> Approve &amp; reconcile variances
                    </Button>
                  </div>
                </div>
              </FlatSection>
            )}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

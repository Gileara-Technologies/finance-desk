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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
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
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      {/* Zone 1: Heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Physical Stocktakes</h1>
          <p className="mt-1 text-sm text-muted">
            Snapshot warehouse stock levels, record physical counts with live variance previews, and reconcile approved adjustments.
          </p>
        </div>
        {(options?.canOperate || options?.canManage) && (
          <div className="cx-actions">
            <Button onClick={() => setStartOpen(true)}>
              <Plus className="h-4 w-4" /> Start stocktake
            </Button>
          </div>
        )}
      </div>

      {/* Zone 2: Sections */}
      <div className="mt-5">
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
      </div>

      {/* Zones 3 & 4: Fields */}
      <Toolbar>
        <Field label="Search" htmlFor="st-search" className="cx-wide min-w-[200px] flex-1">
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
      </Toolbar>

      {/* Zone 5: Records */}
      {listQuery.error && (
        <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
          {listQuery.error.message}
        </p>
      )}

      <Card className="mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3 font-semibold">Session</th>
              <th className="px-4 py-3 font-semibold">Warehouse</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Counted by</th>
              <th className="px-4 py-3 font-semibold">Approved by</th>
              <th className="px-4 py-3 text-right font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {listQuery.isLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  Loading stocktake sessions…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  No stocktake sessions in this view.
                </td>
              </tr>
            ) : (
              filtered.map((s) => {
                const actionLabel =
                  s.status === "open"
                    ? "Enter counts"
                    : s.status === "counted"
                      ? "Review variances"
                      : "View report";
                return (
                  <tr
                    key={s.id}
                    className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-2/60"
                    onClick={() => setSelectedId(s.id)}
                  >
                    <td data-stack-title="" className="px-4 py-3">
                      <div className="font-mono text-sm font-semibold text-text">{s.countNo}</div>
                      {s.note && <div className="mt-0.5 text-xs text-muted">{s.note}</div>}
                    </td>
                    <td data-label="Warehouse" className="px-4 py-3">
                      {warehouseName(s)}
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge tone={STATUS_TONE[s.status]}>{INV_STOCKTAKE_STATUS_LABEL[s.status]}</Badge>
                    </td>
                    <td data-label="Counted by" className="px-4 py-3">
                      {personName(s.countedBy)}
                    </td>
                    <td data-label="Approved by" className="px-4 py-3">
                      {personName(s.approvedBy)}
                    </td>
                    <td
                      data-actions=""
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button variant="secondary" size="sm" onClick={() => setSelectedId(s.id)}>
                        {actionLabel}
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
      </Card>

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
    </div>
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
  const [validationError, setValidationError] = useState("");

  const availableWarehouses = useMemo(
    () => options.warehouses.filter((w) => w.active && (!entityId || w.entityId === entityId || w.isShared)),
    [options.warehouses, entityId],
  );

  const startMut = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/stocktakes", {
        body: { entityId, warehouseId, note: note.trim() },
      }),
    onSuccess: (st) => onCreated(st),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError("");
    if (!entityId) return setValidationError("Choose the company.");
    if (!warehouseId) return setValidationError("Choose the warehouse to count.");
    startMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Start physical stocktake"
      description="Snapshots current system quantities for every stocked item in the selected warehouse."
    >
      <form className="grid gap-4" onSubmit={handleSubmit}>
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

        {(validationError || startMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || startMut.error?.message}
          </p>
        )}

        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={startMut.isPending}>
            <ClipboardList className="h-4 w-4" /> Open count session
          </Button>
        </div>
      </form>
    </Dialog>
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
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> Back to stocktakes
      </button>

      {detailQuery.isLoading && <p className="mt-6 text-sm text-muted">Loading stocktake session…</p>}
      {detailQuery.error && <p className="mt-6 text-sm text-danger">{detailQuery.error.message}</p>}

      {st && (
        <>
          {/* Heading */}
          <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-mono text-2xl font-semibold">{st.countNo}</h1>
                <Badge tone={STATUS_TONE[st.status]}>{INV_STOCKTAKE_STATUS_LABEL[st.status]}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">
                {warehouseName(st)} · Opened {formatDateTime(st.createdAt)}
                {st.note ? ` · ${st.note}` : ""}
              </p>
            </div>
            {canCancel && !confirmCancel && (
              <div className="cx-actions">
                <Button variant="secondary" onClick={() => setConfirmCancel(true)}>
                  <Ban className="h-4 w-4" /> Cancel session
                </Button>
              </div>
            )}
          </div>

          {confirmCancel && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm">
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
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card>
              <CardBody className="py-3">
                <div className="text-xs uppercase tracking-wide text-muted">Items in snapshot</div>
                <div className="mt-1 text-xl font-semibold">{summary.totalLines}</div>
              </CardBody>
            </Card>
            <Card>
              <CardBody className="py-3">
                <div className="text-xs uppercase tracking-wide text-muted">Lines with variance</div>
                <div className={`mt-1 text-xl font-semibold ${summary.varianceLines > 0 ? "text-warn" : "text-text"}`}>
                  {summary.varianceLines}
                </div>
              </CardBody>
            </Card>
            <Card>
              <CardBody className="py-3">
                <div className="text-xs uppercase tracking-wide text-muted">Net qty variance</div>
                <div
                  className={`mt-1 text-xl font-semibold ${
                    summary.netQty > 0 ? "text-success" : summary.netQty < 0 ? "text-danger" : "text-text"
                  }`}
                >
                  {summary.netQty > 0 ? `+${summary.netQty}` : summary.netQty}
                </div>
              </CardBody>
            </Card>
            <Card>
              <CardBody className="py-3">
                <div className="text-xs uppercase tracking-wide text-muted">Net value variance</div>
                <div
                  className={`mt-1 text-xl font-semibold ${
                    summary.netValuePesewas > 0
                      ? "text-success"
                      : summary.netValuePesewas < 0
                        ? "text-danger"
                        : "text-text"
                  }`}
                >
                  {formatMoneyPesewas(summary.netValuePesewas)}
                </div>
              </CardBody>
            </Card>
          </div>

          {/* Audit actors */}
          {(st.countedBy || st.approvedBy) && (
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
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
            <p className="mt-4 rounded-md border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
              Segregation of duties: you submitted the physical count for this session, so another inventory manager or admin must approve and reconcile the variances.
            </p>
          )}

          {/* Lines table */}
          <Card className="mt-4 overflow-hidden">
            <CardHeader>
              <CardTitle>Count sheet</CardTitle>
              <span className="text-xs text-muted">
                {canCount ? "Enter actual physical quantities counted on the shelf." : "Recorded counts vs system snapshot."}
              </span>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-3 font-semibold">Item</th>
                  <th className="px-4 py-3 text-right font-semibold">System qty</th>
                  <th className="px-4 py-3 text-right font-semibold">Physical count</th>
                  <th className="px-4 py-3 text-right font-semibold">Variance</th>
                  <th className="px-4 py-3 text-right font-semibold">Variance value</th>
                  <th className="px-4 py-3 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      No stocked items were in this warehouse when the snapshot was taken.
                    </td>
                  </tr>
                ) : (
                  lines.map((l) => {
                    const countedVal = canCount
                      ? Number(countsMap[l.id] ?? l.qtySystem)
                      : (l.qtyCounted ?? l.qtySystem);
                    const variance = Number.isFinite(countedVal) ? countedVal - l.qtySystem : 0;
                    const valueVar = Math.round(variance * l.unitCostPesewas);
                    return (
                      <tr key={l.id} className="border-b border-border last:border-0">
                        <td data-stack-title="" className="px-4 py-3">
                          <div className="font-medium text-text">{l.itemName || l.itemId}</div>
                          {l.sku && <div className="font-mono text-xs text-muted">{l.sku}</div>}
                        </td>
                        <td data-label="System qty" className="px-4 py-3 text-right font-mono">
                          {l.qtySystem}
                        </td>
                        <td data-label="Physical count" className="px-4 py-3 text-right">
                          {canCount ? (
                            <Input
                              type="number"
                              min="0"
                              step="any"
                              aria-label={`Physical count for ${l.itemName || l.itemId}`}
                              className="ml-auto h-9 w-28 text-right font-mono"
                              value={countsMap[l.id] ?? String(l.qtySystem)}
                              onChange={(e) => setCountsMap((p) => ({ ...p, [l.id]: e.target.value }))}
                            />
                          ) : (
                            <span className="font-mono">{l.qtyCounted ?? "—"}</span>
                          )}
                        </td>
                        <td
                          data-label="Variance"
                          className={`px-4 py-3 text-right font-mono font-medium ${
                            variance > 0 ? "text-success" : variance < 0 ? "text-danger" : "text-muted"
                          }`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td
                          data-label="Variance value"
                          className={`px-4 py-3 text-right font-mono ${
                            valueVar > 0 ? "text-success" : valueVar < 0 ? "text-danger" : "text-muted"
                          }`}
                        >
                          {formatMoneyPesewas(valueVar)}
                        </td>
                        <td data-label="Reason" className="px-4 py-3">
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
                  })
                )}
              </tbody>
            </table>
            </div>
          </Card>

          {anyError && (
            <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
              {anyError}
            </p>
          )}

          {/* Submit counts panel */}
          {canCount && lines.length > 0 && (
            <Card className="mt-4">
              <CardBody className="grid gap-3">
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
              </CardBody>
            </Card>
          )}

          {/* Manager approve & reconcile panel */}
          {canApprove && (
            <Card className="mt-4">
              <CardBody className="grid gap-3">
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
              </CardBody>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

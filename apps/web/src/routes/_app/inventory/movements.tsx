import {
  INV_GRN_STATUS_LABEL,
  INV_MOVEMENT_TYPE_LABEL,
  INV_TRANSFER_STATUS_LABEL,
  InvGrnStatus,
  InvMovementType,
  InvTransferStatus,
  type InvGrn,
  type InvItem,
  type InvStockMovement,
  type InvTransfer,
  type InvWarehouse,
  type PurchaseOrder,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { exportCsv } from "@/lib/export";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

const MovementsTab = z.enum(["grns", "transfers", "ledger", "adjustments"]);
type MovementsTab = z.infer<typeof MovementsTab>;

export const Route = createFileRoute("/_app/inventory/movements")({
  validateSearch: z.object({
    tab: MovementsTab.optional(),
  }),
  component: InventoryMovementsPage,
});

const TABS: { id: MovementsTab; label: string }[] = [
  { id: "grns", label: "Goods receipts (GRN)" },
  { id: "transfers", label: "Transfers" },
  { id: "ledger", label: "Stock ledger" },
  { id: "adjustments", label: "Adjustments" },
];

const GRN_TONE: Record<InvGrnStatus, "warn" | "ok"> = {
  draft: "warn",
  posted: "ok",
};

const TRANSFER_TONE: Record<InvTransferStatus, "neutral" | "warn" | "ok" | "danger"> = {
  draft: "neutral",
  in_transit: "warn",
  completed: "ok",
  cancelled: "danger",
};

const MOVEMENT_TONE: Record<InvMovementType, "ok" | "warn" | "danger" | "neutral"> = {
  grn_in: "ok",
  transfer_in: "ok",
  return_in: "ok",
  issue_out: "neutral",
  transfer_out: "warn",
  adjustment: "warn",
  write_off: "danger",
  stocktake_variance: "warn",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function ghs(pesewas?: number | null) {
  const n = Number(pesewas ?? 0) / 100;
  return `GHS ${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtQty(n: number) {
  return Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { maximumFractionDigits: 3 });
}

function formatDay(iso?: string | null) {
  if (!iso) return "—";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function formatDateTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatDay(iso);
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function InventoryMovementsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const unit = useCurrentUnit();
  const unitId = unit?.id ?? "";
  const tab: MovementsTab = search.tab ?? "grns";

  const optionsQuery = useQuery({
    queryKey: ["inventory", "options", unitId],
    queryFn: () => api("GET /api/inventory/options", { unit: unitId || undefined }),
    staleTime: 60_000,
  });

  const options = optionsQuery.data;
  const companies = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const u of options?.units ?? []) {
      if (!map.has(u.legalId)) {
        const legal = options?.units.find((x) => x.id === u.legalId);
        map.set(u.legalId, { id: u.legalId, name: legal?.name ?? u.name });
      }
    }
    return [...map.values()];
  }, [options?.units]);

  const defaultEntityId = useMemo(() => {
    const match = options?.units.find((u) => u.id === unitId);
    return match?.legalId ?? companies[0]?.id ?? unitId;
  }, [options?.units, unitId, companies]);

  const [selectedEntityId, setSelectedEntityId] = useState("");
  const entityId = selectedEntityId || defaultEntityId;
  const canOperate = options?.canOperate ?? false;
  const canManage = options?.canManage ?? false;

  const warehousesQuery = useQuery({
    queryKey: ["inventory", "warehouses", entityId],
    queryFn: () => api("GET /api/inventory/warehouses", { unit: entityId || undefined }),
    enabled: Boolean(entityId),
  });

  const allWarehousesQuery = useQuery({
    queryKey: ["inventory", "warehouses", "allEntities"],
    queryFn: () => api("GET /api/inventory/warehouses", { unit: entityId || undefined, query: { allEntities: "1" } }),
    enabled: Boolean(entityId),
  });

  const itemsQuery = useQuery({
    queryKey: ["inventory", "items", entityId],
    queryFn: () => api("GET /api/inventory/items", { unit: entityId || undefined }),
    enabled: Boolean(entityId),
  });

  const warehouses = warehousesQuery.data?.warehouses ?? options?.warehouses ?? [];
  const allWarehouses = allWarehousesQuery.data?.warehouses ?? warehouses;
  const items = itemsQuery.data?.items ?? [];

  const setTab = (next: MovementsTab) => {
    void navigate({ search: (s) => ({ ...s, tab: next === "grns" ? undefined : next }), replace: true });
  };

  return (
    <PageShell>
      <PageHeader
        icon={<Truck />}
        title="Movements & GRNs"
        tabs={<SectionTabs label="Inventory movements sections" items={TABS} value={tab} onChange={setTab} />}
      />

      <PageBody flush>
        {optionsQuery.error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {errText(optionsQuery.error)}
          </p>
        )}

        {tab === "grns" && (
          <GrnsTab
            entityId={entityId}
            unitId={unitId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            warehouses={warehouses}
            items={items}
            canOperate={canOperate}
          />
        )}
        {tab === "transfers" && (
          <TransfersTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            warehouses={allWarehouses}
            items={items}
            canOperate={canOperate}
          />
        )}
        {tab === "ledger" && (
          <StockLedgerTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            warehouses={warehouses}
            items={items}
            unit={unit}
          />
        )}
        {tab === "adjustments" && (
          <AdjustmentsTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            warehouses={warehouses}
            items={items}
            canOperate={canOperate}
            canManage={canManage}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Goods Receipts (GRN)
// ---------------------------------------------------------------------------

function GrnsTab({
  entityId,
  unitId,
  companies,
  onEntityChange,
  warehouses,
  items,
  canOperate,
}: {
  entityId: string;
  unitId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  warehouses: InvWarehouse[];
  items: InvItem[];
  canOperate: boolean;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);

  const grnsQuery = useQuery({
    queryKey: ["inventory", "grns", entityId, warehouseFilter, statusFilter],
    queryFn: () =>
      api("GET /api/inventory/grns", {
        unit: entityId || undefined,
        query: {
          warehouseId: warehouseFilter || undefined,
          status: statusFilter || undefined,
        },
      }),
    enabled: Boolean(entityId),
  });

  const grns = grnsQuery.data?.grns ?? [];
  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return grns.filter((g) => {
      if (warehouseFilter && g.warehouseId !== warehouseFilter) return false;
      if (statusFilter && g.status !== statusFilter) return false;
      if (!needle) return true;
      return (
        g.grnNo.toLowerCase().includes(needle) ||
        g.supplierName.toLowerCase().includes(needle) ||
        g.deliveryNoteNo.toLowerCase().includes(needle) ||
        (g.purchaseOrderId ?? "").toLowerCase().includes(needle) ||
        (g.warehouseName ?? "").toLowerCase().includes(needle)
      );
    });
  }, [grns, deferredQ, warehouseFilter, statusFilter]);

  const columns = useMemo<DataGridColumn<InvGrn>[]>(
    () => [
      {
        key: "grnNo",
        header: "GRN",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (g) => g.grnNo,
        minWidth: 160,
        render: (g) => (
          <div>
            <span className="font-mono font-medium text-text">{g.grnNo}</span>
            {g.deliveryNoteNo && <span className="block text-xs text-muted">DN: {g.deliveryNoteNo}</span>}
          </div>
        ),
      },
      {
        key: "warehouse",
        header: "Warehouse",
        sortable: true,
        sortValue: (g) => g.warehouseName || g.warehouseId,
        width: 165,
        minWidth: 120,
        render: (g) => <span>{g.warehouseName || g.warehouseId}</span>,
      },
      {
        key: "supplier",
        header: "Supplier / PO",
        sortable: true,
        sortValue: (g) => g.supplierName || "",
        minWidth: 170,
        render: (g) => (
          <div>
            <span>{g.supplierName || "Direct receipt"}</span>
            {g.purchaseOrderId && <span className="block font-mono text-xs text-muted">PO {g.purchaseOrderId}</span>}
          </div>
        ),
      },
      {
        key: "receivedOn",
        header: "Received on",
        sortable: true,
        sortValue: (g) => g.receivedOn,
        width: 150,
        minWidth: 120,
        render: (g) => (
          <div className="whitespace-nowrap text-muted">
            {formatDay(g.receivedOn)}
            <span className="block text-xs">{g.receivedBy}</span>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (g) => g.status,
        width: 105,
        minWidth: 90,
        render: (g) => <Badge tone={GRN_TONE[g.status]}>{INV_GRN_STATUS_LABEL[g.status]}</Badge>,
      },
      {
        key: "actions",
        header: "Actions",
        align: "right",
        hideable: false,
        width: 140,
        minWidth: 110,
        render: (g) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation();
              setViewingId(g.id);
            }}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden /> {g.status === "draft" && canOperate ? "Review & post" : "View"}
          </Button>
        ),
      },
    ],
    [canOperate],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canOperate ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New GRN
            </Button>
          ) : undefined
        }
      >
        <Field label="Search" htmlFor="grn-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="grn-search"
              type="search"
              aria-label="Search goods receipts"
              placeholder="Search by GRN no, supplier or delivery note"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="grn-company">
            <Select id="grn-company" value={entityId} onChange={(e) => { onEntityChange(e.target.value); setWarehouseFilter(""); }}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Warehouse" htmlFor="grn-wh">
          <Select id="grn-wh" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
            <option value="">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor="grn-status">
          <Select id="grn-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {InvGrnStatus.options.map((s) => (
              <option key={s} value={s}>{INV_GRN_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        </Field>
      </FilterBar>

      {grnsQuery.error && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errText(grnsQuery.error)}
        </p>
      )}
      {grnsQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !grnsQuery.error ? (
        <DataGrid
          flush
          id="inventory-grns"
          columns={columns}
          rows={filtered}
          rowKey={(g) => g.id}
          onRowOpen={(g) => setViewingId(g.id)}
          toolbarLeft={
            <span className="text-xs font-medium tabular-nums text-muted">
              {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "receipt" : "receipts"}
            </span>
          }
          empty={
            <EmptyState
              compact
              icon={<ClipboardCheck />}
              title={q || warehouseFilter || statusFilter ? "No goods receipts match your filters" : "No goods receipts yet"}
              description={
                q || warehouseFilter || statusFilter
                  ? "Try clearing your search, warehouse, or status filter."
                  : "Create a GRN when supplier stock arrives."
              }
              action={
                canOperate && !q && !warehouseFilter && !statusFilter ? (
                  <Button size="sm" onClick={() => setCreating(true)}>
                    <Plus className="h-4 w-4" aria-hidden /> New GRN
                  </Button>
                ) : undefined
              }
            />
          }
        />
      ) : null}

      {creating && (
        <CreateGrnDialog
          entityId={entityId}
          unitId={unitId}
          warehouses={warehouses}
          items={items}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}

      {viewingId && (
        <ViewGrnDialog
          grnId={viewingId}
          canOperate={canOperate}
          onClose={() => setViewingId(null)}
          onPosted={() => {
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}
    </div>
  );
}

interface GrnDraftLine {
  itemId: string;
  qtyExpected: string;
  qtyReceived: string;
  qtyRejected: string;
  unitCostGhs: string;
  batchNo: string;
  expiryOn: string;
  createAsset: boolean;
}

function emptyGrnLine(defaultItemId = ""): GrnDraftLine {
  return {
    itemId: defaultItemId,
    qtyExpected: "",
    qtyReceived: "1",
    qtyRejected: "0",
    unitCostGhs: "0.00",
    batchNo: "",
    expiryOn: "",
    createAsset: false,
  };
}

function CreateGrnDialog({
  entityId,
  unitId,
  warehouses,
  items,
  onClose,
  onCreated,
}: {
  entityId: string;
  unitId: string;
  warehouses: InvWarehouse[];
  items: InvItem[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [purchaseOrderId, setPurchaseOrderId] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [deliveryNoteNo, setDeliveryNoteNo] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<GrnDraftLine[]>(() => [emptyGrnLine(items[0]?.id ?? "")]);
  const [postNow, setPostNow] = useState(true);
  const [formError, setFormError] = useState("");

  // Optional list of Procurement POs (silently falls back to manual reference if user lacks Procurement access)
  const posQuery = useQuery({
    queryKey: ["inventory", "po-picker", unitId],
    queryFn: () =>
      api("GET /api/purchase-orders", { unit: unitId || undefined })
        .then((res) => res.orders.filter((o) => o.status === "approved" || o.status === "received"))
        .catch(() => [] as PurchaseOrder[]),
    staleTime: 60_000,
  });
  const openPos = posQuery.data ?? [];

  const handlePoChange = (poId: string) => {
    setPurchaseOrderId(poId);
    const chosen = openPos.find((o) => o.id === poId);
    if (chosen?.supplier?.name && !supplierName) {
      setSupplierName(chosen.supplier.name);
    }
  };

  const updateLine = (idx: number, patch: Partial<GrnDraftLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const removeLine = (idx: number) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [emptyGrnLine(items[0]?.id ?? "")]));
  };

  const save = useMutation({
    mutationFn: async (postNow: boolean) => {
      if (!warehouseId) throw new Error("Choose the receiving warehouse.");
      const parsedLines = lines.map((l, idx) => {
        if (!l.itemId) throw new Error(`Choose an item on line ${idx + 1}.`);
        const qtyReceived = Number(l.qtyReceived);
        const qtyExpected = l.qtyExpected === "" ? qtyReceived : Number(l.qtyExpected);
        const qtyRejected = Number(l.qtyRejected || "0");
        const unitCost = Number(l.unitCostGhs || "0");
        if (!Number.isFinite(qtyReceived) || qtyReceived < 0) throw new Error(`Use a valid received quantity on line ${idx + 1}.`);
        if (!Number.isFinite(qtyExpected) || qtyExpected < 0) throw new Error(`Use a valid expected quantity on line ${idx + 1}.`);
        if (!Number.isFinite(qtyRejected) || qtyRejected < 0) throw new Error(`Use a valid rejected quantity on line ${idx + 1}.`);
        if (!Number.isFinite(unitCost) || unitCost < 0) throw new Error(`Use a valid unit cost in GHS on line ${idx + 1}.`);
        if (qtyReceived === 0 && qtyRejected === 0) throw new Error(`Enter a received or rejected quantity on line ${idx + 1}.`);
        return {
          itemId: l.itemId,
          qtyExpected,
          qtyReceived,
          qtyRejected,
          unitCostPesewas: Math.round(unitCost * 100),
          batchNo: l.batchNo.trim(),
          expiryOn: l.expiryOn || "",
          createAsset: l.createAsset,
        };
      });

      return api("POST /api/inventory/grns", {
        body: {
          entityId,
          warehouseId,
          purchaseOrderId: purchaseOrderId.trim() || null,
          supplierName: supplierName.trim(),
          deliveryNoteNo: deliveryNoteNo.trim(),
          receivedOn,
          note: note.trim(),
          lines: parsedLines,
          postNow,
        },
      });
    },
    onSuccess: (created) => {
      toast(created.status === "posted" ? `Posted ${created.grnNo} to stock.` : `Saved draft ${created.grnNo}.`);
      onCreated();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);
  const totalValuePesewas = useMemo(
    () =>
      lines.reduce((acc, l) => {
        const qty = Number(l.qtyReceived || "0");
        const cost = Number(l.unitCostGhs || "0");
        return acc + (Number.isFinite(qty) && Number.isFinite(cost) ? Math.round(qty * cost * 100) : 0);
      }, 0),
    [lines],
  );

  const steps: StepModalStep[] = [
    {
      id: "delivery",
      title: "Delivery details",
      subtitle: "Identify the receiving warehouse, delivery date, purchase order, and supplier.",
      validate: () => {
        if (!warehouseId) return "Choose the receiving warehouse.";
        return null;
      },
      content: (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Receiving warehouse *" htmlFor="cg-wh">
            <Select id="cg-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Choose warehouse</option>
              {warehouses.filter((w) => w.active).map((w) => (
                <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
              ))}
            </Select>
          </Field>
          <Field label="Received date" htmlFor="cg-date">
            <Input id="cg-date" type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </Field>
          {openPos.length > 0 ? (
            <Field label="Linked Purchase Order" htmlFor="cg-po">
              <Select id="cg-po" value={purchaseOrderId} onChange={(e) => handlePoChange(e.target.value)}>
                <option value="">No PO (direct receipt)</option>
                {openPos.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.number || po.id} — {po.supplier?.name || "Supplier"}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Purchase Order ref (optional)" htmlFor="cg-po-text">
              <Input id="cg-po-text" placeholder="Optional PO ID or number" value={purchaseOrderId} onChange={(e) => setPurchaseOrderId(e.target.value)} />
            </Field>
          )}
          <Field label="Supplier name" htmlFor="cg-sup">
            <Input id="cg-sup" maxLength={160} placeholder="Supplier or vendor name" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} />
          </Field>
          <Field label="Delivery note no." htmlFor="cg-dn">
            <Input id="cg-dn" maxLength={80} placeholder="Waybill / DN number" value={deliveryNoteNo} onChange={(e) => setDeliveryNoteNo(e.target.value)} />
          </Field>
          <Field label="Note" htmlFor="cg-note">
            <Input id="cg-note" maxLength={1000} placeholder="Condition on arrival or remarks" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      ),
    },
    {
      id: "lines",
      title: "Received lines",
      subtitle: "Add each item received, quantities, unit cost, and optional batch or asset flags.",
      validate: () => {
        for (let idx = 0; idx < lines.length; idx++) {
          const l = lines[idx];
          if (!l.itemId) return `Choose an item on line ${idx + 1}.`;
          const qtyReceived = Number(l.qtyReceived);
          const qtyExpected = l.qtyExpected === "" ? qtyReceived : Number(l.qtyExpected);
          const qtyRejected = Number(l.qtyRejected || "0");
          const unitCost = Number(l.unitCostGhs || "0");
          if (!Number.isFinite(qtyReceived) || qtyReceived < 0) return `Use a valid received quantity on line ${idx + 1}.`;
          if (!Number.isFinite(qtyExpected) || qtyExpected < 0) return `Use a valid expected quantity on line ${idx + 1}.`;
          if (!Number.isFinite(qtyRejected) || qtyRejected < 0) return `Use a valid rejected quantity on line ${idx + 1}.`;
          if (!Number.isFinite(unitCost) || unitCost < 0) return `Use a valid unit cost in GHS on line ${idx + 1}.`;
          if (qtyReceived === 0 && qtyRejected === 0) return `Enter a received or rejected quantity on line ${idx + 1}.`;
        }
        return null;
      },
      content: (
        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted tabular-nums">{lines.length} {lines.length === 1 ? "line" : "lines"}</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => setLines((prev) => [...prev, emptyGrnLine(items[0]?.id ?? "")])}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
            </Button>
          </div>
          {lines.map((line, idx) => {
            const chosenItem = items.find((it) => it.id === line.itemId);
            return (
              <div key={idx} className="grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">Line {idx + 1}</span>
                  {lines.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${idx + 1}`} onClick={() => removeLine(idx)}>
                      <Trash2 className="h-4 w-4 text-muted" />
                    </Button>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Item *" htmlFor={`grn-item-${idx}`} className="sm:col-span-2">
                    <Select
                      id={`grn-item-${idx}`}
                      value={line.itemId}
                      onChange={(e) => {
                        const it = items.find((x) => x.id === e.target.value);
                        updateLine(idx, {
                          itemId: e.target.value,
                          unitCostGhs: it && it.costWavgPesewas > 0 && line.unitCostGhs === "0.00" ? (it.costWavgPesewas / 100).toFixed(2) : line.unitCostGhs,
                        });
                      }}
                    >
                      <option value="">Choose item</option>
                      {items.filter((i) => i.active).map((i) => (
                        <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Qty expected" htmlFor={`grn-exp-${idx}`}>
                    <Input id={`grn-exp-${idx}`} type="number" min="0" step="any" placeholder={line.qtyReceived || "0"} value={line.qtyExpected} onChange={(e) => updateLine(idx, { qtyExpected: e.target.value })} />
                  </Field>
                  <Field label="Qty received *" htmlFor={`grn-rec-${idx}`}>
                    <Input id={`grn-rec-${idx}`} type="number" min="0" step="any" value={line.qtyReceived} onChange={(e) => updateLine(idx, { qtyReceived: e.target.value })} />
                  </Field>
                  <Field label="Qty rejected" htmlFor={`grn-rej-${idx}`}>
                    <Input id={`grn-rej-${idx}`} type="number" min="0" step="any" value={line.qtyRejected} onChange={(e) => updateLine(idx, { qtyRejected: e.target.value })} />
                  </Field>
                  <Field label="Unit cost (GHS) *" htmlFor={`grn-cost-${idx}`}>
                    <Input id={`grn-cost-${idx}`} type="number" min="0" step="0.01" value={line.unitCostGhs} onChange={(e) => updateLine(idx, { unitCostGhs: e.target.value })} />
                  </Field>
                  <Field label={chosenItem?.trackBatches ? "Batch no. *" : "Batch no."} htmlFor={`grn-batch-${idx}`}>
                    <Input id={`grn-batch-${idx}`} maxLength={80} placeholder="Optional lot / batch" value={line.batchNo} onChange={(e) => updateLine(idx, { batchNo: e.target.value })} />
                  </Field>
                  <Field label="Expiry date" htmlFor={`grn-expd-${idx}`}>
                    <Input id={`grn-expd-${idx}`} type="date" value={line.expiryOn} onChange={(e) => updateLine(idx, { expiryOn: e.target.value })} />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={line.createAsset}
                    onChange={(e) => updateLine(idx, { createAsset: e.target.checked })}
                  />
                  Register received item as a Fixed Asset upon posting
                </label>
              </div>
            );
          })}
        </div>
      ),
    },
    {
      id: "review",
      title: "Review & post",
      subtitle: "Verify the receipt details before saving as draft or posting directly to stock.",
      content: (
        <div className="grid gap-4">
          <dl className="grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Receiving warehouse</dt>
              <dd className="mt-0.5 font-medium text-text">{selectedWarehouse ? `${selectedWarehouse.name} (${selectedWarehouse.code})` : "—"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Received date</dt>
              <dd className="mt-0.5 tabular-nums text-text">{formatDay(receivedOn)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Supplier</dt>
              <dd className="mt-0.5 text-text">{supplierName.trim() || "Direct receipt"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Estimated total value</dt>
              <dd className="mt-0.5 font-mono font-medium tabular-nums text-text">{ghs(totalValuePesewas)}</dd>
            </div>
          </dl>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 text-right font-medium">Received</th>
                  <th className="px-3 py-2 text-right font-medium">Rejected</th>
                  <th className="px-3 py-2 text-right font-medium">Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => {
                  const it = items.find((x) => x.id === l.itemId);
                  return (
                    <tr key={idx} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-medium">{it ? `${it.sku} — ${it.name}` : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{l.qtyReceived || "0"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{l.qtyRejected || "0"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">{ghs(Math.round(Number(l.unitCostGhs || "0") * 100))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/40 px-3 py-2.5 text-sm">
            <input type="checkbox" checked={postNow} onChange={(e) => setPostNow(e.target.checked)} />
            <span>Post directly to stock now (uncheck to save as draft for later review)</span>
          </label>

          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="New Goods Receipt Note (GRN)"
      description="Record goods arriving at a warehouse. Posting updates stock balances and weighted-average cost."
      size="lg"
      steps={steps}
      loading={save.isPending}
      finishLabel={postNow ? "Save & post GRN" : "Save as draft"}
      onFinish={async () => {
        setFormError("");
        await save.mutateAsync(postNow).catch(() => undefined);
      }}
    />
  );
}

function ViewGrnDialog({
  grnId,
  canOperate,
  onClose,
  onPosted,
}: {
  grnId: string;
  canOperate: boolean;
  onClose: () => void;
  onPosted: () => void;
}) {
  const [confirmPost, setConfirmPost] = useState(false);

  const grnQuery = useQuery({
    queryKey: ["inventory", "grn", grnId],
    queryFn: () => api("GET /api/inventory/grns/:id", { params: { id: grnId } }),
  });

  const postGrn = useMutation({
    mutationFn: () => api("POST /api/inventory/grns/:id/post", { params: { id: grnId } }),
    onSuccess: (posted: InvGrn) => {
      toast(`Posted ${posted.grnNo} into stock.`);
      onPosted();
      onClose();
    },
    onError: (e) => toast(errText(e), "warn"),
  });

  const grn = grnQuery.data;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={grn ? `GRN ${grn.grnNo}` : "Goods Receipt Note"}
      description={grn ? `${grn.warehouseName || grn.warehouseId} · ${INV_GRN_STATUS_LABEL[grn.status]}` : undefined}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
          <div className="flex items-center gap-2">
            {grn && grn.status === "draft" && canOperate && !confirmPost && (
              <Button type="button" onClick={() => setConfirmPost(true)}>
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Post GRN to stock
              </Button>
            )}
            {grn && grn.status === "draft" && canOperate && confirmPost && (
              <Button type="button" loading={postGrn.isPending} onClick={() => postGrn.mutate()}>
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Confirm post to stock
              </Button>
            )}
          </div>
        </>
      }
    >
      {grnQuery.isLoading && <TableSkeleton rows={4} />}
      {grnQuery.error && <p className="text-sm text-danger">{errText(grnQuery.error)}</p>}
      {grn && (
        <div className="grid gap-4">
          <div className="grid gap-2 rounded-lg border border-border bg-surface-2/50 p-3 text-xs sm:grid-cols-2">
            <div><span className="text-muted">Status:</span> <Badge tone={GRN_TONE[grn.status]}>{INV_GRN_STATUS_LABEL[grn.status]}</Badge></div>
            <div><span className="text-muted">Received on:</span> {formatDay(grn.receivedOn)}</div>
            <div><span className="text-muted">Supplier:</span> {grn.supplierName || "Direct receipt"}</div>
            <div><span className="text-muted">Delivery note:</span> {grn.deliveryNoteNo || "—"}</div>
            <div><span className="text-muted">PO ref:</span> {grn.purchaseOrderId || "—"}</div>
            <div><span className="text-muted">Received by:</span> {grn.receivedBy}</div>
            {grn.note && <div className="sm:col-span-2"><span className="text-muted">Note:</span> {grn.note}</div>}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="stack-table w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 text-right font-medium">Received</th>
                  <th className="px-3 py-2 text-right font-medium">Rejected</th>
                  <th className="px-3 py-2 text-right font-medium">Unit cost</th>
                  <th className="px-3 py-2 font-medium">Batch / Asset</th>
                </tr>
              </thead>
              <tbody>
                {(grn.lines ?? []).map((l) => (
                  <tr key={l.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2" data-stack-title>
                      <span className="font-medium">{l.itemName || l.itemId}</span>
                      {l.sku && <span className="block font-mono text-xs text-muted">{l.sku}</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-label="Received">{fmtQty(l.qtyReceived)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted" data-label="Rejected">{fmtQty(l.qtyRejected)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-label="Unit cost">{ghs(l.unitCostPesewas)}</td>
                    <td className="px-3 py-2 text-xs text-muted" data-label="Batch / Asset">
                      {l.batchNo ? `Batch ${l.batchNo}` : "—"}
                      {l.expiryOn ? ` · Exp ${formatDay(l.expiryOn)}` : ""}
                      {l.createAsset && <Badge tone="warn" className="ml-1">Fixed asset</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {postGrn.error && <p role="alert" className="text-sm text-danger">{errText(postGrn.error)}</p>}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Transfers
// ---------------------------------------------------------------------------

function TransfersTab({
  entityId,
  companies,
  onEntityChange,
  warehouses,
  items,
  canOperate,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  warehouses: InvWarehouse[];
  items: InvItem[];
  canOperate: boolean;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [statusFilter, setStatusFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [activeTransferId, setActiveTransferId] = useState<string | null>(null);

  const transfersQuery = useQuery({
    queryKey: ["inventory", "transfers", entityId, statusFilter],
    queryFn: () =>
      api("GET /api/inventory/transfers", {
        unit: entityId || undefined,
        query: {
          entityId: entityId || undefined,
          status: statusFilter || undefined,
        },
      }),
    enabled: Boolean(entityId),
  });

  const transfers = transfersQuery.data?.transfers ?? [];
  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (!needle) return true;
      return (
        t.transferNo.toLowerCase().includes(needle) ||
        (t.fromWarehouseName ?? "").toLowerCase().includes(needle) ||
        (t.toWarehouseName ?? "").toLowerCase().includes(needle) ||
        t.note.toLowerCase().includes(needle)
      );
    });
  }, [transfers, deferredQ, statusFilter]);

  const columns = useMemo<DataGridColumn<InvTransfer>[]>(
    () => [
      {
        key: "transferNo",
        header: "Transfer",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (t) => t.transferNo,
        minWidth: 170,
        render: (t) => {
          const interSub = t.fromEntityId !== t.toEntityId;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-medium text-text">{t.transferNo}</span>
                {interSub && <Badge tone="warn">Inter-subsidiary</Badge>}
              </div>
              <span className="block text-xs text-muted">{formatDay(t.createdAt)}</span>
            </div>
          );
        },
      },
      {
        key: "route",
        header: "Route",
        minWidth: 210,
        render: (t) => (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{t.fromWarehouseName || t.fromWarehouseId}</span>
            <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden />
            <span>{t.toWarehouseName || t.toWarehouseId}</span>
          </span>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (t) => t.status,
        width: 115,
        minWidth: 95,
        render: (t) => <Badge tone={TRANSFER_TONE[t.status]}>{INV_TRANSFER_STATUS_LABEL[t.status]}</Badge>,
      },
      {
        key: "dispatchedAt",
        header: "Dispatched",
        sortable: true,
        sortValue: (t) => t.dispatchedAt || "",
        width: 120,
        minWidth: 100,
        render: (t) => <span className="whitespace-nowrap text-muted">{formatDay(t.dispatchedAt)}</span>,
      },
      {
        key: "receivedAt",
        header: "Received",
        sortable: true,
        sortValue: (t) => t.receivedAt || "",
        width: 120,
        minWidth: 100,
        render: (t) => <span className="whitespace-nowrap text-muted">{formatDay(t.receivedAt)}</span>,
      },
      {
        key: "actions",
        header: "Actions",
        align: "right",
        hideable: false,
        width: 110,
        minWidth: 95,
        render: (t) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation();
              setActiveTransferId(t.id);
            }}
          >
            {t.status === "draft" && canOperate
              ? "Dispatch"
              : t.status === "in_transit" && canOperate
                ? "Receive"
                : "View"}
          </Button>
        ),
      },
    ],
    [canOperate],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canOperate ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New transfer
            </Button>
          ) : undefined
        }
      >
        <Field label="Search" htmlFor="trf-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="trf-search"
              type="search"
              aria-label="Search transfers"
              placeholder="Search by transfer no, warehouse or note"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="trf-company">
            <Select id="trf-company" value={entityId} onChange={(e) => onEntityChange(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Status" htmlFor="trf-status">
          <Select id="trf-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {InvTransferStatus.options.map((s) => (
              <option key={s} value={s}>{INV_TRANSFER_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        </Field>
      </FilterBar>

      {transfersQuery.error && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errText(transfersQuery.error)}
        </p>
      )}
      {transfersQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !transfersQuery.error ? (
        <DataGrid
          flush
          id="inventory-transfers"
          columns={columns}
          rows={filtered}
          rowKey={(t) => t.id}
          onRowOpen={(t) => setActiveTransferId(t.id)}
          toolbarLeft={
            <span className="text-xs font-medium tabular-nums text-muted">
              {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "transfer" : "transfers"}
            </span>
          }
          empty={
            <EmptyState
              compact
              icon={<Truck />}
              title={q || statusFilter ? "No transfers match your filters" : "No transfers yet"}
              description={
                q || statusFilter
                  ? "Try clearing your search or status filter."
                  : "Create a transfer to move stock between warehouses."
              }
              action={
                canOperate && !q && !statusFilter ? (
                  <Button size="sm" onClick={() => setCreating(true)}>
                    <Plus className="h-4 w-4" aria-hidden /> New transfer
                  </Button>
                ) : undefined
              }
            />
          }
        />
      ) : null}

      {creating && (
        <CreateTransferDialog
          entityId={entityId}
          warehouses={warehouses}
          items={items}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}

      {activeTransferId && (
        <TransferDetailDialog
          transferId={activeTransferId}
          canOperate={canOperate}
          onClose={() => setActiveTransferId(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}
    </div>
  );
}

interface TransferDraftLine {
  itemId: string;
  qtySent: string;
  note: string;
}

function CreateTransferDialog({
  entityId,
  warehouses,
  items,
  onClose,
  onCreated,
}: {
  entityId: string;
  warehouses: InvWarehouse[];
  items: InvItem[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const activeWarehouses = warehouses.filter((w) => w.active);
  const [fromWarehouseId, setFromWarehouseId] = useState(
    activeWarehouses.find((w) => w.entityId === entityId)?.id ?? activeWarehouses[0]?.id ?? "",
  );
  const [toWarehouseId, setToWarehouseId] = useState(
    activeWarehouses.find((w) => w.id !== (activeWarehouses.find((x) => x.entityId === entityId)?.id ?? activeWarehouses[0]?.id))?.id ?? "",
  );
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<TransferDraftLine[]>(() => [{ itemId: items[0]?.id ?? "", qtySent: "1", note: "" }]);
  const [formError, setFormError] = useState("");

  const fromWh = activeWarehouses.find((w) => w.id === fromWarehouseId);
  const toWh = activeWarehouses.find((w) => w.id === toWarehouseId);
  const isInterSub = Boolean(fromWh && toWh && fromWh.entityId !== toWh.entityId);

  const create = useMutation({
    mutationFn: async () => {
      if (!fromWh) throw new Error("Choose the source warehouse.");
      if (!toWh) throw new Error("Choose the destination warehouse.");
      if (fromWh.id === toWh.id) throw new Error("Source and destination warehouses must be different.");
      const parsedLines = lines.map((l, idx) => {
        if (!l.itemId) throw new Error(`Choose an item on line ${idx + 1}.`);
        const qtySent = Number(l.qtySent);
        if (!Number.isFinite(qtySent) || qtySent <= 0) throw new Error(`Enter a quantity greater than zero on line ${idx + 1}.`);
        return { itemId: l.itemId, qtySent, note: l.note.trim() };
      });
      return api("POST /api/inventory/transfers", {
        body: {
          fromEntityId: fromWh.entityId,
          fromWarehouseId: fromWh.id,
          toEntityId: toWh.entityId,
          toWarehouseId: toWh.id,
          note: note.trim(),
          lines: parsedLines,
        },
      });
    },
    onSuccess: (created: InvTransfer) => {
      toast(`Created transfer ${created.transferNo}. Dispatch it when goods leave the source store.`);
      onCreated();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const steps: StepModalStep[] = [
    {
      id: "route",
      title: "Route & notes",
      subtitle: "Choose source and destination warehouses for this stock movement.",
      validate: () => {
        if (!fromWh) return "Choose the source warehouse.";
        if (!toWh) return "Choose the destination warehouse.";
        if (fromWh.id === toWh.id) return "Source and destination warehouses must be different.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Source warehouse *" htmlFor="ct-from">
              <Select id="ct-from" value={fromWarehouseId} onChange={(e) => setFromWarehouseId(e.target.value)}>
                <option value="">Choose source</option>
                {activeWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code}){w.entityName ? ` · ${w.entityName}` : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Destination warehouse *" htmlFor="ct-to">
              <Select id="ct-to" value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}>
                <option value="">Choose destination</option>
                {activeWarehouses
                  .filter((w) => w.id !== fromWarehouseId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code}){w.entityName ? ` · ${w.entityName}` : ""}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>

          {isInterSub && (
            <p className="rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-xs text-warn">
              Inter-subsidiary transfer: stock ownership moves from {fromWh?.entityName || fromWh?.entityId} to {toWh?.entityName || toWh?.entityId} upon destination receipt.
            </p>
          )}

          <Field label="Transfer note" htmlFor="ct-note">
            <Input id="ct-note" maxLength={1000} placeholder="Dispatch reference, vehicle or reason" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      ),
    },
    {
      id: "lines",
      title: "Items to transfer",
      subtitle: "Specify each SKU and quantity to move between warehouses.",
      validate: () => {
        for (let idx = 0; idx < lines.length; idx++) {
          const l = lines[idx];
          if (!l.itemId) return `Choose an item on line ${idx + 1}.`;
          const qtySent = Number(l.qtySent);
          if (!Number.isFinite(qtySent) || qtySent <= 0) return `Enter a quantity greater than zero on line ${idx + 1}.`;
        }
        return null;
      },
      content: (
        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted tabular-nums">{lines.length} {lines.length === 1 ? "item" : "items"}</span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setLines((prev) => [...prev, { itemId: items[0]?.id ?? "", qtySent: "1", note: "" }])}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
            </Button>
          </div>
          {lines.map((line, idx) => (
            <div key={idx} className="grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3 sm:grid-cols-12">
              <Field label="Item *" htmlFor={`ct-item-${idx}`} className="sm:col-span-6">
                <Select
                  id={`ct-item-${idx}`}
                  value={line.itemId}
                  onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, itemId: e.target.value } : l)))}
                >
                  <option value="">Choose item</option>
                  {items.filter((i) => i.active).map((i) => (
                    <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Qty *" htmlFor={`ct-qty-${idx}`} className="sm:col-span-3">
                <Input
                  id={`ct-qty-${idx}`}
                  type="number"
                  min="0.001"
                  step="any"
                  value={line.qtySent}
                  onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, qtySent: e.target.value } : l)))}
                />
              </Field>
              <Field label="Note" htmlFor={`ct-lnote-${idx}`} className="sm:col-span-2">
                <Input
                  id={`ct-lnote-${idx}`}
                  maxLength={300}
                  value={line.note}
                  onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, note: e.target.value } : l)))}
                />
              </Field>
              <div className="flex items-end justify-end sm:col-span-1">
                {lines.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove line ${idx + 1}`}
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-muted" />
                  </Button>
                )}
              </div>
            </div>
          ))}
          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="New stock transfer"
      description="Move stock between warehouses or across subsidiaries. Dispatching deducts source stock; receiving credits destination stock."
      size="lg"
      steps={steps}
      loading={create.isPending}
      finishLabel="Create draft transfer"
      onFinish={async () => {
        setFormError("");
        await create.mutateAsync().catch(() => undefined);
      }}
    />
  );
}

function TransferDetailDialog({
  transferId,
  canOperate,
  onClose,
  onChanged,
}: {
  transferId: string;
  canOperate: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});
  const [receiveNote, setReceiveNote] = useState("");
  const [actionError, setActionError] = useState("");

  const transferQuery = useQuery({
    queryKey: ["inventory", "transfer", transferId],
    queryFn: () => api("GET /api/inventory/transfers/:id", { params: { id: transferId } }),
  });

  const trf = transferQuery.data;

  useEffect(() => {
    if (!trf?.lines) return;
    const init: Record<string, string> = {};
    for (const l of trf.lines) init[l.id] = String(l.qtySent);
    setReceiveQtys(init);
  }, [trf?.id, trf?.lines]);

  const dispatch = useMutation({
    mutationFn: () => api("POST /api/inventory/transfers/:id/dispatch", { params: { id: transferId } }),
    onSuccess: (updated) => {
      toast(`Dispatched ${updated.transferNo} (in transit).`);
      onChanged();
      onClose();
    },
    onError: (e) => {
      const msg = errText(e);
      setActionError(msg);
      toast(msg, "warn");
    },
  });

  const receive = useMutation({
    mutationFn: async () => {
      const lines = (trf?.lines ?? []).map((l) => {
        const val = Number(receiveQtys[l.id] ?? l.qtySent);
        if (!Number.isFinite(val) || val < 0) throw new Error(`Use a zero or positive received quantity for ${l.itemName || l.itemId}.`);
        return { lineId: l.id, qtyReceived: val, note: "" };
      });
      return api("POST /api/inventory/transfers/:id/receive", {
        params: { id: transferId },
        body: { lines, note: receiveNote.trim() },
      });
    },
    onSuccess: (updated) => {
      toast(`Received & completed ${updated.transferNo}.`);
      onChanged();
      onClose();
    },
    onError: (e) => {
      const msg = errText(e);
      setActionError(msg);
      toast(msg, "warn");
    },
  });

  const cancel = useMutation({
    mutationFn: () => api("POST /api/inventory/transfers/:id/cancel", { params: { id: transferId } }),
    onSuccess: (updated) => {
      toast(`Cancelled transfer ${updated.transferNo}.`);
      onChanged();
      onClose();
    },
    onError: (e) => {
      const msg = errText(e);
      setActionError(msg);
      toast(msg, "warn");
    },
  });

  const busy = dispatch.isPending || receive.isPending || cancel.isPending;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={trf ? `Transfer ${trf.transferNo}` : "Stock transfer"}
      description={trf ? `${trf.fromWarehouseName || trf.fromWarehouseId} → ${trf.toWarehouseName || trf.toWarehouseId}` : undefined}
      size="lg"
      footer={
        <>
          <div>
            {trf && (trf.status === "draft" || trf.status === "in_transit") && canOperate ? (
              confirmCancel ? (
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" variant="danger" loading={cancel.isPending} disabled={busy} onClick={() => cancel.mutate()}>
                    <XCircle className="h-4 w-4" aria-hidden /> Confirm cancel
                  </Button>
                  <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmCancel(false)}>
                    Keep
                  </Button>
                </div>
              ) : (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmCancel(true)}>
                  Cancel transfer
                </Button>
              )
            ) : (
              <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {trf && (trf.status === "draft" || trf.status === "in_transit") && canOperate && (
              <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
            )}
            {trf && trf.status === "draft" && canOperate && (
              <Button type="button" loading={dispatch.isPending} disabled={busy} onClick={() => { setActionError(""); dispatch.mutate(); }}>
                <Send className="h-4 w-4" aria-hidden /> Dispatch (in transit)
              </Button>
            )}
            {trf && trf.status === "in_transit" && canOperate && (
              <Button type="button" loading={receive.isPending} disabled={busy} onClick={() => { setActionError(""); receive.mutate(); }}>
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Receive &amp; complete
              </Button>
            )}
          </div>
        </>
      }
    >
      {transferQuery.isLoading && <TableSkeleton rows={4} />}
      {transferQuery.error && <p className="text-sm text-danger">{errText(transferQuery.error)}</p>}
      {trf && (
        <div className="grid gap-4">
          <div className="grid gap-2 rounded-lg border border-border bg-surface-2/50 p-3 text-xs sm:grid-cols-2">
            <div><span className="text-muted">Status:</span> <Badge tone={TRANSFER_TONE[trf.status]}>{INV_TRANSFER_STATUS_LABEL[trf.status]}</Badge></div>
            <div><span className="text-muted">Created:</span> {formatDay(trf.createdAt)}</div>
            <div><span className="text-muted">Dispatched:</span> {trf.dispatchedAt ? `${formatDay(trf.dispatchedAt)} (${trf.dispatchedBy})` : "Not yet"}</div>
            <div><span className="text-muted">Received:</span> {trf.receivedAt ? `${formatDay(trf.receivedAt)} (${trf.receivedBy})` : "Not yet"}</div>
            {trf.note && <div className="sm:col-span-2"><span className="text-muted">Note:</span> {trf.note}</div>}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="stack-table w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 text-right font-medium">Qty sent</th>
                  <th className="px-3 py-2 text-right font-medium">Qty received</th>
                </tr>
              </thead>
              <tbody>
                {(trf.lines ?? []).map((l) => {
                  const short = trf.status === "completed" && l.qtyReceived < l.qtySent;
                  return (
                    <tr key={l.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2" data-stack-title>
                        <span className="font-medium">{l.itemName || l.itemId}</span>
                        {l.sku && <span className="block font-mono text-xs text-muted">{l.sku}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-label="Qty sent">{fmtQty(l.qtySent)}</td>
                      <td className="px-3 py-2 text-right tabular-nums" data-label="Qty received">
                        {trf.status === "in_transit" && canOperate ? (
                          <Input
                            type="number"
                            min="0"
                            step="any"
                            aria-label={`Actual quantity received for ${l.itemName || l.itemId}`}
                            className="ml-auto h-9 w-28 text-right tabular-nums"
                            value={receiveQtys[l.id] ?? String(l.qtySent)}
                            onChange={(e) => setReceiveQtys((prev) => ({ ...prev, [l.id]: e.target.value }))}
                          />
                        ) : (
                          <span className={short ? "font-medium text-warn" : undefined}>
                            {fmtQty(l.qtyReceived)}
                            {short && " (short)"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {trf.status === "in_transit" && canOperate && (
            <Field label="Receipt remarks (optional)" htmlFor="trf-rec-note">
              <Input
                id="trf-rec-note"
                maxLength={500}
                placeholder="Note any short-receipt or transit damage"
                value={receiveNote}
                onChange={(e) => setReceiveNote(e.target.value)}
              />
            </Field>
          )}

          {actionError && <p role="alert" className="text-sm text-danger">{actionError}</p>}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Stock Ledger (Immutable Append-Only)
// ---------------------------------------------------------------------------

function StockLedgerTab({
  entityId,
  companies,
  onEntityChange,
  warehouses,
  items,
  unit,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  warehouses: InvWarehouse[];
  items: InvItem[];
  unit: ReturnType<typeof useCurrentUnit>;
}) {
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [warehouseId, setWarehouseId] = useState("");
  const [itemId, setItemId] = useState("");
  const [movementType, setMovementType] = useState("");

  const movementsQuery = useQuery({
    queryKey: ["inventory", "movements", entityId, warehouseId, itemId, movementType],
    queryFn: () =>
      api("GET /api/inventory/movements", {
        unit: entityId || undefined,
        query: {
          warehouseId: warehouseId || undefined,
          itemId: itemId || undefined,
          movementType: movementType || undefined,
        },
      }),
    enabled: Boolean(entityId),
  });

  const movements = movementsQuery.data?.movements ?? [];
  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return movements.filter((m) => {
      if (warehouseId && m.warehouseId !== warehouseId) return false;
      if (itemId && m.itemId !== itemId) return false;
      if (movementType && m.movementType !== movementType) return false;
      if (!needle) return true;
      return (
        (m.sku ?? "").toLowerCase().includes(needle) ||
        (m.itemName ?? "").toLowerCase().includes(needle) ||
        (m.warehouseName ?? "").toLowerCase().includes(needle) ||
        m.batchNo.toLowerCase().includes(needle) ||
        m.note.toLowerCase().includes(needle) ||
        m.actorUserId.toLowerCase().includes(needle)
      );
    });
  }, [movements, deferredQ, warehouseId, itemId, movementType]);

  const handleExport = async () => {
    try {
      const msg = await exportCsv(
        "Stock-ledger",
        ["Date", "SKU", "Item", "Warehouse", "Movement", "Qty delta", "Unit cost (GHS)", "Batch", "Reference", "Actor", "Note"],
        filtered.map((m) => [
          m.createdAt,
          m.sku ?? "",
          m.itemName ?? "",
          m.warehouseName ?? "",
          INV_MOVEMENT_TYPE_LABEL[m.movementType],
          m.qtyDelta,
          Number((m.unitCostPesewas / 100).toFixed(2)),
          m.batchNo,
          m.refId ? `${m.refType}:${m.refId}` : m.refType,
          m.actorUserId,
          m.note,
        ]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast(errText(e), "warn");
    }
  };

  const columns = useMemo(() => buildMovementColumns("Movement", "Actor & note"), []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!filtered.length}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
        }
      >
        <Field label="Search" htmlFor="led-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="led-search"
              type="search"
              aria-label="Search stock ledger"
              placeholder="Search by SKU, batch, actor or note"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="led-company">
            <Select id="led-company" value={entityId} onChange={(e) => { onEntityChange(e.target.value); setWarehouseId(""); setItemId(""); }}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Warehouse" htmlFor="led-wh">
          <Select id="led-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Item" htmlFor="led-item">
          <Select id="led-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">All items</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Movement type" htmlFor="led-type">
          <Select id="led-type" value={movementType} onChange={(e) => setMovementType(e.target.value)}>
            <option value="">All types</option>
            {InvMovementType.options.map((t) => (
              <option key={t} value={t}>{INV_MOVEMENT_TYPE_LABEL[t]}</option>
            ))}
          </Select>
        </Field>
      </FilterBar>

      {movementsQuery.error && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errText(movementsQuery.error)}
        </p>
      )}
      {movementsQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !movementsQuery.error ? (
        <DataGrid
          flush
          id="inventory-ledger"
          columns={columns}
          rows={filtered}
          rowKey={(m) => m.id}
          toolbarLeft={
            <span className="text-xs font-medium tabular-nums text-muted">
              {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "entry" : "entries"} · Append-only audit ledger
            </span>
          }
          empty={
            <EmptyState
              compact
              icon={<ClipboardCheck />}
              title={q || warehouseId || itemId || movementType ? "No ledger entries match your filters" : "No stock movements recorded yet"}
              description="All receipts, transfers, issues, and adjustments are logged here automatically."
            />
          }
        />
      ) : null}
    </div>
  );
}

function buildMovementColumns(typeHeader: string, actorHeader: string): DataGridColumn<InvStockMovement>[] {
  return [
    {
      key: "item",
      header: "Item & date",
      stickyLeft: true,
      hideable: false,
      sortable: true,
      sortValue: (m) => m.createdAt,
      minWidth: 210,
      render: (m) => (
        <div>
          <span className="font-medium text-text">{m.itemName || m.itemId}</span>
          <span className="block font-mono text-xs text-muted">
            {m.sku ? `${m.sku} · ` : ""}
            {formatDateTime(m.createdAt)}
          </span>
        </div>
      ),
    },
    {
      key: "warehouse",
      header: "Warehouse",
      sortable: true,
      sortValue: (m) => m.warehouseName || m.warehouseId,
      width: 155,
      minWidth: 115,
      render: (m) => <span>{m.warehouseName || m.warehouseId}</span>,
    },
    {
      key: "movementType",
      header: typeHeader,
      sortable: true,
      sortValue: (m) => m.movementType,
      width: 130,
      minWidth: 105,
      render: (m) => <Badge tone={MOVEMENT_TONE[m.movementType]}>{INV_MOVEMENT_TYPE_LABEL[m.movementType]}</Badge>,
    },
    {
      key: "qtyDelta",
      header: "Qty delta",
      align: "right",
      sortable: true,
      sortValue: (m) => m.qtyDelta,
      width: 105,
      minWidth: 85,
      render: (m) => {
        const positive = m.qtyDelta > 0;
        return (
          <span className={`whitespace-nowrap font-semibold tabular-nums ${positive ? "text-success" : "text-danger"}`}>
            {positive ? `+${fmtQty(m.qtyDelta)}` : fmtQty(m.qtyDelta)}
          </span>
        );
      },
    },
    {
      key: "unitCost",
      header: "Unit cost",
      align: "right",
      sortable: true,
      sortValue: (m) => m.unitCostPesewas,
      width: 115,
      minWidth: 95,
      render: (m) => <span className="whitespace-nowrap tabular-nums text-muted">{ghs(m.unitCostPesewas)}</span>,
    },
    {
      key: "ref",
      header: "Batch / Ref",
      width: 135,
      minWidth: 105,
      render: (m) => (
        <div className="text-xs text-muted">
          <span className="capitalize">{m.refType}</span>
          {m.batchNo && <span className="block font-mono">Batch {m.batchNo}</span>}
          {m.expiryOn && <span className="block">Exp {formatDay(m.expiryOn)}</span>}
        </div>
      ),
    },
    {
      key: "actor",
      header: actorHeader,
      minWidth: 170,
      render: (m) => (
        <div className="text-xs">
          <span className="text-muted">{m.actorUserId}</span>
          {m.note && <span className="mt-0.5 block text-text">{m.note}</span>}
        </div>
      ),
    },
  ];
}

// ---------------------------------------------------------------------------
// Tab 4: Adjustments & Write-offs
// ---------------------------------------------------------------------------

function AdjustmentsTab({
  entityId,
  companies,
  onEntityChange,
  warehouses,
  items,
  canOperate,
  canManage,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  warehouses: InvWarehouse[];
  items: InvItem[];
  canOperate: boolean;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const [warehouseId, setWarehouseId] = useState("");
  const [typeFilter, setTypeFilter] = useState<"" | "adjustment" | "write_off" | "return_in">("");
  const [logging, setLogging] = useState(false);

  const movementsQuery = useQuery({
    queryKey: ["inventory", "movements", "adjustments", entityId, warehouseId],
    queryFn: () =>
      api("GET /api/inventory/movements", {
        unit: entityId || undefined,
        query: {
          warehouseId: warehouseId || undefined,
        },
      }),
    enabled: Boolean(entityId),
  });

  const rows = useMemo(() => {
    const all = movementsQuery.data?.movements ?? [];
    return all.filter((m) => {
      if (m.movementType !== "adjustment" && m.movementType !== "write_off" && m.movementType !== "return_in") return false;
      if (typeFilter && m.movementType !== typeFilter) return false;
      return true;
    });
  }, [movementsQuery.data?.movements, typeFilter]);

  const columns = useMemo(() => buildMovementColumns("Type", "Actor & reason"), []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canOperate ? (
            <Button size="sm" onClick={() => setLogging(true)}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden /> Log adjustment
            </Button>
          ) : undefined
        }
      >
        {companies.length > 1 && (
          <Field label="Company" htmlFor="adj-company">
            <Select id="adj-company" value={entityId} onChange={(e) => { onEntityChange(e.target.value); setWarehouseId(""); }}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Warehouse" htmlFor="adj-wh">
          <Select id="adj-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Adjustment type" htmlFor="adj-type">
          <Select id="adj-type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}>
            <option value="">All adjustments &amp; returns</option>
            <option value="adjustment">Adjustment</option>
            <option value="write_off">Write-off</option>
            <option value="return_in">Return to store</option>
          </Select>
        </Field>
      </FilterBar>

      {movementsQuery.error && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          {errText(movementsQuery.error)}
        </p>
      )}
      {movementsQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !movementsQuery.error ? (
        <DataGrid
          flush
          id="inventory-adjustments"
          columns={columns}
          rows={rows}
          rowKey={(m) => m.id}
          toolbarLeft={
            <span className="text-xs font-medium tabular-nums text-muted">
              {rows.length.toLocaleString("en-GB")} {rows.length === 1 ? "adjustment" : "adjustments"}
            </span>
          }
          empty={
            <EmptyState
              compact
              icon={<SlidersHorizontal />}
              title="No adjustments recorded yet"
              description="No manual adjustments, write-offs, or returns match the current filter."
              action={
                canOperate ? (
                  <Button size="sm" onClick={() => setLogging(true)}>
                    <SlidersHorizontal className="h-4 w-4" aria-hidden /> Log adjustment
                  </Button>
                ) : undefined
              }
            />
          }
        />
      ) : null}

      {logging && (
        <LogAdjustmentDialog
          entityId={entityId}
          warehouses={warehouses}
          items={items}
          canManage={canManage}
          onClose={() => setLogging(false)}
          onLogged={() => {
            setLogging(false);
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}
    </div>
  );
}

function LogAdjustmentDialog({
  entityId,
  warehouses,
  items,
  canManage,
  onClose,
  onLogged,
}: {
  entityId: string;
  warehouses: InvWarehouse[];
  items: InvItem[];
  canManage: boolean;
  onClose: () => void;
  onLogged: () => void;
}) {
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [movementType, setMovementType] = useState<"adjustment" | "write_off" | "return_in">("adjustment");
  const [qtyInput, setQtyInput] = useState("");
  const [unitCostGhs, setUnitCostGhs] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [expiryOn, setExpiryOn] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      if (!warehouseId) throw new Error("Choose the warehouse.");
      if (!itemId) throw new Error("Choose the item.");
      const rawQty = Number(qtyInput);
      if (!Number.isFinite(rawQty) || rawQty === 0) {
        throw new Error("Enter a non-zero quantity.");
      }
      let qtyDelta = rawQty;
      if (movementType === "write_off") {
        qtyDelta = -Math.abs(rawQty);
      } else if (movementType === "return_in") {
        qtyDelta = Math.abs(rawQty);
      }
      if (note.trim().length < 3) {
        throw new Error("Explain the reason for this adjustment (at least 3 characters).");
      }
      const parsedCost = unitCostGhs.trim() ? Number(unitCostGhs) : undefined;
      if (parsedCost !== undefined && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
        throw new Error("Use a zero or positive number for unit cost.");
      }

      return api("POST /api/inventory/adjustments", {
        body: {
          entityId,
          warehouseId,
          itemId,
          movementType,
          qtyDelta,
          unitCostPesewas: parsedCost !== undefined ? Math.round(parsedCost * 100) : undefined,
          batchNo: batchNo.trim(),
          expiryOn: expiryOn || "",
          note: note.trim(),
        },
      });
    },
    onSuccess: () => {
      toast(movementType === "write_off" ? "Write-off logged to stock ledger." : "Stock adjustment logged.");
      onLogged();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!save.isPending) save.mutate();
  };

  const qtyHint =
    movementType === "write_off"
      ? "Enter the quantity to write off (automatically recorded as negative)"
      : movementType === "return_in"
        ? "Enter the quantity returned to store (recorded as positive)"
        : "Use a positive number to add stock or a negative number (e.g. -5) to deduct";

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Log stock adjustment"
      description="Every adjustment appends an immutable audit entry to the stock ledger."
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form="inv-adj-form"
            variant={movementType === "write_off" ? "danger" : "primary"}
            loading={save.isPending}
          >
            {movementType === "write_off" ? "Record write-off" : "Record adjustment"}
          </Button>
        </>
      }
    >
      <form id="inv-adj-form" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Warehouse *" htmlFor="la-wh">
            <Select id="la-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Choose warehouse</option>
              {warehouses.filter((w) => w.active).map((w) => (
                <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
              ))}
            </Select>
          </Field>
          <Field label="Type *" htmlFor="la-type">
            <Select id="la-type" value={movementType} onChange={(e) => setMovementType(e.target.value as typeof movementType)}>
              <option value="adjustment">Stock adjustment (+/-)</option>
              <option value="return_in">Return to store (+)</option>
              <option value="write_off">Write-off (-)</option>
            </Select>
          </Field>
          <Field label="Item *" htmlFor="la-item" className="sm:col-span-2">
            <Select id="la-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Choose item</option>
              {items.filter((i) => i.active).map((i) => (
                <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
              ))}
            </Select>
          </Field>
          <Field label={movementType === "write_off" ? "Qty to write off *" : "Quantity change *"} htmlFor="la-qty" hint={qtyHint}>
            <Input
              id="la-qty"
              type="number"
              step="any"
              required
              placeholder={movementType === "adjustment" ? "e.g. -3 or 5" : "e.g. 2"}
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
            />
          </Field>
          <Field label="Unit cost (GHS, optional)" htmlFor="la-cost" hint="Leave blank to use current weighted-average cost">
            <Input id="la-cost" type="number" min="0" step="0.01" placeholder="Auto" value={unitCostGhs} onChange={(e) => setUnitCostGhs(e.target.value)} />
          </Field>
          <Field label="Batch no." htmlFor="la-batch">
            <Input id="la-batch" maxLength={80} value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />
          </Field>
          <Field label="Expiry date" htmlFor="la-exp">
            <Input id="la-exp" type="date" value={expiryOn} onChange={(e) => setExpiryOn(e.target.value)} />
          </Field>
          <Field label="Reason *" htmlFor="la-reason" className="sm:col-span-2">
            <Textarea
              id="la-reason"
              required
              rows={3}
              maxLength={500}
              placeholder="State why this balance is being adjusted (e.g. damaged in transit, expired batch, unused return from IT department)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>

        {movementType === "write_off" && (
          <p className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Write-offs permanently deduct stock and are flagged for audit review.
              {!canManage && " Note: write-offs require Inventory Manager or Admin permission."}
            </span>
          </p>
        )}

        {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
      </form>
    </Dialog>
  );
}

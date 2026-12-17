import {
  INV_ITEM_TYPE_LABEL,
  InvItemType,
  type InvBin,
  type InvCategory,
  type InvItem,
  type InvStockLevel,
  type InvUnit,
  type InvWarehouse,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Download, Layers, Package, Pencil, Plus, Search, Trash2, Warehouse } from "lucide-react";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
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

const StockTab = z.enum(["levels", "catalogue", "warehouses", "taxonomy"]);
type StockTab = z.infer<typeof StockTab>;

export const Route = createFileRoute("/_app/inventory/stock")({
  validateSearch: z.object({
    tab: StockTab.optional(),
    warehouseId: z.string().optional(),
  }),
  component: InventoryStockPage,
});

const TABS: { id: StockTab; label: string }[] = [
  { id: "catalogue", label: "Items" },
  { id: "taxonomy", label: "Categories & units" },
  { id: "levels", label: "Stock by warehouse" },
  { id: "warehouses", label: "Warehouses & bins" },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ghs(pesewas?: number | null) {
  const n = Number(pesewas ?? 0) / 100;
  return `GHS ${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtQty(n: number) {
  return Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { maximumFractionDigits: 3 });
}

function formatDay(iso?: string | null) {
  if (!iso) return "–";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function InventoryStockPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const unit = useCurrentUnit();
  const unitId = unit?.id ?? "";
  const tab: StockTab = search.tab ?? (search.warehouseId ? "levels" : "catalogue");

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
  const canManage = options?.canManage ?? false;

  const setTab = (next: StockTab) => {
    void navigate({ search: (s) => ({ ...s, tab: next === "catalogue" ? undefined : next }), replace: true });
  };

  return (
    <PageShell>
      <PageHeader
        icon={<Package />}
        title="Stock & catalogue"
        tabs={<SectionTabs label="Stock and catalogue sections" items={TABS} value={tab} onChange={setTab} />}
      />

      <PageBody flush>
        {optionsQuery.error && (
          <div className="border-b border-danger/30 bg-danger-bg px-5 py-3 md:px-6">
            <p role="alert" className="text-sm text-danger">
              {errText(optionsQuery.error)}
            </p>
          </div>
        )}

        {tab === "levels" && (
          <StockOnHandTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            initialWarehouseId={search.warehouseId ?? ""}
            unit={unit}
          />
        )}
        {tab === "catalogue" && (
          <ItemCatalogueTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            canManage={canManage}
          />
        )}
        {tab === "warehouses" && (
          <WarehousesTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            people={options?.people ?? []}
            canManage={canManage}
          />
        )}
        {tab === "taxonomy" && (
          <CategoriesUnitsTab
            entityId={entityId}
            companies={companies}
            onEntityChange={setSelectedEntityId}
            canManage={canManage}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Stock On Hand
// ---------------------------------------------------------------------------

function StockOnHandTab({
  entityId,
  companies,
  onEntityChange,
  initialWarehouseId,
  unit,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  initialWarehouseId: string;
  unit: ReturnType<typeof useCurrentUnit>;
}) {
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [warehouseId, setWarehouseId] = useState(initialWarehouseId);
  const [stockFilter, setStockFilter] = useState<"all" | "low" | "out" | "damaged">("all");

  const warehousesQuery = useQuery({
    queryKey: ["inventory", "warehouses", entityId],
    queryFn: () => api("GET /api/inventory/warehouses", { unit: entityId || undefined }),
    enabled: Boolean(entityId),
  });

  const levelsQuery = useQuery({
    queryKey: ["inventory", "levels", entityId, warehouseId],
    queryFn: () =>
      api("GET /api/inventory/levels", {
        unit: entityId || undefined,
        query: {
          warehouseId: warehouseId || undefined,
        },
      }),
    enabled: Boolean(entityId),
  });

  const warehouses = warehousesQuery.data?.warehouses ?? [];
  const levels = levelsQuery.data?.levels ?? [];

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return levels.filter((row) => {
      const isOut = row.qtyOnHand <= 0;
      const isLow = Boolean(row.lowStock) || (row.reorderPoint > 0 && row.qtyOnHand <= row.reorderPoint);
      if (stockFilter === "low" && !isLow) return false;
      if (stockFilter === "out" && !isOut) return false;
      if (stockFilter === "damaged" && row.qtyDamaged <= 0) return false;
      if (!needle) return true;
      return (
        (row.sku ?? "").toLowerCase().includes(needle) ||
        (row.itemName ?? "").toLowerCase().includes(needle) ||
        (row.warehouseName ?? "").toLowerCase().includes(needle) ||
        (row.binCode ?? "").toLowerCase().includes(needle)
      );
    });
  }, [levels, deferredQ, stockFilter]);

  const summary = useMemo(() => {
    let totalQty = 0;
    let totalValuePesewas = 0;
    let lowCount = 0;
    for (const r of filtered) {
      totalQty += r.qtyOnHand;
      totalValuePesewas += r.totalValuePesewas ?? Math.round(r.qtyOnHand * (r.costWavgPesewas ?? 0));
      if (r.lowStock || r.qtyOnHand <= 0 || (r.reorderPoint > 0 && r.qtyOnHand <= r.reorderPoint)) lowCount++;
    }
    return { totalQty, totalValuePesewas, lowCount };
  }, [filtered]);

  const handleExport = async () => {
    try {
      const msg = await exportCsv(
        "Stock-on-hand",
        ["SKU", "Item", "Warehouse", "Bin", "On hand", "Reserved", "Available", "Damaged", "Reorder point", "WAvg cost (GHS)", "Valuation (GHS)"],
        filtered.map((r) => [
          r.sku ?? "",
          r.itemName ?? "",
          r.warehouseName ?? "",
          r.binCode ?? "",
          r.qtyOnHand,
          r.qtyReserved,
          r.qtyAvailable,
          r.qtyDamaged,
          r.reorderPoint,
          Number(((r.costWavgPesewas ?? 0) / 100).toFixed(2)),
          Number((((r.totalValuePesewas ?? Math.round(r.qtyOnHand * (r.costWavgPesewas ?? 0))) / 100)).toFixed(2)),
        ]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast(errText(e), "warn");
    }
  };

  const warehouseOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: "All warehouses" },
      ...warehouses.map((w) => ({ value: w.id, label: w.name, hint: w.code })),
    ],
    [warehouses],
  );

  const columns = useMemo<DataGridColumn<InvStockLevel>[]>(
    () => [
      {
        key: "item",
        header: "Item",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (row) => row.itemName || row.sku || row.itemId,
        minWidth: 130,
        render: (row) => {
          const isOut = row.qtyOnHand <= 0;
          const isLow = Boolean(row.lowStock) || (!isOut && row.reorderPoint > 0 && row.qtyOnHand <= row.reorderPoint);
          return (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-text">{row.itemName || row.itemId}</span>
                {isOut && <Badge tone="danger">Out of stock</Badge>}
                {!isOut && isLow && (
                  <Badge tone="warn">
                    <AlertTriangle className="mr-1 h-3 w-3" aria-hidden /> Low stock
                  </Badge>
                )}
              </div>
              <span className="block font-mono text-xs text-muted">{row.sku || "–"}</span>
            </div>
          );
        },
      },
      {
        key: "warehouse",
        header: "Warehouse",
        sortable: true,
        sortValue: (row) => row.warehouseName || row.warehouseId,
        width: 110,
        minWidth: 90,
        render: (row) => (
          <div>
            <span>{row.warehouseName || row.warehouseId}</span>
            {row.binCode && <span className="block font-mono text-xs text-muted">Bin {row.binCode}</span>}
          </div>
        ),
      },
      {
        key: "qtyOnHand",
        header: "On hand",
        align: "right",
        sortable: true,
        sortValue: (row) => row.qtyOnHand,
        width: 105,
        minWidth: 85,
        render: (row) => {
          const abbr = row.unitAbbr ? ` ${row.unitAbbr}` : "";
          return (
            <span className="font-medium tabular-nums">
              {fmtQty(row.qtyOnHand)}
              {abbr}
            </span>
          );
        },
      },
      {
        key: "qtyReserved",
        header: "Reserved",
        align: "right",
        sortable: true,
        sortValue: (row) => row.qtyReserved,
        width: 96,
        minWidth: 80,
        render: (row) => {
          const abbr = row.unitAbbr ? ` ${row.unitAbbr}` : "";
          return (
            <span className="tabular-nums text-muted">
              {fmtQty(row.qtyReserved)}
              {abbr}
            </span>
          );
        },
      },
      {
        key: "qtyAvailable",
        header: "Available",
        align: "right",
        sortable: true,
        sortValue: (row) => row.qtyAvailable,
        width: 105,
        minWidth: 85,
        render: (row) => {
          const abbr = row.unitAbbr ? ` ${row.unitAbbr}` : "";
          return (
            <span className="tabular-nums">
              {fmtQty(row.qtyAvailable)}
              {abbr}
            </span>
          );
        },
      },
      {
        key: "qtyDamaged",
        header: "Damaged",
        align: "right",
        sortable: true,
        sortValue: (row) => row.qtyDamaged,
        width: 96,
        minWidth: 80,
        render: (row) => {
          const abbr = row.unitAbbr ? ` ${row.unitAbbr}` : "";
          return row.qtyDamaged > 0 ? (
            <span className="font-medium tabular-nums text-danger">
              {fmtQty(row.qtyDamaged)}
              {abbr}
            </span>
          ) : (
            <span className="tabular-nums text-muted">0</span>
          );
        },
      },
      {
        key: "reorderPoint",
        header: "Reorder pt",
        align: "right",
        sortable: true,
        sortValue: (row) => row.reorderPoint,
        width: 105,
        minWidth: 85,
        render: (row) => {
          const abbr = row.unitAbbr ? ` ${row.unitAbbr}` : "";
          return row.reorderPoint > 0 ? (
            <span className="tabular-nums text-muted">
              {fmtQty(row.reorderPoint)}
              {abbr}
            </span>
          ) : (
            <span className="tabular-nums text-muted">–</span>
          );
        },
      },
      {
        key: "costWavg",
        header: "Avg cost",
        align: "right",
        sortable: true,
        sortValue: (row) => row.costWavgPesewas ?? 0,
        width: 115,
        minWidth: 95,
        render: (row) => <span className="tabular-nums text-muted">{ghs(row.costWavgPesewas)}</span>,
      },
      {
        key: "valuation",
        header: "Valuation",
        align: "right",
        sortable: true,
        sortValue: (row) => row.totalValuePesewas ?? Math.round(row.qtyOnHand * (row.costWavgPesewas ?? 0)),
        width: 125,
        minWidth: 105,
        render: (row) => {
          const val = row.totalValuePesewas ?? Math.round(row.qtyOnHand * (row.costWavgPesewas ?? 0));
          return <span className="font-medium tabular-nums">{ghs(val)}</span>;
        },
      },
    ],
    [],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      {/* Summary bar */}
      <StatStrip cols={3}>
        <MetricTile label="Stock lines" value={filtered.length.toLocaleString("en-GB")} />
        <MetricTile
          label="Low / out of stock"
          value={summary.lowCount.toLocaleString("en-GB")}
          tone={summary.lowCount > 0 ? "warn" : "ok"}
        />
        <MetricTile label="Stock valuation" value={ghs(summary.totalValuePesewas)} tone="accent" />
      </StatStrip>

      <FilterBar
        actions={
          <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!filtered.length}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
        }
      >
        <Field label="Search" htmlFor="lvl-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="lvl-search"
              type="search"
              aria-label="Search stock on hand"
              placeholder="Search by SKU, item or warehouse"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="lvl-company">
            <Select id="lvl-company" value={entityId} onChange={(e) => { onEntityChange(e.target.value); setWarehouseId(""); }}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Warehouse" htmlFor="lvl-wh" className="min-w-[180px]">
          <Combobox
            id="lvl-wh"
            aria-label="Filter by warehouse"
            options={warehouseOptions}
            value={warehouseId}
            onChange={setWarehouseId}
            placeholder="All warehouses"
            searchPlaceholder="Search warehouses…"
          />
        </Field>
        <Field label="Stock level" htmlFor="lvl-filter">
          <Select id="lvl-filter" value={stockFilter} onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}>
            <option value="all">All balances</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
            <option value="damaged">Has damaged qty</option>
          </Select>
        </Field>
      </FilterBar>

      {/* Records */}
      {levelsQuery.error && (
        <div className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3">
          <p role="alert" className="text-sm text-danger">
            {errText(levelsQuery.error)}
          </p>
        </div>
      )}
      {levelsQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !levelsQuery.error ? (
        <DataGrid
          flush
          id="inventory-stock"
          columns={columns}
          rows={filtered}
          rowKey={(row) => row.id}
          toolbarLeft={
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted">
              <span className="font-medium text-text">Total ({filtered.length.toLocaleString("en-GB")})</span>
              <span>On hand: {fmtQty(summary.totalQty)}</span>
              <span>Valuation: {ghs(summary.totalValuePesewas)}</span>
            </div>
          }
          empty={
            <EmptyState
              compact
              icon={<Package />}
              title={q || warehouseId || stockFilter !== "all" ? "No stock balances match your filters" : "No stock balances yet"}
              description={
                q || warehouseId || stockFilter !== "all"
                  ? "Try clearing your search, warehouse, or stock level filter."
                  : "Post a goods receipt in Movements and receipts to receive stock."
              }
            />
          }
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Item Catalogue
// ---------------------------------------------------------------------------

function ItemCatalogueTab({
  entityId,
  companies,
  onEntityChange,
  canManage,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState<"active" | "inactive" | "all">("active");
  const [editing, setEditing] = useState<InvItem | "new" | null>(null);
  const [removing, setRemoving] = useState<InvItem | null>(null);

  const itemsQuery = useQuery({
    queryKey: ["inventory", "items", entityId, activeFilter],
    queryFn: () =>
      api("GET /api/inventory/items", {
        unit: entityId || undefined,
        query: { includeInactive: activeFilter !== "active" ? "1" : undefined },
      }),
    enabled: Boolean(entityId),
  });

  const categoriesQuery = useQuery({
    queryKey: ["inventory", "categories", entityId],
    queryFn: () => api("GET /api/inventory/categories", { unit: entityId || undefined, query: { includeInactive: "1" } }),
    enabled: Boolean(entityId),
  });

  const unitsQuery = useQuery({
    queryKey: ["inventory", "units", entityId],
    queryFn: () => api("GET /api/inventory/units", { unit: entityId || undefined }),
    enabled: Boolean(entityId),
  });

  const items = itemsQuery.data?.items ?? [];
  const categories = categoriesQuery.data?.categories ?? [];
  const uoms = unitsQuery.data?.units ?? [];

  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return items.filter((item) => {
      if (activeFilter === "active" && !item.active) return false;
      if (activeFilter === "inactive" && item.active) return false;
      if (categoryFilter && item.categoryId !== categoryFilter) return false;
      if (typeFilter && item.itemType !== typeFilter) return false;
      if (!needle) return true;
      return (
        item.sku.toLowerCase().includes(needle) ||
        item.name.toLowerCase().includes(needle) ||
        item.barcode.toLowerCase().includes(needle)
      );
    });
  }, [items, deferredQ, categoryFilter, typeFilter, activeFilter]);

  const categoryOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: "All categories" },
      ...categories.map((c) => ({ value: c.id, label: c.name })),
    ],
    [categories],
  );

  const columns = useMemo<DataGridColumn<InvItem>[]>(() => {
    const base: DataGridColumn<InvItem>[] = [
      {
        key: "item",
        header: "Item",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (item) => item.name,
        minWidth: 220,
        render: (item) => (
          <div className="min-w-0">
            <span className="font-medium text-text">{item.name}</span>
            <span className="block font-mono text-xs text-muted">
              {item.sku}
              {item.barcode ? ` · ${item.barcode}` : ""}
            </span>
          </div>
        ),
      },
      {
        key: "category",
        header: "Category",
        sortable: true,
        sortValue: (item) => item.categoryName || "",
        width: 140,
        minWidth: 100,
        render: (item) => <span className="text-muted">{item.categoryName || "–"}</span>,
      },
      {
        key: "itemType",
        header: "Type",
        sortable: true,
        sortValue: (item) => INV_ITEM_TYPE_LABEL[item.itemType],
        width: 125,
        minWidth: 100,
        render: (item) => <Badge>{INV_ITEM_TYPE_LABEL[item.itemType]}</Badge>,
      },
      {
        key: "unit",
        header: "Unit",
        sortable: true,
        sortValue: (item) => item.unitAbbr || item.unitName || "",
        width: 84,
        minWidth: 70,
        render: (item) => <span className="text-muted">{item.unitAbbr || item.unitName || "–"}</span>,
      },
      {
        key: "reorderPoint",
        header: "Reorder pt",
        align: "right",
        sortable: true,
        sortValue: (item) => item.reorderPoint,
        width: 108,
        minWidth: 88,
        render: (item) => <span className="tabular-nums">{fmtQty(item.reorderPoint)}</span>,
      },
      {
        key: "onHand",
        header: "On hand",
        align: "right",
        sortable: true,
        sortValue: (item) => item.onHand ?? 0,
        width: 120,
        minWidth: 96,
        render: (item) => {
          const low = item.active && item.reorderPoint > 0 && (item.onHand ?? 0) <= item.reorderPoint;
          return (
            <span className="inline-flex items-center justify-end gap-1.5 tabular-nums">
              {low && <Badge tone="warn">Low</Badge>}
              {fmtQty(item.onHand ?? 0)}
            </span>
          );
        },
      },
      {
        key: "trackBatches",
        header: "Batches",
        sortable: true,
        sortValue: (item) => (item.trackBatches ? 1 : 0),
        width: 96,
        minWidth: 80,
        render: (item) =>
          item.trackBatches ? <Badge tone="ok">Tracked</Badge> : <span className="text-muted">No</span>,
      },
      {
        key: "costWavg",
        header: "Avg cost",
        align: "right",
        sortable: true,
        sortValue: (item) => item.costWavgPesewas ?? 0,
        width: 115,
        minWidth: 95,
        render: (item) => <span className="tabular-nums">{ghs(item.costWavgPesewas)}</span>,
      },
      {
        key: "active",
        header: "Status",
        sortable: true,
        sortValue: (item) => (item.active ? 1 : 0),
        width: 92,
        minWidth: 76,
        render: (item) => (
          <Badge tone={item.active ? "ok" : "neutral"}>{item.active ? "Active" : "Inactive"}</Badge>
        ),
      },
    ];
    if (canManage) {
      base.push({
        key: "actions",
        header: "Actions",
        align: "right",
        hideable: false,
        width: 190,
        minWidth: 170,
        render: (item) => (
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                setEditing(item);
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Delete ${item.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setRemoving(item);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
            </Button>
          </div>
        ),
      });
    }
    return base;
  }, [canManage]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" aria-hidden /> New item
            </Button>
          ) : undefined
        }
      >
        <Field label="Search" htmlFor="cat-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="cat-search"
              type="search"
              aria-label="Search item catalogue"
              placeholder="Search by SKU, barcode or name"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="cat-company">
            <Select id="cat-company" value={entityId} onChange={(e) => onEntityChange(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Category" htmlFor="cat-filter" className="min-w-[170px]">
          <Combobox
            id="cat-filter"
            aria-label="Filter by category"
            options={categoryOptions}
            value={categoryFilter}
            onChange={setCategoryFilter}
            placeholder="All categories"
            searchPlaceholder="Search categories…"
          />
        </Field>
        <Field label="Type" htmlFor="cat-type">
          <Select id="cat-type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All types</option>
            {InvItemType.options.map((t) => (
              <option key={t} value={t}>{INV_ITEM_TYPE_LABEL[t]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor="cat-status">
          <Select id="cat-status" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as typeof activeFilter)}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </Select>
        </Field>
      </FilterBar>

      {itemsQuery.error && (
        <div className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3">
          <p role="alert" className="text-sm text-danger">
            {errText(itemsQuery.error)}
          </p>
        </div>
      )}
      {itemsQuery.isLoading ? (
        <TableSkeleton rows={6} />
      ) : !itemsQuery.error ? (
        <DataGrid
          flush
          id="inventory-catalogue"
          columns={columns}
          rows={filtered}
          rowKey={(item) => item.id}
          onRowOpen={canManage ? (item) => setEditing(item) : undefined}
          toolbarLeft={
            <span className="text-xs font-medium tabular-nums text-muted">
              {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "item" : "items"}
            </span>
          }
          empty={
            <EmptyState
              compact
              icon={<Package />}
              title={q || categoryFilter || typeFilter ? "No items match your filters" : "No catalogue items yet"}
              description={
                q || categoryFilter || typeFilter
                  ? "Try clearing your search or category/type filters."
                  : "Add your first SKU to start tracking stock."
              }
              action={
                canManage && !q && !categoryFilter && !typeFilter ? (
                  <Button size="sm" onClick={() => setEditing("new")}>
                    <Plus className="h-4 w-4" aria-hidden /> New item
                  </Button>
                ) : undefined
              }
            />
          }
        />
      ) : null}

      {removing && (
        <DeleteItemDialog
          item={removing}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            void qc.invalidateQueries({ queryKey: ["inventory"] });
          }}
        />
      )}

      {editing && (
        <ItemDialog
          item={editing === "new" ? null : editing}
          entityId={entityId}
          categories={categories}
          units={uoms}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void qc.invalidateQueries({ queryKey: ["inventory", "items"] });
            void qc.invalidateQueries({ queryKey: ["inventory", "levels"] });
            void qc.invalidateQueries({ queryKey: ["inventory", "options"] });
          }}
        />
      )}
    </div>
  );
}

function DeleteItemDialog({ item, onClose, onDone }: { item: InvItem; onClose: () => void; onDone: () => void }) {
  const remove = useMutation({
    mutationFn: () => api("DELETE /api/inventory/items/:id", { params: { id: item.id } }),
    onSuccess: () => {
      toast(`Deleted ${item.sku}.`);
      onDone();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !remove.isPending && onClose()} title={`Delete ${item.name}?`} description="This removes it from the catalogue for good. An item that already has stock or paperwork cannot be deleted: switch it off instead.">
      <div className="grid gap-4">
        {remove.error && (
          <p role="alert" className="text-sm text-danger">
            {errText(remove.error)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={remove.isPending}>
            Keep it
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? "Deleting…" : "Delete item"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function ItemDialog({
  item,
  entityId,
  categories,
  units,
  onClose,
  onSaved,
}: {
  item: InvItem | null;
  entityId: string;
  categories: InvCategory[];
  units: InvUnit[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [sku, setSku] = useState(item?.sku ?? "");
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? "");
  const [unitId, setUnitId] = useState(item?.unitId ?? units[0]?.id ?? "");
  const [itemType, setItemType] = useState<InvItemType>(item?.itemType ?? "consumable");
  const [reorderPoint, setReorderPoint] = useState(String(item?.reorderPoint ?? 0));
  const [trackBatches, setTrackBatches] = useState(item?.trackBatches ?? false);
  const [active, setActive] = useState(item?.active ?? true);
  const [formError, setFormError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const rp = Number(reorderPoint);
      if (!Number.isFinite(rp) || rp < 0) throw new Error("Use a zero or positive number for the reorder point.");
      const body = {
        entityId: item?.entityId ?? entityId,
        sku: sku.trim(),
        barcode: barcode.trim(),
        name: name.trim(),
        description: description.trim(),
        categoryId: categoryId || null,
        unitId: unitId || null,
        itemType,
        trackBatches,
        reorderPoint: rp,
        active,
      };
      return item
        ? api("PUT /api/inventory/items/:id", { params: { id: item.id }, body })
        : api("POST /api/inventory/items", { body });
    },
    onSuccess: (saved) => {
      toast(item ? `Updated ${saved.sku}.` : `Added ${saved.sku} to catalogue.`);
      onSaved();
    },
    onError: (e) => {
      const msg = errText(e);
      setFormError(msg);
      toast(msg, "warn");
    },
  });

  const steps: StepModalStep[] = [
    {
      id: "identity",
      title: "Item identity",
      subtitle: "Define the unique SKU, barcode, name, category, and item classification.",
      validate: () => {
        if (!sku.trim()) return "Enter a unique SKU for this item.";
        if (!name.trim()) return "Enter the item name.";
        return null;
      },
      content: (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="SKU *" htmlFor="it-sku">
            <Input id="it-sku" required maxLength={60} placeholder="e.g. OFF-A4-001" value={sku} onChange={(e) => setSku(e.target.value)} />
          </Field>
          <Field label="Barcode" htmlFor="it-barcode">
            <Input id="it-barcode" maxLength={80} placeholder="Optional EAN / QR" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
          </Field>
          <Field label="Item name *" htmlFor="it-name" className="sm:col-span-2">
            <Input id="it-name" required maxLength={160} placeholder="e.g. A4 Copy Paper 80gsm" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Category" htmlFor="it-cat">
            <Select id="it-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Uncategorised</option>
              {categories.filter((c) => c.active || c.id === categoryId).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Item type" htmlFor="it-type">
            <Select id="it-type" value={itemType} onChange={(e) => setItemType(e.target.value as InvItemType)}>
              {InvItemType.options.map((t) => (
                <option key={t} value={t}>{INV_ITEM_TYPE_LABEL[t]}</option>
              ))}
            </Select>
          </Field>
        </div>
      ),
    },
    {
      id: "rules",
      title: "Stock & rules",
      subtitle: "Configure unit of measure, reorder threshold, batch tracking, and description.",
      validate: () => {
        const rp = Number(reorderPoint);
        if (!Number.isFinite(rp) || rp < 0) return "Use a zero or positive number for the reorder point.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Unit of measure" htmlFor="it-uom">
              <Select id="it-uom" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                <option value="">None</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name} ({u.abbreviation})</option>
                ))}
              </Select>
            </Field>
            <Field label="Reorder point" htmlFor="it-rp" hint="Low-stock alert triggers at or below this quantity">
              <Input id="it-rp" type="number" min="0" step="any" value={reorderPoint} onChange={(e) => setReorderPoint(e.target.value)} />
            </Field>
            <Field label="Description" htmlFor="it-desc" className="sm:col-span-2">
              <Textarea id="it-desc" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          </div>

          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={trackBatches} onChange={(e) => setTrackBatches(e.target.checked)} />
              Track batches &amp; expiry dates
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              Active in catalogue
            </label>
          </div>

          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title={item ? `Edit item · ${item.sku}` : "New catalogue item"}
      description="Define the SKU, unit of measure, reorder threshold, and batch-tracking rules."
      size="md"
      steps={steps}
      loading={save.isPending}
      finishLabel={item ? "Save changes" : "Add item"}
      onFinish={async () => {
        setFormError("");
        await save.mutateAsync().catch(() => undefined);
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Warehouses & Bins
// ---------------------------------------------------------------------------

function WarehousesTab({
  entityId,
  companies,
  onEntityChange,
  people,
  canManage,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  people: { email: string; name: string }[];
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [editing, setEditing] = useState<InvWarehouse | "new" | null>(null);
  const [binsFor, setBinsFor] = useState<InvWarehouse | null>(null);

  const warehousesQuery = useQuery({
    queryKey: ["inventory", "warehouses", entityId, "all"],
    queryFn: () => api("GET /api/inventory/warehouses", { unit: entityId || undefined, query: { includeInactive: "1" } }),
    enabled: Boolean(entityId),
  });

  const warehouses = warehousesQuery.data?.warehouses ?? [];
  const filtered = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    if (!needle) return warehouses;
    return warehouses.filter(
      (w) =>
        w.name.toLowerCase().includes(needle) ||
        w.code.toLowerCase().includes(needle) ||
        w.location.toLowerCase().includes(needle),
    );
  }, [warehouses, deferredQ]);

  const personName = (email: string | null) => {
    if (!email) return "–";
    return people.find((p) => p.email.toLowerCase() === email.toLowerCase())?.name || email;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" aria-hidden /> New warehouse
            </Button>
          ) : undefined
        }
      >
        <Field label="Search" htmlFor="wh-search" className="min-w-56 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              id="wh-search"
              type="search"
              aria-label="Search warehouses"
              placeholder="Search by code, name or location"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="wh-company">
            <Select id="wh-company" value={entityId} onChange={(e) => onEntityChange(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
      </FilterBar>

      <FlatSection
        title="Warehouses"
        badge={<Badge tone="neutral">{filtered.length}</Badge>}
      >
        {warehousesQuery.isLoading && <div className="py-4"><TableSkeleton rows={4} /></div>}
        {warehousesQuery.error && <p className="py-4 text-sm text-danger">{errText(warehousesQuery.error)}</p>}
        {!warehousesQuery.isLoading && !warehousesQuery.error && (
          !filtered.length ? (
            <div className="py-6">
              <EmptyState
                compact
                icon={<Warehouse />}
                title={q ? "No warehouses match that search" : "No warehouses yet"}
                description={q ? "Try a different code, name, or location." : "Create a warehouse to hold stock and define storage bins."}
                action={
                  canManage && !q ? (
                    <Button size="sm" onClick={() => setEditing("new")}>
                      <Plus className="h-4 w-4" aria-hidden /> New warehouse
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2.5 pr-4 font-medium">Warehouse</th>
                    <th className="px-3 py-2.5 font-medium">Location</th>
                    <th className="px-3 py-2.5 font-medium">Manager</th>
                    <th className="px-3 py-2.5 font-medium">Access</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="py-2.5 pl-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((wh) => (
                    <tr key={wh.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                      <td className="py-2.5 pr-4" data-stack-title>
                        <span className="font-medium">{wh.name}</span>
                        <span className="block font-mono text-xs text-muted">{wh.code}</span>
                      </td>
                      <td className="px-3 py-2.5 text-muted" data-label="Location">{wh.location || "–"}</td>
                      <td className="px-3 py-2.5 text-muted" data-label="Manager">{personName(wh.managerUserId)}</td>
                      <td className="px-3 py-2.5" data-label="Access">
                        <Badge tone={wh.isShared ? "warn" : "neutral"}>{wh.isShared ? "Shared store" : "Company only"}</Badge>
                      </td>
                      <td className="px-3 py-2.5" data-label="Status">
                        <Badge tone={wh.active ? "ok" : "neutral"}>{wh.active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td className="py-2.5 pl-4 text-right" data-actions>
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          <Button size="sm" variant="secondary" onClick={() => setBinsFor(wh)}>
                            <Layers className="h-3.5 w-3.5" aria-hidden /> Bins{wh.bins ? ` (${wh.bins.length})` : ""}
                          </Button>
                          {canManage && (
                            <Button size="sm" variant="secondary" onClick={() => setEditing(wh)}>
                              <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </FlatSection>

      {editing && (
        <WarehouseDialog
          warehouse={editing === "new" ? null : editing}
          entityId={entityId}
          people={people}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void qc.invalidateQueries({ queryKey: ["inventory", "warehouses"] });
            void qc.invalidateQueries({ queryKey: ["inventory", "options"] });
          }}
        />
      )}

      {binsFor && (
        <BinsDialog
          warehouse={binsFor}
          canManage={canManage}
          onClose={() => setBinsFor(null)}
        />
      )}
    </div>
  );
}

function WarehouseDialog({
  warehouse,
  entityId,
  people,
  onClose,
  onSaved,
}: {
  warehouse: InvWarehouse | null;
  entityId: string;
  people: { email: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [code, setCode] = useState(warehouse?.code ?? "");
  const [name, setName] = useState(warehouse?.name ?? "");
  const [location, setLocation] = useState(warehouse?.location ?? "");
  const [managerUserId, setManagerUserId] = useState(warehouse?.managerUserId ?? "");
  const [isShared, setIsShared] = useState(warehouse?.isShared ?? false);
  const [active, setActive] = useState(warehouse?.active ?? true);
  const [formError, setFormError] = useState("");

  const save = useMutation({
    mutationFn: () => {
      const body = {
        entityId: warehouse?.entityId ?? entityId,
        code: code.trim(),
        name: name.trim(),
        location: location.trim(),
        managerUserId: managerUserId || null,
        isShared,
        active,
      };
      return warehouse
        ? api("PUT /api/inventory/warehouses/:id", { params: { id: warehouse.id }, body })
        : api("POST /api/inventory/warehouses", { body });
    },
    onSuccess: (saved) => {
      toast(warehouse ? `Updated ${saved.name}.` : `Created warehouse ${saved.name}.`);
      onSaved();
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
    if (!code.trim()) return setFormError("Enter a short warehouse code (e.g. ACC-MAIN).");
    if (!name.trim()) return setFormError("Enter the warehouse name.");
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={warehouse ? `Edit warehouse · ${warehouse.code}` : "New warehouse"}
      description="Physical store or stockroom attached to this legal entity."
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="inv-wh-form" loading={save.isPending}>
            <Warehouse className="h-4 w-4" aria-hidden /> {warehouse ? "Save changes" : "Create warehouse"}
          </Button>
        </>
      }
    >
      <form id="inv-wh-form" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code *" htmlFor="wh-code">
            <Input id="wh-code" required maxLength={40} placeholder="e.g. ACC-MAIN" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Name *" htmlFor="wh-name">
            <Input id="wh-name" required maxLength={120} placeholder="e.g. Head Office Central Store" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Location" htmlFor="wh-loc" className="sm:col-span-2">
            <Input id="wh-loc" maxLength={200} placeholder="Building, floor or city" value={location} onChange={(e) => setLocation(e.target.value)} />
          </Field>
          <Field label="Store manager" htmlFor="wh-mgr" className="sm:col-span-2">
            <Select id="wh-mgr" value={managerUserId} onChange={(e) => setManagerUserId(e.target.value)}>
              <option value="">Unassigned</option>
              {people.map((p) => (
                <option key={p.email} value={p.email}>{p.name ? `${p.name} (${p.email})` : p.email}</option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isShared} onChange={(e) => setIsShared(e.target.checked)} />
            Shared across subsidiaries
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active
          </label>
        </div>

        {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
      </form>
    </Dialog>
  );
}

function BinsDialog({
  warehouse,
  canManage,
  onClose,
}: {
  warehouse: InvWarehouse;
  canManage: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [formError, setFormError] = useState("");

  const binsQuery = useQuery({
    queryKey: ["inventory", "bins", warehouse.id],
    queryFn: () => api("GET /api/inventory/warehouses/:id/bins", { params: { id: warehouse.id } }),
  });

  const addBin = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/warehouses/:id/bins", {
        params: { id: warehouse.id },
        body: { warehouseId: warehouse.id, code: code.trim(), name: name.trim(), active: true },
      }),
    onSuccess: (created: InvBin) => {
      setCode("");
      setName("");
      setFormError("");
      toast(`Added bin ${created.code}.`);
      void qc.invalidateQueries({ queryKey: ["inventory", "bins", warehouse.id] });
      void qc.invalidateQueries({ queryKey: ["inventory", "warehouses"] });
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
    if (!code.trim()) return setFormError("Enter a bin code (e.g. A1-01).");
    if (!addBin.isPending) addBin.mutate();
  };

  const bins = binsQuery.data?.bins ?? [];

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Bins · ${warehouse.name}`}
      description={`Shelf, rack, or bay locations inside ${warehouse.code}.`}
      size="md"
      footer={
        <>
          <span className="text-xs text-muted tabular-nums">{bins.length} {bins.length === 1 ? "bin" : "bins"}</span>
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="grid gap-4">
        {canManage && (
          <form onSubmit={submit} className="grid gap-3 rounded-lg border border-border bg-surface-2/50 p-3 sm:grid-cols-3">
            <Field label="Bin code *" htmlFor="bin-code">
              <Input id="bin-code" required maxLength={40} placeholder="e.g. A1-01" value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <Field label="Label / shelf" htmlFor="bin-name">
              <Input id="bin-name" maxLength={120} placeholder="e.g. Top shelf stationery" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={addBin.isPending}>
                <Plus className="h-4 w-4" aria-hidden /> {addBin.isPending ? "Adding…" : "Add bin"}
              </Button>
            </div>
            {formError && <p role="alert" className="text-xs text-danger sm:col-span-3">{formError}</p>}
          </form>
        )}

        {binsQuery.isLoading && <TableSkeleton rows={3} />}
        {binsQuery.error && <p className="text-sm text-danger">{errText(binsQuery.error)}</p>}
        {!binsQuery.isLoading && !binsQuery.error && (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="stack-table w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-3 py-2 font-medium">Bin code</th>
                  <th className="px-3 py-2 font-medium">Label</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {bins.map((b) => (
                  <tr key={b.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2 font-mono font-medium" data-stack-title>{b.code}</td>
                    <td className="px-3 py-2 text-muted" data-label="Label">{b.name || "–"}</td>
                    <td className="px-3 py-2" data-label="Status">
                      <Badge tone={b.active ? "ok" : "neutral"}>{b.active ? "Active" : "Inactive"}</Badge>
                    </td>
                  </tr>
                ))}
                {!bins.length && (
                  <tr>
                    <td colSpan={3} className="px-3 py-6 text-center text-muted">
                      No bins defined for this warehouse yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tab 4: Categories & Units
// ---------------------------------------------------------------------------

function CategoriesUnitsTab({
  entityId,
  companies,
  onEntityChange,
  canManage,
}: {
  entityId: string;
  companies: { id: string; name: string }[];
  onEntityChange: (id: string) => void;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const [editingCat, setEditingCat] = useState<InvCategory | "new" | null>(null);
  const [addingUnit, setAddingUnit] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ["inventory", "categories", entityId, "all"],
    queryFn: () => api("GET /api/inventory/categories", { unit: entityId || undefined, query: { includeInactive: "1" } }),
    enabled: Boolean(entityId),
  });

  const unitsQuery = useQuery({
    queryKey: ["inventory", "units", entityId],
    queryFn: () => api("GET /api/inventory/units", { unit: entityId || undefined }),
    enabled: Boolean(entityId),
  });

  const categories = categoriesQuery.data?.categories ?? [];
  const units = unitsQuery.data?.units ?? [];

  // Build sorted tree rows with depth so parent/child hierarchy reads clearly
  const categoryTree = useMemo(() => {
    const byParent = new Map<string | null, InvCategory[]>();
    const ids = new Set(categories.map((c) => c.id));
    for (const c of categories) {
      const parentKey = c.parentId && ids.has(c.parentId) ? c.parentId : null;
      const list = byParent.get(parentKey) ?? [];
      list.push(c);
      byParent.set(parentKey, list);
    }
    const result: { category: InvCategory; depth: number; parentName: string }[] = [];
    const byId = new Map(categories.map((c) => [c.id, c]));
    const walk = (parentId: string | null, depth: number) => {
      const list = (byParent.get(parentId) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
      for (const c of list) {
        result.push({ category: c, depth, parentName: c.parentId ? byId.get(c.parentId)?.name ?? "" : "" });
        if (depth < 6) walk(c.id, depth + 1);
      }
    };
    walk(null, 0);
    return result;
  }, [categories]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <FilterBar
        actions={
          canManage ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => setAddingUnit(true)}>
                <Plus className="h-4 w-4" aria-hidden /> New unit
              </Button>
              <Button size="sm" onClick={() => setEditingCat("new")}>
                <Plus className="h-4 w-4" aria-hidden /> New category
              </Button>
            </>
          ) : undefined
        }
      >
        {companies.length > 1 ? (
          <Field label="Company" htmlFor="tax-company">
            <Select id="tax-company" value={entityId} onChange={(e) => onEntityChange(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
        ) : (
          <p className="py-1 text-sm text-muted">
            {categories.length} {categories.length === 1 ? "category" : "categories"} · {units.length} {units.length === 1 ? "unit" : "units"}
          </p>
        )}
      </FilterBar>

      <div className="grid flex-1 gap-8 lg:grid-cols-2 lg:gap-10">
        {/* Categories tree */}
        <FlatSection
          title="Item categories"
          badge={<Badge tone="neutral">{categories.length}</Badge>}
          className="border-b-0"
        >
          {categoriesQuery.isLoading && <div className="py-4"><TableSkeleton rows={4} /></div>}
          {categoriesQuery.error && <p className="py-4 text-sm text-danger">{errText(categoriesQuery.error)}</p>}
          {!categoriesQuery.isLoading && !categoriesQuery.error && (
            !categoryTree.length ? (
              <div className="py-6">
                <EmptyState
                  compact
                  icon={<Layers />}
                  title="No categories yet"
                  description="Add a category to group your catalogue items."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2.5 pr-4 font-medium">Category</th>
                      <th className="px-3 py-2.5 font-medium">Code</th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                      {canManage && <th className="py-2.5 pl-4 text-right font-medium">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {categoryTree.map(({ category, depth, parentName }) => (
                      <tr key={category.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="py-2.5 pr-4" data-stack-title>
                          <span className="font-medium" style={{ paddingLeft: depth > 0 ? `${depth * 14}px` : undefined }}>
                            {depth > 0 ? "↳ " : ""}
                            {category.name}
                          </span>
                          {parentName && <span className="block text-xs text-muted">Under {parentName}</span>}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-muted" data-label="Code">{category.code || "–"}</td>
                        <td className="px-3 py-2.5" data-label="Status">
                          <Badge tone={category.active ? "ok" : "neutral"}>{category.active ? "Active" : "Inactive"}</Badge>
                        </td>
                        {canManage && (
                          <td className="py-2.5 pl-4 text-right" data-actions>
                            <Button size="sm" variant="secondary" onClick={() => setEditingCat(category)}>
                              <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </FlatSection>

        {/* Units of measure */}
        <FlatSection
          title="Units of measure"
          badge={<Badge tone="neutral">{units.length}</Badge>}
          className="border-b-0"
        >
          {unitsQuery.isLoading && <div className="py-4"><TableSkeleton rows={4} /></div>}
          {unitsQuery.error && <p className="py-4 text-sm text-danger">{errText(unitsQuery.error)}</p>}
          {!unitsQuery.isLoading && !unitsQuery.error && (
            !units.length ? (
              <div className="py-6">
                <EmptyState
                  compact
                  icon={<Package />}
                  title="No units of measure yet"
                  description="Add counting or measurement units for your catalogue items."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2.5 pr-4 font-medium">Unit</th>
                      <th className="px-3 py-2.5 font-medium">Abbreviation</th>
                      <th className="py-2.5 pl-4 font-medium">Added</th>
                    </tr>
                  </thead>
                  <tbody>
                    {units.map((u) => (
                      <tr key={u.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="py-2.5 pr-4 font-medium" data-stack-title>{u.name}</td>
                        <td className="px-3 py-2.5 font-mono text-xs" data-label="Abbreviation">{u.abbreviation}</td>
                        <td className="whitespace-nowrap py-2.5 pl-4 text-muted" data-label="Added">{formatDay(u.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </FlatSection>
      </div>

      {editingCat && (
        <CategoryDialog
          category={editingCat === "new" ? null : editingCat}
          entityId={entityId}
          categories={categories}
          onClose={() => setEditingCat(null)}
          onSaved={() => {
            setEditingCat(null);
            void qc.invalidateQueries({ queryKey: ["inventory", "categories"] });
            void qc.invalidateQueries({ queryKey: ["inventory", "options"] });
          }}
        />
      )}

      {addingUnit && (
        <UnitDialog
          entityId={entityId}
          onClose={() => setAddingUnit(false)}
          onSaved={() => {
            setAddingUnit(false);
            void qc.invalidateQueries({ queryKey: ["inventory", "units"] });
            void qc.invalidateQueries({ queryKey: ["inventory", "options"] });
          }}
        />
      )}
    </div>
  );
}

function CategoryDialog({
  category,
  entityId,
  categories,
  onClose,
  onSaved,
}: {
  category: InvCategory | null;
  entityId: string;
  categories: InvCategory[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [code, setCode] = useState(category?.code ?? "");
  const [parentId, setParentId] = useState(category?.parentId ?? "");
  const [active, setActive] = useState(category?.active ?? true);
  const [formError, setFormError] = useState("");

  const save = useMutation({
    mutationFn: () => {
      const body = {
        entityId: category?.entityId ?? entityId,
        name: name.trim(),
        code: code.trim(),
        parentId: parentId || null,
        active,
      };
      return category
        ? api("PUT /api/inventory/categories/:id", { params: { id: category.id }, body })
        : api("POST /api/inventory/categories", { body });
    },
    onSuccess: (saved) => {
      toast(category ? `Updated category ${saved.name}.` : `Created category ${saved.name}.`);
      onSaved();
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
    if (!name.trim()) return setFormError("Enter the category name.");
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={category ? `Edit category · ${category.name}` : "New category"}
      description="Organise stock items into a clean hierarchy."
      size="sm"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="inv-cat-form" loading={save.isPending}>
            {category ? "Save changes" : "Create category"}
          </Button>
        </>
      }
    >
      <form id="inv-cat-form" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category name *" htmlFor="cg-name" className="sm:col-span-2">
            <Input id="cg-name" required maxLength={120} placeholder="e.g. Office Stationery" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Code" htmlFor="cg-code">
            <Input id="cg-code" maxLength={40} placeholder="e.g. STAT" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Parent category" htmlFor="cg-parent">
            <Select id="cg-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">Top-level category</option>
              {categories
                .filter((c) => c.id !== category?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </Select>
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>

        {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
      </form>
    </Dialog>
  );
}

function UnitDialog({
  entityId,
  onClose,
  onSaved,
}: {
  entityId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [abbreviation, setAbbreviation] = useState("");
  const [formError, setFormError] = useState("");

  const save = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/units", {
        body: { entityId, name: name.trim(), abbreviation: abbreviation.trim() },
      }),
    onSuccess: (saved) => {
      toast(`Added unit ${saved.name} (${saved.abbreviation}).`);
      onSaved();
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
    if (!name.trim()) return setFormError("Enter the unit name (e.g. Bottle).");
    if (!abbreviation.trim()) return setFormError("Enter the abbreviation (e.g. btl).");
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New unit of measure"
      description="Add a custom counting or measurement unit for catalogue items."
      size="sm"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="inv-unit-form" loading={save.isPending}>
            Add unit
          </Button>
        </>
      }
    >
      <form id="inv-unit-form" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Unit name *" htmlFor="u-name">
            <Input id="u-name" required maxLength={60} placeholder="e.g. Bottle" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Abbreviation *" htmlFor="u-abbr">
            <Input id="u-abbr" required maxLength={20} placeholder="e.g. btl" value={abbreviation} onChange={(e) => setAbbreviation(e.target.value)} />
          </Field>
        </div>

        {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
      </form>
    </Dialog>
  );
}

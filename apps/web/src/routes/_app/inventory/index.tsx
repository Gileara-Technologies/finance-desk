import type { InvAlert, InvAlertSeverity, InvAlertStatus, InvAlertType } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  Boxes,
  Check,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  Laptop,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import { DonutChart, MiniBarChart } from "@/components/charts";
import {
  ActionMenu,
  EmptyState,
  FilterBar,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  INV_ALERT_STATUS_LABEL,
  INV_ALERT_TYPE_LABEL,
  INV_MOVEMENT_TONE,
  INV_MOVEMENT_TYPE_LABEL,
  INV_SEVERITY_LABEL,
  INV_SEVERITY_TONE,
  INV_STATUS_TONE,
  errMessage,
  formatDate,
  formatDateTime,
  formatQty,
  formatSignedQty,
  invKeys,
  pesewasToCedis,
  useInvAlerts,
  useInvDashboard,
  useInvOptions,
} from "@/lib/inventory";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/inventory/")({ component: InventoryOverviewPage });

type TabId = "overview" | "alerts" | "intelligence";

function InventoryOverviewPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabId>("overview");

  // Overview / Intelligence filters
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [searchText, setSearchText] = useState("");

  // Alerts filters
  const [alertStatus, setAlertStatus] = useState<string>("open");
  const [alertSeverity, setAlertSeverity] = useState<string>("");
  const [alertType, setAlertType] = useState<string>("");
  const [alertSearch, setAlertSearch] = useState("");

  const options = useInvOptions();
  const dashboard = useInvDashboard();
  const alertsQuery = useInvAlerts({
    status: alertStatus === "all" ? undefined : alertStatus,
    severity: alertSeverity || undefined,
    alertType: alertType || undefined,
  });

  const alertAction = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "acknowledged" | "resolved" }) =>
      api("POST /api/inventory/alerts/:id", { params: { id }, body: { status } }),
    onSuccess: (_data, vars) => {
      toast(vars.status === "resolved" ? "Alert marked as resolved." : "Alert acknowledged.");
      void qc.invalidateQueries({ queryKey: invKeys.all });
    },
    onError: (err) => toast(errMessage(err), "warn"),
  });

  const warehouses = options.data?.warehouses ?? [];
  const data = dashboard.data;
  const kpis = data?.kpis;

  const filteredMovements = useMemo(() => {
    const list = data?.recentMovements ?? [];
    const q = searchText.trim().toLowerCase();
    return list.filter((m) => {
      if (warehouseFilter && m.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return (
        (m.itemName ?? "").toLowerCase().includes(q) ||
        (m.sku ?? "").toLowerCase().includes(q) ||
        (m.warehouseName ?? "").toLowerCase().includes(q) ||
        (m.note ?? "").toLowerCase().includes(q) ||
        INV_MOVEMENT_TYPE_LABEL[m.movementType].toLowerCase().includes(q)
      );
    });
  }, [data?.recentMovements, warehouseFilter, searchText]);

  const filteredAlerts = useMemo(() => {
    const list = alertsQuery.data?.alerts ?? [];
    const q = alertSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.message.toLowerCase().includes(q) ||
        INV_ALERT_TYPE_LABEL[a.alertType].toLowerCase().includes(q) ||
        INV_SEVERITY_LABEL[a.severity].toLowerCase().includes(q),
    );
  }, [alertsQuery.data?.alerts, alertSearch]);

  const filteredValuation = useMemo(() => {
    const list = data?.valuationByWarehouse ?? [];
    const q = searchText.trim().toLowerCase();
    return list.filter((v) => {
      if (warehouseFilter && v.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return v.warehouseName.toLowerCase().includes(q);
    });
  }, [data?.valuationByWarehouse, warehouseFilter, searchText]);

  const valuationTotals = useMemo(
    () =>
      filteredValuation.reduce(
        (acc, v) => ({
          skuCount: acc.skuCount + v.skuCount,
          totalQty: acc.totalQty + v.totalQty,
          lowStockCount: acc.lowStockCount + v.lowStockCount,
          totalValuePesewas: acc.totalValuePesewas + v.totalValuePesewas,
        }),
        { skuCount: 0, totalQty: 0, lowStockCount: 0, totalValuePesewas: 0 },
      ),
    [filteredValuation],
  );

  const filteredDeadStock = useMemo(() => {
    const list = data?.deadStock ?? [];
    const q = searchText.trim().toLowerCase();
    return list.filter((d) => {
      if (warehouseFilter && d.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return d.itemName.toLowerCase().includes(q) || d.sku.toLowerCase().includes(q) || d.warehouseName.toLowerCase().includes(q);
    });
  }, [data?.deadStock, warehouseFilter, searchText]);

  const filteredBurnRate = useMemo(() => {
    const list = data?.burnRate ?? [];
    const q = searchText.trim().toLowerCase();
    if (!q) return list;
    return list.filter((b) => b.itemName.toLowerCase().includes(q) || b.sku.toLowerCase().includes(q));
  }, [data?.burnRate, searchText]);

  const openAlertCount = kpis?.openAlerts ?? 0;

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: invKeys.all });
  };

  return (
    <PageShell>
      <PageHeader
        icon={<Boxes />}
        title="Centra Inventory"
        subtitle={unit?.name}
        badge={openAlertCount > 0 ? <Badge tone="warn">{openAlertCount} open alert{openAlertCount === 1 ? "" : "s"}</Badge> : undefined}
        actions={
          <>
            <ActionMenu
              label="More"
              size="sm"
              icon={<MoreHorizontal className="h-4 w-4" />}
              items={[
                { label: "Receive goods (GRN)", to: "/inventory/movements", icon: <ArrowLeftRight /> },
                { label: "Stock on hand", to: "/inventory/stock", icon: <Boxes /> },
                { label: "Physical stocktakes", to: "/inventory/stocktakes", icon: <ClipboardCheck /> },
                { label: "Fixed assets", to: "/inventory/assets", icon: <ShieldCheck /> },
                { label: "Refresh data", onSelect: refreshAll, icon: <RefreshCw /> },
              ]}
            />
            <Link to={"/inventory/requisitions" as "/inventory"}>
              <Button size="sm">
                <Plus className="h-4 w-4" /> New requisition
              </Button>
            </Link>
          </>
        }
        tabs={
          <SectionTabs<TabId>
            label="Inventory sections"
            value={tab}
            onChange={setTab}
            items={[
              { id: "overview", label: "Overview" },
              {
                id: "alerts",
                label: (
                  <>
                    <span>Alerts &amp; Exceptions</span>
                    {openAlertCount > 0 && <Badge tone="warn">{openAlertCount}</Badge>}
                  </>
                ),
              },
              { id: "intelligence", label: "Valuation & Intelligence" },
            ]}
          />
        }
      />

      <PageBody flush>
        {dashboard.isLoading && tab !== "alerts" && (
          <div className="flex flex-col gap-6">
            {tab === "overview" && <StatStripSkeleton cols={4} />}
            <TableSkeleton rows={6} />
          </div>
        )}
        {dashboard.error && tab !== "alerts" && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {errMessage(dashboard.error)}
          </p>
        )}

        {tab === "overview" && data && kpis && (
          <div className="flex flex-col gap-6">
            <StatStrip aria-label="Key metrics" cols={4}>
              <MetricTile
                to="/inventory/stock"
                label="Stock valuation"
                value={pesewasToCedis(kpis.totalStockValuePesewas)}
                hint={`${kpis.totalSkus} active SKU${kpis.totalSkus === 1 ? "" : "s"}`}
                tone="accent"
              />
              <MetricTile
                to="/inventory/stock"
                label="Low & out of stock"
                value={String(kpis.lowStockCount + kpis.outOfStockCount)}
                hint={`${kpis.outOfStockCount} out of stock · ${kpis.lowStockCount} low`}
                tone={kpis.outOfStockCount > 0 ? "danger" : kpis.lowStockCount > 0 ? "warn" : "ok"}
              />
              <MetricTile
                to="/inventory/requisitions"
                label="Pending operations"
                value={String(kpis.pendingRequisitions + kpis.inTransitTransfers + kpis.openStocktakes)}
                hint={`${kpis.pendingRequisitions} req · ${kpis.inTransitTransfers} transit · ${kpis.openStocktakes} counts`}
                tone={kpis.waitingForMe > 0 ? "warn" : "default"}
              />
              <MetricTile
                to="/inventory/assets"
                label="Active fixed assets"
                value={String(kpis.activeAssets)}
                hint={`${kpis.openAlerts} open alert${kpis.openAlerts === 1 ? "" : "s"} · ${kpis.waitingForMe} waiting`}
                tone={kpis.openAlerts > 0 ? "warn" : "default"}
              />
            </StatStrip>

            <FilterBar>
              <Field label="Warehouse" htmlFor="inv-ov-warehouse" className="min-w-[180px]">
                <Select id="inv-ov-warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                  <option value="">All warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Search movements" htmlFor="inv-ov-search" className="min-w-[220px] flex-1">
                <Input
                  id="inv-ov-search"
                  type="search"
                  placeholder="Item, SKU, warehouse or note…"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </Field>
            </FilterBar>

            <SplitCanvas
              rail={
                <InspectorRail>
                  <InspectorSection
                    title="Warehouse valuation"
                    action={
                      <Link
                        to={"/inventory/stock" as "/inventory"}
                        className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent hover:underline"
                      >
                        Stock <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    }
                  >
                    {data.valuationByWarehouse.length === 0 ? (
                      <p className="text-xs text-muted">No stocked warehouses yet.</p>
                    ) : (
                      <ul className="divide-y divide-border/70">
                        {data.valuationByWarehouse.slice(0, 6).map((wh) => (
                          <li key={wh.warehouseId} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-medium text-text">{wh.warehouseName}</div>
                              <div className="text-[11px] text-muted tabular-nums">
                                {wh.skuCount} SKU{wh.skuCount === 1 ? "" : "s"}
                                {wh.lowStockCount > 0 ? ` · ${wh.lowStockCount} low` : ""}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-text">
                              {pesewasToCedis(wh.totalValuePesewas)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </InspectorSection>

                  <InspectorSection title="Operations">
                    <nav aria-label="Inventory workspaces" className="grid gap-1">
                      {[
                        { label: "Stock & catalogue", to: "/inventory/stock", icon: <Boxes className="h-3.5 w-3.5" /> },
                        { label: "Movements & GRNs", to: "/inventory/movements", icon: <ArrowLeftRight className="h-3.5 w-3.5" /> },
                        { label: "Stock requisitions", to: "/inventory/requisitions", icon: <ClipboardList className="h-3.5 w-3.5" /> },
                        { label: "Physical stocktakes", to: "/inventory/stocktakes", icon: <ClipboardCheck className="h-3.5 w-3.5" /> },
                        { label: "Fixed assets & custody", to: "/inventory/assets", icon: <ShieldCheck className="h-3.5 w-3.5" /> },
                      ].map((item) => (
                        <Link
                          key={item.to}
                          to={item.to as "/inventory"}
                          className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[13px] text-text/85 transition-colors hover:bg-surface-2 hover:text-text"
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <span className="shrink-0 text-muted">{item.icon}</span>
                            <span className="truncate">{item.label}</span>
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                        </Link>
                      ))}
                    </nav>
                  </InspectorSection>
                </InspectorRail>
              }
            >
              <FlatSection title="Stock health & valuation" padded>
                <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-border">
                  <DonutChart
                    title="Stock health"
                    totalLabel="Active SKUs"
                    segments={[
                      {
                        label: "In stock",
                        value: Math.max(0, kpis.totalSkus - kpis.lowStockCount - kpis.outOfStockCount),
                        tone: "ok",
                      },
                      { label: "Low stock", value: kpis.lowStockCount, tone: "warn" },
                      { label: "Out of stock", value: kpis.outOfStockCount, tone: "danger" },
                    ]}
                  />
                  <div className="md:pl-6">
                    <MiniBarChart
                      title="Warehouse valuation"
                      items={data.valuationByWarehouse.slice(0, 5).map((wh) => ({
                        label: wh.warehouseName,
                        value: wh.totalValuePesewas,
                        formatted: pesewasToCedis(wh.totalValuePesewas),
                        tone: wh.lowStockCount > 0 ? "warn" : "accent",
                      }))}
                    />
                  </div>
                </div>
              </FlatSection>

              {data.openAlerts.length > 0 && (
                <FlatSection
                  title="Open alerts & exceptions"
                  badge={<Badge tone="warn">{data.openAlerts.length}</Badge>}
                  action={
                    <Button variant="secondary" size="sm" onClick={() => setTab("alerts")}>
                      View all alerts
                    </Button>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Alert</th>
                          <th className="px-3 py-2.5 font-semibold">Type</th>
                          <th className="px-3 py-2.5 font-semibold">Severity</th>
                          <th className="px-3 py-2.5 font-semibold">Created</th>
                          <th className="py-2.5 pl-4 text-right font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.openAlerts.slice(0, 6).map((alert) => (
                          <AlertRow
                            key={alert.id}
                            alert={alert}
                            busy={alertAction.isPending && alertAction.variables?.id === alert.id}
                            onAction={(status) => alertAction.mutate({ id: alert.id, status })}
                            showStatus={false}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </FlatSection>
              )}

              <FlatSection
                title="Recent stock movements"
                action={
                  <Link to={"/inventory/movements" as "/inventory"}>
                    <Button variant="secondary" size="sm">
                      Open full ledger
                    </Button>
                  </Link>
                }
              >
                {filteredMovements.length === 0 ? (
                  <div className="py-6">
                    <EmptyState
                      compact
                      icon={<ArrowLeftRight />}
                      title="No stock movements match the current filter"
                      description="Adjust your warehouse or search filter, or post a receipt in Movements & GRNs."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Item</th>
                          <th className="px-3 py-2.5 font-semibold">Movement</th>
                          <th className="px-3 py-2.5 font-semibold">Warehouse</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Quantity</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Unit cost</th>
                          <th className="px-3 py-2.5 font-semibold">Date</th>
                          <th className="py-2.5 pl-3 font-semibold">Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMovements.map((m) => (
                          <tr key={m.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td className="py-2.5 pr-4 font-medium">
                              {m.itemName || m.itemId}
                              {m.sku && <span className="ml-2 font-mono text-xs text-muted">{m.sku}</span>}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge tone={INV_MOVEMENT_TONE[m.movementType]}>{INV_MOVEMENT_TYPE_LABEL[m.movementType]}</Badge>
                            </td>
                            <td className="px-3 py-2.5 text-muted">{m.warehouseName || m.warehouseId}</td>
                            <td className={`whitespace-nowrap px-3 py-2.5 text-right font-mono font-medium tabular-nums ${m.qtyDelta < 0 ? "text-danger" : "text-success"}`}>
                              {formatSignedQty(m.qtyDelta)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-muted">{pesewasToCedis(m.unitCostPesewas)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-muted">{formatDateTime(m.createdAt)}</td>
                            <td className="max-w-xs truncate py-2.5 pl-3 text-muted">{m.note || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </FlatSection>
            </SplitCanvas>
          </div>
        )}

        {tab === "alerts" && (
          <div className="flex flex-col gap-6">
            <FilterBar>
              <Field label="Status" htmlFor="inv-alert-status" className="min-w-[140px]">
                <Select id="inv-alert-status" value={alertStatus} onChange={(e) => setAlertStatus(e.target.value)}>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                  <option value="all">All statuses</option>
                </Select>
              </Field>
              <Field label="Severity" htmlFor="inv-alert-severity" className="min-w-[140px]">
                <Select id="inv-alert-severity" value={alertSeverity} onChange={(e) => setAlertSeverity(e.target.value)}>
                  <option value="">All severities</option>
                  {(["critical", "warning", "info"] as InvAlertSeverity[]).map((s) => (
                    <option key={s} value={s}>
                      {INV_SEVERITY_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Alert type" htmlFor="inv-alert-type" className="min-w-[160px]">
                <Select id="inv-alert-type" value={alertType} onChange={(e) => setAlertType(e.target.value)}>
                  <option value="">All types</option>
                  {(Object.keys(INV_ALERT_TYPE_LABEL) as InvAlertType[]).map((t) => (
                    <option key={t} value={t}>
                      {INV_ALERT_TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Search alerts" htmlFor="inv-alert-search" className="min-w-[200px] flex-1">
                <Input
                  id="inv-alert-search"
                  type="search"
                  placeholder="Filter by message…"
                  value={alertSearch}
                  onChange={(e) => setAlertSearch(e.target.value)}
                />
              </Field>
            </FilterBar>

            {alertsQuery.isLoading && <TableSkeleton rows={5} />}
            {alertsQuery.error && (
              <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
                {errMessage(alertsQuery.error)}
              </p>
            )}
            {alertsQuery.data && (
              <FlatSection
                title="Alerts & Exceptions"
                badge={<Badge tone="neutral">{filteredAlerts.length}</Badge>}
              >
                {filteredAlerts.length === 0 ? (
                  <div className="py-6">
                    <EmptyState
                      compact
                      icon={<AlertTriangle />}
                      title="No alerts match these filters"
                      description="Everything looks clear for the selected status, severity, and alert type."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Alert</th>
                          <th className="px-3 py-2.5 font-semibold">Type</th>
                          <th className="px-3 py-2.5 font-semibold">Severity</th>
                          <th className="px-3 py-2.5 font-semibold">Status</th>
                          <th className="px-3 py-2.5 font-semibold">Created</th>
                          <th className="py-2.5 pl-4 text-right font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAlerts.map((alert) => (
                          <AlertRow
                            key={alert.id}
                            alert={alert}
                            busy={alertAction.isPending && alertAction.variables?.id === alert.id}
                            onAction={(status) => alertAction.mutate({ id: alert.id, status })}
                            showStatus
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </FlatSection>
            )}
          </div>
        )}

        {tab === "intelligence" && data && (
          <div className="flex flex-col gap-6">
            <FilterBar>
              <Field label="Warehouse" htmlFor="inv-int-warehouse" className="min-w-[180px]">
                <Select id="inv-int-warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                  <option value="">All warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Search items" htmlFor="inv-int-search" className="min-w-[220px] flex-1">
                <Input
                  id="inv-int-search"
                  type="search"
                  placeholder="SKU, item or warehouse…"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </Field>
            </FilterBar>

            <FlatSection title="Stock valuation by warehouse">
              {filteredValuation.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<Boxes />}
                    title="No warehouse stock valuation records yet"
                    description="Post goods receipts to populate warehouse stock valuation."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Warehouse</th>
                        <th className="px-3 py-2.5 text-right font-semibold">SKUs</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Total qty</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Low stock</th>
                        <th className="py-2.5 pl-4 text-right font-semibold">Valuation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredValuation.map((row) => (
                        <tr key={row.warehouseId} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                          <td className="py-2.5 pr-4 font-medium">{row.warehouseName}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{row.skuCount}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(row.totalQty)}</td>
                          <td className="px-3 py-2.5 text-right">
                            {row.lowStockCount > 0 ? <Badge tone="warn">{row.lowStockCount}</Badge> : <span className="text-muted">0</span>}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pl-4 text-right font-mono font-medium tabular-nums">{pesewasToCedis(row.totalValuePesewas)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-border bg-surface-2/60 font-semibold">
                        <td className="py-2.5 pr-4">Total</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{valuationTotals.skuCount}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(valuationTotals.totalQty)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{valuationTotals.lowStockCount}</td>
                        <td className="whitespace-nowrap py-2.5 pl-4 text-right font-mono tabular-nums">{pesewasToCedis(valuationTotals.totalValuePesewas)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </FlatSection>

            <FlatSection title="Consumption & burn rate (last 30 days)">
              {filteredBurnRate.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<ClipboardList />}
                    title="No consumption activity recorded in the last 30 days"
                    description="Issued requisitions and outbound movements will appear here."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Item</th>
                        <th className="px-3 py-2.5 text-right font-semibold">On hand</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Issued (30d)</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Avg daily burn</th>
                        <th className="py-2.5 pl-4 text-right font-semibold">Est. days left</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredBurnRate.map((item) => {
                        const daysTone =
                          item.daysRemaining === null
                            ? "neutral"
                            : item.daysRemaining <= 7
                              ? "danger"
                              : item.daysRemaining <= 14
                                ? "warn"
                                : "ok";
                        return (
                          <tr key={item.itemId} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td className="py-2.5 pr-4 font-medium">
                              {item.itemName}
                              <span className="ml-2 font-mono text-xs text-muted">{item.sku}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(item.qtyOnHand)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(item.issuedLast30Days)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(item.avgDailyBurn)}/day</td>
                            <td className="py-2.5 pl-4 text-right">
                              {item.daysRemaining === null ? (
                                <span className="text-muted">—</span>
                              ) : (
                                <Badge tone={daysTone}>{Math.round(item.daysRemaining)} d</Badge>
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

            <FlatSection title="Slow-moving & dead stock">
              {filteredDeadStock.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<Laptop />}
                    title="No slow-moving or dead stock flagged"
                    description="All stocked items have moved within the healthy turnover window."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Item</th>
                        <th className="px-3 py-2.5 font-semibold">Warehouse</th>
                        <th className="px-3 py-2.5 text-right font-semibold">On hand</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                        <th className="px-3 py-2.5 font-semibold">Last movement</th>
                        <th className="py-2.5 pl-4 text-right font-semibold">Days idle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDeadStock.map((item) => (
                        <tr key={`${item.warehouseId}-${item.itemId}`} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                          <td className="py-2.5 pr-4 font-medium">
                            {item.itemName}
                            <span className="ml-2 font-mono text-xs text-muted">{item.sku}</span>
                          </td>
                          <td className="px-3 py-2.5 text-muted">{item.warehouseName}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(item.qtyOnHand)}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">{pesewasToCedis(item.valuePesewas)}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-muted">{item.lastMovementAt ? formatDate(item.lastMovementAt) : "Never"}</td>
                          <td className="py-2.5 pl-4 text-right">
                            <Badge tone={item.daysIdle >= 90 ? "danger" : "warn"}>{item.daysIdle} d</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </FlatSection>
          </div>
        )}
      </PageBody>
    </PageShell>
  );
}

function AlertRow({
  alert,
  busy,
  onAction,
  showStatus,
}: {
  alert: InvAlert;
  busy: boolean;
  onAction: (status: Exclude<InvAlertStatus, "open">) => void;
  showStatus: boolean;
}) {
  return (
    <tr className="border-b border-border last:border-0 hover:bg-surface-2/60">
      <td className="py-3 pr-4 font-medium">{alert.message}</td>
      <td className="px-3 py-3 text-muted">{INV_ALERT_TYPE_LABEL[alert.alertType]}</td>
      <td className="px-3 py-3">
        <Badge tone={INV_SEVERITY_TONE[alert.severity]}>{INV_SEVERITY_LABEL[alert.severity]}</Badge>
      </td>
      {showStatus && (
        <td className="px-3 py-3">
          <Badge tone={INV_STATUS_TONE[alert.status] ?? "neutral"}>{INV_ALERT_STATUS_LABEL[alert.status] ?? alert.status}</Badge>
        </td>
      )}
      <td className="whitespace-nowrap px-3 py-3 text-muted">{formatDateTime(alert.createdAt)}</td>
      <td className="py-3 pl-4 text-right">
        <div className="inline-flex flex-wrap justify-end gap-2">
          {alert.status === "open" && (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => onAction("acknowledged")}>
              <Check className="h-3.5 w-3.5" /> Acknowledge
            </Button>
          )}
          {alert.status !== "resolved" ? (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => onAction("resolved")}>
              <CheckCheck className="h-3.5 w-3.5" /> Resolve
            </Button>
          ) : (
            <span className="text-xs text-muted">{alert.ackedAt ? `Resolved ${formatDate(alert.ackedAt)}` : "Resolved"}</span>
          )}
        </div>
      </td>
    </tr>
  );
}

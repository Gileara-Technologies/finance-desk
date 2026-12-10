import type { InvAlert, InvAlertSeverity, InvAlertStatus, InvAlertType } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Check,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  Laptop,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Toolbar } from "@/components/ui/toolbar";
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
    <div className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      {/* Zone 1: Heading */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-text">Centra Inventory</h1>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">
            Consumable stock control, warehouse custody, internal requisitions, and fixed asset accountability
            {unit?.name ? ` for ${unit.name}` : ""}.
          </p>
        </div>
        <div className="cx-actions flex flex-wrap items-center gap-2">
          <Link to={"/inventory/requisitions" as "/inventory"}>
            <Button>
              <Plus className="h-4 w-4" /> New requisition
            </Button>
          </Link>
        </div>
      </header>

      {/* Zone 2: SectionTabs */}
      <div className="mt-6">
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
      </div>

      {/* Zone 3 & 4: Toolbar (Filters + Secondary Actions) */}
      {tab === "overview" && (
        <Toolbar
          actions={
            <>
              <Link to={"/inventory/movements" as "/inventory"}>
                <Button variant="secondary" size="sm">
                  <ArrowLeftRight className="h-4 w-4" /> Receive goods
                </Button>
              </Link>
              <Link to={"/inventory/stocktakes" as "/inventory"}>
                <Button variant="secondary" size="sm">
                  <ClipboardCheck className="h-4 w-4" /> Stocktakes
                </Button>
              </Link>
              <Button variant="secondary" size="sm" onClick={refreshAll}>
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
            </>
          }
        >
          <Field label="Warehouse" htmlFor="inv-ov-warehouse">
            <Select id="inv-ov-warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
              <option value="">All warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search movements" htmlFor="inv-ov-search">
            <Input
              id="inv-ov-search"
              type="search"
              placeholder="Item, SKU, warehouse or note…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </Field>
        </Toolbar>
      )}

      {tab === "alerts" && (
        <Toolbar
          actions={
            <Button variant="secondary" size="sm" onClick={refreshAll}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          }
        >
          <Field label="Status" htmlFor="inv-alert-status">
            <Select id="inv-alert-status" value={alertStatus} onChange={(e) => setAlertStatus(e.target.value)}>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
              <option value="all">All statuses</option>
            </Select>
          </Field>
          <Field label="Severity" htmlFor="inv-alert-severity">
            <Select id="inv-alert-severity" value={alertSeverity} onChange={(e) => setAlertSeverity(e.target.value)}>
              <option value="">All severities</option>
              {(["critical", "warning", "info"] as InvAlertSeverity[]).map((s) => (
                <option key={s} value={s}>
                  {INV_SEVERITY_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Alert type" htmlFor="inv-alert-type">
            <Select id="inv-alert-type" value={alertType} onChange={(e) => setAlertType(e.target.value)}>
              <option value="">All types</option>
              {(Object.keys(INV_ALERT_TYPE_LABEL) as InvAlertType[]).map((t) => (
                <option key={t} value={t}>
                  {INV_ALERT_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search alerts" htmlFor="inv-alert-search">
            <Input
              id="inv-alert-search"
              type="search"
              placeholder="Filter by message…"
              value={alertSearch}
              onChange={(e) => setAlertSearch(e.target.value)}
            />
          </Field>
        </Toolbar>
      )}

      {tab === "intelligence" && (
        <Toolbar
          actions={
            <>
              <Link to={"/inventory/stock" as "/inventory"}>
                <Button variant="secondary" size="sm">
                  <Boxes className="h-4 w-4" /> Stock on hand
                </Button>
              </Link>
              <Button variant="secondary" size="sm" onClick={refreshAll}>
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
            </>
          }
        >
          <Field label="Warehouse" htmlFor="inv-int-warehouse">
            <Select id="inv-int-warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
              <option value="">All warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search items" htmlFor="inv-int-search">
            <Input
              id="inv-int-search"
              type="search"
              placeholder="SKU, item or warehouse…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </Field>
        </Toolbar>
      )}

      {/* Zone 5: Records */}
      {dashboard.isLoading && tab !== "alerts" && <p className="mt-6 text-sm text-muted">Loading inventory overview…</p>}
      {dashboard.error && tab !== "alerts" && <p className="mt-6 text-sm text-danger">{errMessage(dashboard.error)}</p>}

      {tab === "overview" && data && kpis && (
        <div className="mt-6 grid gap-6">
          <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiTile
              to="/inventory/stock"
              icon={<Boxes className="h-4 w-4" />}
              label="Stock valuation"
              value={pesewasToCedis(kpis.totalStockValuePesewas)}
              sub={`${kpis.totalSkus} active SKU${kpis.totalSkus === 1 ? "" : "s"}`}
            />
            <KpiTile
              to="/inventory/stock"
              icon={<AlertTriangle className="h-4 w-4" />}
              label="Low & out of stock"
              value={String(kpis.lowStockCount + kpis.outOfStockCount)}
              sub={`${kpis.outOfStockCount} out of stock · ${kpis.lowStockCount} low`}
              tone={kpis.outOfStockCount > 0 ? "danger" : kpis.lowStockCount > 0 ? "warn" : undefined}
            />
            <KpiTile
              to="/inventory/requisitions"
              icon={<ClipboardList className="h-4 w-4" />}
              label="Pending operations"
              value={String(kpis.pendingRequisitions + kpis.inTransitTransfers + kpis.openStocktakes)}
              sub={`${kpis.pendingRequisitions} req · ${kpis.inTransitTransfers} transit · ${kpis.openStocktakes} counts`}
              tone={kpis.waitingForMe > 0 ? "warn" : undefined}
            />
            <KpiTile
              to="/inventory/assets"
              icon={<Laptop className="h-4 w-4" />}
              label="Active fixed assets"
              value={String(kpis.activeAssets)}
              sub={`${kpis.openAlerts} open alert${kpis.openAlerts === 1 ? "" : "s"} · ${kpis.waitingForMe} waiting`}
              tone={kpis.openAlerts > 0 ? "warn" : undefined}
            />
          </section>

          {data.openAlerts.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Open alerts &amp; exceptions</CardTitle>
                <Button variant="secondary" size="sm" onClick={() => setTab("alerts")}>
                  View all alerts
                </Button>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                      <th className="px-4 py-2.5 font-semibold">Alert</th>
                      <th className="px-4 py-2.5 font-semibold">Type</th>
                      <th className="px-4 py-2.5 font-semibold">Severity</th>
                      <th className="px-4 py-2.5 font-semibold">Created</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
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
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Recent stock movements</CardTitle>
              <Link to={"/inventory/movements" as "/inventory"}>
                <Button variant="secondary" size="sm">
                  Open full ledger
                </Button>
              </Link>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2.5 font-semibold">Item</th>
                    <th className="px-4 py-2.5 font-semibold">Movement</th>
                    <th className="px-4 py-2.5 font-semibold">Warehouse</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Quantity</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Unit cost</th>
                    <th className="px-4 py-2.5 font-semibold">Date</th>
                    <th className="px-4 py-2.5 font-semibold">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMovements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-muted">
                        No stock movements match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredMovements.map((m) => (
                      <tr key={m.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="px-4 py-3 font-medium">
                          {m.itemName || m.itemId}
                          {m.sku && <span className="ml-2 font-mono text-xs text-muted">{m.sku}</span>}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={INV_MOVEMENT_TONE[m.movementType]}>{INV_MOVEMENT_TYPE_LABEL[m.movementType]}</Badge>
                        </td>
                        <td className="px-4 py-3 text-muted">{m.warehouseName || m.warehouseId}</td>
                        <td className={`px-4 py-3 text-right font-mono font-medium ${m.qtyDelta < 0 ? "text-danger" : "text-success"}`}>
                          {formatSignedQty(m.qtyDelta)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-muted">{pesewasToCedis(m.unitCostPesewas)}</td>
                        <td className="px-4 py-3 text-muted">{formatDateTime(m.createdAt)}</td>
                        <td className="max-w-xs truncate px-4 py-3 text-muted">{m.note || "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === "alerts" && (
        <div className="mt-6">
          {alertsQuery.isLoading && <p className="text-sm text-muted">Loading alerts…</p>}
          {alertsQuery.error && <p className="text-sm text-danger">{errMessage(alertsQuery.error)}</p>}
          {alertsQuery.data && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Alerts &amp; Exceptions ({filteredAlerts.length})
                </CardTitle>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                      <th className="px-4 py-2.5 font-semibold">Alert</th>
                      <th className="px-4 py-2.5 font-semibold">Type</th>
                      <th className="px-4 py-2.5 font-semibold">Severity</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Created</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAlerts.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-muted">
                          No alerts match these filters.
                        </td>
                      </tr>
                    ) : (
                      filteredAlerts.map((alert) => (
                        <AlertRow
                          key={alert.id}
                          alert={alert}
                          busy={alertAction.isPending && alertAction.variables?.id === alert.id}
                          onAction={(status) => alertAction.mutate({ id: alert.id, status })}
                          showStatus
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {tab === "intelligence" && data && (
        <div className="mt-6 grid gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Stock valuation by warehouse</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2.5 font-semibold">Warehouse</th>
                    <th className="px-4 py-2.5 text-right font-semibold">SKUs</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total qty</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Low stock</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Valuation</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredValuation.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted">
                        No warehouse stock valuation records yet.
                      </td>
                    </tr>
                  ) : (
                    filteredValuation.map((row) => (
                      <tr key={row.warehouseId} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="px-4 py-3 font-medium">{row.warehouseName}</td>
                        <td className="px-4 py-3 text-right font-mono">{row.skuCount}</td>
                        <td className="px-4 py-3 text-right font-mono">{formatQty(row.totalQty)}</td>
                        <td className="px-4 py-3 text-right">
                          {row.lowStockCount > 0 ? <Badge tone="warn">{row.lowStockCount}</Badge> : <span className="text-muted">0</span>}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium">{pesewasToCedis(row.totalValuePesewas)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredValuation.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-border bg-surface-2 font-semibold">
                      <td className="px-4 py-3">Total</td>
                      <td className="px-4 py-3 text-right font-mono">{valuationTotals.skuCount}</td>
                      <td className="px-4 py-3 text-right font-mono">{formatQty(valuationTotals.totalQty)}</td>
                      <td className="px-4 py-3 text-right font-mono">{valuationTotals.lowStockCount}</td>
                      <td className="px-4 py-3 text-right font-mono">{pesewasToCedis(valuationTotals.totalValuePesewas)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Consumption &amp; burn rate (last 30 days)</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2.5 font-semibold">Item</th>
                    <th className="px-4 py-2.5 text-right font-semibold">On hand</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Issued (30d)</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Avg daily burn</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Est. days left</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBurnRate.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted">
                        No consumption activity recorded in the last 30 days.
                      </td>
                    </tr>
                  ) : (
                    filteredBurnRate.map((item) => {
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
                          <td className="px-4 py-3 font-medium">
                            {item.itemName}
                            <span className="ml-2 font-mono text-xs text-muted">{item.sku}</span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono">{formatQty(item.qtyOnHand)}</td>
                          <td className="px-4 py-3 text-right font-mono">{formatQty(item.issuedLast30Days)}</td>
                          <td className="px-4 py-3 text-right font-mono">{formatQty(item.avgDailyBurn)}/day</td>
                          <td className="px-4 py-3 text-right">
                            {item.daysRemaining === null ? (
                              <span className="text-muted">—</span>
                            ) : (
                              <Badge tone={daysTone}>{Math.round(item.daysRemaining)} d</Badge>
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

          <Card>
            <CardHeader>
              <CardTitle>Slow-moving &amp; dead stock</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2.5 font-semibold">Item</th>
                    <th className="px-4 py-2.5 font-semibold">Warehouse</th>
                    <th className="px-4 py-2.5 text-right font-semibold">On hand</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                    <th className="px-4 py-2.5 font-semibold">Last movement</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Days idle</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDeadStock.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-muted">
                        No slow-moving or dead stock flagged.
                      </td>
                    </tr>
                  ) : (
                    filteredDeadStock.map((item) => (
                      <tr key={`${item.warehouseId}-${item.itemId}`} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                        <td className="px-4 py-3 font-medium">
                          {item.itemName}
                          <span className="ml-2 font-mono text-xs text-muted">{item.sku}</span>
                        </td>
                        <td className="px-4 py-3 text-muted">{item.warehouseName}</td>
                        <td className="px-4 py-3 text-right font-mono">{formatQty(item.qtyOnHand)}</td>
                        <td className="px-4 py-3 text-right font-mono">{pesewasToCedis(item.valuePesewas)}</td>
                        <td className="px-4 py-3 text-muted">{item.lastMovementAt ? formatDate(item.lastMovementAt) : "Never"}</td>
                        <td className="px-4 py-3 text-right">
                          <Badge tone={item.daysIdle >= 90 ? "danger" : "warn"}>{item.daysIdle} d</Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function KpiTile({
  to,
  icon,
  label,
  value,
  sub,
  tone,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  value: string;
  sub: string;
  tone?: "warn" | "danger";
}) {
  const toneClass = tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-muted";
  return (
    <Link to={to as "/inventory"} className="flex min-w-0 flex-col rounded-lg border border-border bg-surface p-4 transition-colors hover:border-accent">
      <div className={`flex items-center gap-2 text-xs font-medium uppercase tracking-wide ${toneClass}`}>
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-2 truncate text-xl font-bold tracking-[-0.02em] text-text sm:text-2xl">{value}</p>
      <p className="mt-1 truncate text-xs text-muted">{sub}</p>
    </Link>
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
      <td className="px-4 py-3 font-medium">{alert.message}</td>
      <td className="px-4 py-3 text-muted">{INV_ALERT_TYPE_LABEL[alert.alertType]}</td>
      <td className="px-4 py-3">
        <Badge tone={INV_SEVERITY_TONE[alert.severity]}>{INV_SEVERITY_LABEL[alert.severity]}</Badge>
      </td>
      {showStatus && (
        <td className="px-4 py-3">
          <Badge tone={INV_STATUS_TONE[alert.status] ?? "neutral"}>{INV_ALERT_STATUS_LABEL[alert.status] ?? alert.status}</Badge>
        </td>
      )}
      <td className="px-4 py-3 text-muted">{formatDateTime(alert.createdAt)}</td>
      <td className="px-4 py-3 text-right">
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

import {
  INV_ASSET_CONDITION_LABEL,
  INV_ASSET_STATUS_LABEL,
  INV_CUSTODY_ACTION_LABEL,
  INV_MAINTENANCE_STATUS_LABEL,
  INV_MAINTENANCE_TYPE_LABEL,
  type InvAsset,
  type InvAssetCondition,
  type InvAssetCustody,
  type InvAssetMaintenance,
  type InvAssetStatus,
  type InvCustodyAction,
  type InvMaintenanceStatus,
  type InvMaintenanceType,
  type InvOptions,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  Plus,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { useMemo, useState } from "react";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/inventory/assets")({
  component: InventoryAssetsPage,
});

type TabId = "register" | "custody" | "maintenance" | "verification";

const ASSET_STATUSES: InvAssetStatus[] = ["active", "assigned", "maintenance", "lost", "disposed"];
const ASSET_CONDITIONS: InvAssetCondition[] = ["new", "good", "fair", "poor", "damaged"];
const CUSTODY_ACTIONS: InvCustodyAction[] = ["assign", "transfer", "return", "verify"];
const MAINT_TYPES: InvMaintenanceType[] = ["preventive", "repair", "inspection", "calibration"];
const MAINT_STATUSES: InvMaintenanceStatus[] = ["scheduled", "in_progress", "completed", "cancelled"];

const ASSET_STATUS_TONE: Record<InvAssetStatus, "ok" | "warn" | "danger" | "neutral"> = {
  active: "ok",
  assigned: "ok",
  maintenance: "warn",
  lost: "danger",
  disposed: "neutral",
};

const CONDITION_TONE: Record<InvAssetCondition, "ok" | "warn" | "danger" | "neutral"> = {
  new: "ok",
  good: "ok",
  fair: "neutral",
  poor: "warn",
  damaged: "danger",
};

const MAINT_STATUS_TONE: Record<InvMaintenanceStatus, "ok" | "warn" | "danger" | "neutral"> = {
  scheduled: "warn",
  in_progress: "warn",
  completed: "ok",
  cancelled: "neutral",
};

function formatDay(iso?: string | null) {
  if (!iso) return "—";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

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

function formatPesewas(pesewas: number) {
  return `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCedisString(val?: string | null) {
  if (!val) return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return `GHS ${val}`;
  return `GHS ${n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const target = new Date(`${d}T00:00:00`).getTime();
  const now = new Date(`${todayIso()}T00:00:00`).getTime();
  return Math.round((target - now) / 86_400_000);
}

async function fitSignature(dataUrl: string, maxLen = 3900): Promise<string> {
  if (!dataUrl || dataUrl.length <= maxLen) return dataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.65, 0.45, 0.25]) {
      const out = canvas.toDataURL("image/jpeg", q);
      if (out.length <= maxLen) return out;
    }
    return "";
  } catch {
    return "";
  }
}

function InventoryAssetsPage() {
  const qc = useQueryClient();
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const unitId = currentUnit?.id ?? "";
  const meEmail = (me?.email || "").toLowerCase();

  const [tab, setTab] = useState<TabId>("register");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [conditionFilter, setConditionFilter] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState("");

  // Dialog states
  const [registerOpen, setRegisterOpen] = useState(false);
  const [editAsset, setEditAsset] = useState<InvAsset | null>(null);
  const [custodyDialog, setCustodyDialog] = useState<{ assetId: string; defaultAction: InvCustodyAction } | null>(null);
  const [ackCustody, setAckCustody] = useState<InvAssetCustody | null>(null);
  const [newMaintAssetId, setNewMaintAssetId] = useState<string | null>(null);
  const [editMaint, setEditMaint] = useState<InvAssetMaintenance | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["inventory", "options"],
    queryFn: () => api("GET /api/inventory/options"),
    staleTime: 60_000,
  });

  const assetsQuery = useQuery({
    queryKey: ["inventory", "assets"],
    queryFn: () => api("GET /api/inventory/assets"),
  });

  // Optional Finance Books query for book value & accumulated depreciation alongside physical custody
  const financeAssetsQuery = useQuery({
    queryKey: ["books", "assets", unitId],
    queryFn: () => api("GET /api/books/assets", { unit: unitId }).catch(() => null),
    enabled: Boolean(unitId),
    retry: false,
    staleTime: 60_000,
  });

  const assets = assetsQuery.data?.assets ?? [];
  const options = optionsQuery.data;

  const activeAssetId = selectedAssetId || assets[0]?.id || "";

  const assetDetailQuery = useQuery({
    queryKey: ["inventory", "asset", activeAssetId],
    queryFn: () => api("GET /api/inventory/assets/:id", { params: { id: activeAssetId } }),
    enabled: Boolean(activeAssetId) && (tab === "custody" || tab === "maintenance" || tab === "verification"),
  });

  const financeMap = useMemo(() => {
    const m = new Map<string, { bookValue: string; depreciation: string; monthly: string }>();
    for (const fa of financeAssetsQuery.data?.assets ?? []) {
      m.set(fa.id, { bookValue: fa.bookValue, depreciation: fa.depreciation, monthly: fa.monthly });
    }
    return m;
  }, [financeAssetsQuery.data]);

  const personName = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of options?.people ?? []) m.set(p.email.toLowerCase(), p.name || p.email);
    return (email?: string | null) => (email ? m.get(email.toLowerCase()) || email : "Unassigned");
  }, [options?.people]);

  const warehouseName = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of options?.warehouses ?? []) m.set(w.id, w.name);
    return (id?: string | null) => (id ? m.get(id) || id : "—");
  }, [options?.warehouses]);

  const unitName = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of options?.units ?? []) m.set(u.id, u.name);
    return (id?: string | null) => (id ? m.get(id) || id : "—");
  }, [options?.units]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter && a.status !== statusFilter) return false;
      if (conditionFilter && a.condition !== conditionFilter) return false;
      if (warehouseFilter && a.warehouseId !== warehouseFilter) return false;
      if (q) {
        const hay = [
          a.name,
          a.assetTag || "",
          a.serial,
          a.category,
          a.location,
          a.custodianUserId || "",
          personName(a.custodianUserId),
          warehouseName(a.warehouseId),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assets, statusFilter, conditionFilter, warehouseFilter, search, personName, warehouseName]);

  const warrantyAssets = useMemo(() => {
    return assets
      .filter((a) => Boolean(a.warrantyExpiresOn) && a.status !== "disposed")
      .sort((a, b) => (a.warrantyExpiresOn || "").localeCompare(b.warrantyExpiresOn || ""));
  }, [assets]);

  const expiringWarrantyCount = useMemo(
    () =>
      warrantyAssets.filter((a) => {
        const d = daysUntil(a.warrantyExpiresOn);
        return d !== null && d <= 60;
      }).length,
    [warrantyAssets],
  );

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["inventory", "assets"] });
    qc.invalidateQueries({ queryKey: ["inventory", "asset"] });
    qc.invalidateQueries({ queryKey: ["inventory", "dashboard"] });
    qc.invalidateQueries({ queryKey: ["books", "assets"] });
  };

  const detail = assetDetailQuery.data;
  const verifications = useMemo(
    () => (detail?.custody ?? []).filter((c) => c.action === "verify"),
    [detail?.custody],
  );

  const registerColumns = useMemo<DataGridColumn<InvAsset>[]>(
    () => [
      {
        key: "asset",
        header: "Asset",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (a) => a.name,
        minWidth: 220,
        render: (a) => (
          <div>
            <div className="font-medium text-text">{a.name}</div>
            <div className="mt-0.5 flex flex-wrap gap-2 text-xs text-muted">
              {a.assetTag && <span className="font-mono font-medium text-text">{a.assetTag}</span>}
              <span>{a.category}</span>
              {a.serial && <span className="font-mono">S/N {a.serial}</span>}
            </div>
          </div>
        ),
      },
      {
        key: "statusCondition",
        header: "Status & Condition",
        sortable: true,
        sortValue: (a) => a.status,
        width: 190,
        minWidth: 150,
        render: (a) => (
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={ASSET_STATUS_TONE[a.status]}>{INV_ASSET_STATUS_LABEL[a.status]}</Badge>
            <Badge tone={CONDITION_TONE[a.condition]}>{INV_ASSET_CONDITION_LABEL[a.condition]}</Badge>
          </div>
        ),
      },
      {
        key: "custodyLocation",
        header: "Custody & Location",
        sortable: true,
        sortValue: (a) => personName(a.custodianUserId),
        minWidth: 190,
        render: (a) => (
          <div>
            <div className="font-medium">{personName(a.custodianUserId)}</div>
            <div className="text-xs text-muted">
              {[
                a.departmentUnitId ? unitName(a.departmentUnitId) : "",
                a.warehouseId ? warehouseName(a.warehouseId) : "",
                a.location,
              ]
                .filter(Boolean)
                .join(" · ") || "No location recorded"}
            </div>
          </div>
        ),
      },
      {
        key: "cost",
        header: "Cost / Book value",
        align: "right",
        sortable: true,
        sortValue: (a) => a.costPesewas,
        width: 150,
        minWidth: 125,
        render: (a) => {
          const fin = financeMap.get(a.id);
          return (
            <div className="whitespace-nowrap tabular-nums">
              <div className="font-mono font-medium">{formatPesewas(a.costPesewas)}</div>
              {fin ? (
                <div className="font-mono text-xs text-muted">NBV {formatCedisString(fin.bookValue)}</div>
              ) : (
                <div className="text-xs text-muted">Acquired {formatDay(a.acquiredOn)}</div>
              )}
            </div>
          );
        },
      },
      {
        key: "warranty",
        header: "Warranty",
        sortable: true,
        sortValue: (a) => a.warrantyExpiresOn || "",
        width: 160,
        minWidth: 130,
        render: (a) => {
          const wDays = daysUntil(a.warrantyExpiresOn);
          return a.warrantyExpiresOn ? (
            <div className="whitespace-nowrap">
              <span>{formatDay(a.warrantyExpiresOn)}</span>
              {wDays !== null && wDays < 0 && (
                <Badge tone="danger" className="ml-1.5">
                  Expired
                </Badge>
              )}
              {wDays !== null && wDays >= 0 && wDays <= 60 && (
                <Badge tone="warn" className="ml-1.5">
                  {wDays}d left
                </Badge>
              )}
            </div>
          ) : (
            <span className="text-muted">—</span>
          );
        },
      },
      {
        key: "action",
        header: "Action",
        align: "right",
        hideable: false,
        width: 110,
        minWidth: 95,
        render: (a) => (
          <Button
            variant="secondary"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setEditAsset(a);
            }}
          >
            <Edit3 className="h-3.5 w-3.5" /> Manage
          </Button>
        ),
      },
    ],
    [financeMap, personName, unitName, warehouseName],
  );

  // Single primary CTA per active tab (UX-PRINCIPLES.md rule 5)
  const primaryAction = (() => {
    if (tab === "register") {
      return (
        <Button size="sm" onClick={() => setRegisterOpen(true)}>
          <Plus className="h-4 w-4" /> Register asset
        </Button>
      );
    }
    if (tab === "custody") {
      return (
        <Button
          size="sm"
          disabled={assets.length === 0}
          onClick={() => setCustodyDialog({ assetId: activeAssetId, defaultAction: "assign" })}
        >
          <ArrowRightLeft className="h-4 w-4" /> Record handover
        </Button>
      );
    }
    if (tab === "maintenance") {
      return (
        <Button size="sm" disabled={!activeAssetId} onClick={() => setNewMaintAssetId(activeAssetId)}>
          <Wrench className="h-4 w-4" /> Log maintenance
        </Button>
      );
    }
    return (
      <Button
        size="sm"
        disabled={!activeAssetId}
        onClick={() => setCustodyDialog({ assetId: activeAssetId, defaultAction: "verify" })}
      >
        <ShieldCheck className="h-4 w-4" /> Log verification
      </Button>
    );
  })();

  return (
    <PageShell>
      <PageHeader
        icon={<ShieldCheck />}
        title="Fixed Assets & Custody"
        badge={<Badge tone="neutral">{assets.length}</Badge>}
        actions={(options?.canOperate || options?.canManage) ? primaryAction : undefined}
        tabs={
          <SectionTabs<TabId>
            label="Fixed asset sections"
            value={tab}
            onChange={setTab}
            items={[
              { id: "register", label: `Asset Register (${assets.length})` },
              { id: "custody", label: "Custody & Handovers" },
              {
                id: "maintenance",
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    Maintenance &amp; Warranties
                    {expiringWarrantyCount > 0 && <Badge tone="warn">{expiringWarrantyCount}</Badge>}
                  </span>
                ),
              },
              { id: "verification", label: "Verification" },
            ]}
          />
        }
      />

      <PageBody flush>
        {assetsQuery.error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {assetsQuery.error.message}
          </p>
        )}

        {/* TAB 1: ASSET REGISTER */}
        {tab === "register" && (
          <div className="flex min-h-0 flex-1 flex-col gap-6">
            <FilterBar>
              <Field label="Search" htmlFor="as-search" className="min-w-[200px] flex-1">
                <Input
                  id="as-search"
                  placeholder="Name, asset tag, serial, custodian…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field>
              <Field label="Status" htmlFor="as-status" className="min-w-[150px]">
                <Select id="as-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {ASSET_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {INV_ASSET_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Condition" htmlFor="as-cond" className="min-w-[140px]">
                <Select id="as-cond" value={conditionFilter} onChange={(e) => setConditionFilter(e.target.value)}>
                  <option value="">All conditions</option>
                  {ASSET_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {INV_ASSET_CONDITION_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Warehouse" htmlFor="as-wh" className="min-w-[160px]">
                <Select id="as-wh" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                  <option value="">All warehouses</option>
                  {(options?.warehouses ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </FilterBar>

            {assetsQuery.isLoading ? (
              <TableSkeleton rows={6} />
            ) : !assetsQuery.error ? (
              <DataGrid
                flush
                id="inventory-assets"
                columns={registerColumns}
                rows={filteredAssets}
                rowKey={(a) => a.id}
                onRowOpen={(a) => setEditAsset(a)}
                toolbarLeft={
                  <span className="text-xs font-medium tabular-nums text-muted">
                    {filteredAssets.length.toLocaleString("en-GB")} {filteredAssets.length === 1 ? "asset" : "assets"}
                  </span>
                }
                empty={
                  <EmptyState
                    compact
                    icon={<ShieldCheck />}
                    title={search || statusFilter || conditionFilter || warehouseFilter ? "No fixed assets match these filters" : "No fixed assets registered yet"}
                    description={
                      search || statusFilter || conditionFilter || warehouseFilter
                        ? "Try clearing your search or status/condition filters."
                        : "Register your first fixed asset to track tags, custody, and maintenance."
                    }
                    action={
                      (options?.canOperate || options?.canManage) && !search && !statusFilter && !conditionFilter && !warehouseFilter ? (
                        <Button size="sm" onClick={() => setRegisterOpen(true)}>
                          <Plus className="h-4 w-4" /> Register asset
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            ) : null}
          </div>
        )}

        {/* TAB 2: CUSTODY & HANDOVERS */}
        {tab === "custody" && (
          <div className="flex min-h-0 flex-1 flex-col gap-6">
            <FilterBar>
              <Field label="Select asset" htmlFor="cust-asset" className="min-w-[260px] flex-1">
                <Select
                  id="cust-asset"
                  value={activeAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                >
                  {assets.length === 0 && <option value="">No assets registered</option>}
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag ? `[${a.assetTag}] ` : ""}
                      {a.name} — {personName(a.custodianUserId)}
                    </option>
                  ))}
                </Select>
              </Field>
            </FilterBar>

            {detail && (
              <FlatSection
                title={`${detail.asset.assetTag ? `${detail.asset.assetTag} · ` : ""}${detail.asset.name}`}
                badge={<Badge tone={ASSET_STATUS_TONE[detail.asset.status]}>{INV_ASSET_STATUS_LABEL[detail.asset.status]}</Badge>}
                action={
                  (options?.canOperate || options?.canManage) ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCustodyDialog({ assetId: detail.asset.id, defaultAction: "transfer" })}
                      >
                        Transfer
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCustodyDialog({ assetId: detail.asset.id, defaultAction: "return" })}
                      >
                        Return to store
                      </Button>
                    </div>
                  ) : undefined
                }
              >
                <p className="border-b border-border/60 py-2.5 text-xs text-muted">
                  Current custodian: <strong className="text-text">{personName(detail.asset.custodianUserId)}</strong> ·{" "}
                  Condition: {INV_ASSET_CONDITION_LABEL[detail.asset.condition]}
                </p>
                {assetDetailQuery.isLoading ? (
                  <div className="py-4"><TableSkeleton rows={4} /></div>
                ) : detail.custody.length === 0 ? (
                  <div className="py-6">
                    <EmptyState
                      compact
                      icon={<ArrowRightLeft />}
                      title="No custody handovers recorded"
                      description="Record a handover to assign or transfer this asset to an employee."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="stack-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Event</th>
                          <th className="px-3 py-2.5 font-semibold">From → To</th>
                          <th className="px-3 py-2.5 font-semibold">Location &amp; Condition</th>
                          <th className="px-3 py-2.5 font-semibold">Acknowledgment</th>
                          <th className="py-2.5 pl-4 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.custody.map((c) => {
                          const needsAck =
                            !c.acknowledgedAt &&
                            (c.action === "assign" || c.action === "transfer") &&
                            (!c.toUserId || c.toUserId.toLowerCase() === meEmail || options?.canManage);
                          return (
                            <tr key={c.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                              <td data-stack-title="" className="py-2.5 pr-4">
                                <div className="font-medium">{INV_CUSTODY_ACTION_LABEL[c.action]}</div>
                                <div className="text-xs text-muted">{formatDateTime(c.createdAt)}</div>
                                {c.note && <div className="mt-0.5 text-xs text-muted">{c.note}</div>}
                              </td>
                              <td data-label="From → To" className="px-3 py-2.5">
                                <span>{c.fromUserId ? personName(c.fromUserId) : "Store"}</span>
                                {" → "}
                                <span className="font-medium">{c.toUserId ? personName(c.toUserId) : "Store"}</span>
                                {c.departmentUnitId && (
                                  <div className="text-xs text-muted">{unitName(c.departmentUnitId)}</div>
                                )}
                              </td>
                              <td data-label="Location & Condition" className="px-3 py-2.5">
                                <div>{c.location || "—"}</div>
                                <Badge tone={CONDITION_TONE[c.condition]} className="mt-0.5">
                                  {INV_ASSET_CONDITION_LABEL[c.condition]}
                                </Badge>
                              </td>
                              <td data-label="Acknowledgment" className="px-3 py-2.5">
                                {c.acknowledgedAt ? (
                                  <div>
                                    <Badge tone="ok">Acknowledged</Badge>
                                    <div className="mt-0.5 text-xs text-muted">
                                      {personName(c.acknowledgedBy)} · {formatDay(c.acknowledgedAt)}
                                    </div>
                                  </div>
                                ) : c.action === "assign" || c.action === "transfer" ? (
                                  <Badge tone="warn">Pending receipt</Badge>
                                ) : (
                                  <span className="text-xs text-muted">Not required</span>
                                )}
                              </td>
                              <td data-actions="" className="py-2.5 pl-4 text-right">
                                {needsAck && (
                                  <Button variant="secondary" size="sm" onClick={() => setAckCustody(c)}>
                                    <ClipboardCheck className="h-3.5 w-3.5" /> Acknowledge
                                  </Button>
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
            )}
          </div>
        )}

        {/* TAB 3: MAINTENANCE & WARRANTIES */}
        {tab === "maintenance" && (
          <div className="flex min-h-0 flex-1 flex-col gap-6">
            <FilterBar>
              <Field label="Select asset for maintenance log" htmlFor="maint-asset" className="min-w-[260px] flex-1">
                <Select
                  id="maint-asset"
                  value={activeAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                >
                  {assets.length === 0 && <option value="">No assets registered</option>}
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag ? `[${a.assetTag}] ` : ""}
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </FilterBar>

            {/* Maintenance log for selected asset */}
            {activeAssetId && (
              <FlatSection title={`Maintenance log${detail ? ` — ${detail.asset.name}` : ""}`}>
                {assetDetailQuery.isLoading ? (
                  <div className="py-4"><TableSkeleton rows={4} /></div>
                ) : (detail?.maintenance ?? []).length === 0 ? (
                  <div className="py-6">
                    <EmptyState
                      compact
                      icon={<Wrench />}
                      title="No maintenance logs recorded"
                      description="Log preventive service, repairs, inspections, or calibrations for this asset."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="stack-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Type &amp; Vendor</th>
                          <th className="px-3 py-2.5 font-semibold">Scheduled</th>
                          <th className="px-3 py-2.5 font-semibold">Completed</th>
                          <th className="px-3 py-2.5 font-semibold">Next due</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Cost</th>
                          <th className="px-3 py-2.5 font-semibold">Status</th>
                          <th className="py-2.5 pl-4 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(detail?.maintenance ?? []).map((m) => (
                          <tr key={m.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td data-stack-title="" className="py-2.5 pr-4">
                              <div className="font-medium">{INV_MAINTENANCE_TYPE_LABEL[m.maintenanceType]}</div>
                              {m.vendorName && <div className="text-xs text-muted">{m.vendorName}</div>}
                              {m.notes && <div className="text-xs text-muted">{m.notes}</div>}
                            </td>
                            <td data-label="Scheduled" className="whitespace-nowrap px-3 py-2.5">
                              {formatDay(m.scheduledOn)}
                            </td>
                            <td data-label="Completed" className="whitespace-nowrap px-3 py-2.5">
                              {formatDay(m.completedOn)}
                            </td>
                            <td data-label="Next due" className="whitespace-nowrap px-3 py-2.5">
                              {formatDay(m.nextDueOn)}
                            </td>
                            <td data-label="Cost" className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">
                              {formatPesewas(m.costPesewas)}
                            </td>
                            <td data-label="Status" className="px-3 py-2.5">
                              <Badge tone={MAINT_STATUS_TONE[m.status]}>{INV_MAINTENANCE_STATUS_LABEL[m.status]}</Badge>
                            </td>
                            <td data-actions="" className="py-2.5 pl-4 text-right">
                              {(options?.canOperate || options?.canManage) && (
                                <Button variant="secondary" size="sm" onClick={() => setEditMaint(m)}>
                                  Update
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </FlatSection>
            )}

            {/* Warranties watchlist */}
            <FlatSection
              title="Warranty watchlist"
              action={<span className="text-xs text-muted">Assets with recorded warranty expiry dates</span>}
            >
              {warrantyAssets.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<ShieldCheck />}
                    title="No warranty expiry dates recorded"
                    description="Add warranty dates on fixed assets to monitor upcoming expiries here."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Asset</th>
                        <th className="px-3 py-2.5 font-semibold">Custodian</th>
                        <th className="px-3 py-2.5 font-semibold">Warranty expires</th>
                        <th className="py-2.5 pl-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {warrantyAssets.map((a) => {
                        const days = daysUntil(a.warrantyExpiresOn);
                        return (
                          <tr key={a.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td data-stack-title="" className="py-2.5 pr-4">
                              <div className="font-medium">{a.name}</div>
                              {a.assetTag && <div className="font-mono text-xs text-muted">{a.assetTag}</div>}
                            </td>
                            <td data-label="Custodian" className="px-3 py-2.5">
                              {personName(a.custodianUserId)}
                            </td>
                            <td data-label="Warranty expires" className="whitespace-nowrap px-3 py-2.5">
                              {formatDay(a.warrantyExpiresOn)}
                            </td>
                            <td data-label="Status" className="py-2.5 pl-3">
                              {days !== null && days < 0 ? (
                                <Badge tone="danger">Expired ({Math.abs(days)}d ago)</Badge>
                              ) : days !== null && days <= 60 ? (
                                <Badge tone="warn">Expiring in {days}d</Badge>
                              ) : (
                                <Badge tone="ok">Covered</Badge>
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
          </div>
        )}

        {/* TAB 4: VERIFICATION */}
        {tab === "verification" && (
          <div className="flex min-h-0 flex-1 flex-col gap-6">
            <FilterBar>
              <Field label="Search" htmlFor="ver-search" className="min-w-[200px] flex-1">
                <Input
                  id="ver-search"
                  placeholder="Name, asset tag, serial, custodian…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field>
              <Field label="Warehouse" htmlFor="ver-wh" className="min-w-[170px]">
                <Select id="ver-wh" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                  <option value="">All warehouses</option>
                  {(options?.warehouses ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </FilterBar>

            <FlatSection
              title="Physical verification roster"
              action={<span className="text-xs text-muted">Confirm physical presence and condition of active assets</span>}
            >
              {filteredAssets.filter((a) => a.status !== "disposed").length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    icon={<CheckCircle2 />}
                    title="No active assets to verify"
                    description="Register active assets or clear your search filter."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="stack-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Asset</th>
                        <th className="px-3 py-2.5 font-semibold">Custodian</th>
                        <th className="px-3 py-2.5 font-semibold">Location</th>
                        <th className="px-3 py-2.5 font-semibold">Condition</th>
                        <th className="py-2.5 pl-4 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAssets
                        .filter((a) => a.status !== "disposed")
                        .map((a) => (
                          <tr
                            key={a.id}
                            className={`cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/60 ${
                              activeAssetId === a.id ? "bg-surface-2/50" : ""
                            }`}
                            onClick={() => setSelectedAssetId(a.id)}
                          >
                            <td data-stack-title="" className="py-2.5 pr-4">
                              <div className="font-medium">{a.name}</div>
                              <div className="font-mono text-xs text-muted">
                                {[a.assetTag, a.serial ? `S/N ${a.serial}` : ""].filter(Boolean).join(" · ") || a.category}
                              </div>
                            </td>
                            <td data-label="Custodian" className="px-3 py-2.5">
                              {personName(a.custodianUserId)}
                            </td>
                            <td data-label="Location" className="px-3 py-2.5">
                              {[a.warehouseId ? warehouseName(a.warehouseId) : "", a.location].filter(Boolean).join(" · ") || "—"}
                            </td>
                            <td data-label="Condition" className="px-3 py-2.5">
                              <Badge tone={CONDITION_TONE[a.condition]}>{INV_ASSET_CONDITION_LABEL[a.condition]}</Badge>
                            </td>
                            <td
                              data-actions=""
                              className="py-2.5 pl-4 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {(options?.canOperate || options?.canManage) && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setCustodyDialog({ assetId: a.id, defaultAction: "verify" })}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Verify
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </FlatSection>

            {detail && (
              <FlatSection title={`Verification history — ${detail.asset.name}`}>
                {verifications.length === 0 ? (
                  <div className="py-6">
                    <EmptyState
                      compact
                      icon={<ShieldCheck />}
                      title="No physical verifications recorded yet"
                      description="Log a verification to record the physical presence and condition of this asset."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="stack-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                          <th className="py-2.5 pr-4 font-semibold">Verified on</th>
                          <th className="px-3 py-2.5 font-semibold">Verified by</th>
                          <th className="px-3 py-2.5 font-semibold">Location</th>
                          <th className="px-3 py-2.5 font-semibold">Condition</th>
                          <th className="py-2.5 pl-3 font-semibold">Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {verifications.map((v) => (
                          <tr key={v.id} className="border-b border-border last:border-0 hover:bg-surface-2/60">
                            <td data-stack-title="" className="whitespace-nowrap py-2.5 pr-4 font-medium">
                              {formatDateTime(v.createdAt)}
                            </td>
                            <td data-label="Verified by" className="px-3 py-2.5">
                              {personName(v.actorUserId)}
                            </td>
                            <td data-label="Location" className="px-3 py-2.5">
                              {v.location || "—"}
                            </td>
                            <td data-label="Condition" className="px-3 py-2.5">
                              <Badge tone={CONDITION_TONE[v.condition]}>{INV_ASSET_CONDITION_LABEL[v.condition]}</Badge>
                            </td>
                            <td data-label="Notes" className="py-2.5 pl-3 text-muted">
                              {v.note || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </FlatSection>
            )}
          </div>
        )}
      </PageBody>

      {/* DIALOGS */}
      {registerOpen && options && (
        <RegisterAssetDialog
          unitId={unitId}
          options={options}
          onClose={() => setRegisterOpen(false)}
          onSaved={() => {
            invalidateAll();
            setRegisterOpen(false);
            toast("Fixed asset registered.");
          }}
        />
      )}

      {editAsset && options && (
        <EditAssetDialog
          asset={editAsset}
          financeInfo={financeMap.get(editAsset.id)}
          options={options}
          personName={personName}
          onClose={() => setEditAsset(null)}
          onSaved={() => {
            invalidateAll();
            setEditAsset(null);
            toast("Asset operational details updated.");
          }}
        />
      )}

      {custodyDialog && options && (
        <CustodyActionDialog
          assets={assets}
          initialAssetId={custodyDialog.assetId}
          defaultAction={custodyDialog.defaultAction}
          options={options}
          onClose={() => setCustodyDialog(null)}
          onSaved={(action) => {
            invalidateAll();
            setCustodyDialog(null);
            toast(
              action === "verify"
                ? "Physical verification recorded."
                : `Asset custody ${INV_CUSTODY_ACTION_LABEL[action].toLowerCase()}.`,
            );
          }}
        />
      )}

      {ackCustody && (
        <AckCustodyDialog
          custody={ackCustody}
          onClose={() => setAckCustody(null)}
          onSaved={() => {
            invalidateAll();
            setAckCustody(null);
            toast("Custody handover acknowledged.");
          }}
        />
      )}

      {newMaintAssetId && (
        <LogMaintenanceDialog
          assetId={newMaintAssetId}
          assetName={assets.find((a) => a.id === newMaintAssetId)?.name || "Asset"}
          onClose={() => setNewMaintAssetId(null)}
          onSaved={() => {
            invalidateAll();
            setNewMaintAssetId(null);
            toast("Maintenance record logged.");
          }}
        />
      )}

      {editMaint && (
        <UpdateMaintenanceDialog
          record={editMaint}
          onClose={() => setEditMaint(null)}
          onSaved={() => {
            invalidateAll();
            setEditMaint(null);
            toast("Maintenance record updated.");
          }}
        />
      )}
    </PageShell>
  );
}

function RegisterAssetDialog({
  unitId,
  options,
  onClose,
  onSaved,
}: {
  unitId: string;
  options: InvOptions;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("IT Equipment");
  const [acquiredOn, setAcquiredOn] = useState(todayIso);
  const [cost, setCost] = useState("");
  const [residual, setResidual] = useState("0");
  const [lifeMonths, setLifeMonths] = useState("36");
  const [source, setSource] = useState<"expense" | "cash" | "opening">("expense");
  const [serial, setSerial] = useState("");
  const [assetTag, setAssetTag] = useState("");
  const [condition, setCondition] = useState<InvAssetCondition>("new");
  const [warehouseId, setWarehouseId] = useState("");
  const [location, setLocation] = useState("");
  const [warrantyExpiresOn, setWarrantyExpiresOn] = useState("");
  const [notes, setNotes] = useState("");

  const createMut = useMutation({
    mutationFn: async () => {
      const created = await api("POST /api/books/assets", {
        unit: unitId || undefined,
        body: {
          name: name.trim(),
          category: category.trim() || "Equipment",
          acquiredOn,
          cost: cost.trim(),
          residual: residual.trim() || "0",
          lifeMonths: Number(lifeMonths),
          source,
          serial: serial.trim(),
          location: location.trim(),
        },
      });
      if (assetTag.trim() || warehouseId || warrantyExpiresOn || notes.trim() || condition !== "good") {
        await api("PUT /api/inventory/assets/:id", {
          params: { id: created.id },
          body: {
            assetTag: assetTag.trim() || null,
            condition,
            warehouseId: warehouseId || null,
            location: location.trim() || undefined,
            warrantyExpiresOn: warrantyExpiresOn || "",
            notes: notes.trim() || undefined,
          },
        }).catch(() => null);
      }
      return created;
    },
    onSuccess: () => onSaved(),
  });

  const selectedWarehouse = options.warehouses.find((w) => w.id === warehouseId);
  const sourceLabel =
    source === "expense"
      ? "Expenditure request"
      : source === "cash"
        ? "Paid outside Centra"
        : "Brought forward (opening)";

  const steps: StepModalStep[] = [
    {
      id: "identity",
      title: "Asset Identity",
      subtitle: "Identify the asset name, category, physical tag, serial number, and condition.",
      validate: () => {
        if (!name.trim()) return "Enter the asset name (e.g. Dell Latitude 5540).";
        return null;
      },
      content: (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Asset name *" htmlFor="ra-name" className="sm:col-span-2">
            <Input
              id="ra-name"
              placeholder="e.g. MacBook Pro 14 (Finance)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Category" htmlFor="ra-cat">
            <Input id="ra-cat" value={category} onChange={(e) => setCategory(e.target.value)} />
          </Field>
          <Field label="Asset tag" htmlFor="ra-tag">
            <Input id="ra-tag" placeholder="e.g. AFH-IT-0042" value={assetTag} onChange={(e) => setAssetTag(e.target.value)} />
          </Field>
          <Field label="Serial number" htmlFor="ra-sn">
            <Input id="ra-sn" value={serial} onChange={(e) => setSerial(e.target.value)} />
          </Field>
          <Field label="Condition" htmlFor="ra-cond">
            <Select id="ra-cond" value={condition} onChange={(e) => setCondition(e.target.value as InvAssetCondition)}>
              {ASSET_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {INV_ASSET_CONDITION_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ),
    },
    {
      id: "value-location",
      title: "Value & Location",
      subtitle: "Enter capitalisation cost, depreciation schedule, storage location, and warranty.",
      validate: () => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(acquiredOn)) return "Choose the acquisition date.";
        const costNum = Number(cost);
        if (!Number.isFinite(costNum) || costNum <= 0) return "Enter a positive acquisition cost in GHS.";
        const lifeNum = Number(lifeMonths);
        if (!Number.isInteger(lifeNum) || lifeNum < 1 || lifeNum > 600) {
          return "Enter useful life in whole months (1 to 600).";
        }
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Acquired on *" htmlFor="ra-acq">
              <Input id="ra-acq" type="date" value={acquiredOn} onChange={(e) => setAcquiredOn(e.target.value)} />
            </Field>
            <Field label="Cost (GHS) *" htmlFor="ra-cost">
              <Input id="ra-cost" type="number" min="0.01" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
            </Field>
            <Field label="Residual value (GHS)" htmlFor="ra-res">
              <Input id="ra-res" type="number" min="0" step="0.01" value={residual} onChange={(e) => setResidual(e.target.value)} />
            </Field>
            <Field label="Useful life (months) *" htmlFor="ra-life">
              <Input id="ra-life" type="number" min="1" max="600" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value)} />
            </Field>
            <Field label="Funding source" htmlFor="ra-src">
              <Select id="ra-src" value={source} onChange={(e) => setSource(e.target.value as "expense" | "cash" | "opening")}>
                <option value="expense">Expenditure request</option>
                <option value="cash">Paid outside Centra</option>
                <option value="opening">Brought forward (opening)</option>
              </Select>
            </Field>
            <Field label="Warehouse" htmlFor="ra-wh">
              <Select id="ra-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Not in warehouse</option>
                {options.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Location" htmlFor="ra-loc">
              <Input id="ra-loc" placeholder="e.g. Accra HQ, Floor 2" value={location} onChange={(e) => setLocation(e.target.value)} />
            </Field>
            <Field label="Warranty expires on" htmlFor="ra-war">
              <Input id="ra-war" type="date" value={warrantyExpiresOn} onChange={(e) => setWarrantyExpiresOn(e.target.value)} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="ra-notes">
            <Textarea id="ra-notes" className="min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      ),
    },
    {
      id: "review",
      title: "Review & Save",
      subtitle: "Confirm all details before capitalising the asset in Finance Books and Inventory.",
      content: (
        <div className="grid gap-4">
          <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-surface-2/40 p-4 text-sm sm:grid-cols-2">
            <div className="sm:col-span-2">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Asset</dt>
              <dd className="mt-0.5 font-medium text-text">
                {name.trim() || "—"}
                {assetTag.trim() ? <span className="ml-2 font-mono text-xs text-muted">{assetTag.trim()}</span> : null}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Category &amp; Serial</dt>
              <dd className="mt-0.5 text-text">
                {category.trim() || "Equipment"}
                {serial.trim() ? ` · S/N ${serial.trim()}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Condition</dt>
              <dd className="mt-0.5">
                <Badge tone={CONDITION_TONE[condition]}>{INV_ASSET_CONDITION_LABEL[condition]}</Badge>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Acquisition cost</dt>
              <dd className="mt-0.5 font-mono font-medium tabular-nums text-text">{formatCedisString(cost)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Depreciation</dt>
              <dd className="mt-0.5 tabular-nums text-text">
                {lifeMonths} months · Residual {formatCedisString(residual || "0")}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Acquired &amp; source</dt>
              <dd className="mt-0.5 text-text">
                {formatDay(acquiredOn)} · {sourceLabel}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Location &amp; warranty</dt>
              <dd className="mt-0.5 text-text">
                {[selectedWarehouse?.name, location.trim()].filter(Boolean).join(" · ") || "Not specified"}
                {warrantyExpiresOn ? ` · Warranty ${formatDay(warrantyExpiresOn)}` : ""}
              </dd>
            </div>
            {notes.trim() && (
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Notes</dt>
                <dd className="mt-0.5 text-muted">{notes.trim()}</dd>
              </div>
            )}
          </dl>

          {createMut.error && (
            <p role="alert" className="text-sm text-danger">
              {createMut.error.message}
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
      title="Register fixed asset"
      description="Capitalises the asset in the shared Finance register and records its operational custody tag and warranty."
      size="lg"
      steps={steps}
      loading={createMut.isPending}
      finishLabel="Register asset"
      onFinish={async () => {
        await createMut.mutateAsync().catch(() => undefined);
      }}
    />
  );
}

function EditAssetDialog({
  asset,
  financeInfo,
  options,
  personName,
  onClose,
  onSaved,
}: {
  asset: InvAsset;
  financeInfo?: { bookValue: string; depreciation: string; monthly: string };
  options: InvOptions;
  personName: (email?: string | null) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [assetTag, setAssetTag] = useState(asset.assetTag || "");
  const [status, setStatus] = useState<InvAssetStatus>(asset.status);
  const [condition, setCondition] = useState<InvAssetCondition>(asset.condition);
  const [location, setLocation] = useState(asset.location || "");
  const [departmentUnitId, setDepartmentUnitId] = useState(asset.departmentUnitId || "");
  const [warehouseId, setWarehouseId] = useState(asset.warehouseId || "");
  const [warrantyExpiresOn, setWarrantyExpiresOn] = useState(asset.warrantyExpiresOn || "");
  const [notes, setNotes] = useState(asset.notes || "");

  const updateMut = useMutation({
    mutationFn: () =>
      api("PUT /api/inventory/assets/:id", {
        params: { id: asset.id },
        body: {
          assetTag: assetTag.trim() || null,
          status,
          condition,
          location: location.trim(),
          departmentUnitId: departmentUnitId || null,
          warehouseId: warehouseId || null,
          warrantyExpiresOn: warrantyExpiresOn || "",
          notes: notes.trim(),
        },
      }),
    onSuccess: () => onSaved(),
  });

  const canEdit = Boolean(options.canManage || options.canOperate);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={asset.name}
      description={`${asset.category} · Acquired ${formatDay(asset.acquiredOn)}${asset.serial ? ` · S/N ${asset.serial}` : ""}`}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          {canEdit && (
            <Button type="submit" form="inv-edit-asset-form" loading={updateMut.isPending}>
              Save changes
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4">
        {/* Finance accounting summary alongside custody */}
        <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-2/50 p-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Acquisition cost</dt>
            <dd className="font-mono font-medium tabular-nums">{formatPesewas(asset.costPesewas)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Finance book value</dt>
            <dd className="font-mono font-medium tabular-nums">
              {financeInfo ? formatCedisString(financeInfo.bookValue) : "See Finance Books"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Useful life</dt>
            <dd className="tabular-nums">{asset.lifeMonths} months</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Custodian</dt>
            <dd className="font-medium">{personName(asset.custodianUserId)}</dd>
          </div>
        </dl>

        <form
          id="inv-edit-asset-form"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            updateMut.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Asset tag" htmlFor="ea-tag">
              <Input id="ea-tag" disabled={!canEdit} value={assetTag} onChange={(e) => setAssetTag(e.target.value)} />
            </Field>
            <Field label="Status" htmlFor="ea-status">
              <Select
                id="ea-status"
                disabled={!canEdit}
                value={status}
                onChange={(e) => setStatus(e.target.value as InvAssetStatus)}
              >
                {ASSET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {INV_ASSET_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Condition" htmlFor="ea-cond">
              <Select
                id="ea-cond"
                disabled={!canEdit}
                value={condition}
                onChange={(e) => setCondition(e.target.value as InvAssetCondition)}
              >
                {ASSET_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {INV_ASSET_CONDITION_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Warranty expires on" htmlFor="ea-war">
              <Input
                id="ea-war"
                type="date"
                disabled={!canEdit}
                value={warrantyExpiresOn}
                onChange={(e) => setWarrantyExpiresOn(e.target.value)}
              />
            </Field>
            <Field label="Department" htmlFor="ea-dept">
              <Select
                id="ea-dept"
                disabled={!canEdit}
                value={departmentUnitId}
                onChange={(e) => setDepartmentUnitId(e.target.value)}
              >
                <option value="">None</option>
                {options.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Warehouse" htmlFor="ea-wh">
              <Select
                id="ea-wh"
                disabled={!canEdit}
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
              >
                <option value="">Not in warehouse</option>
                {options.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Physical location" htmlFor="ea-loc" className="sm:col-span-2">
              <Input id="ea-loc" disabled={!canEdit} value={location} onChange={(e) => setLocation(e.target.value)} />
            </Field>
          </div>

          <Field label="Operational notes" htmlFor="ea-notes">
            <Textarea
              id="ea-notes"
              disabled={!canEdit}
              className="min-h-20"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          {updateMut.error && (
            <p role="alert" className="text-sm text-danger">
              {updateMut.error.message}
            </p>
          )}
        </form>
      </div>
    </Dialog>
  );
}

function CustodyActionDialog({
  assets,
  initialAssetId,
  defaultAction,
  options,
  onClose,
  onSaved,
}: {
  assets: InvAsset[];
  initialAssetId: string;
  defaultAction: InvCustodyAction;
  options: InvOptions;
  onClose: () => void;
  onSaved: (action: InvCustodyAction) => void;
}) {
  const [assetId, setAssetId] = useState(initialAssetId || assets[0]?.id || "");
  const [action, setAction] = useState<InvCustodyAction>(defaultAction);
  const [toUserId, setToUserId] = useState("");
  const [departmentUnitId, setDepartmentUnitId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [location, setLocation] = useState("");
  const [condition, setCondition] = useState<InvAssetCondition>("good");
  const [note, setNote] = useState("");
  const [validationError, setValidationError] = useState("");

  const custodyMut = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/assets/:id/custody", {
        params: { id: assetId },
        body: {
          action,
          toUserId: action === "assign" || action === "transfer" ? toUserId || null : null,
          departmentUnitId: departmentUnitId || null,
          warehouseId: warehouseId || null,
          location: location.trim(),
          condition,
          note: note.trim(),
        },
      }),
    onSuccess: () => onSaved(action),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError("");
    if (!assetId) return setValidationError("Choose an asset.");
    if ((action === "assign" || action === "transfer") && !toUserId) {
      return setValidationError("Choose the employee receiving custody of this asset.");
    }
    custodyMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={action === "verify" ? "Log physical verification" : "Record asset custody handover"}
      description="Updates physical custody, condition, and audit history for the selected asset."
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="inv-custody-form" loading={custodyMut.isPending}>
            {action === "verify" ? "Save verification" : "Record handover"}
          </Button>
        </>
      }
    >
      <form id="inv-custody-form" className="grid gap-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Asset" htmlFor="ca-asset" className="sm:col-span-2">
            <Select id="ca-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTag ? `[${a.assetTag}] ` : ""}
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Action" htmlFor="ca-act">
            <Select id="ca-act" value={action} onChange={(e) => setAction(e.target.value as InvCustodyAction)}>
              {CUSTODY_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {INV_CUSTODY_ACTION_LABEL[a]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Condition" htmlFor="ca-cond">
            <Select id="ca-cond" value={condition} onChange={(e) => setCondition(e.target.value as InvAssetCondition)}>
              {ASSET_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {INV_ASSET_CONDITION_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          {(action === "assign" || action === "transfer") && (
            <Field label="New custodian" htmlFor="ca-to" className="sm:col-span-2">
              <Select id="ca-to" value={toUserId} onChange={(e) => setToUserId(e.target.value)}>
                <option value="">Select employee…</option>
                {options.people.map((p) => (
                  <option key={p.email} value={p.email}>
                    {p.name ? `${p.name} (${p.email})` : p.email}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Department" htmlFor="ca-dept">
            <Select id="ca-dept" value={departmentUnitId} onChange={(e) => setDepartmentUnitId(e.target.value)}>
              <option value="">No change / none</option>
              {options.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Warehouse" htmlFor="ca-wh">
            <Select id="ca-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Not in warehouse</option>
              {options.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Physical location" htmlFor="ca-loc" className="sm:col-span-2">
            <Input id="ca-loc" placeholder="e.g. Accra HQ — Operations Desk 4" value={location} onChange={(e) => setLocation(e.target.value)} />
          </Field>
        </div>

        <Field label="Notes" htmlFor="ca-note">
          <Textarea
            id="ca-note"
            className="min-h-20"
            placeholder="Accessories included, observed wear, or verification remarks"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>

        {(validationError || custodyMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || custodyMut.error?.message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function AckCustodyDialog({
  custody,
  onClose,
  onSaved,
}: {
  custody: InvAssetCustody;
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [includeSig, setIncludeSig] = useState(true);
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });

  const ackMut = useMutation({
    mutationFn: async () => {
      const signatureData = includeSig && sig.dataUrl ? await fitSignature(sig.dataUrl) : "";
      if (includeSig && sig.dataUrl && sig.keep) {
        await rememberSignature(qc, sig.dataUrl, sig.keep);
      }
      return api("POST /api/inventory/custody/:id/acknowledge", {
        params: { id: custody.id },
        body: { signatureData, note: note.trim() },
      });
    },
    onSuccess: () => onSaved(),
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Acknowledge asset handover"
      description="Confirm that you have received this asset in the recorded condition."
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={ackMut.isPending} onClick={() => ackMut.mutate()}>
            <ClipboardCheck className="h-4 w-4" /> Confirm receipt
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Receipt note" htmlFor="ac-note">
          <Input
            id="ac-note"
            placeholder="Optional remarks on asset condition or accessories"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={includeSig} onChange={(e) => setIncludeSig(e.target.checked)} />
          Attach my signature
        </label>
        {includeSig && <SignatureField onChange={setSig} label="Custodian signature" />}
        {ackMut.error && (
          <p role="alert" className="text-sm text-danger">
            {ackMut.error.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function LogMaintenanceDialog({
  assetId,
  assetName,
  onClose,
  onSaved,
}: {
  assetId: string;
  assetName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [maintenanceType, setMaintenanceType] = useState<InvMaintenanceType>("preventive");
  const [scheduledOn, setScheduledOn] = useState(todayIso);
  const [completedOn, setCompletedOn] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [costCedis, setCostCedis] = useState("0");
  const [status, setStatus] = useState<InvMaintenanceStatus>("scheduled");
  const [nextDueOn, setNextDueOn] = useState("");
  const [notes, setNotes] = useState("");
  const [validationError, setValidationError] = useState("");

  const logMut = useMutation({
    mutationFn: () =>
      api("POST /api/inventory/assets/:id/maintenance", {
        params: { id: assetId },
        body: {
          maintenanceType,
          scheduledOn,
          completedOn: completedOn || "",
          vendorName: vendorName.trim(),
          costPesewas: Math.round((Number(costCedis) || 0) * 100),
          status,
          nextDueOn: nextDueOn || "",
          notes: notes.trim(),
        },
      }),
    onSuccess: () => onSaved(),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError("");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledOn)) return setValidationError("Enter the scheduled date.");
    const c = Number(costCedis);
    if (!Number.isFinite(c) || c < 0) return setValidationError("Enter zero or a positive cost in GHS.");
    logMut.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Log maintenance — ${assetName}`}
      description="Schedule preventive servicing or record a repair, inspection, or calibration."
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="inv-log-maint-form" loading={logMut.isPending}>
            Save maintenance
          </Button>
        </>
      }
    >
      <form id="inv-log-maint-form" className="grid gap-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Maintenance type" htmlFor="lm-type">
            <Select
              id="lm-type"
              value={maintenanceType}
              onChange={(e) => setMaintenanceType(e.target.value as InvMaintenanceType)}
            >
              {MAINT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {INV_MAINTENANCE_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status" htmlFor="lm-status">
            <Select id="lm-status" value={status} onChange={(e) => setStatus(e.target.value as InvMaintenanceStatus)}>
              {MAINT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INV_MAINTENANCE_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Scheduled on" htmlFor="lm-sched">
            <Input id="lm-sched" type="date" value={scheduledOn} onChange={(e) => setScheduledOn(e.target.value)} />
          </Field>
          <Field label="Completed on" htmlFor="lm-comp">
            <Input id="lm-comp" type="date" value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
          </Field>
          <Field label="Vendor / technician" htmlFor="lm-vendor">
            <Input id="lm-vendor" value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
          </Field>
          <Field label="Cost (GHS)" htmlFor="lm-cost">
            <Input
              id="lm-cost"
              type="number"
              min="0"
              step="0.01"
              value={costCedis}
              onChange={(e) => setCostCedis(e.target.value)}
            />
          </Field>
          <Field label="Next service due" htmlFor="lm-next" className="sm:col-span-2">
            <Input id="lm-next" type="date" value={nextDueOn} onChange={(e) => setNextDueOn(e.target.value)} />
          </Field>
        </div>

        <Field label="Work notes" htmlFor="lm-notes">
          <Textarea id="lm-notes" className="min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {(validationError || logMut.error) && (
          <p role="alert" className="text-sm text-danger">
            {validationError || logMut.error?.message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function UpdateMaintenanceDialog({
  record,
  onClose,
  onSaved,
}: {
  record: InvAssetMaintenance;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [status, setStatus] = useState<InvMaintenanceStatus>(record.status);
  const [completedOn, setCompletedOn] = useState(record.completedOn || "");
  const [vendorName, setVendorName] = useState(record.vendorName || "");
  const [costCedis, setCostCedis] = useState(String((record.costPesewas / 100).toFixed(2)));
  const [nextDueOn, setNextDueOn] = useState(record.nextDueOn || "");
  const [notes, setNotes] = useState(record.notes || "");

  const updateMut = useMutation({
    mutationFn: () =>
      api("PUT /api/inventory/maintenance/:id", {
        params: { id: record.id },
        body: {
          status,
          completedOn: completedOn || "",
          vendorName: vendorName.trim(),
          costPesewas: Math.round((Number(costCedis) || 0) * 100),
          nextDueOn: nextDueOn || "",
          notes: notes.trim(),
        },
      }),
    onSuccess: () => onSaved(),
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Update ${INV_MAINTENANCE_TYPE_LABEL[record.maintenanceType].toLowerCase()}`}
      description={`Scheduled for ${formatDay(record.scheduledOn)}`}
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="inv-upd-maint-form" loading={updateMut.isPending}>
            Save update
          </Button>
        </>
      }
    >
      <form
        id="inv-upd-maint-form"
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          updateMut.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Status" htmlFor="um-status">
            <Select id="um-status" value={status} onChange={(e) => setStatus(e.target.value as InvMaintenanceStatus)}>
              {MAINT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INV_MAINTENANCE_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Completed on" htmlFor="um-comp">
            <Input id="um-comp" type="date" value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
          </Field>
          <Field label="Vendor / technician" htmlFor="um-vendor">
            <Input id="um-vendor" value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
          </Field>
          <Field label="Cost (GHS)" htmlFor="um-cost">
            <Input
              id="um-cost"
              type="number"
              min="0"
              step="0.01"
              value={costCedis}
              onChange={(e) => setCostCedis(e.target.value)}
            />
          </Field>
          <Field label="Next service due" htmlFor="um-next" className="sm:col-span-2">
            <Input id="um-next" type="date" value={nextDueOn} onChange={(e) => setNextDueOn(e.target.value)} />
          </Field>
        </div>

        <Field label="Work notes" htmlFor="um-notes">
          <Textarea id="um-notes" className="min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {updateMut.error && (
          <p role="alert" className="text-sm text-danger">
            {updateMut.error.message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

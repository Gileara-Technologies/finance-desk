import {
  INV_ALERT_TYPE_LABEL,
  INV_ASSET_CONDITION_LABEL,
  INV_ASSET_STATUS_LABEL,
  INV_CUSTODY_ACTION_LABEL,
  INV_GRN_STATUS_LABEL,
  INV_ITEM_TYPE_LABEL,
  INV_MAINTENANCE_STATUS_LABEL,
  INV_MAINTENANCE_TYPE_LABEL,
  INV_MOVEMENT_TYPE_LABEL,
  INV_REQUISITION_STATUS_LABEL,
  INV_STOCKTAKE_STATUS_LABEL,
  INV_TRANSFER_STATUS_LABEL,
  type InvAlertSeverity,
  type InvAssetCondition,
  type InvMovementType,
} from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export const invKeys = {
  all: ["inv"] as const,
  options: ["inv", "options"] as const,
  dashboard: (entityId?: string) => ["inv", "dashboard", entityId ?? ""] as const,
  categories: (entityId?: string) => ["inv", "categories", entityId ?? ""] as const,
  units: (entityId?: string) => ["inv", "units", entityId ?? ""] as const,
  items: (q?: Record<string, string | undefined>) => ["inv", "items", q ?? {}] as const,
  warehouses: (entityId?: string) => ["inv", "warehouses", entityId ?? ""] as const,
  bins: (warehouseId: string) => ["inv", "bins", warehouseId] as const,
  levels: (q?: Record<string, string | undefined>) => ["inv", "levels", q ?? {}] as const,
  movements: (q?: Record<string, string | undefined>) => ["inv", "movements", q ?? {}] as const,
  grns: (q?: Record<string, string | undefined>) => ["inv", "grns", q ?? {}] as const,
  grn: (id: string) => ["inv", "grn", id] as const,
  requisitions: (q?: Record<string, string | undefined>) => ["inv", "requisitions", q ?? {}] as const,
  requisition: (id: string) => ["inv", "requisition", id] as const,
  transfers: (q?: Record<string, string | undefined>) => ["inv", "transfers", q ?? {}] as const,
  transfer: (id: string) => ["inv", "transfer", id] as const,
  stocktakes: (q?: Record<string, string | undefined>) => ["inv", "stocktakes", q ?? {}] as const,
  stocktake: (id: string) => ["inv", "stocktake", id] as const,
  assets: (q?: Record<string, string | undefined>) => ["inv", "assets", q ?? {}] as const,
  asset: (id: string) => ["inv", "asset", id] as const,
  assetMaintenance: (id: string) => ["inv", "asset-maintenance", id] as const,
  alerts: (q?: Record<string, string | undefined>) => ["inv", "alerts", q ?? {}] as const,
};

// ---- Typed TanStack Query hooks ----

export const useInvOptions = () =>
  useQuery({
    queryKey: invKeys.options,
    queryFn: () => api("GET /api/inventory/options"),
    staleTime: 5 * 60_000,
  });

export const useInvDashboard = (entityId?: string) =>
  useQuery({
    queryKey: invKeys.dashboard(entityId),
    queryFn: () => api("GET /api/inventory/dashboard", { query: entityId ? { entityId } : undefined }),
  });

export const useInvCategories = (entityId?: string) =>
  useQuery({
    queryKey: invKeys.categories(entityId),
    queryFn: () => api("GET /api/inventory/categories", { query: entityId ? { entityId } : undefined }),
  });

export const useInvUnits = (entityId?: string) =>
  useQuery({
    queryKey: invKeys.units(entityId),
    queryFn: () => api("GET /api/inventory/units", { query: entityId ? { entityId } : undefined }),
  });

export const useInvItems = (query?: { entityId?: string; categoryId?: string; q?: string }) =>
  useQuery({
    queryKey: invKeys.items(query),
    queryFn: () => api("GET /api/inventory/items", { query }),
  });

export const useInvWarehouses = (entityId?: string) =>
  useQuery({
    queryKey: invKeys.warehouses(entityId),
    queryFn: () => api("GET /api/inventory/warehouses", { query: entityId ? { entityId } : undefined }),
  });

export const useInvBins = (warehouseId: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.bins(warehouseId),
    queryFn: () => api("GET /api/inventory/warehouses/:id/bins", { params: { id: warehouseId } }),
    enabled: Boolean(warehouseId) && enabled,
  });

export const useInvLevels = (query?: { entityId?: string; warehouseId?: string; itemId?: string; lowStock?: string }) =>
  useQuery({
    queryKey: invKeys.levels(query),
    queryFn: () => api("GET /api/inventory/levels", { query }),
  });

export const useInvMovements = (query?: { entityId?: string; warehouseId?: string; itemId?: string; movementType?: string; limit?: string }) =>
  useQuery({
    queryKey: invKeys.movements(query),
    queryFn: () => api("GET /api/inventory/movements", { query }),
  });

export const useInvGrns = (query?: { entityId?: string; warehouseId?: string; status?: string }) =>
  useQuery({
    queryKey: invKeys.grns(query),
    queryFn: () => api("GET /api/inventory/grns", { query }),
  });

export const useInvGrn = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.grn(id),
    queryFn: () => api("GET /api/inventory/grns/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvRequisitions = (query?: { entityId?: string; status?: string; scope?: string }) =>
  useQuery({
    queryKey: invKeys.requisitions(query),
    queryFn: () => api("GET /api/inventory/requisitions", { query }),
  });

export const useInvRequisition = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.requisition(id),
    queryFn: () => api("GET /api/inventory/requisitions/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvTransfers = (query?: { entityId?: string; status?: string }) =>
  useQuery({
    queryKey: invKeys.transfers(query),
    queryFn: () => api("GET /api/inventory/transfers", { query }),
  });

export const useInvTransfer = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.transfer(id),
    queryFn: () => api("GET /api/inventory/transfers/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvStocktakes = (query?: { entityId?: string; warehouseId?: string; status?: string }) =>
  useQuery({
    queryKey: invKeys.stocktakes(query),
    queryFn: () => api("GET /api/inventory/stocktakes", { query }),
  });

export const useInvStocktake = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.stocktake(id),
    queryFn: () => api("GET /api/inventory/stocktakes/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvAssets = (query?: { entityId?: string; status?: string; warehouseId?: string; custodianUserId?: string; q?: string }) =>
  useQuery({
    queryKey: invKeys.assets(query),
    queryFn: () => api("GET /api/inventory/assets", { query }),
  });

export const useInvAsset = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.asset(id),
    queryFn: () => api("GET /api/inventory/assets/:id", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvAssetMaintenance = (id: string, enabled = true) =>
  useQuery({
    queryKey: invKeys.assetMaintenance(id),
    queryFn: () => api("GET /api/inventory/assets/:id/maintenance", { params: { id } }),
    enabled: Boolean(id) && enabled,
  });

export const useInvAlerts = (query?: { entityId?: string; status?: string; severity?: string; alertType?: string }) =>
  useQuery({
    queryKey: invKeys.alerts(query),
    queryFn: () => api("GET /api/inventory/alerts", { query }),
  });

// ---- Status tones & labels ----

export type InvTone = "ok" | "warn" | "danger" | "neutral";

export const INV_STATUS_TONE: Record<string, InvTone> = {
  draft: "neutral",
  posted: "ok",
  submitted: "warn",
  approved: "ok",
  rejected: "danger",
  issued: "warn",
  acknowledged: "ok",
  cancelled: "neutral",
  in_transit: "warn",
  completed: "ok",
  open: "warn",
  counted: "warn",
  reconciled: "ok",
  active: "ok",
  assigned: "ok",
  maintenance: "warn",
  lost: "danger",
  disposed: "neutral",
  scheduled: "warn",
  in_progress: "warn",
  resolved: "ok",
};

export const INV_SEVERITY_TONE: Record<InvAlertSeverity, InvTone> = {
  info: "neutral",
  warning: "warn",
  critical: "danger",
};

export const INV_SEVERITY_LABEL: Record<InvAlertSeverity, string> = {
  info: "Info",
  warning: "Warning",
  critical: "Critical",
};

export const INV_ALERT_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

export const INV_CONDITION_TONE: Record<InvAssetCondition, InvTone> = {
  new: "ok",
  good: "ok",
  fair: "neutral",
  poor: "warn",
  damaged: "danger",
};

export const INV_MOVEMENT_TONE: Record<InvMovementType, InvTone> = {
  grn_in: "ok",
  return_in: "ok",
  transfer_in: "ok",
  issue_out: "neutral",
  transfer_out: "warn",
  adjustment: "warn",
  stocktake_variance: "warn",
  write_off: "danger",
};

// ---- Formatting helpers ----

/** Format integer pesewas as "GHS 1,234.50". */
export function pesewasToCedis(pesewas: number | null | undefined): string {
  const value = Number(pesewas ?? 0) / 100;
  return `GHS ${value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Format a stock quantity with optional unit abbreviation. */
export function formatQty(qty: number | null | undefined, unitAbbr?: string): string {
  const n = Number(qty ?? 0);
  const text = Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return unitAbbr ? `${text} ${unitAbbr}` : text;
}

/** Format a signed delta like "+12 pcs" or "-4 pcs". */
export function formatSignedQty(delta: number, unitAbbr?: string): string {
  const prefix = delta > 0 ? "+" : "";
  return `${prefix}${formatQty(delta, unitAbbr)}`;
}

/** Format ISO date or timestamp as "10 Dec 2026". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Format ISO timestamp as "10 Dec 2026, 14:30". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return formatDate(iso);
  return parsed.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const todayIso = () => new Date().toISOString().slice(0, 10);

export const errMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export {
  INV_ALERT_TYPE_LABEL,
  INV_ASSET_CONDITION_LABEL,
  INV_ASSET_STATUS_LABEL,
  INV_CUSTODY_ACTION_LABEL,
  INV_GRN_STATUS_LABEL,
  INV_ITEM_TYPE_LABEL,
  INV_MAINTENANCE_STATUS_LABEL,
  INV_MAINTENANCE_TYPE_LABEL,
  INV_MOVEMENT_TYPE_LABEL,
  INV_REQUISITION_STATUS_LABEL,
  INV_STOCKTAKE_STATUS_LABEL,
  INV_TRANSFER_STATUS_LABEL,
};

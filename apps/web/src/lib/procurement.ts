import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export const procKeys = {
  all: ["proc"] as const,
  options: ["proc", "options"] as const,
  home: ["proc", "home"] as const,
  policy: (entityId: string) => ["proc", "policy", entityId] as const,
  requisitions: ["proc", "requisitions"] as const,
  requisition: (id: string) => ["proc", "requisition", id] as const,
  approvals: ["proc", "approvals"] as const,
  suppliers: (entityId: string) => ["proc", "suppliers", entityId] as const,
  events: ["proc", "events"] as const,
  event: (id: string) => ["proc", "event", id] as const,
  frameworks: ["proc", "frameworks"] as const,
};

export const useProcOptions = () => useQuery({ queryKey: procKeys.options, queryFn: () => api("GET /api/procurement/options"), staleTime: 5 * 60_000 });
export const useProcHome = () => useQuery({ queryKey: procKeys.home, queryFn: () => api("GET /api/procurement/home") });
export const usePolicy = (entityId: string) => useQuery({ queryKey: procKeys.policy(entityId), queryFn: () => api("GET /api/procurement/policy", { query: { entityId } }) });
export const useRequisitions = () => useQuery({ queryKey: procKeys.requisitions, queryFn: () => api("GET /api/procurement/requisitions") });
export const useRequisition = (id: string) => useQuery({ queryKey: procKeys.requisition(id), queryFn: () => api("GET /api/procurement/requisitions/:id", { params: { id } }) });
export const useProcApprovals = () => useQuery({ queryKey: procKeys.approvals, queryFn: () => api("GET /api/procurement/approvals") });
export const useSuppliers = (entityId: string, enabled = true) => useQuery({ queryKey: procKeys.suppliers(entityId), queryFn: () => api("GET /api/procurement/suppliers", { query: { entityId } }), enabled });
export const useEvents = () => useQuery({ queryKey: procKeys.events, queryFn: () => api("GET /api/procurement/events") });
export const useEvent = (id: string) => useQuery({ queryKey: procKeys.event(id), queryFn: () => api("GET /api/procurement/events/:id", { params: { id } }) });
export const useFrameworks = () => useQuery({ queryKey: procKeys.frameworks, queryFn: () => api("GET /api/procurement/frameworks") });

export const STATUS_TONE: Record<string, "ok" | "warn" | "danger" | "neutral"> = {
  draft: "neutral",
  pending: "warn",
  approved: "ok",
  declined: "danger",
  withdrawn: "neutral",
  sourcing: "warn",
  ordered: "ok",
  cancelled: "neutral",
  open: "warn",
  evaluation: "warn",
  awarded: "ok",
  prospective: "warn",
  suspended: "danger",
  debarred: "danger",
  active: "ok",
  ended: "neutral",
};

export { cedis, day, today } from "./hr";

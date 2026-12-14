import type { RevokeIdCardBody, UpsertIdCardBody } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { useCurrentUnit } from "./session";

export const idCardKeys = {
  all: ["hr", "id-cards"] as const,
  me: ["hr", "id-cards", "me"] as const,
  list: (unit: string | undefined, q: Record<string, string | undefined>) => ["hr", "id-cards", "list", unit ?? "", q] as const,
  verify: (token: string) => ["public", "verify-id", token] as const,
};

export function useMyIdCard() {
  return useQuery({
    queryKey: idCardKeys.me,
    queryFn: () => api("GET /api/hr/id-cards/me"),
  });
}

export function useHrIdCards(q: { q?: string; status?: string; cardStatus?: string } = {}) {
  const unit = useCurrentUnit()?.id;
  return useQuery({
    queryKey: idCardKeys.list(unit, q),
    queryFn: () =>
      api("GET /api/hr/id-cards", {
        query: { ...q, unit },
        unit,
      }),
  });
}

export function useUpsertIdCard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, body }: { employeeId: string; body: UpsertIdCardBody }) =>
      api("PUT /api/hr/people/:id/id-card", { params: { id: employeeId }, body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: idCardKeys.all });
    },
  });
}

export function useRevokeIdCard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ employeeId, body }: { employeeId: string; body: RevokeIdCardBody }) =>
      api("POST /api/hr/people/:id/id-card/revoke", { params: { id: employeeId }, body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: idCardKeys.all });
    },
  });
}

export function usePublicVerifyId(token: string) {
  return useQuery({
    queryKey: idCardKeys.verify(token),
    queryFn: () => api("GET /api/public/verify-id/:token", { params: { token } }),
    retry: false,
  });
}

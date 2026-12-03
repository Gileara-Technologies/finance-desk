import { useQuery } from "@tanstack/react-query";
import { api, ApiError, currentUnitId } from "./api";

/** The signed-in person and their companies. A 401 means no session: the shell sends them to sign in. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api("GET /api/me"),
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 2,
    staleTime: 60_000,
  });
}

/** The unit the person is working in: the one they last chose, else their first. */
export function useCurrentUnit() {
  const me = useMe().data;
  const units = me?.units ?? [];
  const saved = currentUnitId();
  return units.find((u) => u.id === saved) ?? units[0] ?? null;
}

export function greeting(name: string, now = new Date()) {
  const h = now.getHours();
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name.split(" ")[0]}` : part;
}

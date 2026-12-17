import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { api, ApiError, currentUnitId, rememberUnit, UNIT_EVENT } from "./api";

/** The signed-in person and their companies. A 401 means no session: the shell sends them to sign in. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api("GET /api/me"),
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 2,
    staleTime: 60_000,
  });
}

function subscribeUnit(onChange: () => void) {
  window.addEventListener(UNIT_EVENT, onChange);
  return () => window.removeEventListener(UNIT_EVENT, onChange);
}

/** The unit the person is working in: the one they last chose, else their HR-assigned company/component, else their first. */
export function useCurrentUnit() {
  const me = useMe().data;
  const units = me?.units ?? [];
  const saved = useSyncExternalStore(subscribeUnit, currentUnitId, () => "");
  const bySaved = units.find((u) => u.id === saved);
  // A saved unit that is gone (a component that became a department) is forgotten, so requests
  // stop naming it.
  const gone = Boolean(saved) && units.length > 0 && !bySaved;
  const fallback = units.find((u) => u.id === me?.homeUnitId)?.id ?? units[0]?.id ?? "";
  useEffect(() => {
    if (gone) rememberUnit(fallback);
  }, [gone, fallback]);
  if (bySaved) return bySaved;
  if (me?.homeUnitId) {
    const byHome = units.find((u) => u.id === me.homeUnitId);
    if (byHome) return byHome;
  }
  return units[0] ?? null;
}

export function greeting(name: string, now = new Date()) {
  const h = now.getHours();
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name.split(" ")[0]}` : part;
}

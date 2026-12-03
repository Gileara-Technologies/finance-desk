import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export const hrKeys = {
  options: ["hr", "options"] as const,
  me: ["hr", "me"] as const,
  people: (q: Record<string, string | undefined>) => ["hr", "people", q] as const,
  person: (id: string) => ["hr", "person", id] as const,
};

export const useHrOptions = () => useQuery({ queryKey: hrKeys.options, queryFn: () => api("GET /api/hr/options"), staleTime: 5 * 60_000 });
export const useMyRecord = () => useQuery({ queryKey: hrKeys.me, queryFn: () => api("GET /api/hr/me") });
export const usePeople = (q: { q?: string; unit?: string; status?: string }) => useQuery({ queryKey: hrKeys.people(q), queryFn: () => api("GET /api/hr/people", { query: q }) });
export const usePerson = (id: string) => useQuery({ queryKey: hrKeys.person(id), queryFn: () => api("GET /api/hr/people/:id", { params: { id } }) });

/** "3 Dec 2026" */
export const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export const today = () => new Date().toISOString().slice(0, 10);

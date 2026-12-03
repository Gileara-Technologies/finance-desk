import { CATEGORY_LABEL } from "@finance-desk/contracts";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Search, UserPlus } from "lucide-react";
import { useDeferredValue } from "react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { day, useHrOptions, usePeople } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/people/")({
  validateSearch: z.object({ q: z.string().optional(), unit: z.string().optional(), status: z.enum(["active", "left", "all"]).optional() }),
  component: People,
});

/** The staff register for the companies this person keeps HR records for. */
function People() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const q = useDeferredValue(search.q ?? "");
  const options = useHrOptions().data;
  const { data, isLoading, error } = usePeople({ q: q || undefined, unit: search.unit, status: search.status });
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">People</h1>
        {data?.canAdd && (
          <Link to="/hr/people/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-hover">
            <UserPlus className="h-4 w-4" /> Add an employee
          </Link>
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input aria-label="Search people" placeholder="Search by name, staff ID, job or department" className="pl-9" value={search.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} />
        </div>
        <Select aria-label="Company or unit" className="w-auto" value={search.unit ?? ""} onChange={(e) => set({ unit: e.target.value || undefined })}>
          <option value="">All companies</option>
          {options?.units
            .filter((u) => u.canAdd)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
        </Select>
        <Select aria-label="Status" className="w-auto" value={search.status ?? "active"} onChange={(e) => set({ status: e.target.value === "active" ? undefined : (e.target.value as "left" | "all") })}>
          <option value="active">Working here</option>
          <option value="left">Left</option>
          <option value="all">Everyone</option>
        </Select>
      </div>

      <Card className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Staff ID</th>
              <th className="px-4 py-3 font-medium">Job</th>
              <th className="px-4 py-3 font-medium">Company</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Joined</th>
            </tr>
          </thead>
          <tbody>
            {data?.people.map((p) => (
              <tr key={p.id} className="border-b border-border last:border-0 hover:bg-surface-2">
                <td className="px-4 py-3">
                  <Link to="/hr/people/$id" params={{ id: p.id }} className="font-medium hover:underline">
                    {p.name}
                  </Link>
                  {p.email && <span className="block text-xs text-muted">{p.email}</span>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{p.id}</td>
                <td className="px-4 py-3">
                  {p.jobTitle}
                  {p.departmentName && <span className="block text-xs text-muted">{p.departmentName}</span>}
                </td>
                <td className="px-4 py-3">{p.entityName}</td>
                <td className="px-4 py-3">
                  <Badge className="whitespace-nowrap" tone={p.status === "left" ? "danger" : "neutral"}>{p.status === "left" ? "Left" : CATEGORY_LABEL[p.category]}</Badge>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted">{day(p.joinedOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isLoading && <p className="px-4 py-6 text-center text-sm text-muted">Loading…</p>}
        {error && <p className="px-4 py-6 text-center text-sm text-danger">{error.message}</p>}
        {data && !data.people.length && (
          <p className="px-4 py-8 text-center text-sm text-muted">{data.canAdd ? (q ? "Nobody matches that search." : "No employees yet. Add the first one.") : "Keeping staff records needs the HR officer or HR admin role."}</p>
        )}
      </Card>
      {data && data.people.length > 0 && <p className="mt-2 text-xs text-muted">{data.people.length} {data.people.length === 1 ? "person" : "people"}</p>}
    </div>
  );
}

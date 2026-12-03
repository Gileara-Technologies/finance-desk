import { createFileRoute } from "@tanstack/react-router";
import { EmployeeView } from "@/components/hr/EmployeeView";
import { useMyRecord } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/me")({ component: Me });

function Me() {
  const { data, isLoading, error } = useMyRecord();
  if (isLoading) return <p className="p-8 text-muted">Loading…</p>;
  if (error) return <p className="p-8 text-danger">{error.message}</p>;
  if (!data?.record)
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-xl font-semibold">No staff record yet</h1>
        <p className="mt-2 text-muted">HR has not added your staff record. When they do, your job, manager and history show here.</p>
      </div>
    );
  return <EmployeeView record={data.record} />;
}

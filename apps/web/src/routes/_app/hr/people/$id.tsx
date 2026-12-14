import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, User } from "lucide-react";
import { EmployeeView } from "@/components/hr/EmployeeView";
import { PageBody, PageHeader, PageShell } from "@/components/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { usePerson } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/people/$id")({ component: Person });

function Person() {
  const { id } = Route.useParams();
  const { data, isLoading, error } = usePerson(id);
  return (
    <PageShell>
      <PageHeader
        icon={<User />}
        title={data?.name || "Employee record"}
        subtitle={data?.current ? `${data.current.jobTitle} · ${data.current.entityName}` : undefined}
        badge={<span className="font-mono text-xs text-muted">{id}</span>}
        actions={
          <Link to="/hr/people" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
            <ArrowLeft className="h-3.5 w-3.5" /> People
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-4" role="status" aria-label="Loading employee record">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && <EmployeeView record={data} />}
      </PageBody>
    </PageShell>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { EmployeeView } from "@/components/hr/EmployeeView";
import { usePerson } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/people/$id")({ component: Person });

function Person() {
  const { id } = Route.useParams();
  const { data, isLoading, error } = usePerson(id);
  return (
    <>
      <div className="mx-auto max-w-5xl px-4 pt-6 md:px-8">
        <Link to="/hr/people" className="inline-flex items-center gap-1 text-sm text-muted hover:text-text">
          <ArrowLeft className="h-4 w-4" /> People
        </Link>
      </div>
      {isLoading && <p className="p-8 text-muted">Loading…</p>}
      {error && <p className="p-8 text-danger">{error.message}</p>}
      {data && <EmployeeView record={data} />}
    </>
  );
}

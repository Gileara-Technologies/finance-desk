import { CATEGORY_LABEL, type EmploymentCategory } from "@finance-desk/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { api } from "@/lib/api";
import { day } from "@/lib/hr";

export const Route = createFileRoute("/careers/$company/")({ component: Careers });

/** A company's public careers page, hosted by Centra. No sign-in. */
function Careers() {
  const { company } = Route.useParams();
  const { data, error, isLoading } = useQuery({ queryKey: ["careers", company], queryFn: () => api("GET /careers/api/:company", { params: { company } }), retry: false });
  return (
    <CareersFrame company={data?.company}>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <h1 className="mt-6 text-2xl font-semibold">Careers at {data.company}</h1>
          <p className="mt-1 text-sm text-muted">{data.roles.length ? "Roles we are hiring for now. Choose one to read more and apply." : "We are not advertising any roles at the moment. Please check again later."}</p>
          <ul className="mt-6 grid gap-3">
            {data.roles.map((r) => (
              <li key={r.id}>
                <Link to="/careers/$company/$id" params={{ company, id: r.id }} className="block rounded-lg border border-border p-4 hover:bg-surface-2">
                  <p className="font-medium">{r.jobTitle}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-muted">
                    <span>{CATEGORY_LABEL[r.category as EmploymentCategory] ?? r.category}</span>
                    {r.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" /> {r.location}
                      </span>
                    )}
                    {r.closesOn && <span>Closes {day(r.closesOn)}</span>}
                  </p>
                  <p className="mt-2 line-clamp-2 text-sm">{r.summary}</p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </CareersFrame>
  );
}

export function CareersFrame({ company, children }: { company?: string; children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-3xl rounded-xl bg-surface p-6 shadow-lg sm:p-10">
        {company && <p className="text-sm font-semibold uppercase tracking-wide text-muted">{company}</p>}
        {children}
        <p className="mt-10 border-t border-border pt-4 text-xs text-muted">
          Careers page hosted by <img src="/brand/centra-logo.svg" alt="Centra" className="inline h-4 align-text-bottom dark:hidden" />
          <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-4 align-text-bottom dark:inline" />
        </p>
      </div>
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { EmptyState, FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { useLeaveCalendar } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/calendar")({ component: Calendar });

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (d: Date) => d.toISOString().slice(0, 10);

function shift(month: string, by: number) {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return iso(d).slice(0, 7);
}

/** A month of leave for the people this person can see (their own, their reports', the companies they keep), with holidays. */
function Calendar() {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const { data, isLoading, error } = useLeaveCalendar(month);
  const first = new Date(`${month}-01T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = [
    ...Array(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ];
  const todayIso = new Date().toISOString().slice(0, 10);
  const title = first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <PageShell>
      <PageHeader
        title="Leave calendar"
        subtitle="Your leave, your team's, and everyone's in the companies you keep HR records for. Dashed: still waiting for approval."
      />
      <PageBody flush>
        <FilterBar
          actions={
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--cx-module)]/25" aria-hidden="true" />
                Approved
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-border-strong" aria-hidden="true" />
                Waiting
              </span>
            </div>
          }
        >
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="icon" aria-label="Month before" onClick={() => setMonth(shift(month, -1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant={month === currentMonth ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setMonth(currentMonth)}
            >
              Today
            </Button>
            <Button variant="secondary" size="icon" aria-label="Month after" onClick={() => setMonth(shift(month, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <span className="ml-2 text-sm font-medium text-text">{title}</span>
          </div>
        </FilterBar>

        {isLoading && <TableSkeleton rows={5} />}
        {error && <p className="text-sm text-danger">{error.message}</p>}

        {data && (
          <div className="overflow-x-auto border-y border-border bg-surface">
            <div className="min-w-[640px]">
              <div className="grid grid-cols-7 border-b border-border bg-surface-2/50 text-center text-[11px] font-semibold uppercase tracking-[0.04em] text-muted">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="border-r border-border py-2 last:border-r-0">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {cells.map((d, i) => {
                  const isLastCol = i % 7 === 6;
                  if (!d) {
                    return (
                      <div
                        key={`x${i}`}
                        className={cn(
                          "min-h-24 border-b border-r border-border bg-surface-2/40",
                          isLastCol && "border-r-0",
                        )}
                      />
                    );
                  }
                  const weekend = i % 7 >= 5;
                  const holiday = data.holidays.find((h) => h.day === d);
                  const away = data.absences.filter((a) => a.startsOn <= d && a.endsOn >= d);
                  return (
                    <div
                      key={d}
                      className={cn(
                        "min-h-24 border-b border-r border-border p-1.5 text-xs",
                        isLastCol && "border-r-0",
                        (weekend || holiday) && "bg-surface-2/55",
                      )}
                    >
                      <p
                        className={cn(
                          "mb-1 font-medium tabular-nums",
                          d === todayIso && "inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white",
                        )}
                      >
                        {Number(d.slice(8))}
                      </p>
                      {holiday && (
                        <p className="mb-1 truncate text-muted" title={holiday.name}>
                          {holiday.name}
                        </p>
                      )}
                      {!weekend &&
                        !holiday &&
                        away.map((a) => (
                          <p
                            key={a.requestId}
                            title={`${a.employeeName}: ${a.typeName}${a.status === "pending" ? " (waiting)" : ""}`}
                            className={cn(
                              "mb-0.5 truncate rounded px-1 py-0.5",
                              a.status === "approved"
                                ? "bg-[var(--cx-module)]/15"
                                : "border border-dashed border-border-strong",
                            )}
                          >
                            {a.employeeName}
                          </p>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {data && data.absences.length === 0 && (
          <EmptyState compact title="Nobody you can see is on leave this month." />
        )}
      </PageBody>
    </PageShell>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { EmptyState, FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { useLeaveCalendar } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/calendar")({ component: Calendar });

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const pad = (n: number) => String(n).padStart(2, "0");
const show = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).replace(" ", "\u00a0");

/** The year of leave for the people this person can see (their own, their reports', the companies they keep), with holidays. */
function Calendar() {
  const today = new Date().toISOString().slice(0, 10);
  const [picked, setPicked] = useState({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 });
  const { year, month } = picked;
  const { data, isLoading, error } = useLeaveCalendar(String(year));
  const step = (by: number) => {
    const d = new Date(Date.UTC(year, month + by, 1));
    setPicked({ year: d.getUTCFullYear(), month: d.getUTCMonth() });
  };
  const thisMonth = () => setPicked({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 });

  const key = `${year}-${pad(month + 1)}`;
  const holidays = data?.holidays.filter((h) => h.day.startsWith(key)) ?? [];
  const away = data?.absences.filter((a) => a.startsOn <= `${key}-31` && a.endsOn >= `${key}-01`) ?? [];

  const stepper = (by: number, label: string, unit: string, className: string) => (
    <div className={cn("items-center gap-1.5", className)}>
      <Button variant="secondary" size="icon" aria-label={`${unit} before`} onClick={() => step(-by)}>
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button variant="secondary" size="sm" onClick={thisMonth}>
        Today
      </Button>
      <Button variant="secondary" size="icon" aria-label={`${unit} after`} onClick={() => step(by)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
      <span className="ml-2 text-sm font-medium text-text">{label}</span>
    </div>
  );

  return (
    <PageShell>
      <PageHeader
        title="Leave calendar"
      />
      <PageBody flush>
        <FilterBar
          actions={
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted">
              <Key className="bg-[var(--cx-module)]/30">Approved</Key>
              <Key className="border border-dashed border-border-strong">Waiting</Key>
              <Key className="bg-warn/30">Holiday</Key>
            </div>
          }
        >
          {/* A phone steps through months; wider screens show the whole year and step through years. */}
          {stepper(1, `${MONTHS[month]} ${year}`, "Month", "flex md:hidden")}
          {stepper(12, String(year), "Year", "hidden md:flex")}
        </FilterBar>

        {isLoading && <TableSkeleton rows={5} />}
        {error && <p className="text-sm text-danger">{error.message}</p>}

        {data && (
          <>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
              {MONTHS.map((name, m) => {
                const first = `${year}-${pad(m + 1)}-01`;
                const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
                const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
                return (
                  <section
                    key={name}
                    data-card
                    aria-label={`${name} ${year}`}
                    className={cn(
                      "mx-auto w-full max-w-sm rounded-xl border bg-surface p-3 md:max-w-none md:p-2",
                      m === month ? "border-[var(--cx-module)]" : "max-md:hidden border-border",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={m === month}
                      onClick={() => setPicked({ year, month: m })}
                      className="mb-1.5 w-full rounded text-center text-sm font-semibold text-text hover:text-[var(--cx-module)]"
                    >
                      {name}
                    </button>
                    <div className="grid grid-cols-7 gap-0.5 text-center text-xs tabular-nums">
                      {WEEKDAYS.map((d, i) => (
                        <span key={i} className="pb-0.5 text-[11px] font-semibold text-muted">
                          {d}
                        </span>
                      ))}
                      {Array.from({ length: lead }, (_, i) => (
                        <span key={`x${i}`} />
                      ))}
                      {Array.from({ length: days }, (_, i) => {
                        const d = `${year}-${pad(m + 1)}-${pad(i + 1)}`;
                        const weekend = (lead + i) % 7 >= 5;
                        const holiday = data.holidays.find((h) => h.day === d);
                        const off = weekend || holiday ? [] : data.absences.filter((a) => a.startsOn <= d && a.endsOn >= d);
                        const approved = off.some((a) => a.status === "approved");
                        const note = [holiday?.name, ...off.map((a) => `${a.employeeName}: ${a.typeName}${a.status === "pending" ? " (waiting)" : ""}`)].filter(Boolean).join("\n");
                        return (
                          <button
                            key={d}
                            type="button"
                            title={note || undefined}
                            aria-label={[show(d), note].filter(Boolean).join(", ")}
                            onClick={() => setPicked({ year, month: m })}
                            className={cn(
                              "h-7 rounded md:h-[22px] text-text hover:ring-1 hover:ring-border-strong",
                              weekend && !holiday && "text-muted",
                              approved && "bg-[var(--cx-module)]/30 font-semibold",
                              !approved && off.length > 0 && "border border-dashed border-border-strong font-semibold",
                              holiday && "bg-warn/30 font-semibold",
                              d === today && "bg-primary font-semibold text-white",
                            )}
                          >
                            {i + 1}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>

            <section data-card className="rounded-xl border border-border bg-surface">
              <h2 className="px-5 py-3 text-sm font-semibold text-text">
                {MONTHS[month]} {year}
              </h2>
              {away.length === 0 && holidays.length === 0 ? (
                <EmptyState compact title="Nobody you can see is on leave this month." />
              ) : (
                <div>
                  <table className="w-full text-left text-sm tabular-nums">
                    <thead>
                      <tr className="border-y border-border bg-surface-2/50 text-xs text-muted">
                        {["Who", "Leave", "From", "To", "Status"].map((h) => (
                          <th key={h} className="px-5 py-2 font-semibold">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {holidays.map((h) => (
                        <tr key={h.day + h.name}>
                          <td className="px-5 py-2.5 font-medium text-text">{h.name}</td>
                          <td className="px-5 py-2.5 text-muted">Public holiday</td>
                          <td className="px-5 py-2.5">{show(h.day)}</td>
                          <td className="px-5 py-2.5">{show(h.day)}</td>
                          <td className="px-5 py-2.5 text-muted">–</td>
                        </tr>
                      ))}
                      {away.map((a) => (
                        <tr key={a.requestId}>
                          <td className="px-5 py-2.5 font-medium text-text">{a.employeeName}</td>
                          <td className="px-5 py-2.5">{a.typeName}</td>
                          <td className="px-5 py-2.5">{show(a.startsOn)}</td>
                          <td className="px-5 py-2.5">{show(a.endsOn)}</td>
                          <td className="px-5 py-2.5">
                            <Badge tone={a.status === "approved" ? "ok" : "warn"}>{a.status === "approved" ? "Approved" : "Waiting"}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function Key({ className, children }: { className: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-sm", className)} aria-hidden="true" />
      {children}
    </span>
  );
}

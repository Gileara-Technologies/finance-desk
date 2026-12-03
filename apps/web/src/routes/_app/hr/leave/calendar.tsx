import { createFileRoute } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const { data, isLoading, error } = useLeaveCalendar(month);
  const first = new Date(`${month}-01T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  const todayIso = new Date().toISOString().slice(0, 10);
  const title = first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Leave calendar</h1>
          <p className="mt-1 text-sm text-muted">Your leave, your team's, and everyone's in the companies you keep HR records for. Dashed: still waiting for approval.</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Month before" onClick={() => setMonth(shift(month, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-36 text-center font-medium">{title}</span>
          <Button variant="ghost" size="icon" aria-label="Month after" onClick={() => setMonth(shift(month, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-6 overflow-hidden">
          <div className="grid grid-cols-7 border-b border-border bg-surface-2 text-center text-xs font-medium text-muted">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-2">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((d, i) => {
              if (!d) return <div key={`x${i}`} className="min-h-24 border-b border-r border-border bg-surface-2/50" />;
              const weekend = i % 7 >= 5;
              const holiday = data.holidays.find((h) => h.day === d);
              const away = data.absences.filter((a) => a.startsOn <= d && a.endsOn >= d);
              return (
                <div key={d} className={cn("min-h-24 border-b border-r border-border p-1.5 text-xs", (weekend || holiday) && "bg-surface-2/60")}>
                  <p className={cn("mb-1 font-medium", d === todayIso && "inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white")}>{Number(d.slice(8))}</p>
                  {holiday && <p className="mb-1 truncate text-muted" title={holiday.name}>{holiday.name}</p>}
                  {!weekend &&
                    !holiday &&
                    away.map((a) => (
                      <p key={a.requestId} title={`${a.employeeName}: ${a.typeName}${a.status === "pending" ? " (waiting)" : ""}`} className={cn("mb-0.5 truncate rounded px-1 py-0.5", a.status === "approved" ? "bg-[var(--cx-module)]/15" : "border border-dashed border-border-strong")}>
                        {a.employeeName}
                      </p>
                    ))}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      {data && data.absences.length === 0 && <p className="mt-3 text-sm text-muted">Nobody you can see is on leave this month.</p>}
    </div>
  );
}

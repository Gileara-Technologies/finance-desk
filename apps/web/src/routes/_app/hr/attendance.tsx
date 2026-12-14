import { CorrectAttendance, type AttendanceDay } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, LogIn, LogOut, Pencil, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { day, today, useAttendanceDay, useHrOptions, useMyAttendance } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/attendance")({ component: Attendance });

const shift = (d: string, n: number) =>
  new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);

function Attendance() {
  const role = useHrOptions().data?.role;
  const keeps = role === "officer" || role === "admin";
  return (
    <PageShell>
      <PageHeader title="Attendance" subtitle="Clock in when you start and out when you finish. Times are Ghana time." />
      <PageBody flush>
        <Mine />
        {keeps && <Board />}
      </PageBody>
    </PageShell>
  );
}

function Mine() {
  const { data, isLoading, error } = useMyAttendance();
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: (action: "in" | "out") => api("POST /api/hr/attendance/clock", { body: { action } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "attendance"] }),
  });

  if (error) return <p className="text-sm text-danger">{error.message}</p>;
  if (isLoading && !data) return <TableSkeleton rows={3} />;
  if (!data) return null;
  if (!data.employeeId) {
    return (
      <EmptyState
        title="Not linked to a staff record"
        description="Your sign-in is not linked to a staff record yet, so there is nothing to clock."
      />
    );
  }

  const t = data.today;
  return (
    <FlatSection
      title={`Today, ${day(today())}`}
      action={
        <span className="text-xs text-muted">
          Working day {data.hours.workStart} to {data.hours.workEnd}, {data.hours.graceMinutes} minutes&apos; grace
        </span>
      }
      padded
    >
      <div className="flex flex-wrap items-center gap-4">
        <div className="text-sm">
          {t?.clockIn ? (
            <p className="tabular-nums">
              In at <span className="font-mono font-medium">{t.clockIn}</span>
              {t.late && (
                <Badge tone="warn" className="ml-2">
                  Late
                </Badge>
              )}
              {t.clockOut && (
                <>
                  {" "}
                  · out at <span className="font-mono font-medium">{t.clockOut}</span> · {t.hours} hours
                </>
              )}
            </p>
          ) : (
            <p className="text-muted">Not clocked in yet.</p>
          )}
        </div>
        <div className="flex-1" />
        {!t?.clockIn && (
          <Button size="sm" loading={act.isPending} onClick={() => act.mutate("in")}>
            <LogIn className="h-3.5 w-3.5" /> Clock in
          </Button>
        )}
        {t?.clockIn && !t.clockOut && (
          <Button variant="secondary" size="sm" loading={act.isPending} onClick={() => act.mutate("out")}>
            <LogOut className="h-3.5 w-3.5" /> Clock out
          </Button>
        )}
      </div>

      {act.error && <p className="mt-3 text-sm text-danger">{act.error.message}</p>}

      {data.recent.length > 0 && (
        <div className="mt-5 overflow-x-auto border-y border-border">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-border bg-surface-2/35 text-left text-[11px] uppercase tracking-[0.04em] text-muted">
                <th className="py-2 pr-3 font-medium">Day</th>
                <th className="py-2 pr-3 font-medium">In</th>
                <th className="py-2 pr-3 font-medium">Out</th>
                <th className="py-2 text-right font-medium">Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.recent.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-3">{day(r.day)}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums">
                    {r.clockIn ?? "–"}
                    {r.late && <span className="ml-2 font-sans text-xs text-warn">late</span>}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums">{r.clockOut ?? "–"}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{r.hours ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </FlatSection>
  );
}

type AttendanceRow = AttendanceDay["rows"][number];

function Board() {
  const [d, setD] = useState(today());
  const { data, isLoading, error } = useAttendanceDay(d);
  const [fixing, setFixing] = useState<AttendanceRow | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const upload = useMutation({
    mutationFn: async (f: File) => api("POST /api/hr/attendance/import", { body: { csv: await f.text() } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "attendance"] }),
  });

  const columns = useMemo<DataGridColumn<AttendanceRow>[]>(
    () => [
      {
        key: "person",
        header: "Person",
        sortable: true,
        sortValue: (r) => r.name,
        render: (r) => (
          <div>
            <Link to="/hr/people/$id" params={{ id: r.employeeId }} className="font-medium hover:underline">
              {r.name}
            </Link>
            <span className="block text-xs text-muted">{r.entityName}</span>
          </div>
        ),
      },
      {
        key: "in",
        header: "In",
        sortable: true,
        sortValue: (r) => r.entry?.clockIn ?? "",
        render: (r) => (
          <span className="font-mono tabular-nums whitespace-nowrap">
            {r.entry?.clockIn ?? (r.onLeave ? <span className="font-sans text-muted">{r.onLeave}</span> : "–")}
            {r.entry?.late && <span className="ml-2 font-sans text-xs text-warn">late</span>}
          </span>
        ),
      },
      {
        key: "out",
        header: "Out",
        sortable: true,
        sortValue: (r) => r.entry?.clockOut ?? "",
        render: (r) => <span className="font-mono tabular-nums whitespace-nowrap">{r.entry?.clockOut ?? "–"}</span>,
      },
      {
        key: "note",
        header: "Note",
        render: (r) => (
          <span className="text-xs text-muted">
            {r.entry?.corrected
              ? `Corrected by ${r.entry.corrected.by}: ${r.entry.note}`
              : r.entry?.source === "import"
                ? "From the time clock"
                : r.entry?.note || "–"}
          </span>
        ),
      },
      {
        key: "actions",
        header: "",
        align: "right",
        hideable: false,
        width: 64,
        render: (r) => (
          <Button variant="ghost" size="icon" aria-label={`Correct ${r.name}`} onClick={() => setFixing(r)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ),
      },
    ],
    [],
  );

  return (
    <div className="flex flex-col gap-6">
      {isLoading && !data && <StatStripSkeleton cols={4} />}
      {data && (
        <StatStrip cols={4}>
          <MetricTile
            label="Present"
            value={data.totals.present}
            hint={`of ${data.totals.people}`}
            tone={data.totals.present ? "ok" : "default"}
          />
          <MetricTile
            label="Late"
            value={data.totals.late}
            hint={`of ${data.totals.people}`}
            tone={data.totals.late ? "warn" : "default"}
          />
          <MetricTile
            label="On leave"
            value={data.totals.onLeave}
            hint={`of ${data.totals.people}`}
            tone="default"
          />
          <MetricTile
            label="Not in"
            value={data.totals.absent}
            hint={`of ${data.totals.people}`}
            tone={data.totals.absent ? "danger" : "default"}
          />
        </StatStrip>
      )}

      <FlatSection title="Everyone, by day">
        <FilterBar
          className="border-t-0"
          actions={
            <>
              <input
                ref={file}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
              />
              <Button
                variant="secondary"
                size="sm"
                loading={upload.isPending}
                onClick={() => file.current?.click()}
                title="A CSV with the columns Staff ID, Date, In and Out"
              >
                <Upload className="h-3.5 w-3.5" /> Import CSV
              </Button>
            </>
          }
        >
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="icon" aria-label="Day before" onClick={() => setD(shift(d, -1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Input
              type="date"
              aria-label="Day"
              value={d}
              onChange={(e) => e.target.value && setD(e.target.value)}
              className="w-40"
            />
            <Button variant="secondary" size="icon" aria-label="Day after" onClick={() => setD(shift(d, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </FilterBar>

        {upload.error && <p className="py-2 text-sm text-danger">{upload.error.message}</p>}
        {upload.data && (
          <div className="my-3 rounded-lg border border-border bg-surface-2/40 p-3 text-sm">
            <p>
              {upload.data.saved} day{upload.data.saved === 1 ? "" : "s"} saved
              {upload.data.skipped.length ? `, ${upload.data.skipped.length} rows skipped:` : "."}
            </p>
            {upload.data.skipped.length > 0 && (
              <ul className="mt-1 text-xs text-muted">
                {upload.data.skipped.slice(0, 20).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {error && <p className="py-3 text-sm text-danger">{error.message}</p>}
        {isLoading && !data && (
          <div className="py-4">
            <TableSkeleton rows={5} />
          </div>
        )}
        {data && (
          <>
            <DataGrid
              id="hr-attendance-day"
              flush
              columns={columns}
              rows={data.rows}
              rowKey={(r) => r.employeeId}
              empty={<EmptyState compact title="Nobody to show for this day." />}
            />
            <p className="pt-3 text-xs text-muted">
              Working hours:{" "}
              {data.settings
                .map((s) => `${s.entityName} ${s.workStart}–${s.workEnd}, ${s.graceMinutes} min grace`)
                .join(" · ")}
            </p>
          </>
        )}
      </FlatSection>

      {fixing && <Fix row={fixing} day={d} onClose={() => setFixing(null)} />}
    </div>
  );
}

function Fix({ row, day: d, onClose }: { row: AttendanceRow; day: string; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(CorrectAttendance),
    defaultValues: {
      employeeId: row.employeeId,
      day: d,
      clockIn: row.entry?.clockIn ?? "",
      clockOut: row.entry?.clockOut ?? "",
      note: "",
    },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: CorrectAttendance) => api("POST /api/hr/attendance/correct", { body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "attendance"] });
      onClose();
    },
  });
  const e = form.formState.errors;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Correct ${row.name}, ${day(d)}`}
      description="What was there before is kept with the correction, with your name and reason."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="fix-attendance-form" loading={save.isPending}>
            Save correction
          </Button>
        </>
      }
    >
      <form id="fix-attendance-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="In" htmlFor="f-in" error={e.clockIn?.message}>
          <Input id="f-in" type="time" {...form.register("clockIn")} />
        </Field>
        <Field label="Out" htmlFor="f-out" error={e.clockOut?.message}>
          <Input id="f-out" type="time" {...form.register("clockOut")} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Reason" htmlFor="f-note" error={e.note?.message}>
            <Input id="f-note" {...form.register("note")} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

import { CorrectAttendance, type AttendanceDay } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, LogIn, LogOut, Pencil, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, today, useAttendanceDay, useHrOptions, useMyAttendance } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/attendance")({ component: Attendance });

const shift = (d: string, n: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);

function Attendance() {
  const role = useHrOptions().data?.role;
  const keeps = role === "officer" || role === "admin";
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Attendance</h1>
      <p className="mt-1 text-sm text-muted">Clock in when you start and out when you finish. Times are Ghana time.</p>
      <Mine />
      {keeps && <Board />}
    </div>
  );
}

function Mine() {
  const { data, error } = useMyAttendance();
  const qc = useQueryClient();
  const act = useMutation({ mutationFn: (action: "in" | "out") => api("POST /api/hr/attendance/clock", { body: { action } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "attendance"] }) });
  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;
  if (!data) return null;
  if (!data.employeeId) return <p className="mt-6 text-sm text-muted">Your sign-in is not linked to a staff record yet, so there is nothing to clock.</p>;
  const t = data.today;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Today, {day(today())}</CardTitle>
        <span className="text-sm text-muted">
          Working day {data.hours.workStart} to {data.hours.workEnd}, {data.hours.graceMinutes} minutes' grace
        </span>
      </CardHeader>
      <CardBody>
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-sm">
            {t?.clockIn ? (
              <p>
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
            <Button disabled={act.isPending} onClick={() => act.mutate("in")}>
              <LogIn className="h-4 w-4" /> Clock in
            </Button>
          )}
          {t?.clockIn && !t.clockOut && (
            <Button variant="secondary" disabled={act.isPending} onClick={() => act.mutate("out")}>
              <LogOut className="h-4 w-4" /> Clock out
            </Button>
          )}
        </div>
        {act.error && <p className="mt-3 text-sm text-danger">{act.error.message}</p>}
        {data.recent.length > 0 && (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1.5 font-normal">Day</th>
                  <th className="py-1.5 font-normal">In</th>
                  <th className="py-1.5 font-normal">Out</th>
                  <th className="py-1.5 text-right font-normal">Hours</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="py-1.5">{day(r.day)}</td>
                    <td className="py-1.5 font-mono">
                      {r.clockIn ?? "–"}
                      {r.late && <span className="ml-2 text-xs text-warn">late</span>}
                    </td>
                    <td className="py-1.5 font-mono">{r.clockOut ?? "–"}</td>
                    <td className="py-1.5 text-right">{r.hours ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Board() {
  const [d, setD] = useState(today());
  const { data, error } = useAttendanceDay(d);
  const [fixing, setFixing] = useState<AttendanceDay["rows"][number] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const upload = useMutation({
    mutationFn: async (f: File) => api("POST /api/hr/attendance/import", { body: { csv: await f.text() } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "attendance"] }),
  });
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Everyone, by day</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="icon" aria-label="Day before" onClick={() => setD(shift(d, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input type="date" aria-label="Day" value={d} onChange={(e) => e.target.value && setD(e.target.value)} className="w-40" />
          <Button variant="ghost" size="icon" aria-label="Day after" onClick={() => setD(shift(d, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          <Button variant="secondary" size="sm" disabled={upload.isPending} onClick={() => file.current?.click()} title="A CSV with the columns Staff ID, Date, In and Out">
            <Upload className="h-4 w-4" /> Import a time clock file
          </Button>
        </div>
      </CardHeader>
      {upload.error && <p className="px-5 pb-2 text-sm text-danger">{upload.error.message}</p>}
      {upload.data && (
        <div className="mx-5 mb-3 rounded-lg border border-border p-3 text-sm">
          <p>
            {upload.data.saved} day{upload.data.saved === 1 ? "" : "s"} saved{upload.data.skipped.length ? `, ${upload.data.skipped.length} rows skipped:` : "."}
          </p>
          <ul className="mt-1 text-xs text-muted">
            {upload.data.skipped.slice(0, 20).map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="px-5 pb-4 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <div className="flex flex-wrap gap-2 px-5 pb-3 text-xs">
            {(
              [
                ["Present", data.totals.present, "ok"],
                ["Late", data.totals.late, "warn"],
                ["On leave", data.totals.onLeave, "neutral"],
                ["Not in", data.totals.absent, "danger"],
              ] as const
            ).map(([l, n, tone]) => (
              <Badge key={l} tone={n ? tone : "neutral"}>
                {l}: {n}
              </Badge>
            ))}
            <span className="text-muted">of {data.totals.people}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-border text-left text-xs text-muted">
                  <th className="px-5 py-2 font-normal">Person</th>
                  <th className="px-2 py-2 font-normal">In</th>
                  <th className="px-2 py-2 font-normal">Out</th>
                  <th className="px-2 py-2 font-normal">Note</th>
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.employeeId} className="border-b border-border last:border-0">
                    <td className="px-5 py-2">
                      <Link to="/hr/people/$id" params={{ id: r.employeeId }} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <span className="block text-xs text-muted">{r.entityName}</span>
                    </td>
                    <td className="px-2 py-2 font-mono">
                      {r.entry?.clockIn ?? (r.onLeave ? <span className="font-sans text-muted">{r.onLeave}</span> : "–")}
                      {r.entry?.late && <span className="ml-2 font-sans text-xs text-warn">late</span>}
                    </td>
                    <td className="px-2 py-2 font-mono">{r.entry?.clockOut ?? "–"}</td>
                    <td className="px-2 py-2 text-xs text-muted">
                      {r.entry?.corrected ? `Corrected by ${r.entry.corrected.by}: ${r.entry.note}` : r.entry?.source === "import" ? "From the time clock" : r.entry?.note}
                    </td>
                    <td className="px-5 py-2 text-right">
                      <Button variant="ghost" size="icon" aria-label={`Correct ${r.name}`} onClick={() => setFixing(r)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.rows.length === 0 && <p className="px-5 py-4 text-sm text-muted">Nobody to show for this day.</p>}
          <p className="px-5 py-3 text-xs text-muted">Working hours: {data.settings.map((s) => `${s.entityName} ${s.workStart}–${s.workEnd}, ${s.graceMinutes} min grace`).join(" · ")}</p>
        </>
      )}
      {fixing && <Fix row={fixing} day={d} onClose={() => setFixing(null)} />}
    </Card>
  );
}

function Fix({ row, day: d, onClose }: { row: AttendanceDay["rows"][number]; day: string; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(CorrectAttendance), defaultValues: { employeeId: row.employeeId, day: d, clockIn: row.entry?.clockIn ?? "", clockOut: row.entry?.clockOut ?? "", note: "" } });
  const qc = useQueryClient();
  const save = useMutation({ mutationFn: (body: CorrectAttendance) => api("POST /api/hr/attendance/correct", { body }), onSuccess: () => (qc.invalidateQueries({ queryKey: ["hr", "attendance"] }), onClose()) });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Correct ${row.name}, ${day(d)}`} description="What was there before is kept with the correction, with your name and reason.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save the correction
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import { LEDGER_KIND_LABEL, LeaveAdjustment, type PersonLeave as Data } from "@finance-desk/contracts";
import { askConfirm } from "@/lib/confirm";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, usePersonLeave } from "@/lib/hr";
import { BalanceTiles, RequestRow } from "./LeaveParts";

/** One employee's leave on their record: balances, requests and the ledger behind the balances. */
export function PersonLeave({ employeeId, name }: { employeeId: string; name: string }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [adjusting, setAdjusting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const { data, error } = usePersonLeave(employeeId, year);
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: (id: string) => api("POST /api/hr/leave/requests/:id/cancel", { params: { id } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "leave"] }) });
  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;
  if (!data) return null;
  const typeName = (id: string) => data.types.find((t) => t.id === id)?.name ?? id;
  const shown = data.requests.filter((r) => r.startsOn.startsWith(String(year)));
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Leave</CardTitle>
        <div className="flex items-center gap-2">
          {data.can.adjust && (
            <Button variant="secondary" size="sm" onClick={() => setRecording(true)}>
              <CalendarPlus className="h-4 w-4" /> Record leave
            </Button>
          )}
          {data.can.adjust && (
            <Button variant="secondary" size="sm" onClick={() => setAdjusting(true)}>
              <SlidersHorizontal className="h-4 w-4" /> Adjust a balance
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Year before" onClick={() => setYear(year - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-12 text-center text-sm font-medium">{year}</span>
          <Button variant="ghost" size="icon" aria-label="Year after" onClick={() => setYear(year + 1)} disabled={year > new Date().getFullYear()}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardBody>
        <BalanceTiles balances={data.balances} />
        <button type="button" className="mt-4 text-sm text-accent hover:underline" onClick={() => setShowLedger(!showLedger)}>
          {showLedger ? "Hide" : "Show"} the ledger for {year} ({data.ledger.length} entries)
        </button>
        {showLedger && (
          <table className="mt-2 w-full text-sm">
            <tbody>
              {data.ledger.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="py-1.5 pr-3 text-muted">{day(l.createdAt)}</td>
                  <td className="py-1.5 pr-3">{typeName(l.typeId)}</td>
                  <td className="py-1.5 pr-3">
                    {LEDGER_KIND_LABEL[l.kind]}
                    {l.note && <span className="text-muted"> · {l.note}</span>}
                  </td>
                  <td className={`py-1.5 pr-3 text-right font-mono ${l.days < 0 ? "text-danger" : ""}`}>{l.days > 0 ? `+${l.days}` : l.days}</td>
                  <td className="py-1.5 text-xs text-muted">{l.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardBody>
      {cancel.error && <p className="px-5 pb-2 text-sm text-danger">{cancel.error.message}</p>}
      {shown.length > 0 && (
        <ul className="border-t border-border">
          {shown.map((r) => (
            <RequestRow
              key={r.id}
              request={r}
              actions={
                r.can.cancel ? (
                  <Button variant="secondary" size="sm" disabled={cancel.isPending} onClick={() => void askConfirm(`Cancel ${name}'s ${r.typeName.toLowerCase()}? The days go back into the balance and they are told.`, { title: "Cancel this leave?", confirmLabel: "Cancel leave", cancelLabel: "Keep it", danger: true }).then((ok) => ok && cancel.mutate(r.id))}>
                    Cancel leave
                  </Button>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
      {recording && <RecordLeave data={data} employeeId={employeeId} name={name} onClose={() => setRecording(false)} />}
      {adjusting && <Adjust data={data} employeeId={employeeId} name={name} year={year} onClose={() => setAdjusting(false)} />}
    </Card>
  );
}

function Adjust({ data, employeeId, name, year, onClose }: { data: Data; employeeId: string; name: string; year: number; onClose: () => void }) {
  const tracked = data.types.filter((t) => t.tracked);
  const form = useForm({ resolver: zodResolver(LeaveAdjustment), defaultValues: { typeId: tracked[0]?.id ?? "", year, days: 1, note: "" } });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: LeaveAdjustment) => api("POST /api/hr/people/:id/leave/adjust", { params: { id: employeeId }, body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Adjust a balance" description={`${name}. The adjustment is a ledger entry with your name and reason; nothing is overwritten.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Leave" htmlFor="a-type">
          <Select id="a-type" {...form.register("typeId")}>
            {tracked.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Year" htmlFor="a-year" error={e.year?.message}>
          <Input id="a-year" type="number" {...form.register("year")} />
        </Field>
        <Field label="Days" htmlFor="a-days" error={e.days?.message} hint="A minus takes days away, e.g. -2">
          <Input id="a-days" type="number" step="0.5" {...form.register("days")} />
        </Field>
        <Field label="Reason" htmlFor="a-note" error={e.note?.message}>
          <Input id="a-note" {...form.register("note")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Add the adjustment
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** HR records leave: for staff without a sign-in, or leave already taken. It is filed as approved. */
function RecordLeave({ data, employeeId, name, onClose }: { data: Data; employeeId: string; name: string; onClose: () => void }) {
  const offered = data.types.filter((t) => t.active);
  const [v, setV] = useState({ typeId: offered[0]?.id ?? "", startsOn: "", endsOn: "", startHalf: false, endHalf: false, note: "" });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/people/:id/leave", { params: { id: employeeId }, body: { ...v, endsOn: v.endsOn || v.startsOn } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record leave" description={`${name}. For staff without a Centra sign-in, or leave already taken. It is filed as approved and comes off the balance; they are told if they have a sign-in.`}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Leave" htmlFor="r-type" className="sm:col-span-2">
          <Select id="r-type" value={v.typeId} onChange={(e) => setV({ ...v, typeId: e.target.value })}>
            {offered.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="First day" htmlFor="r-start">
          <Input id="r-start" type="date" value={v.startsOn} onChange={(e) => setV({ ...v, startsOn: e.target.value })} />
        </Field>
        <Field label="Last day" htmlFor="r-end" hint="Leave blank for one day">
          <Input id="r-end" type="date" value={v.endsOn} onChange={(e) => setV({ ...v, endsOn: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.startHalf} onChange={(e) => setV({ ...v, startHalf: e.target.checked })} /> First day is a half day
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.endHalf} onChange={(e) => setV({ ...v, endHalf: e.target.checked })} /> Last day is a half day
        </label>
        <Field label="Note (optional)" htmlFor="r-note" className="sm:col-span-2">
          <Input id="r-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !v.typeId || !v.startsOn}>
            Record it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import type { LeaveType } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { BalanceTiles, RequestRow } from "@/components/hr/LeaveParts";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, daysText, today, useMyLeave } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/")({ component: MyLeave });

/** The signed-in person's leave: balances, asking for leave, and their requests. */
function MyLeave() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [asking, setAsking] = useState(false);
  const { data, isLoading, error } = useMyLeave(year);
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: "withdraw" | "cancel" }) => (what === "withdraw" ? api("POST /api/hr/leave/requests/:id/withdraw", { params: { id } }) : api("POST /api/hr/leave/requests/:id/cancel", { params: { id } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "leave"] }),
  });
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">My leave</h1>
          <p className="mt-1 text-sm text-muted">Your balances come from the leave ledger: entitlement, carry-over and adjustments, less the leave you take.</p>
        </div>
        <div className="cx-actions">
          {data?.employeeId && (
            <Button onClick={() => setAsking(true)}>
              <Plus className="h-4 w-4" /> Ask for leave
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && !data.employeeId && <p className="mt-6 text-sm text-muted">HR has not added your staff record yet, so there is no leave to show.</p>}
      {data?.employeeId && (
        <>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Balances</CardTitle>
              <div className="flex items-center gap-1">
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
            </CardBody>
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>My requests</CardTitle>
              <Link to="/hr/leave/calendar" className="text-sm text-accent hover:underline">
                Leave calendar
              </Link>
            </CardHeader>
            {act.error && <p className="px-5 pb-2 text-sm text-danger">{act.error.message}</p>}
            {data.requests.length === 0 && <p className="px-5 pb-4 text-sm text-muted">You haven't asked for leave yet.</p>}
            <ul>
              {data.requests.map((r) => (
                <RequestRow
                  key={r.id}
                  request={r}
                  actions={
                    <>
                      {r.can.withdraw && (
                        <Button variant="secondary" size="sm" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, what: "withdraw" })}>
                          Withdraw
                        </Button>
                      )}
                      {r.can.cancel && (
                        <Button variant="secondary" size="sm" disabled={act.isPending} onClick={() => confirm(`Cancel this ${r.typeName.toLowerCase()}? The days go back into your balance.`) && act.mutate({ id: r.id, what: "cancel" })}>
                          Cancel leave
                        </Button>
                      )}
                    </>
                  }
                />
              ))}
            </ul>
          </Card>
          {asking && <AskLeave types={data.types} onClose={() => setAsking(false)} />}
        </>
      )}
    </div>
  );
}

function AskLeave({ types, onClose }: { types: LeaveType[]; onClose: () => void }) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? "annual");
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState(today());
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [note, setNote] = useState("");
  const [covering, setCovering] = useState("");
  const qc = useQueryClient();
  const ready = /^\d{4}-\d{2}-\d{2}$/.test(startsOn) && /^\d{4}-\d{2}-\d{2}$/.test(endsOn) && endsOn >= startsOn;
  const quote = useQuery({
    queryKey: ["hr", "leave", "quote", typeId, startsOn, endsOn, startHalf, endHalf],
    queryFn: () => api("POST /api/hr/leave/quote", { body: { typeId, startsOn, endsOn, startHalf, endHalf } }),
    enabled: ready,
  });
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/leave/requests", { body: { typeId, startsOn, endsOn, startHalf, endHalf, note, covering } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      onClose();
    },
  });
  const type = types.find((t) => t.id === typeId);
  const q = quote.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Ask for leave" description="Centra counts working days, leaving out weekends and public holidays, and shows who will decide before you send it.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="Kind of leave" htmlFor="l-type" className="sm:col-span-2" hint={type ? [type.paid ? "Paid" : "Unpaid", type.tracked ? "taken from your balance" : type.days ? `at most ${type.days} days at a time` : "", type.countsWeekends ? "counts every calendar day" : "", type.needsDocument ? "HR will need a document" : ""].filter(Boolean).join(" · ") : undefined}>
          <Select id="l-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="First day" htmlFor="l-start">
          <Input
            id="l-start"
            type="date"
            value={startsOn}
            onChange={(e) => {
              setStartsOn(e.target.value);
              if (e.target.value > endsOn) setEndsOn(e.target.value);
            }}
          />
        </Field>
        <Field label="Last day" htmlFor="l-end">
          <Input id="l-end" type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={startHalf} onChange={(e) => setStartHalf(e.target.checked)} /> Start at midday
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={endHalf} onChange={(e) => setEndHalf(e.target.checked)} /> Finish at midday
        </label>
        <Field label="Note for your approvers" htmlFor="l-note" className="sm:col-span-2" hint="A handover note, or the reason">
          <Input id="l-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="Who covers for you" htmlFor="l-cover" className="sm:col-span-2">
          <Input id="l-cover" value={covering} onChange={(e) => setCovering(e.target.value)} />
        </Field>

        <div className="rounded-lg border border-border bg-surface-2 p-4 text-sm sm:col-span-2" aria-live="polite">
          {!ready && <p className="text-muted">Choose the dates.</p>}
          {ready && quote.isLoading && <p className="text-muted">Working it out…</p>}
          {quote.error && <p className="text-danger">{quote.error.message}</p>}
          {q && (
            <>
              <p className="font-medium">
                {daysText(q.days)}
                {q.balance && ` · ${q.balance.available} available, ${Math.round((q.balance.available - q.days) * 100) / 100} left after this`}
              </p>
              {q.holidays.length > 0 && <p className="mt-1 text-xs text-muted">Not counted: {q.holidays.map((h) => `${h.name} (${day(h.day)})`).join(", ")}</p>}
              {q.steps.length > 0 && (
                <p className="mt-2 text-xs text-muted">
                  {q.chainTitle}: {q.steps.map((s) => `${s.label} (${s.names.join(" or ") || "nobody yet"})`).join(" → ")}
                </p>
              )}
              {q.problems.map((p) => (
                <p key={p} role="alert" className="mt-2 text-danger">
                  {p}
                </p>
              ))}
            </>
          )}
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !q || q.problems.length > 0}>
            Send for approval
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

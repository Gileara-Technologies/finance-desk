import { useCreateIntent } from "@/lib/intent";
import type { LeaveRequest, LeaveType } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { BalanceTiles, RequestRow } from "@/components/hr/LeaveParts";
import { EmptyState, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import { day, daysText, today, useMyLeave } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/")({ component: MyLeave });

/** The signed-in person's leave: balances, asking for leave, and their requests. */
function MyLeave() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null);
  const { data, isLoading, error } = useMyLeave(year);
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: "withdraw" | "cancel" }) =>
      what === "withdraw"
        ? api("POST /api/hr/leave/requests/:id/withdraw", { params: { id } })
        : api("POST /api/hr/leave/requests/:id/cancel", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      setCancelling(null);
    },
  });

  useCreateIntent("/hr/leave", Boolean(data?.employeeId), () => setAsking(true));

  return (
    <PageShell>
      <PageHeader
        title="My leave"
        actions={
          <>
            <Link to="/hr/leave/calendar">
              <Button variant="secondary" size="sm">
                <CalendarDays className="h-3.5 w-3.5" /> Leave calendar
              </Button>
            </Link>
            {data?.employeeId && (
              <Button size="sm" onClick={() => setAsking(true)}>
                <Plus className="h-3.5 w-3.5" /> Ask for leave
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {isLoading && (
          <div className="space-y-6">
            <StatStripSkeleton cols={3} />
            <TableSkeleton rows={4} />
          </div>
        )}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && !data.employeeId && (
          <EmptyState
            title="No staff record yet"
            description="HR has not added your staff record yet, so there is no leave to show."
          />
        )}
        {data?.employeeId && (
          <>
            <FlatSection
              title="Balances"
              padded
              action={
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" aria-label="Year before" onClick={() => setYear(year - 1)}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="w-12 text-center text-sm font-medium tabular-nums">{year}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Year after"
                    onClick={() => setYear(year + 1)}
                    disabled={year > new Date().getFullYear()}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              }
            >
              <BalanceTiles balances={data.balances} />
            </FlatSection>

            <FlatSection
              title="My requests"
              badge={<Badge tone="neutral">{data.requests.length}</Badge>}
            >
              {act.error && !cancelling && <p className="py-2 text-sm text-danger">{act.error.message}</p>}
              {data.requests.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    compact
                    title="You haven't asked for leave yet."
                    action={
                      <Button size="sm" onClick={() => setAsking(true)}>
                        <Plus className="h-3.5 w-3.5" /> Ask for leave
                      </Button>
                    }
                  />
                </div>
              ) : (
                <ul>
                  {data.requests.map((r) => (
                    <RequestRow
                      key={r.id}
                      request={r}
                      actions={
                        <>
                          {r.can.withdraw && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={act.isPending}
                              onClick={() => act.mutate({ id: r.id, what: "withdraw" })}
                            >
                              Withdraw
                            </Button>
                          )}
                          {r.can.cancel && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={act.isPending}
                              onClick={() => setCancelling(r)}
                            >
                              Cancel leave
                            </Button>
                          )}
                        </>
                      }
                    />
                  ))}
                </ul>
              )}
            </FlatSection>

            <AskLeave open={asking} types={data.types} onClose={() => setAsking(false)} />

            <Dialog
              open={Boolean(cancelling)}
              onOpenChange={(o) => !o && setCancelling(null)}
              title="Cancel leave"
              description={
                cancelling
                  ? `Cancel this ${cancelling.typeName.toLowerCase()} (${daysText(cancelling.days)})? The days go back into your balance.`
                  : undefined
              }
              size="sm"
              footer={
                <>
                  <Button variant="ghost" onClick={() => setCancelling(null)} disabled={act.isPending}>
                    Keep leave
                  </Button>
                  <Button
                    variant="danger"
                    loading={act.isPending}
                    onClick={() => cancelling && act.mutate({ id: cancelling.id, what: "cancel" })}
                  >
                    Cancel leave
                  </Button>
                </>
              }
            >
              {act.error && <p className="text-sm text-danger">{act.error.message}</p>}
              <p className="text-sm text-muted">
                Your approvers and team calendar will be updated immediately.
              </p>
            </Dialog>
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function AskLeave({ open, types, onClose }: { open: boolean; types: LeaveType[]; onClose: () => void }) {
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
    enabled: open && ready,
  });

  const save = useMutation({
    mutationFn: () =>
      api("POST /api/hr/leave/requests", {
        body: { typeId, startsOn, endsOn, startHalf, endHalf, note, covering },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "leave"] });
      setNote("");
      setCovering("");
      setStartHalf(false);
      setEndHalf(false);
      onClose();
    },
  });

  const type = types.find((t) => t.id === typeId);
  const q = quote.data;
  const canProceed = Boolean(ready && !quote.isLoading && q && q.problems.length === 0);

  const steps: StepModalStep[] = [
    {
      id: "type-dates",
      title: "Leave Type & Dates",
      subtitle: "Choose the kind of leave and dates. Centra checks your balance and excludes weekends and public holidays.",
      canNext: canProceed,
      validate: () => {
        if (!ready) return "Choose valid start and end dates.";
        if (quote.error) return quote.error.message;
        if (!q) return "Waiting for leave calculation to finish.";
        if (q.problems.length > 0) return q.problems[0];
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Kind of leave"
            htmlFor="l-type"
            className="sm:col-span-2"
            hint={
              type
                ? [
                    type.paid ? "Paid" : "Unpaid",
                    type.tracked ? "taken from your balance" : type.days ? `at most ${type.days} days at a time` : "",
                    type.countsWeekends ? "counts every calendar day" : "",
                    type.needsDocument ? "HR will need a document" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
          >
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

          <div className="rounded-lg border border-border bg-surface-2/60 p-3.5 text-sm sm:col-span-2" aria-live="polite">
            {!ready && <p className="text-muted">Choose the dates.</p>}
            {ready && quote.isLoading && <p className="text-muted">Working it out…</p>}
            {quote.error && <p className="text-danger">{quote.error.message}</p>}
            {q && (
              <>
                <p className="font-medium tabular-nums">
                  {daysText(q.days)}
                  {q.balance &&
                    ` · ${q.balance.available} available, ${Math.round((q.balance.available - q.days) * 100) / 100} left after this`}
                </p>
                {q.holidays.length > 0 && (
                  <p className="mt-1 text-xs text-muted">
                    Not counted: {q.holidays.map((h) => `${h.name} (${day(h.day)})`).join(", ")}
                  </p>
                )}
                {q.steps.length > 0 && (
                  <p className="mt-1.5 text-xs text-muted">
                    {q.chainTitle}: {q.steps.map((s) => `${s.label} (${s.names.join(" or ") || "nobody yet"})`).join(" → ")}
                  </p>
                )}
                {q.problems.map((p) => (
                  <p key={p} role="alert" className="mt-2 text-xs font-medium text-danger">
                    {p}
                  </p>
                ))}
              </>
            )}
          </div>
        </div>
      ),
    },
    {
      id: "handover",
      title: "Handover & Submit",
      subtitle: "Add a handover note and cover details for your approvers before sending.",
      canNext: canProceed && !save.isPending,
      content: (
        <div className="space-y-4">
          {q && (
            <div className="rounded-lg border border-border bg-surface-2/50 px-3.5 py-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-text">
                <span>
                  {type?.name ?? typeId} · {daysText(q.days)}
                </span>
                <span className="tabular-nums text-muted">
                  {startsOn === endsOn ? day(startsOn) : `${day(startsOn)} – ${day(endsOn)}`}
                </span>
              </div>
              {q.balance && (
                <p className="mt-1 tabular-nums text-muted">
                  Balance: {q.balance.available} available → {Math.round((q.balance.available - q.days) * 100) / 100} left after this
                </p>
              )}
              {q.steps.length > 0 && (
                <p className="mt-1 text-muted">
                  {q.chainTitle}: {q.steps.map((s) => `${s.label} (${s.names.join(" or ") || "nobody yet"})`).join(" → ")}
                </p>
              )}
            </div>
          )}

          <Field label="Note for your approvers" htmlFor="l-note" hint="A handover note, or the reason">
            <Textarea id="l-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          <Field label="Who covers for you" htmlFor="l-cover">
            <Input id="l-cover" value={covering} onChange={(e) => setCovering(e.target.value)} placeholder="Colleague name or team" />
          </Field>

          {save.error && (
            <p role="alert" className="text-sm text-danger">
              {save.error.message}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Ask for leave"
      description="Centra counts working days, leaving out weekends and public holidays, and shows who will decide before you send it."
      size="md"
      steps={steps}
      finishLabel="Send for approval"
      loading={save.isPending}
      onFinish={async () => {
        try {
          await save.mutateAsync();
        } catch {
          // Error is surfaced inline via save.error
        }
      }}
    />
  );
}

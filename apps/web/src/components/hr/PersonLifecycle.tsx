import { ASSET_STATUS_LABEL, EXIT_REASON_LABEL, ExitReason, IssueAsset, SettleAsset, StartExit, type AssetAssignment, type Checklist, type PersonLifecycle as Data } from "@finance-desk/contracts";
import { askConfirm } from "@/lib/confirm";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, DoorOpen, LogIn, PackagePlus, Undo2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, today, useLifecycle } from "@/lib/hr";
import { ChecklistStatus, checklistTitle, NoteDialog, TaskRow } from "./ChecklistParts";

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: ["hr", "life"] });
  qc.invalidateQueries({ queryKey: ["hr", "person"] });
  qc.invalidateQueries({ queryKey: ["hr", "me"] });
};

/** Onboarding and exit checklists, and the equipment the person holds, on their record. */
export function PersonLifecycle({ employeeId, name }: { employeeId: string; name: string }) {
  const { data, error } = useLifecycle(employeeId);
  const [exiting, setExiting] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const qc = useQueryClient();
  const onboard = useMutation({ mutationFn: () => api("POST /api/hr/people/:id/onboarding", { params: { id: employeeId }, body: {} }), onSuccess: () => refresh(qc) });
  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;
  if (!data) return null;
  const open = data.checklists.filter((c) => c.status === "open");
  const closed = data.checklists.filter((c) => c.status !== "open");
  return (
    <>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Onboarding and exit</CardTitle>
          <div className="flex gap-2">
            {data.can.startOnboarding && (
              <Button variant="secondary" size="sm" disabled={onboard.isPending} onClick={() => void askConfirm(`Start onboarding for ${name}? Everyone with a step is told.`, { title: "Start onboarding?", confirmLabel: "Start onboarding" }).then((ok) => ok && onboard.mutate())}>
                <LogIn className="h-4 w-4" /> Start onboarding
              </Button>
            )}
            {data.can.startExit && (
              <Button variant="secondary" size="sm" onClick={() => setExiting(true)}>
                <DoorOpen className="h-4 w-4" /> Start an exit
              </Button>
            )}
          </div>
        </CardHeader>
        {onboard.error && <p className="px-5 pb-2 text-sm text-danger">{onboard.error.message}</p>}
        {data.checklists.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No onboarding or exit yet.</p>}
        {open.map((c) => (
          <ChecklistBlock key={c.id} c={c} reports={data.reports} startOpen />
        ))}
        {closed.map((c) => (
          <ChecklistBlock key={c.id} c={c} reports={0} />
        ))}
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Equipment and items held</CardTitle>
          {data.can.issue && (
            <Button variant="secondary" size="sm" onClick={() => setIssuing(true)}>
              <PackagePlus className="h-4 w-4" /> Issue an item
            </Button>
          )}
        </CardHeader>
        {data.assets.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Nothing issued.</p>}
        <ul>
          {data.assets.map((a) => (
            <AssetRow key={a.id} a={a} />
          ))}
        </ul>
      </Card>

      {exiting && <ExitDialog employeeId={employeeId} name={name} reports={data.reports} onClose={() => setExiting(false)} />}
      {issuing && <IssueDialog data={data} employeeId={employeeId} name={name} onClose={() => setIssuing(false)} />}
    </>
  );
}

function ChecklistBlock({ c, reports, startOpen = false }: { c: Checklist; reports: number; startOpen?: boolean }) {
  const [shown, setShown] = useState(startOpen);
  const [closing, setClosing] = useState<"complete" | "cancel" | null>(null);
  const qc = useQueryClient();
  const close = useMutation({
    mutationFn: ({ what, note }: { what: "complete" | "cancel"; note: string }) => (what === "complete" ? api("POST /api/hr/checklists/:id/complete", { params: { id: c.id }, body: { note } }) : api("POST /api/hr/checklists/:id/cancel", { params: { id: c.id }, body: { note } })),
    onSuccess: () => {
      refresh(qc);
      setClosing(null);
    },
  });
  return (
    <div className="border-t border-border">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <button type="button" className="flex items-center gap-2 text-left text-sm font-medium" onClick={() => setShown(!shown)} aria-expanded={shown}>
          {shown ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {checklistTitle(c)}
          <ChecklistStatus c={c} />
        </button>
        <div className="flex gap-2">
          {c.can.cancel && (
            <Button variant="ghost" size="sm" onClick={() => setClosing("cancel")}>
              Cancel it
            </Button>
          )}
          {c.status === "open" && c.can.cancel && (
            <Button size="sm" disabled={!c.can.complete || close.isPending} title={c.blockers.join("; ")} onClick={() => setClosing("complete")}>
              Complete {c.kind === "exit" ? "the exit" : "onboarding"}
            </Button>
          )}
        </div>
      </div>
      {shown && (
        <>
          {c.note && <p className="px-5 pb-2 text-sm text-muted">“{c.note}”</p>}
          {c.status === "open" && c.kind === "exit" && reports > 0 && (
            <p className="mx-5 mb-2 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
              {reports} {reports === 1 ? "person reports" : "people report"} to them. Give {reports === 1 ? "that person" : "them"} a new line manager in Organisation; completing the exit ends the line.
            </p>
          )}
          {c.status === "open" && c.blockers.length > 0 && c.can.cancel && <p className="px-5 pb-2 text-xs text-muted">To complete it: {c.blockers.join("; ")}.</p>}
          {c.status !== "open" && (
            <p className="px-5 pb-2 text-xs text-muted">
              {c.status === "completed" ? "Completed" : "Cancelled"} by {c.closedBy}, {day(c.closedAt)}
              {c.closeNote && `: “${c.closeNote}”`}
            </p>
          )}
          <ul className="border-t border-border">
            {c.tasks.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </ul>
        </>
      )}
      {closing === "cancel" && <NoteDialog title={`Cancel the ${c.kind}`} label={c.kind === "exit" ? "Why, for example the resignation was withdrawn" : "Why"} action="Cancel it" danger busy={close.isPending} error={close.error?.message} onClose={() => setClosing(null)} onSave={(note) => close.mutate({ what: "cancel", note })} />}
      {closing === "complete" && (
        <Dialog open onOpenChange={(o) => !o && setClosing(null)} title={c.kind === "exit" ? `Complete ${c.employeeName}'s exit` : `Complete ${c.employeeName}'s onboarding`} description={c.kind === "exit" ? `They are recorded as having left on ${day(c.anchorOn)}. Their record stays, read-only.` : "Every step is done or waived."}>
          {c.onComplete.length > 0 && (
            <ul className="mb-4 list-disc space-y-1 pl-5 text-sm">
              {c.onComplete.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setClosing(null)}>
              Not yet
            </Button>
            <Button disabled={close.isPending} onClick={() => close.mutate({ what: "complete", note: "" })}>
              Complete it
            </Button>
          </div>
          {close.error && <p className="mt-3 text-sm text-danger">{close.error.message}</p>}
        </Dialog>
      )}
    </div>
  );
}

function ExitDialog({ employeeId, name, reports, onClose }: { employeeId: string; name: string; reports: number; onClose: () => void }) {
  const qc = useQueryClient();
  const form = useForm({ resolver: zodResolver(StartExit), defaultValues: { leavingOn: today(), reason: "resignation" as ExitReason, note: "" } });
  const save = useMutation({
    mutationFn: (body: StartExit) => api("POST /api/hr/people/:id/exit", { params: { id: employeeId }, body }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Start ${name}'s exit`} description="The exit steps are set up from the leaving date and everyone with a step is told. They are marked as left only when HR completes the exit.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Last day" htmlFor="x-date" error={e.leavingOn?.message}>
          <Input id="x-date" type="date" {...form.register("leavingOn")} />
        </Field>
        <Field label="Reason" htmlFor="x-reason">
          <Select id="x-reason" {...form.register("reason")}>
            {ExitReason.options.map((r) => (
              <option key={r} value={r}>
                {EXIT_REASON_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note" htmlFor="x-note" className="sm:col-span-2" hint="Seen by HR, the person and their manager">
          <Input id="x-note" {...form.register("note")} />
        </Field>
        {reports > 0 && <p className="text-sm text-warn sm:col-span-2">{reports === 1 ? "One person reports" : `${reports} people report`} to them, and will need a new line manager.</p>}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Start the exit
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function AssetRow({ a }: { a: AssetAssignment }) {
  const [settling, setSettling] = useState(false);
  const tone = a.status === "held" ? (a.overdue ? "warn" : "neutral") : a.status === "returned" ? "ok" : "danger";
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{a.item}</span>
          {a.serial && <span className="font-mono text-xs text-muted">{a.serial}</span>}
          <Badge tone={tone}>{a.overdue ? "Overdue" : ASSET_STATUS_LABEL[a.status]}</Badge>
          {a.fixedAssetId && <span className="text-xs text-muted">in the asset register</span>}
        </p>
        <p className="text-xs text-muted">
          Issued {day(a.issuedOn)}
          {a.conditionOut && ` (${a.conditionOut})`}
          {a.expectedReturnOn && a.status === "held" && ` · due back ${day(a.expectedReturnOn)}`}
          {a.settledOn && ` · ${ASSET_STATUS_LABEL[a.status].toLowerCase()} ${day(a.settledOn)}`}
          {a.conditionIn && ` (${a.conditionIn})`}
        </p>
        {a.settleNote && <p className="text-xs">“{a.settleNote}”</p>}
      </div>
      {a.can.settle && (
        <Button variant="secondary" size="sm" onClick={() => setSettling(true)}>
          <Undo2 className="h-4 w-4" /> Record its return
        </Button>
      )}
      {settling && <SettleDialog a={a} onClose={() => setSettling(false)} />}
    </li>
  );
}

function IssueDialog({ data, employeeId, name, onClose }: { data: Data; employeeId: string; name: string; onClose: () => void }) {
  const qc = useQueryClient();
  const form = useForm({ resolver: zodResolver(IssueAsset), defaultValues: { fixedAssetId: "", item: "", serial: "", issuedOn: today(), conditionOut: "", expectedReturnOn: "" } });
  const save = useMutation({
    mutationFn: (body: IssueAsset) => api("POST /api/hr/people/:id/assets", { params: { id: employeeId }, body }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const fromRegister = Boolean(form.watch("fixedAssetId"));
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Issue an item to ${name}`} description="Choose equipment from Finance's asset register, or describe an item that isn't on it, such as a key or an ID card.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="From the asset register" htmlFor="i-asset" className="sm:col-span-2" hint={data.freeAssets.length ? undefined : "Nothing in the register is free to issue"}>
          <Select id="i-asset" {...form.register("fixedAssetId")}>
            <option value="">Not on the register</option>
            {data.freeAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.serial ? ` (${a.serial})` : ""} · {a.entityName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={fromRegister ? "Description (optional)" : "Item"} htmlFor="i-item" error={e.item?.message}>
          <Input id="i-item" {...form.register("item")} />
        </Field>
        <Field label="Serial or tag" htmlFor="i-serial">
          <Input id="i-serial" {...form.register("serial")} />
        </Field>
        <Field label="Issued on" htmlFor="i-on" error={e.issuedOn?.message}>
          <Input id="i-on" type="date" {...form.register("issuedOn")} />
        </Field>
        <Field label="Due back (optional)" htmlFor="i-back" hint="For loans; leave empty for kit they keep while employed">
          <Input id="i-back" type="date" {...form.register("expectedReturnOn")} />
        </Field>
        <Field label="Condition" htmlFor="i-cond" className="sm:col-span-2">
          <Input id="i-cond" placeholder="New, good, scratched lid…" {...form.register("conditionOut")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Issue it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function SettleDialog({ a, onClose }: { a: AssetAssignment; onClose: () => void }) {
  const qc = useQueryClient();
  const form = useForm({ resolver: zodResolver(SettleAsset), defaultValues: { status: "returned" as const, on: today(), conditionIn: "", note: "" } });
  const save = useMutation({
    mutationFn: (body: SettleAsset) => api("POST /api/hr/assets/:id/settle", { params: { id: a.id }, body }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const status = form.watch("status");
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${a.item}: what happened to it`} description={status === "returned" ? "Once returned, an asset from the register is free to issue again." : "Finance writes it off in the asset register; this records it on the person's record."}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Outcome" htmlFor="s-status">
          <Select id="s-status" {...form.register("status")}>
            <option value="returned">Returned</option>
            <option value="lost">Lost</option>
            <option value="written_off">Written off</option>
          </Select>
        </Field>
        <Field label="On" htmlFor="s-on" error={e.on?.message}>
          <Input id="s-on" type="date" {...form.register("on")} />
        </Field>
        {status === "returned" && (
          <Field label="Condition" htmlFor="s-cond" className="sm:col-span-2">
            <Input id="s-cond" {...form.register("conditionIn")} />
          </Field>
        )}
        <Field label={status === "returned" ? "Note (optional)" : "What happened"} htmlFor="s-note" className="sm:col-span-2" error={e.note?.message}>
          <Input id="s-note" {...form.register("note")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Record it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import { CHECKLIST_KIND_LABEL, EXIT_REASON_LABEL, TASK_STATUS_LABEL, type Checklist, type ChecklistTask, type ExitReason, type TaskStatus } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, CircleDashed, CircleDot, MinusCircle, UserRoundPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day } from "@/lib/hr";

const ICON: Record<TaskStatus, ReactNode> = {
  not_started: <CircleDashed className="h-4 w-4 text-muted" />,
  in_progress: <CircleDot className="h-4 w-4 text-accent" />,
  completed: <Check className="h-4 w-4 text-success" />,
  blocked: <Ban className="h-4 w-4 text-danger" />,
  waived: <MinusCircle className="h-4 w-4 text-muted" />,
};

/** "Their line manager" → "their line manager"; office titles keep their capitals. */
export const lower = (label: string) => label.replace(/^(The|Their)/, (m) => m.toLowerCase());

const invalidate = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: ["hr", "life"] });

export function ChecklistStatus({ c }: { c: Pick<Checklist, "status" | "progress"> }) {
  if (c.status === "completed") return <Badge tone="ok">Completed</Badge>;
  if (c.status === "cancelled") return <Badge>Cancelled</Badge>;
  return (
    <Badge tone={c.progress.overdue ? "warn" : "neutral"}>
      {c.progress.done} of {c.progress.total} done{c.progress.overdue ? ` · ${c.progress.overdue} overdue` : ""}
    </Badge>
  );
}

/** "Onboarding from 3 Dec 2026" or "Exit on 31 Jan 2027 · Resignation" */
export function checklistTitle(c: Pick<Checklist, "kind" | "anchorOn" | "reason">) {
  return c.kind === "exit" ? `Exit on ${day(c.anchorOn)}${c.reason ? ` · ${EXIT_REASON_LABEL[c.reason as ExitReason] ?? c.reason}` : ""}` : `${CHECKLIST_KIND_LABEL[c.kind]} from ${day(c.anchorOn)}`;
}

/** One step: who does it, when it is due, and the controls the viewer may use. */
export function TaskRow({ task, who }: { task: ChecklistTask; who?: ReactNode }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<TaskStatus | null>(null);
  const [handing, setHanding] = useState(false);
  const save = useMutation({
    mutationFn: (v: { status: TaskStatus; note?: string }) => api("PUT /api/hr/tasks/:id", { params: { id: task.id }, body: { status: v.status, note: v.note ?? task.note } }),
    onSuccess: () => {
      invalidate(qc);
      setAsking(null);
    },
  });
  const choose = (s: TaskStatus) => (s === "blocked" || s === "waived" ? setAsking(s) : save.mutate({ status: s, note: s === "completed" || s === "in_progress" ? task.note : "" }));
  const options = (Object.keys(TASK_STATUS_LABEL) as TaskStatus[]).filter((s) => s !== "waived" || task.can.waive || task.status === "waived");
  const people = task.actors.length ? task.actors.join(" or ") : "nobody yet";
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
      <div className="flex min-w-0 gap-3 text-sm">
        <span className="mt-0.5">{ICON[task.status]}</span>
        <div className="min-w-0">
          {who && <p className="mb-0.5">{who}</p>}
          <p className={task.status === "waived" ? "text-muted line-through" : "font-medium"}>{task.title}</p>
          {task.detail && <p className="text-xs text-muted">{task.detail}</p>}
          <p className="mt-0.5 text-xs text-muted">
            {task.assignee ? `Handed to ${people}` : task.hrStandsIn ? `HR (${people}), standing in for ${lower(task.ownerLabel)}` : `${task.ownerLabel}: ${people}`}
            {" · "}
            <span className={task.overdue ? "font-medium text-danger" : ""}>
              {task.overdue ? "overdue, " : ""}due {day(task.dueOn)}
            </span>
          </p>
          {task.note && <p className="mt-0.5 text-xs">“{task.note}”</p>}
          {task.status === "completed" && task.doneBy && (
            <p className="text-xs text-muted">
              Done by {task.doneBy}, {day(task.doneAt)}
            </p>
          )}
          {save.error && <p className="text-xs text-danger">{save.error.message}</p>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {task.can.assign && (
          <Button variant="ghost" size="icon" aria-label="Hand this step to someone" title="Hand this step to someone" onClick={() => setHanding(true)}>
            <UserRoundPlus className="h-4 w-4" />
          </Button>
        )}
        {task.can.update && task.status !== "completed" && (
          <Button size="sm" variant="secondary" disabled={save.isPending} onClick={() => choose("completed")}>
            <Check className="h-4 w-4" /> Done
          </Button>
        )}
        {task.can.update && (
          <Select aria-label={`Status of ${task.title}`} className="h-8 w-36 text-xs" value={task.status} disabled={save.isPending} onChange={(e) => choose(e.target.value as TaskStatus)}>
            {options.map((s) => (
              <option key={s} value={s}>
                {TASK_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        )}
      </div>
      {asking && <NoteDialog title={asking === "waived" ? "Waive this step" : "Mark as blocked"} label={asking === "waived" ? "Why it isn't needed" : "What is holding it up"} busy={save.isPending} error={save.error?.message} onClose={() => setAsking(null)} onSave={(note) => save.mutate({ status: asking, note })} />}
      {handing && <HandDialog task={task} onClose={() => setHanding(false)} />}
    </li>
  );
}

export function NoteDialog({ title, label, busy, error, danger, action, onClose, onSave }: { title: string; label: string; busy: boolean; error?: string; danger?: boolean; action?: string; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(note.trim());
        }}
      >
        <Field label={label} htmlFor="note-text">
          <Input id="note-text" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy || !note.trim()}>
            {action ?? "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function HandDialog({ task, onClose }: { task: ChecklistTask; onClose: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(task.assignee ?? "");
  const save = useMutation({
    mutationFn: (e: string) => api("POST /api/hr/tasks/:id/assign", { params: { id: task.id }, body: { email: e } }),
    onSuccess: () => {
      invalidate(qc);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Hand this step to someone" description={`${task.title}. They are told, and it shows in their tasks.`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(email.trim());
        }}
      >
        <Field label="Their Centra sign-in" htmlFor="hand-email" hint={`Leave it empty to give it back to ${lower(task.ownerLabel)}`}>
          <Input id="hand-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {email.trim() ? "Hand it over" : "Give it back"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

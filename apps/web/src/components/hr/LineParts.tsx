// Shared pieces of the Reporting lines (HR) and My team (managers) pages.
import { LINE_LABEL, LINE_REQUEST_STATUS_LABEL, type ActingManager, type LineKind, type LinePerson, type LineRequest } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, today } from "@/lib/hr";
import { ManagerName } from "./EmployeeView";

export type Choice = { id: string; name: string; jobTitle: string; hasSignIn: boolean };

/** After any change to lines: every lines view, the team page and the records it touches. */
export function useLinesSaved() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["hr", "lines"] });
    qc.invalidateQueries({ queryKey: ["hr", "person"] });
    qc.invalidateQueries({ queryKey: ["hr", "me"] });
  };
}

/** One person's managers, as a line of text. */
export function Managers({ p }: { p: LinePerson }) {
  return (
    <span className="text-sm">
      {p.lineManager ? (
        <>
          <span className="text-muted">Reports to </span>
          <ManagerName m={p.lineManager} />
        </>
      ) : (
        <span className="text-warn">No line manager</span>
      )}
      {p.functional.map((m) => (
        <span key={`${m.employeeId}-${m.functionName}`} className="text-muted">
          {" "}
          · {m.functionName || "Functional"}: {m.name}
        </span>
      ))}
    </span>
  );
}

export function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link to="/hr/people/$id" params={{ id }} className="font-medium hover:underline">
      {name}
    </Link>
  );
}

/**
 * Set a line (HR) or ask HR to change one (a manager). The same form: the person, which line, the
 * new manager, the date and the reason.
 */
export function LineDialog({ person, choices, mode, onClose }: { person: LinePerson | null; choices: Choice[]; mode: "set" | "ask"; onClose: () => void }) {
  const [line, setLine] = useState<LineKind>("operational");
  const [managerEmployeeId, setManager] = useState("");
  const [functionName, setFunction] = useState("");
  const [startsOn, setStarts] = useState(today());
  const [reason, setReason] = useState("");
  const saved = useLinesSaved();
  const close = () => {
    setLine("operational");
    setManager("");
    setFunction("");
    setStarts(today());
    setReason("");
    save.reset();
    onClose();
  };
  const save = useMutation({
    mutationFn: async (): Promise<unknown> => {
      const body = { employeeId: person!.id, line, managerEmployeeId, functionName, startsOn, reason };
      return mode === "set" ? api("POST /api/hr/lines", { body }) : api("POST /api/hr/line-requests", { body });
    },
    onSuccess: () => {
      saved();
      close();
    },
  });
  const options = choices.filter((c) => c.id !== person?.id);
  return (
    <Dialog
      open={!!person}
      onOpenChange={(o) => !o && close()}
      title={mode === "set" ? `Change ${person?.name ?? ""}'s manager` : `Ask HR to change ${person?.name ?? ""}'s manager`}
      description={mode === "set" ? "The current line ends the day the new one starts. The person and both managers are told." : "HR approves or declines it. You are told either way."}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Line" htmlFor="line-kind">
            <Select id="line-kind" value={line} onChange={(e) => setLine(e.target.value as LineKind)}>
              <option value="operational">{LINE_LABEL.operational}</option>
              <option value="functional">{LINE_LABEL.functional}</option>
            </Select>
          </Field>
          <Field label="New manager" htmlFor="line-manager">
            <Select id="line-manager" required value={managerEmployeeId} onChange={(e) => setManager(e.target.value)}>
              <option value="">Choose…</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.jobTitle ? `, ${c.jobTitle}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          {line === "functional" && (
            <Field label="Function" htmlFor="line-function" hint="For example: Finance, Projects. One functional manager per function." className="sm:col-span-2">
              <Input id="line-function" value={functionName} onChange={(e) => setFunction(e.target.value)} />
            </Field>
          )}
          <Field label="From" htmlFor="line-from">
            <Input id="line-from" type="date" required value={startsOn} onChange={(e) => setStarts(e.target.value)} />
          </Field>
          <Field label="Reason" htmlFor="line-reason" hint="For example: Moved to the IT team">
            <Input id="line-reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !managerEmployeeId || !reason.trim()}>
            {mode === "set" ? "Save" : "Send to HR"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Name someone to stand in for a manager. The manager is fixed (My team) or chosen (HR). */
export function ActingDialog({ open, managerId, choices, onClose }: { open: boolean; managerId?: string; choices: Choice[]; onClose: () => void }) {
  const [manager, setManager] = useState(managerId ?? "");
  const [acting, setActing] = useState("");
  const [startsOn, setStarts] = useState(today());
  const [lastDay, setLast] = useState(today());
  const [reason, setReason] = useState("");
  const saved = useLinesSaved();
  const close = () => {
    setActing("");
    setReason("");
    save.reset();
    onClose();
  };
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/acting", { body: { managerEmployeeId: managerId ?? manager, actingEmployeeId: acting, startsOn, lastDay, reason } }),
    onSuccess: () => {
      saved();
      close();
    },
  });
  const who = managerId ?? manager;
  const signedIn = choices.filter((c) => c.hasSignIn);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Name an acting manager" description="For the period, leave approvals and steps for the team go to them. Both need to use Centra.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {!managerId && (
            <Field label="Manager" htmlFor="acting-manager" className="sm:col-span-2">
              <Select id="acting-manager" required value={manager} onChange={(e) => setManager(e.target.value)}>
                <option value="">Choose…</option>
                {signedIn.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Stands in" htmlFor="acting-person" className="sm:col-span-2">
            <Select id="acting-person" required value={acting} onChange={(e) => setActing(e.target.value)}>
              <option value="">Choose…</option>
              {signedIn
                .filter((c) => c.id !== who)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.jobTitle ? `, ${c.jobTitle}` : ""}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="From" htmlFor="acting-from">
            <Input id="acting-from" type="date" required value={startsOn} onChange={(e) => setStarts(e.target.value)} />
          </Field>
          <Field label="Last day" htmlFor="acting-to">
            <Input id="acting-to" type="date" required min={startsOn} value={lastDay} onChange={(e) => setLast(e.target.value)} />
          </Field>
          <Field label="Reason" htmlFor="acting-reason" hint="For example: Annual leave" className="sm:col-span-2">
            <Input id="acting-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !who || !acting}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ActingList({ rows, empty }: { rows: ActingManager[]; empty: string }) {
  const saved = useLinesSaved();
  const end = useMutation({ mutationFn: (id: string) => api("POST /api/hr/acting/:id/end", { params: { id } }), onSuccess: saved });
  if (!rows.length) return <p className="px-5 py-4 text-sm text-muted">{empty}</p>;
  return (
    <ul>
      {end.error && <li className="px-5 pt-3 text-sm text-danger">{end.error.message}</li>}
      {rows.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
          <span>
            <strong>{a.acting.name}</strong> stands in for <strong>{a.manager.name}</strong>
            <span className="text-muted">
              {" "}
              · {day(a.startsOn)} to {day(a.lastDay)}
              {a.reason ? ` · ${a.reason}` : ""}
            </span>{" "}
            {a.current ? <Badge tone="ok">Now</Badge> : <Badge>Ahead</Badge>}
          </span>
          {a.canEnd && (
            <Button size="sm" variant="secondary" disabled={end.isPending} onClick={() => end.mutate(a.id)}>
              End
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

const tone = (s: LineRequest["status"]) => (s === "approved" ? "ok" : s === "declined" ? "danger" : s === "pending" ? "warn" : undefined);

/** Change requests: HR approves or declines; the person who asked can withdraw. */
export function RequestList({ rows, empty }: { rows: LineRequest[]; empty: string }) {
  const saved = useLinesSaved();
  const [declining, setDeclining] = useState<LineRequest | null>(null);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: ({ id, approve, note }: { id: string; approve: boolean; note?: string }) => api("POST /api/hr/line-requests/:id/decide", { params: { id }, body: { approve, note } }),
    onSuccess: () => {
      saved();
      setDeclining(null);
      setNote("");
    },
  });
  const withdraw = useMutation({ mutationFn: (id: string) => api("POST /api/hr/line-requests/:id/withdraw", { params: { id } }), onSuccess: saved });
  if (!rows.length) return <p className="px-5 py-4 text-sm text-muted">{empty}</p>;
  return (
    <>
      <ul>
        {(decide.error || withdraw.error) && !declining && <li className="px-5 pt-3 text-sm text-danger">{(decide.error ?? withdraw.error)?.message}</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
            <div className="min-w-0">
              <p>
                <Badge tone={tone(r.status)}>{LINE_REQUEST_STATUS_LABEL[r.status]}</Badge> <PersonLink id={r.employeeId} name={r.employeeName} />
                <span className="text-muted">
                  {" "}
                  → {r.managerName} as {r.line === "operational" ? "line manager" : `functional manager${r.functionName ? ` (${r.functionName})` : ""}`} from {day(r.startsOn)}
                </span>
              </p>
              <p className="mt-1 text-muted">
                “{r.reason}” · asked by {r.requestedByName} on {day(r.requestedAt)}
                {r.decisionNote ? ` · ${r.decisionNote}` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              {r.canWithdraw && (
                <Button size="sm" variant="secondary" disabled={withdraw.isPending} onClick={() => withdraw.mutate(r.id)}>
                  Withdraw
                </Button>
              )}
              {r.canDecide && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setDeclining(r)}>
                    <X className="h-4 w-4" /> Decline
                  </Button>
                  <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}>
                    <Check className="h-4 w-4" /> Approve
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Dialog open={!!declining} onOpenChange={(o) => !o && setDeclining(null)} title="Decline the change" description="The manager who asked sees your reason.">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (declining) decide.mutate({ id: declining.id, approve: false, note });
          }}
          className="grid gap-4"
        >
          <Field label="Reason" htmlFor="line-decline">
            <Input id="line-decline" required autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {decide.error && <p className="text-sm text-danger">{decide.error.message}</p>}
          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeclining(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={decide.isPending || !note.trim()}>
              Decline
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

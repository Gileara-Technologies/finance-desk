import { ACTION_OUTCOMES, CASE_KIND_LABEL, CASE_STATUS_LABEL, OUTCOME_LABEL, OutcomeKind, type CaseDetail } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Lock } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { day, useCase } from "@/lib/hr";
import { CASE_TONE } from "./index";

export const Route = createFileRoute("/_app/hr/cases/$id")({ component: CasePage });

function CasePage() {
  const { id } = Route.useParams();
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState("");
  const { data, error, isLoading } = useCase(id, reason);
  const needsReason = error instanceof ApiError && error.status === 400 && !reason;
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <Link to="/hr/cases" className="inline-flex items-center gap-1 text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Cases
      </Link>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {needsReason ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>This case is restricted</CardTitle>
          </CardHeader>
          <CardBody>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setReason(draft.trim());
              }}
              className="grid gap-4"
            >
              <p className="flex items-center gap-1.5 text-sm text-muted">
                <Lock className="h-3.5 w-3.5" /> You are not on this case. Say why you are opening it; your name, the time and the reason go in the access log.
              </p>
              <Field label="Reason" htmlFor="c-reason">
                <Input id="c-reason" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
              </Field>
              <div>
                <Button type="submit" disabled={!draft.trim()}>
                  Open the case
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : (
        error && <p className="mt-6 text-sm text-danger">{error.message}</p>
      )}
      {data && <CaseBody c={data} />}
    </div>
  );
}

function CaseBody({ c }: { c: CaseDetail }) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<"assign" | "decide" | null>(null);
  const [note, setNote] = useState("");
  const done = () => qc.invalidateQueries({ queryKey: ["hr", "cases"] });
  const addNote = useMutation({ mutationFn: () => api("POST /api/hr/cases/:id/notes", { params: { id: c.id }, body: { note } }), onSuccess: () => (setNote(""), done()) });
  const close = useMutation({ mutationFn: () => api("POST /api/hr/cases/:id/close", { params: { id: c.id } }), onSuccess: done });
  return (
    <>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-muted">{c.ref}</p>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {c.title}
            <Badge>{CASE_KIND_LABEL[c.kind]}</Badge>
            <Badge tone={CASE_TONE[c.status]}>{CASE_STATUS_LABEL[c.status]}</Badge>
            {c.logged && <Badge title="Your opening is in the access log">Logged</Badge>}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {c.entityName}
            {c.subjectName && (
              <>
                {" · about "}
                {c.subjectEmployeeId ? (
                  <Link to="/hr/people/$id" params={{ id: c.subjectEmployeeId }} className="hover:underline">
                    {c.subjectName}
                  </Link>
                ) : (
                  c.subjectName
                )}
              </>
            )}{" "}
            · raised by {c.raisedBy} on {day(c.createdAt)}
            {c.investigator && ` · investigator ${c.investigator}`}
          </p>
        </div>
        <div className="cx-actions cx-panel flex flex-wrap gap-2">
          {c.can.assign && (
            <Button variant="secondary" size="sm" onClick={() => setDialog("assign")}>
              {c.investigator ? "Change the investigator" : "Name an investigator"}
            </Button>
          )}
          {c.can.decide && (
            <Button size="sm" onClick={() => setDialog("decide")}>
              Record the outcome
            </Button>
          )}
          {c.can.close && (
            <Button variant="secondary" size="sm" disabled={close.isPending} onClick={() => close.mutate()}>
              Close the case
            </Button>
          )}
        </div>
      </div>
      {close.error && <p className="mt-3 text-sm text-danger">{close.error.message}</p>}
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>What was raised</CardTitle>
        </CardHeader>
        <CardBody>
          <p className="whitespace-pre-line text-sm">{c.summary}</p>
        </CardBody>
      </Card>
      {(c.outcomeKind || c.outcome) && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Outcome</CardTitle>
            {c.outcomeKind && <Badge tone={c.status === "awaiting_approval" ? "warn" : "ok"}>{OUTCOME_LABEL[c.outcomeKind]}</Badge>}
          </CardHeader>
          <CardBody>
            {c.status === "awaiting_approval" && (
              <p className="mb-2 text-sm text-warn">
                Waiting for the disciplinary chain. Follow it on{" "}
                <Link to="/hr/approvals" className="underline">
                  HR approvals
                </Link>
                .
              </p>
            )}
            <p className="whitespace-pre-line text-sm">{c.outcome}</p>
          </CardBody>
        </Card>
      )}
      {(c.can.note || c.notes.length > 0) && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Investigation notes</CardTitle>
            <span className="text-xs text-muted">Seen by the investigator and vault holders only</span>
          </CardHeader>
          {c.notes.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No notes yet.</p>}
          <ul>
            {c.notes.map((n) => (
              <li key={n.id} className="border-t border-border px-5 py-3 text-sm">
                <p className="text-xs text-muted">
                  {day(n.at)} · {n.by}
                </p>
                <p className="mt-1 whitespace-pre-line">{n.note}</p>
              </li>
            ))}
          </ul>
          {c.can.note && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addNote.mutate();
              }}
              className="grid gap-2 border-t border-border px-5 py-4"
            >
              <Textarea aria-label="New note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Interviews, evidence seen, next steps" />
              {addNote.error && <p className="text-sm text-danger">{addNote.error.message}</p>}
              <div>
                <Button type="submit" size="sm" disabled={!note.trim() || addNote.isPending}>
                  Add the note
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}
      {dialog === "assign" && <Assign c={c} onClose={() => setDialog(null)} />}
      {dialog === "decide" && <Decide c={c} onClose={() => setDialog(null)} />}
    </>
  );
}

function Assign({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const qc = useQueryClient();
  const save = useMutation({ mutationFn: () => api("POST /api/hr/cases/:id/investigator", { params: { id: c.id }, body: { email } }), onSuccess: () => (qc.invalidateQueries({ queryKey: ["hr", "cases"] }), onClose()) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Name an investigator" description="They see the case and its notes, and record the outcome. Not the person who raised it or the person it is about.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        <Field label="Their email" htmlFor="i-email">
          <Input id="i-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!email || save.isPending}>
            Name them
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Decide({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const kinds = OutcomeKind.options.filter((k) => c.kind === "disciplinary" || !ACTION_OUTCOMES.includes(k));
  const [kind, setKind] = useState(kinds[0]);
  const [outcome, setOutcome] = useState("");
  const qc = useQueryClient();
  const save = useMutation({ mutationFn: () => api("POST /api/hr/cases/:id/decide", { params: { id: c.id }, body: { outcomeKind: kind, outcome } }), onSuccess: () => (qc.invalidateQueries({ queryKey: ["hr"] }), onClose()) });
  const action = ACTION_OUTCOMES.includes(kind);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record the outcome" description={action ? "Disciplinary action goes through the disciplinary chain first; the outcome stands once it is approved, and the person is told then." : "The person who raised it is told the outcome."}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        <Field label="Outcome" htmlFor="d-kind">
          <Select id="d-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {OUTCOME_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Findings and decision" htmlFor="d-text">
          <Textarea id="d-text" rows={6} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!outcome.trim() || save.isPending}>
            {action ? "Send for approval" : "Record it"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

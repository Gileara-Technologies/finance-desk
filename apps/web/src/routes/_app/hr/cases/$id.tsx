import { ACTION_OUTCOMES, CASE_KIND_LABEL, CASE_STATUS_LABEL, OUTCOME_LABEL, OutcomeKind, type CaseDetail } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Lock, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { ActionMenu, type ActionMenuItem, EmptyState, FlatSection, InspectorRail, InspectorSection, PageBody, PageHeader, PageShell, SplitCanvas } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  const [dialog, setDialog] = useState<"assign" | "decide" | null>(null);
  const { data, error, isLoading } = useCase(id, reason);
  const needsReason = error instanceof ApiError && error.status === 400 && !reason;

  const qc = useQueryClient();
  const close = useMutation({
    mutationFn: () => api("POST /api/hr/cases/:id/close", { params: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "cases"] }),
  });

  const manageItems: ActionMenuItem[] = [];
  if (data?.can.assign) {
    manageItems.push({
      label: data.investigator ? "Change investigator" : "Name investigator",
      onSelect: () => setDialog("assign"),
    });
  }
  if (data?.can.close) {
    manageItems.push({
      label: "Close case",
      onSelect: () => close.mutate(),
    });
  }

  return (
    <PageShell>
      <PageHeader
        title={data ? data.title : "Case"}
        subtitle={
          data
            ? `${data.ref} · ${data.entityName} · raised by ${data.raisedBy} on ${day(data.createdAt)}`
            : undefined
        }
        badge={
          data ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <Badge>{CASE_KIND_LABEL[data.kind]}</Badge>
              <Badge tone={CASE_TONE[data.status]}>{CASE_STATUS_LABEL[data.status]}</Badge>
              {data.logged && <Badge title="Your opening is in the access log">Logged</Badge>}
            </span>
          ) : undefined
        }
        actions={
          <>
            <Link to="/hr/cases" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
              <ArrowLeft className="h-3.5 w-3.5" /> Cases
            </Link>
            {manageItems.length > 0 && <ActionMenu label="Manage" size="sm" items={manageItems} />}
            {data?.can.decide && (
              <Button size="sm" onClick={() => setDialog("decide")}>
                Record outcome
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<ShieldAlert />} title="Loading case…" />}
        {needsReason ? (
          <div className="max-w-xl">
            <FlatSection title="This case is restricted" icon={<Lock />} padded>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setReason(draft.trim());
                }}
                className="grid gap-4"
              >
                <p className="text-sm text-muted">
                  You are not on this case. Say why you are opening it; your name, the time and the reason go in the access log.
                </p>
                <Field label="Reason" htmlFor="c-reason">
                  <Input id="c-reason" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
                </Field>
                <div>
                  <Button type="submit" disabled={!draft.trim()}>
                    Open case
                  </Button>
                </div>
              </form>
            </FlatSection>
          </div>
        ) : (
          error && <p className="text-sm text-danger">{error.message}</p>
        )}
        {close.error && <p className="text-sm text-danger">{close.error.message}</p>}
        {data && <CaseBody c={data} dialog={dialog} setDialog={setDialog} />}
      </PageBody>
    </PageShell>
  );
}

function CaseBody({ c, dialog, setDialog }: { c: CaseDetail; dialog: "assign" | "decide" | null; setDialog: (d: "assign" | "decide" | null) => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const done = () => qc.invalidateQueries({ queryKey: ["hr", "cases"] });
  const addNote = useMutation({ mutationFn: () => api("POST /api/hr/cases/:id/notes", { params: { id: c.id }, body: { note } }), onSuccess: () => (setNote(""), done()) });

  return (
    <>
      <SplitCanvas
        rail={
          <InspectorRail>
            <InspectorSection title="Case details">
              <dl className="grid gap-y-2.5 text-sm">
                <div>
                  <dt className="text-xs text-muted">Reference</dt>
                  <dd className="mt-0.5 font-mono text-text">{c.ref}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Company</dt>
                  <dd className="mt-0.5 text-text">{c.entityName}</dd>
                </div>
                {c.subjectName && (
                  <div>
                    <dt className="text-xs text-muted">About</dt>
                    <dd className="mt-0.5 text-text">
                      {c.subjectEmployeeId ? (
                        <Link to="/hr/people/$id" params={{ id: c.subjectEmployeeId }} className="text-accent hover:underline">
                          {c.subjectName}
                        </Link>
                      ) : (
                        c.subjectName
                      )}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted">Raised by</dt>
                  <dd className="mt-0.5 text-text">
                    {c.raisedBy} · {day(c.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Investigator</dt>
                  <dd className="mt-0.5 text-text">{c.investigator ?? "Not assigned yet"}</dd>
                </div>
                {c.outcomeKind && (
                  <div>
                    <dt className="text-xs text-muted">Outcome</dt>
                    <dd className="mt-1">
                      <Badge tone={c.status === "awaiting_approval" ? "warn" : "ok"}>{OUTCOME_LABEL[c.outcomeKind]}</Badge>
                    </dd>
                  </div>
                )}
              </dl>
            </InspectorSection>

            <InspectorSection title="Confidentiality">
              <p className="flex items-start gap-2 text-xs leading-5 text-muted">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Seen only by the person who raised it, the investigator, and people with a vault grant.</span>
              </p>
            </InspectorSection>
          </InspectorRail>
        }
      >
        <FlatSection title="What was raised" padded>
          <p className="whitespace-pre-line text-sm leading-6 text-text">{c.summary}</p>
        </FlatSection>

        {(c.outcomeKind || c.outcome) && (
          <FlatSection
            title="Outcome"
            badge={c.outcomeKind ? <Badge tone={c.status === "awaiting_approval" ? "warn" : "ok"}>{OUTCOME_LABEL[c.outcomeKind]}</Badge> : undefined}
            padded
          >
            {c.status === "awaiting_approval" && (
              <p className="mb-3 rounded-lg border border-warn/40 bg-warn/5 px-3.5 py-2.5 text-sm text-warn">
                Waiting for the disciplinary chain. Follow it on{" "}
                <Link to="/hr/approvals" className="underline">
                  HR approvals
                </Link>
                .
              </p>
            )}
            <p className="whitespace-pre-line text-sm leading-6 text-text">{c.outcome}</p>
          </FlatSection>
        )}

        {(c.can.note || c.notes.length > 0) && (
          <FlatSection
            title="Investigation notes"
            badge={<Badge>{c.notes.length}</Badge>}
            action={<span className="text-xs text-muted">Seen by the investigator and vault holders only</span>}
          >
            {c.notes.length === 0 ? (
              <p className="py-4 text-sm text-muted">No notes yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {c.notes.map((n) => (
                  <li key={n.id} className="py-3.5 text-sm">
                    <p className="text-xs text-muted">
                      {day(n.at)} · {n.by}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-text">{n.note}</p>
                  </li>
                ))}
              </ul>
            )}
            {c.can.note && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addNote.mutate();
                }}
                className="grid gap-3 border-t border-border pt-4"
              >
                <Textarea aria-label="New note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Interviews, evidence seen, next steps" />
                {addNote.error && <p className="text-sm text-danger">{addNote.error.message}</p>}
                <div>
                  <Button type="submit" size="sm" disabled={!note.trim() || addNote.isPending} loading={addNote.isPending}>
                    Add note
                  </Button>
                </div>
              </form>
            )}
          </FlatSection>
        )}
      </SplitCanvas>

      {dialog === "assign" && <Assign c={c} onClose={() => setDialog(null)} />}
      {dialog === "decide" && <Decide c={c} onClose={() => setDialog(null)} />}
    </>
  );
}

function Assign({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/cases/:id/investigator", { params: { id: c.id }, body: { email } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "cases"] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title="Name an investigator"
      description="They see the case and its notes, and record the outcome. Not the person who raised it or the person it is about."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="assign-investigator-form" disabled={!email} loading={save.isPending}>
            Name investigator
          </Button>
        </>
      }
    >
      <form
        id="assign-investigator-form"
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
      </form>
    </Dialog>
  );
}

function Decide({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const kinds = OutcomeKind.options.filter((k) => c.kind === "disciplinary" || !ACTION_OUTCOMES.includes(k));
  const [kind, setKind] = useState(kinds[0]);
  const [outcome, setOutcome] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/cases/:id/decide", { params: { id: c.id }, body: { outcomeKind: kind, outcome } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr"] });
      onClose();
    },
  });
  const action = ACTION_OUTCOMES.includes(kind);
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title="Record the outcome"
      description={action ? "Disciplinary action goes through the disciplinary chain first; the outcome stands once it is approved, and the person is told then." : "The person who raised it is told the outcome."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="decide-case-form" disabled={!outcome.trim()} loading={save.isPending}>
            {action ? "Send for approval" : "Record outcome"}
          </Button>
        </>
      }
    >
      <form
        id="decide-case-form"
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
      </form>
    </Dialog>
  );
}

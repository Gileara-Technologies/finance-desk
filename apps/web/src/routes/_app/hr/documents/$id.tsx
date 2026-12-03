import { CONTRACT_DOC_KIND_LABEL, type ContractDoc } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Ban, Download, Mail, Send, Upload } from "lucide-react";
import { useState } from "react";
import { DocBody, StatusBadge, TermsFields, termsOut, type Terms } from "@/components/hr/ContractDocParts";
import { SignaturePad } from "@/components/hr/SignaturePad";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, saveFile, upload } from "@/lib/api";
import { day, hrKeys, useContractDoc } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/documents/$id")({ component: DocumentPage });

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

function useSaved(id: string) {
  const qc = useQueryClient();
  return (d: ContractDoc) => {
    qc.setQueryData(hrKeys.contractDoc(id), d);
    qc.invalidateQueries({ queryKey: hrKeys.contractDocs });
    qc.invalidateQueries({ queryKey: hrKeys.file(d.employeeId) });
    qc.invalidateQueries({ queryKey: hrKeys.approvals });
  };
}

function DocumentPage() {
  const { id } = Route.useParams();
  const { data: d, isLoading, error } = useContractDoc(id);
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <Link to="/hr/documents" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
        <ArrowLeft className="h-4 w-4" /> Contract documents
      </Link>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {d && <Document d={d} />}
    </div>
  );
}

function Document({ d }: { d: ContractDoc }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{d.title}</h1>
          <p className="mt-1 text-sm text-muted">
            <span className="font-mono">{d.reference}</span> · {CONTRACT_DOC_KIND_LABEL[d.kind]} for{" "}
            <Link to="/hr/people/$id" params={{ id: d.employeeId }} className="text-accent hover:underline">
              {d.employeeName}
            </Link>{" "}
            · {d.entityName}
          </p>
        </div>
        <StatusBadge status={d.status} />
      </div>

      {d.lastDecision && d.status === "draft" && <p className="mt-4 rounded-md border border-warn bg-warn-bg px-4 py-3 text-sm text-warn">{d.lastDecision} Change it, then send it again.</p>}
      {d.status === "cancelled" && <p className="mt-4 rounded-md border border-border bg-surface-2 px-4 py-3 text-sm text-muted">Cancelled: {d.cancelReason}</p>}

      <HrActions d={d} editing={editing} onEdit={() => setEditing(true)} />

      {editing && d.can.edit ? <Editor d={d} onDone={() => setEditing(false)} /> : <Wording d={d} />}

      {d.approval && <Approval d={d} />}
      {(d.status === "signing" || d.status === "signed") && <Signatures d={d} />}
    </>
  );
}

function Wording({ d }: { d: ContractDoc }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>The document</CardTitle>
        {d.unfilled.length > 0 && <span className="text-xs text-warn">{d.unfilled.length} field{d.unfilled.length === 1 ? "" : "s"} to fill</span>}
      </CardHeader>
      <div className="px-5 pb-5">{d.bodyHidden ? <p className="text-sm text-muted">This document carries pay, so only the Company MD, people with vault access, the employee and the people deciding on it can read it.</p> : <DocBody body={d.body} />}</div>
    </Card>
  );
}

function Editor({ d, onDone }: { d: ContractDoc; onDone: () => void }) {
  const [title, setTitle] = useState(d.title);
  const [body, setBody] = useState(d.body);
  const [terms, setTerms] = useState<Terms>(d.terms as Terms);
  const saved = useSaved(d.id);
  const save = useMutation({
    mutationFn: () => api("PUT /api/hr/contract-docs/:id", { params: { id: d.id }, body: { title, body, terms: termsOut(terms) } }),
    onSuccess: (next) => {
      saved(next);
      onDone();
    },
  });
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Change the draft</CardTitle>
      </CardHeader>
      <form
        className="grid gap-4 px-5 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <TermsFields kind={d.kind} terms={terms} onChange={setTerms} prefix="e" />
        <Field label="Title" htmlFor="e-title">
          <Input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Wording" htmlFor="e-body" hint="A blank line starts a new paragraph; a line starting “## ” is a heading. Fields like {{basic}} fill in from the terms above when you save.">
          <Textarea id="e-body" className="min-h-96 font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save the draft
          </Button>
        </div>
      </form>
    </Card>
  );
}

function HrActions({ d, editing, onEdit }: { d: ContractDoc; editing: boolean; onEdit: () => void }) {
  const saved = useSaved(d.id);
  const [cancelling, setCancelling] = useState(false);
  const [paper, setPaper] = useState(false);
  const submit = useMutation({ mutationFn: () => api("POST /api/hr/contract-docs/:id/submit", { params: { id: d.id } }), onSuccess: saved });
  const resend = useMutation({ mutationFn: () => api("POST /api/hr/contract-docs/:id/resend", { params: { id: d.id } }), onSuccess: saved });
  const open = useMutation({ mutationFn: () => saveFile(`/api/hr/documents/${d.documentId}/file`, {}, `${d.reference}.pdf`) });
  const err = submit.error || resend.error || open.error;
  const any = d.can.edit || d.can.submit || d.can.cancel || d.can.paper || d.can.resend || d.documentId;
  if (!any) return null;
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {d.can.edit && !editing && (
          <Button variant="secondary" onClick={onEdit}>
            Change the draft
          </Button>
        )}
        {d.can.submit && !editing && (
          <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
            <Send className="h-4 w-4" /> Send it on
          </Button>
        )}
        {d.can.resend && (
          <Button variant="secondary" onClick={() => resend.mutate()} disabled={resend.isPending}>
            <Mail className="h-4 w-4" /> Send a fresh signing link
          </Button>
        )}
        {d.can.paper && (
          <Button variant="secondary" onClick={() => setPaper(true)}>
            <Upload className="h-4 w-4" /> Signed on paper
          </Button>
        )}
        {d.documentId && (
          <Button variant="secondary" onClick={() => open.mutate()} disabled={open.isPending}>
            <Download className="h-4 w-4" /> The signed copy
          </Button>
        )}
        {d.can.cancel && (
          <Button variant="ghost" onClick={() => setCancelling(true)}>
            <Ban className="h-4 w-4" /> Cancel it
          </Button>
        )}
      </div>
      {d.can.submit && d.unfilled.length > 0 && <p className="mt-2 text-xs text-muted">Fill in the highlighted fields first.</p>}
      {d.status === "draft" && d.can.submit && <p className="mt-2 text-xs text-muted">It goes for approval where its kind needs it, then to {d.employeeName} and {d.signatory.title} to sign.</p>}
      {resend.isSuccess && <p className="mt-2 text-sm text-success">A fresh link is on its way to {d.linkSentTo}.</p>}
      {err && <p className="mt-2 text-sm text-danger">{err.message}</p>}
      {cancelling && <CancelDialog d={d} onClose={() => setCancelling(false)} />}
      {paper && <PaperDialog d={d} onClose={() => setPaper(false)} />}
    </div>
  );
}

function CancelDialog({ d, onClose }: { d: ContractDoc; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const saved = useSaved(d.id);
  const cancel = useMutation({
    mutationFn: () => api("POST /api/hr/contract-docs/:id/cancel", { params: { id: d.id }, body: { reason } }),
    onSuccess: (next) => {
      saved(next);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Cancel ${d.reference}`} description="It stays on file as cancelled. Any signing link stops working.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          cancel.mutate();
        }}
      >
        <Field label="Why" htmlFor="c-why">
          <Input id="c-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {cancel.error && <p className="text-sm text-danger">{cancel.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="danger" disabled={cancel.isPending || !reason.trim()}>
            Cancel the document
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PaperDialog({ d, onClose }: { d: ContractDoc; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const saved = useSaved(d.id);
  const send = useMutation({
    mutationFn: () => upload("POST /api/hr/contract-docs/:id/paper", file!, { params: { id: d.id }, query: { name: file!.name, reason } }),
    onSuccess: (next) => {
      saved(next);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Signed on paper" description="Upload the scan of the copy both sides signed. It is filed in the personnel file and the change takes effect, as if signed in Centra.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <Field label="The signed copy" htmlFor="p-file" hint="PDF or a photo, up to 10 MB">
          <Input id="p-file" type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Why it was signed on paper" htmlFor="p-why">
          <Input id="p-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={send.isPending || !file || !reason.trim()}>
            File it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Approval({ d }: { d: ContractDoc }) {
  const a = d.approval!;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Approval: {a.chainTitle}</CardTitle>
        {a.can.decide && (
          <Link to="/hr/approvals" className="text-sm text-accent hover:underline">
            Decide in HR approvals
          </Link>
        )}
      </CardHeader>
      <ol className="px-5 pb-5 text-sm">
        {a.steps.map((s, i) => {
          const current = a.status === "pending" && a.step === i;
          return (
            <li key={i} className="flex gap-3 border-b border-border py-2 last:border-0">
              <span className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${s.done ? "bg-success" : current ? "bg-warn" : "bg-border-strong"}`} />
              <div>
                <p className="font-medium">{s.label}</p>
                <p className="text-muted">{s.groups.map((g) => g.names.join(" or ")).join(" and ")}</p>
                {s.decisions
                  .filter((x) => s.kind !== "initiate")
                  .map((x, j) => (
                    <p key={j} className="text-xs text-muted">
                      {x.decision === "approve" ? "Approved" : "Declined"} by {x.name} · {when(x.at)}
                      {x.note && ` · “${x.note}”`}
                    </p>
                  ))}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function Signatures({ d }: { d: ContractDoc }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Signatures</CardTitle>
      </CardHeader>
      <div className="grid gap-4 px-5 pb-5 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">Employee</p>
          {d.employeeSigned ? (
            <p className="mt-1">
              {d.employeeSigned.name} · {when(d.employeeSigned.at)}
              {d.employeeSigned.byLink && <span className="text-muted"> · through the emailed link</span>}
            </p>
          ) : d.paperReason ? (
            <p className="mt-1 text-muted">On paper</p>
          ) : (
            <p className="mt-1 text-muted">
              Not yet.{" "}
              {!d.employeeHasSignIn && (d.linkSentTo ? `A link was sent to ${d.linkSentTo}${d.linkExpiresAt ? `, good until ${day(d.linkExpiresAt)}` : ""}.` : "No link has gone out: they have no work email on file.")}
            </p>
          )}
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">For the company · {d.signatory.title}</p>
          {d.companySigned ? (
            <p className="mt-1">
              {d.companySigned.name} · {when(d.companySigned.at)}
            </p>
          ) : d.paperReason ? (
            <p className="mt-1 text-muted">On paper: {d.paperReason}</p>
          ) : (
            <p className="mt-1 text-muted">{d.signatory.name ? `${d.signatory.name}, after the employee` : "Nobody holds the office yet"}</p>
          )}
        </div>
      </div>
      {d.can.sign && <SignHere d={d} />}
    </Card>
  );
}

function SignHere({ d }: { d: ContractDoc }) {
  const [name, setName] = useState("");
  const [signature, setSignature] = useState("");
  const [useSaved_, setUseSaved] = useState(false);
  const [keep, setKeep] = useState(false);
  const [agree, setAgree] = useState(false);
  const saved = useSaved(d.id);
  const sign = useMutation({
    mutationFn: () => api("POST /api/hr/contract-docs/:id/sign", { params: { id: d.id }, body: { name, signature: useSaved_ ? "" : signature, save: keep, agree: agree as true } }),
    onSuccess: saved,
  });
  return (
    <form
      className="grid gap-4 border-t border-border px-5 py-5"
      onSubmit={(e) => {
        e.preventDefault();
        sign.mutate();
      }}
    >
      <p className="text-sm font-medium">{d.can.sign === "employee" ? "Your signature" : `Sign for ${d.entityName}`}</p>
      <Field label="Your full name" htmlFor="s-name">
        <Input id="s-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={useSaved_} onChange={(e) => setUseSaved(e.target.checked)} /> Use the signature I saved in Centra
      </label>
      {!useSaved_ && (
        <>
          <SignaturePad onChange={setSignature} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Save this as my signature
          </label>
        </>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this document and agree to it. Signing here counts as my signature.
      </label>
      {sign.error && <p className="text-sm text-danger">{sign.error.message}</p>}
      <div>
        <Button type="submit" disabled={sign.isPending || !agree || !name.trim() || (!useSaved_ && !signature)}>
          Sign
        </Button>
      </div>
    </form>
  );
}

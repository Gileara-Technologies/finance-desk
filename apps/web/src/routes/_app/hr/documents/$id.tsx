import { CONTRACT_DOC_KIND_LABEL, type ContractDoc } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Ban, Check, Copy, Download, Link2, Paperclip, Send, Upload } from "lucide-react";
import { useState } from "react";
import { DocBody, StatusBadge, TermsFields, termsOut, type Terms } from "@/components/hr/ContractDocParts";
import { SignatureField, rememberSignature, type SignatureValue } from "@/components/SignatureField";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, saveFile, upload } from "@/lib/api";
import { day, hrKeys, today, useContractDoc } from "@/lib/hr";
import { toast } from "@/lib/toast";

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
        <div className="cx-actions flex justify-end gap-2">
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
  const [attaching, setAttaching] = useState(false);
  const [liveLink, setLiveLink] = useState<string | null>(d.liveLink ?? null);
  const [copied, setCopied] = useState(false);
  const submit = useMutation({ mutationFn: () => api("POST /api/hr/contract-docs/:id/submit", { params: { id: d.id } }), onSuccess: saved });
  const resend = useMutation({
    mutationFn: () => api("POST /api/hr/contract-docs/:id/resend", { params: { id: d.id } }),
    onSuccess: (next) => {
      saved(next);
      if (next.liveLink) setLiveLink(next.liveLink);
    },
  });
  const open = useMutation({ mutationFn: () => saveFile(`/api/hr/documents/${d.documentId}/file`, {}, `${d.reference}.pdf`) });
  const openAttach = useMutation({ mutationFn: () => saveFile(`/api/hr/contract-docs/${d.id}/attachment`, {}, d.attachment?.name || "attachment.pdf") });
  const err = submit.error || resend.error || open.error || openAttach.error;
  const canAttach = d.can.edit || d.can.resend;
  const any = d.can.edit || d.can.submit || d.can.cancel || d.can.paper || d.can.resend || d.documentId || d.attachment;
  if (!any) return null;
  const copyLive = () => {
    if (!liveLink) return;
    void navigator.clipboard.writeText(liveLink);
    setCopied(true);
    toast("Copied live signing link.");
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {d.can.edit && !editing && (
          <Button variant="secondary" onClick={onEdit}>
            Change the draft
          </Button>
        )}
        {canAttach && !editing && (
          <Button variant="secondary" onClick={() => setAttaching(true)}>
            <Paperclip className="h-4 w-4" /> {d.attachment ? "Replace attachment" : "Attach PDF / document"}
          </Button>
        )}
        {d.can.submit && !editing && (
          <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
            <Send className="h-4 w-4" /> Send for signature
          </Button>
        )}
        {d.can.resend && (
          <Button variant="secondary" onClick={() => resend.mutate()} disabled={resend.isPending}>
            <Link2 className="h-4 w-4" /> {resend.isPending ? "Generating link…" : "Get / send live signing link"}
          </Button>
        )}
        {d.can.paper && (
          <Button variant="secondary" onClick={() => setPaper(true)}>
            <Upload className="h-4 w-4" /> Upload signed copy
          </Button>
        )}
        {d.attachment && (
          <Button variant="secondary" onClick={() => openAttach.mutate()} disabled={openAttach.isPending}>
            <Download className="h-4 w-4" /> {d.attachment.name}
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
      {liveLink && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-text">Live signing link (emailed to {d.linkSentTo || d.employeeName})</p>
            <p className="truncate font-mono text-muted">{liveLink}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={copyLive}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      )}
      {d.can.submit && d.unfilled.length > 0 && <p className="mt-2 text-xs text-muted">Fill in the highlighted fields first.</p>}
      {d.status === "draft" && d.can.submit && <p className="mt-2 text-xs text-muted">It goes for approval where its kind needs it, then to {d.employeeName} to sign (with an optional live signing link).</p>}
      {err && <p className="mt-2 text-sm text-danger">{err.message}</p>}
      {cancelling && <CancelDialog d={d} onClose={() => setCancelling(false)} />}
      {paper && <PaperDialog d={d} onClose={() => setPaper(false)} />}
      {attaching && <AttachDialog d={d} onClose={() => setAttaching(false)} />}
    </div>
  );
}

function AttachDialog({ d, onClose }: { d: ContractDoc; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const saved = useSaved(d.id);
  const send = useMutation({
    mutationFn: () => upload("POST /api/hr/contract-docs/:id/attachment", file!, { params: { id: d.id }, query: { name: file!.name } }),
    onSuccess: (next) => {
      saved(next);
      toast(`Attached ${file!.name}.`);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Attach document to sign" description="Attach a PDF or image (e.g. NDA, contract schedule, policy). The recipient can review it right on the live signing link.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <Field label="Document file" htmlFor="a-file" hint="PDF or image, up to 10 MB">
          <Input id="a-file" type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={send.isPending || !file}>
            {send.isPending ? "Attaching…" : "Attach file"}
          </Button>
        </div>
      </form>
    </Dialog>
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
        <div className="cx-actions flex justify-end gap-2">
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
  const [reason, setReason] = useState("Signed on paper");
  const [signedOn, setSignedOn] = useState(today());
  const saved = useSaved(d.id);
  const send = useMutation({
    mutationFn: () => upload("POST /api/hr/contract-docs/:id/paper", file!, { params: { id: d.id }, query: { name: file!.name, reason, signedOn } }),
    onSuccess: (next) => {
      saved(next);
      toast(`Filed signed copy (signed ${signedOn}).`);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Upload signed copy" description="Upload the scan of the signed copy and state the date of signing. It is accepted and filed in the personnel file.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <Field label="Date of signing *" htmlFor="p-date">
          <Input id="p-date" type="date" required value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
        </Field>
        <Field label="The signed copy *" htmlFor="p-file" hint="PDF or a photo, up to 10 MB">
          <Input id="p-file" type="file" accept=".pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Note / reason" htmlFor="p-why">
          <Input id="p-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={send.isPending || !file || !signedOn}>
            {send.isPending ? "Filing…" : "Accept & file"}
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
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });
  const [filledValues, setFilledValues] = useState<Record<string, string>>(d.filledValues ?? {});
  const [agree, setAgree] = useState(false);
  const saved = useSaved(d.id);
  const fields = d.can.sign === "employee" ? (d.fillableFields ?? []) : [];
  const missingRequired = fields.some((f) => f.required && !(filledValues[f.key] || "").trim());
  const sign = useMutation({
    mutationFn: () => api("POST /api/hr/contract-docs/:id/sign", { params: { id: d.id }, body: { name, signature: sig.dataUrl, save: sig.keep, filledValues, agree: agree as true } }),
    onSuccess: async (doc) => {
      await rememberSignature(qc, sig.dataUrl, sig.keep);
      saved(doc);
    },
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
      {fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => (
            <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`} htmlFor={`in-fill-${f.key}`}>
              <Input
                id={`in-fill-${f.key}`}
                required={f.required}
                value={filledValues[f.key] ?? ""}
                onChange={(e) => setFilledValues({ ...filledValues, [f.key]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      )}
      <Field label="Your full name" htmlFor="s-name">
        <Input id="s-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <SignatureField onChange={setSig} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this document and agree to it. Signing here counts as my signature.
      </label>
      {sign.error && <p className="text-sm text-danger">{sign.error.message}</p>}
      <div>
        <Button type="submit" disabled={sign.isPending || !agree || !name.trim() || !sig.dataUrl || missingRequired}>
          Sign
        </Button>
      </div>
    </form>
  );
}

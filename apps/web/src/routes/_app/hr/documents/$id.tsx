import { CONTRACT_DOC_KIND_LABEL, type ContractDoc } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Ban, Check, Copy, Download, Link2, Paperclip, Send, Upload } from "lucide-react";
import { useState } from "react";
import { DocBody, StatusBadge, TermsFields, termsOut, type Terms } from "@/components/hr/ContractDocParts";
import {
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorSection,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
} from "@/components/layout";
import { SignatureField, rememberSignature, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
    <PageShell>
      <PageHeader
        title={d ? d.title : "Contract document"}
        subtitle={
          d ? (
            <span>
              <span className="font-mono">{d.reference}</span> · {CONTRACT_DOC_KIND_LABEL[d.kind]} for{" "}
              <Link to="/hr/people/$id" params={{ id: d.employeeId }} className="text-accent hover:underline">
                {d.employeeName}
              </Link>{" "}
              · {d.entityName}
            </span>
          ) : undefined
        }
        badge={d ? <StatusBadge status={d.status} /> : undefined}
        actions={
          <Link
            to="/hr/documents"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-2"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" /> Contract documents
          </Link>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading document…" description="Fetching wording, approvals, and signature records." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {d && <Document d={d} />}
      </PageBody>
    </PageShell>
  );
}

function Document({ d }: { d: ContractDoc }) {
  const [editing, setEditing] = useState(false);
  return (
    <SplitCanvas
      rail={
        <InspectorRail>
          <InspectorSection title="Document details">
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Reference</dt>
                <dd className="font-mono text-text">{d.reference}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Kind</dt>
                <dd className="text-text">{CONTRACT_DOC_KIND_LABEL[d.kind]}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Employee</dt>
                <dd>
                  <Link to="/hr/people/$id" params={{ id: d.employeeId }} className="font-medium text-accent hover:underline">
                    {d.employeeName}
                  </Link>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Entity</dt>
                <dd className="text-text">{d.entityName}</dd>
              </div>
              {d.unfilled.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Unfilled fields</dt>
                  <dd>
                    <Badge tone="warn">{d.unfilled.length}</Badge>
                  </dd>
                </div>
              )}
            </dl>
          </InspectorSection>

          {(d.status === "signing" || d.status === "signed") && <SignatureSummary d={d} />}
          {d.approval && <ApprovalInspector d={d} />}
        </InspectorRail>
      }
    >
      {d.lastDecision && d.status === "draft" && (
        <div className="rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
          {d.lastDecision} Change it, then send it again.
        </div>
      )}
      {d.status === "cancelled" && (
        <div className="rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm text-muted">
          Cancelled: {d.cancelReason}
        </div>
      )}

      <HrActions d={d} editing={editing} onEdit={() => setEditing(true)} />

      {editing && d.can.edit ? <Editor d={d} onDone={() => setEditing(false)} /> : <DocumentSheet d={d} />}

      {(d.status === "signing" || d.status === "signed") && d.can.sign && (
        <FlatSection title={d.can.sign === "employee" ? "Your signature" : `Sign for ${d.entityName}`} padded>
          <SignHere d={d} />
        </FlatSection>
      )}
    </SplitCanvas>
  );
}

/** Intentional paper document sheet preserving readable contract typography. */
function DocumentSheet({ d }: { d: ContractDoc }) {
  return (
    <article className="rounded-lg border border-border bg-surface px-6 py-6 sm:px-9 sm:py-8">
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted">{d.reference}</p>
          <h2 className="mt-1 text-base font-semibold tracking-[-0.015em] text-text">{d.title}</h2>
        </div>
        {d.unfilled.length > 0 && (
          <Badge tone="warn">
            {d.unfilled.length} field{d.unfilled.length === 1 ? "" : "s"} to fill
          </Badge>
        )}
      </div>
      {d.bodyHidden ? (
        <p className="text-sm text-muted">
          This document carries pay, so only the Company MD, people with vault access, the employee and the people deciding on it can read it.
        </p>
      ) : (
        <DocBody body={d.body} />
      )}
    </article>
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
    <FlatSection title="Change the draft" padded>
      <form
        className="grid gap-4"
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
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="secondary" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save the draft
          </Button>
        </div>
      </form>
    </FlatSection>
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
    <div className="border-b border-border pb-4">
      <div className="flex flex-wrap items-center gap-2">
        {d.can.submit && !editing && (
          <Button size="sm" onClick={() => submit.mutate()} loading={submit.isPending}>
            <Send className="h-3.5 w-3.5" /> Send for signature
          </Button>
        )}
        {d.can.edit && !editing && (
          <Button size="sm" variant="secondary" onClick={onEdit}>
            Change the draft
          </Button>
        )}
        {canAttach && !editing && (
          <Button size="sm" variant="secondary" onClick={() => setAttaching(true)}>
            <Paperclip className="h-3.5 w-3.5" /> {d.attachment ? "Replace attachment" : "Attach PDF / document"}
          </Button>
        )}
        {d.can.resend && (
          <Button size="sm" variant="secondary" onClick={() => resend.mutate()} loading={resend.isPending}>
            <Link2 className="h-3.5 w-3.5" /> Get / send live signing link
          </Button>
        )}
        {d.can.paper && (
          <Button size="sm" variant="secondary" onClick={() => setPaper(true)}>
            <Upload className="h-3.5 w-3.5" /> Upload signed copy
          </Button>
        )}
        {d.attachment && (
          <Button size="sm" variant="secondary" onClick={() => openAttach.mutate()} disabled={openAttach.isPending}>
            <Download className="h-3.5 w-3.5" /> {d.attachment.name}
          </Button>
        )}
        {d.documentId && (
          <Button size="sm" variant="secondary" onClick={() => open.mutate()} disabled={open.isPending}>
            <Download className="h-3.5 w-3.5" /> The signed copy
          </Button>
        )}
        {d.can.cancel && (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
            <Ban className="h-3.5 w-3.5" /> Cancel it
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
      {d.status === "draft" && d.can.submit && (
        <p className="mt-2 text-xs text-muted">It goes for approval where its kind needs it, then to {d.employeeName} to sign (with an optional live signing link).</p>
      )}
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
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title="Attach document to sign"
      description="Attach a PDF or image (e.g. NDA, contract schedule, policy). The recipient can review it right on the live signing link."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-doc-attach-form" loading={send.isPending} disabled={!file}>
            Attach file
          </Button>
        </>
      }
    >
      <form
        id="hr-doc-attach-form"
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
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={`Cancel ${d.reference}`}
      description="It stays on file as cancelled. Any signing link stops working."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={cancel.isPending}>
            Keep it
          </Button>
          <Button type="submit" form="hr-doc-cancel-form" variant="danger" loading={cancel.isPending} disabled={!reason.trim()}>
            Cancel the document
          </Button>
        </>
      }
    >
      <form
        id="hr-doc-cancel-form"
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
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title="Upload signed copy"
      description="Upload the scan of the signed copy and state the date of signing. It is accepted and filed in the personnel file."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-doc-paper-form" loading={send.isPending} disabled={!file || !signedOn}>
            Accept &amp; file
          </Button>
        </>
      }
    >
      <form
        id="hr-doc-paper-form"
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
      </form>
    </Dialog>
  );
}

function ApprovalInspector({ d }: { d: ContractDoc }) {
  const a = d.approval!;
  return (
    <InspectorSection
      title={`Approval · ${a.chainTitle}`}
      action={
        a.can.decide ? (
          <Link to="/hr/approvals" className="text-xs font-medium text-accent hover:underline">
            Decide
          </Link>
        ) : undefined
      }
    >
      <ol className="divide-y divide-border text-xs">
        {a.steps.map((s, i) => {
          const current = a.status === "pending" && a.step === i;
          return (
            <li key={i} className="flex gap-2.5 py-2.5 first:pt-0 last:pb-0">
              <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${s.done ? "bg-success" : current ? "bg-warn" : "bg-border-strong"}`} />
              <div className="min-w-0">
                <p className="font-medium text-text">{s.label}</p>
                <p className="text-muted">{s.groups.map((g) => g.names.join(" or ")).join(" and ")}</p>
                {s.decisions
                  .filter((x) => s.kind !== "initiate")
                  .map((x, j) => (
                    <p key={j} className="mt-0.5 text-[11px] text-muted">
                      {x.decision === "approve" ? "Approved" : "Declined"} by {x.name} · {when(x.at)}
                      {x.note && ` · “${x.note}”`}
                    </p>
                  ))}
              </div>
            </li>
          );
        })}
      </ol>
    </InspectorSection>
  );
}

function SignatureSummary({ d }: { d: ContractDoc }) {
  return (
    <InspectorSection title="Signatures">
      <div className="space-y-3 text-xs">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Employee</p>
          {d.employeeSigned ? (
            <p className="mt-1 text-text">
              {d.employeeSigned.name} · {when(d.employeeSigned.at)}
              {d.employeeSigned.byLink && <span className="text-muted"> · via emailed link</span>}
            </p>
          ) : d.paperReason ? (
            <p className="mt-1 text-muted">On paper</p>
          ) : (
            <p className="mt-1 text-muted">
              Not yet.{" "}
              {!d.employeeHasSignIn &&
                (d.linkSentTo
                  ? `A link was sent to ${d.linkSentTo}${d.linkExpiresAt ? `, good until ${day(d.linkExpiresAt)}` : ""}.`
                  : "No link has gone out: they have no work email on file.")}
            </p>
          )}
        </div>
        <div className="border-t border-border pt-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">For the company · {d.signatory.title}</p>
          {d.companySigned ? (
            <p className="mt-1 text-text">
              {d.companySigned.name} · {when(d.companySigned.at)}
            </p>
          ) : d.paperReason ? (
            <p className="mt-1 text-muted">On paper: {d.paperReason}</p>
          ) : (
            <p className="mt-1 text-muted">{d.signatory.name ? `${d.signatory.name}, after the employee` : "Nobody holds the office yet"}</p>
          )}
        </div>
      </div>
    </InspectorSection>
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
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        sign.mutate();
      }}
    >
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
        <Button type="submit" loading={sign.isPending} disabled={!agree || !name.trim() || !sig.dataUrl || missingRequired}>
          Sign
        </Button>
      </div>
    </form>
  );
}

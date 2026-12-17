import { STUDY_STATUS_LABEL, type StudyReport } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Empty } from "@/components/hr/TrainingParts";
import { FlatSection } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, upload } from "@/lib/api";
import { day, today } from "@/lib/hr";
import { toast } from "@/lib/toast";

const TONE = { reported: "warn", verified: "ok", declined: "danger" } as const;

/** Free self-paced courses (a Udemy course, say): take them online, report finishing with the certificate, and a manager or HR verifies it. */
export function SelfStudy() {
  const qc = useQueryClient();
  const [reporting, setReporting] = useState<{ id: string; title: string } | null>(null);
  const [deciding, setDeciding] = useState<StudyReport | null>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ["hr", "study"], queryFn: () => api("GET /api/hr/training/study") });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["hr"] })]);
  if (isLoading || error || !data) return null;
  if (!data.courses.length && !data.mine.length && !data.toVerify.length) return null;
  return (
    <>
      {data.toVerify.length > 0 && (
        <FlatSection title="Completions to verify" badge={<Badge tone="warn">{data.toVerify.length}</Badge>}>
          <ul className="divide-y divide-border">
            {data.toVerify.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium">{r.employeeName}: {r.courseTitle}</p>
                  <p className="text-muted">Finished {day(r.completedOn)}{r.note ? ` · ${r.note}` : ""}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setDeciding(r)}>
                  Review the certificate
                </Button>
              </li>
            ))}
          </ul>
        </FlatSection>
      )}
      <FlatSection title="Self-paced courses" badge={<Badge>{data.courses.length}</Badge>}>
        {data.courses.length === 0 ? (
          <Empty>No self-paced courses are offered to you at the moment.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {data.courses.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {c.title} {c.mandatory && <Badge tone="warn">Mandatory</Badge>}
                  </p>
                  <p className="mt-0.5 text-muted">{[c.providerName, c.description].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {c.link && (
                    <a href={c.link} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent hover:underline">
                      Open the course <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  )}
                  {c.state === "done" && <Badge tone="ok">Done and verified</Badge>}
                  {c.state === "waiting" && <Badge tone="warn">Waiting to be verified</Badge>}
                  {c.state === "open" && data.canReport && (
                    <Button size="sm" variant="secondary" onClick={() => setReporting({ id: c.id, title: c.title })}>
                      I finished it
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </FlatSection>
      {data.mine.length > 0 && (
        <FlatSection title="Your completions" badge={<Badge>{data.mine.length}</Badge>}>
          <ul className="divide-y divide-border">
            {data.mine.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium">{r.courseTitle}</p>
                  <p className="text-muted">Finished {day(r.completedOn)}{r.decisionNote ? ` · ${r.decisionNote}` : ""}</p>
                </div>
                <Badge tone={TONE[r.status]}>{STUDY_STATUS_LABEL[r.status]}</Badge>
              </li>
            ))}
          </ul>
        </FlatSection>
      )}
      {reporting && <ReportDialog course={reporting} onClose={() => setReporting(null)} onDone={refresh} />}
      {deciding && <DecideDialog report={deciding} onClose={() => setDeciding(null)} onDone={refresh} />}
    </>
  );
}

function ReportDialog({ course, onClose, onDone }: { course: { id: string; title: string }; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [completedOn, setCompletedOn] = useState(today());
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const send = useMutation({
    mutationFn: () => upload("POST /api/hr/training/courses/:id/report", file!, { params: { id: course.id }, query: { completedOn, note: note || undefined, name: file!.name } }),
    onSuccess: async () => {
      toast("Sent. Your line manager or HR will verify it.");
      await onDone();
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (file) send.mutate();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !send.isPending && onClose()} title={`I finished ${course.title}`} description="Attach the certificate of completion the course gave you. It counts on your record once your line manager or HR has checked it.">
      <form onSubmit={submit} className="grid gap-4">
        <Field label="The day you finished" htmlFor="st-day">
          <Input id="st-day" type="date" required max={today()} value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
        </Field>
        <Field label="Certificate (PDF or image, up to 10 MB)" htmlFor="st-file">
          <Input id="st-file" type="file" required accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Note (optional)" htmlFor="st-note">
          <Input id="st-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {send.error && <p className="text-sm text-danger">{send.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={send.isPending || !file}>
            {send.isPending ? "Sending…" : "Send it"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DecideDialog({ report, onClose, onDone }: { report: StudyReport; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (decision: "verified" | "declined") => api("POST /api/hr/training/study/:id/decide", { params: { id: report.id }, body: { decision, note } }),
    onSuccess: async (_r, decision) => {
      toast(decision === "verified" ? "Verified. It now counts on their record." : "Sent back to them.");
      await onDone();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(v) => !v && !decide.isPending && onClose()} title={`${report.employeeName}: ${report.courseTitle}`} description={`They say they finished on ${day(report.completedOn)}. Their certificate is in their personnel file.`}>
      <div className="grid gap-4">
        <Field label="Note (needed if you do not accept it)" htmlFor="dc-note">
          <Input id="dc-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {decide.error && <p className="text-sm text-danger">{decide.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={decide.isPending}>
            Close
          </Button>
          <Button variant="danger" disabled={decide.isPending || !note.trim()} onClick={() => decide.mutate("declined")}>
            Do not accept
          </Button>
          <Button disabled={decide.isPending} onClick={() => decide.mutate("verified")}>
            Verify
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

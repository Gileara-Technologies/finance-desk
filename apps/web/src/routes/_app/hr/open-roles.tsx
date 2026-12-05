import { CATEGORY_LABEL, CV_MAX_BYTES, InternalApply, type EmploymentCategory, type OpenRole } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Briefcase, Upload } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, upload } from "@/lib/api";
import { day, hrKeys, useOpenRoles } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/open-roles")({ component: OpenRoles });

const ACCEPT = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Roles advertised across the group, open to everyone in Centra, and this person's applications. */
function OpenRoles() {
  const { data, isLoading, error } = useOpenRoles();
  const [reading, setReading] = useState<OpenRole | null>(null);
  const [applying, setApplying] = useState<OpenRole | null>(null);
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Open roles</h1>
      <p className="mt-1 text-sm text-muted">Roles advertised across the group. Apply with a note and your CV; HR and the hiring manager see it, and your line manager is told.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          {data.mine.length > 0 && <Mine rows={data.mine} />}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Advertised now</CardTitle>
              <span className="text-sm text-muted">{data.roles.length}</span>
            </CardHeader>
            {data.roles.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No roles are advertised at the moment.</p>}
            <ul>
              {data.roles.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 text-sm last:border-0">
                  <div className="min-w-0 max-w-2xl">
                    <p className="flex flex-wrap items-center gap-2">
                      <Briefcase className="h-4 w-4 text-muted" />
                      <span className="font-medium">{r.jobTitle}</span>
                      {r.internalUntil && <Badge tone="warn">Inside the group only until {day(r.internalUntil)}</Badge>}
                      {r.applied && <Badge tone="ok">You applied</Badge>}
                    </p>
                    <p className="mt-0.5 text-muted">
                      {r.entityName} · {CATEGORY_LABEL[r.category as EmploymentCategory] ?? r.category}
                      {r.location && ` · ${r.location}`}
                      {r.closesOn && ` · closes ${day(r.closesOn)}`}
                    </p>
                    <p className="mt-1 line-clamp-2">{r.summary}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setReading(r)}>
                      Read more
                    </Button>
                    {data.canApply && !r.applied && (
                      <Button size="sm" onClick={() => setApplying(r)}>
                        Apply
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!data.canApply && <p className="px-5 pb-4 text-xs text-muted">Applying from inside Centra needs your sign-in linked to your employee record. Ask HR to link it.</p>}
          </Card>
        </>
      )}
      {reading && (
        <Dialog open onOpenChange={(o) => !o && setReading(null)} title={reading.jobTitle} description={`${reading.entityName}${reading.location ? ` · ${reading.location}` : ""}${reading.closesOn ? ` · closes ${day(reading.closesOn)}` : ""}`}>
          <RoleText role={reading} />
        </Dialog>
      )}
      {applying && <Apply role={applying} onClose={() => setApplying(null)} />}
    </div>
  );
}

export function RoleText({ role }: { role: Pick<OpenRole, "summary" | "duties" | "requirements" | "howToApply"> }) {
  return (
    <div className="grid gap-4 text-sm">
      <p className="whitespace-pre-line">{role.summary}</p>
      {role.duties && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted">What the role does</h3>
          <p className="mt-1 whitespace-pre-line">{role.duties}</p>
        </div>
      )}
      {role.requirements && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted">What we are looking for</h3>
          <p className="mt-1 whitespace-pre-line">{role.requirements}</p>
        </div>
      )}
      {role.howToApply && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted">How to apply</h3>
          <p className="mt-1 whitespace-pre-line">{role.howToApply}</p>
        </div>
      )}
    </div>
  );
}

function cvProblem(file: File | null) {
  if (!file) return "";
  if (!/\.(pdf|docx)$/i.test(file.name)) return "Send your CV as a PDF or a Word (.docx) file";
  if (file.size > CV_MAX_BYTES) return "CVs can be up to 5 MB";
  return "";
}

function Apply({ role, onClose }: { role: OpenRole; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: async () => {
      const after = await api("POST /api/hr/open-roles/:id/apply", { params: { id: role.id }, body: { note } });
      const mine = after.mine.find((m) => m.vacancyId === role.id);
      if (file && mine) return upload("POST /api/hr/my-applications/:id/cv", file, { params: { id: mine.id }, query: { name: file.name } });
      return after;
    },
    onSuccess: (d) => {
      qc.setQueryData(hrKeys.openRoles, d);
      onClose();
    },
    onError: () => qc.invalidateQueries({ queryKey: hrKeys.openRoles }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Apply for ${role.jobTitle}`} description={`${role.entityName}. HR and the hiring manager see your application; your line manager is told you applied.`}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const checked = InternalApply.safeParse({ note });
          const bad = !checked.success ? checked.error.issues[0].message : !file ? "Attach your CV" : cvProblem(file);
          if (bad) return setProblem(bad);
          setProblem("");
          send.mutate();
        }}
      >
        <Field label="Why you are applying" htmlFor="ap-note">
          <Textarea id="ap-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="Your CV" htmlFor="ap-cv" hint="PDF or Word, up to 5 MB">
          <Input id="ap-cv" type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {(problem || send.error) && <p className="text-sm text-danger">{problem || send.error?.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={send.isPending}>
            Send my application
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Mine({ rows }: { rows: NonNullable<ReturnType<typeof useOpenRoles>["data"]>["mine"] }) {
  const qc = useQueryClient();
  const [problem, setProblem] = useState("");
  const withdraw = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/my-applications/:id/withdraw", { params: { id } }),
    onSuccess: (d) => qc.setQueryData(hrKeys.openRoles, d),
  });
  const cv = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => upload("POST /api/hr/my-applications/:id/cv", file, { params: { id }, query: { name: file.name } }),
    onSuccess: (d) => qc.setQueryData(hrKeys.openRoles, d),
  });
  const done = (s: string) => s === "Appointed" || s === "Not taken forward" || s === "You withdrew";
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Your applications</CardTitle>
      </CardHeader>
      <ul>
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
            <div>
              <p className="font-medium">{m.jobTitle}</p>
              <p className="text-muted">
                {m.entityName} · applied {day(m.appliedAt)} · {m.hasCv ? "CV sent" : "no CV yet"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={m.status === "Appointed" ? "ok" : done(m.status) ? "neutral" : "warn"}>{m.status}</Badge>
              {!done(m.status) && (
                <>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-accent hover:underline">
                    <Upload className="h-3.5 w-3.5" /> {m.hasCv ? "Replace CV" : "Add CV"}
                    <input
                      type="file"
                      accept={ACCEPT}
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        const bad = cvProblem(file);
                        setProblem(bad);
                        if (!bad) cv.mutate({ id: m.id, file });
                      }}
                    />
                  </label>
                  <Button size="sm" variant="ghost" onClick={() => confirm(`Withdraw your application for ${m.jobTitle}?`) && withdraw.mutate(m.id)}>
                    Withdraw
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {(problem || cv.error || withdraw.error) && <CardBody className="pt-0 text-sm text-danger">{problem || cv.error?.message || withdraw.error?.message}</CardBody>}
    </Card>
  );
}

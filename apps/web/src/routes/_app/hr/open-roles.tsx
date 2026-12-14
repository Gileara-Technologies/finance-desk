import { CATEGORY_LABEL, CV_MAX_BYTES, InternalApply, type EmploymentCategory, type OpenRole } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Briefcase, Search, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const roles = data?.roles ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.jobTitle.toLowerCase().includes(q) ||
        r.entityName.toLowerCase().includes(q) ||
        (r.location ?? "").toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q),
    );
  }, [data?.roles, search]);

  const internalOnlyCount = data?.roles.filter((r) => Boolean(r.internalUntil)).length ?? 0;

  return (
    <PageShell>
      <PageHeader
        title="Open roles"
        subtitle="Roles advertised across the group. Apply with a note and your CV; HR and the hiring manager see it, and your line manager is told."
        badge={data ? <Badge>{data.roles.length} open</Badge> : undefined}
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<Briefcase />} title="Loading open roles…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Open roles" value={data.roles.length} tone={data.roles.length ? "accent" : "default"} />
              <MetricTile label="Internal first" value={internalOnlyCount} tone={internalOnlyCount ? "warn" : "default"} />
              <MetricTile label="Your applications" value={data.mine.length} tone={data.mine.length ? "ok" : "default"} />
            </StatStrip>

            {data.mine.length > 0 && <Mine rows={data.mine} />}

            <FilterBar>
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search roles, company, or location…"
                  className="pl-8"
                  aria-label="Search open roles"
                />
              </div>
            </FilterBar>

            <FlatSection
              title="Advertised now"
              badge={<Badge>{filtered.length}</Badge>}
            >
              {filtered.length === 0 ? (
                <div className="py-4">
                  <EmptyState
                    compact
                    icon={<Briefcase />}
                    title={search.trim() ? "No roles match your search." : "No roles are advertised at the moment."}
                  />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {filtered.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3.5 text-sm">
                      <div className="min-w-0 max-w-2xl">
                        <p className="flex flex-wrap items-center gap-2">
                          <Briefcase className="h-4 w-4 shrink-0 text-muted" />
                          <span className="font-medium text-text">{r.jobTitle}</span>
                          {r.internalUntil && <Badge tone="warn">Inside the group only until {day(r.internalUntil)}</Badge>}
                          {r.applied && <Badge tone="ok">You applied</Badge>}
                        </p>
                        <p className="mt-0.5 text-muted">
                          {r.entityName} · {CATEGORY_LABEL[r.category as EmploymentCategory] ?? r.category}
                          {r.location && ` · ${r.location}`}
                          {r.closesOn && ` · closes ${day(r.closesOn)}`}
                        </p>
                        <p className="mt-1 line-clamp-2 text-text/85">{r.summary}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setReading(r)}>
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
              )}
              {!data.canApply && (
                <p className="mt-3 text-xs text-muted">
                  Applying from inside Centra needs your sign-in linked to your employee record. Ask HR to link it.
                </p>
              )}
            </FlatSection>
          </>
        )}
        {reading && (
          <Dialog
            open
            size="md"
            onOpenChange={(o) => !o && setReading(null)}
            title={reading.jobTitle}
            description={`${reading.entityName}${reading.location ? ` · ${reading.location}` : ""}${reading.closesOn ? ` · closes ${day(reading.closesOn)}` : ""}`}
            footer={
              <>
                <Button variant="ghost" onClick={() => setReading(null)}>
                  Close
                </Button>
                {data?.canApply && !reading.applied ? (
                  <Button
                    onClick={() => {
                      const target = reading;
                      setReading(null);
                      setApplying(target);
                    }}
                  >
                    Apply for this role
                  </Button>
                ) : (
                  <span />
                )}
              </>
            }
          >
            <RoleText role={reading} />
          </Dialog>
        )}
        {applying && <Apply role={applying} onClose={() => setApplying(null)} />}
      </PageBody>
    </PageShell>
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

  const submit = () => {
    const checked = InternalApply.safeParse({ note });
    const bad = !checked.success ? checked.error.issues[0].message : !file ? "Attach your CV" : cvProblem(file);
    if (bad) return setProblem(bad);
    setProblem("");
    send.mutate();
  };

  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Apply for ${role.jobTitle}`}
      description={`${role.entityName}. HR and the hiring manager see your application; your line manager is told you applied.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} loading={send.isPending}>
            Send my application
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Why you are applying" htmlFor="ap-note">
          <Textarea id="ap-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="Your CV" htmlFor="ap-cv" hint="PDF or Word, up to 5 MB">
          <Input id="ap-cv" type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {(problem || send.error) && <p className="text-sm text-danger">{problem || send.error?.message}</p>}
      </form>
    </Dialog>
  );
}

function Mine({ rows }: { rows: NonNullable<ReturnType<typeof useOpenRoles>["data"]>["mine"] }) {
  const qc = useQueryClient();
  const [problem, setProblem] = useState("");
  const [withdrawing, setWithdrawing] = useState<NonNullable<ReturnType<typeof useOpenRoles>["data"]>["mine"][number] | null>(null);
  const withdraw = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/my-applications/:id/withdraw", { params: { id } }),
    onSuccess: (d) => {
      qc.setQueryData(hrKeys.openRoles, d);
      setWithdrawing(null);
    },
  });
  const cv = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => upload("POST /api/hr/my-applications/:id/cv", file, { params: { id }, query: { name: file.name } }),
    onSuccess: (d) => qc.setQueryData(hrKeys.openRoles, d),
  });
  const done = (s: string) => s === "Appointed" || s === "Not taken forward" || s === "You withdrew";
  return (
    <FlatSection title="Your applications" badge={<Badge>{rows.length}</Badge>}>
      <ul className="divide-y divide-border">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <div>
              <p className="font-medium text-text">{m.jobTitle}</p>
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
                  <Button size="sm" variant="ghost" onClick={() => setWithdrawing(m)}>
                    Withdraw
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {(problem || cv.error || withdraw.error) && <p className="mt-3 text-sm text-danger">{problem || cv.error?.message || withdraw.error?.message}</p>}
      {withdrawing && (
        <Dialog
          open
          size="sm"
          onOpenChange={(o) => !o && setWithdrawing(null)}
          title="Withdraw application"
          description={`Withdraw your application for ${withdrawing.jobTitle} at ${withdrawing.entityName}?`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setWithdrawing(null)} disabled={withdraw.isPending}>
                Keep application
              </Button>
              <Button variant="danger" loading={withdraw.isPending} onClick={() => withdraw.mutate(withdrawing.id)}>
                Withdraw
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">HR and the hiring manager will see that you withdrew your application.</p>
        </Dialog>
      )}
    </FlatSection>
  );
}

// Centra HR 0.17, step 4: the pieces the training screens share (docs/HR-0.17-PLAN.md, section D).
import type { Booking, Certificate, ComplianceRow, Course, Need, Session } from "@finance-desk/contracts";
import { BOOKING_STATUS_LABEL, COMPLIANCE_LABEL, MandatoryFor, NEED_KIND_LABEL, NEED_SOURCE_LABEL, NEED_STATUS_LABEL, NeedKind, NeedPriority, PRIORITY_LABEL, TRAINING_OUTCOME_LABEL, TrainingOutcome } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, upload } from "@/lib/api";
import { day, useHrOptions } from "@/lib/hr";

const refresh = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: ["hr"] });

export const NEED_TONE = { raised: "warn", agreed: "warn", declined: "neutral", planned: "ok", done: "ok", dropped: "neutral" } as const;
export const BOOKING_TONE = { nominated: "warn", booked: "ok", declined: "neutral", cancelled: "neutral", attended: "ok", absent: "danger" } as const;
export const COMPLIANCE_TONE = { ok: "ok", expiring: "warn", lapsed: "danger", missing: "danger" } as const;

export const when = (s: { startsOn: string; endsOn: string; times: string }) => `${day(s.startsOn)}${s.endsOn && s.endsOn !== s.startsOn ? ` to ${day(s.endsOn)}` : ""}${s.times ? `, ${s.times}` : ""}`;

function Row({ title, sub, badge, children }: { title: ReactNode; sub?: ReactNode; badge?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 last:border-0">
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {badge}
        {children}
      </div>
    </li>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-4 text-sm text-muted">{children}</p>;
}

// ---- needs ----

export function NeedList({ needs, showPerson, empty, onPlan }: { needs: Need[]; showPerson?: boolean; empty: string; onPlan?: (n: Need) => void }) {
  const [deciding, setDeciding] = useState<Need | null>(null);
  const qc = useQueryClient();
  const drop = useMutation({ mutationFn: (id: string) => api("POST /api/hr/training/needs/:id/drop", { params: { id } }), onSuccess: () => refresh(qc) });
  if (!needs.length) return <Empty>{empty}</Empty>;
  return (
    <>
      <ul>
        {needs.map((n) => (
          <Row
            key={n.id}
            title={showPerson ? `${n.employeeName}: ${n.title}` : n.title}
            sub={[NEED_KIND_LABEL[n.kind], `${PRIORITY_LABEL[n.priority]} priority`, n.courseTitle, n.targetOn && `by ${day(n.targetOn)}`, NEED_SOURCE_LABEL[n.source], n.decisionNote && `"${n.decisionNote}"`].filter(Boolean).join(" · ")}
            badge={<Badge tone={NEED_TONE[n.status]}>{NEED_STATUS_LABEL[n.status]}</Badge>}
          >
            {n.can.decide && (
              <Button size="sm" onClick={() => setDeciding(n)}>
                Agree or decline
              </Button>
            )}
            {onPlan && n.status === "agreed" && (
              <Button size="sm" onClick={() => onPlan(n)}>
                Book on a session
              </Button>
            )}
            {n.can.drop && (
              <Button size="sm" variant="secondary" disabled={drop.isPending} onClick={() => drop.mutate(n.id)}>
                Drop
              </Button>
            )}
          </Row>
        ))}
      </ul>
      {drop.error && <p className="px-5 pb-3 text-sm text-danger">{drop.error.message}</p>}
      {deciding && <Decide what={`${deciding.employeeName}: ${deciding.title}`} detail={deciding.detail} onClose={() => setDeciding(null)} send={(body) => api("POST /api/hr/training/needs/:id/decide", { params: { id: deciding.id }, body })} />}
    </>
  );
}

function Decide({ what, detail, send, onClose }: { what: string; detail?: string; send: (body: { decision: "agree" | "decline"; note: string }) => Promise<unknown>; onClose: () => void }) {
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const go = useMutation({
    mutationFn: (decision: "agree" | "decline") => send({ decision, note }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Agree or decline" description={what}>
      <div className="grid gap-4">
        {detail && <p className="rounded-lg bg-surface-2 p-3 text-sm whitespace-pre-line">{detail}</p>}
        <Field label="Note (needed when you decline)" htmlFor="d-note">
          <Textarea id="d-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {go.error && <p className="text-sm text-danger">{go.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" disabled={go.isPending || !note.trim()} onClick={() => go.mutate("decline")}>
            Decline
          </Button>
          <Button disabled={go.isPending} onClick={() => go.mutate("agree")}>
            Agree
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Raise a training need, for yourself or for someone in `people`. */
export function RaiseNeed({ people, courses, onClose }: { people: { id: string; name: string }[]; courses: { id: string; title: string }[]; onClose: () => void }) {
  const [v, setV] = useState({ employeeId: people[0]?.id ?? "", title: "", kind: "skill", priority: "medium", targetOn: "", detail: "", courseId: "" });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/training/needs", { body: { ...v, employeeId: v.employeeId || null, kind: v.kind as NeedKind, priority: v.priority as NeedPriority } }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Raise a training need" description="One you raise for yourself goes to your line manager to agree. One a manager or HR raises is agreed already, for HR to plan.">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {people.length > 0 && (
          <Field label="For" htmlFor="n-who" className="sm:col-span-2">
            <Select id="n-who" value={v.employeeId} onChange={set("employeeId")}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="What the training is for" htmlFor="n-title" className="sm:col-span-2">
          <Input id="n-title" value={v.title} onChange={set("title")} maxLength={160} />
        </Field>
        <Field label="Kind" htmlFor="n-kind">
          <Select id="n-kind" value={v.kind} onChange={set("kind")}>
            {NeedKind.options.map((k) => (
              <option key={k} value={k}>
                {NEED_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" htmlFor="n-pri">
          <Select id="n-pri" value={v.priority} onChange={set("priority")}>
            {NeedPriority.options.map((k) => (
              <option key={k} value={k}>
                {PRIORITY_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Course, if you know it" htmlFor="n-course">
          <Select id="n-course" value={v.courseId} onChange={set("courseId")}>
            <option value="">None yet</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Needed by (optional)" htmlFor="n-target">
          <Input id="n-target" type="date" value={v.targetOn} onChange={set("targetOn")} />
        </Field>
        <Field label="Why it is needed (optional)" htmlFor="n-detail" className="sm:col-span-2">
          <Textarea id="n-detail" rows={3} value={v.detail} onChange={set("detail")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !v.title.trim()}>
            Raise it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---- bookings ----

export function BookingList({ bookings, showPerson, empty }: { bookings: Booking[]; showPerson?: boolean; empty: string }) {
  const [deciding, setDeciding] = useState<Booking | null>(null);
  const [completing, setCompleting] = useState<Booking | null>(null);
  const [certifying, setCertifying] = useState<Booking | null>(null);
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: (id: string) => api("POST /api/hr/training/bookings/:id/cancel", { params: { id } }), onSuccess: () => refresh(qc) });
  if (!bookings.length) return <Empty>{empty}</Empty>;
  return (
    <>
      <ul>
        {bookings.map((b) => (
          <Row
            key={b.id}
            title={showPerson ? `${b.employeeName}: ${b.courseTitle}` : b.courseTitle}
            sub={[when(b), b.place, b.outcome && TRAINING_OUTCOME_LABEL[b.outcome], b.outcomeNote && `"${b.outcomeNote}"`, b.certificateDocumentId && "Certificate on file"].filter(Boolean).join(" · ")}
            badge={<Badge tone={BOOKING_TONE[b.status]}>{BOOKING_STATUS_LABEL[b.status]}</Badge>}
          >
            {b.link && /^https?:\/\//i.test(b.link) && b.status === "booked" && (
              <a className="text-sm text-accent hover:underline" href={b.link} target="_blank" rel="noreferrer">
                Join link
              </a>
            )}
            {b.can.decide && (
              <Button size="sm" onClick={() => setDeciding(b)}>
                Agree or decline
              </Button>
            )}
            {b.can.complete && (
              <Button size="sm" variant={b.status === "booked" ? "primary" : "secondary"} onClick={() => setCompleting(b)}>
                {b.status === "booked" ? "Record attendance" : "Change outcome"}
              </Button>
            )}
            {b.can.certificate && !b.certificateDocumentId && (
              <Button size="sm" variant="secondary" onClick={() => setCertifying(b)}>
                Add certificate
              </Button>
            )}
            {b.can.cancel && (
              <Button size="sm" variant="secondary" disabled={cancel.isPending} onClick={() => cancel.mutate(b.id)}>
                Cancel place
              </Button>
            )}
          </Row>
        ))}
      </ul>
      {cancel.error && <p className="px-5 pb-3 text-sm text-danger">{cancel.error.message}</p>}
      {deciding && <Decide what={`${deciding.employeeName} would like to attend ${deciding.courseTitle}, ${when(deciding)}`} detail={deciding.note} onClose={() => setDeciding(null)} send={(body) => api("POST /api/hr/training/bookings/:id/decide", { params: { id: deciding.id }, body })} />}
      {completing && <Complete booking={completing} onClose={() => setCompleting(null)} />}
      {certifying && <AddCertificate booking={certifying} onClose={() => setCertifying(null)} />}
    </>
  );
}

function Complete({ booking: b, onClose }: { booking: Booking; onClose: () => void }) {
  const [attended, setAttended] = useState(b.status !== "absent");
  const [outcome, setOutcome] = useState(b.outcome ?? "completed");
  const [note, setNote] = useState(b.outcomeNote);
  const [completedOn, setCompletedOn] = useState(b.completedOn ?? "");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/training/bookings/:id/complete", { params: { id: b.id }, body: { attended, outcome: attended ? (outcome as TrainingOutcome) : null, note, completedOn } }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${b.employeeName}: ${b.courseTitle}`} description={when(b)}>
      <div className="grid gap-4">
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" checked={attended} onChange={() => setAttended(true)} /> Attended
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={!attended} onChange={() => setAttended(false)} /> Did not attend
          </label>
        </div>
        {attended && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Outcome" htmlFor="c-outcome">
              <Select id="c-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as TrainingOutcome)}>
                {TrainingOutcome.options.map((o) => (
                  <option key={o} value={o}>
                    {TRAINING_OUTCOME_LABEL[o]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Completed on" htmlFor="c-on" hint="Leave blank for the session's last day">
              <Input id="c-on" type="date" value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
            </Field>
          </div>
        )}
        <Field label="Note (optional)" htmlFor="c-note">
          <Textarea id="c-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function AddCertificate({ booking: b, onClose }: { booking: Booking; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [expiresOn, setExpiresOn] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => upload("POST /api/hr/training/bookings/:id/certificate", file!, { params: { id: b.id }, query: { name: file!.name, expiresOn } }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Certificate for ${b.courseTitle}`} description={`It goes into ${b.employeeName}'s personnel file, linked to the course. One the person adds waits for HR to check it.`}>
      <div className="grid gap-4">
        <Field label="The certificate" htmlFor="cert-file" hint="PDF, image or Word, up to 10 MB">
          <Input id="cert-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.docx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Valid until (optional)" htmlFor="cert-exp" hint="Leave blank to use how long the course says a certificate lasts">
          <Input id="cert-exp" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending || !file} onClick={() => save.mutate()}>
            Add it
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---- certificates and compliance ----

export function CertificateList({ certificates, empty }: { certificates: Certificate[]; empty: string }) {
  if (!certificates.length) return <Empty>{empty}</Empty>;
  return (
    <ul>
      {certificates.map((c) => (
        <Row key={c.documentId} title={c.title} sub={[c.courseTitle, c.expiresOn ? `valid until ${day(c.expiresOn)}` : "does not lapse"].filter(Boolean).join(" · ")} badge={<Badge tone={COMPLIANCE_TONE[c.status]}>{COMPLIANCE_LABEL[c.status]}</Badge>} />
      ))}
    </ul>
  );
}

export function ComplianceList({ rows, showPerson, empty }: { rows: ComplianceRow[]; showPerson?: boolean; empty: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <ul>
      {rows.map((r) => (
        <Row
          key={`${r.employeeId}:${r.courseId}`}
          title={showPerson ? `${r.employeeName}: ${r.courseTitle}` : r.courseTitle}
          sub={[showPerson && r.entityName, showPerson && r.department, r.expiresOn && `valid until ${day(r.expiresOn)}`].filter(Boolean).join(" · ")}
          badge={<Badge tone={COMPLIANCE_TONE[r.status]}>{COMPLIANCE_LABEL[r.status]}</Badge>}
        />
      ))}
    </ul>
  );
}

// ---- for HR: courses, sessions, booking ----

export function CourseForm({ course, units, group, people, onClose }: { course: Course | null; units: { id: string; name: string }[]; group: boolean; people: { id: string; name: string; entityName: string }[]; onClose: () => void }) {
  const options = useHrOptions().data;
  const [v, setV] = useState({
    entityId: course?.entityId ?? units[0]?.id ?? "",
    title: course?.title ?? "",
    provider: course?.provider ?? "internal",
    providerName: course?.providerName ?? "",
    description: course?.description ?? "",
    mandatoryFor: course?.mandatoryFor ?? "none",
    mandatoryDepartment: course?.mandatoryDepartment ?? "",
    mandatoryPositionId: course?.mandatoryPositionId ?? "",
    validMonths: course?.validMonths ? String(course.validMonths) : "",
    active: course?.active ?? true,
    reach: course?.scope === "individual" ? "person" : course?.scope === "unit" || course?.scope === "team" ? "unit" : "all",
    scopeUnitId: course?.scopeUnitId ?? "",
    scopeEmployeeId: course?.scopeEmployeeId ?? "",
    selfPaced: course?.selfPaced ?? false,
    link: course?.link ?? "",
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const { reach, ...rest } = v;
      const body = { ...rest, entityId: v.entityId || null, provider: v.provider as "internal" | "external", mandatoryFor: v.mandatoryFor as MandatoryFor, scopeUnitId: reach === "unit" ? v.scopeUnitId || null : null, scopeEmployeeId: reach === "person" ? v.scopeEmployeeId || null : null };
      return course ? api("PUT /api/hr/training/courses/:id", { params: { id: course.id }, body }) : api("POST /api/hr/training/courses", { body });
    },
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const positions = options?.positions ?? [];
  const companyUnits = (options?.orgUnits ?? []).filter((o) => o.entityId === v.entityId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={course ? "Change the course" : "Add a course"}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Title" htmlFor="co-title" className="sm:col-span-2">
          <Input id="co-title" value={v.title} onChange={set("title")} maxLength={160} />
        </Field>
        <Field label="Belongs to" htmlFor="co-entity">
          <Select id="co-entity" value={v.entityId} onChange={set("entityId")}>
            {group && <option value="">The whole group</option>}
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Offered to" htmlFor="co-reach" hint={v.reach === "all" ? (v.entityId ? "Everyone in the company" : "Everyone in the group") : undefined}>
          <Select id="co-reach" value={v.reach} onChange={set("reach")}>
            <option value="all">{v.entityId ? "The whole company" : "The whole group"}</option>
            {v.entityId && <option value="unit">One unit or team</option>}
            {v.entityId && <option value="person">One person</option>}
          </Select>
        </Field>
        {v.reach === "unit" && (
          <Field label="Unit or team" htmlFor="co-scope-unit">
            <Select id="co-scope-unit" value={v.scopeUnitId} onChange={set("scopeUnitId")}>
              <option value="">Choose…</option>
              {companyUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {v.reach === "person" && (
          <Field label="Person" htmlFor="co-scope-person">
            <Select id="co-scope-person" value={v.scopeEmployeeId} onChange={set("scopeEmployeeId")}>
              <option value="">Choose…</option>
              {people
                .filter((p) => !v.entityId || p.entityName === (units.find((u) => u.id === v.entityId)?.name ?? p.entityName))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Field label="Run by" htmlFor="co-provider">
          <Select id="co-provider" value={v.provider} onChange={set("provider")}>
            <option value="internal">Our own people</option>
            <option value="external">An outside provider</option>
          </Select>
        </Field>
        <Field label="Provider or trainer (optional)" htmlFor="co-pname">
          <Input id="co-pname" value={v.providerName} onChange={set("providerName")} />
        </Field>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-0.5" checked={v.selfPaced} onChange={(e) => setV({ ...v, selfPaced: e.target.checked })} />
          <span>
            Self-paced: people take it online, in their own time, and report finishing with their certificate
            <span className="block text-xs text-muted">For a free Udemy course, say. Their line manager or HR verifies the certificate before it counts.</span>
          </span>
        </label>
        {(v.selfPaced || v.link) && (
          <Field label="Link to the course" htmlFor="co-link" className="sm:col-span-2" hint="The full web address, starting with https://">
            <Input id="co-link" type="url" value={v.link} onChange={set("link")} placeholder="https://www.udemy.com/course/…" />
          </Field>
        )}
        <Field label="Certificate valid for (months)" htmlFor="co-months" hint="Leave blank if it does not lapse">
          <Input id="co-months" type="number" min={1} max={120} value={v.validMonths} onChange={set("validMonths")} />
        </Field>
        <Field label="Mandatory for" htmlFor="co-mand">
          <Select id="co-mand" value={v.mandatoryFor} onChange={set("mandatoryFor")}>
            <option value="none">Nobody (optional training)</option>
            <option value="company">Everyone where it belongs</option>
            <option value="department">One department</option>
            <option value="position">One position</option>
          </Select>
        </Field>
        {v.mandatoryFor === "department" && (
          <Field label="Department" htmlFor="co-dep">
            <Select id="co-dep" value={v.mandatoryDepartment} onChange={set("mandatoryDepartment")}>
              <option value="">Choose…</option>
              {(options?.departments ?? []).map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {v.mandatoryFor === "position" && (
          <Field label="Position" htmlFor="co-pos">
            <Select id="co-pos" value={v.mandatoryPositionId} onChange={set("mandatoryPositionId")}>
              <option value="">Choose…</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="What it covers (optional)" htmlFor="co-desc" className="sm:col-span-2">
          <Textarea id="co-desc" rows={3} value={v.description} onChange={set("description")} />
        </Field>
        {course && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Still offered
          </label>
        )}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !v.title.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function SessionForm({ session, courses, onClose }: { session: Session | null; courses: Course[]; onClose: () => void }) {
  const offered = courses.filter((c) => c.can.edit && (c.active || c.id === session?.courseId));
  const [v, setV] = useState({
    courseId: session?.courseId ?? offered[0]?.id ?? "",
    startsOn: session?.startsOn ?? "",
    endsOn: session?.endsOn ?? "",
    times: session?.times ?? "",
    place: session?.place ?? "",
    link: session?.link ?? "",
    capacity: session?.capacity ? String(session.capacity) : "",
    facilitator: session?.facilitator ?? "",
    notes: session?.notes ?? "",
    status: session?.status ?? "scheduled",
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, status: v.status as Session["status"] };
      return session ? api("PUT /api/hr/training/sessions/:id", { params: { id: session.id }, body }) : api("POST /api/hr/training/sessions", { body });
    },
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={session ? "Change the session" : "Schedule a session"} description={session ? "Those booked are told if the date, time or place changes, or if it is cancelled." : undefined}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Course" htmlFor="s-course" className="sm:col-span-2">
          <Select id="s-course" value={v.courseId} onChange={set("courseId")}>
            {offered.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.entityName})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Starts" htmlFor="s-start">
          <Input id="s-start" type="date" value={v.startsOn} onChange={set("startsOn")} />
        </Field>
        <Field label="Ends (optional)" htmlFor="s-end" hint="For a session over more than one day">
          <Input id="s-end" type="date" value={v.endsOn} onChange={set("endsOn")} />
        </Field>
        <Field label="Times (optional)" htmlFor="s-times">
          <Input id="s-times" placeholder="9:00 to 12:00" value={v.times} onChange={set("times")} />
        </Field>
        <Field label="Seats (optional)" htmlFor="s-cap">
          <Input id="s-cap" type="number" min={1} max={500} value={v.capacity} onChange={set("capacity")} />
        </Field>
        <Field label="Place (optional)" htmlFor="s-place">
          <Input id="s-place" value={v.place} onChange={set("place")} />
        </Field>
        <Field label="Online link (optional)" htmlFor="s-link">
          <Input id="s-link" type="url" value={v.link} onChange={set("link")} />
        </Field>
        <Field label="Facilitator (optional)" htmlFor="s-fac">
          <Input id="s-fac" value={v.facilitator} onChange={set("facilitator")} />
        </Field>
        {session && (
          <Field label="Status" htmlFor="s-status">
            <Select id="s-status" value={v.status} onChange={set("status")}>
              <option value="scheduled">Scheduled</option>
              <option value="done">Held</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </Field>
        )}
        <Field label="Notes (optional)" htmlFor="s-notes" className="sm:col-span-2">
          <Textarea id="s-notes" rows={2} value={v.notes} onChange={set("notes")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !v.courseId || !v.startsOn}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Book people on a session: one person from an agreed need, or several directly. */
export function BookPeople({ sessions, people, need, onClose }: { sessions: Session[]; people: { id: string; name: string; entityName: string }[]; need: Need | null; onClose: () => void }) {
  const open = sessions.filter((s) => s.can.book && (!need?.courseId || s.courseId === need.courseId));
  const [sessionId, setSessionId] = useState(open[0]?.id ?? "");
  const [chosen, setChosen] = useState<string[]>(need ? [need.employeeId] : []);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/hr/training/sessions/:id/book", { params: { id: sessionId }, body: { employeeIds: chosen, needId: need?.id ?? null } }),
    onSuccess: () => {
      refresh(qc);
      onClose();
    },
  });
  const s = open.find((x) => x.id === sessionId);
  const booked = new Set(s?.bookings.filter((b) => b.status === "booked" || b.status === "attended").map((b) => b.employeeId));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={need ? `Book ${need.employeeName}` : "Book people"} description={need ? need.title : "Those booked are told by Centra."}>
      <div className="grid gap-4">
        {open.length === 0 ? (
          <p className="text-sm text-muted">No scheduled session {need?.courseTitle ? `of ${need.courseTitle} ` : ""}to book on. Schedule one first.</p>
        ) : (
          <Field label="Session" htmlFor="b-session" hint={s ? (s.seatsLeft === null ? "No seat limit" : `${s.seatsLeft} seat${s.seatsLeft === 1 ? "" : "s"} left`) : undefined}>
            <Select id="b-session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
              {open.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.courseTitle}: {when(x)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!need && open.length > 0 && (
          <fieldset className="max-h-64 overflow-y-auto rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">People</legend>
            {people.map((p) => (
              <label key={p.id} className="flex items-center gap-2 py-1 text-sm">
                <input type="checkbox" disabled={booked.has(p.id)} checked={chosen.includes(p.id) || booked.has(p.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
                {p.name} <span className="text-muted">· {p.entityName}</span>
                {booked.has(p.id) && <span className="text-muted">· booked</span>}
              </label>
            ))}
          </fieldset>
        )}
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending || !sessionId || !chosen.length} onClick={() => save.mutate()}>
            Book
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

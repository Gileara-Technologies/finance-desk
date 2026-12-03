import { CATEGORY_LABEL, Hire, NewApplication, NewOffer, OFFER_STATUS_LABEL, PIPELINE, STAGE_LABEL, Stage, VACANCY_STATUS_LABEL, type Application, type EmploymentCategory, type Vacancy } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRightLeft, BadgeCheck, FileSignature, MessageSquareReply, Star, UserPlus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Allowances } from "@/components/hr/PersonPay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, day, today, useVacancy } from "@/lib/hr";
import { VACANCY_TONE } from "./index";

export const Route = createFileRoute("/_app/hr/recruitment/$id")({ component: VacancyPage });

const OFFER_TONE = { pending: "warn", approved: "warn", declined: "danger", withdrawn: "neutral", accepted: "ok", rejected: "danger" } as const;

function VacancyPage() {
  const { id } = Route.useParams();
  const { data: v, isLoading, error } = useVacancy(id);
  const [adding, setAdding] = useState(false);
  const qc = useQueryClient();
  const status = useMutation({
    mutationFn: (s: "open" | "on_hold" | "cancelled") => api("POST /api/hr/vacancies/:id/status", { params: { id }, body: { status: s } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr", "recruit"] }),
  });
  if (isLoading) return <p className="p-8 text-sm text-muted">Loading…</p>;
  if (error || !v) return <p className="p-8 text-sm text-danger">{error?.message ?? "Not found"}</p>;
  const open = v.pipeline.filter((a) => !["hired", "rejected", "withdrawn"].includes(a.stage));
  const closed = v.pipeline.filter((a) => !open.includes(a));
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <Link to="/hr/recruitment" className="inline-flex items-center gap-1 text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Recruitment
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {v.jobTitle}
            <Badge tone={VACANCY_TONE[v.status]}>{VACANCY_STATUS_LABEL[v.status]}</Badge>
          </h1>
          <p className="mt-1 text-sm text-muted">
            {v.entityName} · {CATEGORY_LABEL[v.category as EmploymentCategory] ?? v.category}
            {v.grade && ` · ${v.grade}`} · {v.filled} of {v.headcount} filled · hiring manager {v.hiringManagerName}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {v.can.status && v.status === "open" && (
            <Button variant="secondary" size="sm" onClick={() => status.mutate("on_hold")}>
              Put on hold
            </Button>
          )}
          {v.can.status && v.status === "on_hold" && (
            <Button variant="secondary" size="sm" onClick={() => status.mutate("open")}>
              Reopen
            </Button>
          )}
          {v.can.status && (
            <Button variant="secondary" size="sm" onClick={() => confirm("Cancel this vacancy? Candidates still in progress stay on record.") && status.mutate("cancelled")}>
              Cancel the vacancy
            </Button>
          )}
          {v.can.addCandidates && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <UserPlus className="h-4 w-4" /> Add a candidate
            </Button>
          )}
        </div>
      </div>
      {status.error && <p className="mt-3 text-sm text-danger">{status.error.message}</p>}
      {v.status === "pending" && (
        <p className="mt-4 rounded-lg border border-warn/40 bg-warn/5 p-3 text-sm">
          Waiting for approval. Follow it on{" "}
          <Link to="/hr/approvals" className="text-accent hover:underline">
            HR approvals
          </Link>
          .
        </p>
      )}
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>About the role</CardTitle>
        </CardHeader>
        <CardBody>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted">Why it is needed</dt>
            <dd>{v.reason}</dd>
            <dt className="text-muted">Salary range a month</dt>
            <dd>{v.salaryMin || v.salaryMax ? `${v.salaryMin ? cedis(v.salaryMin) : "?"} to ${v.salaryMax ? cedis(v.salaryMax) : "?"}` : "Not given"}</dd>
            <dt className="text-muted">Budget</dt>
            <dd>{v.budgeted ? "Within the budget" : "Outside the budget"}</dd>
            {v.closesOn && (
              <>
                <dt className="text-muted">Applications close</dt>
                <dd>{day(v.closesOn)}</dd>
              </>
            )}
          </dl>
          {v.description && <p className="mt-4 whitespace-pre-line text-sm">{v.description}</p>}
        </CardBody>
      </Card>
      {v.status !== "pending" && (
        <>
          <div className="mt-6 flex flex-wrap gap-2 text-xs">
            {PIPELINE.map((s) => (
              <span key={s} className="rounded-full border border-border px-3 py-1">
                {STAGE_LABEL[s]} <span className="font-semibold">{v.stages[s] ?? 0}</span>
              </span>
            ))}
          </div>
          <Pipeline title="Candidates" rows={open} vacancy={v} empty={v.can.addCandidates ? "No candidates yet. Add the first one." : "No candidates in progress."} />
          {closed.length > 0 && <Pipeline title="Hired and closed" rows={closed} vacancy={v} empty="" />}
        </>
      )}
      {adding && <AddCandidate vacancyId={v.id} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Pipeline({ title, rows, vacancy, empty }: { title: string; rows: Application[]; vacancy: Vacancy; empty: string }) {
  const [dialog, setDialog] = useState<{ kind: "move" | "offer" | "respond" | "hire"; app: Application } | null>(null);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <span className="text-sm text-muted">{rows.length}</span>
      </CardHeader>
      {rows.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty}</p>}
      <ul>
        {rows.map((a) => (
          <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4 text-sm last:border-0">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{a.name}</span>
                <Badge tone={a.stage === "hired" ? "ok" : a.stage === "rejected" || a.stage === "withdrawn" ? "neutral" : "warn"}>{STAGE_LABEL[a.stage]}</Badge>
                {a.rating && (
                  <span className="inline-flex items-center gap-0.5 text-xs text-muted" title={`Rated ${a.rating} of 5`}>
                    <Star className="h-3.5 w-3.5 fill-current" /> {a.rating}
                  </span>
                )}
                {a.employeeId && (
                  <Link to="/hr/people/$id" params={{ id: a.employeeId }} className="text-xs text-accent hover:underline">
                    {a.employeeId}
                  </Link>
                )}
              </p>
              <p className="mt-1 text-muted">{[a.email, a.phone, a.source && `via ${a.source}`].filter(Boolean).join(" · ")}</p>
              {a.offers.map((o) => (
                <p key={o.id} className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={OFFER_TONE[o.status]}>{OFFER_STATUS_LABEL[o.status]}</Badge>
                  Offer of {cedis(o.gross)} a month from {day(o.startsOn)}
                  {o.outsideBand && <Badge tone="warn">Outside the band</Badge>}
                </p>
              ))}
              <ol className="mt-2 grid gap-0.5 text-xs text-muted">
                {a.events.map((e, i) => (
                  <li key={i}>
                    {day(e.at)} · {STAGE_LABEL[e.stage]}
                    {e.note && `: ${e.note}`} · {e.by}
                  </li>
                ))}
              </ol>
            </div>
            <div className="flex flex-wrap gap-2">
              {a.can.move && (
                <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "move", app: a })}>
                  <ArrowRightLeft className="h-4 w-4" /> Move
                </Button>
              )}
              {a.can.offer && (
                <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "offer", app: a })}>
                  <FileSignature className="h-4 w-4" /> Draft an offer
                </Button>
              )}
              {a.can.respond && (
                <Button size="sm" onClick={() => setDialog({ kind: "respond", app: a })}>
                  <MessageSquareReply className="h-4 w-4" /> Record their answer
                </Button>
              )}
              {a.can.hire && (
                <Button size="sm" onClick={() => setDialog({ kind: "hire", app: a })}>
                  <BadgeCheck className="h-4 w-4" /> Hire
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {dialog?.kind === "move" && <Move app={dialog.app} onClose={() => setDialog(null)} />}
      {dialog?.kind === "offer" && <OfferDialog app={dialog.app} vacancy={vacancy} onClose={() => setDialog(null)} />}
      {dialog?.kind === "respond" && <Respond app={dialog.app} onClose={() => setDialog(null)} />}
      {dialog?.kind === "hire" && <HireDialog app={dialog.app} vacancy={vacancy} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function useDone(onClose: () => void) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["hr"] });
    onClose();
  };
}

function Buttons({ busy, label, onClose, danger }: { busy: boolean; label: string; onClose: () => void; danger?: boolean }) {
  return (
    <div className="flex justify-end gap-2 sm:col-span-2">
      <Button variant="secondary" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy}>
        {label}
      </Button>
    </div>
  );
}

function AddCandidate({ vacancyId, onClose }: { vacancyId: string; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(NewApplication), defaultValues: { firstName: "", lastName: "", email: "", phone: "", source: "", note: "" } });
  const save = useMutation({ mutationFn: (body: NewApplication) => api("POST /api/hr/vacancies/:id/applications", { params: { id: vacancyId }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Add a candidate" description="Someone already known by their email is reused, with their earlier applications.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" htmlFor="c-first" error={e.firstName?.message}>
          <Input id="c-first" {...form.register("firstName")} />
        </Field>
        <Field label="Last name" htmlFor="c-last" error={e.lastName?.message}>
          <Input id="c-last" {...form.register("lastName")} />
        </Field>
        <Field label="Email" htmlFor="c-email" error={e.email?.message}>
          <Input id="c-email" type="email" {...form.register("email")} />
        </Field>
        <Field label="Phone" htmlFor="c-phone">
          <Input id="c-phone" {...form.register("phone")} />
        </Field>
        <Field label="Where they came from" htmlFor="c-source" hint="For example: Referral, LinkedIn, Job board">
          <Input id="c-source" {...form.register("source")} />
        </Field>
        <Field label="Note" htmlFor="c-note">
          <Input id="c-note" {...form.register("note")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Add" onClose={onClose} />
      </form>
    </Dialog>
  );
}

function Move({ app, onClose }: { app: Application; onClose: () => void }) {
  const stages = Stage.options.filter((s) => s !== "offer" && s !== "hired" && s !== app.stage);
  const [stage, setStage] = useState(stages[0]);
  const [rating, setRating] = useState(app.rating ? String(app.rating) : "");
  const [note, setNote] = useState("");
  const save = useMutation({ mutationFn: () => api("POST /api/hr/applications/:id/move", { params: { id: app.id }, body: { stage: stage as never, rating: rating ? Number(rating) : null, note } }), onSuccess: useDone(onClose) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Move ${app.name}`} description="Offers are drafted with their own button; hiring follows an accepted offer.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="To" htmlFor="m-stage">
          <Select id="m-stage" value={stage} onChange={(e) => setStage(e.target.value as typeof stage)}>
            {stages.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Rating" htmlFor="m-rating">
          <Select id="m-rating" value={rating} onChange={(e) => setRating(e.target.value)}>
            <option value="">None</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} of 5
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Note" htmlFor="m-note">
            <Input id="m-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Move" onClose={onClose} />
      </form>
    </Dialog>
  );
}

function OfferDialog({ app, vacancy, onClose }: { app: Application; vacancy: Vacancy; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(NewOffer), defaultValues: { grade: vacancy.grade, basic: "", allowances: [] as { name: string; amount: string }[], startsOn: today(), note: "" } });
  const save = useMutation({ mutationFn: (body: NewOffer) => api("POST /api/hr/applications/:id/offers", { params: { id: app.id }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Offer to ${app.name}`} description="The offer goes through its approval chain: Head of HR and the Company MD, or the CEO when the basic is outside the grade's band.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts on" htmlFor="o-start" error={e.startsOn?.message}>
          <Input id="o-start" type="date" {...form.register("startsOn")} />
        </Field>
        <Field label="Grade" htmlFor="o-grade">
          <Input id="o-grade" {...form.register("grade")} />
        </Field>
        <Field label="Basic a month (GHS)" htmlFor="o-basic" error={e.basic?.message} hint={vacancy.salaryMin || vacancy.salaryMax ? `Range: ${vacancy.salaryMin ?? "?"} to ${vacancy.salaryMax ?? "?"}` : undefined}>
          <Input id="o-basic" inputMode="decimal" {...form.register("basic")} />
        </Field>
        <Field label="Note for the approvers" htmlFor="o-note">
          <Input id="o-note" {...form.register("note")} />
        </Field>
        <Allowances control={form.control as never} register={form.register as never} errors={e.allowances as never} />
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Send for approval" onClose={onClose} />
      </form>
    </Dialog>
  );
}

function Respond({ app, onClose }: { app: Application; onClose: () => void }) {
  const offer = app.offers.find((o) => o.status === "approved")!;
  const [note, setNote] = useState("");
  const done = useDone(onClose);
  const save = useMutation({ mutationFn: (answer: "accepted" | "rejected") => api("POST /api/hr/offers/:id/respond", { params: { id: offer.id }, body: { answer, note } }), onSuccess: done });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${app.name}'s answer`} description={`Offer of ${cedis(offer.gross)} a month from ${day(offer.startsOn)}.`}>
      <div className="grid gap-4">
        <Field label="Note" htmlFor="r-note" hint="For example: Signed copy received">
          <Input id="r-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate("rejected")}>
            Turned it down
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate("accepted")}>
            Accepted
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function HireDialog({ app, vacancy, onClose }: { app: Application; vacancy: Vacancy; onClose: () => void }) {
  const offer = app.offers.find((o) => o.status === "accepted")!;
  const form = useForm({ resolver: zodResolver(Hire), defaultValues: { email: app.email, workLocation: "" } });
  const save = useMutation({ mutationFn: (body: Hire) => api("POST /api/hr/applications/:id/hire", { params: { id: app.id }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Hire ${app.name}`} description={`Adds them as ${vacancy.jobTitle} at ${vacancy.entityName} from ${day(offer.startsOn)}, with ${cedis(offer.gross)} a month from the offer as their starting pay, and starts their onboarding.`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Work email" htmlFor="h-email" error={e.email?.message} hint="Links their record to their Centra sign-in, if they have one">
          <Input id="h-email" type="email" {...form.register("email")} />
        </Field>
        <Field label="Work location" htmlFor="h-loc">
          <Input id="h-loc" {...form.register("workLocation")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <Buttons busy={save.isPending} label="Hire" onClose={onClose} />
      </form>
    </Dialog>
  );
}

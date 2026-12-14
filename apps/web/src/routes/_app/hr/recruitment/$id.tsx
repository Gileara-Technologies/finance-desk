import {
  ADVERT_STATUS_LABEL,
  AdvertInput,
  CATEGORY_LABEL,
  CHANNEL_LABEL,
  CONTRACT_DOC_STATUS_LABEL,
  CONTRACT_TYPE_LABEL,
  ContractType,
  Hire,
  NewApplication,
  NewOffer,
  OFFER_STATUS_LABEL,
  PANEL_RECOMMENDATION_LABEL,
  PIPELINE,
  PanelInput,
  STAGE_LABEL,
  Stage,
  VACANCY_STATUS_LABEL,
  needsEndDate,
  type Application,
  type EmploymentCategory,
  type Vacancy,
} from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRightLeft, BadgeCheck, Briefcase, ExternalLink, FileSignature, FileText, Megaphone, MessageSquareReply, Star, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Allowances } from "@/components/hr/PersonPay";
import { ActionMenu, type ActionMenuItem, EmptyState, FlatSection, InspectorRail, InspectorSection, MetricTile, PageBody, PageHeader, PageShell, SplitCanvas, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, pathFor, saveFile } from "@/lib/api";
import { cedis, day, today, useVacancy } from "@/lib/hr";
import { address } from "@/lib/platform";
import { VACANCY_TONE } from "./index";

export const Route = createFileRoute("/_app/hr/recruitment/$id")({ component: VacancyPage });

const OFFER_TONE = { pending: "warn", approved: "warn", declined: "danger", withdrawn: "neutral", accepted: "ok", rejected: "danger" } as const;

function VacancyPage() {
  const { id } = Route.useParams();
  const { data: v, isLoading, error } = useVacancy(id);
  const [adding, setAdding] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const qc = useQueryClient();
  const status = useMutation({
    mutationFn: (s: "open" | "on_hold" | "cancelled") => api("POST /api/hr/vacancies/:id/status", { params: { id }, body: { status: s } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "recruit"] });
      setConfirmCancel(false);
    },
  });

  if (isLoading)
    return (
      <PageShell>
        <PageHeader title="Vacancy" />
        <PageBody flush>
          <EmptyState compact icon={<Briefcase />} title="Loading vacancy…" />
        </PageBody>
      </PageShell>
    );
  if (error || !v)
    return (
      <PageShell>
        <PageHeader
          title="Vacancy"
          actions={
            <Link to="/hr/recruitment" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
              <ArrowLeft className="h-3.5 w-3.5" /> Recruitment
            </Link>
          }
        />
        <PageBody flush>
          <p className="text-sm text-danger">{error?.message ?? "Not found"}</p>
        </PageBody>
      </PageShell>
    );

  const open = v.pipeline.filter((a) => !["hired", "rejected", "withdrawn"].includes(a.stage));
  const closed = v.pipeline.filter((a) => !open.includes(a));

  const manageItems: ActionMenuItem[] = [];
  if (v.can.status && v.status === "open") {
    manageItems.push({ label: "Put on hold", onSelect: () => status.mutate("on_hold") });
  }
  if (v.can.status && v.status === "on_hold") {
    manageItems.push({ label: "Reopen vacancy", onSelect: () => status.mutate("open") });
  }
  if (v.can.status) {
    manageItems.push({ label: "Cancel vacancy", danger: true, onSelect: () => setConfirmCancel(true) });
  }

  return (
    <PageShell>
      <PageHeader
        title={v.jobTitle}
        subtitle={`${v.entityName} · ${CATEGORY_LABEL[v.category as EmploymentCategory] ?? v.category}${v.grade ? ` · ${v.grade}` : ""} · ${v.filled} of ${v.headcount} filled · hiring manager ${v.hiringManagerName}`}
        badge={<Badge tone={VACANCY_TONE[v.status]}>{VACANCY_STATUS_LABEL[v.status]}</Badge>}
        actions={
          <>
            <Link to="/hr/recruitment" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
              <ArrowLeft className="h-3.5 w-3.5" /> Recruitment
            </Link>
            {manageItems.length > 0 && <ActionMenu label="Manage" size="sm" items={manageItems} />}
            {v.can.addCandidates && (
              <Button size="sm" onClick={() => setAdding(true)}>
                <UserPlus className="h-4 w-4" /> Add candidate
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {status.error && <p className="text-sm text-danger">{status.error.message}</p>}
        {v.status === "pending" && (
          <p className="rounded-lg border border-warn/40 bg-warn/5 px-4 py-3 text-sm">
            Waiting for approval. Follow it on{" "}
            <Link to="/hr/approvals" className="text-accent hover:underline">
              HR approvals
            </Link>
            .
          </p>
        )}

        <StatStrip cols={4}>
          <MetricTile label="Filled" value={`${v.filled} / ${v.headcount}`} tone={v.filled >= v.headcount ? "ok" : "accent"} />
          <MetricTile label="In progress" value={open.length} tone={open.length ? "warn" : "default"} />
          <MetricTile label="Total candidates" value={v.pipeline.length} tone="default" />
          <MetricTile
            label="Advert"
            value={v.advertLive ? "Live" : ADVERT_STATUS_LABEL[v.advertStatus]}
            tone={v.advertLive ? "ok" : "default"}
          />
        </StatStrip>

        <SplitCanvas
          rail={
            <InspectorRail>
              <InspectorSection title="About the role">
                <dl className="grid gap-y-2.5 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Why it is needed</dt>
                    <dd className="mt-0.5 text-text">{v.reason}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Salary range a month</dt>
                    <dd className="mt-0.5 text-text tabular-nums">
                      {v.salaryMin || v.salaryMax ? `${v.salaryMin ? cedis(v.salaryMin) : "?"} to ${v.salaryMax ? cedis(v.salaryMax) : "?"}` : "Not given"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Budget</dt>
                    <dd className="mt-0.5 text-text">{v.budgeted ? "Within the budget" : "Outside the budget"}</dd>
                  </div>
                  {v.closesOn && (
                    <div>
                      <dt className="text-xs text-muted">Applications close</dt>
                      <dd className="mt-0.5 text-text">{day(v.closesOn)}</dd>
                    </div>
                  )}
                </dl>
              </InspectorSection>

              {(v.description || v.requirements) && (
                <InspectorSection title="Role brief">
                  <div className="space-y-4 text-sm">
                    {v.description && <p className="whitespace-pre-line text-text/90">{v.description}</p>}
                    {v.requirements && (
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-muted">Requirements</p>
                        <p className="mt-1 whitespace-pre-line text-text/90">{v.requirements}</p>
                      </div>
                    )}
                  </div>
                </InspectorSection>
              )}
            </InspectorRail>
          }
        >
          {v.status !== "pending" && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                {PIPELINE.map((s) => (
                  <span key={s} className="rounded-full border border-border bg-surface-2/40 px-3 py-1 tabular-nums">
                    {STAGE_LABEL[s]} <span className="font-semibold text-text">{v.stages[s] ?? 0}</span>
                  </span>
                ))}
              </div>
              <Pipeline title="Candidates" rows={open} vacancy={v} empty={v.can.addCandidates ? "No candidates yet. Add the first one." : "No candidates in progress."} />
              {closed.length > 0 && <Pipeline title="Hired and closed" rows={closed} vacancy={v} empty="" />}
            </>
          )}
          {v.status !== "pending" && v.status !== "declined" && <Advert v={v} />}
        </SplitCanvas>

        {adding && <AddCandidate vacancyId={v.id} onClose={() => setAdding(false)} />}

        {confirmCancel && (
          <Dialog
            open
            size="sm"
            onOpenChange={(o) => !o && setConfirmCancel(false)}
            title="Cancel this vacancy"
            description="Candidates still in progress stay on record."
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirmCancel(false)} disabled={status.isPending}>
                  Keep open
                </Button>
                <Button variant="danger" loading={status.isPending} onClick={() => status.mutate("cancelled")}>
                  Cancel vacancy
                </Button>
              </>
            }
          >
            <p className="text-sm text-muted">This closes the vacancy and removes any live advert from Open roles and the careers page.</p>
          </Dialog>
        )}
      </PageBody>
    </PageShell>
  );
}

function Pipeline({ title, rows, vacancy, empty }: { title: string; rows: Application[]; vacancy: Vacancy; empty: string }) {
  const [dialog, setDialog] = useState<{ kind: "move" | "offer" | "respond" | "hire" | "panel"; app: Application } | null>(null);
  return (
    <FlatSection title={title} badge={<Badge>{rows.length}</Badge>}>
      {rows.length === 0 ? (
        <div className="py-4">
          <EmptyState compact icon={<Users />} title={empty} />
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 py-4 text-sm">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-text">{a.name}</span>
                  <Badge tone={a.stage === "hired" ? "ok" : a.stage === "rejected" || a.stage === "withdrawn" ? "neutral" : "warn"}>{STAGE_LABEL[a.stage]}</Badge>
                  {a.rating && (
                    <span className="inline-flex items-center gap-0.5 text-xs text-muted tabular-nums" title={`Rated ${a.rating} of 5`}>
                      <Star className="h-3.5 w-3.5 fill-current" /> {a.rating}
                    </span>
                  )}
                  {a.employeeId && (
                    <Link to="/hr/people/$id" params={{ id: a.employeeId }} className="text-xs text-accent hover:underline">
                      {a.employeeId}
                    </Link>
                  )}
                </p>
                <p className="mt-1 text-muted">
                  <Badge className="mr-2">{CHANNEL_LABEL[a.channel]}</Badge>
                  {[a.email, a.phone, a.channel === "added" && a.source && `via ${a.source}`].filter(Boolean).join(" · ")}
                </p>
                {a.note && a.channel !== "added" && <p className="mt-1 whitespace-pre-line">“{a.note}”</p>}
                {a.cv && <CvButton app={a} />}
                {a.panel.length > 0 && (
                  <div className="mt-2 rounded-md border border-border bg-surface-2/35 p-2.5 text-xs">
                    <p className="font-medium text-text">
                      Interview panel{a.panel[0].interviewOn && `, ${day(a.panel[0].interviewOn)}`}
                      {a.panel.some((p) => p.score) && ` · average ${(a.panel.filter((p) => p.score).reduce((t, p) => t + (p.score ?? 0), 0) / a.panel.filter((p) => p.score).length).toFixed(1)} of 5`}
                    </p>
                    <ul className="mt-1 grid gap-1">
                      {a.panel.map((p) => (
                        <li key={p.id}>
                          <span className="font-medium">{p.name}</span>:{" "}
                          {p.submittedAt ? (
                            <>
                              {p.score} of 5, {p.recommendation ? PANEL_RECOMMENDATION_LABEL[p.recommendation].toLowerCase() : ""}
                              {p.notes && <span className="block whitespace-pre-line text-muted">{p.notes}</span>}
                            </>
                          ) : (
                            <span className="text-muted">not scored yet</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {a.contractDoc && (
                  <p className="mt-1 text-xs">
                    Contract{" "}
                    <Link to="/hr/documents/$id" params={{ id: a.contractDoc.id }} className="font-mono text-accent hover:underline">
                      {a.contractDoc.reference}
                    </Link>{" "}
                    · {CONTRACT_DOC_STATUS_LABEL[a.contractDoc.status]}
                  </p>
                )}
                {a.offers.map((o) => (
                  <p key={o.id} className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={OFFER_TONE[o.status]}>{OFFER_STATUS_LABEL[o.status]}</Badge>
                    <span className="tabular-nums">Offer of {cedis(o.gross)} a month from {day(o.startsOn)}</span>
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
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Move
                  </Button>
                )}
                {a.can.panel && (
                  <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "panel", app: a })}>
                    <Users className="h-3.5 w-3.5" /> {a.panel.length ? "Change panel" : "Panel"}
                  </Button>
                )}
                {a.can.offer && (
                  <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "offer", app: a })}>
                    <FileSignature className="h-3.5 w-3.5" /> Draft offer
                  </Button>
                )}
                {a.can.respond && (
                  <Button size="sm" onClick={() => setDialog({ kind: "respond", app: a })}>
                    <MessageSquareReply className="h-3.5 w-3.5" /> Record answer
                  </Button>
                )}
                {a.can.hire && (
                  <Button size="sm" onClick={() => setDialog({ kind: "hire", app: a })}>
                    <BadgeCheck className="h-3.5 w-3.5" /> Hire
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog?.kind === "move" && <Move app={dialog.app} onClose={() => setDialog(null)} />}
      {dialog?.kind === "offer" && <OfferDialog app={dialog.app} vacancy={vacancy} onClose={() => setDialog(null)} />}
      {dialog?.kind === "respond" && <Respond app={dialog.app} onClose={() => setDialog(null)} />}
      {dialog?.kind === "hire" && <HireDialog app={dialog.app} vacancy={vacancy} onClose={() => setDialog(null)} />}
      {dialog?.kind === "panel" && <PanelDialog app={dialog.app} onClose={() => setDialog(null)} />}
    </FlatSection>
  );
}

function useDone(onClose: () => void) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["hr"] });
    onClose();
  };
}

function AddCandidate({ vacancyId, onClose }: { vacancyId: string; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(NewApplication), defaultValues: { firstName: "", lastName: "", email: "", phone: "", source: "", note: "" } });
  const save = useMutation({ mutationFn: (body: NewApplication) => api("POST /api/hr/vacancies/:id/applications", { params: { id: vacancyId }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title="Add a candidate"
      description="Someone already known by their email is reused, with their earlier applications."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="add-candidate-form" loading={save.isPending}>
            Add candidate
          </Button>
        </>
      }
    >
      <form id="add-candidate-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Move ${app.name}`}
      description="Offers are drafted with their own button; hiring follows an accepted offer."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="move-candidate-form" loading={save.isPending}>
            Move
          </Button>
        </>
      }
    >
      <form
        id="move-candidate-form"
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
      </form>
    </Dialog>
  );
}

function OfferDialog({ app, vacancy, onClose }: { app: Application; vacancy: Vacancy; onClose: () => void }) {
  const form = useForm({ resolver: zodResolver(NewOffer), defaultValues: { grade: vacancy.grade, basic: "", allowances: [] as { name: string; amount: string }[], startsOn: today(), note: "" } });
  const save = useMutation({ mutationFn: (body: NewOffer) => api("POST /api/hr/applications/:id/offers", { params: { id: app.id }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={`Offer to ${app.name}`}
      description="The offer goes through its approval chain: Head of HR and the Company MD, or the CEO when the basic is outside the grade's band."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="offer-candidate-form" loading={save.isPending}>
            Send for approval
          </Button>
        </>
      }
    >
      <form id="offer-candidate-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={`${app.name}'s answer`}
      description={`Offer of ${cedis(offer.gross)} a month from ${day(offer.startsOn)}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate("rejected")}>
              Turned it down
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate("accepted")}>
              Accepted
            </Button>
          </div>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Note" htmlFor="r-note" hint="For example: Signed copy received">
          <Input id="r-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
      </div>
    </Dialog>
  );
}

function HireDialog({ app, vacancy, onClose }: { app: Application; vacancy: Vacancy; onClose: () => void }) {
  const offer = app.offers.find((o) => o.status === "accepted")!;
  const internal = Boolean(app.internalEmployeeId);
  const form = useForm({ resolver: zodResolver(Hire), defaultValues: { email: app.email, workLocation: "", contractType: (vacancy.category === "contract" ? "fixed_term" : "permanent") as ContractType, endsOn: "", probationMonths: internal ? 0 : 6 } });
  const save = useMutation({ mutationFn: (body: Hire) => api("POST /api/hr/applications/:id/hire", { params: { id: app.id }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  const type = form.watch("contractType") as ContractType;
  const description = internal
    ? `Moves them into ${vacancy.jobTitle} at ${vacancy.entityName} from ${day(offer.startsOn)} with ${cedis(offer.gross)} a month from the offer, and sends them a contract amendment to sign in Centra.`
    : `Adds them as ${vacancy.jobTitle} at ${vacancy.entityName} from ${day(offer.startsOn)} with ${cedis(offer.gross)} a month from the offer, and emails them the new contract to sign by link. Signing starts their onboarding.`;
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Hire ${app.name}`}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hire-candidate-form" loading={save.isPending}>
            Hire and send contract
          </Button>
        </>
      }
    >
      <form id="hire-candidate-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        {!internal && (
          <Field label="Email for the contract" htmlFor="h-email" error={e.email?.message} hint="The signing link goes here. It also links their record to a Centra sign-in, if they have one.">
            <Input id="h-email" type="email" {...form.register("email")} />
          </Field>
        )}
        <Field label="Work location" htmlFor="h-loc">
          <Input id="h-loc" {...form.register("workLocation")} />
        </Field>
        {!internal && (
          <>
            <Field label="Contract type" htmlFor="h-type">
              <Select id="h-type" {...form.register("contractType")}>
                {ContractType.options.map((t) => (
                  <option key={t} value={t}>
                    {CONTRACT_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </Field>
            {needsEndDate(type) && (
              <Field label="Contract ends on" htmlFor="h-end" error={e.endsOn?.message}>
                <Input id="h-end" type="date" {...form.register("endsOn")} />
              </Field>
            )}
            <Field label="Probation (months)" htmlFor="h-prob" error={e.probationMonths?.message}>
              <Input id="h-prob" type="number" min={0} max={12} {...form.register("probationMonths")} />
            </Field>
          </>
        )}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function CvButton({ app }: { app: Application }) {
  const open = useMutation({ mutationFn: () => saveFile(pathFor("/api/hr/applications/:id/cv", { id: app.id }), {}, app.cv?.name ?? "CV") });
  return (
    <p className="mt-1 text-xs">
      <button type="button" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => open.mutate()} disabled={open.isPending}>
        <FileText className="h-3.5 w-3.5" /> {app.cv?.name} ({Math.max(1, Math.round((app.cv?.size ?? 0) / 1024))} KB)
      </button>
      {open.error && <span className="ml-2 text-danger">{open.error.message}</span>}
    </p>
  );
}

function PanelDialog({ app, onClose }: { app: Application; onClose: () => void }) {
  const [emails, setEmails] = useState(app.panel.map((p) => p.interviewer).join("\n"));
  const [on, setOn] = useState(app.panel[0]?.interviewOn ?? "");
  const [problem, setProblem] = useState("");
  const save = useMutation({ mutationFn: (body: PanelInput) => api("POST /api/hr/applications/:id/panel", { params: { id: app.id }, body }), onSuccess: useDone(onClose) });
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Interview panel for ${app.name}`}
      description="Each interviewer is told, sees the CV, and records a score and notes under My interviews. Someone taken off before they scored is removed; scores already in stay."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="panel-form" loading={save.isPending}>
            Save panel
          </Button>
        </>
      }
    >
      <form
        id="panel-form"
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          const body = { interviewers: emails.split(/[\s,;]+/).filter(Boolean), interviewOn: on };
          const checked = PanelInput.safeParse(body);
          if (!checked.success) return setProblem(checked.error.issues[0].message);
          setProblem("");
          save.mutate(body);
        }}
      >
        <Field label="Interviewers" htmlFor="p-emails" hint="Their Centra sign-in emails, one to a line" error={problem || undefined}>
          <Textarea id="p-emails" rows={4} value={emails} onChange={(ev) => setEmails(ev.target.value)} />
        </Field>
        <Field label="Interview date" htmlFor="p-on">
          <Input id="p-on" type="date" value={on} onChange={(ev) => setOn(ev.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

/** The advert: written and published by HR, shown under Open roles and on the careers page. */
function Advert({ v }: { v: Vacancy }) {
  const [editing, setEditing] = useState(false);
  const [confirmDown, setConfirmDown] = useState(false);
  const qc = useQueryClient();
  const down = useMutation({
    mutationFn: () => api("POST /api/hr/vacancies/:id/advert/down", { params: { id: v.id }, body: { note: "" } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "recruit"] });
      setConfirmDown(false);
    },
  });
  const a = v.advert;
  const careers = new URL(address(v.careersPath), window.location.href).href;
  const internalOnly = a.internalUntil && a.internalUntil > today();
  return (
    <FlatSection
      title="Advert"
      icon={<Megaphone />}
      badge={<Badge tone={v.advertLive ? "ok" : v.advertStatus === "draft" ? "warn" : "neutral"}>{v.advertLive ? "Advertised" : v.advertStatus === "published" ? "Not showing" : ADVERT_STATUS_LABEL[v.advertStatus]}</Badge>}
      action={
        <>
          {v.can.advert && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              {v.advertStatus === "none" ? "Write advert" : "Change"}
            </Button>
          )}
          {v.can.advert && v.advertStatus === "published" && (
            <Button size="sm" variant="ghost" onClick={() => setConfirmDown(true)}>
              Take down
            </Button>
          )}
        </>
      }
      padded
    >
      {v.advertStatus === "none" ? (
        <p className="text-sm text-muted">{v.can.advert ? "Write the advert, then publish it to Open roles and the careers page." : "HR has not written the advert yet."}</p>
      ) : (
        <div className="grid gap-3 text-sm">
          {v.advertLive && (
            <p className="text-muted">
              Showing under{" "}
              <Link to="/hr/open-roles" className="text-accent hover:underline">
                Open roles
              </Link>
              {internalOnly ? (
                <> inside the group only, until {day(a.internalUntil!)}; then on the careers page too.</>
              ) : (
                <>
                  {" "}
                  and on the careers page:{" "}
                  <a href={careers} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                    {careers} <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </p>
          )}
          {v.advertStatus === "published" && !v.advertLive && <p className="text-warn">Published, but not showing: the role is {v.status === "on_hold" ? "on hold" : "past its closing date"}.</p>}
          {v.advertStatus === "down" && a.downNote && <p className="text-muted">Taken down: {a.downNote}</p>}
          <p className="whitespace-pre-line">{a.summary}</p>
          {a.duties && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What the role does</p>
              <p className="mt-1 whitespace-pre-line">{a.duties}</p>
            </div>
          )}
          {a.requirements && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What we are looking for</p>
              <p className="mt-1 whitespace-pre-line">{a.requirements}</p>
            </div>
          )}
        </div>
      )}
      {down.error && <p className="mt-2 text-sm text-danger">{down.error.message}</p>}
      {editing && <AdvertDialog v={v} onClose={() => setEditing(false)} />}
      {confirmDown && (
        <Dialog
          open
          size="sm"
          onOpenChange={(o) => !o && setConfirmDown(false)}
          title="Take advert down"
          description="It will be removed from Open roles and the company careers page."
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDown(false)} disabled={down.isPending}>
                Keep live
              </Button>
              <Button variant="danger" loading={down.isPending} onClick={() => down.mutate()}>
                Take down
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">You can edit and republish this advert again later if the vacancy stays open.</p>
        </Dialog>
      )}
    </FlatSection>
  );
}

function AdvertDialog({ v, onClose }: { v: Vacancy; onClose: () => void }) {
  const a = v.advert;
  const form = useForm({
    resolver: zodResolver(AdvertInput),
    defaultValues: {
      summary: a.summary || v.description.slice(0, 1500),
      duties: a.duties,
      requirements: a.requirements || v.requirements,
      howToApply: a.howToApply,
      location: a.location,
      internalUntil: a.internalUntil ?? "",
      publish: false,
    },
  });
  const save = useMutation({ mutationFn: (body: AdvertInput) => api("PUT /api/hr/vacancies/:id/advert", { params: { id: v.id }, body }), onSuccess: useDone(onClose) });
  const e = form.formState.errors;
  const published = v.advertStatus === "published";
  const submit = (publish: boolean) => form.handleSubmit((body) => save.mutate({ ...body, publish }))();
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={`Advert for ${v.jobTitle}`}
      description="What applicants read under Open roles and on the company's careers page. Pay is not shown."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <div className="flex items-center gap-2">
            {!published && (
              <Button variant="secondary" disabled={save.isPending} onClick={() => submit(false)}>
                Save draft
              </Button>
            )}
            <Button loading={save.isPending} disabled={!published && v.status !== "open"} onClick={() => submit(!published)}>
              {published ? "Save" : "Publish"}
            </Button>
          </div>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          submit(!published);
        }}
      >
        <div className="sm:col-span-2">
          <Field label="Summary" htmlFor="a-sum" error={e.summary?.message} hint="A few lines on the role and the team">
            <Textarea id="a-sum" rows={3} {...form.register("summary")} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="What the role does" htmlFor="a-duties">
            <Textarea id="a-duties" rows={4} {...form.register("duties")} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="What we are looking for" htmlFor="a-req">
            <Textarea id="a-req" rows={4} {...form.register("requirements")} />
          </Field>
        </div>
        <Field label="Location" htmlFor="a-loc" hint="For example: Accra, hybrid">
          <Input id="a-loc" {...form.register("location")} />
        </Field>
        <Field label={v.internalFirst ? "Inside the group only until" : "Inside the group only until (optional)"} htmlFor="a-until" error={e.internalUntil?.message} hint={v.internalFirst ? "The request asked to advertise inside first" : "Leave empty to show it on the careers page at once"}>
          <Input id="a-until" type="date" {...form.register("internalUntil")} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="How to apply" htmlFor="a-how" hint="Anything beyond the form: what to say in the note, documents to bring">
            <Input id="a-how" {...form.register("howToApply")} />
          </Field>
        </div>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

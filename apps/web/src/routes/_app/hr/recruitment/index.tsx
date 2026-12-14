import { ADVERT_STATUS_LABEL, CATEGORY_LABEL, EmploymentCategory, NewVacancy, VACANCY_STATUS_LABEL, type VacancyList, type VacancyStatus } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Briefcase, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import { cedis, day, useHrOptions, useVacancies } from "@/lib/hr";
import { address } from "@/lib/platform";

export const Route = createFileRoute("/_app/hr/recruitment/")({ component: Recruitment });

export const VACANCY_TONE: Record<VacancyStatus, "ok" | "warn" | "danger" | "neutral"> = { pending: "warn", open: "ok", on_hold: "neutral", filled: "neutral", cancelled: "neutral", declined: "danger" };

/** Vacancies this person asked for, hires for, or keeps HR records for. */
function Recruitment() {
  const { data, isLoading, error } = useVacancies();
  const [asking, setAsking] = useState(false);
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const all = data?.vacancies ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (v) =>
        v.jobTitle.toLowerCase().includes(q) ||
        v.entityName.toLowerCase().includes(q) ||
        v.hiringManagerName.toLowerCase().includes(q) ||
        (v.grade ?? "").toLowerCase().includes(q),
    );
  }, [data?.vacancies, search]);

  const liveAll = data?.vacancies.filter((v) => v.status === "pending" || v.status === "open" || v.status === "on_hold") ?? [];
  const pastAll = data?.vacancies.filter((v) => !liveAll.includes(v)) ?? [];
  const live = filtered.filter((v) => v.status === "pending" || v.status === "open" || v.status === "on_hold");
  const past = filtered.filter((v) => !live.includes(v));

  return (
    <PageShell>
      <PageHeader
        title="Recruitment"
        subtitle="A role opens once its approval chain agrees. HR publishes the advert inside Centra and on the company's careers page; applications land here, go to an interview panel and an offer."
        actions={
          <>
            <Link to="/hr/open-roles" className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
              Open roles
            </Link>
            <Link to="/hr/interviews" className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
              My interviews
            </Link>
            {data && data.canAsk.length > 0 && (
              <Button size="sm" onClick={() => setAsking(true)}>
                <Plus className="h-4 w-4" /> Request role
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact icon={<Briefcase />} title="Loading vacancies…" />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Open & waiting" value={liveAll.length} tone={liveAll.length ? "accent" : "default"} />
              <MetricTile label="Filled & closed" value={pastAll.length} tone="default" />
              <MetricTile label="Total candidates" value={liveAll.reduce((n, v) => n + v.applications, 0)} hint="In active roles" tone="default" />
            </StatStrip>

            <FilterBar>
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search vacancies, company, or manager…"
                  className="pl-8"
                  aria-label="Search vacancies"
                />
              </div>
            </FilterBar>

            <List title="Open and waiting" rows={live} empty={search.trim() ? "No active vacancies match your search." : "No vacancies are open or waiting."} />
            {past.length > 0 && <List title="Filled and closed" rows={past} empty="" />}
            {data.careersPages.length > 0 && <Websites pages={data.careersPages} />}
          </>
        )}
        {asking && data && <Ask units={data.canAsk} onClose={() => setAsking(false)} />}
      </PageBody>
    </PageShell>
  );
}

/** Where each company's published roles appear, and the lines its website adds to show them. */
function Websites({ pages }: { pages: VacancyList["careersPages"] }) {
  const absolute = (path: string) => new URL(address(path), window.location.href).href;
  const [copied, setCopied] = useState("");
  const copy = async (companyId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(companyId);
    } catch {
      setCopied("");
    }
  };
  return (
    <FlatSection title="On the companies' websites" padded>
      <div className="space-y-5">
        <p className="text-sm text-muted">
          Roles published on the careers page show on the company's own website when its careers page has these two lines. Applications, with the CV, come straight here. Give them to whoever looks after the website; nothing needs posting there again.
        </p>
        {pages.map((p) => {
          const snippet = `<div data-centra-careers="${p.companyId}"></div>
<script src="${absolute("/careers/embed.js")}" async></script>`;
          return (
            <div key={p.companyId} className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-medium text-text">{p.company}</h3>
                <a href={absolute(`/careers/${p.companyId}`)} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">
                  Centra's own page for it
                </a>
              </div>
              <pre className="overflow-x-auto rounded-md border border-border bg-surface-2/60 p-3 text-xs">{snippet}</pre>
              <Button variant="secondary" size="sm" onClick={() => copy(p.companyId, snippet)}>
                {copied === p.companyId ? "Copied" : "Copy the lines"}
              </Button>
            </div>
          );
        })}
      </div>
    </FlatSection>
  );
}

function List({ title, rows, empty }: { title: string; rows: VacancyList["vacancies"]; empty: string }) {
  return (
    <FlatSection title={title} badge={<Badge>{rows.length}</Badge>}>
      {rows.length === 0 ? (
        <div className="py-4">
          <EmptyState compact icon={<Briefcase />} title={empty} />
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((v) => (
            <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 py-3.5 text-sm">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <Link to="/hr/recruitment/$id" params={{ id: v.id }} className="font-medium text-text hover:text-accent hover:underline">
                    {v.jobTitle}
                    {v.headcount > 1 && ` × ${v.headcount}`}
                  </Link>
                  <Badge tone={VACANCY_TONE[v.status]}>{VACANCY_STATUS_LABEL[v.status]}</Badge>
                  {!v.budgeted && <Badge tone="warn">Outside the budget</Badge>}
                  {(v.status === "open" || v.status === "on_hold") && <Badge tone={v.advertLive ? "ok" : "neutral"}>{v.advertLive ? "Advertised" : ADVERT_STATUS_LABEL[v.advertStatus]}</Badge>}
                </p>
                <p className="mt-1 text-muted">
                  {v.entityName}
                  {v.grade && ` · ${v.grade}`} · hiring manager {v.hiringManagerName}
                  {v.closesOn && ` · closes ${day(v.closesOn)}`}
                </p>
              </div>
              <div className="text-right text-xs text-muted tabular-nums">
                <p>
                  {v.applications} candidate{v.applications === 1 ? "" : "s"}
                  {v.headcount > 1 && ` · ${v.filled} of ${v.headcount} filled`}
                </p>
                {(v.stages.interview || v.stages.offer) && (
                  <p>
                    {v.stages.interview ? `${v.stages.interview} at interview` : ""}
                    {v.stages.interview && v.stages.offer ? " · " : ""}
                    {v.stages.offer ? `${v.stages.offer} at offer` : ""}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </FlatSection>
  );
}

function Ask({ units, onClose }: { units: VacancyList["canAsk"]; onClose: () => void }) {
  const options = useHrOptions().data;
  const form = useForm({
    resolver: zodResolver(NewVacancy),
    defaultValues: {
      entityId: units[0]?.id ?? "",
      departmentCode: "",
      jobTitle: "",
      category: "permanent" as const,
      grade: "",
      headcount: 1,
      budgeted: true,
      salaryMin: "",
      salaryMax: "",
      description: "",
      reason: "",
      hiringManager: "",
      closesOn: "",
      positionId: "",
      requirements: "",
      internalFirst: false,
    },
  });
  const values = form.watch();
  const positions = (options?.positions ?? []).filter((p) => p.entityId === values.entityId);
  const pickPosition = (id: string) => {
    form.setValue("positionId", id);
    const p = positions.find((x) => x.id === id);
    if (p) {
      form.setValue("jobTitle", p.title);
      if (p.grade) form.setValue("grade", p.grade);
    }
  };
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: (body: NewVacancy) => api("POST /api/hr/vacancies", { body }),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ["hr"] });
      navigate({ to: "/hr/recruitment/$id", params: { id: v.id } });
    },
  });

  const e = form.formState.errors;
  const selectedUnit = units.find((u) => u.id === values.entityId)?.name ?? "—";
  const selectedDept = options?.departments.find((d) => d.code === values.departmentCode)?.name;

  const steps: StepModalStep[] = [
    {
      id: "role-unit",
      title: "Role & Unit",
      subtitle: "Choose the company, position, job title, and headcount.",
      validate: () => {
        const v = form.getValues();
        if (!v.entityId) return "Choose a company or unit.";
        if (!v.jobTitle.trim()) return "Enter a job title.";
        if (!v.headcount || Number(v.headcount) < 1) return "Headcount must be at least 1.";
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Where" htmlFor="v-entity" error={e.entityId?.message}>
            <Select id="v-entity" {...form.register("entityId", { onChange: () => form.setValue("positionId", "") })}>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Position" htmlFor="v-pos" hint={positions.length ? "An existing position, or a new one" : "A new position is made when the request is approved"}>
            <Select id="v-pos" value={values.positionId ?? ""} onChange={(ev) => pickPosition(ev.target.value)}>
              <option value="">A new position</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.grade && ` (${p.grade})`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Job title" htmlFor="v-title" error={e.jobTitle?.message}>
            <Input id="v-title" {...form.register("jobTitle")} />
          </Field>
          <Field label="Department" htmlFor="v-dept">
            <Select id="v-dept" {...form.register("departmentCode")}>
              <option value="">None</option>
              {options?.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Category" htmlFor="v-cat">
            <Select id="v-cat" {...form.register("category")}>
              {EmploymentCategory.options.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Grade" htmlFor="v-grade">
            <Input id="v-grade" {...form.register("grade")} />
          </Field>
          <Field label="How many" htmlFor="v-count" error={e.headcount?.message}>
            <Input id="v-count" type="number" min={1} {...form.register("headcount")} />
          </Field>
          <Field label="Hiring manager" htmlFor="v-mgr" error={e.hiringManager?.message} hint="Their email. Leave empty if it is you.">
            <Input id="v-mgr" type="email" {...form.register("hiringManager")} />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" {...form.register("budgeted")} /> The role is in this year's budget
          </label>
        </div>
      ),
    },
    {
      id: "details-requirements",
      title: "Details & Requirements",
      subtitle: "Specify compensation range, justification, and role expectations.",
      validate: () => {
        const parsed = NewVacancy.safeParse(form.getValues());
        if (!parsed.success) {
          return parsed.error.issues[0]?.message ?? "Check the required fields.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Salary from (GHS a month)" htmlFor="v-min" error={e.salaryMin?.message}>
            <Input id="v-min" inputMode="decimal" {...form.register("salaryMin")} />
          </Field>
          <Field label="Salary to (GHS a month)" htmlFor="v-max" error={e.salaryMax?.message}>
            <Input id="v-max" inputMode="decimal" {...form.register("salaryMax")} />
          </Field>
          <Field label="Applications close on" htmlFor="v-close">
            <Input id="v-close" type="date" {...form.register("closesOn")} />
          </Field>
          <div className="flex items-end pb-1.5">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" {...form.register("internalFirst")} /> Advertise inside the group first
            </label>
          </div>
          <div className="sm:col-span-2">
            <Field label="Why the role is needed" htmlFor="v-reason" error={e.reason?.message}>
              <Input id="v-reason" {...form.register("reason")} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Job description" htmlFor="v-desc">
              <Textarea id="v-desc" rows={4} {...form.register("description")} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Requirements" htmlFor="v-req" hint="Qualifications, experience and skills the person needs">
              <Textarea id="v-req" rows={3} {...form.register("requirements")} />
            </Field>
          </div>
        </div>
      ),
    },
    {
      id: "review-publish",
      title: "Review & Publish",
      subtitle: "Confirm the vacancy request before sending it to the approval chain.",
      content: (
        <div className="space-y-4 text-sm">
          <dl className="grid gap-x-6 gap-y-2.5 rounded-lg border border-border bg-surface-2/35 p-4 sm:grid-cols-[150px_1fr]">
            <dt className="text-muted">Role</dt>
            <dd className="font-medium text-text">
              {values.jobTitle || "—"}
              {Number(values.headcount) > 1 ? ` × ${values.headcount}` : ""}
            </dd>
            <dt className="text-muted">Company / Unit</dt>
            <dd>{selectedUnit}{selectedDept ? ` · ${selectedDept}` : ""}</dd>
            <dt className="text-muted">Category & Grade</dt>
            <dd>
              {CATEGORY_LABEL[values.category as EmploymentCategory] ?? values.category}
              {values.grade ? ` · ${values.grade}` : ""}
            </dd>
            <dt className="text-muted">Budget</dt>
            <dd>{values.budgeted ? "Within this year's budget" : "Outside this year's budget (requires CEO approval)"}</dd>
            <dt className="text-muted">Monthly salary</dt>
            <dd className="tabular-nums">
              {values.salaryMin || values.salaryMax
                ? `${values.salaryMin ? cedis(values.salaryMin) : "?"} to ${values.salaryMax ? cedis(values.salaryMax) : "?"}`
                : "Not specified"}
            </dd>
            {values.hiringManager && (
              <>
                <dt className="text-muted">Hiring manager</dt>
                <dd>{values.hiringManager}</dd>
              </>
            )}
            {values.closesOn && (
              <>
                <dt className="text-muted">Closes on</dt>
                <dd>{day(values.closesOn)}</dd>
              </>
            )}
            <dt className="text-muted">Visibility</dt>
            <dd>{values.internalFirst ? "Advertise inside the group first" : "Publish to careers page once approved"}</dd>
            <dt className="text-muted">Justification</dt>
            <dd>{values.reason || "—"}</dd>
          </dl>
          {values.description && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Job description</p>
              <p className="mt-1 whitespace-pre-line text-text/85">{values.description}</p>
            </div>
          )}
          {values.requirements && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Requirements</p>
              <p className="mt-1 whitespace-pre-line text-text/85">{values.requirements}</p>
            </div>
          )}
          {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        </div>
      ),
    },
  ];

  const handleFinish = async () => {
    const parsed = NewVacancy.safeParse(form.getValues());
    if (!parsed.success) return;
    await save.mutateAsync(parsed.data);
  };

  return (
    <StepModal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="Request a role"
      description="It goes to HR, Finance and the Company MD (the CEO when it is outside the budget). Once approved, HR writes and publishes the advert."
      steps={steps}
      finishLabel="Send for approval"
      loading={save.isPending}
      onFinish={handleFinish}
    />
  );
}

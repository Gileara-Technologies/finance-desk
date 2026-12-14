import { CATEGORY_LABEL, NewEmployee, type EmploymentCategory } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ArrowLeft, ArrowRight, Check, ChevronRight, Lock, UserPlus } from "lucide-react";
import { Fragment, useState } from "react";
import { useForm } from "react-hook-form";
import { EmptyState, FlatSection, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { day, hrKeys, today, useHrOptions } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/people/new")({ component: AddEmployee });

const STEPS = [
  { id: "identity", title: "Identity & Contact", subtitle: "Legal name and work contact details." },
  { id: "role", title: "Role & Reporting", subtitle: "Employing company, position, job title, and department." },
  { id: "start", title: "Pay & Start", subtitle: "Start date, employment category, and work location." },
  { id: "review", title: "Review & Save", subtitle: "Confirm details before Centra issues the next staff ID." },
] as const;

/** Add an employee and their first job via a 4-step wizard. Centra issues the staff ID. */
function AddEmployee() {
  const options = useHrOptions().data;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);
  const first = options?.units.find((u) => u.canAdd)?.id ?? "";

  const form = useForm({
    resolver: zodResolver(NewEmployee),
    values: {
      firstName: "",
      lastName: "",
      otherNames: "",
      preferredName: "",
      email: "",
      workPhone: "",
      joinedOn: today(),
      formerIds: [],
      entityId: first,
      orgUnitId: "",
      departmentCode: "",
      positionId: "",
      jobTitle: "",
      category: "probation" as EmploymentCategory,
      workLocation: "",
    },
    resetOptions: { keepDirtyValues: true },
  });

  const save = useMutation({
    mutationFn: (body: NewEmployee) => api("POST /api/hr/people", { body }),
    onSuccess: (saved) => {
      qc.setQueryData(hrKeys.person(saved.id), saved);
      qc.invalidateQueries({ queryKey: ["hr", "people"] });
      navigate({ to: "/hr/people/$id", params: { id: saved.id } });
    },
  });

  const e = form.formState.errors;
  const values = form.watch();

  const addable = options?.units.filter((u) => u.canAdd) ?? [];
  const companies = addable.filter((u) => u.path.length <= 2);
  const selectedUnit = addable.find((u) => u.id === values.entityId);
  const selectedCompany =
    selectedUnit && selectedUnit.path.length >= 3
      ? companies.find((c) => c.path.length === 2 && c.path[1] === selectedUnit.path[1]) ?? selectedUnit
      : selectedUnit ?? null;
  const childComponents =
    selectedCompany && selectedCompany.path.length === 2
      ? addable.filter((u) => u.path.length >= 3 && u.path[1] === selectedCompany.path[1])
      : [];
  const selectedComponentId = selectedUnit && selectedUnit.path.length >= 3 ? selectedUnit.id : "";
  const matchIds = new Set([values.entityId, selectedCompany?.id].filter(Boolean) as string[]);
  const orgUnits = options?.orgUnits.filter((o) => matchIds.has(o.entityId)) ?? [];
  const positions = options?.positions.filter((p) => matchIds.has(p.entityId)) ?? [];

  if (options && !options.units.some((u) => u.canAdd)) {
    return (
      <PageShell>
        <PageHeader icon={<UserPlus />} title="Add employee" />
        <PageBody flush maxWidth="3xl">
          <EmptyState title="Permission required" description="Adding employees needs the HR officer or HR admin role on a company." />
        </PageBody>
      </PageShell>
    );
  }

  const handleNext = async () => {
    setStepError(null);
    if (step === 0) {
      const ok = await form.trigger(["firstName", "lastName", "email"]);
      if (!ok) {
        setStepError("Enter the employee's first name, last name, and a valid email (if provided).");
        return;
      }
    } else if (step === 1) {
      const ok = await form.trigger(["entityId", "jobTitle"]);
      if (!ok) {
        setStepError("Choose the employing company and enter a job title.");
        return;
      }
    } else if (step === 2) {
      const ok = await form.trigger(["joinedOn", "category"]);
      if (!ok) {
        setStepError("Enter a valid start date and employment category.");
        return;
      }
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const deptName = options?.departments.find((d) => d.code === values.departmentCode)?.name;
  const orgUnitName = orgUnits.find((o) => o.id === values.orgUnitId)?.name;
  const positionTitle = positions.find((p) => p.id === values.positionId)?.title;

  return (
    <PageShell>
      <PageHeader
        icon={<UserPlus />}
        title="Add employee"
        subtitle="Centra issues the next staff ID. Date of birth, identification, bank and pay go in the restricted vault."
        actions={
          <Link to="/hr/people" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2">
            <ArrowLeft className="h-3.5 w-3.5" /> People
          </Link>
        }
      />
      <PageBody flush maxWidth="3xl">
        {/* Step rail */}
        <nav aria-label="Progress" className="flex items-center gap-1.5 overflow-x-auto border-b border-border pb-4">
          {STEPS.map((s, index) => {
            const isCompleted = index < step;
            const isCurrent = index === step;
            const badge = (
              <span
                className={cn(
                  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors",
                  isCurrent && "bg-primary text-white",
                  isCompleted && "bg-success/15 text-success",
                  !isCurrent && !isCompleted && "border border-border bg-surface-2 text-muted",
                )}
              >
                {isCompleted ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
              </span>
            );
            return (
              <Fragment key={s.id}>
                {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted/60" aria-hidden="true" />}
                {isCompleted ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStepError(null);
                      setStep(index);
                    }}
                    disabled={save.isPending}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-text/80 transition-colors hover:bg-surface-2 hover:text-text"
                  >
                    {badge}
                    <span className="whitespace-nowrap">{s.title}</span>
                  </button>
                ) : (
                  <span
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 px-1.5 py-0.5 text-xs",
                      isCurrent ? "font-semibold text-text" : "font-medium text-muted",
                    )}
                  >
                    {badge}
                    <span className="whitespace-nowrap">{s.title}</span>
                  </span>
                )}
              </Fragment>
            );
          })}
        </nav>

        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-6">
          <input type="hidden" {...form.register("entityId")} />

          {stepError && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{stepError}</span>
            </div>
          )}

          {step === 0 && (
            <FlatSection title="1. Identity & Contact" padded>
              <p className="mb-4 text-xs text-muted">{STEPS[0].subtitle}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="First name *" htmlFor="firstName" error={e.firstName?.message}>
                  <Input id="firstName" autoFocus aria-invalid={!!e.firstName} {...form.register("firstName")} />
                </Field>
                <Field label="Last name *" htmlFor="lastName" error={e.lastName?.message}>
                  <Input id="lastName" aria-invalid={!!e.lastName} {...form.register("lastName")} />
                </Field>
                <Field label="Other names" htmlFor="otherNames">
                  <Input id="otherNames" {...form.register("otherNames")} />
                </Field>
                <Field label="Known as" htmlFor="preferredName" hint="If not their first name">
                  <Input id="preferredName" {...form.register("preferredName")} />
                </Field>
                <Field label="Work email" htmlFor="email" error={e.email?.message} hint="Links the record to their Centra sign-in">
                  <Input id="email" type="email" aria-invalid={!!e.email} {...form.register("email")} />
                </Field>
                <Field label="Work phone" htmlFor="workPhone">
                  <Input id="workPhone" {...form.register("workPhone")} />
                </Field>
              </div>
            </FlatSection>
          )}

          {step === 1 && (
            <FlatSection title="2. Role & Reporting" padded>
              <p className="mb-4 text-xs text-muted">{STEPS[1].subtitle}</p>
              {!options ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Skeleton className="h-10 w-full sm:col-span-2" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Employing company *"
                    htmlFor="entity-company"
                    error={e.entityId?.message}
                    className={childComponents.length > 0 ? "" : "sm:col-span-2"}
                  >
                    <Select
                      id="entity-company"
                      aria-invalid={!!e.entityId}
                      value={selectedCompany?.id ?? values.entityId}
                      onChange={(ev) => form.setValue("entityId", ev.target.value, { shouldValidate: true, shouldDirty: true })}
                    >
                      <option value="">Choose…</option>
                      {(companies.length ? companies : addable).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.path.join(" › ")}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {childComponents.length > 0 && (
                    <Field label="Component" htmlFor="entity-component" hint="Assign this person to a specific component under the subsidiary">
                      <Select
                        id="entity-component"
                        value={selectedComponentId}
                        onChange={(ev) => {
                          const compId = ev.target.value;
                          form.setValue("entityId", compId || selectedCompany!.id, { shouldValidate: true, shouldDirty: true });
                        }}
                      >
                        <option value="">Subsidiary level ({selectedCompany!.name})</option>
                        {childComponents.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  <Field
                    label="Position"
                    htmlFor="positionId"
                    error={e.positionId?.message}
                    className="sm:col-span-2"
                    hint={positions.length ? "Choosing a position fills in the job title" : "No positions in this company yet. HR adds them under Reporting lines."}
                  >
                    <Select
                      id="positionId"
                      disabled={!positions.length}
                      {...form.register("positionId", {
                        onChange: (ev) => {
                          const p = positions.find((x) => x.id === ev.target.value);
                          if (p) form.setValue("jobTitle", p.title, { shouldValidate: true });
                        },
                      })}
                    >
                      <option value="">None</option>
                      {positions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                          {p.grade ? ` (${p.grade})` : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Job title *" htmlFor="jobTitle" error={e.jobTitle?.message} className="sm:col-span-2">
                    <Input id="jobTitle" aria-invalid={!!e.jobTitle} {...form.register("jobTitle")} />
                  </Field>
                  <Field label="Department" htmlFor="departmentCode" error={e.departmentCode?.message}>
                    <Select id="departmentCode" {...form.register("departmentCode")}>
                      <option value="">None</option>
                      {options.departments.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Org unit" htmlFor="orgUnitId" hint={orgUnits.length ? undefined : "No org units in this company yet"} error={e.orgUnitId?.message}>
                    <Select id="orgUnitId" disabled={!orgUnits.length} {...form.register("orgUnitId")}>
                      <option value="">None</option>
                      {orgUnits.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
            </FlatSection>
          )}

          {step === 2 && (
            <FlatSection title="3. Pay & Start" padded>
              <p className="mb-4 text-xs text-muted">{STEPS[2].subtitle}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Joined on *" htmlFor="joinedOn" error={e.joinedOn?.message}>
                  <Input id="joinedOn" type="date" aria-invalid={!!e.joinedOn} {...form.register("joinedOn")} />
                </Field>
                <Field label="Employment category *" htmlFor="category" error={e.category?.message}>
                  <Select id="category" {...form.register("category")}>
                    {(Object.keys(CATEGORY_LABEL) as EmploymentCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_LABEL[k]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Work location" htmlFor="workLocation" className="sm:col-span-2" hint="For example: Accra head office">
                  <Input id="workLocation" {...form.register("workLocation")} />
                </Field>
              </div>
              <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-3 text-xs text-muted">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>
                  Sensitive pay, bank, SSNIT/TIN, identification, and date of birth are stored in the restricted HR vault once the employee&apos;s staff ID is created.
                </span>
              </div>
            </FlatSection>
          )}

          {step === 3 && (
            <FlatSection title="4. Review & Save" padded>
              <p className="mb-4 text-xs text-muted">{STEPS[3].subtitle}</p>
              <dl className="grid gap-x-6 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Full name</dt>
                  <dd className="mt-0.5 font-medium text-text">
                    {[values.firstName, values.otherNames, values.lastName].filter(Boolean).join(" ") || "—"}
                    {values.preferredName ? ` (${values.preferredName})` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Work email &amp; phone</dt>
                  <dd className="mt-0.5 text-text">{[values.email, values.workPhone].filter(Boolean).join(" · ") || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Company / Unit</dt>
                  <dd className="mt-0.5 text-text">{selectedUnit ? selectedUnit.path.join(" › ") : "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Role</dt>
                  <dd className="mt-0.5 text-text">
                    {values.jobTitle || "—"}
                    {positionTitle && positionTitle !== values.jobTitle ? ` · ${positionTitle}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Department &amp; Org unit</dt>
                  <dd className="mt-0.5 text-text">{[deptName, orgUnitName].filter(Boolean).join(" · ") || "None"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Start &amp; Category</dt>
                  <dd className="mt-0.5 text-text">
                    {values.joinedOn ? day(values.joinedOn) : "—"} · {CATEGORY_LABEL[values.category]}
                  </dd>
                </div>
                {values.workLocation && (
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Work location</dt>
                    <dd className="mt-0.5 text-text">{values.workLocation}</dd>
                  </div>
                )}
              </dl>
            </FlatSection>
          )}

          {save.error && (
            <p role="alert" className="text-sm text-danger">
              {save.error.message}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div>
              {step === 0 ? (
                <Link to="/hr/people" className="inline-flex h-9 items-center rounded-md px-3 text-xs font-medium text-muted hover:bg-surface-2 hover:text-text">
                  Cancel
                </Link>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setStepError(null);
                    setStep((s) => Math.max(0, s - 1));
                  }}
                  disabled={save.isPending}
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </Button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden text-xs tabular-nums text-muted sm:inline">
                Step {step + 1} of {STEPS.length}
              </span>
              {step < STEPS.length - 1 ? (
                <Button type="button" variant="primary" onClick={() => void handleNext()}>
                  Continue <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button type="submit" variant="primary" loading={save.isPending}>
                  Add employee
                </Button>
              )}
            </div>
          </div>
        </form>
      </PageBody>
    </PageShell>
  );
}

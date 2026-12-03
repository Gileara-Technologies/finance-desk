import { CATEGORY_LABEL, EmploymentCategory, NewVacancy, VACANCY_STATUS_LABEL, type VacancyList, type VacancyStatus } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, useHrOptions, useVacancies } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/recruitment/")({ component: Recruitment });

export const VACANCY_TONE: Record<VacancyStatus, "ok" | "warn" | "danger" | "neutral"> = { pending: "warn", open: "ok", on_hold: "neutral", filled: "neutral", cancelled: "neutral", declined: "danger" };

/** Vacancies this person asked for, hires for, or keeps HR records for. */
function Recruitment() {
  const { data, isLoading, error } = useVacancies();
  const [asking, setAsking] = useState(false);
  const live = data?.vacancies.filter((v) => v.status === "pending" || v.status === "open" || v.status === "on_hold") ?? [];
  const past = data?.vacancies.filter((v) => !live.includes(v)) ?? [];
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Recruitment</h1>
          <p className="mt-1 text-sm text-muted">A vacancy opens once its approval chain agrees. Candidates move through the stages to an offer, and an accepted offer becomes a new employee.</p>
        </div>
        {data && data.canAsk.length > 0 && (
          <Button onClick={() => setAsking(true)}>
            <Plus className="h-4 w-4" /> Ask for a vacancy
          </Button>
        )}
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <List title="Open and waiting" rows={live} empty="No vacancies are open or waiting." />
          {past.length > 0 && <List title="Filled and closed" rows={past} empty="" />}
        </>
      )}
      {asking && data && <Ask units={data.canAsk} onClose={() => setAsking(false)} />}
    </div>
  );
}

function List({ title, rows, empty }: { title: string; rows: VacancyList["vacancies"]; empty: string }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <span className="text-sm text-muted">{rows.length}</span>
      </CardHeader>
      {rows.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{empty}</p>}
      <ul>
        {rows.map((v) => (
          <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
            <div>
              <p className="flex flex-wrap items-center gap-2">
                <Link to="/hr/recruitment/$id" params={{ id: v.id }} className="font-medium hover:underline">
                  {v.jobTitle}
                  {v.headcount > 1 && ` × ${v.headcount}`}
                </Link>
                <Badge tone={VACANCY_TONE[v.status]}>{VACANCY_STATUS_LABEL[v.status]}</Badge>
                {!v.budgeted && <Badge tone="warn">Outside the budget</Badge>}
              </p>
              <p className="mt-1 text-muted">
                {v.entityName}
                {v.grade && ` · ${v.grade}`} · hiring manager {v.hiringManagerName}
                {v.closesOn && ` · closes ${day(v.closesOn)}`}
              </p>
            </div>
            <div className="text-right text-xs text-muted">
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
    </Card>
  );
}

function Ask({ units, onClose }: { units: VacancyList["canAsk"]; onClose: () => void }) {
  const options = useHrOptions().data;
  const form = useForm({
    resolver: zodResolver(NewVacancy),
    defaultValues: { entityId: units[0]?.id ?? "", departmentCode: "", jobTitle: "", category: "permanent" as const, grade: "", headcount: 1, budgeted: true, salaryMin: "", salaryMax: "", description: "", reason: "", hiringManager: "", closesOn: "" },
  });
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
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Ask for a vacancy" description="It goes to HR, Finance and the Company MD (the CEO when it is outside the budget). Candidates can be added once it is approved.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Job title" htmlFor="v-title" error={e.jobTitle?.message}>
          <Input id="v-title" {...form.register("jobTitle")} />
        </Field>
        <Field label="Where" htmlFor="v-entity" error={e.entityId?.message}>
          <Select id="v-entity" {...form.register("entityId")}>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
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
        <Field label="Salary from (GHS a month)" htmlFor="v-min" error={e.salaryMin?.message}>
          <Input id="v-min" inputMode="decimal" {...form.register("salaryMin")} />
        </Field>
        <Field label="Salary to (GHS a month)" htmlFor="v-max" error={e.salaryMax?.message}>
          <Input id="v-max" inputMode="decimal" {...form.register("salaryMax")} />
        </Field>
        <Field label="Hiring manager" htmlFor="v-mgr" error={e.hiringManager?.message} hint="Their email. Leave empty if it is you.">
          <Input id="v-mgr" type="email" {...form.register("hiringManager")} />
        </Field>
        <Field label="Applications close on" htmlFor="v-close">
          <Input id="v-close" type="date" {...form.register("closesOn")} />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" {...form.register("budgeted")} /> The role is in this year's budget
        </label>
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
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Send for approval
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

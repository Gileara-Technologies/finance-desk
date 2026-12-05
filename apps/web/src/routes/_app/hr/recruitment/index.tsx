import { ADVERT_STATUS_LABEL, CATEGORY_LABEL, EmploymentCategory, NewVacancy, VACANCY_STATUS_LABEL, type VacancyList, type VacancyStatus } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { address } from "@/lib/platform";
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
          <p className="mt-1 text-sm text-muted">A role opens once its approval chain agrees. HR publishes the advert inside Centra and on the company's careers page; applications land here, go to an interview panel and an offer, and an accepted offer's contract is signed in Centra.</p>
        </div>
        <div className="cx-actions cx-panel flex flex-wrap items-center gap-3">
          <Link to="/hr/open-roles" className="text-sm text-accent hover:underline">
            Open roles
          </Link>
          <Link to="/hr/interviews" className="text-sm text-accent hover:underline">
            My interviews
          </Link>
          {data && data.canAsk.length > 0 && (
            <Button onClick={() => setAsking(true)}>
              <Plus className="h-4 w-4" /> Request a role
            </Button>
          )}
        </div>
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <List title="Open and waiting" rows={live} empty="No vacancies are open or waiting." />
          {past.length > 0 && <List title="Filled and closed" rows={past} empty="" />}
          {data.careersPages.length > 0 && <Websites pages={data.careersPages} />}
        </>
      )}
      {asking && data && <Ask units={data.canAsk} onClose={() => setAsking(false)} />}
    </div>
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
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>On the companies' websites</CardTitle>
      </CardHeader>
      <CardBody className="space-y-5">
        <p className="text-sm text-muted">
          Roles published on the careers page show on the company's own website when its careers page has these two lines. Applications, with the CV, come straight here. Give them to whoever looks after the website; nothing needs posting there again.
        </p>
        {pages.map((p) => {
          const snippet = `<div data-centra-careers="${p.companyId}"></div>
<script src="${absolute("/careers/embed.js")}" async></script>`;
          return (
            <div key={p.companyId} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-medium">{p.company}</h3>
                <a href={absolute(`/careers/${p.companyId}`)} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">
                  Centra's own page for it
                </a>
              </div>
              <pre className="overflow-x-auto rounded-md bg-surface-2 p-3 text-xs">{snippet}</pre>
              <Button variant="secondary" size="sm" onClick={() => copy(p.companyId, snippet)}>
                {copied === p.companyId ? "Copied" : "Copy the lines"}
              </Button>
            </div>
          );
        })}
      </CardBody>
    </Card>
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
                {(v.status === "open" || v.status === "on_hold") && <Badge tone={v.advertLive ? "ok" : "neutral"}>{v.advertLive ? "Advertised" : ADVERT_STATUS_LABEL[v.advertStatus]}</Badge>}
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
    defaultValues: { entityId: units[0]?.id ?? "", departmentCode: "", jobTitle: "", category: "permanent" as const, grade: "", headcount: 1, budgeted: true, salaryMin: "", salaryMax: "", description: "", reason: "", hiringManager: "", closesOn: "", positionId: "", requirements: "", internalFirst: false },
  });
  const entityId = form.watch("entityId");
  const positions = (options?.positions ?? []).filter((p) => p.entityId === entityId);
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
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Request a role" description="It goes to HR, Finance and the Company MD (the CEO when it is outside the budget). Once approved, HR writes and publishes the advert.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
          <Select id="v-pos" value={form.watch("positionId") ?? ""} onChange={(ev) => pickPosition(ev.target.value)}>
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
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" {...form.register("internalFirst")} /> Advertise inside the group first, before the careers page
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
        <div className="sm:col-span-2">
          <Field label="Requirements" htmlFor="v-req" hint="Qualifications, experience and skills the person needs">
            <Textarea id="v-req" rows={3} {...form.register("requirements")} />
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

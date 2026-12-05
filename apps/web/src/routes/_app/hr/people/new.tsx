import { NewEmployee } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useForm } from "react-hook-form";
import { JobFields } from "@/components/hr/JobFields";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { hrKeys, today, useHrOptions } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/people/new")({ component: AddEmployee });

/** Add an employee and their first job. Centra issues the staff ID. */
function AddEmployee() {
  const options = useHrOptions().data;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const first = options?.units.find((u) => u.canAdd)?.id ?? "";
  const form = useForm({
    resolver: zodResolver(NewEmployee),
    values: { firstName: "", lastName: "", otherNames: "", preferredName: "", email: "", workPhone: "", joinedOn: today(), formerIds: [], entityId: first, orgUnitId: "", departmentCode: "", positionId: "", jobTitle: "", category: "probation" as const, workLocation: "" },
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
  if (options && !options.units.some((u) => u.canAdd))
    return <p className="mx-auto max-w-xl px-4 py-12 text-center text-muted">Adding employees needs the HR officer or HR admin role on a company.</p>;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:px-8">
      <Link to="/hr/people" className="inline-flex items-center gap-1 text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> People
      </Link>
      <h1 className="mt-2 text-2xl font-semibold">Add an employee</h1>
      <p className="mt-1 text-sm text-muted">Centra gives them the next staff ID. Date of birth, identification, bank and pay go in the restricted vault, not here.</p>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="mt-6 grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>The person</CardTitle>
          </CardHeader>
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="firstName" error={e.firstName?.message}>
              <Input id="firstName" autoFocus aria-invalid={!!e.firstName} {...form.register("firstName")} />
            </Field>
            <Field label="Last name" htmlFor="lastName" error={e.lastName?.message}>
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
            <Field label="Joined on" htmlFor="joinedOn" error={e.joinedOn?.message}>
              <Input id="joinedOn" type="date" aria-invalid={!!e.joinedOn} {...form.register("joinedOn")} />
            </Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Their job</CardTitle>
          </CardHeader>
          <CardBody>{options ? <JobFields options={options} register={form.register} watch={form.watch} setValue={form.setValue} errors={e} /> : <p className="text-sm text-muted">Loading…</p>}</CardBody>
        </Card>
        {save.error && (
          <p role="alert" className="text-sm text-danger">
            {save.error.message}
          </p>
        )}
        <div className="cx-actions flex justify-end gap-2">
          <Link to="/hr/people" className="inline-flex h-10 items-center rounded-md border border-border-strong px-4 text-sm hover:bg-surface-2">
            Cancel
          </Link>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Adding…" : "Add the employee"}
          </Button>
        </div>
      </form>
    </div>
  );
}

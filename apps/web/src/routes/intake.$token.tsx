import { SubmitIntake } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { IntakeUnitField } from "@/components/hr/IntakeUnitField";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

export const Route = createFileRoute("/intake/$token")({ component: PublicIntakePage });

/** Public self-service onboarding form for someone invited by HR to submit their own details. */
function PublicIntakePage() {
  const { token } = Route.useParams();
  const key = ["intake", token];
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => api("GET /intake/api/:token", { params: { token } }),
    retry: false,
  });

  const [form, setForm] = useState({
    orgUnitId: "",
    firstName: "",
    lastName: "",
    otherNames: "",
    preferredName: "",
    workPhone: "",
    dateOfBirth: "",
    homeAddress: "",
    idType: "Ghana Card",
    idNumber: "",
    ssnit: "",
    tin: "",
    bankName: "",
    bankBranch: "",
    bankAccountName: "",
    bankAccountNumber: "",
    momoNumber: "",
    emergencyName: "",
    emergencyRelation: "",
    emergencyPhone: "",
  });

  useEffect(() => {
    if (!data) return;
    setForm((prev) => ({
      ...prev,
      firstName: prev.firstName || data.firstName,
      lastName: prev.lastName || data.lastName,
    }));
  }, [data]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((old) => ({ ...old, [k]: e.target.value }));

  const submit = useMutation({
    mutationFn: () => {
      const parsed = SubmitIntake.parse(form);
      return api("POST /intake/api/:token", { params: { token }, body: parsed });
    },
    onSuccess: (next) => qc.setQueryData(key, next),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!submit.isPending) submit.mutate();
  };

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-3xl rounded-xl border border-border bg-surface p-6 shadow-lg sm:p-10">
        <img src="/brand/centra-logo.svg" alt="Centra" className="h-10 dark:hidden" />
        <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-10 dark:block" />

        {isLoading && <p className="mt-6 text-sm text-muted">Loading your onboarding form…</p>}
        {error && <p className="mt-6 rounded-lg bg-danger-bg px-4 py-3 text-sm text-danger">{error.message}</p>}

        {data && (
          <>
            <p className="mt-6 text-xs font-semibold text-accent">
              {data.company} · {data.jobTitle || "New starter"}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-text">Your onboarding details</h1>
            <p className="mt-1 text-sm text-muted">
              Invited for <span className="font-medium text-text">{data.email}</span> · Start date {new Date(data.joinedOn).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
            </p>

            {data.done ? (
              <div className="mt-6 flex items-start gap-3 rounded-lg border border-border bg-success-bg px-4 py-4 text-sm text-success">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-semibold">Submitted</p>
                  <p className="mt-0.5">{data.done}</p>
                </div>
              </div>
            ) : (
              <form onSubmit={onSubmit} className="mt-6 grid gap-6">
                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Personal details</h2>
                  <div className="sm:col-span-2">
                    <IntakeUnitField id="in-unit" units={data?.units} value={form.orgUnitId} onChange={(orgUnitId) => setForm((old) => ({ ...old, orgUnitId }))} />
                  </div>
                  <Field label="First name *" htmlFor="in-first">
                    <Input id="in-first" required value={form.firstName} onChange={set("firstName")} />
                  </Field>
                  <Field label="Last name *" htmlFor="in-last">
                    <Input id="in-last" required value={form.lastName} onChange={set("lastName")} />
                  </Field>
                  <Field label="Other names" htmlFor="in-other">
                    <Input id="in-other" value={form.otherNames} onChange={set("otherNames")} />
                  </Field>
                  <Field label="Preferred name" htmlFor="in-pref">
                    <Input id="in-pref" value={form.preferredName} onChange={set("preferredName")} />
                  </Field>
                  <Field label="Phone number" htmlFor="in-phone">
                    <Input id="in-phone" type="tel" value={form.workPhone} onChange={set("workPhone")} />
                  </Field>
                  <Field label="Date of birth" htmlFor="in-dob">
                    <Input id="in-dob" type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} />
                  </Field>
                  <Field label="Home address" htmlFor="in-addr" className="sm:col-span-2">
                    <Input id="in-addr" value={form.homeAddress} onChange={set("homeAddress")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Identification & statutory</h2>
                  <Field label="ID type" htmlFor="in-idtype">
                    <Select id="in-idtype" value={form.idType} onChange={set("idType")}>
                      <option value="Ghana Card">Ghana Card</option>
                      <option value="Passport">Passport</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driver's Licence">Driver's Licence</option>
                    </Select>
                  </Field>
                  <Field label="ID number" htmlFor="in-idnum">
                    <Input id="in-idnum" placeholder="e.g. GHA-123456789-0" value={form.idNumber} onChange={set("idNumber")} />
                  </Field>
                  <Field label="SSNIT number" htmlFor="in-ssnit">
                    <Input id="in-ssnit" value={form.ssnit} onChange={set("ssnit")} />
                  </Field>
                  <Field label="TIN" htmlFor="in-tin">
                    <Input id="in-tin" value={form.tin} onChange={set("tin")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Bank & mobile money</h2>
                  <Field label="Bank name" htmlFor="in-bank">
                    <Input id="in-bank" value={form.bankName} onChange={set("bankName")} />
                  </Field>
                  <Field label="Branch" htmlFor="in-branch">
                    <Input id="in-branch" value={form.bankBranch} onChange={set("bankBranch")} />
                  </Field>
                  <Field label="Account name" htmlFor="in-accname">
                    <Input id="in-accname" value={form.bankAccountName} onChange={set("bankAccountName")} />
                  </Field>
                  <Field label="Account number" htmlFor="in-accnum">
                    <Input id="in-accnum" value={form.bankAccountNumber} onChange={set("bankAccountNumber")} />
                  </Field>
                  <Field label="Mobile money number" htmlFor="in-momo" className="sm:col-span-2">
                    <Input id="in-momo" type="tel" value={form.momoNumber} onChange={set("momoNumber")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-3">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-3">Emergency contact</h2>
                  <Field label="Full name" htmlFor="in-emname">
                    <Input id="in-emname" value={form.emergencyName} onChange={set("emergencyName")} />
                  </Field>
                  <Field label="Relationship" htmlFor="in-emrel">
                    <Input id="in-emrel" placeholder="e.g. Spouse, Parent" value={form.emergencyRelation} onChange={set("emergencyRelation")} />
                  </Field>
                  <Field label="Phone" htmlFor="in-emph">
                    <Input id="in-emph" type="tel" value={form.emergencyPhone} onChange={set("emergencyPhone")} />
                  </Field>
                </section>

                {submit.error && <p className="text-sm text-danger">{submit.error.message}</p>}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted">
                    This link expires on {new Date(data.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Your details go straight into {data.company}'s HR vault.
                  </p>
                  <Button type="submit" disabled={submit.isPending}>
                    {submit.isPending ? "Submitting…" : "Submit my details"}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}

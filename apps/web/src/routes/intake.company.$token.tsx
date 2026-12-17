import { SubmitCompanyIntake } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, CheckCircle2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { IntakeUnitField } from "@/components/hr/IntakeUnitField";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

export const Route = createFileRoute("/intake/company/$token")({ component: PublicCompanyIntakePage });

/** Standalone public onboarding form for a specific legal company (parent or subsidiary). */
function PublicCompanyIntakePage() {
  const { token } = Route.useParams();
  const key = ["company-intake", token];
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => api("GET /api/intake/company/:token", { params: { token } }),
    retry: false,
  });

  const [form, setForm] = useState({
    orgUnitId: "",
    firstName: "",
    lastName: "",
    email: "",
    jobTitle: "",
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

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((old) => ({ ...old, [k]: e.target.value }));

  const submit = useMutation({
    mutationFn: () => {
      const parsed = SubmitCompanyIntake.parse(form);
      return api("POST /api/intake/company/:token", { params: { token }, body: parsed });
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
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
          {data?.logoUrl ? (
            <img src={data.logoUrl} alt={data.companyName} className="h-10 max-w-44 object-contain" />
          ) : (
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center text-accent">
                <Building2 className="h-5 w-5" />
              </div>
              {data && (
                <div>
                  <p className="text-sm font-semibold text-text">{data.companyName}</p>
                  {data.legalName && data.legalName !== data.companyName && (
                    <p className="text-xs text-muted">{data.legalName}</p>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <img src="/brand/centra-logo.svg" alt="Centra" className="h-7 dark:hidden" />
            <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-7 dark:block" />
          </div>
        </div>

        {isLoading && <p className="mt-6 text-sm text-muted">Loading onboarding form…</p>}
        {error && <p className="mt-6 rounded-lg bg-danger-bg px-4 py-3 text-sm text-danger">{error.message}</p>}

        {data && (
          <>
            <p className="mt-6 text-xs font-semibold text-accent">
              {data.companyName} · Staff onboarding
            </p>
            <h1 className="mt-1 text-2xl font-bold text-text">Join {data.companyName}</h1>
            <p className="mt-1 text-sm text-muted">
              Complete your onboarding details for <span className="font-medium text-text">{data.legalName}</span>. Your submission goes straight to HR for review and approval.
            </p>

            {data.done ? (
              <div className="mt-6 flex items-start gap-3 rounded-lg border border-border bg-success-bg px-4 py-4 text-sm text-success">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-semibold">Submitted for HR review</p>
                  <p className="mt-0.5">{data.done}</p>
                </div>
              </div>
            ) : (
              <form onSubmit={onSubmit} className="mt-6 grid gap-6">
                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Identity & role</h2>
                  <div className="sm:col-span-2">
                    <IntakeUnitField id="ci-unit" units={data.units} value={form.orgUnitId} onChange={(orgUnitId) => setForm((old) => ({ ...old, orgUnitId }))} />
                  </div>
                  <Field label="First name *" htmlFor="ci-first">
                    <Input id="ci-first" required value={form.firstName} onChange={set("firstName")} />
                  </Field>
                  <Field label="Last name *" htmlFor="ci-last">
                    <Input id="ci-last" required value={form.lastName} onChange={set("lastName")} />
                  </Field>
                  <Field label="Work / personal email *" htmlFor="ci-email">
                    <Input id="ci-email" type="email" required value={form.email} onChange={set("email")} />
                  </Field>
                  <Field label="Job title / role" htmlFor="ci-job">
                    <Input id="ci-job" placeholder="e.g. Operations Associate" value={form.jobTitle} onChange={set("jobTitle")} />
                  </Field>
                  <Field label="Other names" htmlFor="ci-other">
                    <Input id="ci-other" value={form.otherNames} onChange={set("otherNames")} />
                  </Field>
                  <Field label="Preferred name" htmlFor="ci-pref">
                    <Input id="ci-pref" value={form.preferredName} onChange={set("preferredName")} />
                  </Field>
                  <Field label="Phone number" htmlFor="ci-phone">
                    <Input id="ci-phone" type="tel" value={form.workPhone} onChange={set("workPhone")} />
                  </Field>
                  <Field label="Date of birth" htmlFor="ci-dob">
                    <Input id="ci-dob" type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} />
                  </Field>
                  <Field label="Home address" htmlFor="ci-addr" className="sm:col-span-2">
                    <Input id="ci-addr" value={form.homeAddress} onChange={set("homeAddress")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Identification & statutory</h2>
                  <Field label="ID type" htmlFor="ci-idtype">
                    <Select id="ci-idtype" value={form.idType} onChange={set("idType")}>
                      <option value="Ghana Card">Ghana Card</option>
                      <option value="Passport">Passport</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driver's Licence">Driver's Licence</option>
                    </Select>
                  </Field>
                  <Field label="ID number" htmlFor="ci-idnum">
                    <Input id="ci-idnum" placeholder="e.g. GHA-123456789-0" value={form.idNumber} onChange={set("idNumber")} />
                  </Field>
                  <Field label="SSNIT number" htmlFor="ci-ssnit">
                    <Input id="ci-ssnit" value={form.ssnit} onChange={set("ssnit")} />
                  </Field>
                  <Field label="TIN" htmlFor="ci-tin">
                    <Input id="ci-tin" value={form.tin} onChange={set("tin")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-2">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-2">Bank & mobile money</h2>
                  <Field label="Bank name" htmlFor="ci-bank">
                    <Input id="ci-bank" value={form.bankName} onChange={set("bankName")} />
                  </Field>
                  <Field label="Branch" htmlFor="ci-branch">
                    <Input id="ci-branch" value={form.bankBranch} onChange={set("bankBranch")} />
                  </Field>
                  <Field label="Account name" htmlFor="ci-accname">
                    <Input id="ci-accname" value={form.bankAccountName} onChange={set("bankAccountName")} />
                  </Field>
                  <Field label="Account number" htmlFor="ci-accnum">
                    <Input id="ci-accnum" value={form.bankAccountNumber} onChange={set("bankAccountNumber")} />
                  </Field>
                  <Field label="Mobile money number" htmlFor="ci-momo" className="sm:col-span-2">
                    <Input id="ci-momo" type="tel" value={form.momoNumber} onChange={set("momoNumber")} />
                  </Field>
                </section>

                <section className="grid gap-4 rounded-lg border border-border bg-surface-2/40 p-4 sm:grid-cols-3">
                  <h2 className="text-xs font-semibold text-muted sm:col-span-3">Emergency contact</h2>
                  <Field label="Full name" htmlFor="ci-emname">
                    <Input id="ci-emname" value={form.emergencyName} onChange={set("emergencyName")} />
                  </Field>
                  <Field label="Relationship" htmlFor="ci-emrel">
                    <Input id="ci-emrel" placeholder="e.g. Spouse, Parent" value={form.emergencyRelation} onChange={set("emergencyRelation")} />
                  </Field>
                  <Field label="Phone" htmlFor="ci-emph">
                    <Input id="ci-emph" type="tel" value={form.emergencyPhone} onChange={set("emergencyPhone")} />
                  </Field>
                </section>

                {submit.error && <p className="text-sm text-danger">{submit.error.message}</p>}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted">
                    Your details go securely into {data.companyName}&apos;s HR onboarding queue for verification.
                  </p>
                  <Button type="submit" disabled={submit.isPending}>
                    {submit.isPending ? "Submitting…" : "Submit for HR review"}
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

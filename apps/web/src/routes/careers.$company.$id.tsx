import { CATEGORY_LABEL, CV_MAX_BYTES, CareersApplication, type EmploymentCategory } from "@finance-desk/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api, postForm } from "@/lib/api";
import { day } from "@/lib/hr";
import { RoleText } from "./_app/hr/open-roles";
import { CareersFrame } from "./careers.$company.index";

export const Route = createFileRoute("/careers/$company/$id")({ component: CareersRolePage });

const blank = { firstName: "", lastName: "", email: "", phone: "", note: "", website: "" };

/** One advertised role on the careers page, with its application form. No sign-in. */
function CareersRolePage() {
  const { company, id } = Route.useParams();
  const { data, error, isLoading } = useQuery({ queryKey: ["careers", company, id], queryFn: () => api("GET /careers/api/:company/:id", { params: { company, id } }), retry: false });
  const [v, setV] = useState(blank);
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const send = useMutation({
    mutationFn: () => {
      const form = new FormData();
      for (const [k, val] of Object.entries(v)) form.set(k, val);
      form.set("consent", String(consent));
      if (file) form.set("cv", file, file.name);
      return postForm("POST /careers/api/:company/:id/apply", form, { params: { company, id } });
    },
  });
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });

  return (
    <CareersFrame company={data?.company}>
      <Link to="/careers/$company" params={{ company }} className="mt-4 inline-flex items-center gap-1 text-sm text-accent hover:underline">
        <ArrowLeft className="h-4 w-4" /> All roles
      </Link>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <h1 className="mt-4 text-2xl font-semibold">{data.jobTitle}</h1>
          <p className="mt-1 text-sm text-muted">
            {CATEGORY_LABEL[data.category as EmploymentCategory] ?? data.category}
            {data.location && ` · ${data.location}`}
            {data.closesOn && ` · applications close ${day(data.closesOn)}`}
          </p>
          <div className="mt-6">
            <RoleText role={data} />
          </div>

          <h2 className="mt-10 text-lg font-semibold">Apply</h2>
          {send.data ? (
            <p className="mt-3 rounded-md border border-border bg-surface-2 px-4 py-3 text-sm">{send.data.message}</p>
          ) : (
            <form
              className="mt-3 grid gap-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const checked = CareersApplication.safeParse({ ...v, consent });
                const bad = !checked.success
                  ? checked.error.issues[0].message
                  : !file
                    ? "Attach your CV"
                    : !/\.(pdf|docx)$/i.test(file.name)
                      ? "Send your CV as a PDF or a Word (.docx) file"
                      : file.size > CV_MAX_BYTES
                        ? "CVs can be up to 5 MB"
                        : "";
                setProblem(bad);
                if (!bad) send.mutate();
              }}
            >
              <Field label="First name" htmlFor="f-first">
                <Input id="f-first" autoComplete="given-name" value={v.firstName} onChange={set("firstName")} />
              </Field>
              <Field label="Last name" htmlFor="f-last">
                <Input id="f-last" autoComplete="family-name" value={v.lastName} onChange={set("lastName")} />
              </Field>
              <Field label="Email" htmlFor="f-email">
                <Input id="f-email" type="email" autoComplete="email" value={v.email} onChange={set("email")} />
              </Field>
              <Field label="Phone" htmlFor="f-phone">
                <Input id="f-phone" type="tel" autoComplete="tel" value={v.phone} onChange={set("phone")} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Your CV" htmlFor="f-cv" hint="PDF or Word, up to 5 MB">
                  <Input id="f-cv" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="A note to go with it (optional)" htmlFor="f-note">
                  <Textarea id="f-note" rows={4} value={v.note} onChange={set("note")} />
                </Field>
              </div>
              {/* People never see this; robots fill it in. */}
              <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label htmlFor="f-website">Website</label>
                <input id="f-website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} />
              </div>
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  I agree that {data.company} may keep my details and CV to consider me for this role, share them with the people involved in hiring, and contact me about it. They are kept for no longer than recruitment needs and are not sold or passed to anyone else.
                </span>
              </label>
              {(problem || send.error) && <p className="text-sm text-danger sm:col-span-2">{problem || send.error?.message}</p>}
              <div className="sm:col-span-2">
                <Button type="submit" disabled={send.isPending}>
                  {send.isPending ? "Sending…" : "Send my application"}
                </Button>
              </div>
            </form>
          )}
        </>
      )}
    </CareersFrame>
  );
}

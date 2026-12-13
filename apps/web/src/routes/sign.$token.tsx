import { CONTRACT_DOC_KIND_LABEL } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Paperclip } from "lucide-react";
import { useState } from "react";
import { DocBody } from "@/components/hr/ContractDocParts";
import { SignaturePad } from "@/components/hr/SignaturePad";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

export const Route = createFileRoute("/sign/$token")({ component: SignByLink });

/** Signing a contract, NDA, or agreement through its live signing link. */
function SignByLink() {
  const { token } = Route.useParams();
  const key = ["sign", token];
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => api("GET /sign/api/:token", { params: { token } }), retry: false });
  const [name, setName] = useState("");
  const [signature, setSignature] = useState("");
  const [filledValues, setFilledValues] = useState<Record<string, string>>({});
  const [agree, setAgree] = useState(false);
  const sign = useMutation({
    mutationFn: () => api("POST /sign/api/:token", { params: { token }, body: { name, signature, filledValues, agree: agree as true } }),
    onSuccess: (d) => qc.setQueryData(key, d),
  });

  const fields = data?.fillableFields ?? [];
  const missingRequired = fields.some((f) => f.required && !(filledValues[f.key] || "").trim());

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-3xl rounded-xl bg-surface p-6 shadow-lg sm:p-10">
        <img src="/brand/centra-logo.svg" alt="Centra" className="h-10 dark:hidden" />
        <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-10 dark:block" />
        {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
        {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <p className="mt-6 flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>{data.company}</span>
              <span>· for {data.employee}</span>
              <span className="font-mono">{data.reference}</span>
              {data.kind && <Badge>{CONTRACT_DOC_KIND_LABEL[data.kind]}</Badge>}
              {data.roleType && <Badge tone="ok">{data.roleType}</Badge>}
            </p>
            <h1 className="mt-1 text-2xl font-semibold">{data.title}</h1>
            {data.done ? (
              <p className="mt-6 rounded-md border border-border bg-surface-2 px-4 py-3 text-sm">{data.done}</p>
            ) : (
              <>
                {data.attachment && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-2/60 px-4 py-3">
                    <div className="flex items-center gap-2.5 text-sm">
                      <Paperclip className="h-4 w-4 text-accent" />
                      <div>
                        <p className="font-medium">{data.attachment.name}</p>
                        <p className="text-xs text-muted">Attached document — please review before signing</p>
                      </div>
                    </div>
                    <a
                      href={`/sign/api/${encodeURIComponent(token)}/attachment`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium hover:bg-surface-2"
                    >
                      <Download className="h-3.5 w-3.5" /> Open / Download
                    </a>
                  </div>
                )}
                <div className="mt-6 rounded-md border border-border p-5">
                  <DocBody body={data.body} />
                </div>
                <form
                  className="mt-6 grid gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sign.mutate();
                  }}
                >
                  {fields.length > 0 && (
                    <div className="space-y-3 rounded-lg border border-border p-4">
                      <h2 className="text-sm font-semibold">Please complete these details</h2>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {fields.map((f) => (
                          <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`} htmlFor={`fill-${f.key}`}>
                            <Input
                              id={`fill-${f.key}`}
                              required={f.required}
                              value={filledValues[f.key] ?? ""}
                              onChange={(e) => setFilledValues({ ...filledValues, [f.key]: e.target.value })}
                            />
                          </Field>
                        ))}
                      </div>
                    </div>
                  )}
                  <Field label="Your full name" htmlFor="l-name">
                    <Input id="l-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <SignaturePad onChange={setSignature} />
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this document and any attached file, and agree to it. Signing here counts as my signature.
                  </label>
                  {sign.error && <p className="text-sm text-danger">{sign.error.message}</p>}
                  <div>
                    <Button type="submit" disabled={sign.isPending || !agree || !name.trim() || !signature || missingRequired}>
                      {sign.isPending ? "Signing…" : "Sign & submit"}
                    </Button>
                  </div>
                  <p className="text-xs text-muted">This link works once and until {new Date(data.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. {data.company} stores the signed copy in your HR record.</p>
                </form>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { DocBody } from "@/components/hr/ContractDocParts";
import { SignaturePad } from "@/components/hr/SignaturePad";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

export const Route = createFileRoute("/sign/$token")({ component: SignByLink });

/** Signing a contract document through the one-time link emailed to someone with no Centra sign-in. */
function SignByLink() {
  const { token } = Route.useParams();
  const key = ["sign", token];
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => api("GET /sign/api/:token", { params: { token } }), retry: false });
  const [name, setName] = useState("");
  const [signature, setSignature] = useState("");
  const [agree, setAgree] = useState(false);
  const sign = useMutation({
    mutationFn: () => api("POST /sign/api/:token", { params: { token }, body: { name, signature, agree: agree as true } }),
    onSuccess: (d) => qc.setQueryData(key, d),
  });

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-side p-4 sm:p-8">
      <div className="mx-auto w-full max-w-3xl rounded-xl bg-surface p-6 shadow-lg sm:p-10">
        <img src="/brand/centra-logo.svg" alt="Centra" className="h-10 dark:hidden" />
        <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-10 dark:block" />
        {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
        {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
        {data && (
          <>
            <p className="mt-6 text-sm text-muted">
              {data.company} · for {data.employee} · <span className="font-mono">{data.reference}</span>
            </p>
            <h1 className="mt-1 text-2xl font-semibold">{data.title}</h1>
            {data.done ? (
              <p className="mt-6 rounded-md border border-border bg-surface-2 px-4 py-3 text-sm">{data.done}</p>
            ) : (
              <>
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
                  <Field label="Your full name" htmlFor="l-name">
                    <Input id="l-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <SignaturePad onChange={setSignature} />
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this document and agree to it. Signing here counts as my signature.
                  </label>
                  {sign.error && <p className="text-sm text-danger">{sign.error.message}</p>}
                  <div>
                    <Button type="submit" disabled={sign.isPending || !agree || !name.trim() || !signature}>
                      Sign
                    </Button>
                  </div>
                  <p className="text-xs text-muted">This link works once and until {new Date(data.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. {data.company} keeps the signed copy and gives you one.</p>
                </form>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

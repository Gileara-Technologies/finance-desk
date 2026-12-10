import { CHECK_LABEL, CheckKey, PROC_CATEGORY_LABEL, ProcCategory, VETTING_STATUS_LABEL, type ProcSupplier, type VettingStatus } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, BadgeCheck, Landmark, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { STATUS_TONE, day, useProcOptions, useSuppliers } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/suppliers")({ component: Suppliers });

/** The company's supplier register with vetting: status, checks and expiry, bank confirmation. */
function Suppliers() {
  const options = useProcOptions().data;
  const companies = [...new Map((options?.units ?? []).map((u) => [u.legalId, u])).values()];
  const [entityId, setEntityId] = useState("");
  const chosen = entityId || companies[0]?.legalId || "";
  const { data, isLoading, error } = useSuppliers(chosen, Boolean(chosen));
  const [adding, setAdding] = useState(false);
  const [vetting, setVetting] = useState<ProcSupplier | null>(null);
  const [q, setQ] = useState("");
  const list = (data?.suppliers ?? []).filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()) || s.tin.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Suppliers</h1>
          <p className="mt-1 text-sm text-muted">Each company's register, shared with Finance. A supplier is approved before an order goes to it; tax and SSNIT clearances are tracked to their expiry.</p>
        </div>
        <div className="cx-actions">
          {data?.canVet && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Add a supplier
            </Button>
          )}
        </div>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        {companies.length > 1 && (
          <Select aria-label="Company" className="w-auto" value={chosen} onChange={(e) => setEntityId(e.target.value)}>
            {companies.map((u) => (
              <option key={u.legalId} value={u.legalId}>
                {options?.units.find((x) => x.id === u.legalId)?.name ?? u.name}
              </option>
            ))}
          </Select>
        )}
        <Input aria-label="Search suppliers" placeholder="Search by name or TIN" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{data.company}</CardTitle>
            <span className="text-sm text-muted">{data.suppliers.length}</span>
          </CardHeader>
          {list.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No suppliers.</p>}
          <ul>
            {list.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{s.name}</span>
                    <Badge tone={STATUS_TONE[s.status]}>{VETTING_STATUS_LABEL[s.status]}</Badge>
                    {s.carriedOver && <Badge>Carried over: checks not yet recorded</Badge>}
                    {s.categories.map((c) => (
                      <Badge key={c}>{PROC_CATEGORY_LABEL[c]}</Badge>
                    ))}
                  </p>
                  <p className="mt-1 text-muted">
                    {s.tin ? `TIN ${s.tin}` : "No TIN"}
                    {s.rating !== null && ` · rated ${s.rating}/5 (${s.ratingCount})`}
                    {s.bankConfirmedBy ? ` · bank confirmed by ${s.bankConfirmedBy}` : s.hasBank ? " · bank not yet confirmed" : ""}
                  </p>
                  {s.expiring.map((x) => (
                    <p key={x.check} className="mt-1 flex items-center gap-1 text-xs text-warn">
                      <AlertTriangle className="h-3.5 w-3.5" /> {CHECK_LABEL[x.check]} {x.lapsed ? "expired" : "expires"} {day(x.expiresOn)}
                    </p>
                  ))}
                  {s.status === "prospective" && s.missing.length > 0 && <p className="mt-1 text-xs text-muted">Still to record: {s.missing.join("; ")}</p>}
                  {s.statusNote && <p className="mt-1 text-xs text-muted">“{s.statusNote}”</p>}
                </div>
                {data.canVet && (
                  <Button size="sm" variant="secondary" onClick={() => setVetting(s)}>
                    <ShieldCheck className="h-4 w-4" /> Vetting
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {adding && <AddSupplier entityId={chosen} onClose={() => setAdding(false)} />}
      {vetting && <Vetting supplier={data?.suppliers.find((s) => s.id === vetting.id) ?? vetting} onClose={() => setVetting(null)} />}
    </div>
  );
}

function AddSupplier({ entityId, onClose }: { entityId: string; onClose: () => void }) {
  const [v, setV] = useState({ name: "", tin: "", phone: "", email: "", address: "", bankName: "", bankAccountName: "", bankAccountNumber: "", bankBranch: "", momoNetwork: "", momoNumber: "", momoName: "", vatRegistered: false, note: "" });
  const [categories, setCategories] = useState<ProcCategory[]>(["goods"]);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/suppliers", { body: { entityId, ...v, categories } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });
  const text = (k: keyof typeof v, label: string, extra: { className?: string; hint?: string } = {}) => (
    <Field label={label} htmlFor={`as-${k}`} className={extra.className} hint={extra.hint}>
      <Input id={`as-${k}`} value={String(v[k])} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </Field>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Add a supplier" description="It starts prospective: it may bid, but no order goes to it until it is vetted and approved. Someone else confirms its bank details.">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {text("name", "Name", { className: "sm:col-span-2" })}
        {text("tin", "TIN or Ghana Card PIN")}
        {text("phone", "Phone")}
        {text("email", "Email")}
        {text("address", "Address")}
        {text("bankName", "Bank")}
        {text("bankBranch", "Branch")}
        {text("bankAccountName", "Account name")}
        {text("bankAccountNumber", "Account number")}
        {text("momoNetwork", "MoMo network")}
        {text("momoNumber", "MoMo number")}
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">Supplies</legend>
          <div className="flex gap-4 text-sm">
            {ProcCategory.options.map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input type="checkbox" checked={categories.includes(c)} onChange={() => setCategories(categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c])} /> {PROC_CATEGORY_LABEL[c]}
              </label>
            ))}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={v.vatRegistered} onChange={(e) => setV({ ...v, vatRegistered: e.target.checked })} /> VAT registered
            </label>
          </div>
        </fieldset>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={save.isPending}>
            Add
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Vetting({ supplier: s, onClose }: { supplier: ProcSupplier; onClose: () => void }) {
  const [categories, setCategories] = useState<ProcCategory[]>(s.categories);
  const [relatedParties, setRelated] = useState(s.relatedParties);
  const [checks, setChecks] = useState<Record<string, { ref: string; expiresOn: string }>>(Object.fromEntries(CheckKey.options.map((k) => [k, { ref: s.checks[k]?.ref ?? "", expiresOn: s.checks[k]?.expiresOn ?? "" }])));
  const [status, setStatus] = useState<VettingStatus>(s.status);
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["proc"] });
  const save = useMutation({ mutationFn: () => api("PUT /api/procurement/suppliers/:id/vetting", { params: { id: s.id }, body: { categories, relatedParties, checks } }), onSuccess: done });
  const bank = useMutation({ mutationFn: () => api("POST /api/procurement/suppliers/:id/confirm-bank", { params: { id: s.id } }), onSuccess: done });
  const decide = useMutation({ mutationFn: () => api("POST /api/procurement/suppliers/:id/status", { params: { id: s.id }, body: { status, note } }), onSuccess: done });
  const expires = (k: string) => k === "tax_clearance" || k === "ssnit" || k === "licence" || k === "vat";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Vetting: ${s.name}`} description="Record each document's number or reference, and its expiry where it has one.">
      <div className="grid gap-5">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {CheckKey.options.map((k) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10.5rem_minmax(0,7rem)] sm:items-end">
              <Field label={CHECK_LABEL[k]} htmlFor={`vt-${k}`}>
                <Input id={`vt-${k}`} placeholder="Number or reference" value={checks[k].ref} onChange={(e) => setChecks({ ...checks, [k]: { ...checks[k], ref: e.target.value } })} />
              </Field>
              {expires(k) ? (
                <Field label="Expires" htmlFor={`vt-${k}-x`}>
                  <Input id={`vt-${k}-x`} type="date" value={checks[k].expiresOn} onChange={(e) => setChecks({ ...checks, [k]: { ...checks[k], expiresOn: e.target.value } })} />
                </Field>
              ) : (
                <span />
              )}
              <span className="truncate pb-2 text-xs text-muted">{s.checks[k]?.recordedBy ? `by ${s.checks[k]?.recordedBy}` : ""}</span>
            </div>
          ))}
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Supplies</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {ProcCategory.options.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input type="checkbox" checked={categories.includes(c)} onChange={() => setCategories(categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c])} /> {PROC_CATEGORY_LABEL[c]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Related parties" htmlFor="vt-rel" hint="Any director, owner or employee related to someone at the group. Write “None” if there are none.">
            <Textarea id="vt-rel" rows={2} value={relatedParties} onChange={(e) => setRelated(e.target.value)} />
          </Field>
          {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
          <div className="flex justify-end">
            <Button type="submit" variant="secondary" disabled={save.isPending}>
              Save the checks
            </Button>
          </div>
        </form>
        {s.hasBank && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
            <span>{s.bankConfirmedBy ? `Bank details confirmed by ${s.bankConfirmedBy} on ${day(s.bankConfirmedAt)}` : `Bank details entered by ${s.bankEnteredBy ?? "someone"}; a second person confirms them by calling the supplier on a number from an independent source.`}</span>
            {!s.bankConfirmedBy && (
              <Button size="sm" variant="secondary" disabled={bank.isPending} onClick={() => bank.mutate()}>
                <Landmark className="h-4 w-4" /> I confirmed them
              </Button>
            )}
            {bank.error && <p className="w-full text-danger">{bank.error.message}</p>}
          </div>
        )}
        <form
          className="grid gap-3 border-t border-border pt-4 sm:grid-cols-[10rem_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            decide.mutate();
          }}
        >
          <Field label="Status" htmlFor="vt-status">
            <Select id="vt-status" value={status} onChange={(e) => setStatus(e.target.value as VettingStatus)}>
              {(["prospective", "approved", "suspended", "debarred"] as const).map((x) => (
                <option key={x} value={x}>
                  {VETTING_STATUS_LABEL[x]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Note" htmlFor="vt-note">
            <Input id="vt-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "suspended" || status === "debarred" ? "Why (required)" : ""} />
          </Field>
          <Button type="submit" disabled={decide.isPending || status === s.status}>
            <BadgeCheck className="h-4 w-4" /> Set
          </Button>
          {decide.error && <p className="text-sm text-danger sm:col-span-3">{decide.error.message}</p>}
        </form>
      </div>
    </Dialog>
  );
}

import { DIRECT_GROUND_LABEL, DirectGround, EventMethod, PROC_CATEGORY_LABEL, PROC_METHOD_LABEL, ProcCategory, type EventInput, type ProcEvent, type Requisition } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, useFrameworks, useProcOptions, useSuppliers } from "@/lib/procurement";

/**
 * Start (or change, while it is a draft) a sourcing event: from an approved requisition, or on its
 * own for a direct purchase or a call-off. The server holds the policy's rules; this form
 * only offers the choices.
 */
export function SourcingForm({ requisition, existing, onSaved }: { requisition?: Requisition; existing?: ProcEvent; onSaved: (e: ProcEvent) => void }) {
  const options = useProcOptions().data;
  const teamUnits = options?.units.filter((u) => u.team) ?? [];
  const [entityId, setEntityId] = useState(existing?.entityId ?? requisition?.entityId ?? "");
  const legalId = options?.units.find((u) => u.id === entityId)?.legalId ?? "";
  const suppliers = (useSuppliers(entityId, Boolean(entityId)).data?.suppliers ?? []).filter((s) => s.status === "approved" || s.status === "prospective");
  const frameworks = (useFrameworks().data?.frameworks ?? []).filter((f) => f.live && f.entityId === legalId);
  const fromReq = requisition && requisition.method !== "petty" ? (requisition.method as EventMethod) : undefined;
  const [method, setMethod] = useState<EventMethod>(existing?.method ?? fromReq ?? "rfq");
  const [category, setCategory] = useState<ProcCategory>(existing?.category ?? requisition?.category ?? "goods");
  const [title, setTitle] = useState(existing?.title ?? requisition?.title ?? "");
  const [scope, setScope] = useState(existing?.scope ?? (requisition ? requisition.lines.map((l) => `${l.qty} × ${l.description}`).join("\n") : ""));
  const [closesOn, setClosesOn] = useState(existing?.closesOn ?? "");
  const [invited, setInvited] = useState<string[]>(existing?.invited.map((i) => i.id) ?? []);
  const [panel, setPanel] = useState<string[]>(existing?.panel.map((p) => p.email) ?? []);
  const [directGround, setDirectGround] = useState<DirectGround | "">(existing?.directGround ?? requisition?.directGround ?? "");
  const [directEvidence, setDirectEvidence] = useState(existing?.directEvidence ?? requisition?.directEvidence ?? "");
  const [frameworkId, setFrameworkId] = useState(requisition?.frameworkId ?? "");
  const [amount, setAmount] = useState("");
  const [isFramework, setIsFramework] = useState(Boolean(existing?.framework));
  const [fw, setFw] = useState(existing?.framework ?? { months: 24, perOrder: "", ceiling: "" });
  const qc = useQueryClient();
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = useMutation({
    mutationFn: () => {
      const body: EventInput = {
        entityId,
        requisitionId: requisition?.id ?? "",
        method,
        category,
        title,
        scope,
        closesOn: closesOn ?? "",
        invited: method === "call_off" ? [] : invited,
        panel: method === "call_off" || method === "direct" ? [] : panel,
        framework: isFramework && ["rfq", "rft", "rfp"].includes(method) ? fw : null,
        directGround: method === "direct" ? directGround : "",
        directEvidence: method === "direct" ? directEvidence : "",
        frameworkId: method === "call_off" ? frameworkId : "",
        amount: requisition ? "" : amount,
      };
      return existing ? api("PUT /api/procurement/events/:id", { params: { id: existing.id }, body }) : api("POST /api/procurement/events", { body });
    },
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onSaved(e);
    },
  });

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {!requisition && !existing && (
        <Field label="For" htmlFor="ev-entity">
          <Select id="ev-entity" value={entityId} onChange={(e) => setEntityId(e.target.value)} required>
            <option value="">Choose…</option>
            {teamUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.path.join(" › ")}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Method" htmlFor="ev-method" hint={requisition ? `The requisition asked for ${PROC_METHOD_LABEL[requisition.method].toLowerCase()}.` : undefined}>
        <Select id="ev-method" value={method} disabled={Boolean(existing)} onChange={(e) => setMethod(e.target.value as EventMethod)}>
          {EventMethod.options.map((m) => (
            <option key={m} value={m}>
              {PROC_METHOD_LABEL[m]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Goods or services" htmlFor="ev-cat">
        <Select id="ev-cat" value={category} disabled={Boolean(requisition || existing)} onChange={(e) => setCategory(e.target.value as ProcCategory)}>
          {ProcCategory.options.map((c) => (
            <option key={c} value={c}>
              {PROC_CATEGORY_LABEL[c]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title" htmlFor="ev-title" className="sm:col-span-2">
        <Input id="ev-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </Field>
      <Field label={method === "rfp" ? "Terms of reference" : "Specification or scope"} htmlFor="ev-scope" className="sm:col-span-2" hint={method === "rft" ? "For an open tender, say where it is advertised." : undefined}>
        <Textarea id="ev-scope" rows={4} value={scope} onChange={(e) => setScope(e.target.value)} />
      </Field>
      {!requisition && !existing && (method === "direct" || method === "call_off") && (
        <Field label={method === "call_off" ? "Call-off value (GHS)" : "Estimated value (GHS)"} htmlFor="ev-amount">
          <Input id="ev-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
      )}
      {method === "call_off" ? (
        <Field label="Framework agreement" htmlFor="ev-fw" className="sm:col-span-2">
          <Select id="ev-fw" value={frameworkId} onChange={(e) => setFrameworkId(e.target.value)} required>
            <option value="">Choose…</option>
            {frameworks.map((f) => (
              <option key={f.id} value={f.id}>
                {f.number} {f.title} ({f.supplierName}, up to {cedis(f.perOrder)} per order, {cedis(f.remaining)} left)
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <>
          {method !== "direct" && (
            <Field label="Bids close on" htmlFor="ev-close">
              <Input id="ev-close" type="date" value={closesOn ?? ""} onChange={(e) => setClosesOn(e.target.value)} />
            </Field>
          )}
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">{method === "direct" ? "The supplier" : method === "rft" ? "Suppliers invited (an open tender takes bids from any registered supplier)" : "Suppliers invited"}</legend>
            {!entityId && <p className="text-sm text-muted">Choose the company first.</p>}
            <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2 text-sm sm:grid-cols-2">
              {suppliers.map((s) => (
                <label key={s.id} className="flex items-center gap-2">
                  <input type={method === "direct" ? "radio" : "checkbox"} name="ev-sup" checked={invited.includes(s.id)} onChange={() => setInvited(method === "direct" ? [s.id] : toggle(invited, s.id))} />
                  {s.name} {s.status !== "approved" && <span className="text-xs text-warn">({s.status})</span>}
                </label>
              ))}
              {entityId && !suppliers.length && <p className="text-muted">No suppliers yet. Add them on Suppliers.</p>}
            </div>
          </fieldset>
          {method !== "direct" && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 text-sm font-medium">Evaluation panel</legend>
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-border p-2 text-sm sm:grid-cols-2">
                {options?.people.map((p) => (
                  <label key={p.email} className="flex items-center gap-2">
                    <input type="checkbox" checked={panel.includes(p.email)} onChange={() => setPanel(toggle(panel, p.email))} />
                    {p.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {method === "direct" && (
            <>
              <Field label="Ground" htmlFor="ev-ground" className="sm:col-span-2">
                <Select id="ev-ground" value={directGround} onChange={(e) => setDirectGround(e.target.value as DirectGround | "")}>
                  <option value="">Choose…</option>
                  {DirectGround.options.map((g) => (
                    <option key={g} value={g}>
                      {DIRECT_GROUND_LABEL[g]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Evidence" htmlFor="ev-ev" className="sm:col-span-2">
                <Textarea id="ev-ev" rows={3} value={directEvidence} onChange={(e) => setDirectEvidence(e.target.value)} />
              </Field>
            </>
          )}
          {method !== "direct" && (
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isFramework} onChange={(e) => setIsFramework(e.target.checked)} /> The award sets up a framework agreement
              </label>
              {isFramework && (
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  <Field label="Term (months)" htmlFor="ev-fm">
                    <Input id="ev-fm" type="number" min={1} max={60} value={fw.months} onChange={(e) => setFw({ ...fw, months: Number(e.target.value) })} />
                  </Field>
                  <Field label="Per order (GHS)" htmlFor="ev-fp">
                    <Input id="ev-fp" inputMode="decimal" value={fw.perOrder} onChange={(e) => setFw({ ...fw, perOrder: e.target.value })} />
                  </Field>
                  <Field label="Ceiling (GHS)" htmlFor="ev-fc">
                    <Input id="ev-fc" inputMode="decimal" value={fw.ceiling} onChange={(e) => setFw({ ...fw, ceiling: e.target.value })} />
                  </Field>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button type="submit" disabled={save.isPending || !entityId}>
          {existing ? "Save" : method === "call_off" ? "Raise the call-off order" : "Create the draft"}
        </Button>
      </div>
    </form>
  );
}

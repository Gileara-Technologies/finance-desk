import { DIRECT_GROUND_LABEL, DirectGround, PROC_CATEGORY_LABEL, PROC_METHOD_LABEL, ProcCategory, ProcMethod, type Requisition, type RequisitionInput } from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, useFrameworks, usePolicy, useProcOptions } from "@/lib/procurement";

type Line = { description: string; qty: string; unitPrice: string };

/** Raise or change a requisition. Centra suggests the method from the value as it is typed. */
export function RequisitionForm({ existing, onSaved }: { existing?: Requisition; onSaved: (r: Requisition) => void }) {
  const options = useProcOptions().data;
  const [entityId, setEntityId] = useState(existing?.entityId ?? "");
  const unit = options?.units.find((u) => u.id === entityId);
  const policy = usePolicy(unit?.legalId ?? "").data?.policy;
  const frameworks = useFrameworks().data?.frameworks ?? [];
  const [category, setCategory] = useState<ProcCategory>(existing?.category ?? "goods");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [justification, setJustification] = useState(existing?.justification ?? "");
  const [lines, setLines] = useState<Line[]>(existing?.lines.map((l) => ({ description: l.description, qty: l.qty, unitPrice: l.unitPrice })) ?? [{ description: "", qty: "1", unitPrice: "" }]);
  const [costCentre, setCostCentre] = useState(existing?.costCentre ?? "");
  const [orgUnitId, setOrgUnitId] = useState(existing?.orgUnitId ?? "");
  const [forGroup, setForGroup] = useState(existing?.forGroup ?? false);
  const [neededBy, setNeededBy] = useState(existing?.neededBy ?? "");
  const [method, setMethod] = useState<ProcMethod | "">(existing && existing.method !== existing.suggestedMethod ? existing.method : "");
  const [directGround, setDirectGround] = useState<DirectGround | "">(existing?.directGround ?? "");
  const [directEvidence, setDirectEvidence] = useState(existing?.directEvidence ?? "");
  const [frameworkId, setFrameworkId] = useState(existing?.frameworkId ?? "");
  const qc = useQueryClient();

  const total = useMemo(() => lines.reduce((s, l) => s + (Number(l.qty.replaceAll(",", "")) || 0) * (Number(l.unitPrice.replaceAll(",", "")) || 0), 0), [lines]);
  const band = !policy ? null : total <= Number(policy.bands.micro) ? "micro" : total <= Number(policy.bands.small) ? "small" : total <= Number(policy.bands.medium) ? "medium" : "large";
  const chosen = method || (frameworkId ? "call_off" : directGround ? "direct" : band === "micro" ? "petty" : band === "large" ? "rft" : "rfq");
  const liveFrameworks = frameworks.filter((f) => f.live && f.entityId === unit?.legalId && f.category === category);

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const body: RequisitionInput = { entityId, category, title, justification, lines, costCentre, orgUnitId: forGroup ? "" : orgUnitId, forGroup, neededBy, method, directGround: chosen === "direct" ? directGround : "", directEvidence: chosen === "direct" ? directEvidence : "", frameworkId: chosen === "call_off" ? frameworkId : "", submit };
      return existing ? api("PUT /api/procurement/requisitions/:id", { params: { id: existing.id }, body }) : api("POST /api/procurement/requisitions", { body });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onSaved(r);
    },
  });
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(true);
      }}
    >
      <Field label="For" htmlFor="rq-entity">
        <Select id="rq-entity" value={entityId} onChange={(e) => setEntityId(e.target.value)} required>
          <option value="">Choose the company or unit…</option>
          {options?.units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.path.join(" › ")}
            </option>
          ))}
        </Select>
      </Field>
      {unit && unit.id === options?.holdingId && (
        <Field label="Who it is for" htmlFor="rq-for" hint="A purchase for the whole group serves every company, such as one shared licence">
          <Select id="rq-for" value={forGroup ? "group" : "self"} onChange={(e) => setForGroup(e.target.value === "group")}>
            <option value="self">The holding company itself</option>
            <option value="group">The whole group</option>
          </Select>
        </Field>
      )}
      {unit && !forGroup && (options?.orgUnits.some((o) => o.legalId === unit.legalId) ?? false) && (
        <Field label="For which unit (optional)" htmlFor="rq-unit" hint="The service unit or component unit that needs it">
          <Select id="rq-unit" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
            <option value="">The company as a whole</option>
            {options?.orgUnits
              .filter((o) => o.legalId === unit.legalId)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.type === "service" ? "service unit" : "component unit"})
                </option>
              ))}
          </Select>
        </Field>
      )}
      <Field label="Goods or services" htmlFor="rq-cat">
        <Select id="rq-cat" value={category} onChange={(e) => setCategory(e.target.value as ProcCategory)}>
          {ProcCategory.options.map((c) => (
            <option key={c} value={c}>
              {PROC_CATEGORY_LABEL[c]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="What is needed (a short title)" htmlFor="rq-title" className="sm:col-span-2">
        <Input id="rq-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Laptops for the design team" required />
      </Field>
      <Field label="Why it is needed" htmlFor="rq-why" className="sm:col-span-2">
        <Textarea id="rq-why" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} required />
      </Field>
      <div className="sm:col-span-2">
        <p className="mb-1.5 text-sm font-medium">Items, with estimated prices (VAT included)</p>
        <div className="grid gap-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_5rem_8rem_auto] gap-2">
              <Input aria-label={`Item ${i + 1}`} placeholder="Description" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
              <Input aria-label={`Quantity ${i + 1}`} inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
              <Input aria-label={`Unit price ${i + 1}`} inputMode="decimal" placeholder="Unit price" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} />
              <Button variant="ghost" size="icon" aria-label="Remove item" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button variant="secondary" size="sm" disabled={lines.length >= 30} onClick={() => setLines((ls) => [...ls, { description: "", qty: "1", unitPrice: "" }])}>
            <Plus className="h-4 w-4" /> Add an item
          </Button>
          <span>
            Estimated total <strong>{cedis(total)}</strong>
            {band && <span className="text-muted"> · {band} band</span>}
          </span>
        </div>
      </div>
      <Field label="Cost centre (optional)" htmlFor="rq-cc">
        <Input id="rq-cc" value={costCentre} onChange={(e) => setCostCentre(e.target.value)} placeholder="GIL-MKT-P001" />
      </Field>
      <Field label="Needed by (optional)" htmlFor="rq-by">
        <Input id="rq-by" type="date" value={neededBy ?? ""} onChange={(e) => setNeededBy(e.target.value)} />
      </Field>
      <Field label="Method" htmlFor="rq-method" className="sm:col-span-2" hint={`Centra suggests ${PROC_METHOD_LABEL[chosen as ProcMethod].toLowerCase()} for this value. Procurement can advise.`}>
        <Select id="rq-method" value={method} onChange={(e) => setMethod(e.target.value as ProcMethod | "")}>
          <option value="">As the policy suggests</option>
          {ProcMethod.options.map((m) => (
            <option key={m} value={m}>
              {PROC_METHOD_LABEL[m]}
            </option>
          ))}
        </Select>
      </Field>
      {chosen === "direct" && (
        <>
          <Field label="Ground for direct procurement" htmlFor="rq-ground" className="sm:col-span-2">
            <Select id="rq-ground" value={directGround} onChange={(e) => setDirectGround(e.target.value as DirectGround | "")}>
              <option value="">Choose…</option>
              {DirectGround.options.map((g) => (
                <option key={g} value={g}>
                  {DIRECT_GROUND_LABEL[g]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Evidence for the ground" htmlFor="rq-ev" className="sm:col-span-2" hint="Who else was considered and why they cannot supply it, or what makes it an emergency.">
            <Textarea id="rq-ev" rows={3} value={directEvidence} onChange={(e) => setDirectEvidence(e.target.value)} />
          </Field>
        </>
      )}
      {chosen === "call_off" && (
        <Field label="Framework agreement" htmlFor="rq-fw" className="sm:col-span-2" hint={liveFrameworks.length ? undefined : "No framework agreement in force covers this company and category."}>
          <Select id="rq-fw" value={frameworkId} onChange={(e) => setFrameworkId(e.target.value)}>
            <option value="">Choose…</option>
            {liveFrameworks.map((f) => (
              <option key={f.id} value={f.id}>
                {f.number} {f.title} ({f.supplierName}, up to {cedis(f.perOrder)} per order, {cedis(f.remaining)} left)
              </option>
            ))}
          </Select>
        </Field>
      )}
      {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
        <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate(false)}>
          Save as draft
        </Button>
        <Button type="submit" disabled={save.isPending}>
          Send for approval
        </Button>
      </div>
    </form>
  );
}

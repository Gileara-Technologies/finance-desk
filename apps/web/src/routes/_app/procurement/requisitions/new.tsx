import {
  DIRECT_GROUND_LABEL,
  DirectGround,
  PROC_CATEGORY_LABEL,
  PROC_METHOD_LABEL,
  ProcCategory,
  ProcMethod,
  type RequisitionInput,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import {
  FlatSection,
  InspectorRail,
  InspectorSection,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { cedis, day, useFrameworks, usePolicy, useProcOptions } from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/requisitions/new")({ component: NewRequisition });

type Line = { description: string; qty: string; unitPrice: string };

const STEPS = [
  { id: "context", title: "Request & Context", subtitle: "Who the purchase is for, what is needed, and why." },
  { id: "items", title: "Line Items & Budget", subtitle: "Itemised quantities, estimated VAT-inclusive prices, and procurement method." },
  { id: "review", title: "Review & Submit", subtitle: "Confirm every detail before saving as draft or sending for approval." },
] as const;

function parseNum(v: string): number {
  return Number(v.replaceAll(",", "")) || 0;
}

function NewRequisition() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const options = useProcOptions().data;

  const [stepIndex, setStepIndex] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);

  const [entityId, setEntityId] = useState("");
  const [category, setCategory] = useState<ProcCategory>("goods");
  const [title, setTitle] = useState("");
  const [justification, setJustification] = useState("");
  const [neededBy, setNeededBy] = useState("");

  const [lines, setLines] = useState<Line[]>([{ description: "", qty: "1", unitPrice: "" }]);
  const [costCentre, setCostCentre] = useState("");
  const [method, setMethod] = useState<ProcMethod | "">("");
  const [directGround, setDirectGround] = useState<DirectGround | "">("");
  const [directEvidence, setDirectEvidence] = useState("");
  const [frameworkId, setFrameworkId] = useState("");

  const unit = options?.units.find((u) => u.id === entityId);
  const policy = usePolicy(unit?.legalId ?? "").data?.policy;
  const frameworks = useFrameworks().data?.frameworks ?? [];

  const total = useMemo(
    () => lines.reduce((s, l) => s + parseNum(l.qty) * parseNum(l.unitPrice), 0),
    [lines],
  );
  const band = !policy
    ? null
    : total <= Number(policy.bands.micro)
      ? "micro"
      : total <= Number(policy.bands.small)
        ? "small"
        : total <= Number(policy.bands.medium)
          ? "medium"
          : "large";
  const chosen: ProcMethod =
    method || (frameworkId ? "call_off" : directGround ? "direct" : band === "micro" ? "petty" : band === "large" ? "rft" : "rfq");
  const liveFrameworks = frameworks.filter((f) => f.live && f.entityId === unit?.legalId && f.category === category);
  const selectedFramework = liveFrameworks.find((f) => f.id === frameworkId);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const body: RequisitionInput = {
        entityId,
        category,
        title,
        justification,
        lines,
        costCentre,
        neededBy,
        method,
        directGround: chosen === "direct" ? directGround : "",
        directEvidence: chosen === "direct" ? directEvidence : "",
        frameworkId: chosen === "call_off" ? frameworkId : "",
        submit,
      };
      return api("POST /api/procurement/requisitions", { body });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      void navigate({ to: "/procurement/requisitions/$id", params: { id: r.id } });
    },
  });

  const validateStep = (idx: number): string | null => {
    if (idx === 0) {
      if (!entityId) return "Choose the company or unit this requisition is for.";
      if (!title.trim()) return "Enter a short title describing what is needed.";
      if (!justification.trim()) return "Explain why this purchase is needed.";
    }
    if (idx === 1) {
      const hasValidLine = lines.some((l) => l.description.trim().length > 0);
      if (!hasValidLine) return "Add at least one line item with a description.";
      for (let i = 0; i < lines.length; i += 1) {
        const l = lines[i];
        if (!l.description.trim()) return `Item ${i + 1} needs a description (or remove the blank row).`;
        if (parseNum(l.qty) <= 0) return `Item ${i + 1} needs a quantity greater than zero.`;
      }
      if (chosen === "direct" && !directGround) {
        return "Choose the ground for direct procurement.";
      }
      if (chosen === "call_off" && !frameworkId) {
        return "Choose the framework agreement for this call-off.";
      }
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(stepIndex);
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);
    setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
  };

  const handleBack = () => {
    setStepError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  };

  const handleJump = (target: number) => {
    if (save.isPending || target >= stepIndex) return;
    setStepError(null);
    setStepIndex(target);
  };

  const currentStep = STEPS[stepIndex];

  return (
    <PageShell>
      <PageHeader
        title="Raise a requisition"
        subtitle="Say what is needed. Your line manager approves it, then the Procurement team gets quotes, tenders or proposals and raises the order."
        icon={<Plus />}
        actions={
          <Link to="/procurement/requisitions">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" /> Requisitions
            </Button>
          </Link>
        }
      />
      <PageBody flush>
        <nav aria-label="Requisition steps" className="flex items-center gap-2 overflow-x-auto border-b border-border pb-4">
          {STEPS.map((step, index) => {
            const isCompleted = index < stepIndex;
            const isCurrent = index === stepIndex;
            const badge = (
              <span
                className={cn(
                  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors",
                  isCurrent && "bg-primary text-white",
                  isCompleted && "bg-success/15 text-success",
                  !isCurrent && !isCompleted && "border border-border bg-surface-2 text-muted",
                )}
              >
                {isCompleted ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
              </span>
            );

            return (
              <Fragment key={step.id}>
                {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted/60" aria-hidden="true" />}
                {isCompleted ? (
                  <button
                    type="button"
                    onClick={() => handleJump(index)}
                    disabled={save.isPending}
                    className="inline-flex shrink-0 items-center gap-2 rounded-md px-2 py-1 text-xs font-medium text-text/80 transition-colors hover:bg-surface-2 hover:text-text disabled:pointer-events-none"
                  >
                    {badge}
                    <span className="whitespace-nowrap">{step.title}</span>
                  </button>
                ) : (
                  <span
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-2 px-2 py-1 text-xs",
                      isCurrent ? "font-semibold text-text" : "font-medium text-muted",
                    )}
                  >
                    {badge}
                    <span className="whitespace-nowrap">{step.title}</span>
                  </span>
                )}
              </Fragment>
            );
          })}
        </nav>

        <SplitCanvas
          rail={
            <InspectorRail>
              <InspectorSection title="Live summary">
                <dl className="grid gap-3 text-xs">
                  <div>
                    <dt className="text-muted">Company / unit</dt>
                    <dd className="mt-0.5 font-medium text-text">{unit ? unit.path.join(" › ") : "Not selected"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Category</dt>
                    <dd className="mt-0.5 font-medium text-text">{PROC_CATEGORY_LABEL[category]}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Line items</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {lines.filter((l) => l.description.trim()).length} of {lines.length} filled
                    </dd>
                  </div>
                  <div className="border-t border-border pt-3">
                    <dt className="text-muted">Estimated total (VAT incl.)</dt>
                    <dd className="mt-0.5 text-base font-semibold tabular-nums text-text">{cedis(total)}</dd>
                    {band && <p className="mt-0.5 text-[11px] capitalize text-muted">{band} policy band</p>}
                  </div>
                  <div>
                    <dt className="text-muted">Procurement method</dt>
                    <dd className="mt-0.5 font-medium text-text">{PROC_METHOD_LABEL[chosen]}</dd>
                    {!method && <p className="mt-0.5 text-[11px] text-muted">Suggested automatically by policy</p>}
                  </div>
                  {costCentre && (
                    <div>
                      <dt className="text-muted">Cost centre</dt>
                      <dd className="mt-0.5 font-mono text-text">{costCentre}</dd>
                    </div>
                  )}
                  {neededBy && (
                    <div>
                      <dt className="text-muted">Needed by</dt>
                      <dd className="mt-0.5 text-text">{day(neededBy)}</dd>
                    </div>
                  )}
                </dl>
              </InspectorSection>

              <InspectorSection title="What happens next">
                <p className="text-xs leading-relaxed text-muted">
                  Saving as a draft lets you return later. Sending for approval routes the requisition to your line manager (and Finance + Company MD above GHS 50,000) before Procurement starts sourcing.
                </p>
              </InspectorSection>
            </InspectorRail>
          }
        >
          {stepError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{stepError}</span>
            </div>
          )}

          {save.error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{save.error.message}</span>
            </div>
          )}

          <FlatSection
            title={`${stepIndex + 1}. ${currentStep.title}`}
            badge={<span className="text-xs text-muted">Step {stepIndex + 1} of {STEPS.length}</span>}
            padded
          >
            <p className="mb-5 text-xs text-muted">{currentStep.subtitle}</p>

            {stepIndex === 0 && (
              <div className="grid gap-4 sm:grid-cols-2">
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
                  <Input
                    id="rq-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Laptops for the design team"
                    required
                  />
                </Field>
                <Field label="Why it is needed" htmlFor="rq-why" className="sm:col-span-2">
                  <Textarea
                    id="rq-why"
                    rows={4}
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    placeholder="Explain the business need, urgency, or project this supports…"
                    required
                  />
                </Field>
                <Field label="Needed by (optional)" htmlFor="rq-by">
                  <Input id="rq-by" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
                </Field>
              </div>
            )}

            {stepIndex === 1 && (
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-text">Items, with estimated prices (VAT included)</p>
                    <span className="text-xs tabular-nums text-muted">{lines.length} / 30</span>
                  </div>
                  <div className="grid gap-2">
                    <div className="hidden grid-cols-[1fr_5rem_8rem_auto] gap-2 text-[11px] font-medium uppercase tracking-[0.04em] text-muted sm:grid">
                      <span>Description</span>
                      <span>Qty</span>
                      <span>Unit price</span>
                      <span className="w-8" />
                    </div>
                    {lines.map((l, i) => (
                      <div key={i} className="grid grid-cols-[1fr_5rem_8rem_auto] gap-2">
                        <Input
                          aria-label={`Item ${i + 1}`}
                          placeholder="Description"
                          value={l.description}
                          onChange={(e) => setLine(i, { description: e.target.value })}
                        />
                        <Input
                          aria-label={`Quantity ${i + 1}`}
                          inputMode="decimal"
                          value={l.qty}
                          onChange={(e) => setLine(i, { qty: e.target.value })}
                        />
                        <Input
                          aria-label={`Unit price ${i + 1}`}
                          inputMode="decimal"
                          placeholder="Unit price"
                          value={l.unitPrice}
                          onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Remove item"
                          disabled={lines.length === 1}
                          onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={lines.length >= 30}
                      onClick={() => setLines((ls) => [...ls, { description: "", qty: "1", unitPrice: "" }])}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add an item
                    </Button>
                    <span className="tabular-nums">
                      Estimated total <strong>{cedis(total)}</strong>
                      {band && <span className="text-muted"> · {band} band</span>}
                    </span>
                  </div>
                </div>

                <Field label="Cost centre (optional)" htmlFor="rq-cc">
                  <Input
                    id="rq-cc"
                    value={costCentre}
                    onChange={(e) => setCostCentre(e.target.value)}
                    placeholder="GIL-MKT-P001"
                  />
                </Field>

                <Field
                  label="Method"
                  htmlFor="rq-method"
                  hint={`Centra suggests ${PROC_METHOD_LABEL[chosen].toLowerCase()} for this value. Procurement can advise.`}
                >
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
                      <Select
                        id="rq-ground"
                        value={directGround}
                        onChange={(e) => setDirectGround(e.target.value as DirectGround | "")}
                      >
                        <option value="">Choose…</option>
                        {DirectGround.options.map((g) => (
                          <option key={g} value={g}>
                            {DIRECT_GROUND_LABEL[g]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label="Evidence for the ground"
                      htmlFor="rq-ev"
                      className="sm:col-span-2"
                      hint="Who else was considered and why they cannot supply it, or what makes it an emergency."
                    >
                      <Textarea
                        id="rq-ev"
                        rows={3}
                        value={directEvidence}
                        onChange={(e) => setDirectEvidence(e.target.value)}
                      />
                    </Field>
                  </>
                )}

                {chosen === "call_off" && (
                  <Field
                    label="Framework agreement"
                    htmlFor="rq-fw"
                    className="sm:col-span-2"
                    hint={liveFrameworks.length ? undefined : "No framework agreement in force covers this company and category."}
                  >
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
              </div>
            )}

            {stepIndex === 2 && (
              <div className="space-y-6">
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted">Company / unit</dt>
                    <dd className="mt-0.5 font-medium">{unit ? unit.path.join(" › ") : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Category</dt>
                    <dd className="mt-0.5">{PROC_CATEGORY_LABEL[category]}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted">Title</dt>
                    <dd className="mt-0.5 font-medium">{title}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted">Justification</dt>
                    <dd className="mt-0.5 whitespace-pre-line text-text/90">{justification}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Method</dt>
                    <dd className="mt-0.5 flex items-center gap-2">
                      <span>{PROC_METHOD_LABEL[chosen]}</span>
                      {band && <Badge>{band} band</Badge>}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Needed by</dt>
                    <dd className="mt-0.5">{neededBy ? day(neededBy) : "Not set"}</dd>
                  </div>
                  {costCentre && (
                    <div>
                      <dt className="text-xs text-muted">Cost centre</dt>
                      <dd className="mt-0.5 font-mono text-xs">{costCentre}</dd>
                    </div>
                  )}
                  {chosen === "direct" && directGround && (
                    <div>
                      <dt className="text-xs text-muted">Direct procurement ground</dt>
                      <dd className="mt-0.5">{DIRECT_GROUND_LABEL[directGround]}</dd>
                    </div>
                  )}
                  {chosen === "direct" && directEvidence && (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted">Direct procurement evidence</dt>
                      <dd className="mt-0.5 whitespace-pre-line">{directEvidence}</dd>
                    </div>
                  )}
                  {chosen === "call_off" && selectedFramework && (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted">Framework agreement</dt>
                      <dd className="mt-0.5">
                        {selectedFramework.number} {selectedFramework.title} ({selectedFramework.supplierName})
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="overflow-x-auto border-y border-border">
                  <table className="w-full text-sm">
                    <thead className="border-b border-border bg-surface-2/40 text-left text-xs text-muted">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Item</th>
                        <th className="px-3 py-2 text-right font-medium">Qty</th>
                        <th className="px-3 py-2 text-right font-medium">Unit price</th>
                        <th className="py-2 pl-3 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {lines.map((l, i) => {
                        const lineTotal = parseNum(l.qty) * parseNum(l.unitPrice);
                        return (
                          <tr key={i}>
                            <td className="py-2 pr-3">{l.description}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{l.qty}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cedis(parseNum(l.unitPrice))}</td>
                            <td className="py-2 pl-3 text-right font-medium tabular-nums">{cedis(lineTotal)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-border bg-surface-2/30 font-medium">
                        <td colSpan={3} className="py-2.5 pr-3 text-right text-xs uppercase tracking-[0.04em] text-muted">
                          Estimated total (VAT included)
                        </td>
                        <td className="py-2.5 pl-3 text-right tabular-nums">{cedis(total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div>
                {stepIndex === 0 ? (
                  <Link to="/procurement/requisitions">
                    <Button variant="ghost" disabled={save.isPending}>
                      Cancel
                    </Button>
                  </Link>
                ) : (
                  <Button type="button" variant="secondary" onClick={handleBack} disabled={save.isPending}>
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {stepIndex < STEPS.length - 1 ? (
                  <Button type="button" onClick={handleNext}>
                    Continue <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={save.isPending}
                      onClick={() => save.mutate(false)}
                    >
                      Save as draft
                    </Button>
                    <Button
                      type="button"
                      loading={save.isPending}
                      onClick={() => save.mutate(true)}
                    >
                      <Send className="h-3.5 w-3.5" /> Send for approval
                    </Button>
                  </>
                )}
              </div>
            </div>
          </FlatSection>
        </SplitCanvas>
      </PageBody>
    </PageShell>
  );
}

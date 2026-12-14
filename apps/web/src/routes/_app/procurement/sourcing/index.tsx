import {
  DIRECT_GROUND_LABEL,
  DirectGround,
  EVENT_STATUS_LABEL,
  EventMethod,
  PROC_CATEGORY_LABEL,
  PROC_METHOD_LABEL,
  ProcCategory,
  type EventInput,
  type ProcEvent,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, Gavel, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { api } from "@/lib/api";
import {
  STATUS_TONE,
  cedis,
  day,
  useEvents,
  useFrameworks,
  useProcOptions,
  useSuppliers,
} from "@/lib/procurement";

export const Route = createFileRoute("/_app/procurement/sourcing/")({ component: Sourcing });

/** RFQs, tenders, RFPs, direct purchases and call-offs this person runs, sits on the panel for, or decides. */
function Sourcing() {
  const { data, isLoading, error } = useEvents();
  const [starting, setStarting] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [methodFilter, setMethodFilter] = useState("");
  const navigate = useNavigate();

  const allEvents = data?.events ?? [];

  const counts = useMemo(() => {
    let open = 0;
    let evaluation = 0;
    let onPanel = 0;
    for (const e of allEvents) {
      if (e.status === "open") open += 1;
      if (e.status === "evaluation") evaluation += 1;
      if (e.me.onPanel) onPanel += 1;
    }
    return { total: allEvents.length, open, evaluation, onPanel };
  }, [allEvents]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEvents.filter((e) => {
      if (statusFilter && e.status !== statusFilter) return false;
      if (methodFilter && e.method !== methodFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.number.toLowerCase().includes(q) ||
        e.entityName.toLowerCase().includes(q) ||
        (e.requisitionNumber?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allEvents, methodFilter, search, statusFilter]);

  type EventRow = (typeof allEvents)[number];

  const columns: DataGridColumn<EventRow>[] = useMemo(
    () => [
      {
        key: "number",
        header: "Number",
        width: 130,
        sortable: true,
        sortValue: (e) => e.number,
        render: (e) => <span className="font-mono text-xs text-muted">{e.number}</span>,
      },
      {
        key: "title",
        header: "Sourcing event",
        minWidth: 260,
        sortable: true,
        sortValue: (e) => e.title,
        render: (e) => (
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                to="/procurement/sourcing/$id"
                params={{ id: e.id }}
                onClick={(ev) => ev.stopPropagation()}
                className="font-medium text-text hover:underline"
              >
                {e.title}
              </Link>
              {e.me.onPanel && <Badge>On the panel</Badge>}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted">
              {e.entityName}
              {e.requisitionNumber && ` · ${e.requisitionNumber}`}
            </p>
          </div>
        ),
      },
      {
        key: "method",
        header: "Method",
        width: 160,
        sortable: true,
        sortValue: (e) => PROC_METHOD_LABEL[e.method],
        render: (e) => <span className="text-muted">{PROC_METHOD_LABEL[e.method]}</span>,
      },
      {
        key: "status",
        header: "Status",
        width: 140,
        sortable: true,
        sortValue: (e) => EVENT_STATUS_LABEL[e.status],
        render: (e) => <Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>,
      },
      {
        key: "closesOn",
        header: "Closes",
        width: 120,
        sortable: true,
        sortValue: (e) => e.closesOn ?? "",
        render: (e) => <span className="whitespace-nowrap text-muted">{e.closesOn ? day(e.closesOn) : "—"}</span>,
      },
      {
        key: "value",
        header: "Value",
        align: "right",
        width: 150,
        sortable: true,
        sortValue: (e) => Number(e.recommendation?.amount ?? e.estimate ?? 0) || 0,
        render: (e) => (
          <span className="whitespace-nowrap font-medium tabular-nums">
            {e.recommendation ? cedis(e.recommendation.amount) : e.estimate ? `est. ${cedis(e.estimate)}` : "—"}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        title="Sourcing"
        subtitle="Quotes, tenders, proposals, direct purchases and call-offs. Most start from an approved requisition."
        icon={<Gavel />}
        actions={
          data?.team ? (
            <Button size="sm" onClick={() => setStarting(true)}>
              <Plus className="h-3.5 w-3.5" /> New sourcing event
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && (
          <>
            <StatStripSkeleton cols={4} />
            <TableSkeleton rows={6} />
          </>
        )}
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error.message}</span>
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={4}>
              <MetricTile label="Total events" value={counts.total} />
              <MetricTile
                label="Open for bids"
                value={counts.open}
                tone={counts.open > 0 ? "accent" : "default"}
              />
              <MetricTile
                label="In evaluation"
                value={counts.evaluation}
                tone={counts.evaluation > 0 ? "warn" : "default"}
              />
              <MetricTile label="On your panel" value={counts.onPanel} />
            </StatStrip>

            <FilterBar
              actions={
                <span className="text-xs tabular-nums text-muted">
                  {list.length} {list.length === 1 ? "event" : "events"}
                </span>
              }
            >
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search number, title, company, requisition…"
                  className="h-8 pl-8 text-xs"
                  aria-label="Search sourcing events"
                />
              </div>
              <Select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 w-auto min-w-[140px] text-xs"
              >
                <option value="">All statuses</option>
                {Object.entries(EVENT_STATUS_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by method"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="h-8 w-auto min-w-[150px] text-xs"
              >
                <option value="">All methods</option>
                {EventMethod.options.map((m) => (
                  <option key={m} value={m}>
                    {PROC_METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
              {(search || statusFilter || methodFilter) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("");
                    setMethodFilter("");
                  }}
                >
                  Clear
                </Button>
              )}
            </FilterBar>

            <DataGrid
              flush
              id="proc-sourcing"
              columns={columns}
              rows={list}
              rowKey={(e) => e.id}
              onRowOpen={(e) => void navigate({ to: "/procurement/sourcing/$id", params: { id: e.id } })}
              empty={
                <EmptyState
                  compact
                  icon={<Gavel />}
                  title="No sourcing events here"
                  description={
                    search || statusFilter || methodFilter
                      ? "No sourcing events match your current filters."
                      : "Most events start from an approved requisition."
                  }
                  action={
                    data.team ? (
                      <Button size="sm" onClick={() => setStarting(true)}>
                        <Plus className="h-3.5 w-3.5" /> New sourcing event
                      </Button>
                    ) : undefined
                  }
                />
              }
            />
          </>
        )}

        <StartSourcingStepModal
          open={starting}
          onOpenChange={setStarting}
          onSaved={(e) => {
            setStarting(false);
            void navigate({ to: "/procurement/sourcing/$id", params: { id: e.id } });
          }}
        />
      </PageBody>
    </PageShell>
  );
}

function StartSourcingStepModal({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (e: ProcEvent) => void;
}) {
  const options = useProcOptions().data;
  const teamUnits = options?.units.filter((u) => u.team) ?? [];
  const [entityId, setEntityId] = useState("");
  const legalId = options?.units.find((u) => u.id === entityId)?.legalId ?? "";
  const suppliers = (useSuppliers(entityId, Boolean(entityId)).data?.suppliers ?? []).filter(
    (s) => s.status === "approved" || s.status === "prospective",
  );
  const frameworks = (useFrameworks().data?.frameworks ?? []).filter((f) => f.live && f.entityId === legalId);

  const [method, setMethod] = useState<EventMethod>("rfq");
  const [category, setCategory] = useState<ProcCategory>("goods");
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState("");
  const [closesOn, setClosesOn] = useState("");
  const [invited, setInvited] = useState<string[]>([]);
  const [panel, setPanel] = useState<string[]>([]);
  const [directGround, setDirectGround] = useState<DirectGround | "">("");
  const [directEvidence, setDirectEvidence] = useState("");
  const [frameworkId, setFrameworkId] = useState("");
  const [amount, setAmount] = useState("");
  const [isFramework, setIsFramework] = useState(false);
  const [fw, setFw] = useState({ months: 24, perOrder: "", ceiling: "" });

  const qc = useQueryClient();
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = useMutation({
    mutationFn: () => {
      const body: EventInput = {
        entityId,
        requisitionId: "",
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
        amount,
      };
      return api("POST /api/procurement/events", { body });
    },
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onSaved(e);
    },
  });

  const selectedUnit = teamUnits.find((u) => u.id === entityId);
  const selectedFramework = frameworks.find((f) => f.id === frameworkId);
  const invitedNames = suppliers.filter((s) => invited.includes(s.id)).map((s) => s.name);
  const panelNames = (options?.people ?? []).filter((p) => panel.includes(p.email)).map((p) => p.name);

  const steps: StepModalStep[] = [
    {
      id: "event",
      title: "Event & Scope",
      subtitle: "Choose the company, sourcing method, category, and scope.",
      validate: () => {
        if (!entityId) return "Choose the company or unit for this event.";
        if (!title.trim()) return "Enter a title for this sourcing event.";
        if ((method === "direct" || method === "call_off") && !amount.trim()) {
          return method === "call_off" ? "Enter the call-off value in GHS." : "Enter the estimated value in GHS.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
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
          <Field label="Method" htmlFor="ev-method">
            <Select id="ev-method" value={method} onChange={(e) => setMethod(e.target.value as EventMethod)}>
              {EventMethod.options.map((m) => (
                <option key={m} value={m}>
                  {PROC_METHOD_LABEL[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Goods or services" htmlFor="ev-cat">
            <Select id="ev-cat" value={category} onChange={(e) => setCategory(e.target.value as ProcCategory)}>
              {ProcCategory.options.map((c) => (
                <option key={c} value={c}>
                  {PROC_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          {(method === "direct" || method === "call_off") && (
            <Field label={method === "call_off" ? "Call-off value (GHS)" : "Estimated value (GHS)"} htmlFor="ev-amount">
              <Input
                id="ev-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </Field>
          )}
          <Field label="Title" htmlFor="ev-title" className="sm:col-span-2">
            <Input id="ev-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </Field>
          <Field
            label={method === "rfp" ? "Terms of reference" : "Specification or scope"}
            htmlFor="ev-scope"
            className="sm:col-span-2"
            hint={method === "rft" ? "For an open tender, say where it is advertised." : undefined}
          >
            <Textarea id="ev-scope" rows={4} value={scope} onChange={(e) => setScope(e.target.value)} />
          </Field>
        </div>
      ),
    },
    {
      id: "suppliers",
      title: method === "call_off" ? "Framework" : "Suppliers & Panel",
      subtitle:
        method === "call_off"
          ? "Select the active framework agreement for this call-off order."
          : "Configure invitations, closing date, evaluation panel, and framework terms.",
      validate: () => {
        if (method === "call_off" && !frameworkId) {
          return "Choose a framework agreement.";
        }
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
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
                  <Input id="ev-close" type="date" value={closesOn} onChange={(e) => setClosesOn(e.target.value)} />
                </Field>
              )}
              <fieldset className="sm:col-span-2">
                <legend className="mb-1.5 text-sm font-medium">
                  {method === "direct"
                    ? "The supplier"
                    : method === "rft"
                      ? "Suppliers invited (an open tender takes bids from any registered supplier)"
                      : "Suppliers invited"}
                </legend>
                {!entityId && <p className="text-sm text-muted">Choose the company first.</p>}
                <div className="grid max-h-44 gap-1 overflow-y-auto rounded-md border border-border p-2.5 text-sm sm:grid-cols-2">
                  {suppliers.map((s) => (
                    <label key={s.id} className="flex items-center gap-2">
                      <input
                        type={method === "direct" ? "radio" : "checkbox"}
                        name="ev-sup"
                        checked={invited.includes(s.id)}
                        onChange={() => setInvited(method === "direct" ? [s.id] : toggle(invited, s.id))}
                      />
                      <span>
                        {s.name} {s.status !== "approved" && <span className="text-xs text-warn">({s.status})</span>}
                      </span>
                    </label>
                  ))}
                  {entityId && !suppliers.length && <p className="text-muted">No suppliers yet. Add them on Suppliers.</p>}
                </div>
              </fieldset>
              {method !== "direct" && (
                <fieldset className="sm:col-span-2">
                  <legend className="mb-1.5 text-sm font-medium">Evaluation panel</legend>
                  <div className="grid max-h-36 gap-1 overflow-y-auto rounded-md border border-border p-2.5 text-sm sm:grid-cols-2">
                    {options?.people.map((p) => (
                      <label key={p.email} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={panel.includes(p.email)}
                          onChange={() => setPanel(toggle(panel, p.email))}
                        />
                        {p.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {method === "direct" && (
                <>
                  <Field label="Ground" htmlFor="ev-ground" className="sm:col-span-2">
                    <Select
                      id="ev-ground"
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
                  <Field label="Evidence" htmlFor="ev-ev" className="sm:col-span-2">
                    <Textarea id="ev-ev" rows={3} value={directEvidence} onChange={(e) => setDirectEvidence(e.target.value)} />
                  </Field>
                </>
              )}
              {method !== "direct" && (
                <div className="sm:col-span-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={isFramework}
                      onChange={(e) => setIsFramework(e.target.checked)}
                    />{" "}
                    The award sets up a framework agreement
                  </label>
                  {isFramework && (
                    <div className="mt-2.5 grid gap-3 sm:grid-cols-3">
                      <Field label="Term (months)" htmlFor="ev-fm">
                        <Input
                          id="ev-fm"
                          type="number"
                          min={1}
                          max={60}
                          value={fw.months}
                          onChange={(e) => setFw({ ...fw, months: Number(e.target.value) })}
                        />
                      </Field>
                      <Field label="Per order (GHS)" htmlFor="ev-fp">
                        <Input
                          id="ev-fp"
                          inputMode="decimal"
                          value={fw.perOrder}
                          onChange={(e) => setFw({ ...fw, perOrder: e.target.value })}
                        />
                      </Field>
                      <Field label="Ceiling (GHS)" htmlFor="ev-fc">
                        <Input
                          id="ev-fc"
                          inputMode="decimal"
                          value={fw.ceiling}
                          onChange={(e) => setFw({ ...fw, ceiling: e.target.value })}
                        />
                      </Field>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ),
    },
    {
      id: "review",
      title: "Review & Create",
      subtitle: "Confirm the sourcing setup before creating the draft.",
      content: (
        <div className="space-y-4">
          {save.error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{save.error.message}</span>
            </div>
          )}
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Company / unit</dt>
              <dd className="mt-0.5 font-medium">{selectedUnit ? selectedUnit.path.join(" › ") : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Method</dt>
              <dd className="mt-0.5 font-medium">{PROC_METHOD_LABEL[method]}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Category</dt>
              <dd className="mt-0.5">{PROC_CATEGORY_LABEL[category]}</dd>
            </div>
            {(method === "direct" || method === "call_off") && amount && (
              <div>
                <dt className="text-xs text-muted">{method === "call_off" ? "Call-off value" : "Estimated value"}</dt>
                <dd className="mt-0.5 font-medium tabular-nums">{cedis(amount)}</dd>
              </div>
            )}
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted">Title</dt>
              <dd className="mt-0.5 font-medium">{title}</dd>
            </div>
            {scope && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">{method === "rfp" ? "Terms of reference" : "Specification / scope"}</dt>
                <dd className="mt-0.5 whitespace-pre-line text-text/90">{scope}</dd>
              </div>
            )}
            {method === "call_off" && selectedFramework && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Framework agreement</dt>
                <dd className="mt-0.5">
                  {selectedFramework.number} {selectedFramework.title} ({selectedFramework.supplierName})
                </dd>
              </div>
            )}
            {method !== "call_off" && method !== "direct" && (
              <div>
                <dt className="text-xs text-muted">Bids close on</dt>
                <dd className="mt-0.5">{closesOn ? day(closesOn) : "Not set"}</dd>
              </div>
            )}
            {method !== "call_off" && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">{method === "direct" ? "Supplier" : "Invited suppliers"}</dt>
                <dd className="mt-0.5">{invitedNames.length ? invitedNames.join(", ") : "None selected"}</dd>
              </div>
            )}
            {method !== "call_off" && method !== "direct" && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Evaluation panel</dt>
                <dd className="mt-0.5">{panelNames.length ? panelNames.join(", ") : "None selected"}</dd>
              </div>
            )}
            {method === "direct" && directGround && (
              <div>
                <dt className="text-xs text-muted">Direct ground</dt>
                <dd className="mt-0.5">{DIRECT_GROUND_LABEL[directGround]}</dd>
              </div>
            )}
            {isFramework && method !== "direct" && method !== "call_off" && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Sets up framework agreement</dt>
                <dd className="mt-0.5 tabular-nums">
                  {fw.months} months · {fw.perOrder ? cedis(fw.perOrder) : "—"} per order · ceiling{" "}
                  {fw.ceiling ? cedis(fw.ceiling) : "—"}
                </dd>
              </div>
            )}
          </dl>
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open={open}
      onOpenChange={onOpenChange}
      title="Start sourcing without a requisition"
      description="For a direct purchase or a call-off from a framework agreement that needs no requisition, or an event the team runs itself."
      size="lg"
      steps={steps}
      loading={save.isPending}
      finishLabel={method === "call_off" ? "Raise the call-off order" : "Create the draft"}
      onFinish={async () => {
        await save.mutateAsync();
      }}
    />
  );
}

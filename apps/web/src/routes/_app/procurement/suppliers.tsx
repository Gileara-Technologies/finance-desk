import {
  CHECK_LABEL,
  CheckKey,
  PROC_CATEGORY_LABEL,
  ProcCategory,
  VETTING_STATUS_LABEL,
  type ProcSupplier,
  type VettingStatus,
} from "@finance-desk/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, BadgeCheck, Landmark, Plus, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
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

  const allSuppliers = data?.suppliers ?? [];
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return allSuppliers;
    return allSuppliers.filter(
      (s) => s.name.toLowerCase().includes(needle) || s.tin.toLowerCase().includes(needle),
    );
  }, [allSuppliers, q]);

  const stats = useMemo(() => {
    let approved = 0;
    let prospective = 0;
    let expiring = 0;
    for (const s of allSuppliers) {
      if (s.status === "approved") approved++;
      if (s.status === "prospective") prospective++;
      if (s.expiring.length > 0) expiring++;
    }
    return { total: allSuppliers.length, approved, prospective, expiring };
  }, [allSuppliers]);

  const columns = useMemo<DataGridColumn<ProcSupplier>[]>(() => {
    const cols: DataGridColumn<ProcSupplier>[] = [
      {
        key: "name",
        header: "Supplier",
        sortable: true,
        sortValue: (s) => s.name.toLowerCase(),
        render: (s) => (
          <div className="min-w-0 py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-text">{s.name}</span>
              {s.carriedOver && <Badge>Carried over</Badge>}
              {s.categories.map((c) => (
                <Badge key={c}>{PROC_CATEGORY_LABEL[c]}</Badge>
              ))}
            </div>
            {s.status === "prospective" && s.missing.length > 0 && (
              <p className="mt-1 text-xs text-muted">Still to record: {s.missing.join("; ")}</p>
            )}
            {s.statusNote && <p className="mt-0.5 text-xs text-muted">“{s.statusNote}”</p>}
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (s) => s.status,
        width: 140,
        render: (s) => <Badge tone={STATUS_TONE[s.status]}>{VETTING_STATUS_LABEL[s.status]}</Badge>,
      },
      {
        key: "tin",
        header: "TIN & bank",
        sortable: true,
        sortValue: (s) => s.tin,
        render: (s) => (
          <div className="text-xs">
            <p className="font-mono text-text">{s.tin ? `TIN ${s.tin}` : "No TIN"}</p>
            <p className="mt-0.5 text-muted">
              {s.bankConfirmedBy
                ? `Bank confirmed by ${s.bankConfirmedBy}`
                : s.hasBank
                  ? "Bank not yet confirmed"
                  : "No bank details"}
            </p>
          </div>
        ),
      },
      {
        key: "clearances",
        header: "Clearances & rating",
        render: (s) => (
          <div className="space-y-1 text-xs">
            {s.rating !== null ? (
              <p className="tabular-nums text-text">
                Rated {s.rating}/5 <span className="text-muted">({s.ratingCount})</span>
              </p>
            ) : (
              <p className="text-muted">Unrated</p>
            )}
            {s.expiring.map((x) => (
              <p key={x.check} className="flex items-center gap-1 text-warn">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {CHECK_LABEL[x.check]} {x.lapsed ? "expired" : "expires"} {day(x.expiresOn)}
                </span>
              </p>
            ))}
          </div>
        ),
      },
    ];

    if (data?.canVet) {
      cols.push({
        key: "actions",
        header: "",
        align: "right",
        width: 110,
        hideable: false,
        render: (s) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation();
              setVetting(s);
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Vetting
          </Button>
        ),
      });
    }

    return cols;
  }, [data?.canVet]);

  return (
    <PageShell>
      <PageHeader
        title="Suppliers"
        icon={<ShieldCheck />}
        actions={
          data?.canVet ? (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add supplier
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {data && (
          <StatStrip cols={4}>
            <MetricTile label="Suppliers" value={stats.total} hint={data.company} />
            <MetricTile label="Approved" value={stats.approved} tone={stats.approved ? "ok" : "default"} />
            <MetricTile label="Prospective" value={stats.prospective} tone={stats.prospective ? "accent" : "default"} />
            <MetricTile
              label="Clearance alerts"
              value={stats.expiring}
              tone={stats.expiring ? "warn" : "default"}
            />
          </StatStrip>
        )}

        <FilterBar>
          {companies.length > 1 && (
            <Select aria-label="Company" className="h-8 w-auto" value={chosen} onChange={(e) => setEntityId(e.target.value)}>
              {companies.map((u) => (
                <option key={u.legalId} value={u.legalId}>
                  {options?.units.find((x) => x.id === u.legalId)?.name ?? u.name}
                </option>
              ))}
            </Select>
          )}
          <Input
            type="search"
            aria-label="Search suppliers"
            placeholder="Search by name or TIN"
            className="h-8 max-w-xs"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </FilterBar>

        {isLoading && <TableSkeleton rows={5} />}
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            {error.message}
          </p>
        )}

        {data && !isLoading && (
          <DataGrid
            id="proc-suppliers"
            flush
            columns={columns}
            rows={list}
            rowKey={(s) => s.id}
            onRowOpen={data.canVet ? (s) => setVetting(s) : undefined}
            toolbarLeft={
              <span className="text-xs font-medium text-muted">
                {data.company} · <span className="tabular-nums">{list.length}</span>{" "}
                {list.length === 1 ? "supplier" : "suppliers"}
              </span>
            }
            empty={
              <EmptyState
                compact
                icon={<ShieldCheck />}
                title={q ? "No matching suppliers" : "No suppliers yet"}
                description={
                  q
                    ? "Try a different name or TIN."
                    : "Add a supplier to begin vetting and inviting bids."
                }
                action={
                  !q && data.canVet ? (
                    <Button size="sm" onClick={() => setAdding(true)}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add supplier
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}

        {adding && <AddSupplier entityId={chosen} onClose={() => setAdding(false)} />}
        {vetting && (
          <Vetting
            supplier={data?.suppliers.find((s) => s.id === vetting.id) ?? vetting}
            onClose={() => setVetting(null)}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function AddSupplier({ entityId, onClose }: { entityId: string; onClose: () => void }) {
  const [v, setV] = useState({
    name: "",
    tin: "",
    phone: "",
    email: "",
    address: "",
    bankName: "",
    bankAccountName: "",
    bankAccountNumber: "",
    bankBranch: "",
    momoNetwork: "",
    momoNumber: "",
    momoName: "",
    vatRegistered: false,
    note: "",
  });
  const [categories, setCategories] = useState<ProcCategory[]>(["goods"]);
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/suppliers", { body: { entityId, ...v, categories } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });

  const text = (
    k: keyof typeof v,
    label: string,
    extra: { className?: string; hint?: string; placeholder?: string } = {},
  ) => (
    <Field label={label} htmlFor={`as-${k}`} className={extra.className} hint={extra.hint}>
      <Input
        id={`as-${k}`}
        placeholder={extra.placeholder}
        value={String(v[k])}
        onChange={(e) => setV({ ...v, [k]: e.target.value })}
      />
    </Field>
  );

  const steps: StepModalStep[] = [
    {
      id: "company",
      title: "Company & Contacts",
      subtitle: "Identify the supplier, how to reach them, and what categories they supply.",
      validate: () => {
        if (!v.name.trim()) return "Enter the supplier's name before continuing.";
        return null;
      },
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          {text("name", "Name", { className: "sm:col-span-2", placeholder: "Legal or trading name" })}
          {text("phone", "Phone", { placeholder: "e.g. +233 24 000 0000" })}
          {text("email", "Email", { placeholder: "accounts@supplier.com" })}
          {text("address", "Address", { className: "sm:col-span-2", placeholder: "Physical or postal address" })}
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium text-text">Supplies</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {ProcCategory.options.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={categories.includes(c)}
                    onChange={() =>
                      setCategories(
                        categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c],
                      )
                    }
                  />
                  {PROC_CATEGORY_LABEL[c]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Note (optional)" htmlFor="as-note" className="sm:col-span-2">
            <Textarea
              id="as-note"
              rows={2}
              value={v.note}
              onChange={(e) => setV({ ...v, note: e.target.value })}
              placeholder="Internal notes or onboarding context"
            />
          </Field>
        </div>
      ),
    },
    {
      id: "payment",
      title: "Payment & Tax",
      subtitle: "Record tax registration and bank or Mobile Money details. A second person will confirm bank details.",
      content: (
        <div className="grid gap-4 sm:grid-cols-2">
          {text("tin", "TIN or Ghana Card PIN")}
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={v.vatRegistered}
                onChange={(e) => setV({ ...v, vatRegistered: e.target.checked })}
              />
              VAT registered
            </label>
          </div>
          {text("bankName", "Bank")}
          {text("bankBranch", "Branch")}
          {text("bankAccountName", "Account name")}
          {text("bankAccountNumber", "Account number")}
          {text("momoNetwork", "MoMo network")}
          {text("momoNumber", "MoMo number")}
          {text("momoName", "MoMo account name", { className: "sm:col-span-2" })}
        </div>
      ),
    },
    {
      id: "review",
      title: "Review & Save",
      subtitle: "Confirm the details below. The supplier starts as prospective until vetted and approved.",
      content: (
        <div className="space-y-4 text-sm">
          <div className="border-b border-border pb-3">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
              Company &amp; Contacts
            </h3>
            <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-muted">Name</dt>
              <dd className="font-medium text-text">{v.name || "—"}</dd>
              <dt className="text-muted">Phone</dt>
              <dd className="text-text">{v.phone || "—"}</dd>
              <dt className="text-muted">Email</dt>
              <dd className="text-text">{v.email || "—"}</dd>
              <dt className="text-muted">Address</dt>
              <dd className="text-text">{v.address || "—"}</dd>
              <dt className="text-muted">Supplies</dt>
              <dd className="text-text">
                {categories.length ? categories.map((c) => PROC_CATEGORY_LABEL[c]).join(", ") : "None selected"}
              </dd>
              {v.note && (
                <>
                  <dt className="text-muted">Note</dt>
                  <dd className="text-text">{v.note}</dd>
                </>
              )}
            </dl>
          </div>
          <div>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
              Payment &amp; Tax
            </h3>
            <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-muted">TIN / PIN</dt>
              <dd className="font-mono text-text">{v.tin || "—"}</dd>
              <dt className="text-muted">VAT registered</dt>
              <dd className="text-text">{v.vatRegistered ? "Yes" : "No"}</dd>
              <dt className="text-muted">Bank</dt>
              <dd className="text-text">
                {v.bankName ? `${v.bankName}${v.bankBranch ? ` · ${v.bankBranch}` : ""}` : "—"}
              </dd>
              <dt className="text-muted">Bank account</dt>
              <dd className="font-mono text-text">
                {v.bankAccountNumber
                  ? `${v.bankAccountNumber}${v.bankAccountName ? ` (${v.bankAccountName})` : ""}`
                  : "—"}
              </dd>
              <dt className="text-muted">Mobile Money</dt>
              <dd className="text-text">
                {v.momoNumber
                  ? `${v.momoNetwork ? `${v.momoNetwork} · ` : ""}${v.momoNumber}${v.momoName ? ` (${v.momoName})` : ""}`
                  : "—"}
              </dd>
            </dl>
          </div>
          {save.error && (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs text-danger">
              {save.error.message}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add a supplier"
      description="Starts prospective: may bid, but no order goes to it until vetted and approved. Someone else confirms its bank details."
      size="lg"
      steps={steps}
      finishLabel="Add supplier"
      loading={save.isPending}
      onFinish={async () => {
        try {
          await save.mutateAsync();
        } catch {
          // Error is displayed via save.error
        }
      }}
    />
  );
}

function Vetting({ supplier: s, onClose }: { supplier: ProcSupplier; onClose: () => void }) {
  const [categories, setCategories] = useState<ProcCategory[]>(s.categories);
  const [relatedParties, setRelated] = useState(s.relatedParties);
  const [checks, setChecks] = useState<Record<string, { ref: string; expiresOn: string }>>(
    Object.fromEntries(
      CheckKey.options.map((k) => [k, { ref: s.checks[k]?.ref ?? "", expiresOn: s.checks[k]?.expiresOn ?? "" }]),
    ),
  );
  const [status, setStatus] = useState<VettingStatus>(s.status);
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["proc"] });

  const save = useMutation({
    mutationFn: () =>
      api("PUT /api/procurement/suppliers/:id/vetting", {
        params: { id: s.id },
        body: { categories, relatedParties, checks },
      }),
    onSuccess: done,
  });

  const bank = useMutation({
    mutationFn: () => api("POST /api/procurement/suppliers/:id/confirm-bank", { params: { id: s.id } }),
    onSuccess: done,
  });

  const decide = useMutation({
    mutationFn: () =>
      api("POST /api/procurement/suppliers/:id/status", {
        params: { id: s.id },
        body: { status, note },
      }),
    onSuccess: done,
  });

  const expires = (k: string) => k === "tax_clearance" || k === "ssnit" || k === "licence" || k === "vat";

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Vetting: ${s.name}`}
      description="Record each document's number or reference, and its expiry where it has one."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form="vetting-checks-form" variant="primary" loading={save.isPending}>
            Save checks
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <form
          id="vetting-checks-form"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {CheckKey.options.map((k) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_10.5rem_minmax(0,7rem)] sm:items-end">
              <Field label={CHECK_LABEL[k]} htmlFor={`vt-${k}`}>
                <Input
                  id={`vt-${k}`}
                  placeholder="Number or reference"
                  value={checks[k].ref}
                  onChange={(e) => setChecks({ ...checks, [k]: { ...checks[k], ref: e.target.value } })}
                />
              </Field>
              {expires(k) ? (
                <Field label="Expires" htmlFor={`vt-${k}-x`}>
                  <Input
                    id={`vt-${k}-x`}
                    type="date"
                    value={checks[k].expiresOn}
                    onChange={(e) => setChecks({ ...checks, [k]: { ...checks[k], expiresOn: e.target.value } })}
                  />
                </Field>
              ) : (
                <span />
              )}
              <span className="truncate pb-2 text-xs text-muted">
                {s.checks[k]?.recordedBy ? `by ${s.checks[k]?.recordedBy}` : ""}
              </span>
            </div>
          ))}
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-text">Supplies</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {ProcCategory.options.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={categories.includes(c)}
                    onChange={() =>
                      setCategories(categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c])
                    }
                  />
                  {PROC_CATEGORY_LABEL[c]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            label="Related parties"
            htmlFor="vt-rel"
            hint="Any director, owner or employee related to someone at the group. Write “None” if there are none."
          >
            <Textarea id="vt-rel" rows={2} value={relatedParties} onChange={(e) => setRelated(e.target.value)} />
          </Field>
          {save.error && (
            <p role="alert" className="text-sm text-danger">
              {save.error.message}
            </p>
          )}
        </form>

        {s.hasBank && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm">
            <span className="text-xs text-muted">
              {s.bankConfirmedBy
                ? `Bank details confirmed by ${s.bankConfirmedBy} on ${day(s.bankConfirmedAt)}`
                : `Bank details entered by ${s.bankEnteredBy ?? "someone"}; a second person confirms them by calling the supplier on a number from an independent source.`}
            </span>
            {!s.bankConfirmedBy && (
              <Button size="sm" variant="secondary" disabled={bank.isPending} onClick={() => bank.mutate()}>
                <Landmark className="h-3.5 w-3.5" aria-hidden="true" /> I confirmed them
              </Button>
            )}
            {bank.error && <p className="w-full text-xs text-danger">{bank.error.message}</p>}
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
            <Input
              id="vt-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={status === "suspended" || status === "debarred" ? "Why (required)" : ""}
            />
          </Field>
          <Button type="submit" variant="secondary" disabled={decide.isPending || status === s.status}>
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> Set status
          </Button>
          {decide.error && (
            <p role="alert" className="text-sm text-danger sm:col-span-3">
              {decide.error.message}
            </p>
          )}
        </form>
      </div>
    </Dialog>
  );
}

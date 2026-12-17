import type {
  ApprovalChain,
  ApprovalChainConditions,
  ApprovalChainList,
  ApprovalChainStep,
  ApprovalStepKind,
  OrgEntity,
  OrgOffice,
  OrgPerson,
  OrgUnit,
  OrgView,
  ResolvedApprovalChain,
  VaultRecord,
} from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Building, Crown, Download, GitBranch, Layers, Lock, Network, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import { AiActivityBadge, AiActivityFilter, AiRunsContent, isAiActivity, type ActivityFilterMode } from "@/components/AiAudit";
import { EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { SettingsLayout, type SettingsNavGroup } from "@/components/layout/SettingsLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

const OrgTabSchema = z.enum(["chains", "vault", "ai"]);
type OrgTab = z.infer<typeof OrgTabSchema>;
type VaultFlags = { open?: "all" | "hr_admin" | null; grants?: boolean; audit?: boolean };

export const Route = createFileRoute("/_app/org")({
  validateSearch: z.object({
    tab: OrgTabSchema.optional().catch(undefined),
  }),
  component: OrganisationPage,
});

const CLASS_LABEL: Record<string, string> = {
  independent_office: "Independent office",
  group_function: "Group function",
  business_unit: "Business unit",
  department: "Department",
};

const KIND_LABEL: Record<string, string> = {
  holding: "Holding company",
  subsidiary: "Subsidiary",
  component: "Component",
};

const STEP_LABEL: Record<string, string> = {
  initiate: "Initiates",
  review: "Reviews",
  recommend: "Recommends",
  approve: "Approves",
  dual: "Both approve",
};

const MODULE_LABEL: Record<string, string> = {
  finance: "Finance",
  hr: "HR",
  procurement: "Procurement",
};

const isoToday = () => new Date().toISOString().slice(0, 10);

function initials(name?: string, email?: string) {
  const src = (name || email || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function PersonChip({ person }: { person: { email: string; name?: string } | null | undefined }) {
  if (!person) return <span className="text-muted">Vacant</span>;
  const label = person.name || person.email;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-medium text-muted ring-1 ring-border"
      >
        {initials(person.name, person.email)}
      </span>
      <span>{label}</span>
    </span>
  );
}

function whoText(w: string, chains: ApprovalChainList) {
  if (w === "requester") return "The person who starts it";
  if (w === "rel:operational") return "Their line manager";
  if (w === "rel:functional") return "Their functional supervisor";
  if (w.startsWith("office:")) return chains.offices[w.slice(7)] || w;
  const r = chains.roles.find((x) => x.id === w);
  return r ? r.label : w;
}

function conditionsText(c: ApprovalChainConditions, only = false) {
  const out: string[] = [];
  if (c.categories?.length) out.push(`for ${c.categories.join(" or ")} staff`);
  if (c.budgeted === true) out.push("within budget");
  if (c.budgeted === false) out.push("outside the budget");
  if (c.independentOffice) out.push("for independent offices");
  if (c.minDays !== undefined) out.push(`${c.minDays} days or more`);
  if (c.minAmount) out.push(`GHS ${c.minAmount} or more`);
  if (c.maxAmount) out.push(`up to GHS ${c.maxAmount}`);
  if (c.flags?.length) out.push(c.flags.map((f) => f.replace(/_/g, " ")).join(", "));
  return out.length ? `Used ${out.join(", ")}` : only ? "Used for every case" : "Used otherwise";
}

function whoOptions(chains: ApprovalChainList): [string, string][] {
  return [
    ["requester", "The person who starts it"],
    ["rel:operational", "Their line manager"],
    ["rel:functional", "Their functional supervisor"],
    ...Object.entries(chains.offices).map(([k, t]): [string, string] => [`office:${k}`, t]),
    ...chains.roles.map((r): [string, string] => [r.id, `Role: ${r.label}`]),
  ];
}

/** Approval chains, AI activity and the restricted vault. The structure itself lives in HR. */
function OrganisationPage() {
  const { data: me } = useMe();
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const vault = ((me as Record<string, unknown> | undefined)?.vault ?? {}) as VaultFlags;
  const hasVault = Boolean(vault.open || vault.grants || vault.audit);

  const switchTab = (next: OrgTab) => {
    void navigate({ to: "/org", search: { tab: next }, replace: true });
  };

  const { data: org, isLoading, error } = useQuery({
    queryKey: ["org"],
    queryFn: () => api("GET /api/org"),
  });

  const refreshOrg = () => qc.invalidateQueries({ queryKey: ["org"] });

  const navGroups = useMemo<SettingsNavGroup[]>(() => {
    const securityItems: SettingsNavGroup["items"] = [
      { id: "chains", label: "Approval chains", icon: <ShieldCheck /> },
      { id: "ai", label: "AI activity", icon: <Sparkles /> },
    ];
    if (hasVault) {
      securityItems.push({ id: "vault", label: "Restricted records", icon: <Lock /> });
    }
    return [
      {
        heading: "Access & Security",
        items: securityItems,
      },
    ];
  }, [hasVault]);

  const currentTab: OrgTab = tab ?? "chains";
  const activeTab: OrgTab = currentTab === "vault" && !hasVault ? "chains" : currentTab;

  return (
    <PageShell>
      <PageHeader
        icon={<Building />}
        title="Approvals and records"
      />
      <PageBody>
        {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
        {isLoading && <TableSkeleton rows={6} />}

        {org && (
          <SettingsLayout
            title="Organisation sections"
            groups={navGroups}
            activeId={activeTab}
            onSelect={(id) => switchTab(id as OrgTab)}
            wide
          >
            {activeTab === "chains" && <ChainsTab org={org} unitId={unit?.id || ""} unitName={unit?.name || ""} />}
            {activeTab === "ai" && (
              <AiActivityTab
                isAdmin={(me?.units ?? []).some((u) => u.role === "admin")}
                unitId={unit?.id}
              />
            )}
            {activeTab === "vault" && hasVault && <VaultTab org={org} vault={vault} unit={unit} />}
          </SettingsLayout>
        )}
      </PageBody>
    </PageShell>
  );
}

// ---- Tab 1: Org chart -----------------------------------------------------------------------

function ChainsTab({ org, unitId, unitName }: { org: OrgView; unitId: string; unitName: string }) {
  const qc = useQueryClient();
  const [moduleFilter, setModuleFilter] = useState("");
  const [editing, setEditing] = useState<{ chain: ApprovalChain | null; area: string } | null>(null);
  const [historyOf, setHistoryOf] = useState<ApprovalChain | null>(null);

  const { data: chains, isLoading, error } = useQuery({
    queryKey: ["approvals"],
    queryFn: () => api("GET /api/approvals"),
  });

  const byArea = useMemo(() => {
    if (!chains) return [];
    const map = new Map<string, ApprovalChain[]>();
    for (const c of chains.chains.filter((x) => !moduleFilter || x.module === moduleFilter)) {
      const list = map.get(c.area) || [];
      list.push(c);
      map.set(c.area, list);
    }
    return [...map.entries()];
  }, [chains, moduleFilter]);

  return (
    <>
      <Card>
        <CardHeader className="flex-wrap gap-3">
          <div>
            <h2 className="font-semibold">Approval chains</h2>
          </div>
          <Select
            aria-label="Module"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="h-9 w-44"
          >
            <option value="">Every module</option>
            <option value="finance">Finance</option>
            <option value="hr">HR</option>
            <option value="procurement">Procurement</option>
          </Select>
        </CardHeader>
        <CardBody className="space-y-6">
          {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
          {isLoading && <p className="text-sm text-muted">Loading…</p>}

          {chains && (
            <>
              <ChainTryBox chains={chains} people={org.people} unitId={unitId} unitName={unitName} />

              <div className="space-y-6">
                {byArea.map(([area, list]) => {
                  const info = chains.areas[area] || { title: area, module: list[0]!.module };
                  return (
                    <section key={area} className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
                        <h3 className="text-sm font-semibold tracking-[-0.01em]">{info.title}</h3>
                        <Badge tone="neutral">{MODULE_LABEL[info.module] || info.module}</Badge>
                        <div className="flex-1" />
                        {chains.editable[info.module] && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditing({ chain: null, area })}
                          >
                            Add a chain
                          </Button>
                        )}
                      </div>
                      <div className="grid gap-3">
                        {list.map((c) => (
                          <article
                            key={c.id}
                            className={cn(
                              "rounded-lg border border-border bg-surface p-4",
                              !c.active && "opacity-60",
                            )}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <strong className="font-semibold">{c.title}</strong>
                                <div className="text-xs text-muted">
                                  {conditionsText(c.conditions, list.length === 1)}
                                  {!c.active && " · switched off"}
                                </div>
                              </div>
                              <div className="flex gap-1.5">
                                <Button variant="ghost" size="sm" onClick={() => setHistoryOf(c)}>
                                  History
                                </Button>
                                {chains.editable[c.module] && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => setEditing({ chain: c, area: c.area })}
                                  >
                                    Edit
                                  </Button>
                                )}
                              </div>
                            </div>
                            <ol className="mt-3 space-y-2">
                              {c.steps.map((st, idx) => (
                                <li
                                  key={idx}
                                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-surface-2/60 px-3 py-2 text-sm"
                                >
                                  <Badge tone={st.kind === "approve" || st.kind === "dual" ? "ok" : "neutral"}>
                                    {STEP_LABEL[st.kind] || st.kind}
                                  </Badge>
                                  <span className="font-medium">{st.label}</span>
                                  <span className="text-xs text-muted">
                                    {st.who.map((w) => whoText(w, chains)).join(" + ")}
                                  </span>
                                  {st.note && <span className="w-full text-xs text-muted">{st.note}</span>}
                                </li>
                              ))}
                            </ol>
                            {c.recordKeeper && (
                              <p className="mt-2.5 text-xs text-muted">
                                Record kept by: {whoText(c.recordKeeper, chains)}
                              </p>
                            )}
                          </article>
                        ))}
                      </div>
                    </section>
                  );
                })}
                {!byArea.length && <p className="text-sm text-muted">No chains.</p>}
              </div>
            </>
          )}
        </CardBody>
      </Card>

      {editing && chains && (
        <EditChainDialog
          chain={editing.chain}
          area={editing.area}
          chains={chains}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await qc.invalidateQueries({ queryKey: ["approvals"] });
          }}
        />
      )}

      {historyOf && <ChainHistoryDialog chain={historyOf} onClose={() => setHistoryOf(null)} />}
    </>
  );
}

function ChainTryBox({
  chains,
  people,
  unitId,
  unitName,
}: {
  chains: ApprovalChainList;
  people: OrgPerson[];
  unitId: string;
  unitName: string;
}) {
  const areaKeys = Object.keys(chains.areas);
  const [area, setArea] = useState(areaKeys[0] || "expenditure");
  const [subject, setSubject] = useState("");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<ResolvedApprovalChain | undefined>(undefined);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await api("POST /api/approvals/resolve", {
        body: {
          area,
          unitId,
          subject: subject || undefined,
          facts: {
            amount: amount || undefined,
            days: days ? Number(days) : undefined,
            budgeted: true,
          },
        },
      });
      setResult(r);
    } catch (e2) {
      setErr((e2 as Error).message);
      setResult(undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded-lg border border-border bg-surface-2/40 p-4">
      <summary className="cursor-pointer text-sm font-medium">Who would approve? Try a case</summary>
      <form onSubmit={run} className="mt-3 flex flex-wrap items-center gap-2">
        <Select aria-label="Decision" value={area} onChange={(e) => setArea(e.target.value)} className="h-9 w-full sm:w-56">
          {Object.entries(chains.areas).map(([k, a]) => (
            <option key={k} value={k}>
              {a.title}
            </option>
          ))}
        </Select>
        <Select aria-label="For whom" value={subject} onChange={(e) => setSubject(e.target.value)} className="h-9 w-full sm:w-48">
          <option value="">For me</option>
          {people.map((p) => (
            <option key={p.email} value={p.email}>
              {p.name || p.email}
            </option>
          ))}
        </Select>
        <Input
          placeholder="Amount (GHS)"
          inputMode="decimal"
          aria-label="Amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="h-9 w-full sm:w-36"
        />
        <Input
          type="number"
          placeholder="Days"
          aria-label="Days"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="h-9 w-24"
        />
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Working it out…" : "Show the chain"}
        </Button>
      </form>
      {err && <p className="mt-3 text-sm text-danger">{err}</p>}
      {result === null && <p className="mt-3 text-sm text-muted">No chain applies to that case.</p>}
      {result && (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">
            {result.chain.title}
            {unitName ? ` in ${unitName}` : ""}:
          </p>
          <ol className="space-y-1.5">
            {result.steps.map((st, idx) => (
              <li
                key={idx}
                className={cn(
                  "flex flex-wrap items-baseline gap-2 rounded-md border px-3 py-2 text-sm",
                  st.unfilled.length ? "border-warn/60 bg-warn-bg/40" : "border-border bg-surface",
                )}
              >
                <Badge tone={st.unfilled.length ? "warn" : "neutral"}>{STEP_LABEL[st.kind] || st.kind}</Badge>
                <span className="font-medium">{st.label}</span>
                <span className="text-xs text-muted">
                  {st.groups
                    .map((g) =>
                      g.people.length
                        ? `${g.label}: ${(g.names || g.people).slice(0, 4).join(", ")}${g.people.length > 4 ? "…" : ""}`
                        : `${g.label}: nobody yet`,
                    )
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </details>
  );
}

type EditableStep = {
  kind: ApprovalStepKind;
  whoA: string;
  whoB: string;
  label: string;
  key?: string;
  note?: string;
};

function EditChainDialog({
  chain,
  area,
  chains,
  onClose,
  onSaved,
}: {
  chain: ApprovalChain | null;
  area: string;
  chains: ApprovalChainList;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const opts = useMemo(() => whoOptions(chains), [chains]);
  const cond = chain?.conditions || {};
  const [title, setTitle] = useState(chain?.title || "");
  const [steps, setSteps] = useState<EditableStep[]>(() => {
    const src: ApprovalChainStep[] = chain
      ? chain.steps
      : [
          { kind: "initiate", who: ["requester"], label: "" },
          { kind: "approve", who: ["rel:operational"], label: "" },
        ];
    return src.map((st) => ({
      kind: st.kind,
      whoA: st.who[0] || "requester",
      whoB: st.who[1] || "",
      label: st.label || "",
      key: st.key,
      note: st.note,
    }));
  });
  const [categories, setCategories] = useState((cond.categories || []).join(", "));
  const [budgeted, setBudgeted] = useState(cond.budgeted === true ? "yes" : cond.budgeted === false ? "no" : "");
  const [independentOffice, setIndependentOffice] = useState(Boolean(cond.independentOffice));
  const [minAmount, setMinAmount] = useState(cond.minAmount || "");
  const [minDays, setMinDays] = useState(cond.minDays !== undefined ? String(cond.minDays) : "");
  const [flags, setFlags] = useState((cond.flags || []).join(", "));
  const [sort, setSort] = useState(String(chain ? chain.sort : 50));
  const [recordKeeper, setRecordKeeper] = useState(chain?.recordKeeper || "");
  const [active, setActive] = useState(chain ? chain.active : true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const updateStep = (idx: number, patch: Partial<EditableStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const splitList = (t: string) =>
      t
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    const payload = {
      area: chain ? chain.area : area,
      title,
      steps: steps.map((st) => ({
        kind: st.kind,
        who: [st.whoA, st.whoB].filter(Boolean),
        label: st.label.trim(),
        key: st.key || undefined,
        note: st.note || undefined,
      })),
      conditions: {
        categories: splitList(categories),
        budgeted: budgeted === "yes" ? true : budgeted === "no" ? false : undefined,
        independentOffice: independentOffice || undefined,
        minAmount: minAmount || undefined,
        minDays: minDays === "" ? undefined : Number(minDays),
        flags: splitList(flags),
      },
      sort: Number(sort),
      recordKeeper,
      active,
    };
    try {
      if (chain) {
        await api("PUT /api/approvals/:id", { params: { id: chain.id }, body: payload });
      } else {
        await api("POST /api/approvals", { body: payload });
      }
      toast("Chain saved.");
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={chain ? `Edit: ${chain.title}` : `Add a chain: ${chains.areas[area]?.title || area}`}
      description="The change takes effect for new cases at once and is recorded with what it replaced."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" htmlFor="chain-title">
          <Input
            id="chain-title"
            required
            maxLength={100}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </Field>

        <div className="space-y-2">
          <div className="text-sm font-medium">
            Steps, in order: what each does, who acts (two for a dual approval), and the step in words
          </div>
          {steps.map((st, idx) => (
            <div key={idx} className="grid gap-2 rounded-md border border-border bg-surface-2/40 p-2.5 sm:grid-cols-12">
              <Select
                aria-label="What this step does"
                value={st.kind}
                onChange={(e) => updateStep(idx, { kind: e.target.value as ApprovalStepKind })}
                className="h-9 sm:col-span-3"
              >
                {Object.entries(STEP_LABEL).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Who acts"
                value={st.whoA}
                onChange={(e) => updateStep(idx, { whoA: e.target.value })}
                className="h-9 sm:col-span-4"
              >
                {opts.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="And (for two)"
                value={st.whoB}
                onChange={(e) => updateStep(idx, { whoB: e.target.value })}
                className="h-9 sm:col-span-4"
              >
                <option value="">(only one)</option>
                {opts.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Select>
              <div className="flex items-center justify-end sm:col-span-1">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={Boolean(st.key)}
                  title={st.key ? "Centra looks this step up; change who holds it instead" : "Remove step"}
                  aria-label="Remove step"
                  onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <Input
                maxLength={120}
                placeholder="What happens, in words"
                aria-label="Step description"
                value={st.label}
                onChange={(e) => updateStep(idx, { label: e.target.value })}
                className="h-9 sm:col-span-12"
              />
            </div>
          ))}
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              setSteps((prev) => [...prev, { kind: "review", whoA: "requester", whoB: "", label: "" }])
            }
          >
            <Plus className="h-4 w-4" aria-hidden /> Add a step
          </Button>
        </div>

        <div className="border-t border-border pt-3">
          <p className="mb-3 text-sm font-semibold">When this chain is used (leave blank for every case)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Staff categories (subsidiary, group, executive)" htmlFor="chain-cats">
              <Input id="chain-cats" value={categories} onChange={(e) => setCategories(e.target.value)} />
            </Field>
            <Field label="Budget" htmlFor="chain-budget">
              <Select id="chain-budget" value={budgeted} onChange={(e) => setBudgeted(e.target.value)}>
                <option value="">Either</option>
                <option value="yes">Within budget</option>
                <option value="no">Outside the budget</option>
              </Select>
            </Field>
            <Field label="From this amount (GHS)" htmlFor="chain-min-amt">
              <Input
                id="chain-min-amt"
                inputMode="decimal"
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
              />
            </Field>
            <Field label="From this many days" htmlFor="chain-min-days">
              <Input
                id="chain-min-days"
                type="number"
                min={0}
                max={366}
                value={minDays}
                onChange={(e) => setMinDays(e.target.value)}
              />
            </Field>
            <Field label="Flags (e.g. unpaid, suspension, off cycle)" htmlFor="chain-flags">
              <Input id="chain-flags" value={flags} onChange={(e) => setFlags(e.target.value)} />
            </Field>
            <Field label="Order (lower is checked first)" htmlFor="chain-sort">
              <Input id="chain-sort" type="number" value={sort} onChange={(e) => setSort(e.target.value)} />
            </Field>
            <Field label="Record kept by" htmlFor="chain-rk" className="sm:col-span-2">
              <Select id="chain-rk" value={recordKeeper} onChange={(e) => setRecordKeeper(e.target.value)}>
                <option value="">-</option>
                {opts
                  .filter(([v]) => v !== "requester")
                  .map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={independentOffice}
                onChange={(e) => setIndependentOffice(e.target.checked)}
              />
              <span>Only for independent offices</span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span>In use</span>
            </label>
          </div>
        </div>

        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ChainHistoryDialog({ chain, onClose }: { chain: ApprovalChain; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["approval-history", chain.id],
    queryFn: () => api("GET /api/approvals/:id/history", { params: { id: chain.id } }),
  });

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`History: ${chain.title}`}>
      {isLoading && <p className="text-sm text-muted">Loading…</p>}
      {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
      {data && (
        <ol className="space-y-3 text-sm">
          {data.changes.map((x) => (
            <li key={x.id} className="border-b border-border pb-2.5 last:border-0">
              <div className="font-medium">
                {String(x.at).slice(0, 16).replace("T", " ")} · {x.byName}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                {x.before
                  ? `${x.after.steps.length} steps (was ${x.before.steps.length}): ${x.after.steps.map((s) => s.label).join(" → ")}`
                  : "Added"}
              </div>
            </li>
          ))}
          {!data.changes.length && (
            <li className="text-muted">Not changed since Centra set it up from the authority matrix.</li>
          )}
        </ol>
      )}
      <div className="mt-4 flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}

// ---- Tab 6: Restricted records (Vault) ------------------------------------------------------

function VaultTab({
  org,
  vault,
  unit,
}: {
  org: OrgView;
  vault: VaultFlags;
  unit: ReturnType<typeof useCurrentUnit>;
}) {
  const qc = useQueryClient();
  const [grantOpen, setGrantOpen] = useState(false);

  const personName = (email: string) => {
    const p = org.people.find((x) => x.email.toLowerCase() === email.toLowerCase());
    return p ? p.name || p.email : email;
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div>
            <h2 className="font-semibold">Restricted records</h2>
            <p className="mt-0.5 text-sm text-muted">
              Only people named here can open someone else&apos;s, with a reason each time. Every opening is logged.
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-8">
          {vault.open && (
            <VaultOpenSection
              people={org.people}
              canEdit={vault.open === "all"}
              personName={personName}
              onSaved={() => qc.invalidateQueries({ queryKey: ["vault-audit"] })}
            />
          )}
          {(vault.grants || vault.audit) && (
            <VaultGrantsSection onGiveAccess={() => setGrantOpen(true)} />
          )}
          {vault.audit && <VaultAuditSection unit={unit} />}
        </CardBody>
      </Card>

      {grantOpen && (
        <GiveVaultAccessDialog
          people={org.people}
          onClose={() => setGrantOpen(false)}
          onSaved={async () => {
            setGrantOpen(false);
            await qc.invalidateQueries({ queryKey: ["vault-grants"] });
          }}
        />
      )}
    </div>
  );
}

function VaultOpenSection({
  people,
  canEdit,
  personName,
  onSaved,
}: {
  people: OrgPerson[];
  canEdit: boolean;
  personName: (email: string) => string;
  onSaved: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [opened, setOpened] = useState<{ email: string; reason: string; record: VaultRecord } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const openRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (!email) {
      setErr("Choose the person");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const r = await api("POST /api/vault/open", { body: { email, reason } });
      setOpened({ email, reason, record: r });
      setDraft(Object.fromEntries(r.fields.map((f) => [f.key, f.value])));
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
      setOpened(null);
    } finally {
      setBusy(false);
    }
  };

  const saveRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (!opened) return;
    const fields: Record<string, string> = {};
    for (const f of opened.record.fields) {
      if ((draft[f.key] ?? "") !== f.value) fields[f.key] = draft[f.key] ?? "";
    }
    if (!Object.keys(fields).length) return;
    setSaving(true);
    try {
      const updated = await api("PUT /api/vault/record", {
        body: { email: opened.email, reason: opened.reason, fields },
      });
      setOpened({ ...opened, record: updated });
      setDraft(Object.fromEntries(updated.fields.map((f) => [f.key, f.value])));
      toast("Saved. The change is in the access audit.");
      await onSaved();
    } catch (e2) {
      toast((e2 as Error).message, "warn");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold tracking-[-0.01em]">Open a person&apos;s restricted record</h3>
        <p className="text-xs text-muted">
          {canEdit
            ? "You can open and correct every field."
            : "As an HR admin you see the emergency contacts only."}
        </p>
      </div>
      <form onSubmit={openRecord} className="flex flex-wrap items-center gap-2">
        <Select aria-label="Person" value={email} onChange={(e) => setEmail(e.target.value)} className="h-9 w-full sm:w-60">
          <option value="">Choose a person…</option>
          {people.map((p) => (
            <option key={p.email} value={p.email}>
              {p.name || p.email}
              {p.title ? ` · ${p.title}` : ""}
            </option>
          ))}
        </Select>
        <Input
          placeholder="Why you are opening it (logged)"
          aria-label="Reason"
          maxLength={200}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="h-9 min-w-64 flex-1"
        />
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Opening…" : "Open"}
        </Button>
      </form>
      {err && <p className="text-sm text-danger">{err}</p>}

      {opened && (
        <form onSubmit={saveRecord} className="rounded-lg border border-border bg-surface-2/40 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {opened.record.fields.map((f) => (
              <Field
                key={f.key}
                label={f.label}
                htmlFor={`vault-f-${f.key}`}
                className={f.key === "notes" || f.key === "homeAddress" ? "sm:col-span-2" : undefined}
              >
                {f.key === "notes" || f.key === "homeAddress" ? (
                  <Textarea
                    id={`vault-f-${f.key}`}
                    value={draft[f.key] ?? ""}
                    readOnly={!canEdit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  />
                ) : (
                  <Input
                    id={`vault-f-${f.key}`}
                    type={f.key === "dateOfBirth" ? "date" : "text"}
                    value={draft[f.key] ?? ""}
                    readOnly={!canEdit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  />
                )}
              </Field>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {opened.record.updatedAt
                ? `Last changed ${String(opened.record.updatedAt).slice(0, 10)}${opened.record.updatedBy ? ` by ${personName(opened.record.updatedBy)}` : ""}.`
                : "Nothing recorded yet."}
            </p>
            {canEdit && (
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

function VaultGrantsSection({ onGiveAccess }: { onGiveAccess: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["vault-grants"],
    queryFn: () => api("GET /api/vault/grants"),
  });

  const revoke = async (email: string) => {
    try {
      await api("POST /api/vault/grants/revoke", { body: { email } });
      toast("Access removed.");
      await qc.invalidateQueries({ queryKey: ["vault-grants"] });
    } catch (e2) {
      toast((e2 as Error).message, "warn");
    }
  };

  return (
    <section className="space-y-3 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-[-0.01em]">Who can open restricted records</h3>
        {data?.canGrant && (
          <Button variant="secondary" size="sm" onClick={onGiveAccess}>
            Give access
          </Button>
        )}
      </div>
      {isLoading && <p className="text-sm text-muted">Loading…</p>}
      {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
      {data && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {data.grants.map((p) => (
            <li key={p.email} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <PersonChip person={p} />
                <span className="text-xs text-muted">
                  {p.title || ""} · since {String(p.grantedAt).slice(0, 10)}
                </span>
              </div>
              {data.canGrant && (
                <Button variant="ghost" size="sm" onClick={() => void revoke(p.email)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
          {!data.grants.length && (
            <li className="px-4 py-4 text-sm text-muted">
              No one yet. Name the people the group&apos;s classification allows (e.g. Head of HR, CISO, compliance).
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function GiveVaultAccessDialog({
  people,
  onClose,
  onSaved,
}: {
  people: OrgPerson[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email) {
      setErr("Choose the person");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await api("POST /api/vault/grants", { body: { email } });
      toast("Access granted.");
      await onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Give access to restricted records"
      description="They can then open anyone's restricted record, giving a reason each time. Every opening is logged."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Person" htmlFor="vault-grant-email">
          <Select id="vault-grant-email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus>
            <option value="">Choose a person…</option>
            {people.map((p) => (
              <option key={p.email} value={p.email}>
                {p.name || p.email}
                {p.title ? ` · ${p.title}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="cx-actions flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Give access"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function VaultAuditSection({ unit }: { unit: ReturnType<typeof useCurrentUnit> }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState({ from: "", to: "" });

  const { data, isLoading, error } = useQuery({
    queryKey: ["vault-audit", applied.from, applied.to],
    queryFn: () =>
      api("GET /api/vault/audit", {
        query: { from: applied.from || undefined, to: applied.to || undefined },
      }),
  });

  useEffect(() => {
    if (data && !from && !to) {
      setFrom(data.from);
      setTo(data.to);
    }
  }, [data, from, to]);

  const onExport = async () => {
    if (!data) return;
    try {
      toast(
        await exportCsv(
          "Restricted-access-audit",
          ["When", "Who", "Whose record", "What", "Fields", "Reason"],
          data.entries.map((e) => [
            String(e.at).slice(0, 16),
            e.readerName,
            e.subjectName,
            e.action,
            e.fields.join(" "),
            e.reason,
          ]),
          { unit, groupWide: true },
        ),
      );
    } catch (e2) {
      toast((e2 as Error).message, "warn");
    }
  };

  return (
    <section className="space-y-3 border-t border-border pt-6">
      <div>
        <h3 className="text-sm font-semibold tracking-[-0.01em]">Access audit</h3>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ from, to });
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <Input
          type="date"
          aria-label="From"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="h-9 w-40"
        />
        <Input
          type="date"
          aria-label="To"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="h-9 w-40"
        />
        <Button type="submit" variant="secondary" size="sm">
          Show
        </Button>
        <div className="flex-1" />
        {data && (
          <Button variant="secondary" size="sm" onClick={() => void onExport()}>
            <Download className="h-4 w-4" aria-hidden /> Access audit CSV
          </Button>
        )}
      </form>
      {isLoading && <p className="text-sm text-muted">Loading…</p>}
      {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
      {data && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">When</th>
                <th className="py-2 pr-3 font-medium">Who</th>
                <th className="py-2 pr-3 font-medium">Whose record</th>
                <th className="py-2 pr-3 font-medium">What</th>
                <th className="py-2 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e, i) => (
                <tr key={`${e.at}-${e.reader}-${i}`} className="border-b border-border last:border-0">
                  <td className="whitespace-nowrap py-2 pr-3 tabular-nums text-muted">
                    {String(e.at).slice(0, 16).replace("T", " ")}
                  </td>
                  <td className="py-2 pr-3">{e.readerName}</td>
                  <td className="py-2 pr-3">{e.subjectName}</td>
                  <td className="py-2 pr-3">
                    {e.action === "update" ? "Changed" : "Opened"}
                    {e.fields.length ? ` (${e.fields.length} fields)` : ""}
                  </td>
                  <td className="py-2">{e.reason}</td>
                </tr>
              ))}
              {!data.entries.length && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-muted">
                    No one opened a restricted record in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- Tab: AI activity & runs ----------------------------------------------------------------

function AiActivityTab({ isAdmin, unitId }: { isAdmin: boolean; unitId?: string }) {
  const [filter, setFilter] = useState<ActivityFilterMode>("ai");
  const { data, isLoading, error } = useQuery({
    queryKey: ["activity", "org-ai", unitId || "_"],
    queryFn: () => api("GET /api/activity", { query: { limit: "100" }, unit: unitId }),
  });
  const allItems = data?.activity ?? [];
  const aiCount = allItems.filter(isAiActivity).length;
  const visible = filter === "ai" ? allItems.filter(isAiActivity) : allItems;

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <Card>
        <CardHeader>
          <div>
            <h2 className="font-semibold">AI run log</h2>
            <p className="mt-0.5 text-xs text-muted">
              {isAdmin
                ? "Inspect company-wide or personal Centra AI tool calls, refusals, and proposal outcomes."
                : "Inspect your own Centra AI tool calls and proposal outcomes."}
            </p>
          </div>
        </CardHeader>
        <CardBody>
          <AiRunsContent isAdmin={isAdmin} unitId={unitId} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Audit activity</h2>
            <p className="mt-0.5 text-xs text-muted">
              Confirmed actions are always recorded under the person&apos;s name and tagged when done with AI.
            </p>
          </div>
          <AiActivityFilter value={filter} onChange={setFilter} aiCount={aiCount} />
        </CardHeader>
        <CardBody className="p-0">
          {isLoading ? (
            <div className="p-5">
              <TableSkeleton rows={5} />
            </div>
          ) : error ? (
            <p className="p-5 text-sm text-danger">{(error as Error).message}</p>
          ) : visible.length === 0 ? (
            <div className="py-8">
              <EmptyState
                compact
                title={filter === "ai" ? "No actions done with Centra AI yet" : "No activity recorded yet"}
                description={
                  filter === "ai"
                    ? "Confirmed drafts and approvals completed via Centra AI will appear here."
                    : "Workspace actions will appear here as staff use Centra."
                }
              />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {visible.map((a) => {
                const doneWithAi = isAiActivity(a);
                return (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px] md:px-6"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <span className="min-w-0 text-text">{a.summary}</span>
                      {doneWithAi && <AiActivityBadge />}
                      <span className="text-xs text-muted">
                        {a.actorName || a.actor}
                        {a.unitName ? ` · ${a.unitName}` : ""}
                      </span>
                    </div>
                    <time
                      dateTime={a.at}
                      title={new Date(a.at).toLocaleString("en-GB")}
                      className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted"
                    >
                      {String(a.at).slice(0, 16).replace("T", " ")}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

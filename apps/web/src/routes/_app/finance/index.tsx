import type { ActivityItem, FinanceHome, Insights, TrackerItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronRight,
  ExternalLink,
  FileText,
  Inbox,
  LineChart,
  Plus,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { AiActivityBadge, AiActivityFilter, isAiActivity, type ActivityFilterMode } from "@/components/AiAudit";
import { DonutChart, MiniBarChart } from "@/components/charts";
import { ChartFrame, MonthChart } from "@/components/charts/MonthChart";
import {
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorRow,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { canSee } from "@/lib/access";
import { api, rememberUnit } from "@/lib/api";
import { cn } from "@/lib/cn";
import { cedis } from "@/lib/hr";
import { pageLink } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/")({ component: FinanceHomePage });

const RANK: Record<string, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

type Stat = {
  title: string;
  value: string;
  detail: string;
  to: "/finance/tracker" | "/finance/insights" | "/finance/expenditure" | "/finance/invoices" | "/finance/group" | "/finance/budget";
};

/** Each role sees the numbers for its own work first. */
function statsFor(h: FinanceHome, rank: number): Stat[] {
  const w = h.waiting.count;
  if (rank >= 4)
    return [
      { title: "Outstanding", value: cedis(h.outstanding), detail: "Unpaid, including units below", to: "/finance/group" },
      { title: "Invoices", value: String(h.invoices), detail: "In this unit only", to: "/finance/invoices" },
      { title: "Expenditure", value: String(h.moving), detail: "In approval, this unit only", to: "/finance/expenditure" },
      { title: "Your step", value: String(w), detail: w ? "Requests waiting for you, in every unit" : "Nothing waiting on you", to: "/finance/tracker" },
    ];
  if (rank === 3)
    return [
      { title: "Your step", value: String(w), detail: w ? "Requests waiting for your approval" : "Nothing waiting on you", to: "/finance/tracker" },
      { title: "Moving", value: String(h.moving), detail: "Requests in approval in this unit", to: "/finance/expenditure" },
      { title: "Your requests", value: String(h.mine.open), detail: "Open requests you raised", to: "/finance/tracker" },
      { title: "Budget", value: "View", detail: "How spending compares with the budget", to: "/finance/budget" },
    ];
  if (rank === 2)
    return [
      { title: "Your requests", value: String(h.mine.open), detail: h.mine.open ? "Open requests you raised" : "None open", to: "/finance/tracker" },
      { title: "Back with you", value: String(h.mine.returned), detail: h.mine.returned ? "Sent back to correct" : "Nothing to correct", to: "/finance/expenditure" },
      { title: "Drafts", value: String(h.mine.drafts), detail: "Not submitted yet", to: "/finance/expenditure" },
      { title: "Paid this year", value: String(h.mine.paid), detail: "Your requests that were paid", to: "/finance/tracker" },
    ];
  return [
    { title: "Outstanding", value: cedis(h.outstanding), detail: "Issued invoices not yet received", to: "/finance/invoices" },
    { title: "Invoices", value: String(h.invoices), detail: "In this unit", to: "/finance/invoices" },
    { title: "Expenditure", value: String(h.moving), detail: "In approval", to: "/finance/insights" },
    { title: "Insights", value: "Open", detail: "Income, spending and trends", to: "/finance/insights" },
  ];
}

function formatAge(days: number): string {
  if (days <= 0) return "Today";
  if (days === 1) return "1d";
  return `${days}d`;
}

function formatActivityTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(d);
  }
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(d);
}

/** Your day in Finance: CFO cockpit with flush KPIs, waiting queue, chronological activity ledger, and inspector rail. */
function FinanceHomePage() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const navigate = useNavigate();
  const [vatOpen, setVatOpen] = useState(false);

  const { data: home, isLoading, error } = useQuery({
    queryKey: ["finance-home", unit?.id],
    queryFn: () => api("GET /api/finance/home", { unit: unit!.id }),
    enabled: Boolean(unit),
    refetchInterval: 60_000,
  });

  const rank = RANK[home?.role ?? unit?.role ?? ""] ?? 0;
  const today = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const seesMoney = canSee("insights", me, unit);
  const year = new Date().getFullYear();
  const insights = useQuery({
    queryKey: ["insights", "unit", unit?.id, year],
    queryFn: () => api("GET /api/insights", { query: { scope: "unit", unit: unit!.id, year: String(year) }, unit: unit!.id }),
    enabled: Boolean(unit) && seesMoney,
  });

  if (me && !unit) {
    return (
      <PageShell>
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<Wallet />} title="No units assigned" description="Ask an admin to give your account a role." />
        </PageBody>
      </PageShell>
    );
  }

  const primaryAction =
    rank >= 2
      ? { label: "New expenditure", to: "/finance/expenditure" as const }
      : rank === 1
        ? { label: "View insights", to: "/finance/insights" as const }
        : null;

  const subtitleText = [
    today,
    home?.unit.legalName && home.unit.legalName !== home.unit.name ? home.unit.legalName : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const quickActions = [
    ...(rank >= 4
      ? [
          { label: "New invoice", to: "/finance/invoices" as const, icon: ReceiptText },
          { label: "New quote", to: "/finance/quotes" as const, icon: FileText },
        ]
      : []),
    ...(rank >= 2 ? [{ label: "Invoice ticket", to: "/finance/request" as const, icon: Inbox }] : []),
    { label: "Finance insights", to: "/finance/insights" as const, icon: LineChart },
  ];

  return (
    <PageShell>
      <PageHeader
        icon={<Wallet />}
        title={unit?.name ?? "Finance"}
        subtitle={subtitleText}
        actions={
          primaryAction ? (
            <Button size="sm" onClick={() => void navigate({ to: primaryAction.to })}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {primaryAction.label}
            </Button>
          ) : undefined
        }
      />

      <PageBody flush>
        {error && <p className="text-sm text-danger">{(error as Error).message}</p>}
        {isLoading && (
          <div className="space-y-5">
            <StatStripSkeleton cols={4} />
            <TableSkeleton rows={5} />
          </div>
        )}

        {home && (
          <SplitCanvas
            rail={
              <InspectorRail>
                <InspectorSection title="Quick actions">
                  <nav aria-label="Quick actions" className="-mx-2 flex flex-col">
                    {quickActions.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.to}
                          to={item.to}
                          className="group flex items-center justify-between gap-2 rounded-md px-2 py-2 text-[13px] font-medium text-text transition-colors hover:bg-surface-2 hover:text-accent"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon className="h-3.5 w-3.5 shrink-0 text-muted transition-colors group-hover:text-accent" aria-hidden="true" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted/70 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
                        </Link>
                      );
                    })}
                  </nav>
                </InspectorSection>

                {rank >= 4 && (
                  <InspectorSection
                    title="Tax & GRA compliance"
                    action={
                      <Link to="/finance/settings" className="text-xs font-medium text-accent hover:underline">
                        Unit details →
                      </Link>
                    }
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-text">
                          <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                          GRA Registered
                        </span>
                        <span className="text-xs text-muted">
                          {home.vat ? "Online VAT on" : "E-VAT pending"}
                        </span>
                      </div>

                      {home.vat ? (
                        <div className="pt-1">
                          <InspectorRow label="VAT collected" value={cedis(home.vat.collected)} />
                          <InspectorRow label="Remitted" value={cedis(home.vat.remitted)} />
                          <InspectorRow
                            label="Balance to remit"
                            value={
                              <span className={cn(Number(home.vat.balance) > 0 && "text-warn")}>
                                {cedis(home.vat.balance)}
                              </span>
                            }
                          />
                          <Button
                            variant="secondary"
                            size="sm"
                            className="mt-3 w-full"
                            onClick={() => setVatOpen(true)}
                          >
                            Record VAT payment
                          </Button>
                        </div>
                      ) : (
                        <p className="text-xs leading-relaxed text-muted">
                          Turn on online VAT payment in Unit details.
                        </p>
                      )}
                    </div>
                  </InspectorSection>
                )}

                <InspectorSection title="Your requests">
                  <div>
                    <InspectorRow label="Open" value={home.mine.open} />
                    <InspectorRow
                      label="Returned"
                      value={
                        <span className={cn(home.mine.returned > 0 && "text-warn")}>
                          {home.mine.returned}
                        </span>
                      }
                    />
                    <InspectorRow label="Drafts" value={home.mine.drafts} />
                    <InspectorRow label="Paid this year" value={home.mine.paid} />
                  </div>
                </InspectorSection>
              </InspectorRail>
            }
          >
            <StatStrip aria-label="Today" cols={4}>
              {statsFor(home, rank).map((s) => (
                <MetricTile
                  key={s.title}
                  label={s.title}
                  value={s.value}
                  hint={s.detail}
                  to={s.to}
                  tone={s.title === "Your step" && home.waiting.count > 0 ? "accent" : "default"}
                />
              ))}
            </StatStrip>

            {seesMoney && insights.data && <MoneyCharts d={insights.data} />}
            {seesMoney && insights.error && <p className="text-sm text-danger">{(insights.error as Error).message}</p>}

            {!seesMoney && <FinanceInsightsBand home={home} />}

            {rank !== 1 && <WaitingTable home={home} />}

            <ActivityLedger items={home.activity} currentUnitId={home.unit.id} />
          </SplitCanvas>
        )}

        {home?.vat && (
          <RecordVatDialog
            open={vatOpen}
            onOpenChange={setVatOpen}
            vat={home.vat}
            unitId={home.unit.id}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function FinanceInsightsBand({ home }: { home: FinanceHome }) {
  const topPending = [...home.waiting.items]
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 5);

  const barItems =
    topPending.length > 0
      ? topPending.map((item) => ({
          label: item.title || item.number || "Draft",
          value: Number(item.amount) || 0,
          formatted: cedis(item.amount),
          tone: item.type === "expense" ? ("warn" as const) : ("accent" as const),
        }))
      : [
          { label: "Paid this year", value: home.mine.paid, tone: "ok" as const },
          { label: "Open requests", value: home.mine.open, tone: "accent" as const },
          { label: "Drafts", value: home.mine.drafts, tone: "neutral" as const },
          { label: "Returned", value: home.mine.returned, tone: "warn" as const },
        ];

  return (
    <FlatSection
      title="Overview insights"
      padded
      action={
        <Link to="/finance/insights" className="text-xs font-medium text-accent hover:underline">
          Full insights →
        </Link>
      }
    >
      <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-border">
        <DonutChart
          title="Request pipeline"
          totalLabel="Requests"
          segments={[
            { label: "Waiting on you", value: home.waiting.count, tone: "warn" },
            { label: "In approval", value: home.moving, tone: "accent" },
            { label: "Your open", value: home.mine.open, tone: "info" },
            { label: "Paid (YTD)", value: home.mine.paid, tone: "ok" },
          ]}
        />
        <div className="md:pl-6">
          <MiniBarChart
            title={topPending.length > 0 ? "Pending queue by amount" : "Your request mix"}
            items={barItems}
          />
        </div>
      </div>
    </FlatSection>
  );
}

const SPEND_COLORS = ["var(--cx-series-1)", "var(--cx-series-2)", "var(--cx-series-3)"];

/** The year's money at a glance, for those who see the unit's records: this unit and those beneath it. */
function MoneyCharts({ d }: { d: Insights }) {
  const spend = [...d.spendByType].sort((a, b) => Number(b.amount) - Number(a.amount));
  const other = spend.slice(3).reduce((sum, t) => sum + Number(t.amount), 0);
  const segments = [
    ...spend.slice(0, 3).map((t, i) => ({ label: t.label, value: Number(t.amount), color: SPEND_COLORS[i] })),
    ...(other ? [{ label: "Other", value: other, tone: "neutral" as const }] : []),
  ];
  const ages = [
    { label: "Not yet due", value: d.ageing.current },
    { label: "1–30 days late", value: d.ageing.d30 },
    { label: "31–60 days late", value: d.ageing.d60 },
    { label: "61–90 days late", value: d.ageing.d90 },
    { label: "Over 90 days late", value: d.ageing.older },
  ];
  return (
    <>
      <MonthChart monthly={d.monthly} />
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartFrame title="Spending by type">
          {segments.length ? (
            <DonutChart totalLabel="GHS spent" segments={segments} />
          ) : (
            <EmptyState compact title="No expenditure paid this year yet." />
          )}
        </ChartFrame>
        <ChartFrame
          title="Unpaid invoices by age"
          headerRight={
            <Link to="/finance/insights" className="text-xs font-medium text-accent hover:underline">
              Full insights →
            </Link>
          }
        >
          {ages.some((a) => Number(a.value)) ? (
            <MiniBarChart items={ages.map((a) => ({ label: a.label, value: Number(a.value), formatted: cedis(a.value), tone: "accent" as const }))} />
          ) : (
            <EmptyState compact title="No unpaid invoices." />
          )}
        </ChartFrame>
      </div>
    </>
  );
}

function WaitingTable({ home }: { home: FinanceHome }) {
  const open = (i: TrackerItem) => {
    rememberUnit(i.unitId);
    location.href = pageLink(i.link || "/next/finance/expenditure");
  };

  return (
    <FlatSection
      title="Waiting on you"
      badge={
        <Badge tone={home.waiting.count > 0 ? "info" : "neutral"} className="tabular-nums">
          {home.waiting.count}
        </Badge>
      }
      action={
        <Link to="/finance/tracker" className="text-xs font-medium text-accent hover:underline">
          Open Tracker →
        </Link>
      }
    >
      {home.waiting.items.length === 0 ? (
        <div className="py-8">
          <EmptyState compact title="All caught up" description="Nothing is waiting on you right now." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-surface-2/35 text-[11px] font-medium text-muted">
                <th className="w-[120px] py-2.5 pl-5 pr-3 font-medium md:pl-6">Type</th>
                <th className="py-2.5 pr-3 font-medium">Request</th>
                <th className="w-[140px] py-2.5 pl-2 pr-5 text-right font-medium md:pr-6">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {home.waiting.items.map((i) => {
                const nextStepText = i.nextStep || i.statusLabel;
                return (
                  <tr
                    key={`${i.type}:${i.id}`}
                    onClick={() => open(i)}
                    className="group cursor-pointer transition-colors hover:bg-surface-2/60"
                  >
                    <td className="whitespace-nowrap py-3 pl-5 pr-3 align-top md:pl-6">
                      <Badge tone={i.type === "expense" ? "warn" : "ok"}>
                        {i.type === "expense" ? "Expenditure" : "Invoice"}
                      </Badge>
                    </td>
                    <td className="min-w-0 py-2.5 pr-3 align-top">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          open(i);
                        }}
                        className="flex w-full min-w-0 items-baseline gap-1.5 text-left"
                      >
                        <span className="shrink-0 font-mono text-xs font-semibold text-text group-hover:text-accent">
                          {i.number || "Draft"}
                        </span>
                        <span className="shrink-0 text-muted/70" aria-hidden="true">
                          ·
                        </span>
                        <span className="min-w-0 truncate text-text/90" title={i.title || "No payee"}>
                          {i.title || "No payee"}
                        </span>
                      </button>
                      <p
                        className="mt-0.5 truncate text-xs text-muted"
                        title={`${i.unitName} · ${nextStepText}`}
                      >
                        {nextStepText}
                      </p>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-2 pr-5 text-right align-top tabular-nums md:pr-6">
                      <div className="font-medium text-text">{cedis(i.amount)}</div>
                      <div
                        className={cn(
                          "mt-0.5 text-xs",
                          i.daysWaiting > 3 ? "font-medium text-warn" : "text-muted",
                        )}
                      >
                        {formatAge(i.daysWaiting)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </FlatSection>
  );
}

function ActivityLedger({ items, currentUnitId }: { items: ActivityItem[]; currentUnitId: string }) {
  const [filter, setFilter] = useState<ActivityFilterMode>("all");
  const aiCount = items.filter(isAiActivity).length;
  const visible = filter === "ai" ? items.filter(isAiActivity) : items;

  return (
    <FlatSection
      title="Recent financial activity"
      badge={
        visible.length > 0 ? (
          <span className="text-xs font-normal tabular-nums text-muted">{visible.length}</span>
        ) : undefined
      }
      action={
        <AiActivityFilter value={filter} onChange={setFilter} aiCount={aiCount} />
      }
    >
      {visible.length === 0 ? (
        <div className="py-8">
          <EmptyState
            compact
            title={filter === "ai" ? "No financial activity done with AI yet" : "No recent activity"}
            description={
              filter === "ai"
                ? "Invoices, quotes, and expenses created or submitted through Centra AI will appear here."
                : "New invoices, approvals, and payments will appear here."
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
                className="flex items-center justify-between gap-4 px-5 py-3 text-[13px] transition-colors hover:bg-surface-2/40 md:px-6"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" aria-hidden="true" />
                  <span className="line-clamp-2 min-w-0 text-text" title={a.summary}>
                    {a.summary}
                  </span>
                  {doneWithAi && <AiActivityBadge />}
                  <span className="hidden shrink-0 text-xs text-muted sm:inline">
                    {a.actorName || a.actor}
                    {a.unitId && a.unitId !== currentUnitId && a.unitName ? ` · ${a.unitName}` : ""}
                  </span>
                </div>
                <time
                  dateTime={a.at}
                  title={new Date(a.at).toLocaleString("en-GB")}
                  className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted"
                >
                  {formatActivityTime(a.at)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </FlatSection>
  );
}

/** Discord-style modal for recording a VAT remittance made on the GRA portal. */
function RecordVatDialog({
  open,
  onOpenChange,
  vat,
  unitId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vat: NonNullable<FinanceHome["vat"]>;
  unitId: string;
}) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");

  const record = useMutation({
    mutationFn: () =>
      api("POST /api/vat/payments", {
        body: { amount: amount.replaceAll(",", "").trim(), paidOn, reference: reference.trim() },
        unit: unitId,
      }),
    onSuccess: () => {
      toast("Payment recorded. It was not sent to GRA.");
      setAmount("");
      setReference("");
      void qc.invalidateQueries({ queryKey: ["finance-home"] });
      onOpenChange(false);
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!record.isPending) record.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title="Record VAT payment"
      description={`Balance to remit: ${cedis(vat.balance)} (collected ${cedis(vat.collected)}, remitted ${cedis(vat.remitted)}).`}
      footer={
        <>
          <a
            href="https://taxpayersportal.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
          >
            GRA portal <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" form="vat-payment-form" loading={record.isPending}>
              {record.isPending ? "Recording…" : "Record payment"}
            </Button>
          </div>
        </>
      }
    >
      <form id="vat-payment-form" onSubmit={submit} className="grid gap-4">
        <Field label="Amount paid (GHS)" htmlFor="vat-amount">
          <Input
            id="vat-amount"
            inputMode="decimal"
            placeholder={vat.balance}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Date paid" htmlFor="vat-date">
          <Input id="vat-date" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Portal reference" htmlFor="vat-ref">
          <Input
            id="vat-ref"
            required
            maxLength={80}
            placeholder="GRA receipt or reference"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
        {record.error && <p className="text-sm text-danger">{(record.error as Error).message}</p>}
      </form>
    </Dialog>
  );
}

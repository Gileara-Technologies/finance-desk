import type { ActivityItem, FinanceHome, TrackerItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ExternalLink, Sparkles } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { canSee } from "@/lib/access";
import { api, rememberUnit } from "@/lib/api";
import { cn } from "@/lib/cn";
import { cedis } from "@/lib/hr";
import { appVersion, compareVersions, lastSeen, useReleases } from "@/lib/news";
import { pageLink } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/")({ component: FinanceHomePage });

const RANK: Record<string, number> = { viewer: 1, staff: 2, approver: 3, finance: 4, admin: 5 };

/** A link to a page: router links for pages in the new app, plain links to the old ones still to move. */
type Go = { to: "/finance/tracker" | "/finance/insights" | "/finance/expenditure" | "/finance/invoices" | "/finance/group" | "/finance/budget" } | { href: string };
const TRACKER: Go = { to: "/finance/tracker" };
const INSIGHTS: Go = { to: "/finance/insights" };
const EXPENDITURE: Go = { to: "/finance/expenditure" };
const INVOICES: Go = { to: "/finance/invoices" };
const GROUP: Go = { to: "/finance/group" };
const BUDGET: Go = { to: "/finance/budget" };

function GoLink({ go, className, children }: { go: Go; className?: string; children: ReactNode }) {
  return "to" in go ? (
    <Link to={go.to} className={className}>
      {children}
    </Link>
  ) : (
    <a href={go.href} className={className}>
      {children}
    </a>
  );
}

type Stat = { title: string; value: string; detail: string; go: Go };

/** Each role sees the numbers for its own work first (the old home page's cards). */
function statsFor(h: FinanceHome, rank: number): Stat[] {
  const w = h.waiting.count;
  if (rank >= 4)
    return [
      { title: "Outstanding", value: cedis(h.outstanding), detail: "Issued invoices not yet received", go: GROUP },
      { title: "Invoices", value: String(h.invoices), detail: "In this unit", go: INVOICES },
      { title: "Expenditure", value: String(h.moving), detail: "Still moving through approval", go: EXPENDITURE },
      { title: "Your step", value: String(w), detail: w ? "Requests waiting for you, in every unit" : "Nothing waiting on you", go: TRACKER },
    ];
  if (rank === 3)
    return [
      { title: "Your step", value: String(w), detail: w ? "Requests waiting for your approval" : "Nothing waiting on you", go: TRACKER },
      { title: "Moving", value: String(h.moving), detail: "Requests in approval in this unit", go: EXPENDITURE },
      { title: "Your requests", value: String(h.mine.open), detail: "Open requests you raised", go: TRACKER },
      { title: "Budget", value: "View", detail: "How spending compares with the budget", go: BUDGET },
    ];
  if (rank === 2)
    return [
      { title: "Your requests", value: String(h.mine.open), detail: h.mine.open ? "Open requests you raised" : "None open", go: TRACKER },
      { title: "Back with you", value: String(h.mine.returned), detail: h.mine.returned ? "Sent back to correct" : "Nothing to correct", go: EXPENDITURE },
      { title: "Drafts", value: String(h.mine.drafts), detail: "Not submitted yet", go: EXPENDITURE },
      { title: "Paid this year", value: String(h.mine.paid), detail: "Your requests that were paid", go: TRACKER },
    ];
  return [
    { title: "Outstanding", value: cedis(h.outstanding), detail: "Issued invoices not yet received", go: INVOICES },
    { title: "Invoices", value: String(h.invoices), detail: "In this unit", go: INVOICES },
    { title: "Expenditure", value: String(h.moving), detail: "In approval", go: INSIGHTS },
    { title: "Insights", value: "Open", detail: "Income, spending and trends", go: INSIGHTS },
  ];
}

/** Your day in Finance: the numbers for your role, what is waiting on you, and what changed recently. */
function FinanceHomePage() {
  const me = useMe().data;
  const unit = useCurrentUnit();
  const { data: home, isLoading, error } = useQuery({
    queryKey: ["finance-home", unit?.id],
    queryFn: () => api("GET /api/finance/home", { unit: unit!.id }),
    enabled: Boolean(unit),
    refetchInterval: 60_000,
  });
  const rank = RANK[home?.role ?? unit?.role ?? ""] ?? 0;
  const today = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  if (me && !unit)
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">No units assigned</h1>
        <p className="mt-2 text-muted">Ask an admin to give your account a role.</p>
      </div>
    );

  // Quick actions for the work this role does (Finance-only).
  const actions: [string, string][] = [];
  if (rank >= 2) actions.push(["next/finance/expenditure?new=1", "New expenditure request"], ["next/finance/request", "Ask finance for an invoice"]);
  if (rank >= 4) actions.push(["next/finance/invoices", "New invoice"], ["next/finance/quotes", "New quote"]);
  if (rank === 1 || rank === 3) actions.push(["next/finance/insights", "See the numbers"]);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-7 md:px-8">
      <header className="grid gap-1">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-accent">{today}</p>
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-text">{unit?.name ?? "Finance"}</h1>
        <p className="max-w-[70ch] text-sm text-muted">
          {home?.unit.legalName && home.unit.legalName !== home.unit.name ? `A service of ${home.unit.legalName}` : "What needs you today."}
        </p>
      </header>

      {actions.length > 0 && (
        <nav aria-label="Quick actions" className="mt-5 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          {actions.map(([page, label], n) => (
            <a
              key={page}
              href={pageLink(`/${page}`)}
              className={cn(
                "inline-flex h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold shadow-xs transition-colors sm:h-9 sm:justify-start",
                n === 0 ? "bg-primary text-white hover:bg-primary-hover" : "border border-border-strong bg-surface text-text hover:bg-surface-2",
              )}
            >
              {label}
            </a>
          ))}
        </nav>
      )}

      {error && <p className="mt-6 text-sm text-danger">{(error as Error).message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {home && (
        <div className="mt-6 grid gap-5">
          <section aria-label="Today" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {statsFor(home, rank).map((s) => (
              <GoLink
                key={s.title}
                go={s.go}
                className="grid gap-1 rounded-xl border border-border bg-surface px-5 py-4 shadow-xs transition-all hover:border-accent hover:shadow-sm"
              >
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">{s.title}</span>
                <strong className="text-2xl font-bold tracking-tight tabular-nums text-text">{s.value}</strong>
                <span className="text-xs text-muted">{s.detail}</span>
              </GoLink>
            ))}
          </section>

          {rank !== 1 && <Waiting home={home} />}

          <Activity items={home.activity} />

          <LatestNews />

          {rank >= 4 && (
            <>
              {home.vat && <VatPanel vat={home.vat} unitId={home.unit.id} />}
              <aside aria-label="Tax status" className="rounded-xl border border-border border-l-[3px] border-l-accent bg-surface px-6 py-5 shadow-xs">
                <h2 className="text-[15px] font-semibold text-text">GRA</h2>
                <p className="mt-1.5 text-sm text-muted">
                  Registered with the GRA. Online VAT payment can be turned on in Unit details. Invoice clearance with GRA comes later. This is not a certified E-VAT invoice.
                </p>
              </aside>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Waiting({ home }: { home: FinanceHome }) {
  const open = (i: TrackerItem) => {
    rememberUnit(i.unitId);
    location.href = pageLink(i.link || "/next/finance/expenditure");
  };
  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold">Waiting on you</h2>
      </CardHeader>
      <CardBody>
        {home.waiting.items.length === 0 ? (
          <p className="text-sm text-muted">Nothing is waiting on you.</p>
        ) : (
          <ul className="divide-y divide-border">
            {home.waiting.items.map((i) => (
              <li key={`${i.type}:${i.id}`}>
                <button type="button" onClick={() => open(i)} className="flex w-full items-baseline justify-between gap-3 py-2 text-left text-sm hover:text-accent">
                  <span className="min-w-0">
                    <span className="font-medium">{i.number || "Draft"}</span> · {i.title || "No payee"}
                    <span className="block text-xs text-muted">
                      {i.unitName} · {i.nextStep || i.statusLabel}
                    </span>
                  </span>
                  <span className="whitespace-nowrap tabular-nums text-muted">{cedis(i.amount)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {home.waiting.count > home.waiting.items.length && (
          <Link to="/finance/tracker" className="mt-3 inline-block text-sm text-accent hover:underline">
            See all {home.waiting.count} in the Tracker
          </Link>
        )}
      </CardBody>
    </Card>
  );
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  if (s < 60) return "just now";
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  if (s < 30 * 86400) return rtf.format(-Math.round(s / 86400), "day");
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
};

/** Who did what in this unit and the units beneath it, most recent first. */
function Activity({ items }: { items: ActivityItem[] }) {
  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold">Recent activity</h2>
      </CardHeader>
      <CardBody>
        {items.length === 0 ? (
          <p className="text-sm text-muted">Nothing has happened here yet.</p>
        ) : (
          <ul className="grid gap-3">
            {items.map((a) => {
              const who = a.actorName || a.actor;
              return (
                <li key={a.id} className="flex items-start gap-3 text-sm">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white" aria-hidden>
                    {who.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <strong className="font-medium">{who}</strong> {a.summary.charAt(0).toLowerCase() + a.summary.slice(1)}
                    <span className="block text-xs text-muted">{[a.unitName, ago(a.at)].filter(Boolean).join(" · ")}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/** A short card for a release the person has not read yet. */
function LatestNews() {
  const email = useMe().data?.email ?? "";
  const { data: releases } = useReleases();
  const latest = releases?.[0];
  if (!email || !latest || latest.version !== appVersion()) return null;
  const seen = lastSeen(email);
  if (seen && compareVersions(latest.version, seen) <= 0) return null;
  return (
    <Link to="/changes" className="mt-6 flex items-center gap-3 rounded-lg border border-accent/40 bg-surface p-4 text-sm hover:border-accent">
      <Sparkles className="h-5 w-5 shrink-0 text-accent" aria-hidden />
      <span>
        <strong className="font-medium">New in Centra {latest.version}:</strong> {latest.title || "see what changed"}. <span className="text-accent">Read what's new</span>
      </span>
    </Link>
  );
}

/** VAT collected and remitted this year, and recording a payment made on the GRA portal. */
function VatPanel({ vat, unitId }: { vat: NonNullable<FinanceHome["vat"]>; unitId: string }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const record = useMutation({
    mutationFn: () => api("POST /api/vat/payments", { body: { amount: amount.replaceAll(",", "").trim(), paidOn, reference: reference.trim() }, unit: unitId }),
    onSuccess: () => {
      toast("Payment recorded. It was not sent to GRA.");
      setAmount("");
      setReference("");
      void qc.invalidateQueries({ queryKey: ["finance-home"] });
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!record.isPending) record.mutate();
  };
  return (
    <Card className="border-l-[3px] border-l-accent">
      <CardHeader>
        <h2 className="font-semibold">VAT to remit</h2>
      </CardHeader>
      <CardBody className="grid gap-4">
        <p className="text-sm">
          Collected {cedis(vat.collected)}. Remitted {cedis(vat.remitted)}. Still to pay <strong>{cedis(vat.balance)}</strong>.
        </p>
        <form onSubmit={submit} className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*]:col-span-auto">
          <div className="min-w-[140px] flex-1">
            <Field label="Amount paid" htmlFor="vat-amount">
              <Input id="vat-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          </div>
          <div className="min-w-[140px] flex-1">
            <Field label="Date" htmlFor="vat-date">
              <Input id="vat-date" type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </Field>
          </div>
          <div className="min-w-[160px] flex-1">
            <Field label="Portal reference" htmlFor="vat-ref">
              <Input id="vat-ref" required maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={record.isPending}>
            {record.isPending ? "Recording…" : "Record payment"}
          </Button>
          <a href="https://taxpayersportal.com/" target="_blank" rel="noopener" className="inline-flex h-10 items-center gap-2 rounded-md border border-border-strong bg-surface px-4 text-sm font-medium hover:bg-surface-2">
            Open GRA portal <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        </form>
      </CardBody>
    </Card>
  );
}

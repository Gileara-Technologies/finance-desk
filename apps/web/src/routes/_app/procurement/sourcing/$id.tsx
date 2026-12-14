import {
  DIRECT_GROUND_LABEL,
  EVENT_STATUS_LABEL,
  PORTAL_INVITE_STATUS_LABEL,
  PROC_CATEGORY_LABEL,
  PROC_METHOD_LABEL,
  VETTING_STATUS_LABEL,
  type PortalInvite,
  type PortalInviteList,
  type PortalInviteStatus,
  type ProcBid,
  type ProcEvent,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Award,
  Ban,
  Check,
  CircleSlash,
  Copy,
  Gavel,
  Link2,
  Lock,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Square,
} from "lucide-react";
import { useState } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
import {
  ActionMenu,
  type ActionMenuItem,
  EmptyState,
  FlatSection,
  InspectorRail,
  InspectorSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  SplitCanvas,
  StatStrip,
} from "@/components/layout";
import { SourcingForm } from "@/components/procurement/SourcingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { call } from "@/lib/expenses";
import { STATUS_TONE, cedis, day, today, useEvent, useSuppliers } from "@/lib/procurement";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/procurement/sourcing/$id")({ component: EventPage });

function EventPage() {
  const { id } = Route.useParams();
  const { data: e, isLoading, error } = useEvent(id);
  const [dialog, setDialog] = useState<null | "edit" | "bid" | "declare" | "confirm-close" | "confirm-cancel">(null);
  const [recommendBid, setRecommendBid] = useState<ProcBid | null>(null);
  const qc = useQueryClient();

  const step = useMutation({
    mutationFn: (what: "open" | "close" | "cancel") =>
      what === "open"
        ? api("POST /api/procurement/events/:id/open", { params: { id } })
        : what === "close"
          ? api("POST /api/procurement/events/:id/close", { params: { id } })
          : api("POST /api/procurement/events/:id/cancel", { params: { id } }),
    onSuccess: () => {
      setDialog(null);
      qc.invalidateQueries({ queryKey: ["proc"] });
    },
  });

  if (isLoading) {
    return (
      <PageShell>
        <PageHeader title="Sourcing event" icon={<Gavel />} />
        <PageBody flush>
          <StatStripSkeleton cols={4} />
          <TableSkeleton rows={5} />
        </PageBody>
      </PageShell>
    );
  }

  if (error || !e) {
    return (
      <PageShell>
        <PageHeader
          title="Sourcing event"
          icon={<Gavel />}
          actions={
            <Link to="/procurement/sourcing">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" /> Sourcing
              </Button>
            </Link>
          }
        />
        <PageBody flush>
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error?.message ?? "Sourcing event not found."}</span>
          </div>
        </PageBody>
      </PageShell>
    );
  }

  const team = e.me.team;
  const close = () => {
    setDialog(null);
    setRecommendBid(null);
  };

  const canDeclare = e.me.onPanel && !e.me.declared && ["open", "evaluation"].includes(e.status);
  const primaryAction =
    team && e.status === "draft"
      ? "open"
      : team && e.status === "open"
        ? "bid"
        : canDeclare
          ? "declare"
          : null;

  const menuItems: ActionMenuItem[] = [];
  if (canDeclare && primaryAction !== "declare") {
    menuItems.push({
      label: "Declare conflicts",
      description: "Submit your conflict of interest declaration",
      icon: <ShieldCheck />,
      onSelect: () => setDialog("declare"),
    });
  }
  if (team && (e.status === "draft" || e.status === "open")) {
    menuItems.push({
      label: "Change event",
      description: e.status === "open" ? "Update closing date, panel, or invitations" : "Edit sourcing draft details",
      icon: <Pencil />,
      onSelect: () => setDialog("edit"),
    });
  }
  if (team && e.status === "open") {
    menuItems.push({
      label: "Close bids",
      description: "Stop accepting bids and move to evaluation",
      icon: <Square />,
      onSelect: () => setDialog("confirm-close"),
    });
  }
  if (team && !["awarded", "cancelled"].includes(e.status)) {
    menuItems.push({
      label: "Cancel event",
      description: "Return requisition to the team to source again",
      icon: <CircleSlash />,
      danger: true,
      onSelect: () => setDialog("confirm-cancel"),
    });
  }

  return (
    <PageShell>
      <PageHeader
        title={e.title}
        icon={<Gavel />}
        badge={<Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="font-mono">{e.number}</span>
            {" · "}
            {PROC_METHOD_LABEL[e.method]} · {PROC_CATEGORY_LABEL[e.category]} · {e.entityName}
            {e.requisitionId && (
              <>
                {" · "}
                <Link to="/procurement/requisitions/$id" params={{ id: e.requisitionId }} className="hover:underline">
                  {e.requisitionNumber}
                </Link>
              </>
            )}
          </span>
        }
        actions={
          <>
            <Link to="/procurement/sourcing">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" /> Sourcing
              </Button>
            </Link>
            {menuItems.length > 0 && (
              <ActionMenu label="More" size="sm" icon={<MoreHorizontal className="h-3.5 w-3.5" />} items={menuItems} />
            )}
            {primaryAction === "open" && (
              <Button size="sm" loading={step.isPending} onClick={() => step.mutate("open")}>
                <Play className="h-3.5 w-3.5" /> Open for bids
              </Button>
            )}
            {primaryAction === "bid" && (
              <Button size="sm" onClick={() => setDialog("bid")}>
                <Plus className="h-3.5 w-3.5" /> Record a bid
              </Button>
            )}
            {primaryAction === "declare" && (
              <Button size="sm" onClick={() => setDialog("declare")}>
                <ShieldCheck className="h-3.5 w-3.5" /> Declare conflicts
              </Button>
            )}
          </>
        }
      />
      <PageBody flush>
        {step.error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{step.error.message}</span>
          </div>
        )}
        {e.warnings.length > 0 && (
          <ul className="grid gap-1.5 rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
            {e.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        <StatStrip cols={4}>
          <MetricTile
            label="Estimate"
            value={e.estimate ? cedis(e.estimate) : "Not set"}
            tone="accent"
          />
          <MetricTile
            label="Bids received"
            value={e.bids.length}
            hint={`Policy min: ${e.minQuotes} quote${e.minQuotes === 1 ? "" : "s"}`}
            tone={e.bids.length < e.minQuotes && e.status === "open" ? "warn" : "default"}
          />
          <MetricTile label="Bids close" value={e.closesOn ? day(e.closesOn) : "Not set"} />
          <MetricTile
            label="Invited & panel"
            value={`${e.invited.length} invited`}
            hint={e.panel.length ? `${e.panel.length} on evaluation panel` : "No evaluation panel"}
          />
        </StatStrip>

        <SplitCanvas
          rail={
            <InspectorRail>
              <InspectorSection title="Terms">
                <dl className="grid gap-2.5 text-xs">
                  {e.estimate && <RailRow label="Estimate" value={cedis(e.estimate)} tabular />}
                  {e.closesOn && <RailRow label="Bids close" value={day(e.closesOn)} />}
                  <RailRow
                    label="Policy minimum"
                    value={`${e.minQuotes} quote${e.minQuotes === 1 ? "" : "s"}${e.panelSize ? `, panel of ${e.panelSize}` : ""}`}
                  />
                  {e.weights && (
                    <RailRow
                      label="Scoring"
                      value={`Quality ${e.weights.quality} / cost ${e.weights.cost}, pass mark ${e.weights.passMark}`}
                    />
                  )}
                  {e.framework && (
                    <RailRow
                      label="Framework"
                      value={`${e.framework.months} months, ${cedis(e.framework.perOrder)} per order, ceiling ${cedis(e.framework.ceiling)}`}
                    />
                  )}
                  {e.directGround && <RailRow label="Ground" value={DIRECT_GROUND_LABEL[e.directGround]} />}
                  {e.directEvidence && <RailRow label="Evidence" value={e.directEvidence} />}
                  {e.scope && (
                    <div>
                      <dt className="text-muted">Scope</dt>
                      <dd className="mt-0.5 whitespace-pre-line text-text">{e.scope}</dd>
                    </div>
                  )}
                </dl>
              </InspectorSection>

              <InspectorSection title="Invited suppliers">
                {e.invited.length === 0 ? (
                  <p className="text-xs text-muted">No suppliers invited.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {e.invited.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-1.5 text-text">
                        <span>{s.name}</span>
                        {s.status && s.status !== "approved" && (
                          <Badge tone={STATUS_TONE[s.status]}>{VETTING_STATUS_LABEL[s.status]}</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </InspectorSection>

              {e.panel.length > 0 && (
                <InspectorSection title="Evaluation panel">
                  <ul className="space-y-2 text-xs">
                    {e.panel.map((p) => (
                      <li key={p.email} className="flex flex-wrap items-center gap-1.5 text-text">
                        <span>{p.name}</span>
                        {!p.declared ? (
                          <Badge tone="warn">Not declared</Badge>
                        ) : p.conflict ? (
                          <Badge tone="danger">Conflict: not scoring</Badge>
                        ) : (
                          <Badge tone="ok">No conflict</Badge>
                        )}
                        {p.detail && <span className="w-full text-[11px] text-muted">{p.detail}</span>}
                      </li>
                    ))}
                  </ul>
                </InspectorSection>
              )}
            </InspectorRail>
          }
        >
          <FlatSection
            title="Bids"
            badge={<Badge>{e.bids.length}</Badge>}
            action={
              e.method === "rfp" && e.bids.some((b) => b.amount === "") ? (
                <span className="flex items-center gap-1 text-xs text-muted">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Prices show once every panel member has scored
                </span>
              ) : undefined
            }
          >
            {e.bids.length === 0 ? (
              <div className="py-4">
                <EmptyState
                  compact
                  icon={<Gavel />}
                  title="No bids recorded yet"
                  description={
                    e.status === "open"
                      ? "Record bids as suppliers submit quotes, or share supplier portal links below."
                      : "Bids will appear here once recorded."
                  }
                  action={
                    team && e.status === "open" ? (
                      <Button size="sm" onClick={() => setDialog("bid")}>
                        <Plus className="h-3.5 w-3.5" /> Record a bid
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border text-left text-xs text-muted">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Rank</th>
                      <th className="px-3 py-2 font-medium">Supplier</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      {e.method === "rfp" && (
                        <>
                          <th className="px-3 py-2 text-right font-medium">Technical</th>
                          <th className="px-3 py-2 text-right font-medium">Price</th>
                          <th className="px-3 py-2 text-right font-medium">Total</th>
                          {e.me.onPanel && <th className="px-3 py-2 text-right font-medium">Your score</th>}
                        </>
                      )}
                      <th className="py-2 pl-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {e.bids.map((b) => (
                      <BidRow key={b.id} e={e} b={b} onRecommend={() => setRecommendBid(b)} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </FlatSection>

          {team && e.method !== "call_off" && <PortalInvitesSection e={e} />}

          {e.recommendation && (
            <FlatSection
              title="Award"
              badge={e.recommendation.direct ? <Badge tone="warn">Direct chain</Badge> : undefined}
              padded
            >
              <div className="grid gap-3 text-sm">
                <p>
                  <strong>{e.recommendation.supplierName}</strong> at{" "}
                  <span className="font-medium tabular-nums">{cedis(e.recommendation.amount)}</span>, recommended by{" "}
                  {e.recommendation.by} on {day(e.recommendation.at)}.
                </p>
                <p className="text-muted">“{e.recommendation.reason}”</p>
                {e.flow && <ChainSteps steps={e.flow.steps} step={e.flow.status === "pending" ? e.flow.step : null} />}
                {e.orderNumber && (
                  <p>
                    Purchase order{" "}
                    <Link
                      to="/procurement/orders"
                      search={e.orderId ? { open: e.orderId } : {}}
                      className="font-mono text-accent hover:underline"
                    >
                      {e.orderNumber}
                    </Link>{" "}
                    is raised and approved.
                  </p>
                )}
                {e.createdFrameworkId && (
                  <p>
                    A framework agreement is set up:{" "}
                    <Link to="/procurement/frameworks" className="text-accent hover:underline">
                      Frameworks
                    </Link>
                    .
                  </p>
                )}
              </div>
            </FlatSection>
          )}

          {e.method === "call_off" && e.orderNumber && !e.recommendation && (
            <FlatSection title="Call-off order" padded>
              <p className="text-sm">
                Call-off order{" "}
                <Link
                  to="/procurement/orders"
                  search={e.orderId ? { open: e.orderId } : {}}
                  className="font-mono text-accent hover:underline"
                >
                  {e.orderNumber}
                </Link>{" "}
                is raised and approved under the framework agreement.
              </p>
            </FlatSection>
          )}
        </SplitCanvas>

        {dialog === "edit" && (
          <Dialog
            open
            onOpenChange={(o) => !o && close()}
            title={`Change ${e.number}`}
            description={e.status === "open" ? "While open, only the closing date, the panel and invitations change." : undefined}
            size="lg"
            footer={
              <Button variant="ghost" onClick={close}>
                Close
              </Button>
            }
          >
            <SourcingForm existing={e} onSaved={close} />
          </Dialog>
        )}

        {dialog === "bid" && <BidDialog e={e} onClose={close} />}
        {dialog === "declare" && <DeclareDialog e={e} onClose={close} />}
        {recommendBid && <RecommendDialog e={e} bid={recommendBid} onClose={close} />}

        <Dialog
          open={dialog === "confirm-close"}
          onOpenChange={(o) => !o && close()}
          title="Close bids?"
          description="No more bids can be recorded once bids are closed. The event moves to evaluation."
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={close} disabled={step.isPending}>
                Keep open
              </Button>
              <Button loading={step.isPending} onClick={() => step.mutate("close")}>
                Close bids
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            <span className="font-mono text-text">{e.number}</span> currently has{" "}
            <strong className="tabular-nums text-text">{e.bids.length}</strong> recorded{" "}
            {e.bids.length === 1 ? "bid" : "bids"} (policy minimum: {e.minQuotes}).
          </p>
        </Dialog>

        <Dialog
          open={dialog === "confirm-cancel"}
          onOpenChange={(o) => !o && close()}
          title="Cancel this sourcing event?"
          description="The event will be cancelled and any linked requisition will return to the team to source again."
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={close} disabled={step.isPending}>
                Keep event
              </Button>
              <Button variant="danger" loading={step.isPending} onClick={() => step.mutate("cancel")}>
                Cancel event
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            <span className="font-mono text-text">{e.number}</span> — <strong className="text-text">{e.title}</strong> will be marked as cancelled.
          </p>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

function RailRow({ label, value, tabular }: { label: string; value: string; tabular?: boolean }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className={tabular ? "mt-0.5 font-medium tabular-nums text-text" : "mt-0.5 text-text"}>{value}</dd>
    </div>
  );
}

function BidRow({ e, b, onRecommend }: { e: ProcEvent; b: ProcBid; onRecommend: () => void }) {
  const [mine, setMine] = useState(b.myScore === null ? "" : String(b.myScore));
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () =>
      api("POST /api/procurement/events/:id/score", { params: { id: e.id }, body: { bidId: b.id, score: Number(mine) } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["proc"] }),
  });
  const canScore =
    e.method === "rfp" && e.status === "evaluation" && e.me.onPanel && e.me.declared && !e.me.conflict && b.responsive;

  return (
    <tr>
      <td className="py-2.5 pr-3 tabular-nums text-muted">{b.rank ?? "–"}</td>
      <td className="px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-text">{b.supplierName}</span>
          {!b.responsive && <Badge tone="danger">Not responsive</Badge>}
          {b.passed === false && <Badge tone="danger">Below pass mark</Badge>}
          {b.supplierStatus && b.supplierStatus !== "approved" && (
            <Badge tone="warn">{VETTING_STATUS_LABEL[b.supplierStatus]}</Badge>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted">
          Received {day(b.receivedOn)}
          {b.reference && ` · ${b.reference}`}
          {b.supplierRating !== null && ` · rated ${b.supplierRating}/5`}
          {b.notes && ` · ${b.notes}`}
        </p>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">
        {b.amount ? cedis(b.amount) : "Hidden"}
      </td>
      {e.method === "rfp" && (
        <>
          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{b.technical ?? "–"}</td>
          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{b.priceScore ?? "–"}</td>
          <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">{b.total ?? "–"}</td>
          {e.me.onPanel && (
            <td className="px-3 py-2.5 text-right">
              {canScore ? (
                <form
                  className="flex justify-end gap-1"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    save.mutate();
                  }}
                >
                  <Input
                    aria-label={`Your score for ${b.supplierName}`}
                    className="h-8 w-16 tabular-nums"
                    type="number"
                    min={0}
                    max={100}
                    value={mine}
                    onChange={(ev) => setMine(ev.target.value)}
                  />
                  <Button size="sm" type="submit" disabled={save.isPending || mine === ""}>
                    Save
                  </Button>
                </form>
              ) : (
                <span className="tabular-nums">{b.myScore ?? "–"}</span>
              )}
              {save.error && <p className="mt-1 text-xs text-danger">{save.error.message}</p>}
            </td>
          )}
        </>
      )}
      <td className="py-2.5 pl-3 text-right">
        {e.me.team && e.status === "evaluation" && b.responsive && (
          <Button size="sm" variant="secondary" onClick={onRecommend}>
            <Award className="h-3.5 w-3.5" /> Recommend
          </Button>
        )}
      </td>
    </tr>
  );
}

function BidDialog({ e, onClose }: { e: ProcEvent; onClose: () => void }) {
  const all = useSuppliers(e.entityId).data?.suppliers ?? [];
  const choices =
    e.method === "rft"
      ? all.filter((s) => s.status === "approved" || s.status === "prospective")
      : all.filter((s) => e.invited.some((i) => i.id === s.id));
  const [supplierId, setSupplierId] = useState("");
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(today());
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [responsive, setResponsive] = useState(true);
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: () =>
      api("POST /api/procurement/events/:id/bids", {
        params: { id: e.id },
        body: { supplierId, amount, receivedOn, reference, notes, responsive },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Record a bid"
      description="As received from the supplier, VAT included. Recording again for the same supplier replaces its bid while bids are open."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="proc-bid-form" loading={save.isPending}>
            Record bid
          </Button>
        </>
      }
    >
      <form
        id="proc-bid-form"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Supplier" htmlFor="bd-sup" className="sm:col-span-2">
          <Select id="bd-sup" value={supplierId} onChange={(ev) => setSupplierId(ev.target.value)} required>
            <option value="">Choose…</option>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (GHS)" htmlFor="bd-amt">
          <Input id="bd-amt" inputMode="decimal" value={amount} onChange={(ev) => setAmount(ev.target.value)} required />
        </Field>
        <Field label="Received on" htmlFor="bd-on">
          <Input id="bd-on" type="date" value={receivedOn} onChange={(ev) => setReceivedOn(ev.target.value)} required />
        </Field>
        <Field label="Supplier's reference" htmlFor="bd-ref">
          <Input id="bd-ref" value={reference} onChange={(ev) => setReference(ev.target.value)} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={responsive} onChange={(ev) => setResponsive(ev.target.checked)} /> Meets the specification (responsive)
        </label>
        <Field label="Notes" htmlFor="bd-notes" className="sm:col-span-2">
          <Textarea id="bd-notes" rows={2} value={notes} onChange={(ev) => setNotes(ev.target.value)} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function DeclareDialog({ e, onClose }: { e: ProcEvent; onClose: () => void }) {
  const [conflict, setConflict] = useState(false);
  const [detail, setDetail] = useState("");
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: () =>
      api("POST /api/procurement/events/:id/declare", { params: { id: e.id }, body: { conflict, detail } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Declare any conflict of interest"
      description={`Do you, or a close relation, have an interest in any supplier bidding for ${e.number}: ownership, employment, a directorship, gifts or hospitality, or family ties? A conflict keeps you from scoring this event.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="proc-declare-form" loading={save.isPending}>
            Declare
          </Button>
        </>
      }
    >
      <form
        id="proc-declare-form"
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          save.mutate();
        }}
      >
        {e.invited.length > 0 && (
          <ul className="space-y-1 rounded-md border border-border bg-surface-2/40 px-3 py-2 text-xs text-muted">
            {e.invited.map((s) => (
              <li key={s.id}>{s.name}</li>
            ))}
          </ul>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" checked={!conflict} onChange={() => setConflict(false)} /> I have no conflict of interest
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" checked={conflict} onChange={() => setConflict(true)} /> I have a conflict
        </label>
        {conflict && (
          <Field label="Describe it" htmlFor="dc-detail">
            <Textarea id="dc-detail" rows={3} value={detail} onChange={(ev) => setDetail(ev.target.value)} />
          </Field>
        )}
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function RecommendDialog({ e, bid, onClose }: { e: ProcEvent; bid: ProcBid; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: () =>
      api("POST /api/procurement/events/:id/recommend", { params: { id: e.id }, body: { bidId: bid.id, reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Recommend ${bid.supplierName}`}
      description={`${bid.amount ? cedis(bid.amount) : ""}. The award goes to its approval chain by value${e.method === "direct" ? " on the direct procurement chain" : ""}; panel members who scored are kept off it.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="proc-recommend-form" loading={save.isPending}>
            Send for approval
          </Button>
        </>
      }
    >
      <form
        id="proc-recommend-form"
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          save.mutate();
        }}
      >
        {bid.rank !== 1 && bid.rank !== null && (
          <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-xs text-warn">
            This is not the top-ranked bid. Explain fully why it is recommended.
          </p>
        )}
        <Field label="Why this bid" htmlFor="rc-reason">
          <Textarea id="rc-reason" rows={4} value={reason} onChange={(ev) => setReason(ev.target.value)} required />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

const PORTAL_STATUS_TONE: Record<PortalInviteStatus, "ok" | "warn" | "danger" | "neutral"> = {
  pending: "warn",
  submitted: "ok",
  expired: "neutral",
  revoked: "danger",
};

function PortalInvitesSection({ e }: { e: ProcEvent }) {
  const qc = useQueryClient();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busySupplier, setBusySupplier] = useState<string | null>(null);
  const [busyInvite, setBusyInvite] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<PortalInvite | null>(null);

  const invitesQuery = useQuery({
    queryKey: ["proc", "event-portal-invites", e.id],
    queryFn: () => call<PortalInviteList>("GET", `/api/procurement/events/${encodeURIComponent(e.id)}/portal-invites`),
  });

  const invites = invitesQuery.data?.invites ?? [];
  const inviteBySupplier = new Map<string, PortalInvite>();
  for (const inv of invites) {
    const existing = inviteBySupplier.get(inv.supplierId);
    if (!existing || inv.createdAt > existing.createdAt) {
      inviteBySupplier.set(inv.supplierId, inv);
    }
  }

  const canManage = e.status === "draft" || e.status === "open";

  const createInvite = async (supplierId: string) => {
    setBusySupplier(supplierId);
    try {
      await call<PortalInvite>("POST", `/api/procurement/events/${encodeURIComponent(e.id)}/portal-invites`, { supplierId });
      await qc.invalidateQueries({ queryKey: ["proc", "event-portal-invites", e.id] });
      toast("Supplier portal link created.");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusySupplier(null);
    }
  };

  const revokeInvite = async (invite: PortalInvite) => {
    setBusyInvite(invite.id);
    try {
      await call<PortalInvite>("POST", `/api/procurement/portal-invites/${encodeURIComponent(invite.id)}/revoke`, {});
      await qc.invalidateQueries({ queryKey: ["proc", "event-portal-invites", e.id] });
      setConfirmRevoke(null);
      toast("Portal link revoked.");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusyInvite(null);
    }
  };

  const copyLink = async (invite: PortalInvite) => {
    const url = `${window.location.origin}/next/portal/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(invite.id);
      toast("Portal link copied.");
      window.setTimeout(() => setCopiedId((prev) => (prev === invite.id ? null : prev)), 2000);
    } catch {
      toast("Could not copy link automatically. Select and copy it from the field.", "warn");
    }
  };

  return (
    <FlatSection title="Supplier portal invites">
      <p className="py-2 text-xs text-muted">
        Share a private link with each invited supplier so they can submit their quote directly without signing in.
      </p>
      {invitesQuery.isLoading && <TableSkeleton rows={3} />}
      {invitesQuery.error && (
        <p className="py-3 text-sm text-danger">
          {invitesQuery.error instanceof Error ? invitesQuery.error.message : String(invitesQuery.error)}
        </p>
      )}
      {!invitesQuery.isLoading && !invitesQuery.error && e.invited.length === 0 && (
        <div className="py-4">
          <EmptyState
            compact
            icon={<Link2 />}
            title="No invited suppliers"
            description="Invite suppliers to this event first to generate portal links."
          />
        </div>
      )}
      {!invitesQuery.isLoading && !invitesQuery.error && e.invited.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">Supplier</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Portal link</th>
                <th className="px-3 py-2 font-medium">Expires / submitted</th>
                <th className="py-2 pl-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {e.invited.map((s) => {
                const inv = inviteBySupplier.get(s.id);
                const link = inv ? `${window.location.origin}/next/portal/${inv.token}` : "";
                const canCreate = canManage && (!inv || inv.status === "revoked" || inv.status === "expired");
                const canRevoke = canManage && inv?.status === "pending";
                return (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium">{s.name}</span>
                      {s.status && s.status !== "approved" && (
                        <Badge tone={STATUS_TONE[s.status]} className="ml-2">
                          {VETTING_STATUS_LABEL[s.status]}
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {inv ? (
                        <Badge tone={PORTAL_STATUS_TONE[inv.status]}>{PORTAL_INVITE_STATUS_LABEL[inv.status]}</Badge>
                      ) : (
                        <span className="text-xs text-muted">Not created</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {inv && inv.status !== "revoked" ? (
                        <div className="flex items-center gap-2">
                          <code className="max-w-[14rem] truncate rounded bg-surface-2 px-2 py-1 font-mono text-xs text-muted">
                            {link}
                          </code>
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`Copy portal link for ${s.name}`}
                            onClick={() => void copyLink(inv)}
                          >
                            {copiedId === inv.id ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                            {copiedId === inv.id ? "Copied" : "Copy"}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">
                      {inv?.submittedAt
                        ? `Submitted ${day(inv.submittedAt)}`
                        : inv?.expiresAt
                          ? `Expires ${day(inv.expiresAt)}`
                          : "—"}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {canCreate && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busySupplier === s.id}
                            onClick={() => void createInvite(s.id)}
                          >
                            <Link2 className="h-3.5 w-3.5" aria-hidden />
                            {busySupplier === s.id ? "Creating…" : "Create portal link"}
                          </Button>
                        )}
                        {canRevoke && inv && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyInvite === inv.id}
                            onClick={() => setConfirmRevoke(inv)}
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden />
                            {busyInvite === inv.id ? "Revoking…" : "Revoke"}
                          </Button>
                        )}
                        {!canCreate && !canRevoke && <span className="text-muted">—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={Boolean(confirmRevoke)}
        onOpenChange={(o) => !o && setConfirmRevoke(null)}
        title="Revoke portal link?"
        description="The supplier will no longer be able to submit a quote using this link."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRevoke(null)} disabled={Boolean(busyInvite)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={Boolean(busyInvite)}
              onClick={() => confirmRevoke && void revokeInvite(confirmRevoke)}
            >
              Revoke link
            </Button>
          </>
        }
      >
        {confirmRevoke && (
          <p className="text-sm text-muted">
            Revoke the active portal link for <strong className="text-text">{confirmRevoke.supplierName}</strong>? You can generate a new link later if needed.
          </p>
        )}
      </Dialog>
    </FlatSection>
  );
}

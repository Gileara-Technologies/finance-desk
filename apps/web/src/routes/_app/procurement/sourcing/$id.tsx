import { DIRECT_GROUND_LABEL, EVENT_STATUS_LABEL, PORTAL_INVITE_STATUS_LABEL, PROC_CATEGORY_LABEL, PROC_METHOD_LABEL, VETTING_STATUS_LABEL, type PortalInvite, type PortalInviteList, type PortalInviteStatus, type ProcBid, type ProcEvent } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Award, Ban, Check, CircleSlash, Copy, Link2, Lock, Pencil, Play, Plus, ShieldCheck, Square } from "lucide-react";
import { useState } from "react";
import { ChainSteps } from "@/components/hr/LeaveParts";
import { SourcingForm } from "@/components/procurement/SourcingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";
import { call } from "@/lib/expenses";
import { STATUS_TONE, cedis, day, today, useEvent, useSuppliers } from "@/lib/procurement";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/procurement/sourcing/$id")({ component: EventPage });

function EventPage() {
  const { id } = Route.useParams();
  const { data: e, isLoading, error } = useEvent(id);
  const [dialog, setDialog] = useState<null | "edit" | "bid" | "declare" | "recommend">(null);
  const [recommendBid, setRecommendBid] = useState<ProcBid | null>(null);
  const qc = useQueryClient();
  const step = useMutation({
    mutationFn: (what: "open" | "close" | "cancel") =>
      what === "open" ? api("POST /api/procurement/events/:id/open", { params: { id } }) : what === "close" ? api("POST /api/procurement/events/:id/close", { params: { id } }) : api("POST /api/procurement/events/:id/cancel", { params: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["proc"] }),
  });
  if (isLoading) return <p className="p-8 text-sm text-muted">Loading…</p>;
  if (error || !e) return <p className="p-8 text-sm text-danger">{error?.message}</p>;
  const team = e.me.team;
  const close = () => {
    setDialog(null);
    setRecommendBid(null);
  };
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <p className="text-sm">
        <Link to="/procurement/sourcing" className="text-muted hover:underline">
          Sourcing
        </Link>
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{e.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono">{e.number}</span>
            <Badge tone={STATUS_TONE[e.status]}>{EVENT_STATUS_LABEL[e.status]}</Badge>
            {PROC_METHOD_LABEL[e.method]} · {PROC_CATEGORY_LABEL[e.category]} · {e.entityName}
            {e.requisitionId && (
              <>
                {" · "}
                <Link to="/procurement/requisitions/$id" params={{ id: e.requisitionId }} className="hover:underline">
                  {e.requisitionNumber}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="cx-actions cx-panel flex flex-wrap gap-2">
          {team && (e.status === "draft" || e.status === "open") && (
            <Button variant="secondary" onClick={() => setDialog("edit")}>
              <Pencil className="h-4 w-4" /> Change
            </Button>
          )}
          {team && e.status === "draft" && (
            <Button disabled={step.isPending} onClick={() => step.mutate("open")}>
              <Play className="h-4 w-4" /> Open for bids
            </Button>
          )}
          {team && e.status === "open" && (
            <>
              <Button variant="secondary" onClick={() => setDialog("bid")}>
                <Plus className="h-4 w-4" /> Record a bid
              </Button>
              <Button disabled={step.isPending} onClick={() => confirm("Close bids? No more bids can be recorded.") && step.mutate("close")}>
                <Square className="h-4 w-4" /> Close bids
              </Button>
            </>
          )}
          {e.me.onPanel && !e.me.declared && ["open", "evaluation"].includes(e.status) && (
            <Button onClick={() => setDialog("declare")}>
              <ShieldCheck className="h-4 w-4" /> Declare conflicts
            </Button>
          )}
          {team && !["awarded", "cancelled"].includes(e.status) && (
            <Button variant="secondary" disabled={step.isPending} onClick={() => confirm("Cancel this event? The requisition goes back to the team to source again.") && step.mutate("cancel")}>
              <CircleSlash className="h-4 w-4" /> Cancel
            </Button>
          )}
        </div>
      </div>
      {step.error && <p className="mt-3 text-sm text-danger">{step.error.message}</p>}
      {e.warnings.length > 0 && (
        <ul className="mt-4 grid gap-1 rounded-md border border-warn/40 bg-warn-bg p-3 text-sm text-warn">
          {e.warnings.map((w) => (
            <li key={w} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {w}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Terms</CardTitle>
          </CardHeader>
          <dl className="grid gap-2 px-5 pb-5 text-sm">
            {e.estimate && <Row label="Estimate" value={cedis(e.estimate)} />}
            {e.closesOn && <Row label="Bids close" value={day(e.closesOn)} />}
            <Row label="Policy minimum" value={`${e.minQuotes} quote${e.minQuotes === 1 ? "" : "s"}${e.panelSize ? `, a panel of ${e.panelSize}` : ""}`} />
            {e.weights && <Row label="Scoring" value={`Quality ${e.weights.quality} / cost ${e.weights.cost}, pass mark ${e.weights.passMark}`} />}
            {e.framework && <Row label="Framework" value={`${e.framework.months} months, ${cedis(e.framework.perOrder)} per order, ceiling ${cedis(e.framework.ceiling)}`} />}
            {e.directGround && <Row label="Ground" value={DIRECT_GROUND_LABEL[e.directGround]} />}
            {e.directEvidence && <Row label="Evidence" value={e.directEvidence} />}
            {e.scope && (
              <div>
                <dt className="text-muted">Scope</dt>
                <dd className="whitespace-pre-line">{e.scope}</dd>
              </div>
            )}
          </dl>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Invited and panel</CardTitle>
          </CardHeader>
          <div className="grid gap-3 px-5 pb-5 text-sm">
            <ul>
              {e.invited.map((s) => (
                <li key={s.id} className="flex items-center gap-2">
                  {s.name} {s.status && s.status !== "approved" && <Badge tone={STATUS_TONE[s.status]}>{VETTING_STATUS_LABEL[s.status]}</Badge>}
                </li>
              ))}
              {e.invited.length === 0 && <li className="text-muted">No suppliers invited.</li>}
            </ul>
            {e.panel.length > 0 && (
              <ul className="border-t border-border pt-3">
                {e.panel.map((p) => (
                  <li key={p.email} className="flex flex-wrap items-center gap-2">
                    {p.name}
                    {!p.declared ? <Badge tone="warn">Not declared</Badge> : p.conflict ? <Badge tone="danger">Conflict: not scoring</Badge> : <Badge tone="ok">No conflict</Badge>}
                    {p.detail && <span className="text-xs text-muted">{p.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      {team && e.method !== "call_off" && <PortalInvitesCard e={e} />}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Bids</CardTitle>
          {e.method === "rfp" && e.bids.some((b) => b.amount === "") && (
            <span className="flex items-center gap-1 text-xs text-muted">
              <Lock className="h-3.5 w-3.5" /> Prices show once every panel member has scored
            </span>
          )}
        </CardHeader>
        {e.bids.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No bids recorded yet.</p>}
        {e.bids.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="px-5 py-2 font-normal">Rank</th>
                  <th className="px-3 py-2 font-normal">Supplier</th>
                  <th className="px-3 py-2 text-right font-normal">Amount</th>
                  {e.method === "rfp" && (
                    <>
                      <th className="px-3 py-2 text-right font-normal">Technical</th>
                      <th className="px-3 py-2 text-right font-normal">Price</th>
                      <th className="px-3 py-2 text-right font-normal">Total</th>
                      {e.me.onPanel && <th className="px-3 py-2 text-right font-normal">Your score</th>}
                    </>
                  )}
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody>
                {e.bids.map((b) => (
                  <BidRow key={b.id} e={e} b={b} onRecommend={() => setRecommendBid(b)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {e.recommendation && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Award</CardTitle>
            {e.recommendation.direct && <Badge tone="warn">Direct chain</Badge>}
          </CardHeader>
          <div className="grid gap-2 px-5 pb-5 text-sm">
            <p>
              <strong>{e.recommendation.supplierName}</strong> at {cedis(e.recommendation.amount)}, recommended by {e.recommendation.by} on {day(e.recommendation.at)}.
            </p>
            <p className="text-muted">“{e.recommendation.reason}”</p>
            {e.flow && <ChainSteps steps={e.flow.steps} step={e.flow.status === "pending" ? e.flow.step : null} />}
            {e.orderNumber && (
              <p>
                Purchase order <Link to="/procurement/orders" search={e.orderId ? { open: e.orderId } : {}} className="font-mono text-accent hover:underline">{e.orderNumber}</Link> is raised and approved.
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
        </Card>
      )}
      {e.method === "call_off" && e.orderNumber && !e.recommendation && (
        <p className="mt-6 text-sm">
          Call-off order <Link to="/procurement/orders" search={e.orderId ? { open: e.orderId } : {}} className="font-mono text-accent hover:underline">{e.orderNumber}</Link> is raised and approved under the framework agreement.
        </p>
      )}

      {dialog === "edit" && (
        <Dialog open onOpenChange={(o) => !o && close()} title={`Change ${e.number}`} description={e.status === "open" ? "While open, only the closing date, the panel and invitations change." : undefined}>
          <SourcingForm existing={e} onSaved={close} />
        </Dialog>
      )}
      {dialog === "bid" && <BidDialog e={e} onClose={close} />}
      {dialog === "declare" && <DeclareDialog e={e} onClose={close} />}
      {recommendBid && <RecommendDialog e={e} bid={recommendBid} onClose={close} />}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function BidRow({ e, b, onRecommend }: { e: ProcEvent; b: ProcBid; onRecommend: () => void }) {
  const [mine, setMine] = useState(b.myScore === null ? "" : String(b.myScore));
  const qc = useQueryClient();
  const save = useMutation({ mutationFn: () => api("POST /api/procurement/events/:id/score", { params: { id: e.id }, body: { bidId: b.id, score: Number(mine) } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["proc"] }) });
  const canScore = e.method === "rfp" && e.status === "evaluation" && e.me.onPanel && e.me.declared && !e.me.conflict && b.responsive;
  return (
    <tr className="border-t border-border">
      <td className="px-5 py-2">{b.rank ?? "–"}</td>
      <td className="px-3 py-2">
        <span className="font-medium">{b.supplierName}</span>
        {!b.responsive && <Badge tone="danger" className="ml-2">Not responsive</Badge>}
        {b.passed === false && <Badge tone="danger" className="ml-2">Below pass mark</Badge>}
        {b.supplierStatus && b.supplierStatus !== "approved" && <Badge tone="warn" className="ml-2">{VETTING_STATUS_LABEL[b.supplierStatus]}</Badge>}
        <p className="text-xs text-muted">
          Received {day(b.receivedOn)}
          {b.reference && ` · ${b.reference}`}
          {b.supplierRating !== null && ` · rated ${b.supplierRating}/5`}
          {b.notes && ` · ${b.notes}`}
        </p>
      </td>
      <td className="px-3 py-2 text-right">{b.amount ? cedis(b.amount) : "Hidden"}</td>
      {e.method === "rfp" && (
        <>
          <td className="px-3 py-2 text-right">{b.technical ?? "–"}</td>
          <td className="px-3 py-2 text-right">{b.priceScore ?? "–"}</td>
          <td className="px-3 py-2 text-right font-medium">{b.total ?? "–"}</td>
          {e.me.onPanel && (
            <td className="px-3 py-2 text-right">
              {canScore ? (
                <form
                  className="flex justify-end gap-1"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    save.mutate();
                  }}
                >
                  <Input aria-label={`Your score for ${b.supplierName}`} className="h-8 w-16" type="number" min={0} max={100} value={mine} onChange={(ev) => setMine(ev.target.value)} />
                  <Button size="sm" type="submit" disabled={save.isPending || mine === ""}>
                    Save
                  </Button>
                </form>
              ) : (
                b.myScore ?? "–"
              )}
              {save.error && <p className="text-xs text-danger">{save.error.message}</p>}
            </td>
          )}
        </>
      )}
      <td className="px-5 py-2 text-right">
        {e.me.team && e.status === "evaluation" && b.responsive && (
          <Button size="sm" variant="secondary" onClick={onRecommend}>
            <Award className="h-4 w-4" /> Recommend
          </Button>
        )}
      </td>
    </tr>
  );
}

function BidDialog({ e, onClose }: { e: ProcEvent; onClose: () => void }) {
  const all = useSuppliers(e.entityId).data?.suppliers ?? [];
  const choices = e.method === "rft" ? all.filter((s) => s.status === "approved" || s.status === "prospective") : all.filter((s) => e.invited.some((i) => i.id === s.id));
  const [supplierId, setSupplierId] = useState("");
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(today());
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [responsive, setResponsive] = useState(true);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/events/:id/bids", { params: { id: e.id }, body: { supplierId, amount, receivedOn, reference, notes, responsive } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record a bid" description="As received from the supplier, VAT included. Recording again for the same supplier replaces its bid while bids are open.">
      <form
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
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={save.isPending}>
            Record
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeclareDialog({ e, onClose }: { e: ProcEvent; onClose: () => void }) {
  const [conflict, setConflict] = useState(false);
  const [detail, setDetail] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/events/:id/declare", { params: { id: e.id }, body: { conflict, detail } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Declare any conflict of interest" description={`Do you, or a close relation, have an interest in any supplier bidding for ${e.number}: ownership, employment, a directorship, gifts or hospitality, or family ties? A conflict keeps you from scoring this event.`}>
      <form
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          save.mutate();
        }}
      >
        <ul className="text-sm text-muted">
          {e.invited.map((s) => (
            <li key={s.id}>{s.name}</li>
          ))}
        </ul>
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
        <div className="flex justify-end">
          <Button type="submit" disabled={save.isPending}>
            Declare
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RecommendDialog({ e, bid, onClose }: { e: ProcEvent; bid: ProcBid; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api("POST /api/procurement/events/:id/recommend", { params: { id: e.id }, body: { bidId: bid.id, reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["proc"] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Recommend ${bid.supplierName}`} description={`${bid.amount ? cedis(bid.amount) : ""}. The award goes to its approval chain by value${e.method === "direct" ? " on the direct procurement chain" : ""}; panel members who scored are kept off it.`}>
      <form
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          save.mutate();
        }}
      >
        {bid.rank !== 1 && bid.rank !== null && <p className="text-sm text-warn">This is not the top-ranked bid. Explain fully why it is recommended.</p>}
        <Field label="Why this bid" htmlFor="rc-reason">
          <Textarea id="rc-reason" rows={4} value={reason} onChange={(ev) => setReason(ev.target.value)} required />
        </Field>
        {save.error && <p className="text-sm text-danger">{save.error.message}</p>}
        <div className="flex justify-end">
          <Button type="submit" disabled={save.isPending}>
            Send for approval
          </Button>
        </div>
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

function PortalInvitesCard({ e }: { e: ProcEvent }) {
  const qc = useQueryClient();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busySupplier, setBusySupplier] = useState<string | null>(null);
  const [busyInvite, setBusyInvite] = useState<string | null>(null);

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
    if (!window.confirm(`Revoke the portal link for ${invite.supplierName}? They will no longer be able to submit a quote using it.`)) return;
    setBusyInvite(invite.id);
    try {
      await call<PortalInvite>("POST", `/api/procurement/portal-invites/${encodeURIComponent(invite.id)}/revoke`, {});
      await qc.invalidateQueries({ queryKey: ["proc", "event-portal-invites", e.id] });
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
    <Card className="mt-6">
      <CardHeader>
        <div>
          <CardTitle>Supplier portal invites</CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Share a private link with each invited supplier so they can submit their quote directly without signing in.
          </p>
        </div>
      </CardHeader>
      {invitesQuery.isLoading && <p className="px-5 pb-4 text-sm text-muted">Loading portal invites…</p>}
      {invitesQuery.error && (
        <p className="px-5 pb-4 text-sm text-danger">
          {invitesQuery.error instanceof Error ? invitesQuery.error.message : String(invitesQuery.error)}
        </p>
      )}
      {!invitesQuery.isLoading && !invitesQuery.error && e.invited.length === 0 && (
        <p className="px-5 pb-4 text-sm text-muted">Invite suppliers to this event first to generate portal links.</p>
      )}
      {!invitesQuery.isLoading && !invitesQuery.error && e.invited.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-border">
                <th className="px-5 py-2 font-medium">Supplier</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Portal link</th>
                <th className="px-3 py-2 font-medium">Expires / submitted</th>
                <th className="px-5 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {e.invited.map((s) => {
                const inv = inviteBySupplier.get(s.id);
                const link = inv ? `${window.location.origin}/next/portal/${inv.token}` : "";
                const canCreate = canManage && (!inv || inv.status === "revoked" || inv.status === "expired");
                const canRevoke = canManage && inv?.status === "pending";
                return (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="px-5 py-2.5">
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
                          <code className="max-w-[16rem] truncate rounded bg-surface-2 px-2 py-1 font-mono text-xs text-muted">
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
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">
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
                            onClick={() => void revokeInvite(inv)}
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
    </Card>
  );
}

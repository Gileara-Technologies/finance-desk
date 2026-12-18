import type { PayRun, PayRunLine } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FlatSection } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";

const gh = (v: string | number | null | undefined) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

const RUN_LABEL: Record<PayRun["status"], { text: string; tone: "neutral" | "info" | "ok" | "warn" }> = {
  draft: { text: "Waiting for HR", tone: "warn" },
  hr_approved: { text: "Waiting for finance", tone: "warn" },
  approved: { text: "Ready to send", tone: "info" },
  sending: { text: "Sending", tone: "info" },
  done: { text: "All paid", tone: "ok" },
  cancelled: { text: "Cancelled", tone: "neutral" },
};
const LINE_LABEL: Record<PayRunLine["status"], { text: string; tone: "neutral" | "info" | "ok" | "danger" }> = {
  ready: { text: "Ready", tone: "neutral" },
  skipped: { text: "Skipped", tone: "neutral" },
  queued: { text: "Sending", tone: "info" },
  sent: { text: "With Paystack", tone: "info" },
  paid: { text: "Paid", tone: "ok" },
  failed: { text: "Failed", tone: "danger" },
};
const NETWORK: Record<string, string> = { MTN: "MTN MoMo", VOD: "Telecel Cash", ATL: "AirtelTigo Money" };

/**
 * One month's salary pay run: HR approves, then finance approves, then the money goes out through
 * Paystack in one batch or one person at a time. `can` says which buttons this page offers; the
 * server decides who is allowed.
 */
export function PayRunPanel({ unitId, month, can }: { unitId: string | undefined; month: string; can: { finance?: boolean; hr?: boolean } }) {
  const qc = useQueryClient();
  const key = ["payroll", "pay-run", unitId, month];
  const [accountFor, setAccountFor] = useState<PayRunLine | null>(null);
  const [confirm, setConfirm] = useState<null | "cancel">(null);

  const { data, error, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => api("GET /api/payroll/pay-run", { query: { month }, unit: unitId }),
    enabled: Boolean(unitId),
    refetchInterval: (q) => (q.state.data?.run && ["sending"].includes(q.state.data.run.status) ? 8000 : false),
  });
  const run = data?.run ?? null;

  const done = (next: PayRun, say?: string) => {
    qc.setQueryData(key, { run: next });
    void qc.invalidateQueries({ queryKey: ["payroll", unitId] });
    if (say) toast(say);
  };
  const fail = (e: Error) => toast(e.message, "warn");

  const make = useMutation({ mutationFn: () => api("POST /api/payroll/pay-run", { body: { month }, unit: unitId }), onSuccess: (r) => done(r, "Pay run made."), onError: fail });
  const step = useMutation({
    mutationFn: (p: { path: "approve-hr" | "approve-finance" | "refresh" | "cancel"; say: string }) => {
      const params = { id: run!.id };
      if (p.path === "approve-hr") return api("POST /api/payroll/pay-run/:id/approve-hr", { params, unit: unitId });
      if (p.path === "approve-finance") return api("POST /api/payroll/pay-run/:id/approve-finance", { params, unit: unitId });
      if (p.path === "refresh") return api("POST /api/payroll/pay-run/:id/refresh", { params, unit: unitId });
      return api("POST /api/payroll/pay-run/:id/cancel", { params, unit: unitId });
    },
    onSuccess: (r, p) => {
      done(r, p.say);
      setConfirm(null);
    },
    onError: fail,
  });
  const send = useMutation({
    mutationFn: (b: { mode: "batch" | "single"; seq?: number }) => api("POST /api/payroll/pay-run/:id/send", { params: { id: run!.id }, body: b, unit: unitId }),
    onSuccess: (r, b) => done(r, b.mode === "batch" ? "Sent. Paystack will confirm each payment." : "Sent. Paystack will confirm it."),
    onError: fail,
  });
  const skip = useMutation({
    mutationFn: (b: { seq: number; skip: boolean }) => api("POST /api/payroll/pay-run/:id/skip", { params: { id: run!.id }, body: b, unit: unitId }),
    onSuccess: (r) => done(r, "Changed. Both approvals start again."),
    onError: fail,
  });

  const editable = run ? ["draft", "hr_approved", "approved"].includes(run.status) : false;
  const sendable = run ? ["approved", "sending"].includes(run.status) : false;
  const toSend = run?.lines.filter((l) => ["ready", "failed"].includes(l.status)) ?? [];
  const inFlight = run?.lines.some((l) => ["queued", "sent"].includes(l.status)) ?? false;
  const anyPaid = run?.lines.some((l) => ["queued", "sent", "paid"].includes(l.status)) ?? false;
  const busy = make.isPending || step.isPending || send.isPending || skip.isPending;

  const columns = useMemo<DataGridColumn<PayRunLine>[]>(
    () => [
      { key: "employee", header: "Employee", minWidth: 170, render: (l) => <span className="font-medium">{l.employee}</span> },
      { key: "amount", header: "Net pay", align: "right", minWidth: 110, render: (l) => <span className="whitespace-nowrap tabular-nums">{gh(l.amount)}</span> },
      {
        key: "account",
        header: "Paid to",
        minWidth: 190,
        render: (l) =>
          l.account ? (
            <span className="whitespace-nowrap">
              {l.account.kind === "momo" ? NETWORK[l.account.provider] || l.account.provider : `Bank ${l.account.provider}`} <span className="font-mono text-xs text-muted">••{l.account.last4}</span>
              {l.account.name && <span className="block text-xs text-muted">{l.account.name}</span>}
            </span>
          ) : (
            <span className="text-warn">No account yet</span>
          ),
      },
      {
        key: "status",
        header: "State",
        minWidth: 170,
        render: (l) => (
          <span>
            <Badge tone={LINE_LABEL[l.status].tone}>{LINE_LABEL[l.status].text}</Badge>
            {l.reason && <span className={`mt-1 block max-w-xs text-xs ${l.status === "failed" ? "text-danger" : "text-muted"}`}>{l.reason}</span>}
          </span>
        ),
      },
      {
        key: "actions",
        header: "",
        align: "right",
        hideable: false,
        minWidth: 230,
        render: (l) =>
          can.finance || can.hr ? (
            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
              {editable && ["ready", "failed"].includes(l.status) && (
                <Button size="sm" variant="ghost" onClick={() => setAccountFor(l)} aria-label={`${l.account ? "Change" : "Add"} the payout account for ${l.employee}`}>
                  {l.account ? "Change account" : "Add account"}
                </Button>
              )}
              {can.finance && editable && ["ready", "skipped"].includes(l.status) && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => skip.mutate({ seq: l.seq, skip: l.status === "ready" })} aria-label={`${l.status === "ready" ? "Skip" : "Include"} ${l.employee}`}>
                  {l.status === "ready" ? "Skip" : "Include"}
                </Button>
              )}
              {can.finance && sendable && ["ready", "failed"].includes(l.status) && (
                <Button size="sm" variant="secondary" disabled={busy || !l.account} onClick={() => send.mutate({ mode: "single", seq: l.seq })} aria-label={`${l.status === "failed" ? "Send again to" : "Send now to"} ${l.employee}`}>
                  {l.status === "failed" ? "Send again" : "Send now"}
                </Button>
              )}
            </span>
          ) : null,
      },
    ],
    [can.finance, can.hr, editable, sendable, busy, send, skip],
  );

  return (
    <FlatSection title="Pay the staff through Paystack" badge={run ? <Badge tone={RUN_LABEL[run.status].tone}>{RUN_LABEL[run.status].text}</Badge> : undefined}>
      {isLoading && <p className="px-5 py-4 text-sm text-muted">Loading…</p>}
      {error && <p className="px-5 py-4 text-sm text-danger">{(error as Error).message}</p>}

      {data && !run && (
        <div className="px-5 py-6 md:px-6">
          <EmptyState
            compact
            title="No pay run for this month"
            description="A pay run freezes each person's net pay, needs an HR approval and then a finance approval from a different person, and pays them from your Paystack balance. Nothing is sent before both approvals."
            action={
              can.finance ? (
                <Button size="sm" loading={make.isPending} onClick={() => make.mutate()}>
                  Make the pay run
                </Button>
              ) : undefined
            }
          />
        </div>
      )}

      {run && (
        <>
          <div className="grid gap-4 border-b border-border px-5 py-4 text-sm md:grid-cols-3 md:px-6">
            <div>
              <p className="text-xs font-medium text-muted">Approvals</p>
              <p className="mt-1">HR: {run.hrApprovedBy ? <>{run.hrApprovedBy} <span className="text-muted">on {when(run.hrApprovedAt)}</span></> : <span className="text-warn">waiting</span>}</p>
              <p>Finance: {run.financeApprovedBy ? <>{run.financeApprovedBy} <span className="text-muted">on {when(run.financeApprovedAt)}</span></> : <span className="text-warn">waiting</span>}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted">Amount</p>
              <p className="mt-1 tabular-nums">Whole run: GHS {gh(run.total)}</p>
              <p className="tabular-nums">Still to send: GHS {gh(run.toSend)}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted">Paystack balance</p>
              {!run.keyReady ? (
                <p className="mt-1 text-warn">Paystack is not set up for this company yet.</p>
              ) : run.balance === null ? (
                <p className="mt-1 text-muted">Paystack did not say.</p>
              ) : (
                <p className={`mt-1 tabular-nums ${run.short ? "text-danger" : ""}`}>GHS {gh(run.balance)}{run.short ? `, short by GHS ${gh(run.short)}` : ""}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 md:px-6">
            {can.hr && run.status === "draft" && (
              <Button size="sm" loading={step.isPending} onClick={() => step.mutate({ path: "approve-hr", say: "HR approval given." })}>
                Approve as HR
              </Button>
            )}
            {can.finance && run.status === "hr_approved" && (
              <Button size="sm" loading={step.isPending} onClick={() => step.mutate({ path: "approve-finance", say: "Finance approval given. It can be sent now." })}>
                Approve as finance
              </Button>
            )}
            {can.finance && sendable && toSend.length > 0 && (
              <Button size="sm" loading={send.isPending} disabled={Boolean(run.short)} onClick={() => send.mutate({ mode: "batch" })}>
                Send all {toSend.length} in one batch
              </Button>
            )}
            {can.finance && inFlight && (
              <Button size="sm" variant="secondary" loading={step.isPending} onClick={() => step.mutate({ path: "refresh", say: "Checked with Paystack." })}>
                Check with Paystack
              </Button>
            )}
            {can.finance && run.status !== "cancelled" && run.status !== "done" && !anyPaid && (
              <Button size="sm" variant="ghost" onClick={() => setConfirm("cancel")}>
                Cancel the run
              </Button>
            )}
            {run.status === "draft" && run.missingAccounts > 0 && <p className="text-xs text-muted">{run.missingAccounts} {run.missingAccounts === 1 ? "person has" : "people have"} no payout account. Add it, or skip them, before approving.</p>}
            {sendable && toSend.length > 0 && <p className="text-xs text-muted">Or use Send now on a single line to pay one person on their own.</p>}
          </div>

          <DataGrid id="payroll-pay-run" flush columns={columns} rows={run.lines} rowKey={(l) => String(l.seq)} />
        </>
      )}

      {accountFor && <AccountDialog line={accountFor} unitId={unitId} onClose={() => setAccountFor(null)} onSaved={() => { setAccountFor(null); void qc.invalidateQueries({ queryKey: key }); toast("Payout account saved. Approvals start again."); }} />}

      {confirm === "cancel" && run && (
        <Dialog
          open
          size="sm"
          onOpenChange={(o) => !o && setConfirm(null)}
          title="Cancel this pay run?"
          description="Nothing has been sent. You can make a new pay run for the month afterwards."
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                Keep it
              </Button>
              <Button variant="danger" loading={step.isPending} onClick={() => step.mutate({ path: "cancel", say: "Pay run cancelled." })}>
                Cancel the run
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">Both approvals are lost with it.</p>
        </Dialog>
      )}
    </FlatSection>
  );
}

/** Where one person is paid: mobile money or a bank account. Saving it registers them with Paystack. */
function AccountDialog({ line, unitId, onClose, onSaved }: { line: PayRunLine; unitId: string | undefined; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<"momo" | "bank">(line.account?.kind ?? "momo");
  const [provider, setProvider] = useState(line.account?.provider ?? (kind === "momo" ? "MTN" : ""));
  const [number, setNumber] = useState("");
  const banks = useQuery({ queryKey: ["payroll", "banks", unitId], queryFn: () => api("GET /api/payroll/banks", { unit: unitId }), enabled: kind === "bank" && Boolean(unitId) });
  const save = useMutation({
    mutationFn: () => api("PUT /api/payroll/payouts/:staffId", { params: { staffId: line.staffId }, body: { kind, provider, number }, unit: unitId }),
    onSuccess: onSaved,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={`Payout account for ${line.employee}`}
      description="Where the net pay goes. Only the last four digits are shown afterwards."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="payout-form" loading={save.isPending} disabled={!provider || !number}>
            Save account
          </Button>
        </>
      }
    >
      <form id="payout-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Paid by" htmlFor="po-kind">
          <Select
            id="po-kind"
            value={kind}
            onChange={(e) => {
              const k = e.target.value as "momo" | "bank";
              setKind(k);
              setProvider(k === "momo" ? "MTN" : "");
            }}
          >
            <option value="momo">Mobile money</option>
            <option value="bank">Bank account</option>
          </Select>
        </Field>
        <Field label={kind === "momo" ? "Network" : "Bank"} htmlFor="po-provider">
          <Select id="po-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {kind === "bank" && <option value="">{banks.isLoading ? "Loading banks…" : "Choose the bank"}</option>}
            {kind === "momo" ? Object.entries(NETWORK).map(([code, name]) => <option key={code} value={code}>{name}</option>) : banks.data?.banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
          </Select>
        </Field>
        <Field label={kind === "momo" ? "Mobile money number" : "Account number"} htmlFor="po-number" hint={kind === "momo" ? "10 digits, starting with 0" : "8 to 20 digits"} className="sm:col-span-2">
          <Input id="po-number" inputMode="numeric" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} />
        </Field>
        {banks.error && kind === "bank" && <p className="text-sm text-danger sm:col-span-2">{(banks.error as Error).message}</p>}
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

import type { OnlinePaymentItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv } from "@/lib/export";
import { appLink } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/online")({ component: OnlinePaymentsPage });

const CHANNEL: Record<string, string> = {
  mobile_money: "Mobile money",
  card: "Card",
  bank_transfer: "Bank transfer",
  bank: "Bank",
  ussd: "USSD",
};

const gh = (v: string | number | undefined | null) =>
  Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function stateOf(p: OnlinePaymentItem): [string, "neutral" | "ok" | "warn" | "danger"] {
  if (p.refund === "processed") return ["Refunded", "neutral"];
  if (p.refund) return ["Refund in progress", "warn"];
  if (p.status === "paid") return ["Paid", "ok"];
  if (p.status === "refused") return ["Refused: refund it", "danger"];
  return ["Failed", "neutral"];
}

/** Online payments through Paystack: every payment with its fee and net, refunds, and payouts to the bank. */
function OnlinePaymentsPage() {
  const unit = useCurrentUnit();
  const unitId = unit?.id || "";
  const qc = useQueryClient();
  const [filter, setFilter] = useState("");
  const [refundTarget, setRefundTarget] = useState<OnlinePaymentItem | null>(null);

  const paymentsQ = useQuery({
    queryKey: ["online-payments", unitId],
    queryFn: () => api("GET /api/online-payments", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const settlementsQ = useQuery({
    queryKey: ["online-settlements", unitId],
    queryFn: () => api("GET /api/online-payments/settlements", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const data = paymentsQ.data;
  const payments = data?.payments ?? [];
  const toRefundCount = payments.filter((p) => p.status === "refused" && !p.refund).length;

  const filtered = payments.filter((p) => {
    if (!filter) return true;
    if (filter === "refund") return Boolean(p.refund);
    if (filter === "failed") return p.status === "failed";
    return p.status === filter && !p.refund;
  });

  const handleExport = async () => {
    if (!data) return;
    try {
      const msg = await exportCsv(
        "Online-payments",
        ["When", "Reference", "Invoice", "Client", "Paid by", "Channel", "Amount (GHS)", "Fee (GHS)", "Net (GHS)", "State", "Refund"],
        data.payments.map((p) => [
          String(p.at || "").slice(0, 16),
          p.reference,
          p.invoiceNumber || "",
          p.client,
          p.payer || "",
          CHANNEL[p.channel || ""] || p.channel || "",
          Number(p.amount),
          Number(p.fee),
          Number(p.net),
          p.status,
          p.refund,
        ]),
        { unit },
      );
      toast(msg);
    } catch (err) {
      toast((err as Error).message, "warn");
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            {data?.company ? `Online payments · ${data.company}` : "Online payments"}
          </p>
          <h1 className="text-2xl font-semibold">Online payments</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            {data && !data.enabled
              ? "Paystack is not set up for this company yet. Once its secret key is added on the server, clients can pay invoices online and the payments show here."
              : "Clients pay invoices by mobile money, card or bank through Paystack, from the Pay online button in the invoice email or a payment link. Each payment is recorded on its invoice by itself; Paystack's fee goes to the books as a cost."}
          </p>
        </div>
        <div className="cx-actions">
          {data && (
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <Download className="h-4 w-4" aria-hidden /> Export
            </Button>
          )}
        </div>
      </div>

      {paymentsQ.error && <p className="mt-6 text-sm text-danger">{(paymentsQ.error as Error).message}</p>}
      {paymentsQ.isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {data && (
        <>
          <section aria-label="Totals" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="text-xs font-medium uppercase tracking-wide text-muted">Collected</span>
              <strong className="mt-1 block text-2xl font-semibold tabular-nums">GHS {gh(data.totals.gross)}</strong>
              <span className="text-sm text-muted">Paid online, not refunded</span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="text-xs font-medium uppercase tracking-wide text-muted">Paystack fees</span>
              <strong className="mt-1 block text-2xl font-semibold tabular-nums">GHS {gh(data.totals.fees)}</strong>
              <span className="text-sm text-muted">In the books as a cost</span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="text-xs font-medium uppercase tracking-wide text-muted">Net to the bank</span>
              <strong className="mt-1 block text-2xl font-semibold tabular-nums">GHS {gh(data.totals.net)}</strong>
              <span className="text-sm text-muted">What Paystack pays out</span>
            </div>
            <div className={cn("rounded-lg border bg-surface p-4", toRefundCount > 0 ? "border-warn/60" : "border-border")}>
              <span className="text-xs font-medium uppercase tracking-wide text-muted">To refund</span>
              <strong className="mt-1 block text-2xl font-semibold tabular-nums">{toRefundCount}</strong>
              <span className={cn("text-sm", toRefundCount > 0 ? "text-warn" : "text-muted")}>Refused payments</span>
            </div>
          </section>

          <Card className="mt-6">
            <CardHeader className="flex-wrap gap-3">
              <div>
                <h2 className="font-semibold">Payments</h2>
                <p className="mt-0.5 text-xs text-muted">
                  Paid, failed, and refused (paid after the invoice was settled another way: refund these). A refund goes back to the client through Paystack and puts the amount back on the invoice as owed.
                </p>
              </div>
              <Select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 w-52">
                <option value="">Every payment</option>
                <option value="paid">Paid</option>
                <option value="refused">Refused: refund these</option>
                <option value="failed">Failed or abandoned</option>
                <option value="refund">Refunded</option>
              </Select>
            </CardHeader>
            <CardBody>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">When</th>
                      <th className="py-2 pr-3 font-medium">Invoice</th>
                      <th className="py-2 pr-3 font-medium">Paid by</th>
                      <th className="py-2 pr-3 font-medium">Channel</th>
                      <th className="py-2 pr-3 text-right font-medium">Amount</th>
                      <th className="py-2 pr-3 text-right font-medium">Fee</th>
                      <th className="py-2 pr-3 text-right font-medium">Net</th>
                      <th className="py-2 pr-3 font-medium">State</th>
                      <th className="py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => {
                      const [label, tone] = stateOf(p);
                      const warnRow = p.status === "refused" && !p.refund;
                      return (
                        <tr key={p.reference} className={cn("border-b border-border last:border-0", warnRow && "bg-warn-bg/30")}>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-xs tabular-nums text-muted">
                            {String(p.at || "").slice(0, 16).replace("T", " ")}
                          </td>
                          <td className="py-2.5 pr-3">
                            {p.invoiceId ? (
                              <>
                                <a href={`${appLink("/finance/invoices")}?open=${encodeURIComponent(p.invoiceId)}`} className="font-medium text-accent hover:underline">
                                  {p.invoiceNumber || "Invoice"}
                                </a>
                                {p.client && <div className="text-xs text-muted">{p.client}</div>}
                              </>
                            ) : (
                              "-"
                            )}
                          </td>
                          <td className="py-2.5 pr-3">{p.payer || ""}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3">{CHANNEL[p.channel || ""] || p.channel || "-"}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{gh(p.amount)}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{gh(p.fee)}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{gh(p.net)}</td>
                          <td className="py-2.5 pr-3">
                            <Badge tone={tone}>{label}</Badge>
                            {p.note && p.status !== "paid" && <div className="mt-0.5 text-xs text-muted">{p.note}</div>}
                          </td>
                          <td className="whitespace-nowrap py-2.5 text-right">
                            {p.canRefund && (
                              <Button variant="secondary" size="sm" onClick={() => setRefundTarget(p)}>
                                Refund
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!filtered.length && (
                      <tr>
                        <td colSpan={9} className="py-4 text-sm text-muted">
                          {payments.length ? "Nothing matches." : "No online payments yet."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          <Card className="mt-6">
            <CardHeader className="block">
              <h2 className="font-semibold">Payouts to the bank</h2>
              <p className="mt-0.5 text-xs text-muted">
                Paystack pays what it collected, less its fees, into the company's bank account. Match each payout on the Bank page against the statement.
              </p>
            </CardHeader>
            <CardBody>
              {settlementsQ.isLoading && <p className="text-sm text-muted">Loading…</p>}
              {!settlementsQ.isLoading && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-medium">Paid out on</th>
                        <th className="py-2 pr-3 font-medium">State</th>
                        <th className="py-2 pr-3 text-right font-medium">Collected</th>
                        <th className="py-2 pr-3 text-right font-medium">Fees</th>
                        <th className="py-2 text-right font-medium">To the bank</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(settlementsQ.data?.settlements ?? []).map((s) => (
                        <tr key={s.id || s.settledOn} className="border-b border-border last:border-0">
                          <td className="whitespace-nowrap py-2.5 pr-3">{s.settledOn}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3">{s.status}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{gh(s.total)}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{gh(s.fees)}</td>
                          <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{gh(s.net)}</td>
                        </tr>
                      ))}
                      {!(settlementsQ.data?.settlements?.length) && (
                        <tr>
                          <td colSpan={5} className="py-4 text-sm text-muted">
                            {settlementsQ.error
                              ? (settlementsQ.error as Error).message
                              : settlementsQ.data?.error || (settlementsQ.data?.enabled === false ? "Paystack is not set up for this company." : "No payouts yet.")}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {refundTarget && (
        <RefundDialog
          payment={refundTarget}
          unitId={unitId}
          onClose={() => setRefundTarget(null)}
          onDone={() => {
            toast("Refund started. Paystack confirms when it is done.");
            void qc.invalidateQueries({ queryKey: ["online-payments", unitId] });
          }}
        />
      )}
    </div>
  );
}

function RefundDialog({
  payment,
  unitId,
  onClose,
  onDone,
}: {
  payment: OnlinePaymentItem;
  unitId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const refund = useMutation({
    mutationFn: () =>
      api("POST /api/online-payments/:ref/refund", {
        params: { ref: payment.reference },
        body: { reason: reason.trim() },
        unit: unitId,
      }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });

  const desc = `The full amount goes back through Paystack, usually within a few days.${
    payment.status === "paid" ? ` The payment comes off ${payment.invoiceNumber}, which then shows the amount as owed again.` : ""
  } This cannot be undone from Centra.`;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Refund GHS ${gh(payment.amount)} to ${payment.payer || "the client"}?`}
      description={desc}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          refund.mutate();
        }}
      >
        <Field label="Why" htmlFor="op-refund-reason">
          <Input
            id="op-refund-reason"
            required
            maxLength={300}
            autoFocus
            placeholder="e.g. Paid twice; the bank transfer arrived first"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {refund.error && <p className="text-sm text-danger">{(refund.error as Error).message}</p>}
        <div className="cx-actions flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={refund.isPending || !reason.trim()}>
            {refund.isPending ? "Refunding…" : "Refund it"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

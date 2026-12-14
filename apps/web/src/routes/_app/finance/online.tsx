import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { OnlinePaymentItem } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CreditCard, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { exportCsv } from "@/lib/export";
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

  const paymentColumns = useMemo<DataGridColumn<OnlinePaymentItem>[]>(
    () => [
      {
        key: "at",
        header: "When",
        minWidth: 130,
        sortable: true,
        sortValue: (p) => String(p.at || ""),
        render: (p) => (
          <span className="whitespace-nowrap text-xs tabular-nums text-muted">
            {String(p.at || "").slice(0, 16).replace("T", " ")}
          </span>
        ),
      },
      {
        key: "invoice",
        header: "Invoice",
        minWidth: 160,
        render: (p) =>
          p.invoiceId ? (
            <div>
              <Link
                to="/finance/invoices"
                search={{ open: p.invoiceId } as never}
                className="font-medium text-accent hover:underline"
              >
                {p.invoiceNumber || "Invoice"}
              </Link>
              {p.client && <div className="text-xs text-muted">{p.client}</div>}
            </div>
          ) : (
            <span className="text-muted">-</span>
          ),
      },
      {
        key: "payer",
        header: "Paid by",
        minWidth: 140,
        render: (p) => <span>{p.payer || ""}</span>,
      },
      {
        key: "channel",
        header: "Channel",
        minWidth: 110,
        render: (p) => <span className="whitespace-nowrap">{CHANNEL[p.channel || ""] || p.channel || "-"}</span>,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        minWidth: 100,
        sortable: true,
        sortValue: (p) => Number(p.amount || 0),
        render: (p) => <span className="whitespace-nowrap tabular-nums">{gh(p.amount)}</span>,
      },
      {
        key: "fee",
        header: "Fee",
        align: "right",
        minWidth: 90,
        render: (p) => <span className="whitespace-nowrap tabular-nums text-muted">{gh(p.fee)}</span>,
      },
      {
        key: "net",
        header: "Net",
        align: "right",
        minWidth: 100,
        render: (p) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(p.net)}</span>,
      },
      {
        key: "state",
        header: "State",
        minWidth: 130,
        render: (p) => {
          const [label, tone] = stateOf(p);
          return (
            <div>
              <Badge tone={tone}>{label}</Badge>
              {p.note && p.status !== "paid" && <div className="mt-0.5 text-xs text-muted">{p.note}</div>}
            </div>
          );
        },
      },
      {
        key: "action",
        header: "",
        align: "right",
        minWidth: 90,
        hideable: false,
        render: (p) =>
          p.canRefund ? (
            <Button variant="secondary" size="sm" onClick={() => setRefundTarget(p)}>
              Refund
            </Button>
          ) : null,
      },
    ],
    [],
  );

  const settlements = settlementsQ.data?.settlements ?? [];
  const settlementColumns = useMemo<DataGridColumn<(typeof settlements)[number]>[]>(
    () => [
      {
        key: "settledOn",
        header: "Paid out on",
        minWidth: 130,
        sortable: true,
        sortValue: (s) => s.settledOn || "",
        render: (s) => <span className="whitespace-nowrap">{s.settledOn}</span>,
      },
      {
        key: "status",
        header: "State",
        minWidth: 120,
        render: (s) => <span className="whitespace-nowrap">{s.status}</span>,
      },
      {
        key: "total",
        header: "Collected",
        align: "right",
        minWidth: 110,
        render: (s) => <span className="whitespace-nowrap tabular-nums">{gh(s.total)}</span>,
      },
      {
        key: "fees",
        header: "Fees",
        align: "right",
        minWidth: 100,
        render: (s) => <span className="whitespace-nowrap tabular-nums text-muted">{gh(s.fees)}</span>,
      },
      {
        key: "net",
        header: "To the bank",
        align: "right",
        minWidth: 120,
        render: (s) => <span className="whitespace-nowrap font-medium tabular-nums">{gh(s.net)}</span>,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<CreditCard />}
        title="Online payments"
        badge={data?.company ? <Badge tone="neutral">{data.company}</Badge> : undefined}
        subtitle={data && !data.enabled ? "Paystack not configured" : undefined}
        actions={
          data ? (
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
            </Button>
          ) : undefined
        }
      />

      <PageBody flush>
        {paymentsQ.error && <p className="border-b border-border px-5 py-3 text-sm text-danger md:px-6">{(paymentsQ.error as Error).message}</p>}
        {paymentsQ.isLoading && <p className="border-b border-border px-5 py-6 text-sm text-muted md:px-6">Loading…</p>}

        {data && (
          <>
            <StatStrip aria-label="Totals" cols={4}>
              <MetricTile label="Collected" value={`GHS ${gh(data.totals.gross)}`} hint="Paid online, not refunded" tone="accent" />
              <MetricTile label="Paystack fees" value={`GHS ${gh(data.totals.fees)}`} hint="In the books as a cost" />
              <MetricTile label="Net to the bank" value={`GHS ${gh(data.totals.net)}`} hint="What Paystack pays out" tone="ok" />
              <MetricTile label="To refund" value={toRefundCount} hint="Refused payments" tone={toRefundCount > 0 ? "warn" : "default"} />
            </StatStrip>

            <FilterBar>
              <Select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8 w-52 text-xs">
                <option value="">Every payment</option>
                <option value="paid">Paid</option>
                <option value="refused">Refused: refund these</option>
                <option value="failed">Failed or abandoned</option>
                <option value="refund">Refunded</option>
              </Select>
            </FilterBar>

            <DataGrid
              id="finance-online-payments"
              flush
              columns={paymentColumns}
              rows={filtered}
              rowKey={(p) => p.reference}
              rowClassName={(p) => (p.status === "refused" && !p.refund ? "bg-warn-bg/30" : "")}
              empty={
                <EmptyState
                  compact
                  title={payments.length ? "Nothing matches" : "No online payments yet"}
                  description={payments.length ? "Try changing the payment filter." : "Payments made through Paystack will appear here."}
                />
              }
            />

            <FlatSection title="Payouts to the bank">
              {settlementsQ.isLoading ? (
                <p className="px-5 py-4 text-sm text-muted md:px-6">Loading…</p>
              ) : (
                <DataGrid
                  id="finance-online-payouts"
                  flush
                  columns={settlementColumns}
                  rows={settlements}
                  rowKey={(s) => s.id || s.settledOn}
                  empty={
                    <EmptyState
                      compact
                      title={settlementsQ.data?.enabled === false ? "Paystack not configured" : "No payouts yet"}
                      description={
                        settlementsQ.error
                          ? (settlementsQ.error as Error).message
                          : settlementsQ.data?.error || (settlementsQ.data?.enabled === false ? "Paystack is not set up for this company." : "Payouts settled to the bank will appear here.")
                      }
                    />
                  }
                />
              )}
            </FlatSection>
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
      </PageBody>
    </PageShell>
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
      size="sm"
      onOpenChange={(open) => !open && onClose()}
      title={`Refund GHS ${gh(payment.amount)} to ${payment.payer || "the client"}?`}
      description={desc}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={refund.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="op-refund-form" variant="danger" loading={refund.isPending} disabled={!reason.trim()}>
            Refund it
          </Button>
        </>
      }
    >
      <form
        id="op-refund-form"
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
      </form>
    </Dialog>
  );
}

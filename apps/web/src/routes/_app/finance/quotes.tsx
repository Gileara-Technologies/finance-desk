import type { Quote, QuoteLine, QuoteStatus } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Download, ExternalLink, FileText, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { call, money, type Settings } from "@/lib/expenses";
import { exportCsv, folderFor } from "@/lib/export";
import { desktop, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

type Search = { open?: string };

export const Route = createFileRoute("/_app/finance/quotes")({
  component: QuotesPage,
  validateSearch: (s: Record<string, unknown>): Search => ({
    open: typeof s.open === "string" && s.open ? s.open : undefined,
  }),
});

const STATE_LABEL: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  invoiced: "Invoiced",
};

const STATE_TONE: Record<string, "neutral" | "ok" | "warn" | "danger"> = {
  draft: "neutral",
  sent: "warn",
  expired: "danger",
  accepted: "ok",
  declined: "danger",
  invoiced: "ok",
};

const STATUS_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "All" },
  { id: "draft", label: "Draft" },
  { id: "sent", label: "Sent" },
  { id: "expired", label: "Expired" },
  { id: "accepted", label: "Accepted" },
  { id: "declined", label: "Declined" },
  { id: "invoiced", label: "Invoiced" },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function formatDay(iso?: string | null) {
  if (!iso) return "";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

interface QuoteFormState {
  clientName: string;
  clientEmail: string;
  clientTin: string;
  clientAddress: string;
  validUntil: string;
  discountRate: string;
  withholdingAgent: boolean;
  notes: string;
  lines: QuoteLine[];
}

function formFromQuote(q: Quote): QuoteFormState {
  return {
    clientName: q.client.name || "",
    clientEmail: q.client.email || "",
    clientTin: q.client.tin || "",
    clientAddress: q.client.address || "",
    validUntil: q.validUntil || "",
    discountRate: String(q.discountRate || "0").replace(/\.00$/, ""),
    withholdingAgent: Boolean(q.withholdingAgent),
    notes: q.notes || "",
    lines: q.lines.length ? q.lines.map((l) => ({ ...l })) : [{ description: "", quantity: "1", unitPrice: "" }],
  };
}

function QuotesPage() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const unitId = unit?.id ?? "";
  const canEdit = atLeast(unit, "staff");

  const [qText, setQText] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [current, setCurrent] = useState<Quote | null>(null);
  const [form, setForm] = useState<QuoteFormState>({
    clientName: "",
    clientEmail: "",
    clientTin: "",
    clientAddress: "",
    validUntil: "",
    discountRate: "0",
    withholdingAgent: false,
    notes: "",
    lines: [{ description: "", quantity: "1", unitPrice: "" }],
  });
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  // Dialog states
  const [confirmDialog, setConfirmDialog] = useState<null | "send" | "invoice" | "delete">(null);
  const [answerDialog, setAnswerDialog] = useState<null | "accept" | "decline">(null);
  const [answerNote, setAnswerNote] = useState("");

  const quotesQuery = useQuery({
    queryKey: ["quotes", unitId],
    queryFn: () => api("GET /api/quotes", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const clientsQuery = useQuery({
    queryKey: ["quotes", unitId, "clients"],
    queryFn: () => api("GET /api/clients", { unit: unitId }).then((d) => d.clients || []).catch(() => []),
    enabled: Boolean(unitId),
    staleTime: 5 * 60_000,
  });

  const settingsQuery = useQuery({
    queryKey: ["quotes", unitId, "settings"],
    queryFn: () => call<Settings>("GET", "/api/settings", undefined, unitId).catch(() => ({}) as Settings),
    enabled: Boolean(unitId),
    staleTime: 5 * 60_000,
  });

  const quotes = quotesQuery.data?.quotes ?? [];
  const clients = clientsQuery.data ?? [];

  const selectQuote = useCallback((quote: Quote) => {
    setCurrent(quote);
    setForm(formFromQuote(quote));
    setStatusMsg("");
  }, []);

  const openQuote = useCallback(
    async (id: string) => {
      if (!unitId) return;
      try {
        const fetched = await api("GET /api/quotes/:id", { params: { id }, unit: unitId });
        selectQuote(fetched);
      } catch (e) {
        const msg = errText(e);
        setStatusMsg(msg);
        toast(msg, "warn");
      }
    },
    [selectQuote, unitId],
  );

  useEffect(() => {
    setCurrent(null);
    setStatusMsg("");
  }, [unitId]);

  useEffect(() => {
    if (!search.open || !unitId) return;
    const id = search.open;
    void navigate({ to: "/finance/quotes", search: {}, replace: true });
    void openQuote(id);
  }, [search.open, unitId, navigate, openQuote]);

  const filtered = useMemo(() => {
    const needle = qText.trim().toLowerCase();
    return quotes.filter((x) => {
      if (statusFilter === "expired" && !x.expired) return false;
      if (statusFilter && statusFilter !== "expired" && x.status !== statusFilter) return false;
      if (!needle) return true;
      return (x.client || "").toLowerCase().includes(needle) || (x.number || "").toLowerCase().includes(needle);
    });
  }, [quotes, qText, statusFilter]);

  const reloadList = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["quotes", unitId] });
  }, [qc, unitId]);

  const buildPayload = () => ({
    client: {
      name: form.clientName.trim(),
      email: form.clientEmail.trim(),
      tin: form.clientTin.trim(),
      address: form.clientAddress.trim(),
      phone: "",
    },
    lines: form.lines
      .map((l, i) => ({
        id: l.id || `line-${String(i + 1).padStart(4, "0")}`,
        description: l.description.trim(),
        quantity: l.quantity.trim() || "1",
        unitPrice: l.unitPrice.trim(),
        unit: l.unit || "each",
      }))
      .filter((l) => l.description || l.unitPrice),
    discountRate: form.discountRate.trim() || "0",
    withholdingAgent: form.withholdingAgent,
    validUntil: form.validUntil,
    notes: form.notes.trim(),
  });

  const createNew = async () => {
    if (!unitId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const made = await api("POST /api/quotes", { body: {}, unit: unitId });
      selectQuote(made);
      await reloadList();
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const save = async (): Promise<Quote | null> => {
    if (!current || !unitId) return null;
    setBusy(true);
    setStatusMsg("");
    try {
      const saved = await api("PUT /api/quotes/:id", {
        params: { id: current.id },
        body: buildPayload(),
        unit: unitId,
      });
      selectQuote(saved);
      await reloadList();
      setStatusMsg("Saved.");
      toast("Quote saved.");
      return saved;
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runConfirmedStep = async () => {
    if (!current || !unitId || !confirmDialog) return;
    setBusy(true);
    setStatusMsg("");
    try {
      if (confirmDialog === "delete") {
        await api("DELETE /api/quotes/:id", { params: { id: current.id }, unit: unitId });
        setCurrent(null);
        setConfirmDialog(null);
        await reloadList();
        toast("Draft quote deleted.");
        return;
      }
      if (["draft", "sent"].includes(current.status)) {
        await api("PUT /api/quotes/:id", {
          params: { id: current.id },
          body: buildPayload(),
          unit: unitId,
        });
      }
      const ok = await api("POST /api/quotes/:id/:action", {
        params: { id: current.id, action: confirmDialog },
        body: {},
        unit: unitId,
      });
      selectQuote(ok);
      await reloadList();
      setConfirmDialog(null);
      const msg =
        confirmDialog === "send"
          ? `${ok.number} is ready. Save the PDF and email it to the client.`
          : "The draft invoice is made. Open Invoices to check and issue it.";
      setStatusMsg(msg);
      toast(msg);
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const runAnswer = async () => {
    if (!current || !unitId || !answerDialog) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const ok = await api("POST /api/quotes/:id/:action", {
        params: { id: current.id, action: answerDialog },
        body: { note: answerNote.trim() },
        unit: unitId,
      });
      selectQuote(ok);
      await reloadList();
      setAnswerDialog(null);
      setAnswerNote("");
      const msg = answerDialog === "accept" ? "Quote marked accepted." : "Quote marked declined.";
      setStatusMsg(msg);
      toast(msg);
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async () => {
    if (!current) return;
    setBusy(true);
    try {
      const q = current;
      const t = q.totals;
      const s = settingsQuery.data as Record<string, string | undefined> | undefined;
      const company = {
        legalName: s?.legalName || unit?.legalName || unit?.name || "Centra",
        tin: s?.tin || s?.companyTin,
        address: s?.address || s?.companyAddress,
        phone: s?.phone || s?.companyPhone,
        email: s?.email || s?.companyEmail,
      };
      const rows = q.lines.map((l) => [
        l.description,
        l.quantity,
        money(Number(l.unitPrice || 0)),
        money(Number(l.amount ?? Number(l.quantity || 0) * Number(l.unitPrice || 0))),
      ]);
      const footer: string[][] = [];
      if (Number(t.discount)) footer.push([`Discount ${Number(t.discountRate)}%`, "", "", `(${money(Number(t.discount))})`]);
      if (Number(t.totalTax)) {
        footer.push(
          ["Taxable value", "", "", money(Number(t.taxable))],
          ["NHIL 2.5%", "", "", money(Number(t.nhil))],
          ["GETFund levy 2.5%", "", "", money(Number(t.getfund))],
          ["VAT 15%", "", "", money(Number(t.vat))],
        );
      }
      footer.push(["Total", "", "", `GHS ${money(Number(t.gross))}`]);
      const bytes = await renderDocPdf({
        company,
        title: "Quotation",
        subtitle: q.number || "Draft",
        facts: [
          ["Quote", q.number || "Draft"],
          ["Date", formatDay(q.sentOn || new Date().toISOString().slice(0, 10))],
          ["Valid until", formatDay(q.validUntil)],
          ["For", q.client.name],
          ["Address", q.client.address || "-"],
          ["TIN", q.client.tin || "-"],
        ],
        tables: [{ headers: ["Description", "Quantity", "Unit price", "Amount"], align: ["l", "r", "r", "r"], widths: [4, 1, 1.4, 1.4], rows, footer }],
        notes: [
          q.notes,
          "This is a quotation, not an invoice. Prices hold until the date above. An invoice follows when the work is agreed.",
        ].filter(Boolean),
        signatures: ["For the company", "Accepted by the client"],
      });
      const name = `${q.number || "Draft-quote"}.pdf`;
      const where = await saveBlob(new Blob([bytes as BlobPart], { type: "application/pdf" }), name, folderFor(unit, "Quotes"));
      const msg = desktop ? `Saved and opened ${where}.` : `Downloaded ${name}.`;
      setStatusMsg(msg);
      toast(msg);
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    try {
      const msg = await exportCsv(
        "Quotes",
        ["Quote", "Client", "Valid until", "State", "Invoice", "Amount (GHS)"],
        quotes.map((r) => [
          r.number || "Draft",
          r.client,
          r.validUntil,
          r.expired ? "Expired" : STATE_LABEL[r.status],
          r.invoiceNumber || "",
          Number(r.gross),
        ]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast(errText(e), "warn");
    }
  };

  const locked = current ? !["draft", "sent"].includes(current.status) : true;

  const handleClientChange = (name: string) => {
    const match = clients.find((c) => c.name === name);
    setForm((prev) =>
      match
        ? {
            ...prev,
            clientName: name,
            clientEmail: match.email || "",
            clientTin: match.tin || "",
            clientAddress: match.address || "",
            withholdingAgent: Boolean(match.withholdingAgent),
          }
        : { ...prev, clientName: name },
    );
  };

  const updateLine = (idx: number, patch: Partial<QuoteLine>) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    }));
  };

  const removeLine = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.length > 1 ? prev.lines.filter((_, i) => i !== idx) : [{ description: "", quantity: "1", unitPrice: "" }],
    }));
  };

  const addLine = () => {
    setForm((prev) => ({ ...prev, lines: [...prev.lines, { description: "", quantity: "1", unitPrice: "" }] }));
  };

  const subtitleBits = useMemo(() => {
    if (!current) return "";
    const bits = [current.expired ? "Expired" : STATE_LABEL[current.status]];
    if (current.sentOn) bits.push(`sent ${formatDay(current.sentOn)}`);
    if (current.answeredOn && current.status !== "sent") {
      bits.push(`answered ${formatDay(current.answeredOn)}${current.answerNote ? ` (${current.answerNote})` : ""}`);
    }
    if (current.invoice) bits.push(`invoice ${current.invoice.number || "draft"}`);
    return bits.join(" · ");
  }, [current]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Receivables</p>
          <h1 className="text-2xl font-semibold">Quotes</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            What a client would pay, before any invoice. A quote takes its number when it is sent. When the client accepts, make the invoice from it: the same client, lines and discount, and the two stay linked.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!quotes.length}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
          {canEdit && (
            <Button size="sm" disabled={busy} onClick={() => void createNew()}>
              <Plus className="h-4 w-4" aria-hidden /> New quote
            </Button>
          )}
        </div>
      </div>

      {/* Quotes list */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <Input
            type="search"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
            placeholder="Find a quote by client or number"
            aria-label="Find a quote"
            className="h-9 max-w-xs"
          />
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter by state">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === f.id}
                onClick={() => setStatusFilter(f.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  statusFilter === f.id ? "bg-primary text-white" : "text-muted hover:bg-surface-2 hover:text-text",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardBody className="p-0">
          {quotesQuery.isLoading && <p className="p-5 text-sm text-muted">Loading…</p>}
          {quotesQuery.error && <p className="p-5 text-sm text-danger">{errText(quotesQuery.error)}</p>}
          {!quotesQuery.isLoading && !quotesQuery.error && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-5 py-2.5 font-medium">Quote</th>
                    <th className="px-3 py-2.5 font-medium">Client</th>
                    <th className="px-3 py-2.5 font-medium">Valid until</th>
                    <th className="px-3 py-2.5 font-medium">State</th>
                    <th className="px-3 py-2.5 font-medium">Invoice</th>
                    <th className="px-5 py-2.5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const stateKey = r.expired ? "expired" : r.status;
                    const stateText = r.expired ? "Expired" : STATE_LABEL[r.status];
                    return (
                      <tr
                        key={r.id}
                        onClick={() => void openQuote(r.id)}
                        className={cn(
                          "cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-2",
                          current?.id === r.id && "bg-surface-2",
                        )}
                      >
                        <td className="whitespace-nowrap px-5 py-2.5 font-medium">{r.number || "Draft"}</td>
                        <td className="px-3 py-2.5">{r.client || "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{formatDay(r.validUntil) || "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <Badge tone={STATE_TONE[stateKey]}>{stateText}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                          {r.invoiceNumber || (r.status === "invoiced" ? "Draft invoice" : "—")}
                        </td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">GHS {money(Number(r.gross || 0))}</td>
                      </tr>
                    );
                  })}
                  {!filtered.length && (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-center text-muted">
                        {qText || statusFilter ? "No quote matches that." : "No quotes yet. Press New quote."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Quote editor */}
      {current && (
        <Card className="mt-6">
          <CardHeader className="flex-wrap gap-3">
            <div>
              <h2 className="text-lg font-semibold">{current.number ? `Quote ${current.number}` : "Draft quote"}</h2>
              <p className="text-xs text-muted">{subtitleBits}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!locked && canEdit && (
                <Button size="sm" disabled={busy} onClick={() => void save()}>
                  Save
                </Button>
              )}
              {current.status === "draft" && canEdit && (
                <>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmDialog("send")}>
                    Send
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDialog("delete")}>
                    Delete
                  </Button>
                </>
              )}
              {current.status === "sent" && canEdit && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setAnswerNote("");
                      setAnswerDialog("accept");
                    }}
                  >
                    Accepted
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setAnswerNote("");
                      setAnswerDialog("decline");
                    }}
                  >
                    Declined
                  </Button>
                </>
              )}
              {(current.status === "sent" || current.status === "accepted") && canEdit && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmDialog("invoice")}>
                  Make the invoice
                </Button>
              )}
              {current.invoice && (
                <Link to="/finance/invoices">
                  <Button size="sm" variant="secondary">
                    Open the invoice <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </Link>
              )}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void downloadPdf()}>
                <FileText className="h-4 w-4" aria-hidden /> PDF
              </Button>
            </div>
          </CardHeader>
          <CardBody className="grid gap-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Client" htmlFor="qt-client">
                <Input
                  id="qt-client"
                  list="qt-clients-list"
                  maxLength={160}
                  required
                  disabled={locked}
                  value={form.clientName}
                  onChange={(e) => handleClientChange(e.target.value)}
                />
                <datalist id="qt-clients-list">
                  {clients.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </Field>
              <Field label="Client email" htmlFor="qt-email">
                <Input
                  id="qt-email"
                  type="email"
                  maxLength={160}
                  disabled={locked}
                  value={form.clientEmail}
                  onChange={(e) => setForm((prev) => ({ ...prev, clientEmail: e.target.value }))}
                />
              </Field>
              <Field label="Client TIN" htmlFor="qt-tin">
                <Input
                  id="qt-tin"
                  maxLength={20}
                  disabled={locked}
                  value={form.clientTin}
                  onChange={(e) => setForm((prev) => ({ ...prev, clientTin: e.target.value }))}
                />
              </Field>
              <Field label="Client address" htmlFor="qt-address" className="sm:col-span-2 lg:col-span-1">
                <Textarea
                  id="qt-address"
                  rows={2}
                  maxLength={400}
                  disabled={locked}
                  value={form.clientAddress}
                  onChange={(e) => setForm((prev) => ({ ...prev, clientAddress: e.target.value }))}
                  className="min-h-10"
                />
              </Field>
              <Field label="Valid until" htmlFor="qt-valid">
                <Input
                  id="qt-valid"
                  type="date"
                  disabled={locked}
                  value={form.validUntil}
                  onChange={(e) => setForm((prev) => ({ ...prev, validUntil: e.target.value }))}
                />
              </Field>
              <Field label="Discount (%)" htmlFor="qt-discount">
                <Input
                  id="qt-discount"
                  inputMode="decimal"
                  disabled={locked}
                  value={form.discountRate}
                  onChange={(e) => setForm((prev) => ({ ...prev, discountRate: e.target.value }))}
                />
              </Field>
            </div>

            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={locked}
                checked={form.withholdingAgent}
                onChange={(e) => setForm((prev) => ({ ...prev, withholdingAgent: e.target.checked }))}
              />
              The client withholds tax
            </label>

            <div>
              <h3 className="mb-2 text-sm font-semibold">Lines</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-2 font-medium">Description</th>
                      <th className="w-28 px-2 py-2 text-right font-medium">Quantity</th>
                      <th className="w-36 px-2 py-2 text-right font-medium">Unit price (GHS)</th>
                      <th className="w-32 px-2 py-2 text-right font-medium">Amount</th>
                      {!locked && <th className="w-10 py-2" />}
                    </tr>
                  </thead>
                  <tbody>
                    {form.lines.map((line, i) => {
                      const amt = (Number(String(line.quantity || "0").replace(/,/g, "")) || 0) * (Number(String(line.unitPrice || "0").replace(/,/g, "")) || 0);
                      return (
                        <tr key={line.id || i} className="border-b border-border last:border-0">
                          <td className="py-2 pr-2">
                            <Input
                              disabled={locked}
                              maxLength={240}
                              placeholder="What is being quoted"
                              value={line.description}
                              onChange={(e) => updateLine(i, { description: e.target.value })}
                              className="h-9"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <Input
                              disabled={locked}
                              inputMode="decimal"
                              value={line.quantity}
                              onChange={(e) => updateLine(i, { quantity: e.target.value })}
                              className="h-9 text-right tabular-nums"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <Input
                              disabled={locked}
                              inputMode="decimal"
                              placeholder="0.00"
                              value={line.unitPrice}
                              onChange={(e) => updateLine(i, { unitPrice: e.target.value })}
                              className="h-9 text-right tabular-nums"
                            />
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-muted">
                            {money(amt)}
                          </td>
                          {!locked && (
                            <td className="py-2 text-right">
                              <Button variant="ghost" size="icon" aria-label="Remove line" onClick={() => removeLine(i)}>
                                <Trash2 className="h-4 w-4 text-muted" />
                              </Button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!locked && (
                <Button variant="secondary" size="sm" className="mt-2" onClick={addLine}>
                  <Plus className="h-4 w-4" aria-hidden /> Add a line
                </Button>
              )}
            </div>

            <Field label="Notes for the client" htmlFor="qt-notes">
              <Textarea
                id="qt-notes"
                rows={3}
                maxLength={1500}
                disabled={locked}
                value={form.notes}
                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Before tax</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">GHS {money(Number(current.totals.taxable || 0))}</div>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">NHIL, GETFund and VAT</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">GHS {money(Number(current.totals.totalTax || 0))}</div>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Total</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">GHS {money(Number(current.totals.gross || 0))}</div>
              </div>
            </div>

            {statusMsg && <p className="text-sm text-muted">{statusMsg}</p>}
          </CardBody>
        </Card>
      )}

      {/* Send / Make invoice / Delete confirmation dialog */}
      <Dialog
        open={Boolean(confirmDialog)}
        onOpenChange={(open) => {
          if (!open) setConfirmDialog(null);
        }}
        title={
          confirmDialog === "send"
            ? "Send the quote"
            : confirmDialog === "invoice"
              ? "Make the invoice"
              : "Delete this draft?"
        }
        description={
          confirmDialog === "send"
            ? "Send the quote? It takes its number now. Email the PDF to the client."
            : confirmDialog === "invoice"
              ? "Make a draft invoice with this quote's client, lines and discount? Check it and issue it from Invoices."
              : "A draft has no number, so nothing is lost."
        }
      >
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmDialog(null)}>
            Cancel
          </Button>
          <Button
            variant={confirmDialog === "delete" ? "danger" : "primary"}
            disabled={busy}
            onClick={() => void runConfirmedStep()}
          >
            {confirmDialog === "send" ? "Send" : confirmDialog === "invoice" ? "Make the invoice" : "Delete"}
          </Button>
        </div>
      </Dialog>

      {/* Accept / Decline dialog */}
      <Dialog
        open={Boolean(answerDialog)}
        onOpenChange={(open) => {
          if (!open) setAnswerDialog(null);
        }}
        title={answerDialog === "accept" ? "The client accepted" : "The client declined"}
      >
        <div className="grid gap-4">
          <Field label="Note (optional)" htmlFor="qt-answer-note">
            <Input
              id="qt-answer-note"
              maxLength={300}
              placeholder={answerDialog === "accept" ? "e.g. signed copy received" : "e.g. went with another supplier"}
              value={answerNote}
              onChange={(e) => setAnswerNote(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAnswerDialog(null)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void runAnswer()}>
              Save
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

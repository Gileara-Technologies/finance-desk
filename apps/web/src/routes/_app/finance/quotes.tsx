import { useCreateIntent } from "@/lib/intent";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import type { Quote, QuoteLine, QuoteStatus } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Download, ExternalLink, FileText, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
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
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizForm, setWizForm] = useState<QuoteFormState>({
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

  const buildPayloadFrom = (f: QuoteFormState) => ({
    client: {
      name: f.clientName.trim(),
      email: f.clientEmail.trim(),
      tin: f.clientTin.trim(),
      address: f.clientAddress.trim(),
      phone: "",
    },
    lines: f.lines
      .map((l, i) => ({
        id: l.id || `line-${String(i + 1).padStart(4, "0")}`,
        description: l.description.trim(),
        quantity: l.quantity.trim() || "1",
        unitPrice: l.unitPrice.trim(),
        unit: l.unit || "each",
      }))
      .filter((l) => l.description || l.unitPrice),
    discountRate: f.discountRate.trim() || "0",
    withholdingAgent: f.withholdingAgent,
    validUntil: f.validUntil,
    notes: f.notes.trim(),
  });

  const buildPayload = () => buildPayloadFrom(form);

  const openNewQuoteWizard = () => {
    const valid = new Date();
    valid.setDate(valid.getDate() + 30);
    setWizForm({
      clientName: "",
      clientEmail: "",
      clientTin: "",
      clientAddress: "",
      validUntil: valid.toISOString().slice(0, 10),
      discountRate: "0",
      withholdingAgent: false,
      notes: "",
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
    setWizardOpen(true);
  };
  useCreateIntent("/finance/quotes", Boolean(unitId), openNewQuoteWizard);

  const finishNewQuote = async () => {
    if (!unitId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const made = await api("POST /api/quotes", { body: {}, unit: unitId });
      const saved = await api("PUT /api/quotes/:id", {
        params: { id: made.id },
        body: buildPayloadFrom(wizForm),
        unit: unitId,
      });
      selectQuote(saved);
      await reloadList();
      setWizardOpen(false);
      toast("Draft quote created.");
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

  const columns = useMemo<DataGridColumn<(typeof quotes)[number]>[]>(
    () => [
      {
        key: "number",
        header: "Quote",
        minWidth: 120,
        sortable: true,
        sortValue: (r) => r.number || "Draft",
        render: (r) => <span className="font-mono text-xs font-medium text-text">{r.number || "Draft"}</span>,
      },
      {
        key: "client",
        header: "Client",
        minWidth: 180,
        sortable: true,
        sortValue: (r) => r.client || "",
        render: (r) => <span className="font-medium text-text">{r.client || "–"}</span>,
      },
      {
        key: "validUntil",
        header: "Valid until",
        minWidth: 120,
        sortable: true,
        sortValue: (r) => r.validUntil || "",
        render: (r) => <span className="whitespace-nowrap text-muted">{formatDay(r.validUntil) || "–"}</span>,
      },
      {
        key: "state",
        header: "State",
        minWidth: 110,
        sortable: true,
        sortValue: (r) => (r.expired ? "expired" : r.status),
        render: (r) => {
          const stateKey = r.expired ? "expired" : r.status;
          const stateText = r.expired ? "Expired" : STATE_LABEL[r.status];
          return <Badge tone={STATE_TONE[stateKey]}>{stateText}</Badge>;
        },
      },
      {
        key: "invoice",
        header: "Invoice",
        minWidth: 120,
        render: (r) => (
          <span className="whitespace-nowrap font-mono text-xs text-muted">
            {r.invoiceNumber || (r.status === "invoiced" ? "Draft invoice" : "–")}
          </span>
        ),
      },
      {
        key: "gross",
        header: "Amount",
        align: "right",
        minWidth: 130,
        sortable: true,
        sortValue: (r) => Number(r.gross || 0),
        render: (r) => <span className="whitespace-nowrap font-medium tabular-nums">GHS {money(Number(r.gross || 0))}</span>,
      },
    ],
    [],
  );

  const wizSubtotal = wizForm.lines.reduce(
    (sum, l) =>
      sum +
      (Number(String(l.quantity || "0").replace(/,/g, "")) || 0) *
        (Number(String(l.unitPrice || "0").replace(/,/g, "")) || 0),
    0,
  );
  const wizDiscountPct = Math.max(0, Math.min(99.99, Number(wizForm.discountRate || 0) || 0));
  const wizAfterDiscount = wizSubtotal * (1 - wizDiscountPct / 100);

  const wizardSteps: StepModalStep[] = [
    {
      id: "client",
      title: "Client & Validity",
      subtitle: "Choose a saved client or enter new client details and how long this quotation holds.",
      validate: () => (!wizForm.clientName.trim() ? "Enter the client's name." : null),
      content: (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Client" htmlFor="wiz-qt-client">
              <Input
                id="wiz-qt-client"
                list="wiz-qt-clients-list"
                maxLength={160}
                autoFocus
                value={wizForm.clientName}
                onChange={(e) => {
                  const name = e.target.value;
                  const match = clients.find((c) => c.name === name);
                  setWizForm((prev) =>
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
                }}
              />
              <datalist id="wiz-qt-clients-list">
                {clients.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Valid until" htmlFor="wiz-qt-valid">
              <Input
                id="wiz-qt-valid"
                type="date"
                value={wizForm.validUntil}
                onChange={(e) => setWizForm((prev) => ({ ...prev, validUntil: e.target.value }))}
              />
            </Field>
            <Field label="Client email" htmlFor="wiz-qt-email">
              <Input
                id="wiz-qt-email"
                type="email"
                maxLength={160}
                value={wizForm.clientEmail}
                onChange={(e) => setWizForm((prev) => ({ ...prev, clientEmail: e.target.value }))}
              />
            </Field>
            <Field label="Client TIN" htmlFor="wiz-qt-tin">
              <Input
                id="wiz-qt-tin"
                maxLength={20}
                value={wizForm.clientTin}
                onChange={(e) => setWizForm((prev) => ({ ...prev, clientTin: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Client address" htmlFor="wiz-qt-address">
            <Textarea
              id="wiz-qt-address"
              rows={2}
              maxLength={400}
              value={wizForm.clientAddress}
              onChange={(e) => setWizForm((prev) => ({ ...prev, clientAddress: e.target.value }))}
            />
          </Field>
        </div>
      ),
    },
    {
      id: "lines",
      title: "Line Items & Tax",
      subtitle: "Add what is being quoted, any discount, and whether the client withholds tax.",
      validate: () => {
        const hasLine = wizForm.lines.some((l) => l.description.trim() || l.unitPrice.trim());
        if (!hasLine) return "Add at least one line item with a description or unit price.";
        const disc = Number(wizForm.discountRate || 0);
        if (!Number.isFinite(disc) || disc < 0 || disc >= 100) return "Discount must be a percentage between 0 and 100.";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid gap-2">
            {wizForm.lines.map((line, i) => {
              const amt =
                (Number(String(line.quantity || "0").replace(/,/g, "")) || 0) *
                (Number(String(line.unitPrice || "0").replace(/,/g, "")) || 0);
              return (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_4.5rem_6.5rem_5.5rem_2.25rem] sm:items-center">
                  <Input
                    aria-label={`Line ${i + 1} description`}
                    maxLength={240}
                    placeholder="What is being quoted"
                    value={line.description}
                    onChange={(e) =>
                      setWizForm((prev) => ({
                        ...prev,
                        lines: prev.lines.map((l, idx) => (idx === i ? { ...l, description: e.target.value } : l)),
                      }))
                    }
                  />
                  <Input
                    aria-label="Quantity"
                    inputMode="decimal"
                    placeholder="Qty"
                    value={line.quantity}
                    onChange={(e) =>
                      setWizForm((prev) => ({
                        ...prev,
                        lines: prev.lines.map((l, idx) => (idx === i ? { ...l, quantity: e.target.value } : l)),
                      }))
                    }
                    className="text-right tabular-nums"
                  />
                  <Input
                    aria-label="Unit price (GHS)"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={line.unitPrice}
                    onChange={(e) =>
                      setWizForm((prev) => ({
                        ...prev,
                        lines: prev.lines.map((l, idx) => (idx === i ? { ...l, unitPrice: e.target.value } : l)),
                      }))
                    }
                    className="text-right tabular-nums"
                  />
                  <div className="text-right text-xs font-medium tabular-nums text-muted">GHS {money(amt)}</div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove line"
                    onClick={() =>
                      setWizForm((prev) => ({
                        ...prev,
                        lines: prev.lines.length > 1 ? prev.lines.filter((_, idx) => idx !== i) : [{ description: "", quantity: "1", unitPrice: "" }],
                      }))
                    }
                  >
                    <Trash2 className="h-4 w-4 text-muted" />
                  </Button>
                </div>
              );
            })}
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setWizForm((prev) => ({ ...prev, lines: [...prev.lines, { description: "", quantity: "1", unitPrice: "" }] }))}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add a line
              </Button>
            </div>
          </div>

          <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 sm:items-end">
            <Field label="Discount (%)" htmlFor="wiz-qt-discount">
              <Input
                id="wiz-qt-discount"
                inputMode="decimal"
                value={wizForm.discountRate}
                onChange={(e) => setWizForm((prev) => ({ ...prev, discountRate: e.target.value }))}
              />
            </Field>
            <label className="inline-flex h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={wizForm.withholdingAgent}
                onChange={(e) => setWizForm((prev) => ({ ...prev, withholdingAgent: e.target.checked }))}
              />
              The client withholds tax
            </label>
          </div>
        </div>
      ),
    },
    {
      id: "review",
      title: "Review and save",
      subtitle: "Add optional notes for the client and save your draft quote. Exact NHIL, GETFund and VAT are calculated on save.",
      content: (
        <div className="grid gap-4">
          <Field label="Notes for the client (optional)" htmlFor="wiz-qt-notes">
            <Textarea
              id="wiz-qt-notes"
              rows={3}
              maxLength={1500}
              value={wizForm.notes}
              onChange={(e) => setWizForm((prev) => ({ ...prev, notes: e.target.value }))}
            />
          </Field>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-border bg-surface-2/40 p-3.5 text-sm">
            <dt className="text-muted">Client</dt>
            <dd className="font-medium text-text">{wizForm.clientName}</dd>
            {wizForm.validUntil && (
              <>
                <dt className="text-muted">Valid until</dt>
                <dd>{formatDay(wizForm.validUntil)}</dd>
              </>
            )}
            <dt className="text-muted">Lines</dt>
            <dd>{wizForm.lines.filter((l) => l.description.trim() || l.unitPrice.trim()).length}</dd>
            {wizDiscountPct > 0 && (
              <>
                <dt className="text-muted">Discount</dt>
                <dd>{wizDiscountPct}%</dd>
              </>
            )}
            <dt className="text-muted">Before tax</dt>
            <dd className="font-semibold tabular-nums">GHS {money(wizAfterDiscount)}</dd>
          </dl>
        </div>
      ),
    },
  ];

  return (
    <PageShell>
      <PageHeader
        icon={<FileText />}
        title="Quotes"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!quotes.length}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
            </Button>
            {canEdit && (
              <Button size="sm" disabled={busy} onClick={openNewQuoteWizard}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> New quote
              </Button>
            )}
          </>
        }
        tabs={<SectionTabs label="Filter by state" items={STATUS_FILTERS} value={statusFilter} onChange={setStatusFilter} />}
      />

      <PageBody flush>
        <FilterBar>
          <Input
            type="search"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
            placeholder="Find a quote by client or number"
            aria-label="Find a quote"
            className="h-8 w-64 text-xs"
          />
        </FilterBar>

        {quotesQuery.error && <p className="border-b border-border px-5 py-3 text-sm text-danger md:px-6">{errText(quotesQuery.error)}</p>}

        {/* Quotes register — edge-to-edge DataGrid */}
        {quotesQuery.isLoading ? (
          <p className="border-b border-border px-5 py-6 text-sm text-muted md:px-6">Loading quotes…</p>
        ) : (
          <DataGrid
            id="finance-quotes"
            flush
            columns={columns}
            rows={filtered}
            rowKey={(r) => r.id}
            onRowOpen={(r) => void openQuote(r.id)}
            rowClassName={(r) => (current?.id === r.id ? "bg-surface-2/70" : "")}
            empty={
              <EmptyState
                compact
                icon={<FileText />}
                title={qText || statusFilter ? "No quote matches" : "No quotes yet"}
                description={qText || statusFilter ? "Try adjusting your search or state filter." : "Create a quote to send pricing to a client before invoicing."}
                action={
                  canEdit && !qText && !statusFilter ? (
                    <Button size="sm" disabled={busy} onClick={openNewQuoteWizard}>
                      <Plus className="h-3.5 w-3.5" aria-hidden /> New quote
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}

        {/* Quote editor — flat hairline section */}
        {current && (
          <FlatSection
            title={
              <span>
                {current.number ? `Quote ${current.number}` : "Draft quote"}
                {subtitleBits ? <span className="ml-2 font-normal text-muted">· {subtitleBits}</span> : null}
              </span>
            }
            action={
              <div className="cx-actions flex flex-wrap items-center gap-2">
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
                  <FileText className="h-3.5 w-3.5" aria-hidden /> PDF
                </Button>
                <Button size="sm" variant="ghost" aria-label="Close quote" onClick={() => setCurrent(null)}>
                  <X className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            }
          >
            <StatStrip cols={3}>
              <MetricTile label="Before tax" value={`GHS ${money(Number(current.totals.taxable || 0))}`} />
              <MetricTile label="NHIL, GETFund & VAT" value={`GHS ${money(Number(current.totals.totalTax || 0))}`} />
              <MetricTile label="Total" value={`GHS ${money(Number(current.totals.gross || 0))}`} tone="accent" />
            </StatStrip>

            <div className="grid gap-6 px-5 py-5 md:px-6">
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

              {statusMsg && <p className="text-sm text-muted">{statusMsg}</p>}
            </div>
          </FlatSection>
        )}

        {/* New quote 3-step StepModal */}
        <StepModal
          open={wizardOpen}
          onOpenChange={setWizardOpen}
          title="New quote"
          description="Build a client quotation in three quick steps."
          size="lg"
          steps={wizardSteps}
          onFinish={finishNewQuote}
          finishLabel="Save draft quote"
          loading={busy}
        />

        {/* Send / Make invoice / Delete confirmation dialog */}
        <Dialog
          open={Boolean(confirmDialog)}
          size="sm"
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
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDialog(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant={confirmDialog === "delete" ? "danger" : "primary"}
                loading={busy}
                onClick={() => void runConfirmedStep()}
              >
                {confirmDialog === "send" ? "Send" : confirmDialog === "invoice" ? "Make the invoice" : "Delete"}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {confirmDialog === "send"
              ? "Once sent, the quote is assigned a number and can be accepted, declined, or converted to an invoice."
              : confirmDialog === "invoice"
                ? "A linked draft invoice will be created using the current lines and totals."
                : "This draft quote will be permanently removed."}
          </p>
        </Dialog>

        {/* Accept / Decline dialog */}
        <Dialog
          open={Boolean(answerDialog)}
          size="sm"
          onOpenChange={(open) => {
            if (!open) setAnswerDialog(null);
          }}
          title={answerDialog === "accept" ? "The client accepted" : "The client declined"}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAnswerDialog(null)} disabled={busy}>
                Cancel
              </Button>
              <Button loading={busy} onClick={() => void runAnswer()}>
                Save
              </Button>
            </>
          }
        >
          <Field label="Note (optional)" htmlFor="qt-answer-note">
            <Input
              id="qt-answer-note"
              maxLength={300}
              autoFocus
              placeholder={answerDialog === "accept" ? "e.g. signed copy received" : "e.g. went with another supplier"}
              value={answerNote}
              onChange={(e) => setAnswerNote(e.target.value)}
            />
          </Field>
        </Dialog>
      </PageBody>
    </PageShell>
  );
}

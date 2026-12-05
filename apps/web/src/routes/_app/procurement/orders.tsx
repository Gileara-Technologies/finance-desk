import type { PurchaseOrder, PurchaseOrderLine, PurchaseOrderStatus } from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Download, ExternalLink, FileText, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { accraToday, call, money, type Settings, type Supplier } from "@/lib/expenses";
import { exportCsv, folderFor } from "@/lib/export";
import { desktop, saveBlob } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

type Search = { open?: string };

export const Route = createFileRoute("/_app/procurement/orders")({
  component: PurchaseOrdersPage,
  validateSearch: (s: Record<string, unknown>): Search => ({
    open: typeof s.open === "string" && s.open ? s.open : undefined,
  }),
});

const STATE_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  received: "Received",
  closed: "Closed",
  cancelled: "Cancelled",
};

const STATE_TONE: Record<PurchaseOrderStatus, "neutral" | "ok" | "warn" | "danger"> = {
  draft: "neutral",
  approved: "warn",
  received: "ok",
  closed: "neutral",
  cancelled: "danger",
};

const STATUS_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "All" },
  { id: "draft", label: "Draft" },
  { id: "approved", label: "Approved" },
  { id: "received", label: "Received" },
  { id: "closed", label: "Closed" },
  { id: "cancelled", label: "Cancelled" },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function formatDay(iso?: string | null) {
  if (!iso) return "";
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function dataBytes(url?: string) {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(url || ""));
  if (!m) return undefined;
  return Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
}

function blankOrder(email: string): PurchaseOrder {
  return {
    id: "",
    number: null,
    status: "draft",
    supplierId: "",
    supplier: null,
    lines: [],
    neededBy: "",
    deliverTo: "",
    notes: "",
    total: "0.00",
    requested: "0.00",
    paid: "0.00",
    requests: [],
    approvedBy: null,
    approvedAt: null,
    createdBy: email,
    createdAt: "",
    updatedAt: "",
  };
}

interface OrderFormState {
  supplierId: string;
  neededBy: string;
  deliverTo: string;
  notes: string;
  lines: PurchaseOrderLine[];
}

function formFromOrder(o: PurchaseOrder): OrderFormState {
  return {
    supplierId: o.supplierId || "",
    neededBy: o.neededBy || "",
    deliverTo: o.deliverTo || "",
    notes: o.notes || "",
    lines: o.lines.length ? o.lines.map((l) => ({ ...l })) : [{ description: "", qty: "1", unitPrice: "" }],
  };
}

function PurchaseOrdersPage() {
  const unit = useCurrentUnit();
  const me = useMe().data;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const unitId = unit?.id ?? "";
  const meEmail = (me?.email || "").toLowerCase();
  const canEdit = atLeast(unit, "staff");
  const canApproveRole = atLeast(unit, "approver");

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [current, setCurrent] = useState<PurchaseOrder | null>(null);
  const [form, setForm] = useState<OrderFormState>({
    supplierId: "",
    neededBy: "",
    deliverTo: "",
    notes: "",
    lines: [{ description: "", qty: "1", unitPrice: "" }],
  });
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  // Dialog states
  const [approveOpen, setApproveOpen] = useState(false);
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveDate, setReceiveDate] = useState(() => accraToday());
  const [receiveNote, setReceiveNote] = useState("");

  const ordersQuery = useQuery({
    queryKey: ["purchase-orders", unitId],
    queryFn: () => api("GET /api/purchase-orders", { unit: unitId }),
    enabled: Boolean(unitId),
  });

  const suppliersQuery = useQuery({
    queryKey: ["purchase-orders", unitId, "suppliers"],
    queryFn: () => call<{ suppliers: Supplier[] }>("GET", "/api/suppliers", undefined, unitId).then((d) => d.suppliers || []).catch(() => [] as Supplier[]),
    enabled: Boolean(unitId),
    staleTime: 5 * 60_000,
  });

  const settingsQuery = useQuery({
    queryKey: ["purchase-orders", unitId, "settings"],
    queryFn: () => call<Settings>("GET", "/api/settings", undefined, unitId).catch(() => ({}) as Settings),
    enabled: Boolean(unitId),
    staleTime: 5 * 60_000,
  });

  const orders = ordersQuery.data?.orders ?? [];
  const suppliers = suppliersQuery.data ?? [];

  const selectOrder = useCallback((o: PurchaseOrder) => {
    setCurrent(o);
    setForm(formFromOrder(o));
    setStatusMsg("");
  }, []);

  const openOrder = useCallback(
    async (id: string) => {
      if (!unitId) return;
      try {
        const fetched = await api("GET /api/purchase-orders/:id", { params: { id }, unit: unitId });
        selectOrder(fetched);
      } catch (e) {
        const msg = errText(e);
        setStatusMsg(msg);
        toast(msg, "warn");
      }
    },
    [selectOrder, unitId],
  );

  // Reset editor when switching units
  useEffect(() => {
    setCurrent(null);
    setStatusMsg("");
  }, [unitId]);

  // Open ?open=<id> when navigated from elsewhere
  useEffect(() => {
    if (!search.open || !unitId) return;
    const id = search.open;
    void navigate({ to: "/procurement/orders", search: {}, replace: true });
    void openOrder(id);
  }, [search.open, unitId, navigate, openOrder]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders.filter((x) => {
      if (statusFilter && x.status !== statusFilter) return false;
      if (!needle) return true;
      return (x.supplier?.name || "").toLowerCase().includes(needle) || (x.number || "").toLowerCase().includes(needle);
    });
  }, [orders, q, statusFilter]);

  const reloadList = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["purchase-orders", unitId] });
  }, [qc, unitId]);

  const buildPayload = () => ({
    supplierId: form.supplierId,
    neededBy: form.neededBy,
    deliverTo: form.deliverTo.trim(),
    notes: form.notes.trim(),
    lines: form.lines
      .map((l) => ({ description: l.description.trim(), qty: l.qty.trim() || "1", unitPrice: l.unitPrice.trim() }))
      .filter((l) => l.description || l.unitPrice),
  });

  const save = async (): Promise<PurchaseOrder | null> => {
    if (!current || !unitId) return null;
    setBusy(true);
    setStatusMsg("");
    try {
      const body = buildPayload();
      const saved = current.id
        ? await api("PUT /api/purchase-orders/:id", { params: { id: current.id }, body, unit: unitId })
        : await api("POST /api/purchase-orders", { body, unit: unitId });
      selectOrder(saved);
      await reloadList();
      setStatusMsg("Saved.");
      toast("Purchase order saved.");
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

  const runAction = async (action: "submit" | "close" | "cancel", label: string) => {
    if (!current || !unitId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      let target = current;
      if (target.status === "draft" && action !== "cancel") {
        const body = buildPayload();
        target = target.id
          ? await api("PUT /api/purchase-orders/:id", { params: { id: target.id }, body, unit: unitId })
          : await api("POST /api/purchase-orders", { body, unit: unitId });
      }
      if (!target.id) return;
      const done = await api("POST /api/purchase-orders/:id/:action", {
        params: { id: target.id, action },
        body: {},
        unit: unitId,
      });
      selectOrder(done);
      await reloadList();
      const msg = action === "submit" ? "Sent to the approvers." : `${label}: done.`;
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

  const startApprove = async () => {
    if (!current || !unitId) return;
    if (current.status === "draft") {
      const saved = await save();
      if (!saved) return;
    }
    setApproveOpen(true);
  };

  const confirmApprove = async () => {
    if (!current?.id || !unitId) return;
    if (!sig.dataUrl) {
      toast("Sign in the box to approve the order.", "warn");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const saved = await api("POST /api/purchase-orders/:id/:action", {
        params: { id: current.id, action: "approve" },
        body: { signature: sig.dataUrl },
        unit: unitId,
      });
      await rememberSignature(qc, sig.dataUrl, sig.keep);
      const fresh = await api("GET /api/purchase-orders/:id", { params: { id: saved.id }, unit: unitId });
      selectOrder(fresh);
      await reloadList();
      setApproveOpen(false);
      const msg = `Approved as ${fresh.number}. Place the order with the supplier.`;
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

  const confirmReceive = async () => {
    if (!current?.id || !unitId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const done = await api("POST /api/purchase-orders/:id/:action", {
        params: { id: current.id, action: "receive" },
        body: { date: receiveDate, note: receiveNote.trim() },
        unit: unitId,
      });
      selectOrder(done);
      await reloadList();
      setReceiveOpen(false);
      setReceiveNote("");
      setStatusMsg("Marked received.");
      toast("Purchase order marked received.");
    } catch (e) {
      const msg = errText(e);
      setStatusMsg(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const raiseRequest = async () => {
    if (!current?.id || !unitId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const done = await api("POST /api/purchase-orders/:id/request", { params: { id: current.id }, unit: unitId });
      selectOrder(done.order);
      await reloadList();
      const msg = "A draft payment request is made from this order. Open Expenditure to check it, attach the supplier's invoice and submit it.";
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
    if (!current?.id || !unitId) return;
    setBusy(true);
    try {
      const o = await api("GET /api/purchase-orders/:id", { params: { id: current.id }, unit: unitId });
      const s = settingsQuery.data as Record<string, string | undefined> | undefined;
      const company = {
        legalName: s?.legalName || unit?.legalName || unit?.name || "Centra",
        tin: s?.tin || s?.companyTin,
        address: s?.address || s?.companyAddress,
        phone: s?.phone || s?.companyPhone,
        email: s?.email || s?.companyEmail,
      };
      const bytes = await renderDocPdf({
        company,
        title: "Purchase order",
        subtitle: o.number || "Draft",
        facts: [
          ["Order", o.number || "Draft"],
          ["Approved", formatDay(o.approvedAt)],
          ["Supplier", o.supplier?.name || ""],
          ["Supplier TIN", o.supplier?.tin || "-"],
          ["Needed by", formatDay(o.neededBy) || "-"],
          ["Deliver to", o.deliverTo || "-"],
        ],
        tables: [
          {
            headers: ["Description", "Quantity", "Unit price", "Amount"],
            align: ["l", "r", "r", "r"],
            widths: [4, 1, 1.4, 1.4],
            rows: o.lines.map((l) => [l.description, l.qty, money(Number(l.unitPrice || 0)), money(Number(l.qty || 0) * Number(l.unitPrice || 0))]),
            footer: [["Total", "", "", `GHS ${money(Number(o.total || 0))}`]],
          },
        ],
        notes: [o.notes, o.number ? `Please quote ${o.number} on your invoice and delivery note.` : ""].filter(Boolean),
        signatures: [
          { label: "Prepared by", name: o.createdBy, date: formatDay(o.createdAt) },
          { label: "Approved by", name: o.approvedByName || o.approvedBy || "", date: formatDay(o.approvedAt), image: dataBytes(o.approvalSignature) },
          { label: "Received for the supplier" },
        ],
      });
      const name = `${o.number || "Purchase-order"}.pdf`;
      const where = await saveBlob(new Blob([bytes as BlobPart], { type: "application/pdf" }), name, folderFor(unit, "Orders"));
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
        "Purchase-orders",
        ["Order", "Supplier", "Needed by", "State", "Ordered (GHS)", "Asked (GHS)", "Paid (GHS)"],
        orders.map((r) => [r.number || "Draft", r.supplier?.name || "", r.neededBy, STATE_LABEL[r.status], Number(r.total), Number(r.requested), Number(r.paid)]),
        { unit },
      );
      toast(msg);
    } catch (e) {
      toast(errText(e), "warn");
    }
  };

  const locked = current ? current.status !== "draft" : true;
  const draftTotal = useMemo(
    () =>
      form.lines.reduce((sum, l) => {
        const qty = Number(String(l.qty || "0").replace(/,/g, ""));
        const price = Number(String(l.unitPrice || "0").replace(/,/g, ""));
        return sum + (Number.isFinite(qty) && Number.isFinite(price) ? qty * price : 0);
      }, 0),
    [form.lines],
  );

  const updateLine = (idx: number, patch: Partial<PurchaseOrderLine>) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    }));
  };

  const removeLine = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.length > 1 ? prev.lines.filter((_, i) => i !== idx) : [{ description: "", qty: "1", unitPrice: "" }],
    }));
  };

  const addLine = () => {
    setForm((prev) => ({ ...prev, lines: [...prev.lines, { description: "", qty: "1", unitPrice: "" }] }));
  };

  const subtitleBits = useMemo(() => {
    if (!current) return "";
    const bits = [STATE_LABEL[current.status]];
    if (current.approvedBy) bits.push(`approved by ${current.approvedBy} on ${formatDay(current.approvedAt)}`);
    if (current.receivedOn) bits.push(`received ${formatDay(current.receivedOn)}${current.receivedNote ? ` (${current.receivedNote})` : ""}`);
    return bits.join(" · ");
  }, [current]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Payables</p>
          <h1 className="text-2xl font-semibold">Purchase orders</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            What is ordered from a supplier, approved before it is placed. Someone other than the person who drafts it approves it. When it arrives, mark it received and raise the payment request from it: the order, the request and the payment stay linked.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!orders.length}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
          {canEdit && (
            <Button
              size="sm"
              onClick={() => selectOrder(blankOrder(me?.email || ""))}
            >
              <Plus className="h-4 w-4" aria-hidden /> New order
            </Button>
          )}
        </div>
      </div>

      {/* Orders list */}
      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find an order by supplier or number"
            aria-label="Find an order"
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
          {ordersQuery.isLoading && <p className="p-5 text-sm text-muted">Loading…</p>}
          {ordersQuery.error && <p className="p-5 text-sm text-danger">{errText(ordersQuery.error)}</p>}
          {!ordersQuery.isLoading && !ordersQuery.error && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-5 py-2.5 font-medium">Order</th>
                    <th className="px-3 py-2.5 font-medium">Supplier</th>
                    <th className="px-3 py-2.5 font-medium">Needed by</th>
                    <th className="px-3 py-2.5 font-medium">State</th>
                    <th className="px-3 py-2.5 text-right font-medium">Ordered</th>
                    <th className="px-5 py-2.5 text-right font-medium">Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => void openOrder(r.id)}
                      className={cn(
                        "cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-2",
                        current?.id === r.id && "bg-surface-2",
                      )}
                    >
                      <td className="whitespace-nowrap px-5 py-2.5 font-medium">{r.number || "Draft"}</td>
                      <td className="px-3 py-2.5">{r.supplier?.name || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-muted">{formatDay(r.neededBy) || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={STATE_TONE[r.status]}>{STATE_LABEL[r.status]}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">GHS {money(Number(r.total || 0))}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">GHS {money(Number(r.paid || 0))}</td>
                    </tr>
                  ))}
                  {!filtered.length && (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-center text-muted">
                        {q || statusFilter ? "No order matches that." : "No purchase orders yet. Press New order."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Order editor */}
      {current && (
        <Card className="mt-6">
          <CardHeader className="flex-wrap gap-3">
            <div>
              <h2 className="text-lg font-semibold">{current.number ? `Purchase order ${current.number}` : "Draft purchase order"}</h2>
              <p className="text-xs text-muted">{subtitleBits}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {current.status === "draft" && canEdit && (
                <>
                  <Button size="sm" disabled={busy} onClick={() => void save()}>
                    Save
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runAction("submit", "Send for approval")}>
                    Send for approval
                  </Button>
                  {canApproveRole && current.createdBy.toLowerCase() !== meEmail && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void startApprove()}>
                      Approve
                    </Button>
                  )}
                  {current.id && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("cancel", "Cancel the order")}>
                      Cancel order
                    </Button>
                  )}
                </>
              )}
              {current.status === "approved" && canEdit && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setReceiveDate(accraToday());
                      setReceiveNote("");
                      setReceiveOpen(true);
                    }}
                  >
                    Received
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("cancel", "Cancel the order")}>
                    Cancel order
                  </Button>
                </>
              )}
              {(current.status === "approved" || current.status === "received") && canEdit && (
                <>
                  <Button size="sm" disabled={busy} onClick={() => void raiseRequest()}>
                    Raise payment request
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runAction("close", "Close the order")}>
                    Close
                  </Button>
                </>
              )}
              {current.number && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void downloadPdf()}>
                  <FileText className="h-4 w-4" aria-hidden /> PDF
                </Button>
              )}
            </div>
          </CardHeader>
          <CardBody className="grid gap-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Supplier" htmlFor="po-supplier">
                <Select
                  id="po-supplier"
                  disabled={locked}
                  value={form.supplierId}
                  onChange={(e) => setForm((prev) => ({ ...prev, supplierId: e.target.value }))}
                >
                  <option value="">Choose a supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Needed by" htmlFor="po-needed">
                <Input
                  id="po-needed"
                  type="date"
                  disabled={locked}
                  value={form.neededBy}
                  onChange={(e) => setForm((prev) => ({ ...prev, neededBy: e.target.value }))}
                />
              </Field>
              <Field label="Deliver to" htmlFor="po-deliver">
                <Input
                  id="po-deliver"
                  disabled={locked}
                  maxLength={200}
                  placeholder="e.g. Head office, Ring Road"
                  value={form.deliverTo}
                  onChange={(e) => setForm((prev) => ({ ...prev, deliverTo: e.target.value }))}
                />
              </Field>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold">What is ordered</h3>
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
                      const amt = (Number(String(line.qty || "0").replace(/,/g, "")) || 0) * (Number(String(line.unitPrice || "0").replace(/,/g, "")) || 0);
                      return (
                        <tr key={i} className="border-b border-border last:border-0">
                          <td className="py-2 pr-2">
                            <Input
                              disabled={locked}
                              maxLength={240}
                              placeholder="What is ordered"
                              value={line.description}
                              onChange={(e) => updateLine(i, { description: e.target.value })}
                              className="h-9"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <Input
                              disabled={locked}
                              maxLength={12}
                              inputMode="decimal"
                              value={line.qty}
                              onChange={(e) => updateLine(i, { qty: e.target.value })}
                              className="h-9 text-right tabular-nums"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <Input
                              disabled={locked}
                              maxLength={16}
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
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Remove line"
                                onClick={() => removeLine(i)}
                              >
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

            <Field label="Notes for the supplier" htmlFor="po-notes">
              <Textarea
                id="po-notes"
                rows={3}
                maxLength={1000}
                disabled={locked}
                value={form.notes}
                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Ordered</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  GHS {money(current.status === "draft" ? draftTotal : Number(current.total || 0))}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Asked for in requests</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">GHS {money(Number(current.requested || 0))}</div>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted">Paid</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">GHS {money(Number(current.paid || 0))}</div>
              </div>
            </div>

            {current.requests.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Payment requests from this order</h3>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="px-4 py-2 font-medium">Request</th>
                        <th className="px-3 py-2 font-medium">State</th>
                        <th className="px-3 py-2 text-right font-medium">Asked</th>
                        <th className="px-3 py-2 text-right font-medium">Paid</th>
                        <th className="px-4 py-2 text-right font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {current.requests.map((r) => (
                        <tr key={r.id} className="border-b border-border last:border-0">
                          <td className="px-4 py-2 font-medium">{r.number || "Draft"}</td>
                          <td className="px-3 py-2 capitalize text-muted">{r.status}</td>
                          <td className="px-3 py-2 text-right tabular-nums">GHS {money(Number(r.requested || 0))}</td>
                          <td className="px-3 py-2 text-right tabular-nums">GHS {money(Number(r.paid || 0))}</td>
                          <td className="px-4 py-2 text-right">
                            <Link
                              to="/finance/expenditure"
                              search={{ open: r.id }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                            >
                              Open <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {statusMsg && <p className="text-sm text-muted">{statusMsg}</p>}
          </CardBody>
        </Card>
      )}

      {/* Approve & sign dialog */}
      <Dialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="Approve this purchase order?"
        description={
          current
            ? `GHS ${money(Number(current.total || 0))} to ${current.supplier?.name || "the supplier"}. It takes its number now, and your signature is printed on the order.`
            : ""
        }
      >
        <div className="grid gap-4">
          <SignatureField onChange={setSig} label="Your signature" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setApproveOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void confirmApprove()}>
              Approve and sign
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Mark received dialog */}
      <Dialog open={receiveOpen} onOpenChange={setReceiveOpen} title="Mark the order received">
        <div className="grid gap-4">
          <Field label="Date received" htmlFor="po-rec-date">
            <Input id="po-rec-date" type="date" value={receiveDate} onChange={(e) => setReceiveDate(e.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="po-rec-note">
            <Input
              id="po-rec-note"
              maxLength={300}
              placeholder="e.g. all delivered, delivery note 113"
              value={receiveNote}
              onChange={(e) => setReceiveNote(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReceiveOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void confirmReceive()}>
              Received
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

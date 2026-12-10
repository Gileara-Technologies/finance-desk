import { SectionTabs } from "@/components/ui/section-tabs";
import {
  PROC_RECEIPT_KIND_LABEL,
  PROC_RECEIPT_STATUS_LABEL,
  type ProcReceipt,
  type ProcReceiptInput,
  type ProcReceiptKind,
  type ProcReceiptList,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type PurchaseOrderStatus,
  type SupplierRating,
  type SupplierRatingInput,
  type ThreeWayMatchResult,
} from "@finance-desk/contracts";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CheckCircle2, ClipboardCheck, Download, ExternalLink, FileText, Plus, ShieldAlert, Star, Trash2, XCircle } from "lucide-react";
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
const pesewas = (p?: number | null) => `GHS ${money((Number(p) || 0) / 100)}`;

interface ReceiptDraftLine {
  poLineIndex: number;
  description: string;
  qtyOrdered: number;
  alreadyReceived: number;
  unitPricePesewas: number;
  qtyReceived: string;
  qtyRejected: string;
  rejectReason: string;
}

function parseQty(raw: string): number {
  const n = Number(String(raw || "0").replace(/,/g, "").trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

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
  const [receiptKind, setReceiptKind] = useState<ProcReceiptKind>("goods");
  const [receiveDate, setReceiveDate] = useState(() => accraToday());
  const [deliveryNoteNo, setDeliveryNoteNo] = useState("");
  const [receiveNote, setReceiveNote] = useState("");
  const [receiptLines, setReceiptLines] = useState<ReceiptDraftLine[]>([]);
  const [receiptError, setReceiptError] = useState("");

  // Rating dialog state
  const [rateOpen, setRateOpen] = useState(false);
  const [rateReceiptId, setRateReceiptId] = useState<string>("");
  const [rateQuality, setRateQuality] = useState(5);
  const [rateTimeliness, setRateTimeliness] = useState(5);
  const [rateService, setRateService] = useState(5);
  const [rateComment, setRateComment] = useState("");
  const [rateError, setRateError] = useState("");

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

  const savedNonDraft = Boolean(unitId && current?.id && current.status !== "draft");
  const currentId = current?.id ?? "";

  const receiptsQuery = useQuery({
    queryKey: ["proc", "po-receipts", unitId, currentId],
    queryFn: () => call<ProcReceiptList>("GET", `/api/procurement/orders/${encodeURIComponent(currentId)}/receipts`, undefined, unitId),
    enabled: savedNonDraft,
  });

  const matchQuery = useQuery({
    queryKey: ["proc", "po-match", unitId, currentId],
    queryFn: () => call<ThreeWayMatchResult>("GET", `/api/procurement/orders/${encodeURIComponent(currentId)}/three-way-match`, undefined, unitId),
    enabled: savedNonDraft,
  });

  const ratingsQuery = useQuery({
    queryKey: ["proc", "po-ratings", unitId, currentId],
    queryFn: async () => {
      const res = await call<{ ratings?: SupplierRating[] } | SupplierRating[]>("GET", `/api/procurement/orders/${encodeURIComponent(currentId)}/ratings`, undefined, unitId);
      return Array.isArray(res) ? res : (res.ratings ?? []);
    },
    enabled: savedNonDraft,
  });

  const receipts = receiptsQuery.data?.receipts ?? [];
  const postedReceipts = useMemo(() => receipts.filter((r) => r.status === "posted"), [receipts]);
  const match = matchQuery.data ?? null;
  const ratings = ratingsQuery.data ?? [];
  const myRating = useMemo(
    () => (meEmail ? ratings.find((r) => r.ratedBy.toLowerCase() === meEmail) ?? null : null),
    [ratings, meEmail],
  );
  const isPoCreator = Boolean(current?.createdBy && meEmail && current.createdBy.toLowerCase() === meEmail);

  const receivedByLine = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of postedReceipts) {
      for (const l of r.lines) {
        map.set(l.poLineIndex, (map.get(l.poLineIndex) ?? 0) + Number(l.qtyReceived || 0));
      }
    }
    return map;
  }, [postedReceipts]);

  const reloadStep2 = useCallback(async () => {
    if (!currentId) return;
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["proc", "po-receipts", unitId, currentId] }),
      qc.invalidateQueries({ queryKey: ["proc", "po-match", unitId, currentId] }),
      qc.invalidateQueries({ queryKey: ["proc", "po-ratings", unitId, currentId] }),
    ]);
  }, [qc, unitId, currentId]);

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

  const openReceiptModal = () => {
    if (!current) return;
    setReceiptKind("goods");
    setReceiveDate(accraToday());
    setDeliveryNoteNo("");
    setReceiveNote("");
    setReceiptError("");
    setReceiptLines(
      current.lines.map((l, idx) => {
        const qtyOrdered = parseQty(l.qty || "1");
        const already = receivedByLine.get(idx) ?? 0;
        const remaining = Math.max(0, Math.round((qtyOrdered - already) * 1000) / 1000);
        const unitPricePesewas = Math.round(parseQty(l.unitPrice || "0") * 100);
        return {
          poLineIndex: idx,
          description: l.description,
          qtyOrdered,
          alreadyReceived: already,
          unitPricePesewas,
          qtyReceived: String(remaining),
          qtyRejected: "0",
          rejectReason: "",
        };
      }),
    );
    setReceiveOpen(true);
  };

  const updateReceiptLine = (idx: number, patch: Partial<ReceiptDraftLine>) => {
    setReceiptLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const confirmReceive = async () => {
    if (!current?.id || !unitId) return;
    if (isPoCreator) {
      setReceiptError("Segregation of duties: the person who raised this order cannot confirm receipt. Ask the requester or another staff member to record it.");
      return;
    }
    const prepared = receiptLines
      .map((l) => ({
        poLineIndex: l.poLineIndex,
        description: l.description,
        qtyOrdered: l.qtyOrdered,
        qtyReceived: parseQty(l.qtyReceived),
        qtyRejected: parseQty(l.qtyRejected),
        unitPricePesewas: l.unitPricePesewas,
        rejectReason: l.rejectReason.trim(),
      }))
      .filter((l) => l.qtyReceived > 0 || l.qtyRejected > 0);

    if (prepared.length === 0) {
      setReceiptError("Enter a received or rejected quantity on at least one order line.");
      return;
    }
    const missingReason = prepared.find((l) => l.qtyRejected > 0 && !l.rejectReason);
    if (missingReason) {
      setReceiptError(`Say why items were rejected on "${missingReason.description || `line ${missingReason.poLineIndex + 1}`}".`);
      return;
    }

    setBusy(true);
    setReceiptError("");
    setStatusMsg("");
    try {
      const payload: ProcReceiptInput = {
        kind: receiptKind,
        receivedOn: receiveDate || accraToday(),
        deliveryNoteNo: deliveryNoteNo.trim(),
        notes: receiveNote.trim(),
        lines: prepared,
      };
      await call<ProcReceipt>("POST", `/api/procurement/orders/${encodeURIComponent(current.id)}/receipts`, payload, unitId);
      const fresh = await api("GET /api/purchase-orders/:id", { params: { id: current.id }, unit: unitId });
      selectOrder(fresh);
      await Promise.all([reloadList(), reloadStep2()]);
      setReceiveOpen(false);
      setReceiveNote("");
      setDeliveryNoteNo("");
      const msg = receiptKind === "service" ? "Service completion certificate recorded." : "Goods receipt recorded.";
      setStatusMsg(msg);
      toast(msg);
    } catch (e) {
      const msg = errText(e);
      setReceiptError(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  const voidReceipt = async (receiptId: string) => {
    if (!current?.id || !unitId) return;
    if (!window.confirm("Void this receipt? Three-way match will recalculate without it.")) return;
    setBusy(true);
    setStatusMsg("");
    try {
      await call("POST", `/api/procurement/receipts/${encodeURIComponent(receiptId)}/void`, {}, unitId);
      const fresh = await api("GET /api/purchase-orders/:id", { params: { id: current.id }, unit: unitId });
      selectOrder(fresh);
      await Promise.all([reloadList(), reloadStep2()]);
      const msg = "Receipt voided.";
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

  const openRateModal = () => {
    setRateReceiptId(postedReceipts[0]?.id ?? "");
    setRateQuality(5);
    setRateTimeliness(5);
    setRateService(5);
    setRateComment("");
    setRateError("");
    setRateOpen(true);
  };

  const confirmRate = async () => {
    if (!current?.id || !unitId) return;
    setBusy(true);
    setRateError("");
    try {
      const payload: SupplierRatingInput = {
        receiptId: rateReceiptId || null,
        quality: rateQuality,
        timeliness: rateTimeliness,
        service: rateService,
        comment: rateComment.trim(),
      };
      await call<SupplierRating>("POST", `/api/procurement/orders/${encodeURIComponent(current.id)}/ratings`, payload, unitId);
      await Promise.all([reloadStep2(), qc.invalidateQueries({ queryKey: ["proc"] })]);
      setRateOpen(false);
      const msg = "Supplier rating saved.";
      setStatusMsg(msg);
      toast(msg);
    } catch (e) {
      const msg = errText(e);
      setRateError(msg);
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
        <div className="cx-actions cx-panel flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void handleExport()} disabled={!orders.length}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </Button>
          {canEdit && (
            <Button
              size="sm"
              variant={current ? "secondary" : "primary"}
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
          <SectionTabs label="Filter by state" items={STATUS_FILTERS} value={statusFilter} onChange={setStatusFilter} />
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
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{current.number ? `Purchase order ${current.number}` : "Draft purchase order"}</h2>
                {savedNonDraft && match && (
                  <Badge tone={match.matched ? "ok" : "danger"}>
                    {match.matched ? "3-way matched" : "3-way match blocked"}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted">{subtitleBits}</p>
            </div>
            <div className="cx-actions flex flex-wrap items-center gap-2">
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
              {(current.status === "approved" || current.status === "received") && canEdit && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || isPoCreator}
                    title={isPoCreator ? "Segregation of duties: the person who raised this order cannot confirm receipt." : undefined}
                    onClick={openReceiptModal}
                  >
                    <ClipboardCheck className="h-4 w-4" aria-hidden /> Record receipt
                  </Button>
                  {postedReceipts.length > 0 && current.supplierId && !myRating && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={openRateModal}>
                      <Star className="h-4 w-4" aria-hidden /> Rate supplier
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runAction("close", "Close the order")}>
                    Close
                  </Button>
                  {current.status === "approved" && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction("cancel", "Cancel the order")}>
                      Cancel order
                    </Button>
                  )}
                  <Button size="sm" disabled={busy} onClick={() => void raiseRequest()}>
                    Raise payment request
                  </Button>
                </>
              )}
              {current.status === "closed" && postedReceipts.length > 0 && current.supplierId && !myRating && canEdit && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={openRateModal}>
                  <Star className="h-4 w-4" aria-hidden /> Rate supplier
                </Button>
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

            {/* Three-Way Match breakdown panel */}
            {savedNonDraft && (
              <div className="rounded-lg border border-border bg-surface-2/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Three-way match</h3>
                  {matchQuery.isLoading ? (
                    <span className="text-xs text-muted">Checking…</span>
                  ) : match ? (
                    <Badge tone={match.matched ? "ok" : "danger"} className="gap-1">
                      {match.matched ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <XCircle className="h-3.5 w-3.5" aria-hidden />}
                      {match.matched ? "Matched within tolerance" : "Payment blocked"}
                    </Badge>
                  ) : null}
                </div>
                {matchQuery.error && <p className="mt-2 text-xs text-danger">{errText(matchQuery.error)}</p>}
                {match && (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-md border border-border bg-surface p-2.5">
                        <div className="text-xs text-muted">PO total</div>
                        <div className="mt-0.5 text-sm font-semibold tabular-nums">{pesewas(match.poTotal)}</div>
                      </div>
                      <div className="rounded-md border border-border bg-surface p-2.5">
                        <div className="text-xs text-muted">Received total</div>
                        <div className="mt-0.5 text-sm font-semibold tabular-nums">{pesewas(match.receivedTotal)}</div>
                      </div>
                      <div className="rounded-md border border-border bg-surface p-2.5">
                        <div className="text-xs text-muted">Invoice / payment</div>
                        <div className="mt-0.5 text-sm font-semibold tabular-nums">{pesewas(match.invoiceTotal)}</div>
                      </div>
                      <div className="rounded-md border border-border bg-surface p-2.5">
                        <div className="text-xs text-muted">Variance / tolerance</div>
                        <div className="mt-0.5 text-sm font-semibold tabular-nums">
                          {pesewas(match.variancePesewas)}
                        </div>
                        <div className="text-xs text-muted tabular-nums">Limit ±{pesewas(match.tolerancePesewas)}</div>
                      </div>
                    </div>
                    {match.reason && (
                      <p className={cn("mt-2.5 text-xs", match.matched ? "text-muted" : "text-danger")}>
                        {match.reason}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Receipts & Service Completion Certificates */}
            {savedNonDraft && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">Receipts &amp; completion certificates</h3>
                    {receiptsQuery.data && (
                      <p className="text-xs text-muted tabular-nums">
                        Received {pesewas(receiptsQuery.data.receivedTotalPesewas)} of {pesewas(receiptsQuery.data.poTotalPesewas)}
                      </p>
                    )}
                  </div>
                  {(current.status === "approved" || current.status === "received") && canEdit && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || isPoCreator}
                      onClick={openReceiptModal}
                    >
                      <ClipboardCheck className="h-4 w-4" aria-hidden /> Record receipt
                    </Button>
                  )}
                </div>

                {isPoCreator && (current.status === "approved" || current.status === "received") && (
                  <p className="mb-3 flex items-start gap-2 rounded-md border border-warn/40 bg-warn-bg p-3 text-xs text-warn">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    Segregation of duties: you raised this purchase order, so another staff member or the requester must confirm receipt.
                  </p>
                )}

                {receiptsQuery.isLoading && <p className="text-sm text-muted">Loading receipts…</p>}
                {receiptsQuery.error && <p className="text-sm text-danger">{errText(receiptsQuery.error)}</p>}
                {!receiptsQuery.isLoading && !receiptsQuery.error && receipts.length === 0 && (
                  <p className="rounded-lg border border-border bg-surface-2/40 px-4 py-3 text-sm text-muted">
                    No goods receipt or service completion certificate recorded yet.
                  </p>
                )}
                {receipts.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="px-4 py-2 font-medium">Receipt</th>
                          <th className="px-3 py-2 font-medium">Type</th>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th className="px-3 py-2 font-medium">Ref / delivery note</th>
                          <th className="px-3 py-2 font-medium">Received by</th>
                          <th className="px-3 py-2 text-right font-medium">Amount</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-4 py-2 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receipts.map((r) => (
                          <tr key={r.id} className="border-b border-border last:border-0">
                            <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-medium">{r.receiptNo}</td>
                            <td className="px-3 py-2">{PROC_RECEIPT_KIND_LABEL[r.kind]}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDay(r.receivedOn)}</td>
                            <td className="px-3 py-2 text-muted">{r.deliveryNoteNo || "—"}</td>
                            <td className="px-3 py-2 text-muted">{r.receivedByName || r.receivedBy}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">GHS {money(Number(r.total || 0))}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <Badge tone={r.status === "posted" ? "ok" : "neutral"}>{PROC_RECEIPT_STATUS_LABEL[r.status]}</Badge>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2 text-right">
                              {r.status === "posted" && canEdit ? (
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void voidReceipt(r.id)}>
                                  Void
                                </Button>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Supplier ratings */}
            {savedNonDraft && (postedReceipts.length > 0 || ratings.length > 0) && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Supplier performance rating</h3>
                  {postedReceipts.length > 0 && current.supplierId && !myRating && canEdit && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={openRateModal}>
                      <Star className="h-4 w-4" aria-hidden /> Rate supplier
                    </Button>
                  )}
                  {myRating && <Badge tone="ok">Rated by you ({myRating.average.toFixed(1)}/5)</Badge>}
                </div>
                {ratings.length === 0 ? (
                  <p className="rounded-lg border border-border bg-surface-2/40 px-4 py-3 text-sm text-muted">
                    No supplier rating recorded for this order yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted">
                          <th className="px-4 py-2 font-medium">Rated by</th>
                          <th className="px-3 py-2 text-right font-medium">Quality</th>
                          <th className="px-3 py-2 text-right font-medium">Timeliness</th>
                          <th className="px-3 py-2 text-right font-medium">Service</th>
                          <th className="px-3 py-2 text-right font-medium">Average</th>
                          <th className="px-4 py-2 font-medium">Comment</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ratings.map((rt) => (
                          <tr key={rt.id} className="border-b border-border last:border-0">
                            <td className="px-4 py-2">
                              <span className="font-medium">{rt.ratedByName || rt.ratedBy}</span>
                              <span className="ml-2 text-xs text-muted">{formatDay(rt.createdAt)}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rt.quality}/5</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rt.timeliness}/5</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rt.service}/5</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{rt.average.toFixed(1)}/5</td>
                            <td className="px-4 py-2 text-muted">{rt.comment || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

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
          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setApproveOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void confirmApprove()}>
              Approve and sign
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Record Receipt / Service Completion Certificate dialog */}
      <Dialog
        open={receiveOpen}
        onOpenChange={setReceiveOpen}
        title={receiptKind === "service" ? "Record service completion certificate" : "Record goods receipt"}
        description={
          current
            ? `${current.number || "Order"} · ${current.supplier?.name || "Supplier"}. Partial deliveries and rejected items can be recorded per line.`
            : undefined
        }
      >
        <div className="grid gap-4">
          {isPoCreator && (
            <p className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-bg p-3 text-sm text-danger">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Segregation of duties: the person who raised this purchase order cannot confirm receipt. Ask the requester or another staff member to record it.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Certificate type" htmlFor="po-rec-kind">
              <Select
                id="po-rec-kind"
                value={receiptKind}
                onChange={(e) => setReceiptKind(e.target.value as ProcReceiptKind)}
              >
                <option value="goods">{PROC_RECEIPT_KIND_LABEL.goods}</option>
                <option value="service">{PROC_RECEIPT_KIND_LABEL.service}</option>
              </Select>
            </Field>
            <Field label={receiptKind === "service" ? "Completion date" : "Date received"} htmlFor="po-rec-date">
              <Input id="po-rec-date" type="date" value={receiveDate} onChange={(e) => setReceiveDate(e.target.value)} />
            </Field>
          </div>

          <Field
            label={receiptKind === "service" ? "Completion reference / milestone" : "Delivery note number"}
            htmlFor="po-rec-ref"
          >
            <Input
              id="po-rec-ref"
              maxLength={120}
              placeholder={receiptKind === "service" ? "e.g. Milestone 2 / Q4 maintenance sign-off" : "e.g. DN-2026-113"}
              value={deliveryNoteNo}
              onChange={(e) => setDeliveryNoteNo(e.target.value)}
            />
          </Field>

          <div className="grid gap-3">
            <div className="text-xs font-medium uppercase tracking-wide text-muted">Order lines</div>
            {receiptLines.map((line, i) => {
              const rej = parseQty(line.qtyRejected);
              return (
                <div key={line.poLineIndex} className="grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{line.description || `Line ${line.poLineIndex + 1}`}</span>
                    <span className="text-xs text-muted tabular-nums">
                      Ordered {line.qtyOrdered} · Already received {line.alreadyReceived}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Qty received" htmlFor={`rec-qty-${i}`}>
                      <Input
                        id={`rec-qty-${i}`}
                        inputMode="decimal"
                        value={line.qtyReceived}
                        onChange={(e) => updateReceiptLine(i, { qtyReceived: e.target.value })}
                        className="tabular-nums"
                      />
                    </Field>
                    <Field label="Qty rejected" htmlFor={`rec-rej-${i}`}>
                      <Input
                        id={`rec-rej-${i}`}
                        inputMode="decimal"
                        value={line.qtyRejected}
                        onChange={(e) => updateReceiptLine(i, { qtyRejected: e.target.value })}
                        className="tabular-nums"
                      />
                    </Field>
                  </div>
                  {rej > 0 && (
                    <Field label="Reason for rejection" htmlFor={`rec-reason-${i}`}>
                      <Input
                        id={`rec-reason-${i}`}
                        maxLength={500}
                        placeholder="e.g. damaged packaging, wrong specification"
                        value={line.rejectReason}
                        onChange={(e) => updateReceiptLine(i, { rejectReason: e.target.value })}
                      />
                    </Field>
                  )}
                </div>
              );
            })}
          </div>

          <Field label="Notes (optional)" htmlFor="po-rec-note">
            <Textarea
              id="po-rec-note"
              rows={2}
              maxLength={2000}
              placeholder="Condition of goods, service delivery remarks, or handover details"
              value={receiveNote}
              onChange={(e) => setReceiveNote(e.target.value)}
            />
          </Field>

          {receiptError && (
            <p role="alert" className="text-sm text-danger">
              {receiptError}
            </p>
          )}

          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReceiveOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy || isPoCreator} onClick={() => void confirmReceive()}>
              {receiptKind === "service" ? "Save completion certificate" : "Record receipt"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Rate Supplier dialog */}
      <Dialog
        open={rateOpen}
        onOpenChange={setRateOpen}
        title={`Rate ${current?.supplier?.name || "supplier"}`}
        description="Rate quality, timeliness, and service from 1 (poor) to 5 (excellent). The supplier's average shows when they bid again."
      >
        <div className="grid gap-4">
          {postedReceipts.length > 1 && (
            <Field label="Receipt / certificate" htmlFor="rate-receipt">
              <Select id="rate-receipt" value={rateReceiptId} onChange={(e) => setRateReceiptId(e.target.value)}>
                {postedReceipts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.receiptNo} · {formatDay(r.receivedOn)}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <RatingScale label="Quality" value={rateQuality} onChange={setRateQuality} />
          <RatingScale label="Timeliness" value={rateTimeliness} onChange={setRateTimeliness} />
          <RatingScale label="Service" value={rateService} onChange={setRateService} />

          <Field label="Comment (optional)" htmlFor="rate-comment">
            <Textarea
              id="rate-comment"
              rows={3}
              maxLength={1000}
              placeholder="What went well or what should be noted for future tenders?"
              value={rateComment}
              onChange={(e) => setRateComment(e.target.value)}
            />
          </Field>

          {rateError && (
            <p role="alert" className="text-sm text-danger">
              {rateError}
            </p>
          )}

          <div className="cx-actions flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRateOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void confirmRate()}>
              Save rating
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

function RatingScale({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/40 px-3 py-2.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-1" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => {
          const active = n <= value;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={n === value}
              aria-label={`${label} ${n} of 5`}
              onClick={() => onChange(n)}
              className={cn(
                "inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors",
                active
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-border bg-surface text-muted hover:bg-surface-2",
              )}
            >
              <Star className={cn("h-3.5 w-3.5", active && "fill-current")} aria-hidden />
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}

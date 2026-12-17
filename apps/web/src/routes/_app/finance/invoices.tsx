import { useCreateIntent } from "@/lib/intent";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { askConfirm } from "@/lib/confirm";
import { endpoints, type Unit } from "@finance-desk/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Download, FileText, MoreHorizontal, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { renderDocPdf } from "@finance-desk/core/docpdf";
import { renderInvoicePdf } from "@finance-desk/core/pdf";
import { EmptyState } from "@/components/layout";
import { SavedViews } from "@/components/SavedViews";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { atLeast } from "@/lib/access";
import { api, ApiError, currentUnitId, pathFor } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, folderFor } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { useListKeyboardNav } from "@/lib/keyboard";
import { address, appLink, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/invoices")({ component: InvoicesPage });

type Status = "draft" | "issued" | "paid" | "void";
type Group = "" | "core" | "addon" | "retainer";
type Settings = {
  legalName?: string;
  brandName?: string;
  serviceOf?: string;
  address?: string;
  tin?: string;
  phone?: string;
  email?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankBranch?: string;
  momoNetwork?: string;
  momoNumber?: string;
  momoName?: string;
  paymentTermsDays?: number;
  vatRegistered?: boolean;
};
type Totals = {
  subtotal: string;
  discountRate: string;
  discount: string;
  taxable: string;
  nhil: string;
  getfund: string;
  vat: string;
  totalTax: string;
  vatRegistered: boolean;
  gross: string;
  withholding: boolean;
  remitToGra: string;
  payToGileara: string;
  amountReceived: string;
  balanceDue: string;
};
type Line = {
  id: string;
  catalogueId?: string | null;
  description?: string;
  quantity?: string;
  unitPrice?: string;
  unit?: string;
  amount?: string;
  includes?: string[];
  group?: Group | string;
};
type Receipt = {
  id: string;
  receivedOn: string;
  amount: string;
  method: string;
  methodLabel: string;
  reference: string;
  note: string;
  recordedBy: string;
  recordedByName: string;
  reversed: boolean;
  reversedBy?: string | null;
  reversedByName?: string;
  reversalReason?: string;
};
type Invoice = {
  id: string;
  number: string | null;
  status: Status;
  client: { name?: string; address?: string; tin?: string; phone?: string; email?: string };
  lines: Line[];
  discountRate: string;
  withholdingAgent: boolean;
  supplyDate: string;
  supplyTime?: string;
  dueDate: string;
  paymentTermsDays: number;
  notes?: string;
  amountReceived?: string;
  amountCredited?: string;
  issuedOn?: string | null;
  paidOn?: string | null;
  updatedAt: string;
  currency?: string;
  fxRate?: string;
  fx?: { rate?: string; rateDate?: string } | null;
  totals: Totals | null;
  totalsGhs?: Totals | null;
  pending?: boolean;
  issuer?: Settings | null;
  receipts?: Receipt[];
  requestId?: string;
  requestNumber?: string;
};
type InvoiceRow = {
  id: string;
  number: string | null;
  status: Status;
  clientName: string;
  clientTin?: string;
  supplyDate?: string;
  issuedOn?: string | null;
  dueDate?: string;
  paidOn?: string | null;
  gross: string;
  taxable?: string;
  tax?: string;
  received?: string;
  balance?: string;
  currency?: string;
  grossGhs?: string;
};
type Listing = { invoices: InvoiceRow[]; more?: boolean; next?: string | null; total?: number; nextNumber?: string };
type KnownClient = { id: string; name: string; address?: string; tin?: string; phone?: string; email?: string; withholdingAgent?: boolean };
type CatalogueItem = {
  id: string;
  package?: string;
  name: string;
  description: string;
  unitPrice: string;
  unit: string;
  includes?: string[];
  group?: string;
  annualDiscount?: number | string;
};
type Boot = { settings: Settings; catalogue: CatalogueItem[]; catalogueSource?: string; clients: KnownClient[]; nextNumber?: string };
type DraftLine = {
  key: string;
  id: string;
  catalogueId: string | null;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  includes: string[];
  group: Group;
};
type FormState = {
  clientName: string;
  clientAddress: string;
  clientTin: string;
  clientPhone: string;
  clientEmail: string;
  supplyDate: string;
  supplyTime: string;
  dueDate: string;
  terms: string;
  discount: string;
  received: string;
  withholding: boolean;
  currency: string;
  fxRate: string;
  notes: string;
  lines: DraftLine[];
  clientPick: string;
};
type QuoteResult = {
  lines: Line[];
  pending: boolean;
  totals: Totals;
  yearToDate?: { withThis: string; over: boolean };
};
type Credit = {
  id: string;
  number: string;
  issuedOn: string;
  reason: string;
  amount: string;
  taxable: string;
  nhil: string;
  getfund: string;
  vat: string;
  tax: string;
  refund: string;
  refundMethod: string;
  refundReference: string;
};
type CreditList = { creditNotes: Credit[]; creditable: string; outstanding: string };
type Project = { id: string; code: string; name: string; active?: boolean };
type Filters = { q: string; status: string; from: string; to: string };
type CallOptions = { params?: Record<string, string>; body?: unknown; unit?: string; query?: Record<string, string | undefined> };
type Attachment = { id: string; name: string; contentType: string; size: number; uploadedBy: string; uploadedByName: string; uploadedAt: string };
type AttachmentList = { attachments: Attachment[]; storage: boolean; closed: boolean };
type Comment = { id: string; author: string; authorName: string; body: string; mentions: string[]; createdAt: string; removed: boolean };
type Person = { email: string; name: string };
type PendingDelete = { id: string; label: string };

const PAY_METHODS: [string, string][] = [["bank", "Bank transfer"], ["momo", "Mobile money"], ["cash", "Cash"], ["cheque", "Cheque"], ["card", "Card"], ["other", "Other"]];
const GROUPS: [Group, string][] = [["", "Don't list it below"], ["core", "Core"], ["addon", "Add-on"], ["retainer", "Monthly retainer"]];
const PAYING: ["core" | "addon" | "retainer", string][] = [["core", "Core"], ["addon", "Add-ons"], ["retainer", "Monthly retainer"]];
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt";
const MAX_FILE = 10 * 1024 * 1024;
const BRAND: Record<string, [string, string, string]> = {
  afh: ["#0B3457", "#27E0D8", "#0B3457"],
  gileara: ["#0B3457", "#2198B0", "#0B3457"],
  "gileara-marketing": ["#2369B1", "#269BE5", "#0B335A"],
  "gileara-technologies": ["#075766", "#27E0D8", "#075766"],
};

const todayLocal = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const longDate = (iso?: string | null) => {
  if (!iso) return "";
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
};
const shortDate = (iso?: string | null) => {
  if (!iso) return "";
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const isoPlusDays = (iso: string, days: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  due.setDate(due.getDate() + Number(days || 0));
  return `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
};
/** GHS amounts use cedis(). A foreign invoice keeps its own code, as the old page did. */
const money = (value: string | number | null | undefined, code = "GHS") => {
  const n = Number(value || 0);
  const safe = Number.isFinite(n) ? n : 0;
  if (!code || code === "GHS") return cedis(safe);
  const [whole, frac] = safe.toFixed(2).split(".");
  return `${code} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
};
const percentText = (rate: string | number) => {
  const n = Number(rate);
  return Number.isFinite(n) ? `${Number(n.toFixed(2))}%` : "0%";
};
const plainNumber = (value: string) => String(value ?? "").trim().replace(/GH₵|GHS|₵/gi, "").replace(/,/g, "").replace(/\s+/g, "").replace(/%$/, "");
const usableNumber = (value: string, decimals: 2 | 4) => {
  const text = plainNumber(value);
  if (text === "" || text === ".") return "";
  const pattern = decimals === 2 ? /^\d+(\.\d{0,2})?$/ : /^\d+(\.\d{0,4})?$/;
  if (!pattern.test(text)) return null;
  return text.endsWith(".") ? text.slice(0, -1) : text;
};
const lineExtension = (quantity: string, unitPrice: string) => {
  const qty = usableNumber(quantity, 4);
  const price = usableNumber(unitPrice, 2);
  if (!qty || !price) return "";
  return (Math.round(Number(qty) * Number(price) * 100) / 100).toFixed(2);
};
const formatPhone = (value: string) => {
  const compact = String(value || "").replace(/[^\d+]/g, "");
  const match = /^\+233(\d{9})$/.exec(compact);
  if (!match) return String(value || "").trim();
  const rest = match[1];
  return `+233 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
};
const formatWallet = (value: string) => {
  const compact = String(value || "").replace(/\D/g, "");
  if (compact.length === 10 && compact.startsWith("0")) return `${compact.slice(0, 3)} ${compact.slice(3, 6)} ${compact.slice(6)}`;
  return formatPhone(value);
};
const addressLines = (value: string) => String(value || "").split(/\n+/).flatMap((line) => {
  const parts = line.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return line.trim() ? [line.trim()] : [];
  return [parts[0], parts.slice(1).join(", ")];
});
const phoneLines = (value?: string) => String(value || "").split(/\n+/).map((line) => line.trim()).filter(Boolean).map(formatPhone);
const fileSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const kindOf = (type: string) => (type.startsWith("image/") ? "Image" : type === "application/pdf" ? "PDF" : type.includes("word") ? "Word" : type.includes("sheet") ? "Excel" : type === "text/csv" ? "CSV" : "Text");
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");
const ticketHref = (id: string) => `${appLink("/finance/request")}?open=${encodeURIComponent(id)}`;
const brandOf = (id?: string) => BRAND[id || ""] || ["#0B3457", "#2198B0", "#0B3457"];

function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  const steps: [number, string][] = [[60, "minute"], [3600, "hour"], [86400, "day"], [604800, "week"]];
  let unit = steps[0]!;
  for (const step of steps) if (seconds >= step[0]) unit = step;
  const n = Math.floor(seconds / unit[0]);
  return `${n} ${unit[1]}${n === 1 ? "" : "s"} ago`;
}
function initials(email: string, name = ""): string {
  const source = name && !name.includes("@") ? name : String(email || "").split("@")[0] || "";
  return source.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

/** `?open=` on the address, as the old page read it. The clear waits so Strict Mode's second effect still sees it. */
function openFromUrl(): string {
  const raw = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?")) : window.location.search;
  const id = new URLSearchParams(raw).get("open") || "";
  if (!id) return "";
  queueMicrotask(() => {
    const now = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?")) : window.location.search;
    if (new URLSearchParams(now).get("open") !== id) return;
    const hash = window.location.hash.includes("?") ? window.location.hash.slice(0, window.location.hash.indexOf("?")) : window.location.hash;
    window.history.replaceState(null, "", `${window.location.pathname}${hash}`);
  });
  return id;
}

/**
 * Same request as api(). Invoice paths are not all in contracts yet, so a missing schema check
 * must not throw after a write has already landed.
 */
function desk<T>(endpoint: string, options?: CallOptions): Promise<T> {
  if (endpoint in endpoints) return (api as (endpoint: string, options?: CallOptions) => Promise<T>)(endpoint, options);
  return fetchDesk<T>(endpoint, options ?? {});
}

async function fetchDesk<T>(endpoint: string, options: CallOptions): Promise<T> {
  const [method, template = ""] = endpoint.split(" ");
  const unitId = options.unit ?? currentUnitId();
  let res: Response;
  try {
    res = await fetch(
      address(pathFor(template, options.params ?? {}, options.query ?? {})),
      requestInit({
        method,
        headers: { "Content-Type": "application/json", ...(unitId ? { "X-Unit": unitId } : {}) },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      }),
    );
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const d = (data || {}) as Record<string, unknown>;
    throw new ApiError(String(d.error || "The invoice desk could not do that."), res.status, d);
  }
  return data as T;
}

function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

async function unitImage(unitId: string, name: "logo" | "icon"): Promise<Uint8Array | undefined> {
  try {
    const res = await fetch(address(`/api/units/${encodeURIComponent(unitId)}/assets/${name}`), requestInit());
    if (!res.ok) return undefined;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return undefined;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function bogRate(rates: Record<string, number> | undefined, code: string): string {
  const per = rates?.[code] || 0;
  return per ? (1 / per).toFixed(4) : "";
}

function matchingClientId(client: Invoice["client"] | undefined, clients: KnownClient[]): string {
  if (!client) return "";
  const tin = (client.tin || "").trim().toUpperCase();
  const name = (client.name || "").trim().toLowerCase();
  const found = clients.find((item) => {
    const itemTin = (item.tin || "").trim().toUpperCase();
    if (tin && itemTin) return itemTin === tin;
    return name && (item.name || "").trim().toLowerCase() === name;
  });
  return found ? found.id : "";
}

function asGroup(value: string | undefined, catalogueId: string | null, catalogue: CatalogueItem[]): Group {
  if (value === "core" || value === "addon" || value === "retainer") return value;
  const item = catalogue.find((row) => row.id === catalogueId);
  if (item && (item.group === "core" || item.group === "addon" || item.group === "retainer")) return item.group;
  return "";
}

function toForm(invoice: Invoice, clients: KnownClient[], catalogue: CatalogueItem[]): FormState {
  const lines = invoice.lines.length ? invoice.lines : [{ id: crypto.randomUUID(), description: "", quantity: "1", unitPrice: "", unit: "each" }];
  return {
    clientName: invoice.client.name || "",
    clientAddress: invoice.client.address || "",
    clientTin: invoice.client.tin || "",
    clientPhone: invoice.client.phone || "",
    clientEmail: invoice.client.email || "",
    supplyDate: invoice.supplyDate || "",
    supplyTime: invoice.supplyTime || "09:00",
    dueDate: invoice.dueDate || "",
    terms: String(invoice.paymentTermsDays ?? ""),
    discount: String(invoice.discountRate ?? "0").replace(/\.00$/, ""),
    received: String(invoice.amountReceived || "0").replace(/\.00$/, ""),
    withholding: Boolean(invoice.withholdingAgent),
    currency: invoice.currency || "GHS",
    fxRate: invoice.currency && invoice.currency !== "GHS" ? (invoice.fx && invoice.fx.rate) || invoice.fxRate || "" : "",
    notes: invoice.notes || "",
    clientPick: matchingClientId(invoice.client, clients),
    lines: lines.map((l, i) => ({
      key: l.id || `line-${i}`,
      id: l.id || crypto.randomUUID(),
      catalogueId: l.catalogueId || null,
      description: l.description || "",
      quantity: l.quantity || "1",
      unit: l.unit || "each",
      unitPrice: l.unitPrice || "",
      includes: Array.isArray(l.includes) ? l.includes.filter(Boolean) : [],
      group: asGroup(l.group, l.catalogueId || null, catalogue),
    })),
  };
}

function readPayload(form: FormState, invoice: Invoice) {
  return {
    expectedUpdatedAt: invoice.updatedAt,
    id: invoice.id,
    client: {
      name: form.clientName.trim(),
      address: form.clientAddress.trim(),
      tin: form.clientTin.trim(),
      email: form.clientEmail.trim(),
      phone: form.clientPhone.trim(),
    },
    lines: form.lines.map((l) => {
      const qty = usableNumber(l.quantity, 4);
      return {
        id: l.id,
        catalogueId: l.catalogueId,
        description: l.description.trim(),
        quantity: qty && Number(qty) > 0 ? qty : "",
        unit: l.unit.trim() || "each",
        unitPrice: usableNumber(l.unitPrice, 2) || "",
        includes: l.includes.map((x) => x.trim()).filter(Boolean),
        group: l.group,
      };
    }),
    discountRate: form.discount.trim() || "0",
    amountReceived: form.received.trim() || "0",
    withholdingAgent: form.withholding,
    currency: form.currency || "GHS",
    fxRate: form.currency === "GHS" ? "" : form.fxRate.trim().replace(/,/g, ""),
    supplyDate: form.supplyDate,
    supplyTime: form.supplyTime || "09:00",
    dueDate: form.dueDate,
    paymentTermsDays: Number(form.terms || 0),
    notes: form.notes.trim(),
  };
}

function InvoicesPage() {
  const qc = useQueryClient();
  const unit = useCurrentUnit();
  const canWrite = atLeast(unit, "staff");
  const unitId = unit?.id;
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filters, setFilters] = useState<Filters>({ q: "", status: "", from: "", to: "" });
  const [openId, setOpenId] = useState("");
  const [extra, setExtra] = useState<InvoiceRow[]>([]);
  const [page, setPage] = useState<{ more: boolean; next: string | null; total: number }>({ more: false, next: null, total: 0 });
  const [loadingMore, setLoadingMore] = useState(false);
  const [wizard, setWizard] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const dirty = useRef(false);
  const lastUnit = useRef(unitId);
  const listKey = ["invoices", unitId, filters.q, filters.status, filters.from, filters.to];

  const boot = useQuery({
    queryKey: ["invoice-boot", unitId],
    queryFn: () => desk<Boot>("GET /api/bootstrap", { unit: unitId }),
    enabled: Boolean(unitId),
  });
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => desk<Listing>("GET /api/invoices", { query: { q: filters.q, status: filters.status, from: filters.from, to: filters.to }, unit: unitId }),
    enabled: Boolean(unitId),
  });
  const detail = useQuery({
    queryKey: ["invoice", unitId, openId],
    queryFn: () => desk<Invoice>("GET /api/invoices/:id", { params: { id: openId }, unit: unitId }),
    enabled: Boolean(unitId && openId),
  });
  const rates = useQuery({
    queryKey: ["fx-rates"],
    queryFn: () => desk<{ rates: Record<string, number> }>("GET /api/rates", { unit: unitId }).catch(() => ({ rates: {} as Record<string, number> })),
    enabled: Boolean(unitId),
    staleTime: 60_000,
  });

  useEffect(() => {
    const t = window.setTimeout(() => setFilters({ q: q.trim(), status, from, to }), 300);
    return () => window.clearTimeout(t);
  }, [q, status, from, to]);

  useEffect(() => {
    if (!list.data) return;
    setExtra([]);
    setPage({ more: Boolean(list.data.more), next: list.data.next || null, total: list.data.total ?? list.data.invoices.length });
  }, [list.data]);

  useEffect(() => {
    if (!unitId) return;
    if (lastUnit.current && lastUnit.current !== unitId) {
      setOpenId("");
      setWizard(false);
      dirty.current = false;
    } else {
      const id = openFromUrl();
      if (id) setOpenId(id);
      if (sessionStorage.getItem("financeDesk.afterPick") === "invoice") {
        sessionStorage.removeItem("financeDesk.afterPick");
        setWizard(true);
      }
    }
    lastUnit.current = unitId;
  }, [unitId]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const changes = (event as CustomEvent<{ kind?: string; recordId?: string }[]>).detail;
      if (!Array.isArray(changes) || !changes.some((c) => c.kind === "invoice")) return;
      void qc.invalidateQueries({ queryKey: ["invoices", unitId] });
      if (openId && !dirty.current && !document.querySelector("[role='dialog']") && changes.some((c) => c.recordId === openId)) {
        void qc.invalidateQueries({ queryKey: ["invoice", unitId, openId] });
      }
    };
    addEventListener("centra:changed", onChanged);
    return () => removeEventListener("centra:changed", onChanged);
  }, [qc, openId, unitId]);

  useEffect(() => {
    if (!pending || !unitId) return;
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const id = pending.id;
      void desk("DELETE /api/invoices/:id", { params: { id }, unit: unitId })
        .then(() => qc.invalidateQueries({ queryKey: ["invoices", unitId] }))
        .catch((e: Error) => {
          toast(e.message, "warn");
          setOpenId(id);
          void qc.invalidateQueries({ queryKey: ["invoices", unitId] });
        });
      setPending(null);
    };
    const t = window.setTimeout(commit, 10_000);
    addEventListener("pagehide", commit);
    return () => {
      window.clearTimeout(t);
      removeEventListener("pagehide", commit);
    };
  }, [pending, unitId, qc]);

  const applyView = useCallback((v: Partial<Filters>) => {
    if (typeof v.q === "string") setQ(v.q);
    if (typeof v.status === "string") setStatus(v.status);
    if (typeof v.from === "string") setFrom(v.from);
    if (typeof v.to === "string") setTo(v.to);
  }, []);

  const show = (invoice: Invoice) => {
    if (!unitId) return;
    qc.setQueryData(["invoice", unitId, invoice.id], invoice);
    setOpenId(invoice.id);
    void qc.invalidateQueries({ queryKey: ["invoices", unitId] });
  };

  const guard = async () => !dirty.current || askConfirm("This draft has unsaved changes. Leave it without saving?", { title: "Unsaved changes", confirmLabel: "Leave without saving", cancelLabel: "Keep editing", danger: true });

  const openInvoice = async (id: string) => {
    if (id === openId) return;
    if (!(await guard())) return;
    dirty.current = false;
    setOpenId(id);
  };

  const createBlank = async () => {
    if (!unitId || creating) return;
    if (!(await guard())) return;
    setCreating(true);
    dirty.current = false;
    try {
      show(await desk<Invoice>("POST /api/invoices", { unit: unitId }));
      setWizard(false);
    } catch (e) {
      toast((e as Error).message, "warn");
    } finally {
      setCreating(false);
    }
  };

  useCreateIntent("/finance/invoices", Boolean(unitId) && canWrite, () => guard().then((ok) => ok && setWizard(true)));

  const loadMore = async () => {
    if (!unitId || !page.next || loadingMore) return;
    setLoadingMore(true);
    try {
      const listing = await desk<Listing>("GET /api/invoices", { query: { q: filters.q, status: filters.status, from: filters.from, to: filters.to, before: page.next }, unit: unitId });
      const have = new Set([...(list.data?.invoices ?? []), ...extra].map((i) => i.id));
      setExtra((old) => [...old, ...listing.invoices.filter((i) => !have.has(i.id))]);
      setPage({ more: Boolean(listing.more), next: listing.next || null, total: listing.total ?? page.total });
    } catch (e) {
      toast((e as Error).message, "warn");
    } finally {
      setLoadingMore(false);
    }
  };

  const rows = [...(list.data?.invoices ?? []), ...extra].filter((item) => item.id !== pending?.id);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((item) => (!needle || `${item.number || ""} ${item.clientName || ""}`.toLowerCase().includes(needle))
    && (!status || item.status === status)
    && (!from || String(item.issuedOn || item.supplyDate || "") >= from)
    && (!to || String(item.issuedOn || item.supplyDate || "") <= to));

  const { rowProps: invoiceRowProps } = useListKeyboardNav({
    items: shown,
    onOpen: (item) => openInvoice(item.id),
    enabled: Boolean(unit && list.data && !wizard),
  });
  const invoice = detail.data?.id === openId ? detail.data : null;
  const year = new Date().getFullYear();

  const runExport = async (label: string, work: () => Promise<{ name: string; headers: string[]; rows: (string | number | boolean)[][] }>) => {
    setExportOpen(false);
    try {
      const out = await work();
      if (!out.rows.length) {
        toast(`There is nothing to export in ${label.toLowerCase()} yet.`, "warn");
        return;
      }
      toast(await exportCsv(out.name, out.headers, out.rows, { unit }));
    } catch (e) {
      toast(`Could not export: ${(e as Error).message}`, "warn");
    }
  };

  const statusBadge = (s: string) =>
    s === "paid" ? "bg-success-bg text-success" : s === "issued" ? "bg-info-bg text-info" : s === "void" ? "bg-danger-bg text-danger" : "bg-surface-2 text-muted";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg lg:flex-row lg:gap-3 lg:p-3">
      {/* Left rail: invoice list, filters, and export */}
      <aside className={cn("min-h-0 flex-col overflow-y-auto border-border bg-surface lg:flex lg:w-84 lg:flex-none lg:shrink-0 lg:overflow-hidden lg:rounded-xl lg:border lg:shadow-xs", openId ? "hidden" : "flex flex-1")}>
        <div className="grid gap-3 border-b border-border p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold tracking-[-0.02em] text-text">Invoices</h1>
              <p className="text-xs text-muted">{rows.length} {page.total ? `of ${page.total}` : ""} shown</p>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Button type="button" size="sm" variant="secondary" aria-haspopup="menu" aria-expanded={exportOpen} aria-label="Export invoices" title="Export invoices" onClick={() => setExportOpen((v) => !v)}>
                  <Download className="h-3.5 w-3.5" />
                </Button>
                {exportOpen && (
                  <div role="menu" className="absolute right-0 z-20 mt-1 w-64 rounded-lg border border-border bg-surface p-1 shadow-lg">
                    <p className="px-3 py-2 text-xs font-medium text-muted">Export to Excel (CSV)</p>
                    <button type="button" role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => void runExport("All invoices", async () => {
                      const listing = await desk<Listing>("GET /api/invoices", { query: { all: "1" }, unit: unitId });
                      return {
                        name: "Invoices",
                        headers: ["Number", "Status", "Client", "Client TIN", "Supply date", "Issued", "Due", "Paid", "Currency", "Before tax", "Tax", "Amount payable", "Received", "Balance due", "Amount payable (GHS)"],
                        rows: listing.invoices.map((i) => [
                          i.number || "Draft", cap(i.status), i.clientName, i.clientTin || "", i.supplyDate || "", i.issuedOn || "", i.dueDate || "", i.paidOn || "", i.currency || "GHS",
                          i.taxable || "", i.tax || "", i.gross, i.status === "draft" ? "" : i.received || "", i.status === "draft" || i.status === "void" ? "" : i.balance || "", i.grossGhs || i.gross,
                        ]),
                      };
                    })}>
                      All invoices
                    </button>
                    <button type="button" role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => void runExport(`Payments received in ${year}`, async () => {
                      const got = await desk<{ receipts: { receivedOn: string; invoiceNumber?: string; client: string; methodLabel: string; reference: string; amount: string; recordedByName?: string; recordedBy: string; reversed: boolean; reversalReason: string; note: string }[] }>("GET /api/receipts", { query: { from: `${year}-01-01`, to: `${year}-12-31` }, unit: unitId });
                      return {
                        name: `Payments-for-${year}`,
                        headers: ["Date received", "Invoice", "Client", "Method", "Reference", "Amount (GHS)", "Recorded by", "Reversed", "Reason reversed", "Note"],
                        rows: got.receipts.map((r) => [r.receivedOn, r.invoiceNumber || "", r.client, r.methodLabel, r.reference, r.amount, r.recordedByName || r.recordedBy, r.reversed, r.reversalReason, r.note]),
                      };
                    })}>
                      {`Payments received in ${year}`}
                    </button>
                  </div>
                )}
              </div>
              {canWrite && (
                <Button type="button" size="sm" disabled={creating} onClick={() => void guard().then((ok) => ok && setWizard(true))}>
                  New invoice
                </Button>
              )}
            </div>
          </div>

          {unit && (
            <>
              <Input id="inv-search" type="search" aria-label="Search invoices" placeholder="Search number or client…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 text-sm" />
              <div className="grid grid-cols-3 gap-1.5">
                <Select id="inv-status" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 text-xs">
                  <option value="">All statuses</option>
                  <option value="draft">Draft</option>
                  <option value="issued">Issued</option>
                  <option value="paid">Paid</option>
                  <option value="void">Void</option>
                </Select>
                <Input id="inv-from" type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 text-xs" />
                <Input id="inv-to" type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 text-xs" />
              </div>
              <SavedViews list="invoices" values={{ q, status, from, to }} apply={applyView} />
            </>
          )}
        </div>

        <div className="divide-y divide-border lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {!unit && <p className="p-4 text-sm text-muted">Choose a unit to see its invoices.</p>}
          {list.isLoading && <p className="p-4 text-sm text-muted">Loading invoices…</p>}
          {list.error && <p className="p-4 text-sm text-danger">{(list.error as Error).message}</p>}
          {boot.error && <p className="p-4 text-sm text-danger">{(boot.error as Error).message}</p>}
          {unit && list.data && shown.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              {...invoiceRowProps(idx)}
              onClick={() => openInvoice(item.id)}
              className={cn(
                "grid w-full gap-1 border-l-3 border-l-transparent px-4 py-3 text-left transition-colors hover:bg-surface-2",
                openId === item.id && "border-l-accent bg-surface-2",
                item.status === "void" && "opacity-60",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={cn("font-mono text-xs font-semibold text-text", item.status === "void" && "line-through")}>
                  {item.number || "Draft"}
                </span>
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", statusBadge(item.status))}>
                  {item.number ? cap(item.status) : "Draft"}
                </span>
              </div>
              <p className="truncate text-sm font-medium text-text">{item.clientName || "No client yet"}</p>
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>{item.supplyDate || item.issuedOn || "Not dated"}</span>
                <span className="font-semibold tabular-nums text-text">{money(item.gross, item.currency || "GHS")}</span>
              </div>
            </button>
          ))}
          {unit && list.data && !shown.length && (
            <div className="p-3">
              <EmptyState compact title={rows.length ? "No invoice matches" : "No invoices yet"} description={rows.length ? "Try adjusting your search or filters." : "Create a new invoice to get started."} />
            </div>
          )}
          {page.more && (
            <div className="p-3">
              <Button type="button" variant="secondary" size="sm" className="w-full" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? "Loading…" : `Show more (${rows.length} of ${page.total})`}
              </Button>
            </div>
          )}
        </div>
      </aside>

      {/* Right pane: invoice sheet */}
      <div className={cn("min-h-0 flex-1 flex-col overflow-hidden bg-bg lg:flex", openId ? "flex" : "hidden")}>
        {unit && !openId && !wizard && list.data && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
            <div className="mx-auto mt-10 max-w-md">
              <EmptyState
                icon={<FileText />}
                title="No invoice open"
                description="Pick an invoice or start a draft."
                action={
                  canWrite ? (
                    <Button type="button" size="sm" disabled={creating} onClick={() => void guard().then((ok) => ok && setWizard(true))}>
                      New invoice
                    </Button>
                  ) : undefined
                }
              />
            </div>
          </div>
        )}

        {unit && openId && !invoice && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
            <Button type="button" size="sm" variant="secondary" className="mb-3 lg:hidden" onClick={() => void guard().then((ok) => { if (ok) { dirty.current = false; setOpenId(""); } })}>
              <ArrowLeft className="h-4 w-4" aria-hidden /> Back to list
            </Button>
            {detail.isLoading && <p className="mx-auto max-w-4xl text-sm text-muted">Loading the invoice…</p>}
            {detail.error && <p className="mx-auto max-w-4xl text-sm text-danger">{(detail.error as Error).message}</p>}
          </div>
        )}
        {unit && invoice && boot.data && (
          <Editor
            key={invoice.id}
            invoice={invoice}
            unit={unit}
            clients={boot.data.clients}
            catalogue={boot.data.catalogue}
            catalogueSource={boot.data.catalogueSource || ""}
            settings={boot.data.settings}
            rates={rates.data?.rates}
            nextNumber={list.data?.nextNumber || boot.data.nextNumber || ""}
            earlier={rows}
            onDirty={(v) => { dirty.current = v; }}
            onSaved={show}
            onClients={(clients) => qc.setQueryData(["invoice-boot", unit.id], { ...boot.data, clients })}
            onClose={() => { dirty.current = false; setOpenId(""); }}
            onDelete={(gone) => {
              dirty.current = false;
              setOpenId("");
              setPending({ id: gone.id, label: gone.client.name || "no client yet" });
            }}
          />
        )}
      </div>

      {unit && wizard && boot.data && (
        <Wizard
          unitId={unit.id}
          clients={boot.data.clients}
          catalogue={boot.data.catalogue}
          terms={String(boot.data.settings.paymentTermsDays ?? 14)}
          invoices={rows}
          onClose={() => setWizard(false)}
          onSkip={() => void createBlank()}
          onDone={(saved, clients) => {
            if (clients) qc.setQueryData(["invoice-boot", unit.id], { ...boot.data, clients });
            show(saved);
            setWizard(false);
            toast("Here is your invoice. Change anything on the page, then save it or issue it.");
          }}
        />
      )}

      {pending && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm shadow-lg">
            <span>{`Deleted the draft for ${pending.label}.`}</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => {
              const id = pending.id;
              setPending(null);
              setOpenId(id);
              void qc.invalidateQueries({ queryKey: ["invoices", unitId] });
            }}>
              Undo
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Editor({
  invoice,
  unit,
  clients,
  catalogue,
  catalogueSource,
  settings,
  rates,
  nextNumber,
  earlier,
  onDirty,
  onSaved,
  onClients,
  onClose,
  onDelete,
}: {
  invoice: Invoice;
  unit: Unit;
  clients: KnownClient[];
  catalogue: CatalogueItem[];
  catalogueSource: string;
  settings: Settings;
  rates?: Record<string, number>;
  nextNumber: string;
  earlier: InvoiceRow[];
  onDirty: (dirty: boolean) => void;
  onSaved: (invoice: Invoice) => void;
  onClients: (clients: KnownClient[]) => void;
  onClose: () => void;
  onDelete: (invoice: Invoice) => void;
}) {
  const qc = useQueryClient();
  const me = useMe().data;
  const email = me?.email ?? "";
  const finance = atLeast(unit, "finance");
  const staff = atLeast(unit, "staff");
  const locked = invoice.status !== "draft" || !staff;
  const code = invoice.currency || "GHS";
  const [form, setForm] = useState(() => toForm(invoice, clients, catalogue));
  const [quoted, setQuoted] = useState<QuoteResult | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [saveState, setSaveState] = useState("");
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<null | "issue" | "void" | "pay" | "settle" | "credit" | "repeat" | "lines" | "email" | "link" | "catalogue">(null);
  const [reverse, setReverse] = useState<Receipt | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const formRef = useRef(form);
  const dirtyRef = useRef(false);
  const edits = useRef(0);
  const updatedRef = useRef(invoice.updatedAt);
  const clientRef = useRef<HTMLInputElement>(null);
  formRef.current = form;
  const shownCode = locked ? code : form.currency || "GHS";
  const issuer = invoice.issuer || settings;
  const issuerName = issuer.legalName || unit?.name || "the company";
  const presence = usePresence(invoice.id, !locked, unit.id);

  const projects = useQuery({
    queryKey: ["invoice-projects", unit.id],
    queryFn: () => desk<{ projects: Project[] }>("GET /api/projects", { unit: unit.id }).catch(() => ({ projects: [] as Project[] })),
  });
  const tagged = useQuery({
    queryKey: ["invoice-project", unit.id, invoice.id],
    queryFn: () => desk<{ projectId: string | null }>("GET /api/invoices/:id/project", { params: { id: invoice.id }, unit: unit.id }),
    enabled: Boolean(projects.data?.projects.length),
  });
  const credits = useQuery({
    queryKey: ["invoice-credits", unit.id, invoice.id],
    queryFn: () => desk<CreditList>("GET /api/invoices/:id/credit-notes", { params: { id: invoice.id }, unit: unit.id }),
    enabled: ["issued", "paid", "void"].includes(invoice.status),
  });

  useEffect(() => {
    updatedRef.current = invoice.updatedAt;
    if (dirtyRef.current) return;
    setForm(toForm(invoice, clients, catalogue));
  }, [invoice, clients, catalogue]);

  useEffect(() => {
    clientRef.current?.focus();
  }, [invoice.id]);

  const mark = () => {
    if (locked) return;
    edits.current += 1;
    dirtyRef.current = true;
    onDirty(true);
    setSaveState("Unsaved changes");
  };

  const patch = (next: Partial<FormState> | ((old: FormState) => FormState)) => {
    setForm((old) => (typeof next === "function" ? next(old) : { ...old, ...next }));
    mark();
  };

  const save = async () => {
    if (locked) return invoice;
    const seen = edits.current;
    const saved = await desk<Invoice>("PUT /api/invoices/:id", { params: { id: invoice.id }, body: { ...readPayload(formRef.current, invoice), expectedUpdatedAt: updatedRef.current }, unit: unit.id });
    updatedRef.current = saved.updatedAt;
    if (edits.current === seen) {
      dirtyRef.current = false;
      onDirty(false);
      setSaveState("Saved");
    }
    onSaved(saved);
    return saved;
  };

  useEffect(() => {
    if (!dirtyRef.current || locked) return;
    const t = window.setTimeout(async () => {
      if (!dirtyRef.current || document.querySelector("[role='dialog']")) return;
      const seen = edits.current;
      setSaveState("Saving…");
      try {
        await save();
        if (edits.current !== seen) setSaveState("Unsaved changes");
      } catch (e) {
        setSaveState("Not saved");
        toast((e as Error).message, "warn");
      }
    }, 2500);
    return () => window.clearTimeout(t);
    // save reads the latest form from a ref; the timer resets on each edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, locked]);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current || locked) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onOnline = () => { if (dirtyRef.current) void save().catch((e: Error) => toast(e.message, "warn")); };
    addEventListener("beforeunload", onLeave);
    addEventListener("centra:online", onOnline);
    return () => {
      removeEventListener("beforeunload", onLeave);
      removeEventListener("centra:online", onOnline);
    };
  });

  useEffect(() => {
    const t = window.setTimeout(() => {
      const payload = readPayload(form, { ...invoice, updatedAt: updatedRef.current });
      const discount = usableNumber(form.discount, 2);
      const received = usableNumber(form.received, 2);
      if (!payload.supplyDate || !payload.dueDate || discount === null || received === null) {
        setQuoteError("");
        return;
      }
      payload.discountRate = discount || "0";
      payload.amountReceived = received || "0";
      void desk<QuoteResult>("POST /api/quote", { body: payload, unit: unit.id })
        .then((got) => { setQuoted(got); setQuoteError(""); })
        .catch((e: Error) => setQuoteError(e.message));
    }, 220);
    return () => window.clearTimeout(t);
  }, [form, invoice, unit.id]);

  const totals = quoted?.totals || invoice.totals;
  const pendingNote = !form.supplyDate || !form.dueDate || usableNumber(form.discount, 2) === null || usableNumber(form.received, 2) === null
    ? "Use a number for the discount and the amount received."
    : quoteError || (quoted?.pending ? "A line is still incomplete, so it is not in the total." : "");
  const activeProjects = (projects.data?.projects ?? []).filter((p) => p.active);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast((e as Error).message, "warn");
    } finally {
      setBusy(false);
    }
  };

  const pdfBytes = async (id = invoice.id) => {
    const fresh = await desk<Invoice>("GET /api/invoices/:id", { params: { id }, unit: unit.id });
    const prepared = fresh.issuer ? fresh : { ...fresh, issuer: settings };
    // Issued under a part that is now a department: keep that part's look.
    const was = (fresh as Invoice & { brand?: { unit: string; name: string } }).brand;
    const brandId = was?.unit ?? unit.id;
    const brand = brandOf(brandId);
    const [logo, icon] = await Promise.all([unitImage(brandId, "logo"), unitImage(brandId, "icon")]);
    return renderInvoicePdf(prepared as Parameters<typeof renderInvoicePdf>[0], {
      icon: logo || icon,
      shortName: was?.name ?? unit.name,
      primary: brand[2],
      accent: brand[1],
    });
  };

  const downloadPdf = async () => {
    setPdfBusy(true);
    try {
      if (!locked) await save();
      const fresh = invoice;
      const bytes = await pdfBytes(fresh.id);
      const name = `${(await desk<Invoice>("GET /api/invoices/:id", { params: { id: fresh.id }, unit: unit.id })).number || `draft-${fresh.id.slice(0, 8)}`}.pdf`;
      const where = await saveBlob(pdfBlob(bytes), name, folderFor(unit, "Invoices"));
      toast(desktop ? `Saved ${where}` : `Downloaded ${name}.`);
    } catch (e) {
      toast(`The PDF was not saved: ${(e as Error).message}`, "warn");
    } finally {
      setPdfBusy(false);
    }
  };

  const setLine = (key: string, next: Partial<DraftLine>) => patch((old) => ({ ...old, lines: old.lines.map((l) => l.key === key ? { ...l, ...next } : l) }));

  const addLines = (incoming: DraftLine[]) => {
    patch((old) => {
      const onlyEmpty = old.lines.length === 1 && !old.lines[0].description && !old.lines[0].unitPrice;
      return { ...old, lines: onlyEmpty ? incoming : [...old.lines, ...incoming] };
    });
  };

  const catalogueLine = (item: CatalogueItem): DraftLine => ({
    key: crypto.randomUUID(),
    id: crypto.randomUUID(),
    catalogueId: item.id,
    description: item.description,
    quantity: "1",
    unitPrice: item.unitPrice,
    unit: item.unit,
    includes: Array.isArray(item.includes) ? item.includes.slice() : [],
    group: asGroup(item.group, item.id, catalogue),
  });

  const canCreditOrRepeat = ["issued", "paid"].includes(invoice.status) && finance;
  const canVoid = ["issued", "paid"].includes(invoice.status) && finance;
  const canCopy = staff;
  const canDelete = !locked;
  const hasMoreActions = canCreditOrRepeat || canCopy || canVoid || canDelete;
  const hasSecondaryGroup = canCreditOrRepeat || canCopy;
  const hasDangerGroup = canVoid || canDelete;
  const closeSheet = () => {
    if (!dirtyRef.current) return onClose();
    void askConfirm("This draft has unsaved changes. Leave it without saving?", { title: "Unsaved changes", confirmLabel: "Leave without saving", cancelLabel: "Keep editing", danger: true }).then((ok) => ok && onClose());
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 xl:p-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        {/* Document header & action bar (scrolls naturally with the sheet) */}
        <div className="rounded-xl border border-border bg-surface px-5 py-3.5">
          <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2">
              <Button type="button" size="sm" variant="ghost" className="-ml-2 shrink-0 lg:hidden" onClick={closeSheet} aria-label="Back to list">
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </Button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold tracking-tight text-text">
                    {issuer.vatRegistered ? "Tax invoice" : "Invoice"} <span className="font-mono">{invoice.number || "Draft"}</span>
                  </h2>
                  {invoice.number && (
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", invoice.status === "paid" ? "bg-success-bg text-success" : invoice.status === "void" ? "bg-danger-bg text-danger" : "bg-info-bg text-info")}>
                      {cap(invoice.status)}
                    </span>
                  )}
                  {saveState && <span role="status" className="text-xs text-muted">· {saveState}</span>}
                </div>
                {invoice.status === "paid" && <p className="mt-0.5 text-xs text-success">Paid on {longDate(invoice.paidOn)}.</p>}
                {invoice.status === "void" && <p className="mt-0.5 text-xs text-danger">Void. This number is retired and must not be sent.</p>}
                {invoice.requestId && (
                  <p className="mt-0.5 text-xs text-muted">
                    Drafted from ticket {invoice.requestNumber || ""} ·{" "}
                    <a className="font-medium text-accent hover:underline" href={ticketHref(invoice.requestId)}>Open ticket</a>
                  </p>
                )}
                {presence && <p className="mt-0.5 text-xs text-warn">{presence}</p>}
              </div>
            </div>
            <Button type="button" size="sm" variant="ghost" className="shrink-0 text-muted hover:text-text" onClick={closeSheet}>
              <X className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Close</span>
            </Button>
          </div>
          <div className="cx-actions flex flex-wrap items-center gap-2">
            {!locked && finance && <Button type="button" size="sm" disabled={busy} onClick={() => void run(async () => { await save(); setAsk("issue"); })}>Issue invoice</Button>}
            {invoice.status === "issued" && finance && <Button type="button" size="sm" onClick={() => setAsk("settle")}>Mark paid</Button>}
            {!locked && <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { await save(); toast("Draft saved."); })}>Save draft</Button>}
            <Button type="button" size="sm" variant="secondary" disabled={pdfBusy} onClick={() => void downloadPdf()}>{pdfBusy ? "Generating…" : "Save PDF"}</Button>
            {(invoice.status === "issued" || invoice.status === "paid") && finance && <Button type="button" size="sm" variant="secondary" onClick={() => setAsk("email")}>Email</Button>}
            {hasMoreActions && (
              <Menu.Root>
                <Menu.Trigger asChild>
                  <Button type="button" size="sm" variant="secondary" disabled={busy}>
                    <MoreHorizontal className="h-4 w-4" aria-hidden />
                    <span>More</span>
                  </Button>
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 min-w-44 rounded-lg border border-border bg-surface p-1 shadow-lg">
                    {canCreditOrRepeat && (
                      <Menu.Item onSelect={() => setAsk("credit")} className="flex cursor-pointer items-center rounded-md px-3 py-2 text-sm text-text outline-none data-[highlighted]:bg-surface-2">
                        Credit note
                      </Menu.Item>
                    )}
                    {canCreditOrRepeat && (
                      <Menu.Item onSelect={() => setAsk("repeat")} className="flex cursor-pointer items-center rounded-md px-3 py-2 text-sm text-text outline-none data-[highlighted]:bg-surface-2">
                        Repeat
                      </Menu.Item>
                    )}
                    {canCopy && (
                      <Menu.Item
                        onSelect={async () => {
                          if (dirtyRef.current && !(await askConfirm("This draft has unsaved changes. Leave it without saving?", { title: "Unsaved changes", confirmLabel: "Leave without saving", cancelLabel: "Keep editing", danger: true }))) return;
                          void run(async () => {
                            dirtyRef.current = false;
                            onDirty(false);
                            onSaved(await desk<Invoice>("POST /api/invoices/:id/copy", { params: { id: invoice.id }, unit: unit.id }));
                            toast("Copied into a new draft.");
                          });
                        }}
                        className="flex cursor-pointer items-center rounded-md px-3 py-2 text-sm text-text outline-none data-[highlighted]:bg-surface-2"
                      >
                        Copy
                      </Menu.Item>
                    )}
                    {hasSecondaryGroup && hasDangerGroup && <Menu.Separator className="my-1 h-px bg-border" />}
                    {canVoid && (
                      <Menu.Item onSelect={() => setAsk("void")} className="flex cursor-pointer items-center rounded-md px-3 py-2 text-sm font-medium text-danger outline-none data-[highlighted]:bg-danger-bg">
                        Void
                      </Menu.Item>
                    )}
                    {canDelete && (
                      <Menu.Item onSelect={() => onDelete(invoice)} className="flex cursor-pointer items-center rounded-md px-3 py-2 text-sm font-medium text-danger outline-none data-[highlighted]:bg-danger-bg">
                        Delete
                      </Menu.Item>
                    )}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
            )}
          </div>
          </div>
        </div>

        {/* Invoice sheet body */}
        <div className="mx-auto grid w-full max-w-4xl gap-5">
          <Warnings form={form} settings={issuer} />

          {/* Main invoice paper sheet */}
          <div className="rounded-xl border border-border bg-surface p-5 shadow-sm md:p-8">
            <div className="grid gap-6">
              {/* Document Header: Issuer & Contact */}
          <div className="border-b border-border pb-5">
            <Parties settings={issuer} />
          </div>

          {/* Client & Invoice Details 2-column structured grid */}
          <div className="grid gap-6 xl:grid-cols-2">
            <div className="grid min-w-0 content-start gap-3 rounded-lg border border-border bg-surface-2/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-muted">Bill to</h3>
                {staff && (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="secondary" size="sm" onClick={() => void run(async () => {
                      const saved = await desk<{ clients: KnownClient[]; saved: string }>("PUT /api/clients", { body: { id: form.clientPick, name: form.clientName.trim(), address: form.clientAddress.trim(), tin: form.clientTin.trim(), email: form.clientEmail.trim(), phone: form.clientPhone.trim(), withholdingAgent: form.withholding }, unit: unit.id });
                      onClients(saved.clients);
                      setForm((old) => ({ ...old, clientPick: saved.saved }));
                      toast("Client saved.");
                    })}>Save client</Button>
                    {form.clientPick && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => void run(async () => {
                        const saved = await desk<{ clients: KnownClient[] }>("DELETE /api/clients/:id", { params: { id: form.clientPick }, unit: unit.id });
                        onClients(saved.clients);
                        setForm((old) => ({ ...old, clientPick: "" }));
                        toast("Saved client removed.");
                      })}>Remove</Button>
                    )}
                  </div>
                )}
              </div>
              <Field label="Saved client" htmlFor="inv-client-pick">
                <Select id="inv-client-pick" disabled={locked} value={form.clientPick} onChange={(e) => {
                  const id = e.target.value;
                  const client = clients.find((c) => c.id === id);
                  patch({
                    clientPick: id,
                    ...(client ? { clientName: client.name || "", clientAddress: client.address || "", clientTin: client.tin || "", clientPhone: client.phone || "", clientEmail: client.email || "", withholding: Boolean(client.withholdingAgent) } : {}),
                  });
                }}>
                  <option value="">Type a new client</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Client name" htmlFor="inv-client">
                <Input ref={clientRef} id="inv-client" autoComplete="organization" disabled={locked} value={form.clientName} onChange={(e) => patch({ clientName: e.target.value })} />
              </Field>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3 [&>*]:min-w-0">
                <Field label="TIN" htmlFor="inv-tin">
                  <Input id="inv-tin" autoComplete="off" disabled={locked} value={form.clientTin} onChange={(e) => patch({ clientTin: e.target.value })} />
                </Field>
                <Field label="Phone" htmlFor="inv-phone">
                  <Input id="inv-phone" autoComplete="tel" disabled={locked} value={form.clientPhone} onChange={(e) => patch({ clientPhone: e.target.value })} />
                </Field>
              </div>
              <Field label="Email" htmlFor="inv-email">
                <Input id="inv-email" type="email" autoComplete="email" disabled={locked} value={form.clientEmail} onChange={(e) => patch({ clientEmail: e.target.value })} />
              </Field>
              <Field label="Address" htmlFor="inv-address">
                <Textarea id="inv-address" rows={2} autoComplete="street-address" disabled={locked} value={form.clientAddress} onChange={(e) => patch({ clientAddress: e.target.value })} />
              </Field>
            </div>

            <div className="grid min-w-0 content-start gap-3 rounded-lg border border-border bg-surface-2/50 p-4">
              <h3 className="text-xs font-semibold text-muted">Invoice details</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                <Field label="Supply date" htmlFor="inv-supply">
                  <Input id="inv-supply" type="date" required disabled={locked} value={form.supplyDate} onChange={(e) => {
                    const supplyDate = e.target.value;
                    const days = Number(form.terms || 0);
                    patch({ supplyDate, dueDate: supplyDate && Number.isInteger(days) ? isoPlusDays(supplyDate, days) : form.dueDate });
                  }} />
                </Field>
                <Field label="Supply time" htmlFor="inv-time">
                  <Input id="inv-time" type="time" required disabled={locked} value={form.supplyTime} onChange={(e) => patch({ supplyTime: e.target.value })} />
                </Field>
                <Field label="Due date" htmlFor="inv-due">
                  <Input id="inv-due" type="date" required disabled={locked} value={form.dueDate} onChange={(e) => patch({ dueDate: e.target.value })} />
                </Field>
                <Field label="Terms (days)" htmlFor="inv-terms">
                  <Input id="inv-terms" inputMode="numeric" disabled={locked} value={form.terms} onChange={(e) => {
                    const terms = e.target.value;
                    const days = Number(terms || 0);
                    patch({ terms, dueDate: form.supplyDate && Number.isInteger(days) ? isoPlusDays(form.supplyDate, days) : form.dueDate });
                  }} />
                </Field>
                <Field label="Discount %" htmlFor="inv-discount">
                  <Input id="inv-discount" inputMode="decimal" disabled={locked} value={form.discount} onChange={(e) => patch({ discount: e.target.value })} />
                </Field>
                <Field label="Currency" htmlFor="inv-currency">
                  <Select id="inv-currency" disabled={locked} value={form.currency} onChange={(e) => patch({ currency: e.target.value, fxRate: e.target.value === "GHS" ? "" : form.fxRate })}>
                    <option value="GHS">GHS, Ghana cedis</option>
                    <option value="USD">USD, US dollars</option>
                    <option value="EUR">EUR, euros</option>
                    <option value="GBP">GBP, pounds sterling</option>
                  </Select>
                </Field>
              </div>
              {shownCode !== "GHS" && (
                <Field label={`Cedis for 1 ${shownCode}`} htmlFor="inv-fx" hint={invoice.fx?.rate ? `Fixed when issued: Bank of Ghana rate${invoice.fx.rateDate ? ` of ${invoice.fx.rateDate}` : ""}.` : "Leave blank to use the Bank of Ghana rate on the day it is issued. VAT and the books stay in cedis."}>
                  <Input id="inv-fx" inputMode="decimal" disabled={locked} placeholder={bogRate(rates, shownCode) ? `Today: ${bogRate(rates, shownCode)}` : "Bank of Ghana rate when issued"} value={form.fxRate} onChange={(e) => patch({ fxRate: e.target.value })} />
                </Field>
              )}
              {activeProjects.length > 0 && (
                <Field label="Project" htmlFor="inv-project">
                  <Select
                    id="inv-project"
                    disabled={!staff}
                    value={tagged.data?.projectId || ""}
                    onChange={(e) => {
                      const projectId = e.target.value;
                      void desk("PUT /api/invoices/:id/project", { params: { id: invoice.id }, body: { projectId }, unit: unit.id })
                        .then(() => {
                          qc.setQueryData(["invoice-project", unit.id, invoice.id], { projectId: projectId || null });
                          toast(projectId ? "Project saved." : "Project cleared.");
                        })
                        .catch((err: Error) => toast(err.message, "warn"));
                    }}
                  >
                    <option value="">None</option>
                    {activeProjects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                  </Select>
                </Field>
              )}
            </div>
          </div>

          {/* Line items */}
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-muted">Line items</h3>
              {!locked && (
                <div className="cx-actions flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setAsk("catalogue")}>Add from catalogue</Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => patch((old) => ({ ...old, lines: [...old.lines, { key: crypto.randomUUID(), id: crypto.randomUUID(), catalogueId: null, description: "", quantity: "1", unit: "each", unitPrice: "", includes: [], group: "" }] }))}>Add custom line</Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setAsk("lines")}>Copy lines</Button>
                </div>
              )}
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <Lines form={form} locked={locked} code={shownCode} quoted={quoted} catalogue={catalogue} onChange={setLine} onRemove={(key) => patch((old) => {
                const lines = old.lines.filter((l) => l.key !== key);
                return { ...old, lines: lines.length ? lines : [{ key: crypto.randomUUID(), id: crypto.randomUUID(), catalogueId: null, description: "", quantity: "1", unit: "each", unitPrice: "", includes: [], group: "" }] };
              })} />
            </div>
            {pendingNote && <p className="text-sm text-warn">{pendingNote}</p>}
          </div>

          <Paying form={form} locked={locked} code={shownCode} quoted={quoted} catalogue={catalogue} onIncludes={(key, includes) => setLine(key, { includes })} />

          {/* Footer: Notes & Withholding on left, Totals summary box on right */}
          <div className="grid gap-6 border-t border-border pt-5 xl:grid-cols-12">
            <div className="grid min-w-0 content-start gap-4 xl:col-span-7">
              <Field label="Notes & payment terms" htmlFor="inv-notes">
                <Textarea id="inv-notes" rows={3} disabled={locked} value={form.notes} onChange={(e) => patch({ notes: e.target.value })} />
              </Field>
              <label className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/50 p-3 text-sm" htmlFor="inv-wht">
                <input id="inv-wht" type="checkbox" className="mt-1" checked={form.withholding} disabled={locked} onChange={(e) => patch({ withholding: e.target.checked })} />
                <span>This client is a withholding agent. Show the 7.5% settlement split. The invoice total stays the same.</span>
              </label>
              {quoted?.yearToDate?.over && <p className="text-sm text-warn">{`Issued invoices for this client this year, including this one, come to ${money(quoted.yearToDate.withThis, shownCode)}. Withholding at 7.5% can apply once that passes GHS 2,000. Confirm it with an accountant before you tick the box.`}</p>}
              {!locked && (
                <Field label="Received before issue" htmlFor="inv-received">
                  <Input id="inv-received" inputMode="decimal" disabled={invoice.status === "void"} value={form.received} onChange={(e) => patch({ received: e.target.value })} />
                </Field>
              )}
            </div>
            <div className="min-w-0 xl:col-span-5">
              {totals && (
                <div className="rounded-lg border border-border bg-surface-2 p-4">
                  <TotalsBox totals={totals} code={shownCode} invoice={invoice} form={form} rates={rates} issuerName={issuerName} />
                </div>
              )}
            </div>
          </div>

          {/* Payment instructions & GRA notice */}
          <div className="grid gap-4 border-t border-border pt-5">
            <PayBlock settings={issuer} />
            <p className="text-xs leading-relaxed text-muted">{issuer.vatRegistered
              ? `VAT, NHIL and the GETFund levy are each charged on the taxable value. This is ${issuerName}’s own tax invoice. It is not a GRA certified E-VAT invoice, and it has no QR code or fiscal signature.`
              : `${issuerName} is not registered for VAT. NHIL, the GETFund levy, and VAT are not charged. This is ${issuerName}’s own invoice. It is not a GRA certified E-VAT invoice, and it has no QR code or fiscal signature.`}</p>
          </div>
        </div>
      </div>

      {/* Secondary panels below the invoice paper */}
      {invoice.status !== "draft" && (
        <Receipts invoice={invoice} finance={finance} code={shownCode} onPay={() => setAsk("pay")} onLink={() => setAsk("link")} onReverse={setReverse} />
      )}
      {credits.data && credits.data.creditNotes.length > 0 && (
        <Credits data={credits.data} code={shownCode} invoice={invoice} unit={unit} settings={issuer} />
      )}
      <FilesPanel recordId={invoice.id} unit={unit} email={email} finance={finance} />
      <CommentsPanel recordId={invoice.id} unitId={unit.id} email={email} />
        </div>
      </div>

      {ask === "issue" && totals && (
        <IssueDialog invoice={invoice} totals={totals} code={shownCode} nextNumber={nextNumber} settings={settings} unitId={unit.id} onClose={() => setAsk(null)} onDone={(issued) => { onSaved(issued); setAsk(null); toast(`Issued ${issued.number}.`); }} />
      )}
      {ask === "void" && (
        <Confirm text={`Void ${invoice.number}?`} lead="The number stays in the series and cannot be used again. Issue a new invoice if the charge is still due." accept="Void invoice" onClose={() => setAsk(null)} onAccept={async () => {
          const saved = await desk<Invoice>("POST /api/invoices/:id/void", { params: { id: invoice.id }, unit: unit.id });
          onSaved(saved);
          toast(`${saved.number} is void.`);
        }} />
      )}
      {(ask === "pay" || ask === "settle") && (
        <PaymentDialog invoice={invoice} settle={ask === "settle"} rates={rates} unitId={unit.id} onClose={() => setAsk(null)} onDone={(saved) => { onSaved(saved); setAsk(null); toast(saved.status === "paid" ? `${saved.number} is paid in full.` : `Payment recorded. Balance due ${money(saved.totals?.balanceDue, saved.currency || "GHS")}.`); }} />
      )}
      {reverse && (
        <ReverseDialog invoice={invoice} receipt={reverse} unitId={unit.id} onClose={() => setReverse(null)} onDone={(saved) => { onSaved(saved); setReverse(null); toast("Payment reversed."); }} />
      )}
      {ask === "link" && <PayLinkDialog invoice={invoice} unitId={unit.id} onClose={() => setAsk(null)} />}
      {ask === "email" && <EmailDialog invoice={invoice} unitId={unit.id} pdf={() => pdfBytes(invoice.id)} onClose={() => setAsk(null)} onSent={(sent) => toast(`Emailed ${sent.number} to ${sent.to}${sent.payLink ? " with a payment link" : ""}.`)} />}
      {ask === "credit" && <CreditDialog invoice={invoice} unitId={unit.id} onClose={() => setAsk(null)} onDone={(saved, note) => { onSaved(saved); setAsk(null); toast(note); }} />}
      {ask === "repeat" && <RepeatDialog invoice={invoice} unitId={unit.id} onClose={() => setAsk(null)} />}
      {ask === "lines" && (
        <CopyLinesDialog earlier={earlier.filter((x) => x.id !== invoice.id).slice(0, 50)} unitId={unit.id} onClose={() => setAsk(null)} onCopied={(lines) => {
          const now = form.lines.filter((l) => l.description || l.unitPrice);
          patch({ lines: [...now, ...lines.map((l) => ({ ...blankDraft(l), includes: l.includes || [], group: asGroup(l.group, l.catalogueId || null, catalogue) }))] });
          setAsk(null);
          toast(`Copied ${lines.length} line${lines.length === 1 ? "" : "s"}. Check the prices.`);
        }} />
      )}
      {ask === "catalogue" && (
        <CatalogueDialog catalogue={catalogue} source={catalogueSource} code={shownCode} onClose={() => setAsk(null)} onAdd={(items) => { addLines(items.map(catalogueLine)); setAsk(null); }} />
      )}
    </div>
  );
}

function emptyTotals(): Totals {
  return { subtotal: "0", discountRate: "0", discount: "0", taxable: "0", nhil: "0", getfund: "0", vat: "0", totalTax: "0", vatRegistered: false, gross: "0", withholding: false, remitToGra: "0", payToGileara: "0", amountReceived: "0", balanceDue: "0" };
}

function blankDraft(l: Partial<Line> = {}): DraftLine {
  return { key: crypto.randomUUID(), id: l.id || crypto.randomUUID(), catalogueId: l.catalogueId || null, description: l.description || "", quantity: l.quantity || "1", unit: l.unit || "each", unitPrice: l.unitPrice || "", includes: [], group: "" };
}

function usePresence(id: string, editing: boolean, unitId: string) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    const beat = async () => {
      if (document.hidden) return;
      try {
        const r = await desk<{ others: { name: string; editing: boolean }[] }>("POST /api/presence", { body: { kind: "invoice", id, editing }, unit: unitId });
        if (stopped) return;
        const others = r.others ?? [];
        const line = others.map((o) => `${o.name} ${o.editing ? "is editing this now" : "also has this open"}`).join(" · ");
        const warn = editing && others.some((o) => o.editing) ? ". Agree who changes it, so one of you does not overwrite the other." : "";
        setText(others.length ? line + warn : "");
      } catch { /* never get in the way */ }
    };
    void beat();
    const timer = setInterval(() => void beat(), 20_000);
    return () => {
      stopped = true;
      clearInterval(timer);
      void desk("POST /api/presence", { body: { kind: "invoice", id, leaving: true }, unit: unitId }).catch(() => undefined);
    };
  }, [id, editing, unitId]);
  return text;
}

function Warnings({ form, settings }: { form: FormState; settings: Settings }) {
  const warnings: string[] = [];
  if (!settings.vatRegistered) warnings.push("NHIL, the GETFund levy, and VAT are not added. Turn on VAT registration in Company details after the GRA registration is done.");
  if (!settings.tin) warnings.push("Supplier TIN is blank. Fill in Company details before you send this.");
  if (!form.clientTin.trim() && form.clientName.trim()) warnings.push("Buyer TIN is blank. A sale to another business needs their TIN on the invoice.");
  if (!settings.bankAccountNumber && !settings.momoNumber) warnings.push("There is no bank account or mobile-money number on this invoice yet.");
  if (!warnings.length) return null;
  return (
    <AlertBanner tone="warn" title={warnings.length === 1 ? "Tax & invoice notice" : "Tax & invoice notices"}>
      {warnings.length === 1 ? (
        warnings[0]
      ) : (
        <ul className="list-disc space-y-0.5 pl-4">
          {warnings.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
    </AlertBanner>
  );
}

function Parties({ settings }: { settings: Settings }) {
  const place = addressLines(settings.address || "");
  const phones = phoneLines(settings.phone);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section>
        <h3 className="text-sm font-semibold">From</h3>
        <p className="font-medium">{settings.legalName || "Company name not set"}</p>
        {place.length > 0 && <p className="whitespace-pre-line text-sm text-muted">{place.join("\n")}</p>}
        {settings.tin && <p className="text-sm">TIN <span className="tabular-nums">{settings.tin}</span></p>}
      </section>
      <section className="text-sm">
        {(settings.email || phones.length > 0) && <h3 className="font-semibold">Contact us</h3>}
        {settings.email && <p>{settings.email}</p>}
        {phones.map((phone) => <p key={phone} className="tabular-nums">{phone}</p>)}
      </section>
    </div>
  );
}

function PayBlock({ settings }: { settings: Settings }) {
  const hasBank = Boolean(settings.bankName || settings.bankAccountName || settings.bankAccountNumber || settings.bankBranch);
  const hasWallet = Boolean(settings.momoNumber);
  if (!hasBank && !hasWallet && !settings.email && !phoneLines(settings.phone).length) return <p className="text-sm text-muted">Add a bank account in Company details.</p>;
  return (
    <section>
      <h3 className="text-sm font-semibold">How to pay</h3>
      {hasBank ? (
        <div className="mt-2 text-sm">
          <p className="text-xs text-muted">Bank</p>
          <p>{settings.bankName || "Bank account"}</p>
          {settings.bankBranch && <p>{settings.bankBranch}</p>}
          {settings.bankAccountName && <><p className="mt-2 text-xs text-muted">Account name</p><p>{settings.bankAccountName}</p></>}
          {settings.bankAccountNumber && <><p className="text-xs text-muted">Account number</p><p className="tabular-nums">{settings.bankAccountNumber}</p></>}
        </div>
      ) : !hasWallet ? <p className="text-sm text-muted">Add a bank account in Company details.</p> : null}
      {hasWallet && (
        <div className="mt-3 text-sm">
          <h4 className="font-semibold">Mobile money</h4>
          <p>{settings.momoNetwork || "Mobile money"}</p>
          {settings.momoName && <p>{settings.momoName}</p>}
          <p className="tabular-nums">{formatWallet(settings.momoNumber || "")}</p>
        </div>
      )}
    </section>
  );
}

function Lines({ form, locked, code, quoted, catalogue, onChange, onRemove }: { form: FormState; locked: boolean; code: string; quoted: QuoteResult | null; catalogue: CatalogueItem[]; onChange: (key: string, next: Partial<DraftLine>) => void; onRemove: (key: string) => void }) {
  const amounts = new Map((quoted?.lines ?? []).map((l) => [l.id, l.amount || ""]));
  return (
    <div className="divide-y divide-border bg-surface">
      {form.lines.map((l, i) => {
        const item = catalogue.find((entry) => entry.id === l.catalogueId);
        const amount = amounts.get(l.id) || lineExtension(l.quantity, l.unitPrice);
        const showPrepaid = Boolean(item && item.annualDiscount && l.unitPrice === item.unitPrice && !l.description.includes("12 months prepaid"));
        const showSection = !l.catalogueId && !locked;
        return (
          <div key={l.key} className="grid gap-3 p-3.5 sm:p-4">
            {/* Top row: Full-width description */}
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`line-desc-${l.key}`} className="text-xs font-medium text-muted">
                  Line {i + 1} · Description
                </label>
                {showPrepaid && item && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-accent"
                    onClick={() => {
                      const kept = 100 - Number(item.annualDiscount);
                      const pesewas = Math.round(Number(item.unitPrice) * 100);
                      const next = (Math.round(pesewas * kept / 100) / 100).toFixed(2);
                      onChange(l.key, { description: `${item.description}, 12 months prepaid (${item.annualDiscount}% off the monthly rate)`, quantity: "12", unitPrice: next });
                    }}
                  >
                    {`Apply 12-month prepay (${item.annualDiscount}% off)`}
                  </Button>
                )}
              </div>
              <Textarea
                id={`line-desc-${l.key}`}
                aria-label="Description"
                rows={2}
                placeholder="Describe the item or service…"
                className="min-h-[64px] w-full resize-y"
                disabled={locked}
                value={l.description}
                onChange={(e) => onChange(l.key, { description: e.target.value })}
              />
            </div>

            {/* Bottom row: Structured aligned grid for Category/Type, Qty, Unit, Unit price, Amount, Remove */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end [&>*]:min-w-0">
              {showSection && (
                <div className="col-span-2 grid gap-1 sm:col-span-3">
                  <label htmlFor={`line-section-${l.key}`} className="text-[11px] font-medium text-muted">
                    Category
                  </label>
                  <Select
                    id={`line-section-${l.key}`}
                    aria-label="Section"
                    value={l.group}
                    onChange={(e) => onChange(l.key, { group: e.target.value as Group })}
                  >
                    {GROUPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                </div>
              )}

              <div className={cn("grid gap-1", showSection ? "sm:col-span-2" : "sm:col-span-2")}>
                <label htmlFor={`line-qty-${l.key}`} className="text-[11px] font-medium text-muted">
                  Qty
                </label>
                <Input
                  id={`line-qty-${l.key}`}
                  aria-label="Quantity"
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  disabled={locked}
                  value={l.quantity}
                  onChange={(e) => onChange(l.key, { quantity: e.target.value })}
                />
              </div>

              <div className={cn("grid gap-1", showSection ? "sm:col-span-2" : "sm:col-span-3")}>
                <label htmlFor={`line-unit-${l.key}`} className="text-[11px] font-medium text-muted">
                  Unit
                </label>
                <Input
                  id={`line-unit-${l.key}`}
                  aria-label="Unit"
                  disabled={locked}
                  value={l.unit}
                  onChange={(e) => onChange(l.key, { unit: e.target.value })}
                />
              </div>

              <div className={cn("grid gap-1", showSection ? "sm:col-span-2" : "sm:col-span-3")}>
                <label htmlFor={`line-price-${l.key}`} className="text-[11px] font-medium text-muted">
                  Unit price
                </label>
                <Input
                  id={`line-price-${l.key}`}
                  aria-label="Unit price"
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  disabled={locked}
                  value={l.unitPrice}
                  onChange={(e) => onChange(l.key, { unitPrice: e.target.value })}
                />
              </div>

              <div className={cn("grid gap-1", showSection ? "sm:col-span-2" : locked ? "col-span-2 sm:col-span-4" : "sm:col-span-3")}>
                <span className="text-[11px] font-medium text-muted sm:text-right">Amount</span>
                <div className="flex h-10 items-center justify-end rounded-md border border-border/70 bg-surface-2/60 px-3 text-sm font-semibold tabular-nums text-text">
                  {amount ? money(amount, code) : "–"}
                </div>
              </div>

              {!locked && (
                <div className="col-span-2 flex justify-end sm:col-span-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-10 w-full text-muted hover:bg-danger-bg hover:text-danger sm:w-10 sm:px-0"
                    onClick={() => onRemove(l.key)}
                    aria-label={`Remove line ${i + 1}`}
                    title={`Remove line ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    <span className="sm:hidden">Remove line</span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Paying({ form, locked, code, quoted, catalogue, onIncludes }: { form: FormState; locked: boolean; code: string; quoted: QuoteResult | null; catalogue: CatalogueItem[]; onIncludes: (key: string, includes: string[]) => void }) {
  const amounts = new Map((quoted?.lines ?? []).map((l) => [l.id, l.amount || ""]));
  const buckets = { core: [] as DraftLine[], addon: [] as DraftLine[], retainer: [] as DraftLine[] };
  for (const line of form.lines) {
    const group = asGroup(line.group, line.catalogueId, catalogue);
    if ((group === "core" || group === "addon" || group === "retainer") && (line.description || line.unitPrice)) buckets[group].push(line);
  }
  const used = PAYING.filter(([key]) => buckets[key].length);
  if (!used.length) return null;
  return (
    <section aria-label="What you're paying for">
      <h3 className="text-sm font-semibold">What you're paying for</h3>
      <p className="text-sm text-muted">Each price is for everything listed under it. Those items are not charged one by one.</p>
      {used.map(([key, title]) => {
        const rows = buckets[key];
        const cents = rows.reduce((sum, entry) => {
          const amount = amounts.get(entry.id) || lineExtension(entry.quantity, entry.unitPrice);
          return sum + (amount ? Math.round(Number(amount) * 100) : 0);
        }, 0);
        return (
          <div key={key} className="mt-3">
            <h4 className="text-sm font-semibold">{title}</h4>
            {rows.map((entry) => {
              const amount = amounts.get(entry.id) || lineExtension(entry.quantity, entry.unitPrice);
              const covered = entry.includes;
              const rowsShown = covered.length ? covered : [""];
              return (
                <article key={entry.key} className="mt-2">
                  <div className="flex justify-between gap-3 text-sm font-medium">
                    <span>{entry.description || "Untitled"}</span>
                    <span className="tabular-nums">{amount ? money(amount, code) : "–"}</span>
                  </div>
                  {locked ? (
                    covered.filter(Boolean).length > 0 && <ul className="mt-1 list-disc pl-5 text-sm text-muted">{covered.filter(Boolean).map((sentence, i) => <li key={`${entry.key}-c-${i}`}>{sentence}</li>)}</ul>
                  ) : (
                    <div className="mt-1 grid gap-1">
                      {rowsShown.map((sentence, i) => (
                        <div key={`${entry.key}-${i}`} className="flex gap-2">
                          <Textarea aria-label="What this price covers" rows={2} value={sentence} onChange={(e) => {
                            const next = [...rowsShown];
                            next[i] = e.target.value;
                            onIncludes(entry.key, next);
                          }} />
                          <Button type="button" variant="ghost" size="sm" onClick={() => onIncludes(entry.key, rowsShown.filter((_, n) => n !== i))}>Remove</Button>
                        </div>
                      ))}
                      <Button type="button" variant="ghost" size="sm" onClick={() => onIncludes(entry.key, [...rowsShown, ""])}>Add a line</Button>
                    </div>
                  )}
                </article>
              );
            })}
            {rows.length > 1 && <p className="mt-1 text-sm text-muted">{`Together ${money((cents / 100).toFixed(2), code)}`}</p>}
          </div>
        );
      })}
    </section>
  );
}

function TotalsBox({ totals, code, invoice, form, rates, issuerName }: { totals: Totals; code: string; invoice: Invoice; form: FormState; rates?: Record<string, number>; issuerName: string }) {
  const rate = Number(totals.discountRate);
  const rows: [string, string][] = [["Subtotal", money(totals.subtotal, code)], ["Discount", percentText(totals.discountRate)]];
  if (rate > 0) rows.push(["Price after discount", money(totals.taxable, code)]);
  if (totals.vatRegistered) {
    if (!(rate > 0)) rows.push(["Taxable value", money(totals.taxable, code)]);
    rows.push(["NHIL 2.5%", money(totals.nhil, code)], ["GETFund levy 2.5%", money(totals.getfund, code)], ["VAT 15%", money(totals.vat, code)], ["Total NHIL, GETFund levy and VAT", money(totals.totalTax, code)]);
  }
  if (!(rate > 0) || totals.vatRegistered) rows.push(["Amount payable", money(totals.gross, code)]);
  if (totals.withholding) rows.push(["Remit to the GRA", money(totals.remitToGra, code)], [`Pay ${issuerName}`, money(totals.payToGileara, code)]);
  if (Number(totals.amountReceived) > 0) rows.push(["Received", money(totals.amountReceived, code)], ["Balance due", money(totals.balanceDue, code)]);
  if (code !== "GHS") {
    const fx = Number((invoice.fx && invoice.fx.rate) || form.fxRate.replace(/,/g, "") || bogRate(rates, code) || 0);
    if (fx > 0) {
      const g = invoice.totalsGhs;
      rows.push([`In cedis at ${fx} (${invoice.fx ? "fixed" : "for now"})`, cedis(g ? g.gross : Number(totals.gross) * fx)]);
      if (totals.vatRegistered) rows.push(["Of which tax in cedis", cedis(g ? g.totalTax : Number(totals.totalTax) * fx)]);
    }
  }
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => {
        const strong = label === "Amount payable" || label === "Balance due";
        return (
          <span key={label} className={cn("contents", strong && "text-text")}>
            <dt className={cn(strong ? "border-t border-border pt-2 font-semibold text-text" : "text-muted")}>{label}</dt>
            <dd className={cn("text-right tabular-nums", strong ? "border-t border-border pt-2 text-base font-bold text-text" : "font-medium text-text")}>{value}</dd>
          </span>
        );
      })}
    </dl>
  );
}

function Receipts({ invoice, finance, code, onPay, onLink, onReverse }: { invoice: Invoice; finance: boolean; code: string; onPay: () => void; onLink: () => void; onReverse: (r: Receipt) => void }) {
  const totals = invoice.totals;
  const gross = Number(totals?.gross || 0);
  const got = Number(totals?.amountReceived || 0);
  const balance = Number(totals?.balanceDue ?? gross - got);
  const receipts = invoice.receipts || [];
  const live = receipts.filter((r) => !r.reversed);
  let summary = invoice.status === "void"
    ? `Void. ${live.length ? `${money(got, code)} was received before it was voided.` : "Nothing was received."}`
    : balance <= 0
      ? `Paid in full: ${money(got, code)} in ${live.length === 1 ? "one payment" : `${live.length} payments`}.`
      : `${money(got, code)} received of ${money(gross, code)}. Balance due ${money(balance, code)}.`;
  if (Number(invoice.amountCredited || 0) > 0 && invoice.status !== "void") summary += ` Credit notes took off ${money(invoice.amountCredited, code)}.`;
  const canRecord = invoice.status === "issued" && finance;
  return (
    <section aria-labelledby="receipts-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="receipts-title" className="text-sm font-semibold">Payments received</h3>
          <p className="text-sm text-muted">{summary}</p>
        </div>
        {canRecord && (
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onLink}>Payment link</Button>
            <Button type="button" size="sm" onClick={onPay}>Record a payment</Button>
          </div>
        )}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded bg-surface-2" aria-hidden><span className="block h-full bg-accent" style={{ width: `${gross > 0 ? Math.min(100, (got / gross) * 100) : 0}%` }} /></div>
      {receipts.length === 0 ? <p className="mt-2 text-sm text-muted">No payments recorded yet.</p> : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left text-xs text-muted">{["Date received", "Method", "Reference", "Recorded by", "Amount", ""].map((h) => <th key={h || "act"} className={cn("py-2 pr-3 font-medium", h === "Amount" && "text-right")}>{h}</th>)}</tr></thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.id} className={cn("border-b border-border last:border-0", r.reversed && "text-muted")}>
                  <td className="py-2 pr-3">{shortDate(r.receivedOn)}{r.note && <span className="block text-xs text-muted">{r.note}</span>}</td>
                  <td className="py-2 pr-3">{r.methodLabel}</td>
                  <td className="py-2 pr-3">{r.reference || "–"}{r.reversed && <span className="block text-xs">Reversed: {r.reversalReason}</span>}</td>
                  <td className="py-2 pr-3">{r.recordedByName || r.recordedBy}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(r.amount, code)}</td>
                  <td className="py-2 text-right">
                    {r.reversed ? <Badge tone="warn" title={`${r.reversalReason} (${r.reversedByName || r.reversedBy})`}>Reversed</Badge> : invoice.status !== "void" && finance ? <Button type="button" variant="ghost" size="sm" onClick={() => onReverse(r)}>Reverse</Button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Credits({ data, code, invoice, unit, settings }: { data: CreditList; code: string; invoice: Invoice; unit: Unit; settings: Settings }) {
  const pdf = async (c: Credit) => {
    const rows = [["Value before tax", Number(c.taxable).toFixed(2)]];
    if (Number(c.tax) > 0) rows.push(["NHIL", c.nhil], ["GETFund levy", c.getfund], ["VAT", c.vat]);
    const [logo, icon] = await Promise.all([unitImage(unit.id, "logo"), unitImage(unit.id, "icon")]);
    const bytes = await renderDocPdf({
      company: { legalName: settings.legalName || unit.name, tin: settings.tin, address: settings.address, phone: String(settings.phone || "").split(/\n/)[0], email: settings.email },
      icon: logo || icon,
      title: "Credit note",
      subtitle: `${c.number} · on invoice ${invoice.number}`,
      facts: [["Credit note", c.number], ["Date", longDate(c.issuedOn)], ["Invoice", `${invoice.number} of ${longDate(invoice.issuedOn)}`], ["Client", invoice.client.name || ""], ["Client TIN", invoice.client.tin || "-"], ["Reason", c.reason]],
      tables: [{ headers: ["", code], align: ["l", "r"], widths: [4, 1.4], rows, footer: [["Total credited", c.amount]] }],
      notes: [Number(c.refund) > 0 ? `${code} ${c.refund} of this was refunded to the client${c.refundReference ? ` (${c.refundReference})` : ""}. The rest reduces what is owed on ${invoice.number}.` : `This reduces what is owed on ${invoice.number}.`],
      signatures: ["Authorised by"],
    });
    const where = await saveBlob(pdfBlob(bytes), `${c.number}.pdf`, folderFor(unit, "Invoices"));
    toast(desktop ? `Saved and opened ${where}.` : `Downloaded ${c.number}.pdf.`);
  };
  return (
    <section>
      <h3 className="text-sm font-semibold">Credit notes</h3>
      <p className="text-sm text-muted">{data.creditNotes.length === 1 ? "One credit note" : `${data.creditNotes.length} credit notes`}. {Number(data.creditable) > 0 ? `Up to ${money(data.creditable, code)} can still be credited.` : "Credited in full."}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-xs text-muted">{["Credit note", "Date", "Reason", "Amount", "Refunded", ""].map((h) => <th key={h || "pdf"} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {data.creditNotes.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <td className="py-2 pr-3">{c.number}</td>
                <td className="py-2 pr-3">{longDate(c.issuedOn)}</td>
                <td className="py-2 pr-3">{c.reason}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{money(c.amount, code)}</td>
                <td className="py-2 pr-3 text-right">{Number(c.refund) > 0 ? `${money(c.refund, code)} (${(PAY_METHODS.find(([k]) => k === c.refundMethod) || [, c.refundMethod])[1]}${c.refundReference ? `, ${c.refundReference}` : ""})` : "-"}</td>
                <td className="py-2 text-right"><Button type="button" variant="ghost" size="sm" onClick={() => void pdf(c).catch((e: Error) => toast(e.message, "warn"))}>PDF</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Confirm({ text, lead, accept, onClose, onAccept }: { text: string; lead: string; accept: string; onClose: () => void; onAccept: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title={text}
      description={lead}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="danger" loading={busy} onClick={() => { setBusy(true); void onAccept().then(onClose).catch((e: Error) => { setProblem(e.message); setBusy(false); }); }}>{accept}</Button>
        </>
      }
    >
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : <p className="text-sm text-muted">This action cannot be undone.</p>}
    </Dialog>
  );
}

function IssueDialog({ invoice, totals, code, nextNumber, settings, unitId, onClose, onDone }: { invoice: Invoice; totals: Totals; code: string; nextNumber: string; settings: Settings; unitId: string; onClose: () => void; onDone: (invoice: Invoice) => void }) {
  const missing = [!settings.tin && !(invoice.issuer && invoice.issuer.tin) ? "Your TIN is blank" : "", !invoice.client.tin ? "the buyer TIN is blank" : ""].filter(Boolean);
  const warning = missing.length === 0 ? "" : missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")}, and ${missing.at(-1)}`;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title="Issue this invoice?"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" loading={busy} onClick={() => {
            setBusy(true);
            void desk<Invoice>("POST /api/invoices/:id/issue", { params: { id: invoice.id }, unit: unitId })
              .then(onDone)
              .catch((e: Error) => { setProblem(e.message.startsWith("Can't reach the server") ? "Can't reach the server. The invoice was not issued." : e.message); setBusy(false); });
          }}>Issue invoice</Button>
        </>
      }
    >
      <p className="whitespace-pre-line text-sm text-muted">{`${invoice.client.name || ""}\nAmount payable ${money(totals.gross, code)}\n\nThe server assigns the next number now (likely ${nextNumber}; someone else may issue first). It cannot be reused, even if you void the invoice.${warning ? `\n\n${warning}. You can still issue it, but do not send it like this.` : ""}`}</p>
      {problem && <p role="alert" className="mt-3 text-sm text-danger">{problem}</p>}
    </Dialog>
  );
}

function PaymentDialog({ invoice, settle, rates, unitId, onClose, onDone }: { invoice: Invoice; settle: boolean; rates?: Record<string, number>; unitId: string; onClose: () => void; onDone: (invoice: Invoice) => void }) {
  const balance = Number(invoice.totals?.balanceDue ?? invoice.totals?.gross ?? 0);
  const code = invoice.currency || "GHS";
  const [values, setValues] = useState({ receivedOn: todayLocal(), amount: balance.toFixed(2), rate: bogRate(rates, code), method: "bank", reference: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    const body = { ...values, amount: values.amount.trim().replace(/,/g, ""), rate: values.rate.trim().replace(/,/g, "") };
    void desk<Invoice>("POST /api/invoices/:id/payments", { params: { id: invoice.id }, body, unit: unitId })
      .then(onDone)
      .catch((err: Error) => { setProblem(err.message); setBusy(false); });
  };
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(next) => !next && onClose()}
      title={settle ? `Mark ${invoice.number} paid` : `Record a payment on ${invoice.number}`}
      description={settle ? `Records the balance of ${money(balance, code)} as the last payment. The invoice becomes paid on that date.` : `${invoice.client.name || "The client"} still owes ${money(balance, code)}. This records money you have received; it does not collect it.`}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-payment-form" loading={busy}>{settle ? "Mark paid" : "Record payment"}</Button>
        </>
      }
    >
      <form id="inv-payment-form" onSubmit={submit} className="grid gap-3">
        <Field label="Date received" htmlFor="pay-date"><Input id="pay-date" type="date" required max={todayLocal()} value={values.receivedOn} onChange={(e) => setValues({ ...values, receivedOn: e.target.value })} /></Field>
        <Field label={`Amount (${code})`} htmlFor="pay-amount"><Input id="pay-amount" inputMode="decimal" required readOnly={settle} autoFocus={!settle} value={values.amount} onChange={(e) => setValues({ ...values, amount: e.target.value })} /></Field>
        {code !== "GHS" && <Field label={`Cedis for 1 ${code} on the day it arrived`} htmlFor="pay-rate" hint={`The invoice was issued at ${invoice.fx ? invoice.fx.rate : "its rate"}. The difference is an exchange gain or loss in the books.`}><Input id="pay-rate" inputMode="decimal" required value={values.rate} onChange={(e) => setValues({ ...values, rate: e.target.value })} /></Field>}
        <Field label="How it was paid" htmlFor="pay-method"><Select id="pay-method" value={values.method} onChange={(e) => setValues({ ...values, method: e.target.value })}>{PAY_METHODS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</Select></Field>
        <Field label="Reference" htmlFor="pay-ref" hint="So the payment can be found on the statement later."><Input id="pay-ref" maxLength={80} placeholder="Bank or MoMo transaction ID, cheque number" value={values.reference} onChange={(e) => setValues({ ...values, reference: e.target.value })} /></Field>
        <Field label="Note (optional)" htmlFor="pay-note"><Input id="pay-note" maxLength={200} value={values.note} onChange={(e) => setValues({ ...values, note: e.target.value })} /></Field>
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      </form>
    </Dialog>
  );
}

function ReverseDialog({ invoice, receipt, unitId, onClose, onDone }: { invoice: Invoice; receipt: Receipt; unitId: string; onClose: () => void; onDone: (invoice: Invoice) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title="Reverse this payment?"
      description={`${money(receipt.amount, invoice.currency || "GHS")} on ${longDate(receipt.receivedOn)} by ${receipt.methodLabel.toLowerCase()}. It stays in the list, marked reversed, and the balance goes back up.`}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-reverse-form" variant="danger" loading={busy}>Reverse payment</Button>
        </>
      }
    >
      <form id="inv-reverse-form" onSubmit={(e) => { e.preventDefault(); setBusy(true); void desk<Invoice>("POST /api/invoices/:id/payments/:receiptId/reverse", { params: { id: invoice.id, receiptId: receipt.id }, body: { reason: reason.trim() }, unit: unitId }).then(onDone).catch((err: Error) => { setProblem(err.message); setBusy(false); }); }} className="grid gap-3">
        <Field label="Why" htmlFor="rev-why"><Textarea id="rev-why" required maxLength={200} placeholder="Cheque bounced, recorded on the wrong invoice…" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      </form>
    </Dialog>
  );
}

function PayLinkDialog({ invoice, unitId, onClose }: { invoice: Invoice; unitId: string; onClose: () => void }) {
  const status = useQuery({ queryKey: ["pay-link", unitId, invoice.id], queryFn: () => desk<{ active: boolean; attempts: { at: string; amount: string; status: string; channel?: string; note?: string }[] }>("GET /api/invoices/:id/pay-link", { params: { id: invoice.id }, unit: unitId }) });
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const active = status.data?.active && !url.startsWith("Withdrawn");
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(next) => !next && onClose()}
      title={`Pay ${invoice.number} online`}
      description="Send this link to the client by email or WhatsApp. They pay the balance due with mobile money or a card, and the payment is recorded here by itself. Making a new link stops the old one working."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
          <div className="flex flex-wrap items-center gap-2">
            {(active || status.data?.active) && !url.startsWith("Withdrawn") && (
              <Button type="button" variant="secondary" onClick={() => void desk("POST /api/invoices/:id/pay-link/revoke", { params: { id: invoice.id }, body: {}, unit: unitId }).then(() => { setUrl("Withdrawn. The link no longer works."); setNote(""); }).catch((e: Error) => setNote(e.message))}>
                Withdraw link
              </Button>
            )}
            {!url.startsWith("http") && (
              <Button type="button" loading={busy} onClick={() => { setBusy(true); void desk<{ url: string }>("POST /api/invoices/:id/pay-link", { params: { id: invoice.id }, body: {}, unit: unitId }).then((made) => { setUrl(made.url); setNote("Link ready. Copy it and send it to the client."); }).catch((e: Error) => setNote(e.message)).finally(() => setBusy(false)); }}>
                {status.data?.active ? "Make a new link" : "Make link"}
              </Button>
            )}
            {url.startsWith("http") && (
              <Button type="button" onClick={() => void navigator.clipboard.writeText(url).then(() => setNote("Copied.")).catch(() => setNote("Select the link and copy it."))}>
                Copy link
              </Button>
            )}
          </div>
        </>
      }
    >
      <Input readOnly value={url || (status.data?.active ? "A link was made earlier. Make a new one to copy it again." : "No link yet.")} />
      {note && <p role="status" className="mt-2 text-sm text-muted">{note}</p>}
      {status.data && status.data.attempts.length > 0 && (
        <div className="mt-3">
          <h3 className="text-sm font-semibold">Online payments started</h3>
          <ul className="mt-1 text-sm text-muted">{status.data.attempts.map((a) => <li key={`${a.at}-${a.amount}`}>{`${String(a.at).slice(0, 16).replace("T", " ")} · GHS ${Number(a.amount).toFixed(2)} · ${a.status}${a.channel ? ` (${a.channel.replace("_", " ")})` : ""}${a.note ? ` · ${a.note}` : ""}`}</li>)}</ul>
        </div>
      )}
    </Dialog>
  );
}

function EmailDialog({ invoice, unitId, pdf, onClose, onSent }: { invoice: Invoice; unitId: string; pdf: () => Promise<Uint8Array>; onClose: () => void; onSent: (sent: { number: string; to: string; payLink?: boolean }) => void }) {
  const draft = useQuery({ queryKey: ["invoice-email", unitId, invoice.id], queryFn: () => desk<{ draft: { to: string; text: string; replyTo?: string; number: string; canPayOnline?: boolean }; emails: { sentAt: string; kind: string; to: string; status: string; openedAt?: string | null }[] }>("GET /api/invoices/:id/email", { params: { id: invoice.id }, query: { kind: "invoice" }, unit: unitId }) });
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [note, setNote] = useState("");
  const [pay, setPay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!draft.data) return;
    setTo(draft.data.draft.to || "");
    setPay(Boolean(draft.data.draft.canPayOnline));
  }, [draft.data]);
  const d = draft.data?.draft;
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(next) => !next && onClose()}
      title={d ? `Email ${d.number} to the client` : "Email to client"}
      description={d ? `Replies go to ${d.replyTo || "the company's email address in Settings"}. The invoice PDF is attached.` : undefined}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-email-form" loading={busy} disabled={!d || !to.trim()}>Send</Button>
        </>
      }
    >
      {draft.isLoading && <p className="text-sm text-muted">Loading…</p>}
      {draft.error && <p className="text-sm text-danger">{(draft.error as Error).message}</p>}
      {d && (
        <form id="inv-email-form" className="grid gap-3" onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setProblem("Sending…");
          void (async () => {
            const bytes = await pdf();
            const sent = await desk<{ number: string; to: string; payLink?: boolean }>("POST /api/invoices/:id/email", { params: { id: invoice.id }, body: { kind: "invoice", to: to.trim(), cc: cc.trim(), note: note.trim(), payLink: pay, pdf: bytesToBase64(bytes), fileName: `${invoice.number}.pdf` }, unit: unitId });
            onSent(sent);
            onClose();
          })().catch((err: Error) => { setProblem(err.message); setBusy(false); });
        }}>
          <Field label="Send to" htmlFor="em-to"><Input id="em-to" type="email" required placeholder="accounts@client.com" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Copy to (optional, up to five, separated by commas)" htmlFor="em-cc"><Input id="em-cc" autoComplete="off" maxLength={500} placeholder="e.g. md@client.com, procurement@client.com" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
          <Field label="Your note" htmlFor="em-note"><Textarea id="em-note" rows={2} maxLength={1000} placeholder="Optional: a line of your own, added to the message" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {d.canPayOnline && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={pay} onChange={(e) => setPay(e.target.checked)} /> Include a Pay online button (mobile money, card or bank). A new link replaces any earlier one.</label>}
          <h3 className="text-sm font-semibold">The message</h3>
          <pre className="whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-xs">{d.text}</pre>
          {draft.data && draft.data.emails.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Sent before</h3>
              <ul className="text-xs text-muted">{draft.data.emails.map((item) => <li key={`${item.sentAt}-${item.to}`}>{`${String(item.sentAt).slice(0, 16).replace("T", " ")} · ${item.kind} to ${item.to} · ${item.status === "failed" ? "not sent" : item.openedAt ? `opened ${String(item.openedAt).slice(0, 16).replace("T", " ")}` : "not seen opened yet"}`}</li>)}</ul>
            </div>
          )}
          {problem && <p role="status" className="text-sm text-muted">{problem}</p>}
        </form>
      )}
    </Dialog>
  );
}

function CreditDialog({ invoice, unitId, onClose, onDone }: { invoice: Invoice; unitId: string; onClose: () => void; onDone: (invoice: Invoice, note: string) => void }) {
  const data = useQuery({ queryKey: ["invoice-credits", unitId, invoice.id, "raise"], queryFn: () => desk<CreditList>("GET /api/invoices/:id/credit-notes", { params: { id: invoice.id }, unit: unitId }) });
  const [full, setFull] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [refundMethod, setRefundMethod] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const code = invoice.currency || "GHS";
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(next) => !next && onClose()}
      title="Raise a credit note"
      description={data.data ? `Takes back all or part of ${invoice.number} with its own number, instead of voiding it. Up to ${money(data.data.creditable, code)} can be credited; the client still owes ${money(data.data.outstanding, code)}. Anything credited above what they owe is refunded to them.` : "Loading…"}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-credit-form" loading={busy} disabled={!data.data}>Raise credit note</Button>
        </>
      }
    >
      {data.data && (
        <form id="inv-credit-form" className="grid gap-3" onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void desk<Credit>("POST /api/invoices/:id/credit-notes", { params: { id: invoice.id }, body: { full, amount: amount.trim().replace(/,/g, ""), reason: reason.trim(), date, refundMethod, refundReference: refundReference.trim() }, unit: unitId })
            .then(async (made) => {
              const fresh = await desk<Invoice>("GET /api/invoices/:id", { params: { id: invoice.id }, unit: unitId });
              onDone(fresh, `${made.number} raised for ${money(made.amount, code)}${Number(made.refund) > 0 ? `, with ${money(made.refund, code)} refunded` : ""}.`);
            })
            .catch((err: Error) => { setProblem(err.message); setBusy(false); });
        }}>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />{`Credit everything that is left (${money(data.data.creditable, code)})`}</label>
          <Field label={`Or the amount to credit, tax included (${code})`} htmlFor="cn-amount"><Input id="cn-amount" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Why" htmlFor="cn-why"><Input id="cn-why" required maxLength={300} placeholder="e.g. two days of work not delivered" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Field label="Date" htmlFor="cn-date"><Input id="cn-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <h3 className="text-sm font-semibold">If part of it was already paid</h3>
          <Field label="How the refund was paid back" htmlFor="cn-method"><Select id="cn-method" value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}><option value="">Not refunded yet / nothing to refund</option>{PAY_METHODS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</Select></Field>
          <Field label="Refund reference" htmlFor="cn-ref"><Input id="cn-ref" maxLength={80} value={refundReference} onChange={(e) => setRefundReference(e.target.value)} /></Field>
          {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
        </form>
      )}
    </Dialog>
  );
}

function RepeatDialog({ invoice, unitId, onClose }: { invoice: Invoice; unitId: string; onClose: () => void }) {
  const existing = useQuery({
    queryKey: ["recurring", unitId],
    queryFn: () => desk<{ schedules: { sourceInvoiceId: string; active: boolean; everyLabel: string; nextOn: string; startsOn: string; autoIssue: boolean }[] }>("GET /api/recurring", { unit: unitId }),
  });
  const found = existing.data?.schedules.find((s) => s.sourceInvoiceId === invoice.id && s.active);
  const start = new Date(`${todayLocal()}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() + 1);
  const [every, setEvery] = useState("month");
  const [startOn, setStartOn] = useState(start.toISOString().slice(0, 10));
  const [endsOn, setEndsOn] = useState("");
  const [autoIssue, setAutoIssue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!found) return;
    toast(`${invoice.number} already repeats ${found.everyLabel.toLowerCase()}; the next is on ${longDate(found.nextOn)}. Change it under Client statements.`);
    onClose();
  }, [found, invoice.number, onClose]);
  if (!existing.data || found) return null;
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title={`Repeat ${invoice.number}`}
      description="A new invoice with the same client, lines and terms is made on each date, dated that day. Finance is told each time."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-repeat-form" loading={busy}>Repeat it</Button>
        </>
      }
    >
      <form id="inv-repeat-form" className="grid gap-3" onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void desk<{ everyLabel: string; startsOn: string; autoIssue: boolean }>("POST /api/recurring", { body: { every, startOn, endsOn, autoIssue, sourceInvoiceId: invoice.id }, unit: unitId })
          .then((made) => { toast(`${invoice.number} will repeat ${made.everyLabel.toLowerCase()} from ${longDate(made.startsOn)}${made.autoIssue ? ", issued automatically" : ", as drafts"}.`); onClose(); })
          .catch((err: Error) => { setProblem(err.message); setBusy(false); });
      }}>
        <Field label="How often" htmlFor="rp-every"><Select id="rp-every" value={every} onChange={(e) => setEvery(e.target.value)}><option value="month">Every month</option><option value="quarter">Every quarter</option><option value="year">Every year</option></Select></Field>
        <Field label="First new invoice on" htmlFor="rp-start"><Input id="rp-start" type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} /></Field>
        <Field label="Last date (optional)" htmlFor="rp-end"><Input id="rp-end" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={autoIssue} onChange={(e) => setAutoIssue(e.target.checked)} /> Issue it straight away (otherwise it waits as a draft for you to check)</label>
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      </form>
    </Dialog>
  );
}

function CopyLinesDialog({ earlier, unitId, onClose, onCopied }: { earlier: InvoiceRow[]; unitId: string; onClose: () => void; onCopied: (lines: Line[]) => void }) {
  const [id, setId] = useState(earlier[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (!earlier.length) {
    return (
      <Dialog
        open
        size="sm"
        onOpenChange={(next) => !next && onClose()}
        title="Copy lines from an earlier invoice"
        description="There is no earlier invoice to copy from yet."
        footer={<Button type="button" variant="secondary" onClick={onClose}>Close</Button>}
      >
        <p className="text-sm text-muted">Create and save an invoice first before copying lines.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(next) => !next && onClose()}
      title="Copy lines from an earlier invoice"
      description="Its lines are added after the ones you have. Prices come across as they were; change them if they moved."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="inv-copy-lines-form" loading={busy}>Copy lines</Button>
        </>
      }
    >
      <form id="inv-copy-lines-form" className="grid gap-3" onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void desk<Invoice>("GET /api/invoices/:id", { params: { id }, unit: unitId }).then((inv) => {
          const lines = (inv.lines || []).filter((l) => l.description).map((l) => ({ ...l, id: crypto.randomUUID() }));
          if (!lines.length) throw new Error("That invoice has no lines to copy.");
          onCopied(lines);
        }).catch((err: Error) => { setProblem(err.message); setBusy(false); });
      }}>
        <Field label="Invoice" htmlFor="copy-id"><Select id="copy-id" value={id} onChange={(e) => setId(e.target.value)}>{earlier.map((x) => <option key={x.id} value={x.id}>{`${x.number || "Draft"} · ${x.clientName || "no client"} · ${money(x.gross, x.currency || "GHS")}`}</option>)}</Select></Field>
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      </form>
    </Dialog>
  );
}

function CatalogueDialog({ catalogue, source, code, onClose, onAdd }: { catalogue: CatalogueItem[]; source: string; code: string; onClose: () => void; onAdd: (items: CatalogueItem[]) => void }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const rows = catalogue.filter((item) => !needle || `${item.package} ${item.name} ${item.description} ${(item.includes || []).join(" ")}`.toLowerCase().includes(needle));
  let packageName = "";
  const paired = (item: CatalogueItem) => {
    if (item.group !== "core") return null;
    const head = item.description.split(" – ")[0];
    if (!head) return null;
    return catalogue.find((other) => other.group === "retainer" && other.package === item.package && other.description.startsWith(`${head} —`)) || null;
  };
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(next) => !next && onClose()}
      title="Add from the catalogue"
      description={source || "Premium work and quotes are a custom line."}
      footer={<Button type="button" variant="secondary" onClick={onClose}>Close</Button>}
    >
      <Field label="Search" htmlFor="cat-search"><Input id="cat-search" type="search" autoFocus placeholder="Retainer, branch, WhatsApp" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} /></Field>
      <div className="mt-3 grid max-h-80 gap-2 overflow-y-auto">
        {rows.map((item) => {
          const heading = item.package !== packageName ? (packageName = item.package || "", item.package) : "";
          const partner = paired(item);
          return (
            <div key={item.id}>
              {heading && <p className="text-xs font-semibold text-muted">{heading}</p>}
              <button type="button" className="flex w-full items-start justify-between gap-3 rounded px-2 py-1 text-left text-sm hover:bg-surface-2" onClick={() => onAdd([item])}>
                <span>{item.name}{item.annualDiscount ? <small className="block text-xs text-muted">{`${item.annualDiscount}% off if prepaid for 12 months`}</small> : null}{item.includes && item.includes.length ? <small className="block text-xs text-muted">Shows what this price covers</small> : null}</span>
                <span className="whitespace-nowrap tabular-nums">{`${money(item.unitPrice, code)} / ${item.unit}`}</span>
              </button>
              {partner && <Button type="button" variant="ghost" size="sm" onClick={() => onAdd([item, partner])}>Add with monthly retainer</Button>}
            </div>
          );
        })}
        {!rows.length && <p className="text-sm text-muted">Nothing in the catalogue matches that.</p>}
      </div>
    </Dialog>
  );
}

function Wizard({ unitId, clients, catalogue, terms, invoices, onClose, onSkip, onDone }: { unitId: string; clients: KnownClient[]; catalogue: CatalogueItem[]; terms: string; invoices: InvoiceRow[]; onClose: () => void; onSkip: () => void; onDone: (invoice: Invoice, clients?: KnownClient[]) => void }) {
  const [clientId, setClientId] = useState("");
  const [client, setClient] = useState({ name: "", address: "", tin: "", phone: "", email: "" });
  const [saveClient, setSaveClient] = useState(false);
  const [withholding, setWithholding] = useState(false);
  const [lines, setLines] = useState<{ key: string; description: string; qty: string; unitPrice: string; unit: string; catalogueId?: string | null; includes?: string[]; group?: string }[]>([]);
  const [supplyDate, setSupplyDate] = useState(todayLocal());
  const [termDays, setTermDays] = useState(terms);
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [catQ, setCatQ] = useState("");
  const [copy, setCopy] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const subtotal = lines.reduce((t, l) => {
    const q = Number(String(l.qty || "").replace(/,/g, ""));
    const u = Number(String(l.unitPrice || "").replace(/,/g, ""));
    return t + (Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) / 100 : 0);
  }, 0);

  const finish = async () => {
    setProblem("");
    setBusy(true);
    try {
      const blank = await desk<Invoice>("POST /api/invoices", { unit: unitId });
      const keptLines = lines.filter((l) => l.description.trim() || l.unitPrice);
      const payload = {
        expectedUpdatedAt: blank.updatedAt,
        id: blank.id,
        client: { ...client, name: client.name.trim() },
        lines: keptLines.map((l) => ({ id: crypto.randomUUID(), catalogueId: l.catalogueId || null, description: l.description.trim(), quantity: String(l.qty).replace(/,/g, "") || "1", unit: l.unit || "each", unitPrice: String(l.unitPrice).replace(/,/g, ""), includes: l.includes || [], group: l.group || "" })),
        discountRate: String(discount || "0"),
        amountReceived: "0",
        withholdingAgent: withholding,
        supplyDate,
        supplyTime: "09:00",
        dueDate: isoPlusDays(supplyDate, Number(termDays)),
        paymentTermsDays: Number(termDays),
        notes: notes.trim(),
      };
      const saved = await desk<Invoice>("PUT /api/invoices/:id", { params: { id: blank.id }, body: payload, unit: unitId });
      let nextClients: KnownClient[] | undefined;
      if (saveClient && !clientId) {
        const kept = await desk<{ clients: KnownClient[] }>("PUT /api/clients", { body: { ...payload.client, withholdingAgent: withholding }, unit: unitId }).catch(() => null);
        if (kept) nextClients = kept.clients;
      }
      onDone(saved, nextClients);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const steps: StepModalStep[] = [
    {
      id: "client",
      title: "Client",
      subtitle: "Who is this invoice for? Pick a saved client, or type a new one.",
      validate: () => (!client.name.trim() ? "Enter the client's name." : null),
      content: (
        <div className="grid gap-3">
          {clients.length > 0 && (
            <Field label="Saved client" htmlFor="wiz-client">
              <Select id="wiz-client" value={clientId} onChange={(e) => {
                const id = e.target.value;
                setClientId(id);
                const c = clients.find((x) => x.id === id);
                setClient(c ? { name: c.name || "", address: c.address || "", tin: c.tin || "", phone: c.phone || "", email: c.email || "" } : { name: "", address: "", tin: "", phone: "", email: "" });
                setWithholding(Boolean(c?.withholdingAgent));
              }}>
                <option value="">A new client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Client name" htmlFor="wiz-name"><Input id="wiz-name" required maxLength={160} autoComplete="organization" autoFocus value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="TIN" htmlFor="wiz-tin" hint="Needed if the client claims VAT or withholds tax."><Input id="wiz-tin" value={client.tin} onChange={(e) => setClient({ ...client, tin: e.target.value })} /></Field>
            <Field label="Phone" htmlFor="wiz-phone"><Input id="wiz-phone" type="tel" value={client.phone} onChange={(e) => setClient({ ...client, phone: e.target.value })} /></Field>
          </div>
          <Field label="Email" htmlFor="wiz-email"><Input id="wiz-email" type="email" value={client.email} onChange={(e) => setClient({ ...client, email: e.target.value })} /></Field>
          <Field label="Address" htmlFor="wiz-address"><Textarea id="wiz-address" rows={2} value={client.address} onChange={(e) => setClient({ ...client, address: e.target.value })} /></Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={withholding} onChange={(e) => setWithholding(e.target.checked)} /> This client is a withholding agent (shows the 7.5% settlement split).</label>
          {!clientId && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={saveClient} onChange={(e) => setSaveClient(e.target.checked)} /> Save this client for next time.</label>}
          <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
            <span>Prefer to edit directly on the sheet?</span>
            <Button type="button" variant="ghost" size="sm" onClick={onSkip}>Use the full form instead</Button>
          </div>
        </div>
      ),
    },
    {
      id: "work",
      title: "Work",
      subtitle: "What are you billing for? Add work from the catalogue, or a line of your own.",
      validate: () => {
        const good = lines.filter((l) => l.description.trim() && Number(String(l.unitPrice).replace(/,/g, "")) > 0 && Number(String(l.qty).replace(/,/g, "")) > 0);
        return !good.length ? "Add at least one line with a description, quantity and price." : null;
      },
      content: (
        <div className="grid gap-3">
          {lines.map((l, i) => (
            <div key={l.key} className="grid gap-2 sm:grid-cols-[1fr_5rem_6rem_2rem]">
              <Input aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} onChange={(e) => setLines(lines.map((x) => x.key === l.key ? { ...x, description: e.target.value } : x))} />
              <Input aria-label="Quantity" placeholder="Qty" inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x) => x.key === l.key ? { ...x, qty: e.target.value } : x))} />
              <Input aria-label="Unit price" placeholder="Price" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLines(lines.map((x) => x.key === l.key ? { ...x, unitPrice: e.target.value } : x))} />
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>×</Button>
            </div>
          ))}
          {!lines.length && <p className="text-sm text-muted">No lines yet. Add one below.</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setLines([...lines, { key: crypto.randomUUID(), description: "", qty: "1", unitPrice: "", unit: "each" }])}>Add a line</Button>
            {invoices.length > 0 && <Button type="button" variant="secondary" size="sm" onClick={() => setCopy(true)}>Copy lines from an earlier invoice</Button>}
          </div>
          {catalogue.length > 0 && (
            <div className="grid gap-2 border-t border-border pt-3">
              <p className="text-sm font-medium">From the catalogue</p>
              <Input aria-label="Search the catalogue" type="search" placeholder="Search the catalogue" value={catQ} onChange={(e) => setCatQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
              <div className="grid max-h-40 gap-1 overflow-y-auto">
                {catalogue.filter((item) => !catQ.trim() || `${item.package} ${item.name} ${item.description}`.toLowerCase().includes(catQ.trim().toLowerCase())).map((item) => (
                  <button key={item.id} type="button" className="flex justify-between gap-2 rounded px-2 py-1 text-left text-sm hover:bg-surface-2" onClick={() => setLines([...lines, { key: crypto.randomUUID(), description: item.description, qty: "1", unitPrice: item.unitPrice, unit: item.unit, catalogueId: item.id, includes: item.includes, group: item.group }])}>
                    <span>{item.name}</span><span className="tabular-nums text-muted">{`${money(item.unitPrice)} / ${item.unit}`}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ),
    },
    {
      id: "dates",
      title: "Dates & Terms",
      subtitle: "When, and on what terms?",
      validate: () => {
        if (!supplyDate) return "Enter the date of supply.";
        if (!/^\d{1,3}$/.test(String(termDays).trim())) return "Payment terms are a number of days, e.g. 14.";
        const d = Number(discount || 0);
        if (!Number.isFinite(d) || d < 0 || d >= 100) return "The discount is a percentage between 0 and 100.";
        return null;
      },
      content: (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Date of supply" htmlFor="wiz-supply"><Input id="wiz-supply" type="date" value={supplyDate} onChange={(e) => setSupplyDate(e.target.value)} /></Field>
            <Field label="Payment terms (days)" htmlFor="wiz-terms"><Input id="wiz-terms" inputMode="numeric" value={termDays} onChange={(e) => setTermDays(e.target.value)} /></Field>
            <Field label="Discount %" htmlFor="wiz-discount" hint="Leave 0 for none."><Input id="wiz-discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
          </div>
          {supplyDate && <p className="text-sm text-muted">{`Due on ${longDate(isoPlusDays(supplyDate, Number(termDays) || 0))}.`}</p>}
          <Field label="Notes for the client (optional)" htmlFor="wiz-notes"><Textarea id="wiz-notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
      ),
    },
    {
      id: "review",
      title: "Review",
      subtitle: "Taxes and the final total are worked out on the next screen, where you can still change anything before you issue it.",
      content: (
        <div className="grid gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-border bg-surface-2/40 p-3.5 text-sm">
            {[["Client", client.name], ["TIN", client.tin], ["Email", client.email], ["Date of supply", longDate(supplyDate)], ["Due", longDate(isoPlusDays(supplyDate, Number(termDays) || 0))], ["Discount", Number(discount) ? `${discount}%` : ""], ["Withholding agent", withholding ? "Yes" : ""]].filter(([, v]) => v).map(([k, v]) => <span key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></span>)}
          </dl>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-1.5 pr-2 font-medium">Work</th>
                <th className="py-1.5 pr-2 text-right font-medium">Qty</th>
                <th className="py-1.5 pr-2 text-right font-medium">Unit</th>
                <th className="py-1.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.filter((l) => l.description.trim() || l.unitPrice).map((l) => {
                const qn = Number(String(l.qty).replace(/,/g, ""));
                const un = Number(String(l.unitPrice).replace(/,/g, ""));
                return (
                  <tr key={l.key} className="border-b border-border">
                    <td className="py-1.5 pr-2">{l.description}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{l.qty}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{money(un || 0)}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(Math.round(qn * un * 100) / 100 || 0)}</td>
                  </tr>
                );
              })}
              <tr className="font-semibold">
                <td className="py-2 pr-2">Before tax and discount</td>
                <td />
                <td />
                <td className="py-2 text-right tabular-nums">{money(subtotal)}</td>
              </tr>
            </tbody>
          </table>
          {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
        </div>
      ),
    },
  ];

  return (
    <>
      <StepModal
        open
        onOpenChange={(next) => !next && onClose()}
        title="New invoice"
        size="lg"
        steps={steps}
        onFinish={finish}
        finishLabel="Create draft"
        loading={busy}
      />
      {copy && <CopyLinesDialog earlier={invoices.slice(0, 50)} unitId={unitId} onClose={() => setCopy(false)} onCopied={(got) => { setLines([...lines, ...got.map((l) => ({ key: crypto.randomUUID(), description: l.description || "", qty: l.quantity || "1", unitPrice: l.unitPrice || "", unit: l.unit || "each", catalogueId: l.catalogueId, includes: l.includes, group: l.group }))]); setCopy(false); }} />}
    </>
  );
}

async function uploadFile(unitId: string, recordId: string, file: File): Promise<void> {
  let res: Response;
  try {
    res = await fetch(address(pathFor("/api/attachments", {}, { kind: "invoice", record: recordId, name: file.name })), requestInit({ method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-Unit": unitId }, body: file }));
  } catch {
    throw new ApiError("Can't reach the server. Check the connection and try again.", 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error || "Centra could not do that.", res.status);
  }
}

async function downloadAttachment(unit: Unit, file: Attachment): Promise<string> {
  let res: Response;
  try {
    res = await fetch(address(pathFor("/api/attachments/:id", { id: file.id })), requestInit({ headers: { "X-Unit": unit.id } }));
  } catch {
    throw new Error("Can't reach the server. Check the connection and try again.");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Centra could not do that.");
  }
  const where = await saveBlob(await res.blob(), file.name, folderFor(unit, "Attachments"));
  return desktop ? `Saved and opened ${where}.` : `Downloaded ${file.name}.`;
}

async function shrinkReceipt(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
      i.src = url;
    });
    for (const max of [2000, 1500, 1000, 700]) {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (blob && blob.size <= MAX_FILE) {
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
        return new File([blob], `Receipt ${stamp}.jpg`, { type: "image/jpeg" });
      }
    }
    throw new Error("The image is still too large after shrinking. Use a smaller file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function FilesPanel({ recordId, unit, email, finance }: { recordId: string; unit: Unit; email: string; finance: boolean }) {
  const [note, setNote] = useState("");
  const [dragging, setDragging] = useState(false);
  const [dropping, setDropping] = useState<Attachment | null>(null);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const { data, error, refetch } = useQuery({
    queryKey: ["invoice-files", unit.id, recordId],
    queryFn: () => desk<AttachmentList>("GET /api/attachments", { query: { kind: "invoice", record: recordId }, unit: unit.id }),
  });
  const canAdd = Boolean(data?.storage && !data.closed && atLeast(unit, "staff"));
  const upload = async (files: File[]) => {
    let done = 0;
    for (const file of files) {
      if (file.size > MAX_FILE) { setNote(`${file.name} is over 10 MB. Scan it at a lower resolution or split it.`); continue; }
      setNote(`Uploading ${file.name}…`);
      try { await uploadFile(unit.id, recordId, file); done += 1; } catch (err) { setNote(`${file.name}: ${(err as Error).message}`); await refetch(); return; }
    }
    if (done) setNote(done === 1 ? "File added." : `${done} files added.`);
    await refetch();
  };
  return (
    <section aria-label="Files on this invoice" className={cn("rounded-lg border border-border p-4", dragging && "border-accent bg-surface-2")} onDragOver={(e) => { if (!canAdd) return; e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { setDragging(false); if (!canAdd) return; e.preventDefault(); void upload([...e.dataTransfer.files]); }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Files</h3>
          <p className="text-xs text-muted">PDF, images, Word, Excel, CSV or text, up to 10 MB each.</p>
        </div>
        {canAdd && <div className="flex gap-2"><Button type="button" variant="secondary" size="sm" onClick={() => camera.current?.click()}>Take a photo</Button><Button type="button" variant="secondary" size="sm" onClick={() => picker.current?.click()}>Add files</Button></div>}
        <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { const files = [...(e.target.files || [])]; e.target.value = ""; void upload(files); }} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void shrinkReceipt(file).then((small) => upload([small])).catch((err: Error) => setNote(err.message)); }} />
      </div>
      <ul className="mt-3 grid gap-2">
        {(data?.attachments ?? []).map((file) => {
          const mine = file.uploadedBy.toLowerCase() === email.toLowerCase();
          return (
            <li key={file.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge>{kindOf(file.contentType)}</Badge>
              <button type="button" className="font-medium hover:underline" onClick={() => void downloadAttachment(unit, file).then(setNote).catch((err: Error) => setNote(err.message))}>{file.name}</button>
              <span className="text-xs text-muted">{fileSize(file.size)} · added by {file.uploadedByName || file.uploadedBy} on {String(file.uploadedAt).slice(0, 10)}</span>
              {!data?.closed && (mine || finance) && <Button type="button" variant="ghost" size="sm" onClick={() => setDropping(file)}>Remove</Button>}
            </li>
          );
        })}
        {data && !data.attachments.length && <li className="text-sm text-muted">{canAdd ? "No files yet. Add one, or drop it here." : "No files on this invoice."}</li>}
      </ul>
      <p role="status" className="mt-2 text-sm text-muted">{note || (error ? (error as Error).message : !data ? "" : data.storage ? (data.closed ? "This record is closed, so its files cannot change." : "") : "File storage is not set up on the server yet, so files cannot be added.")}</p>
      {dropping && (
        <Dialog
          open
          size="sm"
          onOpenChange={(next) => !next && setDropping(null)}
          title="Remove this file?"
          description={`${dropping.name} leaves this invoice's list. It is kept, with who removed it, in case it is needed later.`}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setDropping(null)} disabled={removing}>Cancel</Button>
              <Button type="button" variant="danger" loading={removing} onClick={() => { setRemoving(true); void desk("POST /api/attachments/:id/remove", { params: { id: dropping.id }, unit: unit.id }).then(() => { setNote(`Removed ${dropping.name}.`); setDropping(null); return refetch(); }).catch((err: Error) => setNote(err.message)).finally(() => setRemoving(false)); }}>Remove file</Button>
            </>
          }
        >
          <p className="text-sm text-muted">This removes the file from the active invoice view while keeping an audit record.</p>
        </Dialog>
      )}
    </section>
  );
}

function CommentsPanel({ recordId, unitId, email }: { recordId: string; unitId: string; email: string }) {
  const qc = useQueryClient();
  const box = useRef<HTMLTextAreaElement>(null);
  const mentions = useRef(new Map<string, string>());
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [posting, setPosting] = useState(false);
  const [choices, setChoices] = useState<Person[]>([]);
  const [pickAt, setPickAt] = useState(0);
  const people = useQuery({ queryKey: ["comment-people", unitId], queryFn: () => desk<{ people: Person[] }>("GET /api/comments/people", { unit: unitId }).catch(() => ({ people: [] as Person[] })) });
  const comments = useQuery({ queryKey: ["invoice-comments", unitId, recordId], queryFn: () => desk<{ comments: Comment[] }>("GET /api/comments", { query: { kind: "invoice", record: recordId }, unit: unitId }) });
  const others = (people.data?.people ?? []).filter((p) => p.email.toLowerCase() !== email.toLowerCase());
  const post = async () => {
    const body = text.trim();
    if (!body) return setNote("Write the comment first.");
    setPosting(true);
    try {
      const named = [...mentions.current.entries()].filter(([, label]) => body.includes(label)).map(([who]) => who);
      await desk("POST /api/comments", { query: { kind: "invoice", record: recordId }, body: { body, mentions: named }, unit: unitId });
      setText("");
      mentions.current.clear();
      setNote(named.length ? "Posted. They have been told." : "Posted.");
      await qc.invalidateQueries({ queryKey: ["invoice-comments", unitId, recordId] });
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setPosting(false);
    }
  };
  return (
    <section aria-label="Comments on this invoice" className="rounded-lg border border-border p-4">
      <h3 className="text-sm font-semibold">Comments</h3>
      <ol className="mt-3 grid gap-3">
        {(comments.data?.comments ?? []).map((c) => (
          <li key={c.id} className={cn("text-sm", c.removed && "text-muted")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-xs font-medium">{initials(c.author, c.authorName)}</span>
              <strong>{c.authorName || c.author}</strong>
              <span className="text-xs text-muted">{ago(c.createdAt)}</span>
              {!c.removed && c.author.toLowerCase() === email.toLowerCase() && <Button type="button" variant="ghost" size="sm" onClick={() => void desk("POST /api/comments/:id/remove", { params: { id: c.id }, body: {}, unit: unitId }).then(() => qc.invalidateQueries({ queryKey: ["invoice-comments", unitId, recordId] })).catch((err: Error) => setNote(err.message))}>Remove</Button>}
            </div>
            <p className="mt-1 whitespace-pre-line">{c.removed ? "Comment removed by its author." : c.body}</p>
          </li>
        ))}
        {comments.data && !comments.data.comments.length && <li className="text-sm text-muted">No comments yet.</li>}
      </ol>
      <Textarea ref={box} className="mt-3" rows={3} maxLength={2000} placeholder="Write a comment. Type @ to mention someone and let them know." value={text} onChange={(e) => {
        setText(e.target.value);
        const m = /(^|\s)@([^\s@]{0,30})$/.exec(e.target.value.slice(0, e.target.selectionStart));
        setChoices(m ? others.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(m[2].toLowerCase())).slice(0, 6) : []);
        setPickAt(0);
      }} onKeyDown={(e) => {
        if (!choices.length) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setPickAt((n) => (n + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length); }
        else if ((e.key === "Enter" || e.key === "Tab") && choices[pickAt]) {
          e.preventDefault();
          const p = choices[pickAt]!;
          const label = `@${p.name || p.email.split("@")[0]}`;
          mentions.current.set(p.email, label);
          setText((old) => old.replace(/@([^\s@]{0,30})$/, `${label} `));
          setChoices([]);
        }
      }} />
      {choices.length > 0 && <div className="rounded-md border border-border bg-surface">{choices.map((p, i) => <button key={p.email} type="button" className={cn("block w-full px-3 py-2 text-left text-sm", i === pickAt && "bg-surface-2")} onMouseDown={(e) => { e.preventDefault(); const label = `@${p.name || p.email.split("@")[0]}`; mentions.current.set(p.email, label); setText((old) => old.replace(/@([^\s@]{0,30})$/, `${label} `)); setChoices([]); }}>{p.name || p.email}</button>)}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select aria-label="Mention someone" value="" onChange={(e) => { const p = others.find((x) => x.email === e.target.value); if (!p) return; const label = `@${p.name || p.email.split("@")[0]}`; mentions.current.set(p.email, label); setText((old) => `${old}${old && !old.endsWith(" ") ? " " : ""}${label} `); }}>
          <option value="">Mention someone…</option>
          {others.map((p) => <option key={p.email} value={p.email}>{p.name ? `${p.name} (${p.email})` : p.email}</option>)}
        </Select>
        <Button type="button" size="sm" disabled={posting} onClick={() => void post()}>{posting ? "Posting…" : "Post comment"}</Button>
      </div>
      {note && <p role="status" className="mt-2 text-sm text-muted">{note}</p>}
    </section>
  );
}

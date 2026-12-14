import {
  INV_REQUISITION_STATUS_LABEL,
  type InvItem,
  type InvOptions,
  type InvRequisition,
  type InvRequisitionStatus,
} from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, CheckCircle2, ClipboardCheck, PackageCheck, Plus, Send, Trash2, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { rememberSignature, SignatureField, type SignatureValue } from "@/components/SignatureField";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, PageBody, PageHeader, PageShell } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { StepModal, type StepModalStep } from "@/components/ui/step-modal";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { api } from "../../../lib/api";

export const Route = createFileRoute("/_app/inventory/requisitions")({
  component: InventoryRequisitionsPage,
});

type TabId = "mine" | "approve" | "issue" | "all";

const STATUS_TONE: Record<InvRequisitionStatus, "neutral" | "ok" | "warn" | "danger"> = {
  draft: "neutral",
  submitted: "warn",
  approved: "warn",
  rejected: "danger",
  issued: "ok",
  acknowledged: "ok",
  cancelled: "neutral",
};

const ALL_STATUSES: InvRequisitionStatus[] = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "issued",
  "acknowledged",
  "cancelled",
];

function formatDay(iso?: string | null) {
  if (!iso) return "—";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(iso?: string | null) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Compress a signature PNG data URL so it always fits within the 4000-char contract limit. */
async function fitSignature(dataUrl: string, maxLen = 3900): Promise<string> {
  if (!dataUrl || dataUrl.length <= maxLen) return dataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.65, 0.45, 0.25]) {
      const out = canvas.toDataURL("image/jpeg", q);
      if (out.length <= maxLen) return out;
    }
    return "";
  } catch {
    return "";
  }
}

function InventoryRequisitionsPage() {
  const qc = useQueryClient();
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const meEmail = (me?.email || "").toLowerCase();

  const [tab, setTab] = useState<TabId>("mine");
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["inventory", "options"],
    queryFn: () => api("GET /api/inventory/options"),
    staleTime: 60_000,
  });

  const itemsQuery = useQuery({
    queryKey: ["inventory", "items"],
    queryFn: () => api("GET /api/inventory/items"),
    staleTime: 60_000,
  });

  const reqsQuery = useQuery({
    queryKey: ["inventory", "requisitions", warehouseFilter],
    queryFn: () =>
      api("GET /api/inventory/requisitions", {
        query: warehouseFilter ? { warehouseId: warehouseFilter } : undefined,
      }),
  });

  const options = optionsQuery.data;
  const items = itemsQuery.data?.items ?? [];
  const allReqs = reqsQuery.data?.requisitions ?? [];

  const personName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of options?.people ?? []) {
      map.set(p.email.toLowerCase(), p.name || p.email);
    }
    return (email?: string | null) => {
      if (!email) return "—";
      return map.get(email.toLowerCase()) || email;
    };
  }, [options?.people]);

  const unitName = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of options?.units ?? []) {
      map.set(u.id, u.name);
    }
    return (id?: string | null) => (id ? map.get(id) || id : "—");
  }, [options?.units]);

  const warehouseName = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of options?.warehouses ?? []) {
      map.set(w.id, w.name);
    }
    return (req: InvRequisition) => req.warehouseName || map.get(req.warehouseId) || req.warehouseId;
  }, [options?.warehouses]);

  const counts = useMemo(() => {
    let mine = 0;
    let approve = 0;
    let issue = 0;
    for (const r of allReqs) {
      if (r.requestedBy.toLowerCase() === meEmail) mine++;
      if (r.status === "submitted") approve++;
      if (r.status === "approved") issue++;
    }
    return { mine, approve, issue, all: allReqs.length };
  }, [allReqs, meEmail]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allReqs.filter((r) => {
      if (tab === "mine" && r.requestedBy.toLowerCase() !== meEmail) return false;
      if (tab === "approve" && r.status !== "submitted") return false;
      if (tab === "issue" && r.status !== "approved") return false;
      if (tab === "all" && statusFilter && r.status !== statusFilter) return false;
      if (q) {
        const hay = [
          r.reqNo,
          r.purpose,
          r.requestedBy,
          personName(r.requestedBy),
          warehouseName(r),
          unitName(r.unitId),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allReqs, tab, meEmail, statusFilter, search, personName, warehouseName, unitName]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["inventory", "requisitions"] });
    qc.invalidateQueries({ queryKey: ["inventory", "dashboard"] });
    qc.invalidateQueries({ queryKey: ["inventory", "levels"] });
  };

  const defaultEntityId = useMemo(() => {
    const units = options?.units ?? [];
    if (currentUnit) {
      const match = units.find((u) => u.id === currentUnit.id);
      if (match) return match.legalId;
    }
    return units[0]?.legalId ?? "";
  }, [options?.units, currentUnit]);

  const columns = useMemo<DataGridColumn<InvRequisition>[]>(
    () => [
      {
        key: "requisition",
        header: "Requisition",
        stickyLeft: true,
        hideable: false,
        sortable: true,
        sortValue: (r) => r.reqNo,
        minWidth: 230,
        render: (r) => (
          <div>
            <div className="font-medium text-text">
              <span className="font-mono text-xs text-muted">{r.reqNo}</span>{" "}
              <span>{r.purpose}</span>
            </div>
            {r.unitId && <div className="mt-0.5 text-xs text-muted">{unitName(r.unitId)}</div>}
          </div>
        ),
      },
      {
        key: "warehouse",
        header: "Warehouse",
        sortable: true,
        sortValue: (r) => warehouseName(r),
        width: 165,
        minWidth: 120,
        render: (r) => <span>{warehouseName(r)}</span>,
      },
      {
        key: "requester",
        header: "Requester",
        sortable: true,
        sortValue: (r) => personName(r.requestedBy),
        width: 160,
        minWidth: 120,
        render: (r) => <span>{personName(r.requestedBy)}</span>,
      },
      {
        key: "neededBy",
        header: "Needed by",
        sortable: true,
        sortValue: (r) => r.neededBy || "",
        width: 125,
        minWidth: 105,
        render: (r) => <span className="whitespace-nowrap tabular-nums text-muted">{formatDay(r.neededBy)}</span>,
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (r) => r.status,
        width: 120,
        minWidth: 100,
        render: (r) => <Badge tone={STATUS_TONE[r.status]}>{INV_REQUISITION_STATUS_LABEL[r.status]}</Badge>,
      },
      {
        key: "action",
        header: "Action",
        align: "right",
        hideable: false,
        width: 125,
        minWidth: 100,
        render: (r) => {
          const isSelf = r.requestedBy.toLowerCase() === meEmail;
          const actionLabel =
            r.status === "submitted" && options?.canManage && !isSelf
              ? "Review"
              : r.status === "approved" && (options?.canOperate || options?.canManage)
                ? "Issue"
                : r.status === "issued" && isSelf
                  ? "Acknowledge"
                  : "Open";
          return (
            <Button
              variant="secondary"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedId(r.id);
              }}
            >
              {actionLabel}
            </Button>
          );
        },
      },
    ],
    [meEmail, options?.canManage, options?.canOperate, personName, unitName, warehouseName],
  );

  return (
    <PageShell>
      <PageHeader
        icon={<ClipboardCheck />}
        title="Stock Requisitions"
        subtitle="Request consumables and spare parts from a warehouse, approve departmental requests, issue stock, and confirm receipt."
        badge={<Badge tone="neutral">{counts.all}</Badge>}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New requisition
          </Button>
        }
        tabs={
          <SectionTabs<TabId>
            label="Requisition views"
            value={tab}
            onChange={setTab}
            items={[
              { id: "mine", label: `My Requests (${counts.mine})` },
              {
                id: "approve",
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    To Approve
                    {counts.approve > 0 && <Badge tone="warn">{counts.approve}</Badge>}
                  </span>
                ),
              },
              {
                id: "issue",
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    Ready to Issue
                    {counts.issue > 0 && <Badge tone="warn">{counts.issue}</Badge>}
                  </span>
                ),
              },
              { id: "all", label: `All (${counts.all})` },
            ]}
          />
        }
      />

      <PageBody flush>
        <FilterBar>
          <Field label="Search" htmlFor="req-search" className="min-w-[200px] flex-1">
            <Input
              id="req-search"
              placeholder="Req no, purpose, requester, warehouse…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <Field label="Warehouse" htmlFor="req-wh" className="min-w-[180px]">
            <Select id="req-wh" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
              <option value="">All warehouses</option>
              {(options?.warehouses ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </Field>
          {tab === "all" && (
            <Field label="Status" htmlFor="req-status" className="min-w-[170px]">
              <Select id="req-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                {ALL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {INV_REQUISITION_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FilterBar>

        {reqsQuery.error && (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-sm text-danger">
            {reqsQuery.error.message}
          </p>
        )}

        {reqsQuery.isLoading ? (
          <TableSkeleton rows={6} />
        ) : !reqsQuery.error ? (
          <DataGrid
            flush
            id="inventory-requisitions"
            columns={columns}
            rows={filtered}
            rowKey={(r) => r.id}
            onRowOpen={(r) => setSelectedId(r.id)}
            toolbarLeft={
              <span className="text-xs font-medium tabular-nums text-muted">
                {filtered.length.toLocaleString("en-GB")} {filtered.length === 1 ? "requisition" : "requisitions"}
              </span>
            }
            empty={
              <EmptyState
                compact
                icon={<ClipboardCheck />}
                title="No stock requisitions match this view"
                description={
                  search || warehouseFilter || statusFilter
                    ? "Try clearing your search or filter criteria."
                    : "Create a requisition to request consumables or spare parts from a warehouse."
                }
                action={
                  !search && !warehouseFilter && !statusFilter ? (
                    <Button size="sm" onClick={() => setCreateOpen(true)}>
                      <Plus className="h-4 w-4" /> New requisition
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        ) : null}
      </PageBody>

      {createOpen && options && (
        <CreateRequisitionDialog
          options={options}
          items={items}
          defaultEntityId={defaultEntityId}
          defaultUnitId={currentUnit?.id ?? ""}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            invalidateAll();
            setCreateOpen(false);
            setSelectedId(created.id);
            toast(`Requisition ${created.reqNo} created.`);
          }}
        />
      )}

      {selectedId && (
        <RequisitionDetailDialog
          id={selectedId}
          meEmail={meEmail}
          options={options}
          personName={personName}
          unitName={unitName}
          onClose={() => setSelectedId(null)}
          onChanged={() => invalidateAll()}
        />
      )}
    </PageShell>
  );
}

interface DraftLine {
  itemId: string;
  qtyRequested: string;
  note: string;
}

function CreateRequisitionDialog({
  options,
  items,
  defaultEntityId,
  defaultUnitId,
  onClose,
  onCreated,
}: {
  options: InvOptions;
  items: InvItem[];
  defaultEntityId: string;
  defaultUnitId: string;
  onClose: () => void;
  onCreated: (req: InvRequisition) => void;
}) {
  const entities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const u of options.units) {
      if (!seen.has(u.legalId)) {
        seen.set(u.legalId, u.path[0] || u.name);
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [options.units]);

  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || "");
  const [unitId, setUnitId] = useState(defaultUnitId);
  const [warehouseId, setWarehouseId] = useState(() => {
    const match = options.warehouses.find((w) => w.active && (w.entityId === defaultEntityId || w.isShared));
    return match?.id || options.warehouses[0]?.id || "";
  });
  const [neededBy, setNeededBy] = useState("");
  const [purpose, setPurpose] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ itemId: "", qtyRequested: "1", note: "" }]);
  const [submitNow, setSubmitNow] = useState(true);

  const availableWarehouses = useMemo(
    () => options.warehouses.filter((w) => w.active && (!entityId || w.entityId === entityId || w.isShared)),
    [options.warehouses, entityId],
  );

  const availableItems = useMemo(
    () => items.filter((it) => it.active && (!entityId || it.entityId === entityId)),
    [items, entityId],
  );

  const create = useMutation({
    mutationFn: (submit: boolean) => {
      const parsedLines = lines.map((l) => ({
        itemId: l.itemId,
        qtyRequested: Number(l.qtyRequested),
        note: l.note.trim(),
      }));
      return api("POST /api/inventory/requisitions", {
        body: {
          entityId,
          unitId: unitId || null,
          warehouseId,
          neededBy: neededBy || "",
          purpose: purpose.trim(),
          lines: parsedLines,
          submit,
        },
      });
    },
    onSuccess: (created) => onCreated(created),
  });

  const steps: StepModalStep[] = [
    {
      id: "details",
      title: "Request details",
      subtitle: "Choose the issuing warehouse, department, target date, and purpose.",
      validate: () => {
        if (!entityId) return "Choose the company for this requisition.";
        if (!warehouseId) return "Choose the issuing warehouse.";
        if (purpose.trim().length < 3) return "Describe the purpose of this request (at least 3 characters).";
        return null;
      },
      content: (
        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Company" htmlFor="nr-entity">
              <Select
                id="nr-entity"
                value={entityId}
                onChange={(e) => {
                  setEntityId(e.target.value);
                  setWarehouseId("");
                }}
              >
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Issuing warehouse" htmlFor="nr-wh">
              <Select id="nr-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Select warehouse…</option>
                {availableWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Department / Unit" htmlFor="nr-unit">
              <Select id="nr-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                <option value="">None specified</option>
                {options.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Needed by" htmlFor="nr-needed">
              <Input id="nr-needed" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </Field>
          </div>

          <Field label="Purpose" htmlFor="nr-purpose">
            <Textarea
              id="nr-purpose"
              className="min-h-20"
              placeholder="e.g. Monthly office stationery restock for Operations"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </Field>
        </div>
      ),
    },
    {
      id: "items",
      title: "Requested items",
      subtitle: "Add the consumables or spare parts needed from the selected warehouse.",
      validate: () => {
        if (lines.length === 0) return "Add at least one item line.";
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].itemId) return `Choose an item for line ${i + 1}.`;
          const qty = Number(lines[i].qtyRequested);
          if (!Number.isFinite(qty) || qty <= 0) return `Enter a positive quantity for line ${i + 1}.`;
        }
        return null;
      },
      content: (
        <div className="grid gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted tabular-nums">
              {lines.length} {lines.length === 1 ? "line" : "lines"}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setLines((prev) => [...prev, { itemId: "", qtyRequested: "1", note: "" }])}
            >
              <Plus className="h-3.5 w-3.5" /> Add line
            </Button>
          </div>
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-surface-2/40 p-3 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <Field label={`Item #${idx + 1}`} htmlFor={`nr-item-${idx}`}>
                  <Select
                    id={`nr-item-${idx}`}
                    value={line.itemId}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, itemId: e.target.value } : l)))
                    }
                  >
                    <option value="">Select item…</option>
                    {availableItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.sku} — {it.name}
                        {it.unitAbbr ? ` (${it.unitAbbr})` : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Qty" htmlFor={`nr-qty-${idx}`}>
                  <Input
                    id={`nr-qty-${idx}`}
                    type="number"
                    min="0.01"
                    step="any"
                    value={line.qtyRequested}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, qtyRequested: e.target.value } : l)))
                    }
                  />
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Note" htmlFor={`nr-note-${idx}`}>
                  <Input
                    id={`nr-note-${idx}`}
                    placeholder="Optional"
                    value={line.note}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, note: e.target.value } : l)))
                    }
                  />
                </Field>
              </div>
              <div className="flex items-end justify-end sm:col-span-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove line ${idx + 1}`}
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4 text-muted" />
                </Button>
              </div>
            </div>
          ))}

          <label className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/40 px-3 py-2.5 text-sm">
            <input type="checkbox" checked={submitNow} onChange={(e) => setSubmitNow(e.target.checked)} />
            <span>Submit for approval immediately (uncheck to save as draft)</span>
          </label>

          {create.error && (
            <p role="alert" className="text-sm text-danger">
              {create.error.message}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <StepModal
      open
      onOpenChange={(o) => !o && onClose()}
      title="New stock requisition"
      description="Request consumable stock or spare parts from a warehouse for your department."
      size="lg"
      steps={steps}
      loading={create.isPending}
      finishLabel={submitNow ? "Create & submit" : "Save as draft"}
      onFinish={async () => {
        await create.mutateAsync(submitNow).catch(() => undefined);
      }}
    />
  );
}

function RequisitionDetailDialog({
  id,
  meEmail,
  options,
  personName,
  unitName,
  onClose,
  onChanged,
}: {
  id: string;
  meEmail: string;
  options?: InvOptions;
  personName: (email?: string | null) => string;
  unitName: (id?: string | null) => string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const detailQuery = useQuery({
    queryKey: ["inventory", "requisition", id],
    queryFn: () => api("GET /api/inventory/requisitions/:id", { params: { id } }),
  });

  const req = detailQuery.data;
  const [approveQtys, setApproveQtys] = useState<Record<string, string>>({});
  const [issueQtys, setIssueQtys] = useState<Record<string, string>>({});
  const [decisionNote, setDecisionNote] = useState("");
  const [issueNote, setIssueNote] = useState("");
  const [custodianUserId, setCustodianUserId] = useState("");
  const [ackNote, setAckNote] = useState("");
  const [includeSig, setIncludeSig] = useState(false);
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: false });
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);

  const refresh = (updated: InvRequisition) => {
    qc.setQueryData(["inventory", "requisition", id], updated);
    onChanged();
  };

  const submitMut = useMutation({
    mutationFn: () => api("POST /api/inventory/requisitions/:id/submit", { params: { id } }),
    onSuccess: (u) => {
      refresh(u);
      toast(`Requisition ${u.reqNo} submitted for approval.`);
    },
  });

  const decideMut = useMutation({
    mutationFn: (decision: "approve" | "reject") => {
      const lines = (req?.lines ?? []).map((l) => ({
        lineId: l.id,
        qtyApproved:
          decision === "approve"
            ? Math.max(0, Number(approveQtys[l.id] ?? l.qtyRequested) || 0)
            : 0,
      }));
      return api("POST /api/inventory/requisitions/:id/decide", {
        params: { id },
        body: { decision, lines: decision === "approve" ? lines : undefined, note: decisionNote.trim() },
      });
    },
    onSuccess: (u, decision) => {
      setConfirmReject(false);
      refresh(u);
      toast(decision === "approve" ? `Requisition ${u.reqNo} approved.` : `Requisition ${u.reqNo} rejected.`);
    },
  });

  const issueMut = useMutation({
    mutationFn: () => {
      const lines = (req?.lines ?? []).map((l) => ({
        lineId: l.id,
        qtyIssued: Math.max(0, Number(issueQtys[l.id] ?? (l.qtyApproved || l.qtyRequested)) || 0),
      }));
      return api("POST /api/inventory/requisitions/:id/issue", {
        params: { id },
        body: {
          lines,
          custodianUserId: custodianUserId || req?.requestedBy || undefined,
          note: issueNote.trim(),
        },
      });
    },
    onSuccess: (u) => {
      refresh(u);
      toast(`Stock issued for ${u.reqNo}.`);
    },
  });

  const ackMut = useMutation({
    mutationFn: async () => {
      const signatureData = includeSig && sig.dataUrl ? await fitSignature(sig.dataUrl) : "";
      if (includeSig && sig.dataUrl && sig.keep) {
        await rememberSignature(qc, sig.dataUrl, sig.keep);
      }
      return api("POST /api/inventory/requisitions/:id/acknowledge", {
        params: { id },
        body: { signatureData, note: ackNote.trim() },
      });
    },
    onSuccess: (u) => {
      refresh(u);
      toast(`Receipt acknowledged for ${u.reqNo}.`);
    },
  });

  const cancelMut = useMutation({
    mutationFn: () => api("POST /api/inventory/requisitions/:id/cancel", { params: { id } }),
    onSuccess: (u) => {
      setConfirmCancel(false);
      refresh(u);
      toast(`Requisition ${u.reqNo} cancelled.`);
    },
  });

  const isRequester = Boolean(req && req.requestedBy.toLowerCase() === meEmail);
  const canApprove = Boolean(req && req.status === "submitted" && options?.canManage && !isRequester);
  const canIssue = Boolean(req && req.status === "approved" && (options?.canOperate || options?.canManage));
  const canAck = Boolean(req && req.status === "issued");
  const canCancel = Boolean(
    req && (req.status === "draft" || req.status === "submitted" || req.status === "approved") && (isRequester || options?.canManage),
  );
  const anyError = submitMut.error || decideMut.error || issueMut.error || ackMut.error || cancelMut.error;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={req ? `${req.reqNo} — Stock requisition` : "Stock requisition"}
      description={req ? req.purpose : undefined}
      size="lg"
      footer={
        <>
          <div>
            {req && canCancel && !confirmCancel ? (
              <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(true)}>
                <Ban className="h-4 w-4" /> Cancel requisition
              </Button>
            ) : req && confirmCancel ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-danger">Cancel this requisition?</span>
                <Button variant="secondary" size="sm" onClick={() => setConfirmCancel(false)}>
                  No
                </Button>
                <Button variant="danger" size="sm" loading={cancelMut.isPending} onClick={() => cancelMut.mutate()}>
                  Yes, cancel
                </Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {req && canCancel && (
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            )}
            {req && req.status === "draft" && (isRequester || options?.canManage) && (
              <Button loading={submitMut.isPending} onClick={() => submitMut.mutate()}>
                <Send className="h-4 w-4" /> Submit for approval
              </Button>
            )}
          </div>
        </>
      }
    >
      {detailQuery.isLoading && <TableSkeleton rows={4} />}
      {detailQuery.error && <p className="text-sm text-danger">{detailQuery.error.message}</p>}

      {req && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-sm">
            <div>
              <span className="text-muted">Status:</span>{" "}
              <Badge tone={STATUS_TONE[req.status]}>{INV_REQUISITION_STATUS_LABEL[req.status]}</Badge>
            </div>
            <div className="text-xs text-muted">Created {formatDateTime(req.createdAt)}</div>
          </div>

          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">Requester</dt>
              <dd className="font-medium">{personName(req.requestedBy)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">Issuing warehouse</dt>
              <dd className="font-medium">{req.warehouseName || req.warehouseId}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">Department</dt>
              <dd>{unitName(req.unitId)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">Needed by</dt>
              <dd>{formatDay(req.neededBy)}</dd>
            </div>
            {req.approvedBy && (
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">
                  {req.status === "rejected" ? "Rejected by" : "Approved by"}
                </dt>
                <dd>
                  {personName(req.approvedBy)} · {formatDateTime(req.approvedAt)}
                </dd>
              </div>
            )}
            {req.issuedBy && (
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Issued by</dt>
                <dd>
                  {personName(req.issuedBy)} · {formatDateTime(req.issuedAt)}
                </dd>
              </div>
            )}
            {req.acknowledgedBy && (
              <div className="sm:col-span-2">
                <dt className="text-xs uppercase tracking-wide text-muted">Acknowledged by</dt>
                <dd>
                  {personName(req.acknowledgedBy)} · {formatDateTime(req.acknowledgedAt)}
                </dd>
                {req.signatureData && req.signatureData.startsWith("data:image/") && (
                  <div className="mt-2 inline-block rounded border border-border bg-white p-1.5">
                    <img src={req.signatureData} alt="Recipient signature" className="h-12 max-w-[200px] object-contain" />
                  </div>
                )}
              </div>
            )}
          </dl>

          {/* Line items */}
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="stack-table w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 text-right font-semibold">Requested</th>
                  <th className="px-3 py-2 text-right font-semibold">Approved</th>
                  <th className="px-3 py-2 text-right font-semibold">Issued</th>
                </tr>
              </thead>
              <tbody>
                {(req.lines ?? []).map((line) => (
                  <tr key={line.id} className="border-b border-border last:border-0">
                    <td data-stack-title="" className="px-3 py-2">
                      <div className="font-medium">{line.itemName || line.itemId}</div>
                      {line.sku && <div className="font-mono text-xs text-muted">{line.sku}</div>}
                      {line.note && <div className="text-xs text-muted">{line.note}</div>}
                    </td>
                    <td data-label="Requested" className="px-3 py-2 text-right">
                      {line.qtyRequested}
                    </td>
                    <td data-label="Approved" className="px-3 py-2 text-right">
                      {canApprove ? (
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Approved qty for ${line.itemName || line.itemId}`}
                          className="ml-auto h-8 w-24 text-right"
                          value={approveQtys[line.id] ?? String(line.qtyRequested)}
                          onChange={(e) => setApproveQtys((p) => ({ ...p, [line.id]: e.target.value }))}
                        />
                      ) : (
                        line.qtyApproved
                      )}
                    </td>
                    <td data-label="Issued" className="px-3 py-2 text-right">
                      {canIssue ? (
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Issued qty for ${line.itemName || line.itemId}`}
                          className="ml-auto h-8 w-24 text-right"
                          value={issueQtys[line.id] ?? String(line.qtyApproved || line.qtyRequested)}
                          onChange={(e) => setIssueQtys((p) => ({ ...p, [line.id]: e.target.value }))}
                        />
                      ) : (
                        line.qtyIssued
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* SoD notice when requester opens their own submitted requisition */}
          {req.status === "submitted" && isRequester && (
            <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-xs text-warn">
              Segregation of duties: you submitted this requisition, so another inventory manager or admin must approve or reject it.
            </p>
          )}

          {/* Approval controls */}
          {canApprove && (
            <div className="grid gap-3 rounded-md border border-border bg-surface-2 p-3">
              <Field label="Approval / rejection note" htmlFor="req-dec-note">
                <Input
                  id="req-dec-note"
                  placeholder="Optional note for requester or storekeeper"
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                />
              </Field>
              {confirmReject ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/40 bg-danger-bg px-3 py-2 text-xs">
                  <span className="text-danger">Confirm rejecting {req.reqNo}?</span>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setConfirmReject(false)}>
                      Keep open
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={decideMut.isPending}
                      onClick={() => decideMut.mutate("reject")}
                    >
                      Confirm reject
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="cx-actions flex flex-wrap justify-end gap-2">
                  <Button variant="danger" disabled={decideMut.isPending} onClick={() => setConfirmReject(true)}>
                    <XCircle className="h-4 w-4" /> Reject
                  </Button>
                  <Button disabled={decideMut.isPending} onClick={() => decideMut.mutate("approve")}>
                    <CheckCircle2 className="h-4 w-4" /> Approve requisition
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Issue controls */}
          {canIssue && (
            <div className="grid gap-3 rounded-md border border-border bg-surface-2 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Recipient / custodian" htmlFor="req-custodian">
                  <Select
                    id="req-custodian"
                    value={custodianUserId || req.requestedBy}
                    onChange={(e) => setCustodianUserId(e.target.value)}
                  >
                    {(options?.people ?? []).map((p) => (
                      <option key={p.email} value={p.email}>
                        {p.name || p.email}
                      </option>
                    ))}
                    {!(options?.people ?? []).some((p) => p.email.toLowerCase() === req.requestedBy.toLowerCase()) && (
                      <option value={req.requestedBy}>{req.requestedBy}</option>
                    )}
                  </Select>
                </Field>
                <Field label="Issue note" htmlFor="req-issue-note">
                  <Input
                    id="req-issue-note"
                    placeholder="Optional dispatch note"
                    value={issueNote}
                    onChange={(e) => setIssueNote(e.target.value)}
                  />
                </Field>
              </div>
              <div className="cx-actions flex justify-end">
                <Button disabled={issueMut.isPending} onClick={() => issueMut.mutate()}>
                  <PackageCheck className="h-4 w-4" /> Issue stock from warehouse
                </Button>
              </div>
            </div>
          )}

          {/* Recipient acknowledgment */}
          {canAck && (
            <div className="grid gap-3 rounded-md border border-border bg-surface-2 p-3">
              <p className="text-sm font-medium">Confirm physical receipt</p>
              <Field label="Receipt note" htmlFor="req-ack-note">
                <Input
                  id="req-ack-note"
                  placeholder="Optional condition or delivery note"
                  value={ackNote}
                  onChange={(e) => setAckNote(e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeSig}
                  onChange={(e) => setIncludeSig(e.target.checked)}
                />
                Attach my signature to this receipt
              </label>
              {includeSig && <SignatureField onChange={setSig} label="Recipient signature" />}
              <div className="cx-actions flex justify-end">
                <Button disabled={ackMut.isPending} onClick={() => ackMut.mutate()}>
                  <ClipboardCheck className="h-4 w-4" /> Acknowledge receipt
                </Button>
              </div>
            </div>
          )}

          {anyError && (
            <p role="alert" className="text-sm text-danger">
              {anyError.message}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

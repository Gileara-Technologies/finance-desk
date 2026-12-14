import { TIMESHEET_STATUS_LABEL, type TimesheetEntry, type TimesheetStatus } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightLeft, Check, ChevronLeft, ChevronRight, Clock, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import {
  EmptyState,
  FilterBar,
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { day, today } from "@/lib/hr";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/hr/timesheets")({ component: TimesheetsPage });

function mondayOf(iso: string): string {
  const dt = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  const d = dt.getUTCDay();
  dt.setUTCDate(dt.getUTCDate() + (d === 0 ? -6 : 1 - d));
  return dt.toISOString().slice(0, 10);
}

function shiftIso(iso: string, days: number): string {
  const dt = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + days));
  return dt.toISOString().slice(0, 10);
}

function formatWeekRange(start: string, end: string): string {
  const s = new Date(`${start}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const e = new Date(`${end}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return `${s} – ${e}`;
}

function statusTone(status: TimesheetStatus): "neutral" | "ok" | "warn" | "danger" {
  switch (status) {
    case "approved":
    case "billed":
      return "ok";
    case "submitted":
    case "borrowing_approved":
      return "warn";
    case "rejected":
      return "danger";
    default:
      return "neutral";
  }
}

function TimesheetsPage() {
  const unit = useCurrentUnit();
  const me = useMe().data;
  const [tab, setTab] = useState<"mine" | "approvals">("mine");
  const [weekStart, setWeekStart] = useState(() => mondayOf(today()));

  const mineQuery = useQuery({
    queryKey: ["timesheets", "mine", weekStart],
    queryFn: () => api("GET /api/timesheets", { query: { week: weekStart, scope: "mine" }, unit: unit?.id }),
    placeholderData: keepPreviousData,
  });

  const canApprove = Boolean(
    mineQuery.data?.canApproveAny ||
      me?.units.some(
        (u) =>
          u.role === "approver" ||
          u.role === "finance" ||
          u.role === "admin" ||
          u.hr === "manager" ||
          u.hr === "officer" ||
          u.hr === "admin",
      ),
  );

  const approvalsQuery = useQuery({
    queryKey: ["timesheets", "approvals"],
    queryFn: () => api("GET /api/timesheets", { query: { scope: "approvals" }, unit: unit?.id }),
    enabled: canApprove,
    placeholderData: keepPreviousData,
  });

  const pendingCount = approvalsQuery.data?.entries.length ?? 0;

  return (
    <PageShell>
      <PageHeader
        title="Weekly Timesheets"
        subtitle="Log hours for your home company or cross-subsidiary assignments. Approved cross-subsidiary hours flow to Finance for monthly internal billing."
        tabs={
          canApprove ? (
            <SectionTabs
              label="Timesheet views"
              value={tab}
              onChange={setTab}
              items={[
                { id: "mine", label: "My Timesheet" },
                {
                  id: "approvals",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      Approvals
                      {pendingCount > 0 && <Badge tone="warn">{pendingCount}</Badge>}
                    </span>
                  ),
                },
              ]}
            />
          ) : undefined
        }
      />
      <PageBody flush>
        {tab === "mine" ? (
          <MyTimesheetTab
            weekStart={weekStart}
            onWeekChange={setWeekStart}
            data={mineQuery.data}
            isLoading={mineQuery.isLoading}
            error={mineQuery.error}
          />
        ) : (
          <ApprovalsTab
            data={approvalsQuery.data}
            isLoading={approvalsQuery.isLoading}
            error={approvalsQuery.error}
          />
        )}
      </PageBody>
    </PageShell>
  );
}

function MyTimesheetTab({
  weekStart,
  onWeekChange,
  data,
  isLoading,
  error,
}: {
  weekStart: string;
  onWeekChange: (nextWeek: string) => void;
  data: Awaited<ReturnType<typeof api<"GET /api/timesheets">>> | undefined;
  isLoading: boolean;
  error: Error | null;
}) {
  const qc = useQueryClient();
  const [workDate, setWorkDate] = useState(today());
  const [targetEntityId, setTargetEntityId] = useState("");
  const [costCenter, setCostCenter] = useState("");
  const [hours, setHours] = useState("8");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<TimesheetEntry | null>(null);

  const companies = data?.companies ?? [];
  const homeEntityId = data?.homeEntityId ?? "";
  const homeLegalEntityId = data?.homeLegalEntityId ?? "";

  useEffect(() => {
    if (!targetEntityId && homeEntityId) {
      setTargetEntityId(homeEntityId);
    } else if (!targetEntityId && companies.length > 0) {
      setTargetEntityId(companies[0].id);
    }
  }, [homeEntityId, companies, targetEntityId]);

  useEffect(() => {
    const weekEnd = shiftIso(weekStart, 6);
    if (workDate < weekStart || workDate > weekEnd) {
      const t = today();
      setWorkDate(t >= weekStart && t <= weekEnd ? t : weekStart);
    }
  }, [weekStart, workDate]);

  const selectedCompany = companies.find((c) => c.id === targetEntityId);
  const isFormCross = Boolean(selectedCompany && homeLegalEntityId && selectedCompany.legalEntityId !== homeLegalEntityId);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["timesheets"] });
  };

  const createMut = useMutation({
    mutationFn: () =>
      api("POST /api/timesheets", {
        body: {
          workDate,
          targetEntityId,
          costCenter,
          hours: Number(hours),
          description,
        },
      }),
    onSuccess: (created) => {
      toast(`Logged ${created.hours}h for ${created.targetEntityName}.`);
      setDescription("");
      if (created.weekStart !== weekStart) onWeekChange(created.weekStart);
      invalidate();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const submitWeekMut = useMutation({
    mutationFn: () => api("POST /api/timesheets/submit-week", { body: { weekStart } }),
    onSuccess: (res) => {
      toast(`Submitted ${res.submittedCount} entr${res.submittedCount === 1 ? "y" : "ies"} for approval.`);
      invalidate();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api("DELETE /api/timesheets/:id", { params: { id } }),
    onSuccess: () => {
      toast("Entry removed.");
      invalidate();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const onCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!targetEntityId) {
      toast("Choose a company or subsidiary.", "warn");
      return;
    }
    createMut.mutate();
  };

  const currentWeek = mondayOf(today());
  const weekEnd = data?.weekEnd ?? shiftIso(weekStart, 6);
  const totals = data?.totals ?? { totalHours: 0, homeHours: 0, crossSubsidiaryHours: 0, draftCount: 0 };

  const columns = useMemo<DataGridColumn<TimesheetEntry>[]>(
    () => [
      {
        key: "date",
        header: "Date",
        sortable: true,
        sortValue: (e) => e.workDate,
        render: (e) => <span className="whitespace-nowrap">{day(e.workDate)}</span>,
      },
      {
        key: "company",
        header: "Company / Subsidiary",
        sortable: true,
        sortValue: (e) => e.targetEntityName,
        render: (e) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{e.targetEntityName}</span>
            {e.isCrossSubsidiary && <Badge tone="warn">Cross-subsidiary</Badge>}
          </div>
        ),
      },
      {
        key: "costCenter",
        header: "Cost center",
        sortable: true,
        sortValue: (e) => e.costCenter || "General",
        render: (e) => <span className="text-muted">{e.costCenter || "General"}</span>,
      },
      {
        key: "description",
        header: "Description",
        render: (e) => (
          <div className="max-w-xs">
            <p className="truncate">{e.description || "–"}</p>
            {e.status === "rejected" && e.rejectedReason && (
              <p className="mt-0.5 text-xs text-danger">Rejected: {e.rejectedReason}</p>
            )}
          </div>
        ),
      },
      {
        key: "hours",
        header: "Hours",
        align: "right",
        sortable: true,
        sortValue: (e) => e.hours,
        render: (e) => <span className="whitespace-nowrap font-mono font-medium tabular-nums">{e.hours.toFixed(2)}h</span>,
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (e) => e.status,
        render: (e) => <Badge tone={statusTone(e.status)}>{TIMESHEET_STATUS_LABEL[e.status]}</Badge>,
      },
      {
        key: "actions",
        header: "Actions",
        align: "right",
        hideable: false,
        render: (e) =>
          e.canEdit ? (
            <div className="inline-flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Edit entry" onClick={() => setEditing(e)}>
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete entry"
                disabled={deleteMut.isPending}
                onClick={() => deleteMut.mutate(e.id)}
              >
                <Trash2 className="h-3.5 w-3.5 text-danger" />
              </Button>
            </div>
          ) : (
            <span className="text-xs text-muted">Locked</span>
          ),
      },
    ],
    [deleteMut],
  );

  return (
    <div className="flex flex-col gap-6">
      <FilterBar
        actions={
          <Button
            size="sm"
            loading={submitWeekMut.isPending}
            disabled={totals.draftCount === 0}
            onClick={() => submitWeekMut.mutate()}
          >
            <Send className="h-3.5 w-3.5" />
            {submitWeekMut.isPending
              ? "Submitting…"
              : `Submit week${totals.draftCount > 0 ? ` (${totals.draftCount})` : ""}`}
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="secondary"
            size="icon"
            aria-label="Previous week"
            onClick={() => onWeekChange(shiftIso(weekStart, -7))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant={weekStart === currentWeek ? "secondary" : "ghost"}
            size="sm"
            onClick={() => onWeekChange(currentWeek)}
          >
            Current week
          </Button>
          <Button
            variant="secondary"
            size="icon"
            aria-label="Next week"
            onClick={() => onWeekChange(shiftIso(weekStart, 7))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 text-sm font-medium text-text">{formatWeekRange(weekStart, weekEnd)}</span>
        </div>
      </FilterBar>

      {error && <p className="text-sm text-danger">{error.message}</p>}

      {data && !data.employeeId && (
        <EmptyState
          title="Not linked to a staff record"
          description="Your sign-in is not linked to an active staff record yet, so you cannot log timesheet hours."
        />
      )}

      <StatStrip cols={3}>
        <MetricTile
          label="Total hours"
          value={`${totals.totalHours.toFixed(2)}h`}
          hint={`${data?.entries.length ?? 0} logged entr${(data?.entries.length ?? 0) === 1 ? "y" : "ies"}`}
        />
        <MetricTile
          label="Home company hours"
          value={`${totals.homeHours.toFixed(2)}h`}
          hint={data?.homeEntityName || "Home company"}
        />
        <MetricTile
          label="Cross-subsidiary hours"
          value={`${totals.crossSubsidiaryHours.toFixed(2)}h`}
          hint={totals.crossSubsidiaryHours > 0 ? "Billable · Dual approval & recharge" : "Dual approval & internal recharge"}
          tone={totals.crossSubsidiaryHours > 0 ? "warn" : "default"}
        />
      </StatStrip>

      {data?.employeeId && (
        <FlatSection
          title="Log hours"
          icon={<Clock />}
          badge={
            isFormCross ? (
              <Badge tone="warn" className="gap-1">
                <ArrowRightLeft className="h-3 w-3" /> Cross-subsidiary
              </Badge>
            ) : undefined
          }
          padded
        >
          <form onSubmit={onCreateSubmit} className="grid gap-4 md:grid-cols-12">
            <Field label="Date" htmlFor="ts-date" className="md:col-span-2">
              <Input id="ts-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} required />
            </Field>

            <Field label="Company / Subsidiary" htmlFor="ts-company" className="md:col-span-4">
              <Select id="ts-company" value={targetEntityId} onChange={(e) => setTargetEntityId(e.target.value)} required>
                {companies.map((c) => {
                  const cross = Boolean(homeLegalEntityId && c.legalEntityId !== homeLegalEntityId);
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {cross ? " (Cross-subsidiary)" : " (Home)"}
                    </option>
                  );
                })}
              </Select>
            </Field>

            <Field label="Cost center / Project" htmlFor="ts-cc" className="md:col-span-3">
              <Input
                id="ts-cc"
                placeholder="e.g. Engineering, Audit, Retail"
                value={costCenter}
                onChange={(e) => setCostCenter(e.target.value)}
              />
            </Field>

            <Field label="Hours" htmlFor="ts-hours" className="md:col-span-3">
              <Input
                id="ts-hours"
                type="number"
                step="0.25"
                min="0.25"
                max="24"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                required
              />
            </Field>

            <Field label="Work description" htmlFor="ts-desc" className="md:col-span-9">
              <Input
                id="ts-desc"
                placeholder="Briefly describe the work performed"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>

            <div className="flex items-end md:col-span-3">
              <Button type="submit" className="w-full" loading={createMut.isPending}>
                <Plus className="h-3.5 w-3.5" />
                {createMut.isPending ? "Saving…" : "Log hours"}
              </Button>
            </div>
          </form>
        </FlatSection>
      )}

      <FlatSection title={`Entries for ${formatWeekRange(weekStart, weekEnd)}`}>
        {isLoading && !data ? (
          <div className="py-4">
            <TableSkeleton rows={4} />
          </div>
        ) : (
          <DataGrid
            id="hr-timesheets-mine"
            flush
            columns={columns}
            rows={data?.entries ?? []}
            rowKey={(e) => e.id}
            empty={<EmptyState compact title="No hours logged for this week yet." />}
          />
        )}
      </FlatSection>

      {editing && (
        <EditEntryDialog
          entry={editing}
          companies={companies}
          homeLegalEntityId={homeLegalEntityId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function EditEntryDialog({
  entry,
  companies,
  homeLegalEntityId,
  onClose,
  onSaved,
}: {
  entry: TimesheetEntry;
  companies: Awaited<ReturnType<typeof api<"GET /api/timesheets">>>["companies"];
  homeLegalEntityId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [workDate, setWorkDate] = useState(entry.workDate);
  const [targetEntityId, setTargetEntityId] = useState(entry.targetEntityId);
  const [costCenter, setCostCenter] = useState(entry.costCenter);
  const [hours, setHours] = useState(String(entry.hours));
  const [description, setDescription] = useState(entry.description);

  const saveMut = useMutation({
    mutationFn: () =>
      api("PUT /api/timesheets/:id", {
        params: { id: entry.id },
        body: {
          workDate,
          targetEntityId,
          costCenter,
          hours: Number(hours),
          description,
        },
      }),
    onSuccess: () => {
      toast("Timesheet entry updated.");
      onSaved();
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit timesheet entry"
      description="Rejected entries move back to draft when saved so you can resubmit them."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saveMut.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-timesheet-form" loading={saveMut.isPending}>
            {saveMut.isPending ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <form id="edit-timesheet-form" onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" htmlFor="edit-ts-date">
            <Input id="edit-ts-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} required />
          </Field>
          <Field label="Hours" htmlFor="edit-ts-hours">
            <Input
              id="edit-ts-hours"
              type="number"
              step="0.25"
              min="0.25"
              max="24"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              required
            />
          </Field>
        </div>

        <Field label="Company / Subsidiary" htmlFor="edit-ts-company">
          <Select
            id="edit-ts-company"
            value={targetEntityId}
            onChange={(e) => setTargetEntityId(e.target.value)}
            required
          >
            {companies.map((c) => {
              const cross = Boolean(homeLegalEntityId && c.legalEntityId !== homeLegalEntityId);
              return (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {cross ? " (Cross-subsidiary)" : " (Home)"}
                </option>
              );
            })}
          </Select>
        </Field>

        <Field label="Cost center / Project" htmlFor="edit-ts-cc">
          <Input
            id="edit-ts-cc"
            value={costCenter}
            onChange={(e) => setCostCenter(e.target.value)}
            placeholder="e.g. Engineering"
          />
        </Field>

        <Field label="Description" htmlFor="edit-ts-desc">
          <Textarea id="edit-ts-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

function ApprovalsTab({
  data,
  isLoading,
  error,
}: {
  data: Awaited<ReturnType<typeof api<"GET /api/timesheets">>> | undefined;
  isLoading: boolean;
  error: Error | null;
}) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState<TimesheetEntry | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const decideMut = useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: "approve" | "reject"; reason?: string }) =>
      api("POST /api/timesheets/:id/decide", { params: { id }, body: { decision, reason: reason || "" } }),
    onSuccess: (updated, vars) => {
      toast(
        vars.decision === "approve"
          ? updated.status === "borrowing_approved"
            ? "Borrowing company approval recorded; awaiting home company approval."
            : "Timesheet entry approved."
          : "Timesheet entry rejected.",
      );
      setRejecting(null);
      setRejectReason("");
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
    },
    onError: (e: Error) => toast(e.message, "warn"),
  });

  const entries = data?.entries ?? [];

  const columns = useMemo<DataGridColumn<TimesheetEntry>[]>(
    () => [
      {
        key: "staff",
        header: "Staff",
        sortable: true,
        sortValue: (e) => e.employeeName,
        render: (e) => (
          <div>
            <p className="font-medium">{e.employeeName}</p>
            {e.description && <p className="max-w-xs truncate text-xs text-muted">{e.description}</p>}
          </div>
        ),
      },
      {
        key: "date",
        header: "Date",
        sortable: true,
        sortValue: (e) => e.workDate,
        render: (e) => <span className="whitespace-nowrap">{day(e.workDate)}</span>,
      },
      {
        key: "route",
        header: "Home → Target",
        render: (e) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <span>{e.homeEntityName}</span>
            {e.isCrossSubsidiary && (
              <>
                <span className="text-muted">→</span>
                <span className="font-medium">{e.targetEntityName}</span>
                <Badge tone="warn">Cross-subsidiary</Badge>
              </>
            )}
          </div>
        ),
      },
      {
        key: "costCenter",
        header: "Cost center",
        sortable: true,
        sortValue: (e) => e.costCenter || "General",
        render: (e) => <span className="text-muted">{e.costCenter || "General"}</span>,
      },
      {
        key: "hours",
        header: "Hours",
        align: "right",
        sortable: true,
        sortValue: (e) => e.hours,
        render: (e) => <span className="whitespace-nowrap font-mono font-medium tabular-nums">{e.hours.toFixed(2)}h</span>,
      },
      {
        key: "stage",
        header: "Stage",
        sortable: true,
        sortValue: (e) => e.status,
        render: (e) => <Badge tone={statusTone(e.status)}>{TIMESHEET_STATUS_LABEL[e.status]}</Badge>,
      },
      {
        key: "decision",
        header: "Decision",
        align: "right",
        hideable: false,
        render: (e) => (
          <div className="inline-flex items-center gap-1.5">
            {e.canApprove && (
              <Button
                size="sm"
                disabled={decideMut.isPending}
                onClick={() => decideMut.mutate({ id: e.id, decision: "approve" })}
              >
                <Check className="h-3.5 w-3.5" /> Approve
              </Button>
            )}
            {e.canReject && (
              <Button
                size="sm"
                variant="secondary"
                disabled={decideMut.isPending}
                onClick={() => {
                  setRejecting(e);
                  setRejectReason("");
                }}
              >
                <X className="h-3.5 w-3.5" /> Reject
              </Button>
            )}
          </div>
        ),
      },
    ],
    [decideMut],
  );

  if (error) return <p className="text-sm text-danger">{error.message}</p>;

  return (
    <>
      <FlatSection
        title="Pending Timesheet Approvals"
        badge={<Badge tone={entries.length ? "warn" : "ok"}>{entries.length}</Badge>}
        action={
          <span className="text-xs text-muted">
            {entries.length} entr{entries.length === 1 ? "y" : "ies"} awaiting action
          </span>
        }
      >
        {isLoading && !data ? (
          <div className="py-4">
            <TableSkeleton rows={4} />
          </div>
        ) : (
          <DataGrid
            id="hr-timesheets-approvals"
            flush
            columns={columns}
            rows={entries}
            rowKey={(e) => e.id}
            empty={<EmptyState compact title="No timesheet entries are waiting for your approval right now." />}
          />
        )}
      </FlatSection>

      {rejecting && (
        <Dialog
          open
          onOpenChange={(open) => !open && setRejecting(null)}
          title="Reject timesheet entry"
          description={`${rejecting.employeeName} · ${day(rejecting.workDate)} · ${rejecting.hours.toFixed(2)}h (${rejecting.targetEntityName})`}
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setRejecting(null)} disabled={decideMut.isPending}>
                Cancel
              </Button>
              <Button type="submit" form="reject-timesheet-form" variant="danger" loading={decideMut.isPending}>
                {decideMut.isPending ? "Rejecting…" : "Confirm reject"}
              </Button>
            </>
          }
        >
          <form
            id="reject-timesheet-form"
            onSubmit={(e) => {
              e.preventDefault();
              decideMut.mutate({ id: rejecting.id, decision: "reject", reason: rejectReason });
            }}
            className="space-y-4"
          >
            <Field
              label="Reason for rejection"
              htmlFor="reject-reason"
              hint="The staff member will see this note and can edit and resubmit."
            >
              <Textarea
                id="reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Wrong cost center or hours need adjustment"
                autoFocus
              />
            </Field>
          </form>
        </Dialog>
      )}
    </>
  );
}

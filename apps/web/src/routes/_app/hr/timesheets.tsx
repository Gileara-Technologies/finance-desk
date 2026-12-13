import { TIMESHEET_STATUS_LABEL, type TimesheetEntry, type TimesheetStatus } from "@finance-desk/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightLeft, Check, ChevronLeft, ChevronRight, Clock, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SectionTabs } from "@/components/ui/section-tabs";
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
  const e = new Date(`${end}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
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
      me?.units.some((u) => u.role === "approver" || u.role === "finance" || u.role === "admin" || u.hr === "manager" || u.hr === "officer" || u.hr === "admin"),
  );

  const approvalsQuery = useQuery({
    queryKey: ["timesheets", "approvals"],
    queryFn: () => api("GET /api/timesheets", { query: { scope: "approvals" }, unit: unit?.id }),
    enabled: canApprove,
    placeholderData: keepPreviousData,
  });

  const pendingCount = approvalsQuery.data?.entries.length ?? 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">HR · Timesheets</p>
          <h1 className="text-2xl font-semibold">Weekly Timesheets</h1>
          <p className="mt-1 text-sm text-muted">
            Log hours for your home company or cross-subsidiary assignments. Approved cross-subsidiary hours flow to Finance for monthly internal billing.
          </p>
        </div>
      </div>

      {canApprove && (
        <div className="mt-5">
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
        </div>
      )}

      {tab === "mine" ? (
        <MyTimesheetTab weekStart={weekStart} onWeekChange={setWeekStart} data={mineQuery.data} isLoading={mineQuery.isLoading} error={mineQuery.error} />
      ) : (
        <ApprovalsTab data={approvalsQuery.data} isLoading={approvalsQuery.isLoading} error={approvalsQuery.error} />
      )}
    </div>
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
    // Keep default form date inside the selected week when switching weeks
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

  return (
    <div className="mt-6 space-y-6">
      {/* Week selector + Submit button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="icon" aria-label="Previous week" onClick={() => onWeekChange(shiftIso(weekStart, -7))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant={weekStart === currentWeek ? "secondary" : "ghost"} size="sm" onClick={() => onWeekChange(currentWeek)}>
            Current week
          </Button>
          <Button variant="secondary" size="icon" aria-label="Next week" onClick={() => onWeekChange(shiftIso(weekStart, 7))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 text-sm font-medium">{formatWeekRange(weekStart, weekEnd)}</span>
        </div>

        <Button
          disabled={totals.draftCount === 0 || submitWeekMut.isPending}
          onClick={() => submitWeekMut.mutate()}
        >
          <Send className="h-4 w-4" />
          {submitWeekMut.isPending ? "Submitting..." : `Submit week for approval${totals.draftCount > 0 ? ` (${totals.draftCount})` : ""}`}
        </Button>
      </div>

      {error && <p className="text-sm text-danger">{error.message}</p>}

      {data && !data.employeeId && (
        <Card>
          <CardBody>
            <p className="text-sm text-muted">Your sign-in is not linked to an active staff record yet, so you cannot log timesheet hours.</p>
          </CardBody>
        </Card>
      )}

      {/* Weekly Totals Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardBody>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Total hours</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{totals.totalHours.toFixed(2)}h</p>
            <p className="mt-0.5 text-xs text-muted">{data?.entries.length ?? 0} logged entr{(data?.entries.length ?? 0) === 1 ? "y" : "ies"}</p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Home company hours</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{totals.homeHours.toFixed(2)}h</p>
            <p className="mt-0.5 text-xs text-muted">{data?.homeEntityName || "Home company"}</p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Cross-subsidiary hours</p>
              {totals.crossSubsidiaryHours > 0 && <Badge tone="warn">Billable</Badge>}
            </div>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{totals.crossSubsidiaryHours.toFixed(2)}h</p>
            <p className="mt-0.5 text-xs text-muted">Dual approval & internal recharge</p>
          </CardBody>
        </Card>
      </div>

      {/* Quick Log Hours Form */}
      {data?.employeeId && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-muted" />
              Log hours
            </CardTitle>
            {isFormCross && (
              <Badge tone="warn" className="gap-1">
                <ArrowRightLeft className="h-3 w-3" /> Cross-subsidiary
              </Badge>
            )}
          </CardHeader>
          <CardBody>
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
                <Input id="ts-cc" placeholder="e.g. Engineering, Audit, Retail" value={costCenter} onChange={(e) => setCostCenter(e.target.value)} />
              </Field>

              <Field label="Hours" htmlFor="ts-hours" className="md:col-span-3">
                <Input id="ts-hours" type="number" step="0.25" min="0.25" max="24" value={hours} onChange={(e) => setHours(e.target.value)} required />
              </Field>

              <Field label="Work description" htmlFor="ts-desc" className="md:col-span-9">
                <Input id="ts-desc" placeholder="Briefly describe the work performed" value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>

              <div className="flex items-end md:col-span-3">
                <Button type="submit" className="w-full" disabled={createMut.isPending}>
                  <Plus className="h-4 w-4" />
                  {createMut.isPending ? "Saving..." : "Log hours"}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      )}

      {/* Entries Table */}
      <Card>
        <CardHeader>
          <CardTitle>Entries for {formatWeekRange(weekStart, weekEnd)}</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          {isLoading && !data ? (
            <p className="px-5 py-6 text-sm text-muted">Loading timesheet...</p>
          ) : (data?.entries.length ?? 0) === 0 ? (
            <p className="px-5 py-6 text-sm text-muted">No hours logged for this week yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Company / Subsidiary</th>
                    <th className="px-4 py-3 font-medium">Cost center</th>
                    <th className="px-4 py-3 font-medium">Description</th>
                    <th className="px-4 py-3 text-right font-medium">Hours</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.entries.map((entry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-5 py-3">{day(entry.workDate)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{entry.targetEntityName}</span>
                          {entry.isCrossSubsidiary && <Badge tone="warn">Cross-subsidiary</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted">{entry.costCenter || "General"}</td>
                      <td className="max-w-xs px-4 py-3">
                        <p className="truncate">{entry.description || "–"}</p>
                        {entry.status === "rejected" && entry.rejectedReason && (
                          <p className="mt-0.5 text-xs text-danger">Rejected: {entry.rejectedReason}</p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-medium tabular-nums">{entry.hours.toFixed(2)}h</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge tone={statusTone(entry.status)}>{TIMESHEET_STATUS_LABEL[entry.status]}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        {entry.canEdit ? (
                          <div className="inline-flex items-center gap-1">
                            <Button variant="ghost" size="icon" aria-label="Edit entry" onClick={() => setEditing(entry)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Delete entry"
                              disabled={deleteMut.isPending}
                              onClick={() => deleteMut.mutate(entry.id)}
                            >
                              <Trash2 className="h-4 w-4 text-danger" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted">Locked</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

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
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Edit timesheet entry" description="Rejected entries move back to draft when saved so you can resubmit them.">
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" htmlFor="edit-ts-date">
            <Input id="edit-ts-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} required />
          </Field>
          <Field label="Hours" htmlFor="edit-ts-hours">
            <Input id="edit-ts-hours" type="number" step="0.25" min="0.25" max="24" value={hours} onChange={(e) => setHours(e.target.value)} required />
          </Field>
        </div>

        <Field label="Company / Subsidiary" htmlFor="edit-ts-company">
          <Select id="edit-ts-company" value={targetEntityId} onChange={(e) => setTargetEntityId(e.target.value)} required>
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
          <Input id="edit-ts-cc" value={costCenter} onChange={(e) => setCostCenter(e.target.value)} placeholder="e.g. Engineering" />
        </Field>

        <Field label="Description" htmlFor="edit-ts-desc">
          <Textarea id="edit-ts-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saveMut.isPending}>
            {saveMut.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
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

  if (error) return <p className="mt-6 text-sm text-danger">{error.message}</p>;

  const entries = data?.entries ?? [];

  return (
    <div className="mt-6">
      <Card>
        <CardHeader>
          <CardTitle>Pending Timesheet Approvals</CardTitle>
          <span className="text-sm text-muted">
            {entries.length} entr{entries.length === 1 ? "y" : "ies"} awaiting action
          </span>
        </CardHeader>
        <CardBody className="p-0">
          {isLoading && !data ? (
            <p className="px-5 py-6 text-sm text-muted">Loading pending approvals...</p>
          ) : entries.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted">No timesheet entries are waiting for your approval right now.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-5 py-3 font-medium">Staff</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Home → Target</th>
                    <th className="px-4 py-3 font-medium">Cost center</th>
                    <th className="px-4 py-3 text-right font-medium">Hours</th>
                    <th className="px-4 py-3 font-medium">Stage</th>
                    <th className="px-5 py-3 text-right font-medium">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className="px-5 py-3">
                        <p className="font-medium">{entry.employeeName}</p>
                        {entry.description && <p className="max-w-xs truncate text-xs text-muted">{entry.description}</p>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{day(entry.workDate)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{entry.homeEntityName}</span>
                          {entry.isCrossSubsidiary && (
                            <>
                              <span className="text-muted">→</span>
                              <span className="font-medium">{entry.targetEntityName}</span>
                              <Badge tone="warn">Cross-subsidiary</Badge>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted">{entry.costCenter || "General"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-medium tabular-nums">{entry.hours.toFixed(2)}h</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge tone={statusTone(entry.status)}>{TIMESHEET_STATUS_LABEL[entry.status]}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {entry.canApprove && (
                            <Button
                              size="sm"
                              disabled={decideMut.isPending}
                              onClick={() => decideMut.mutate({ id: entry.id, decision: "approve" })}
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </Button>
                          )}
                          {entry.canReject && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={decideMut.isPending}
                              onClick={() => {
                                setRejecting(entry);
                                setRejectReason("");
                              }}
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {rejecting && (
        <Dialog
          open
          onOpenChange={(open) => !open && setRejecting(null)}
          title="Reject timesheet entry"
          description={`${rejecting.employeeName} · ${day(rejecting.workDate)} · ${rejecting.hours.toFixed(2)}h (${rejecting.targetEntityName})`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              decideMut.mutate({ id: rejecting.id, decision: "reject", reason: rejectReason });
            }}
            className="space-y-4"
          >
            <Field label="Reason for rejection" htmlFor="reject-reason" hint="The staff member will see this note and can edit and resubmit.">
              <Textarea
                id="reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Wrong cost center or hours need adjustment"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRejecting(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={decideMut.isPending}>
                {decideMut.isPending ? "Rejecting..." : "Confirm reject"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

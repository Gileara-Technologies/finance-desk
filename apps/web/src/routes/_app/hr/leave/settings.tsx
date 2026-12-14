import {
  ACCRUAL_LABEL,
  CATEGORY_LABEL,
  EmploymentCategory,
  LeavePolicyInput,
  LeaveTypeEdit,
  type LeavePolicy,
  type LeaveSettings,
  type LeaveType,
} from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ChevronRight, FileCheck2, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { EmptyState, PageBody, PageHeader, PageShell } from "@/components/layout";
import { SettingsLayout, type SettingsNavGroup } from "@/components/layout/SettingsLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { day, useLeaveSettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/settings")({ component: Settings });

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["hr", "leave"] });
}

/** Focused single-column section header inside SettingsLayout. */
function SettingsSection({
  title,
  description,
  action,
  first = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn("space-y-5", !first && "mt-8 border-t border-border pt-7")}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/70 pb-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
          {description && <p className="text-[12.5px] leading-relaxed text-muted">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

type LeaveSettingsSection = "types" | "policies" | "holidays";

const LEAVE_NAV_GROUPS: SettingsNavGroup[] = [
  {
    heading: "Leave",
    items: [
      { id: "types", label: "Leave types", icon: <ListChecks /> },
      { id: "policies", label: "Policies", icon: <FileCheck2 /> },
      { id: "holidays", label: "Public holidays", icon: <CalendarDays /> },
    ],
  },
];

/** Leave types, the policies that set entitlements, and holidays. HR officers see them; HR admins change them. */
function Settings() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [activeId, setActiveId] = useState<LeaveSettingsSection>("types");
  const { data, isLoading, error } = useLeaveSettings(year);
  return (
    <PageShell>
      <PageHeader
        title="Leave settings"
        subtitle="Leave types, entitlement policies, and public holidays."
      />
      <PageBody>
        {isLoading && <TableSkeleton rows={6} />}
        {error && <p className="text-sm text-danger">{error.message}</p>}
        {data && (
          <SettingsLayout
            title="Leave settings"
            groups={LEAVE_NAV_GROUPS}
            activeId={activeId}
            onSelect={(id) => setActiveId(id as LeaveSettingsSection)}
          >
            {activeId === "types" && <Types data={data} />}
            {activeId === "policies" && <Policies data={data} />}
            {activeId === "holidays" && <Holidays data={data} year={year} setYear={setYear} />}
          </SettingsLayout>
        )}
      </PageBody>
    </PageShell>
  );
}

function Types({ data }: { data: LeaveSettings }) {
  const [editing, setEditing] = useState<LeaveType | null>(null);
  return (
    <SettingsSection
      first
      title="Kinds of leave"
      description={
        data.groupAdmin
          ? "Configure paid/unpaid status, balance tracking, calendar-day counting, and document requirements."
          : "Changed by an HR admin for the whole group."
      }
    >
      <div className="overflow-x-auto border-y border-border">
        <table className="w-full text-[13px]">
          <thead className="border-b border-border bg-surface-2/35 text-left text-[11px] uppercase tracking-[0.04em] text-muted">
            <tr>
              <th className="py-2 pr-3 font-medium">Leave</th>
              <th className="py-2 pr-3 font-medium">Days</th>
              <th className="py-2 pr-3 font-medium">Rules</th>
              <th className="py-2 text-right font-medium" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.types.map((t) => (
              <tr key={t.id}>
                <td className="py-2.5 pr-3 font-medium">
                  {t.name} {!t.active && <Badge className="ml-1">Not offered</Badge>}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums">
                  {t.tracked ? `${t.days} a year` : t.days ? `at most ${t.days} at a time` : "No limit"}
                </td>
                <td className="py-2.5 pr-3 text-muted">
                  {[
                    t.paid ? "Paid" : "Unpaid",
                    t.tracked ? "balance kept" : "no balance",
                    t.countsWeekends ? "calendar days" : "working days",
                    t.needsDocument && "document needed",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </td>
                <td className="py-2.5 text-right">
                  {data.groupAdmin && (
                    <Button variant="ghost" size="icon" aria-label={`Change ${t.name}`} onClick={() => setEditing(t)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <EditType type={editing} onClose={() => setEditing(null)} />}
    </SettingsSection>
  );
}

function Check({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" {...props} /> {label}
    </label>
  );
}

function EditType({ type, onClose }: { type: LeaveType; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(LeaveTypeEdit),
    defaultValues: {
      name: type.name,
      paid: type.paid,
      tracked: type.tracked,
      needsDocument: type.needsDocument,
      countsWeekends: type.countsWeekends,
      days: type.days,
      active: type.active,
    },
  });
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: (body: LeaveTypeEdit) => api("PUT /api/hr/leave/types/:id", { params: { id: type.id }, body }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const tracked = form.watch("tracked");
  const e = form.formState.errors;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Change ${type.name}`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-leave-type-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="edit-leave-type-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="t-name" error={e.name?.message}>
          <Input id="t-name" {...form.register("name")} />
        </Field>
        <Field
          label={tracked ? "Days a year (unless a policy says otherwise)" : "Most days at a time (0: no limit)"}
          htmlFor="t-days"
          error={e.days?.message}
        >
          <Input id="t-days" type="number" step="0.5" min={0} {...form.register("days")} />
        </Field>
        <Check label="Paid" {...form.register("paid")} />
        <Check label="Keep a balance (entitlement each year)" {...form.register("tracked")} />
        <Check label="Count every calendar day, not working days" {...form.register("countsWeekends")} />
        <Check label="Needs a document (a medical certificate, say)" {...form.register("needsDocument")} />
        <Check label="Offered" {...form.register("active")} />
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function Policies({ data }: { data: LeaveSettings }) {
  const [editing, setEditing] = useState<LeavePolicy | "new" | null>(null);
  const [removing, setRemoving] = useState<LeavePolicy | null>(null);
  const refresh = useRefresh();
  const remove = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/leave/policies/:id/remove", { params: { id } }),
    onSuccess: () => {
      refresh();
      setRemoving(null);
    },
  });
  const canEdit = (p: LeavePolicy) =>
    p.entityId === null ? data.groupAdmin : data.adminUnits.some((u) => u.id === p.entityId);
  const typeName = (id: string) => data.types.find((t) => t.id === id)?.name ?? id;

  return (
    <SettingsSection
      first
      title="Entitlement policies"
      description='For leave with a balance. The most specific policy applies: the person&apos;s own company before the group, and their employment category before "every category". With none, the leave type&apos;s own days apply, all at the start of the year, with nothing carried over.'
      action={
        (data.groupAdmin || data.adminUnits.length > 0) && (
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" /> Add a policy
          </Button>
        )
      }
    >
      {remove.error && !removing && <p className="text-sm text-danger">{remove.error.message}</p>}
      {data.policies.length === 0 ? (
        <EmptyState compact title="No policies yet." />
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data.policies.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">
                  {typeName(p.typeId)}: {p.entityName},{" "}
                  {p.category ? CATEGORY_LABEL[p.category].toLowerCase() : "every category"}
                </p>
                <p className="text-xs text-muted">
                  {p.days} days a year, {ACCRUAL_LABEL[p.accrual].toLowerCase()}; up to {p.carryOverMax} carried over ·
                  changed {day(p.updatedAt)} by {p.updatedBy}
                </p>
              </div>
              {canEdit(p) && (
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" aria-label="Change policy" onClick={() => setEditing(p)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Remove policy" onClick={() => setRemoving(p)}>
                    <Trash2 className="h-3.5 w-3.5 text-danger" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <EditPolicy data={data} policy={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <Dialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove policy"
        description={
          removing
            ? `Remove the ${typeName(removing.typeId)} policy for ${removing.entityName}?`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={remove.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => removing && remove.mutate(removing.id)}
            >
              Remove policy
            </Button>
          </>
        }
      >
        {remove.error && <p className="text-sm text-danger">{remove.error.message}</p>}
        <p className="text-sm text-muted">
          Future entitlements will fall back to the next matching policy or the leave type default.
        </p>
      </Dialog>
    </SettingsSection>
  );
}

function EditPolicy({
  data,
  policy,
  onClose,
}: {
  data: LeaveSettings;
  policy: LeavePolicy | null;
  onClose: () => void;
}) {
  const tracked = data.types.filter((t) => t.tracked);
  const form = useForm({
    resolver: zodResolver(LeavePolicyInput),
    defaultValues: {
      typeId: policy?.typeId ?? tracked[0]?.id ?? "",
      entityId: policy?.entityId ?? (data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? "")),
      category: policy?.category ?? "",
      days: policy?.days ?? 15,
      accrual: policy?.accrual ?? "yearly",
      carryOverMax: policy?.carryOverMax ?? 0,
    },
  });
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: (body: LeavePolicyInput) =>
      policy
        ? api("PUT /api/hr/leave/policies/:id", { params: { id: policy.id }, body })
        : api("POST /api/hr/leave/policies", { body }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const e = form.formState.errors;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={policy ? "Change the policy" : "Add a policy"}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-leave-policy-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="edit-leave-policy-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Leave" htmlFor="p-type">
          <Select id="p-type" {...form.register("typeId")}>
            {tracked.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Applies to" htmlFor="p-entity">
          <Select id="p-entity" {...form.register("entityId")}>
            {data.groupAdmin && <option value="">The whole group</option>}
            {data.adminUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Employment category" htmlFor="p-cat">
          <Select id="p-cat" {...form.register("category")}>
            <option value="">Every category</option>
            {EmploymentCategory.options.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Days a year" htmlFor="p-days" error={e.days?.message}>
          <Input id="p-days" type="number" step="0.5" min={0} {...form.register("days")} />
        </Field>
        <Field label="Given" htmlFor="p-acc">
          <Select id="p-acc" {...form.register("accrual")}>
            {(["yearly", "monthly"] as const).map((a) => (
              <option key={a} value={a}>
                {ACCRUAL_LABEL[a]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Most days carried into next year"
          htmlFor="p-carry"
          error={e.carryOverMax?.message}
          hint="The rest expires at year end"
        >
          <Input id="p-carry" type="number" step="0.5" min={0} {...form.register("carryOverMax")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

function Holidays({ data, year, setYear }: { data: LeaveSettings; year: number; setYear: (y: number) => void }) {
  const [day_, setDay] = useState("");
  const [name, setName] = useState("");
  const [entityId, setEntityId] = useState(data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""));
  const [removing, setRemoving] = useState<LeaveSettings["holidays"][number] | null>(null);
  const refresh = useRefresh();
  const add = useMutation({
    mutationFn: () => api("POST /api/hr/leave/holidays", { body: { day: day_, name, entityId } }),
    onSuccess: () => {
      refresh();
      setDay("");
      setName("");
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/leave/holidays/:id/remove", { params: { id } }),
    onSuccess: () => {
      refresh();
      setRemoving(null);
    },
  });
  const canEdit = (id: string | null) =>
    id === null ? data.groupAdmin : data.adminUnits.some((u) => u.id === id);
  const mayAdd = data.groupAdmin || data.adminUnits.length > 0;

  return (
    <SettingsSection
      first
      title="Holidays"
      description="Leave days don't count these. Check Ghana's public holidays against the government's notices each year: add the Eid dates and any day moved to a Monday as they are announced."
      action={
        <div className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-2/40 px-1 py-0.5">
          <Button variant="ghost" size="icon" aria-label="Year before" onClick={() => setYear(year - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-12 text-center text-sm font-medium tabular-nums">{year}</span>
          <Button variant="ghost" size="icon" aria-label="Year after" onClick={() => setYear(year + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      }
    >
      {data.holidays.length === 0 && (
        <p className="rounded-md border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-sm text-warn">
          No holidays are set for {year} yet, so leave in {year} counts every weekday.
        </p>
      )}
      {remove.error && !removing && <p className="text-sm text-danger">{remove.error.message}</p>}

      {data.holidays.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {data.holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="inline-block w-32 font-medium tabular-nums">{day(h.day)}</span>
                <span>{h.name}</span>
                {h.entityId && <Badge className="ml-2">{h.entityName} only</Badge>}
              </span>
              {canEdit(h.entityId) && (
                <Button variant="ghost" size="icon" aria-label={`Remove ${h.name}`} onClick={() => setRemoving(h)}>
                  <Trash2 className="h-3.5 w-3.5 text-danger" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {mayAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid gap-3 pt-2 sm:grid-cols-[10rem_1fr_11rem_auto] sm:items-end"
        >
          <Field label="Date" htmlFor="h-day">
            <Input id="h-day" type="date" value={day_} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Name" htmlFor="h-name">
            <Input id="h-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="For" htmlFor="h-for">
            <Select id="h-for" value={entityId} onChange={(e) => setEntityId(e.target.value)}>
              {data.groupAdmin && <option value="">Everyone (public holiday)</option>}
              {data.adminUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} only
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" loading={add.isPending} disabled={!day_ || !name.trim()}>
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
          {add.error && <p className="text-sm text-danger sm:col-span-4">{add.error.message}</p>}
        </form>
      )}

      <Dialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove holiday"
        description={removing ? `Remove ${removing.name} (${day(removing.day)})?` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={remove.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => removing && remove.mutate(removing.id)}
            >
              Remove
            </Button>
          </>
        }
      >
        {remove.error && <p className="text-sm text-danger">{remove.error.message}</p>}
        <p className="text-sm text-muted">New leave requests on this date will count it as a working day.</p>
      </Dialog>
    </SettingsSection>
  );
}

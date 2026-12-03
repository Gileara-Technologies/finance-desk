import { ACCRUAL_LABEL, CATEGORY_LABEL, EmploymentCategory, LeavePolicyInput, LeaveTypeEdit, type LeavePolicy, type LeaveSettings, type LeaveType } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { day, useLeaveSettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/leave/settings")({ component: Settings });

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["hr", "leave"] });
}

/** Leave types, the policies that set entitlements, and holidays. HR officers see them; HR admins change them. */
function Settings() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, isLoading, error } = useLeaveSettings(year);
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Leave settings</h1>
      <p className="mt-1 text-sm text-muted">Every change is recorded in the activity log. Changing an entitlement affects what Centra writes from now on; balances already in the ledger stay, and HR corrects them with adjustments.</p>
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}
      {error && <p className="mt-6 text-sm text-danger">{error.message}</p>}
      {data && (
        <>
          <Types data={data} />
          <Policies data={data} />
          <Holidays data={data} year={year} setYear={setYear} />
        </>
      )}
    </div>
  );
}

function Types({ data }: { data: LeaveSettings }) {
  const [editing, setEditing] = useState<LeaveType | null>(null);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Kinds of leave</CardTitle>
        {!data.groupAdmin && <span className="text-xs text-muted">Changed by an HR admin for the whole group</span>}
      </CardHeader>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
            <tr>
              <th className="px-5 py-2 font-medium">Leave</th>
              <th className="px-3 py-2 font-medium">Days</th>
              <th className="px-3 py-2 font-medium">Rules</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {data.types.map((t) => (
              <tr key={t.id} className="border-b border-border last:border-0">
                <td className="px-5 py-2.5 font-medium">
                  {t.name} {!t.active && <Badge className="ml-1">Not offered</Badge>}
                </td>
                <td className="px-3 py-2.5">{t.tracked ? `${t.days} a year` : t.days ? `at most ${t.days} at a time` : "No limit"}</td>
                <td className="px-3 py-2.5 text-muted">{[t.paid ? "Paid" : "Unpaid", t.tracked ? "balance kept" : "no balance", t.countsWeekends ? "calendar days" : "working days", t.needsDocument && "document needed"].filter(Boolean).join(" · ")}</td>
                <td className="px-3 py-2.5 text-right">
                  {data.groupAdmin && (
                    <Button variant="ghost" size="sm" aria-label={`Change ${t.name}`} onClick={() => setEditing(t)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <EditType type={editing} onClose={() => setEditing(null)} />}
    </Card>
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
  const form = useForm({ resolver: zodResolver(LeaveTypeEdit), defaultValues: { name: type.name, paid: type.paid, tracked: type.tracked, needsDocument: type.needsDocument, countsWeekends: type.countsWeekends, days: type.days, active: type.active } });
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
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Change ${type.name}`}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="t-name" error={e.name?.message}>
          <Input id="t-name" {...form.register("name")} />
        </Field>
        <Field label={tracked ? "Days a year (unless a policy says otherwise)" : "Most days at a time (0: no limit)"} htmlFor="t-days" error={e.days?.message}>
          <Input id="t-days" type="number" step="0.5" min={0} {...form.register("days")} />
        </Field>
        <Check label="Paid" {...form.register("paid")} />
        <Check label="Keep a balance (entitlement each year)" {...form.register("tracked")} />
        <Check label="Count every calendar day, not working days" {...form.register("countsWeekends")} />
        <Check label="Needs a document (a medical certificate, say)" {...form.register("needsDocument")} />
        <Check label="Offered" {...form.register("active")} />
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Policies({ data }: { data: LeaveSettings }) {
  const [editing, setEditing] = useState<LeavePolicy | "new" | null>(null);
  const refresh = useRefresh();
  const remove = useMutation({ mutationFn: (id: string) => api("POST /api/hr/leave/policies/:id/remove", { params: { id } }), onSuccess: refresh });
  const canEdit = (p: LeavePolicy) => (p.entityId === null ? data.groupAdmin : data.adminUnits.some((u) => u.id === p.entityId));
  const typeName = (id: string) => data.types.find((t) => t.id === id)?.name ?? id;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Entitlement policies</CardTitle>
        {(data.groupAdmin || data.adminUnits.length > 0) && (
          <Button variant="secondary" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add a policy
          </Button>
        )}
      </CardHeader>
      <p className="px-5 pb-3 text-xs text-muted">For leave with a balance. The most specific policy applies: the person's own company before the group, and their employment category before "every category". With none, the leave type's own days apply, all at the start of the year, with nothing carried over.</p>
      {remove.error && <p className="px-5 pb-2 text-sm text-danger">{remove.error.message}</p>}
      {data.policies.length === 0 && <p className="px-5 pb-4 text-sm text-muted">No policies yet.</p>}
      <ul>
        {data.policies.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
            <div>
              <p className="font-medium">
                {typeName(p.typeId)}: {p.entityName}, {p.category ? CATEGORY_LABEL[p.category].toLowerCase() : "every category"}
              </p>
              <p className="text-xs text-muted">
                {p.days} days a year, {ACCRUAL_LABEL[p.accrual].toLowerCase()}; up to {p.carryOverMax} carried over · changed {day(p.updatedAt)} by {p.updatedBy}
              </p>
            </div>
            {canEdit(p) && (
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" aria-label="Change policy" onClick={() => setEditing(p)}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" aria-label="Remove policy" onClick={() => confirm("Remove this policy?") && remove.mutate(p.id)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing && <EditPolicy data={data} policy={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function EditPolicy({ data, policy, onClose }: { data: LeaveSettings; policy: LeavePolicy | null; onClose: () => void }) {
  const tracked = data.types.filter((t) => t.tracked);
  const form = useForm({
    resolver: zodResolver(LeavePolicyInput),
    defaultValues: { typeId: policy?.typeId ?? tracked[0]?.id ?? "", entityId: policy?.entityId ?? (data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? "")), category: policy?.category ?? "", days: policy?.days ?? 15, accrual: policy?.accrual ?? "yearly", carryOverMax: policy?.carryOverMax ?? 0 },
  });
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: (body: LeavePolicyInput) => (policy ? api("PUT /api/hr/leave/policies/:id", { params: { id: policy.id }, body }) : api("POST /api/hr/leave/policies", { body })),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={policy ? "Change the policy" : "Add a policy"}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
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
        <Field label="Most days carried into next year" htmlFor="p-carry" error={e.carryOverMax?.message} hint="The rest expires at year end">
          <Input id="p-carry" type="number" step="0.5" min={0} {...form.register("carryOverMax")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Holidays({ data, year, setYear }: { data: LeaveSettings; year: number; setYear: (y: number) => void }) {
  const [day_, setDay] = useState("");
  const [name, setName] = useState("");
  const [entityId, setEntityId] = useState(data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""));
  const refresh = useRefresh();
  const add = useMutation({
    mutationFn: () => api("POST /api/hr/leave/holidays", { body: { day: day_, name, entityId } }),
    onSuccess: () => {
      refresh();
      setDay("");
      setName("");
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api("POST /api/hr/leave/holidays/:id/remove", { params: { id } }), onSuccess: refresh });
  const canEdit = (id: string | null) => (id === null ? data.groupAdmin : data.adminUnits.some((u) => u.id === id));
  const mayAdd = data.groupAdmin || data.adminUnits.length > 0;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Holidays</CardTitle>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Year before" onClick={() => setYear(year - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-12 text-center text-sm font-medium">{year}</span>
          <Button variant="ghost" size="icon" aria-label="Year after" onClick={() => setYear(year + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <p className="px-5 pb-3 text-xs text-muted">Leave days don't count these. Check Ghana's public holidays against the government's notices each year: add the Eid dates and any day moved to a Monday as they are announced.</p>
      {data.holidays.length === 0 && <p className="px-5 pb-4 text-sm text-warn">No holidays are set for {year} yet, so leave in {year} counts every weekday.</p>}
      {remove.error && <p className="px-5 pb-2 text-sm text-danger">{remove.error.message}</p>}
      <ul>
        {data.holidays.map((h) => (
          <li key={h.id} className="flex items-center justify-between gap-3 border-t border-border px-5 py-2 text-sm">
            <span>
              <span className="inline-block w-32 font-medium">{day(h.day)}</span> {h.name}
              {h.entityId && <Badge className="ml-2">{h.entityName} only</Badge>}
            </span>
            {canEdit(h.entityId) && (
              <Button variant="ghost" size="sm" aria-label={`Remove ${h.name}`} onClick={() => confirm(`Remove ${h.name}?`) && remove.mutate(h.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {mayAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid gap-3 border-t border-border px-5 py-4 sm:grid-cols-[10rem_1fr_12rem_auto] sm:items-end"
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
          <Button type="submit" disabled={add.isPending || !day_ || !name.trim()}>
            <Plus className="h-4 w-4" /> Add
          </Button>
          {add.error && <p className="text-sm text-danger sm:col-span-4">{add.error.message}</p>}
        </form>
      )}
    </Card>
  );
}

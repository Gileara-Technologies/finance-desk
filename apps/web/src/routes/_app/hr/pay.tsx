import { BandInput, type PaySettings, type SalaryBand } from "@finance-desk/contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FilterBar, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cedis, usePaySettings } from "@/lib/hr";

export const Route = createFileRoute("/_app/hr/pay")({ component: PayPage });

/** Salary bands for HR. Payroll, the PAYE table and payslips come later (docs/HR-0.17-PLAN.md): the
 * group pays plain compensation for now, kept on each person's record. */
function PayPage() {
  const { data, error, isLoading } = usePaySettings();
  const [editing, setEditing] = useState<SalaryBand | "new" | null>(null);
  const [removing, setRemoving] = useState<SalaryBand | null>(null);
  const [search, setSearch] = useState("");
  const qc = useQueryClient();

  const remove = useMutation({
    mutationFn: (id: string) => api("POST /api/hr/pay/bands/:id/remove", { params: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "pay"] });
      setRemoving(null);
    },
  });

  const canAdd = Boolean(data && (data.groupAdmin || data.adminUnits.length > 0));

  const filtered = useMemo(() => {
    const bands = data?.bands ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return bands;
    return bands.filter((b) => b.grade.toLowerCase().includes(q) || b.entityName.toLowerCase().includes(q));
  }, [data?.bands, search]);

  const stats = useMemo(() => {
    const bands = data?.bands ?? [];
    const entities = new Set(bands.map((b) => b.entityName)).size;
    const groupBands = bands.filter((b) => !b.entityId).length;
    return { total: bands.length, entities, groupBands };
  }, [data?.bands]);

  const columns: DataGridColumn<SalaryBand>[] = useMemo(
    () => [
      {
        key: "grade",
        header: "Grade",
        sortable: true,
        sortValue: (b) => b.grade,
        render: (b) => <span className="font-medium text-text">{b.grade}</span>,
      },
      {
        key: "entity",
        header: "For",
        sortable: true,
        sortValue: (b) => b.entityName,
        render: (b) => <span className="text-muted">{b.entityName}</span>,
      },
      {
        key: "min",
        header: "Minimum",
        align: "right",
        sortable: true,
        sortValue: (b) => Number(b.min) || 0,
        render: (b) => <span className="whitespace-nowrap font-mono tabular-nums">{cedis(b.min)}</span>,
      },
      {
        key: "mid",
        header: "Midpoint",
        align: "right",
        sortable: true,
        sortValue: (b) => Number(b.mid) || 0,
        render: (b) => <span className="whitespace-nowrap font-mono tabular-nums">{cedis(b.mid)}</span>,
      },
      {
        key: "max",
        header: "Maximum",
        align: "right",
        sortable: true,
        sortValue: (b) => Number(b.max) || 0,
        render: (b) => <span className="whitespace-nowrap font-mono tabular-nums">{cedis(b.max)}</span>,
      },
      {
        key: "actions",
        header: "",
        align: "right",
        hideable: false,
        width: 96,
        render: (b) =>
          b.can.edit ? (
            <div className="inline-flex items-center justify-end gap-1">
              <Button variant="ghost" size="icon" aria-label={`Change band ${b.grade}`} onClick={() => setEditing(b)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Remove band ${b.grade}`} onClick={() => setRemoving(b)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ) : null,
      },
    ],
    [],
  );

  return (
    <PageShell>
      <PageHeader
        title="Pay"
        subtitle="Salary bands by grade. Each person's pay and approved pay changes are on their record."
        actions={
          canAdd ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" /> Add band
            </Button>
          ) : undefined
        }
      />
      <PageBody flush>
        {isLoading && <EmptyState compact title="Loading salary bands…" description="Fetching grade bands for your companies." />}
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error.message}
          </div>
        )}
        {data && (
          <>
            <StatStrip cols={3}>
              <MetricTile label="Salary bands" value={stats.total} />
              <MetricTile label="Group-wide bands" value={stats.groupBands} tone="accent" />
              <MetricTile label="Scopes covered" value={stats.entities} />
            </StatStrip>

            <FilterBar>
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by grade or company…"
                  className="pl-8"
                  aria-label="Filter salary bands"
                />
              </div>
            </FilterBar>

            {remove.error && (
              <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
                {remove.error.message}
              </div>
            )}

            <DataGrid
              id="hr-salary-bands"
              flush
              columns={columns}
              rows={filtered}
              rowKey={(b) => b.id}
              empty={
                <EmptyState
                  compact
                  title={search.trim() ? "No matching salary bands" : "No salary bands yet"}
                  description={
                    search.trim()
                      ? "Try clearing the search filter."
                      : "A pay change outside its grade's band is marked for the people approving it."
                  }
                  action={
                    canAdd && !search.trim() ? (
                      <Button size="sm" onClick={() => setEditing("new")}>
                        <Plus className="h-4 w-4" /> Add band
                      </Button>
                    ) : undefined
                  }
                />
              }
            />

            {editing && <BandDialog band={editing === "new" ? null : editing} data={data} onClose={() => setEditing(null)} />}

            {removing && (
              <Dialog
                open
                size="sm"
                onOpenChange={(o) => !o && setRemoving(null)}
                title={`Remove band ${removing.grade}?`}
                description={`This removes the ${removing.grade} salary band for ${removing.entityName}. Existing employee records are not changed.`}
                footer={
                  <>
                    <Button variant="ghost" onClick={() => setRemoving(null)} disabled={remove.isPending}>
                      Cancel
                    </Button>
                    <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                      Remove band
                    </Button>
                  </>
                }
              >
                <p className="text-sm text-muted">
                  Current range: <span className="font-mono tabular-nums text-text">{cedis(removing.min)}</span> –{" "}
                  <span className="font-mono tabular-nums text-text">{cedis(removing.max)}</span> (midpoint{" "}
                  <span className="font-mono tabular-nums text-text">{cedis(removing.mid)}</span>).
                </p>
                {remove.error && <p className="mt-3 text-sm text-danger">{remove.error.message}</p>}
              </Dialog>
            )}
          </>
        )}
      </PageBody>
    </PageShell>
  );
}

function BandDialog({ band, data, onClose }: { band: SalaryBand | null; data: PaySettings; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(BandInput),
    defaultValues: {
      entityId: band ? (band.entityId ?? "") : data.groupAdmin ? "" : (data.adminUnits[0]?.id ?? ""),
      grade: band?.grade ?? "",
      min: band?.min ?? "",
      mid: band?.mid ?? "",
      max: band?.max ?? "",
    },
  });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: BandInput) => (band ? api("PUT /api/hr/pay/bands/:id", { params: { id: band.id }, body }) : api("POST /api/hr/pay/bands", { body })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hr", "pay"] });
      onClose();
    },
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={band ? `Change band ${band.grade}` : "Add a salary band"}
      description="Basic pay a month, in cedis. A company's own band wins over a group band for the same grade."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="hr-band-form" loading={save.isPending}>
            Save band
          </Button>
        </>
      }
    >
      <form id="hr-band-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        <Field label="For" htmlFor="b-entity">
          <Select id="b-entity" {...form.register("entityId")}>
            {data.groupAdmin && <option value="">Whole group</option>}
            {data.adminUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Grade" htmlFor="b-grade" error={e.grade?.message}>
          <Input id="b-grade" {...form.register("grade")} />
        </Field>
        <Field label="Minimum" htmlFor="b-min" error={e.min?.message}>
          <Input id="b-min" inputMode="decimal" {...form.register("min")} />
        </Field>
        <Field label="Midpoint" htmlFor="b-mid" error={e.mid?.message}>
          <Input id="b-mid" inputMode="decimal" {...form.register("mid")} />
        </Field>
        <Field label="Maximum" htmlFor="b-max" error={e.max?.message}>
          <Input id="b-max" inputMode="decimal" {...form.register("max")} />
        </Field>
        {save.error && <p className="text-sm text-danger sm:col-span-2">{save.error.message}</p>}
      </form>
    </Dialog>
  );
}

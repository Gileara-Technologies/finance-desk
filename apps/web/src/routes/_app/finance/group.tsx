import { DataGrid, type DataGridColumn } from "@/components/data-grid";
import { EmptyState, FlatSection, MetricTile, PageBody, PageHeader, PageShell, StatStrip } from "@/components/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatStripSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import type { GroupUnit, Unit } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Building2, Download, ExternalLink, Image as ImageIcon, Plus, Users } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { api, rememberUnit } from "@/lib/api";
import { cn } from "@/lib/cn";
import { exportCsv, type Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";
import { pageLink } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/group")({ component: GroupPage });

const n = (v: string | number | undefined) => Number(v || 0);
const depthOf = (u: { path?: string[] }) => Math.max(0, (u.path?.length ?? 1) - 1);

/** Walk units in tree order: each parent immediately followed by its children. */
function orderTree<T extends { id: string; parentId: string | null; name: string }>(items: T[]): T[] {
  const byId = new Map(items.map((u) => [u.id, u]));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const u of items) {
    if (u.parentId && byId.has(u.parentId)) {
      const list = children.get(u.parentId) ?? [];
      list.push(u);
      children.set(u.parentId, list);
    } else {
      roots.push(u);
    }
  }
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  roots.sort(byName);
  for (const list of children.values()) list.sort(byName);
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (u: T) => {
    if (seen.has(u.id)) return;
    seen.add(u.id);
    out.push(u);
    for (const c of children.get(u.id) ?? []) walk(c);
  };
  for (const r of roots) walk(r);
  for (const u of items) walk(u);
  return out;
}

/** Shrink an uploaded logo or icon to fit the server's 1 MB base64 cap: PNG up to 2048 px, JPEG if still large. */
async function shrinkImage(file: File, max = 2048): Promise<{ contentType: "image/png" | "image/jpeg"; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that image file."));
      el.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not process the image.");
    ctx.drawImage(img, 0, 0, width, height);

    const png = canvas.toDataURL("image/png").split(",")[1] || "";
    if (png.length <= 1_350_000) return { contentType: "image/png", data: png };

    for (const quality of [0.85, 0.72, 0.55]) {
      const jpg = canvas.toDataURL("image/jpeg", quality).split(",")[1] || "";
      if (jpg.length <= 1_350_000) return { contentType: "image/jpeg", data: jpg };
    }
    throw new Error("The image is still too large after shrinking. Try a smaller file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Group view: this year's figures rolled up the unit tree, plus unit and asset management for admins. */
function GroupPage() {
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const { data, isLoading, error } = useQuery({
    queryKey: ["group"],
    queryFn: () => api("GET /api/group"),
    enabled: Boolean(me?.units.length),
  });

  const ordered = useMemo(() => orderTree(data?.units ?? []), [data?.units]);
  const childParents = useMemo(() => new Set(ordered.map((u) => u.parentId).filter((id): id is string => Boolean(id))), [ordered]);
  const minDepth = useMemo(() => (ordered.length ? Math.min(...ordered.map(depthOf)) : 0), [ordered]);

  // Top-level visible units (roots in the visible set) give non-overlapping totals for the KPI cards.
  const kpis = useMemo(() => {
    const visibleIds = new Set(ordered.map((u) => u.id));
    const roots = ordered.filter((u) => !u.parentId || !visibleIds.has(u.parentId));
    return roots.reduce(
      (acc, u) => {
        const f = childParents.has(u.id) ? u.total : u.own;
        return {
          invoices: acc.invoices + f.invoices,
          invoiced: acc.invoiced + n(f.invoiced),
          received: acc.received + n(f.received),
          outstanding: acc.outstanding + n(f.outstanding),
          requests: acc.requests + f.requests,
          pending: acc.pending + n(f.expenditurePending),
          approved: acc.approved + n(f.expenditureApproved),
          paid: acc.paid + n(f.expenditurePaid),
        };
      },
      { invoices: 0, invoiced: 0, received: 0, outstanding: 0, requests: 0, pending: 0, approved: 0, paid: 0 },
    );
  }, [ordered, childParents]);

  const adminUnits = useMemo(() => orderTree((me?.units ?? []).filter((u) => u.role === "admin")), [me?.units]);
  const isAdminAnywhere = adminUnits.length > 0;

  const switchUnit = useCallback(
    (unitId: string, to?: "/finance" | "/finance/invoices" | "/finance/expenditure" | "/finance/budget") => {
      rememberUnit(unitId);
      void qc.invalidateQueries();
      if (to) {
        void navigate({ to });
      } else {
        const target = ordered.find((u) => u.id === unitId);
        toast(`Working in ${target?.name ?? "selected unit"}.`);
      }
    },
    [qc, navigate, ordered],
  );

  const unitColumns = useMemo<DataGridColumn<GroupUnit>[]>(() => {
    const figuresOf = (u: GroupUnit) => (childParents.has(u.id) ? u.total : u.own);
    return [
      {
        key: "unit",
        header: "Unit",
        stickyLeft: true,
        hideable: false,
        minWidth: 180,
        sortable: true,
        sortValue: (u) => u.name,
        className: "max-w-[260px]",
        render: (u) => {
          const depth = Math.min(3, Math.max(0, depthOf(u) - minDepth));
          const hasChildren = childParents.has(u.id);
          const isCurrent = currentUnit?.id === u.id;
          return (
            <div style={{ paddingLeft: `${depth * 18}px` }}>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => switchUnit(u.id, "/finance")}
                  className="text-left font-medium hover:text-accent hover:underline"
                >
                  {u.name}
                </button>
                <span className="text-xs text-muted">({u.prefix})</span>
                {isCurrent && <Badge tone="ok">Current</Badge>}
              </div>
              {hasChildren && (
                <p className="mt-0.5 text-xs text-muted">
                  Total with units below. Own: {u.own.invoices} invoices, {cedis(u.own.invoiced)}
                </p>
              )}
            </div>
          );
        },
      },
      {
        key: "invoices",
        header: "Inv.",
        align: "right",
        minWidth: 56,
        sortable: true,
        sortValue: (u) => figuresOf(u).invoices,
        render: (u) => <span className="tabular-nums">{figuresOf(u).invoices}</span>,
      },
      {
        key: "invoiced",
        header: "Invoiced",
        align: "right",
        minWidth: 96,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).invoiced),
        render: (u) => <span className="tabular-nums">{cedis(figuresOf(u).invoiced)}</span>,
      },
      {
        key: "received",
        header: "Received",
        align: "right",
        minWidth: 96,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).received),
        render: (u) => <span className="tabular-nums">{cedis(figuresOf(u).received)}</span>,
      },
      {
        key: "outstanding",
        header: "Outstanding",
        align: "right",
        minWidth: 100,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).outstanding),
        render: (u) => {
          const val = figuresOf(u).outstanding;
          return <span className={cn("tabular-nums", n(val) > 0 && "font-medium text-warn")}>{cedis(val)}</span>;
        },
      },
      {
        key: "requests",
        header: "Req.",
        align: "right",
        minWidth: 56,
        sortable: true,
        sortValue: (u) => figuresOf(u).requests,
        render: (u) => <span className="tabular-nums">{figuresOf(u).requests}</span>,
      },
      {
        key: "pending",
        header: "Pending",
        align: "right",
        minWidth: 92,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).expenditurePending),
        render: (u) => <span className="tabular-nums">{cedis(figuresOf(u).expenditurePending)}</span>,
      },
      {
        key: "approved",
        header: "Approved",
        align: "right",
        minWidth: 92,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).expenditureApproved),
        render: (u) => <span className="tabular-nums">{cedis(figuresOf(u).expenditureApproved)}</span>,
      },
      {
        key: "paid",
        header: "Paid out",
        align: "right",
        minWidth: 92,
        sortable: true,
        sortValue: (u) => n(figuresOf(u).expenditurePaid),
        render: (u) => <span className="tabular-nums">{cedis(figuresOf(u).expenditurePaid)}</span>,
      },
      {
        key: "open",
        header: "Open",
        align: "right",
        minWidth: 140,
        hideable: false,
        render: (u) => (
          <div className="inline-flex items-center gap-2 text-xs">
            <button type="button" onClick={() => switchUnit(u.id, "/finance/invoices")} className="text-accent hover:underline">
              Invoices
            </button>
            <button type="button" onClick={() => switchUnit(u.id, "/finance/expenditure")} className="text-accent hover:underline">
              Spend
            </button>
            <button type="button" onClick={() => switchUnit(u.id, "/finance/budget")} className="text-accent hover:underline">
              Budget
            </button>
          </div>
        ),
      },
    ];
  }, [childParents, minDepth, currentUnit?.id, switchUnit]);

  const handleExport = async () => {
    if (!ordered.length) return;
    const headers = [
      "Unit",
      "Prefix",
      "Figures",
      "Invoices",
      "Invoiced (GHS)",
      "Received (GHS)",
      "Outstanding (GHS)",
      "Expenditure requests",
      "Pending (GHS)",
      "Approved (GHS)",
      "Paid (GHS)",
    ];
    const rows: Cell[][] = ordered.map((u) => {
      const hasChildren = childParents.has(u.id);
      const f = hasChildren ? u.total : u.own;
      return [
        u.name,
        u.prefix,
        hasChildren ? "With units below" : "Own",
        f.invoices,
        f.invoiced,
        f.received,
        f.outstanding,
        f.requests,
        f.expenditurePending,
        f.expenditureApproved,
        f.expenditurePaid,
      ];
    });
    try {
      toast(await exportCsv("Group", headers, rows, { unit: currentUnit, groupWide: true }));
    } catch (e) {
      toast((e as Error).message, "warn");
    }
  };

  if (me && !me.units.length) {
    return (
      <PageShell>
        <PageBody maxWidth="3xl" className="py-12">
          <EmptyState icon={<Building2 />} title="No units assigned" description="Your account has no role on any unit yet. Ask an admin to add you." />
        </PageBody>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageHeader
        icon={<Building2 />}
        title="Group view"
        badge={data ? <Badge tone="neutral">{data.year}</Badge> : undefined}
        subtitle="Issued and paid invoices, and submitted, approved and paid expenditure, for this year. Each unit shows its own figures and the total for itself and the units beneath it."
        actions={
          ordered.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Export CSV
            </Button>
          ) : undefined
        }
      />

      <PageBody flush>
        {error && <p className="px-5 py-3 text-sm text-danger md:px-6">{(error as Error).message}</p>}
        {isLoading && (
          <div className="space-y-4 px-5 py-4 md:px-6">
            <StatStripSkeleton cols={4} />
            <TableSkeleton rows={6} />
          </div>
        )}

        {data && (
          <>
            {ordered.length > 0 && (
              <StatStrip aria-label="Group totals" cols={4}>
                <MetricTile label="Invoiced" value={cedis(kpis.invoiced)} hint={`${kpis.invoices} invoice${kpis.invoices === 1 ? "" : "s"}`} tone="accent" />
                <MetricTile label="Received" value={cedis(kpis.received)} hint={kpis.invoiced > 0 ? `${Math.round((kpis.received / kpis.invoiced) * 100)}% collected` : "Nothing invoiced yet"} tone="ok" />
                <MetricTile label="Outstanding" value={cedis(kpis.outstanding)} hint="Issued, not yet received" tone={kpis.outstanding > 0 ? "warn" : "default"} />
                <MetricTile
                  label="Paid out"
                  value={cedis(kpis.paid)}
                  hint={`${kpis.requests} request${kpis.requests === 1 ? "" : "s"} · ${cedis(kpis.pending)} pending`}
                />
              </StatStrip>
            )}

            <FlatSection
              title="By unit"
              badge={
                <span className="text-xs font-normal text-muted tabular-nums">
                  {ordered.length} unit{ordered.length === 1 ? "" : "s"}
                </span>
              }
            >
              <DataGrid
                flush
                id="finance-group-units"
                columns={unitColumns}
                rows={ordered}
                rowKey={(u) => u.id}
                onRowOpen={(u) => switchUnit(u.id, "/finance")}
                empty={<EmptyState compact title="Nothing to show yet" description="No unit figures are available for this year." />}
              />
            </FlatSection>
          </>
        )}

        {isAdminAnywhere && <AdminSection adminUnits={adminUnits} allUnits={me?.units ?? []} />}
      </PageBody>
    </PageShell>
  );
}

/** Admin tools: open Discord-style modals for adding a unit or uploading brand assets, plus link to People and access. */
function AdminSection({ adminUnits, allUnits }: { adminUnits: Unit[]; allUnits: Unit[] }) {
  const qc = useQueryClient();
  const minDepth = allUnits.length ? Math.min(...allUnits.map(depthOf)) : 0;
  const optionLabel = (u: Unit) => `${"\u2003".repeat(Math.max(0, depthOf(u) - minDepth))}${u.name} (${u.prefix})`;

  const [addUnitOpen, setAddUnitOpen] = useState(false);
  const [uploadAssetOpen, setUploadAssetOpen] = useState(false);

  // Add a unit form
  const [parentId, setParentId] = useState(adminUnits[0]?.id ?? "");
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [legalName, setLegalName] = useState("");
  const selectedParent = allUnits.find((u) => u.id === parentId);
  const isSubsidiary = selectedParent?.kind === "holding";

  const addUnit = useMutation({
    mutationFn: () =>
      api("POST /api/units", {
        body: {
          parentId,
          name: name.trim(),
          prefix: prefix.trim().toUpperCase(),
          legalName: isSubsidiary ? legalName.trim() : "",
        },
      }),
    onSuccess: (created) => {
      toast(`${created.name} added with prefix ${created.prefix}. It is in the unit switcher now.`);
      setName("");
      setPrefix("");
      setLegalName("");
      setAddUnitOpen(false);
      void qc.invalidateQueries({ queryKey: ["me"] });
      void qc.invalidateQueries({ queryKey: ["group"] });
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  // Upload logo / icon form
  const [assetUnitId, setAssetUnitId] = useState(adminUnits[0]?.id ?? "");
  const [assetName, setAssetName] = useState<"logo" | "icon">("logo");
  const fileRef = useRef<HTMLInputElement>(null);

  const uploadAsset = useMutation({
    mutationFn: async () => {
      const file = fileRef.current?.files?.[0];
      if (!file) throw new Error("Choose a PNG or JPEG image first.");
      const shrunk = await shrinkImage(file, 2048);
      return api("PUT /api/units/:id/assets/:name", {
        params: { id: assetUnitId, name: assetName },
        body: shrunk,
      });
    },
    onSuccess: () => {
      toast("Saved. New documents for that unit (and units below it without their own) use it.");
      if (fileRef.current) fileRef.current.value = "";
      setUploadAssetOpen(false);
    },
    onError: (e) => toast((e as Error).message, "warn"),
  });

  const submitUnit = (e: FormEvent) => {
    e.preventDefault();
    if (!addUnit.isPending) addUnit.mutate();
  };

  const submitAsset = (e: FormEvent) => {
    e.preventDefault();
    if (!uploadAsset.isPending) uploadAsset.mutate();
  };

  return (
    <FlatSection title="Units and people" aria-label="Units and people">
      <div className="grid divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        <div className="flex flex-col justify-between gap-3 px-5 py-4 md:px-6">
          <div>
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-text">
              <Building2 className="h-4 w-4 text-muted" aria-hidden /> Add a unit
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Create a new subsidiary, division, or service unit under an existing unit in the hierarchy.
            </p>
          </div>
          <div>
            <Button variant="secondary" size="sm" onClick={() => setAddUnitOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add unit
            </Button>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 px-5 py-4 md:px-6">
          <div>
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-text">
              <ImageIcon className="h-4 w-4 text-muted" aria-hidden /> Logo and icon
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Upload a wide logo for expenditure headers or a square icon for invoices and the unit switcher.
            </p>
          </div>
          <div>
            <Button variant="secondary" size="sm" onClick={() => setUploadAssetOpen(true)}>
              <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Upload brand asset
            </Button>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 px-5 py-4 md:px-6">
          <div>
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-text">
              <Users className="h-4 w-4 text-muted" aria-hidden /> People and access
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Add people, set their job title and their role on each unit, or switch someone off.
            </p>
          </div>
          <div>
            <a
              href={pageLink("/people.html")}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-text hover:bg-surface-2"
            >
              Open People and access <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          </div>
        </div>
      </div>

      <Dialog
        open={addUnitOpen}
        onOpenChange={setAddUnitOpen}
        size="sm"
        title="Add a unit"
        description="New units appear immediately in the unit switcher and inherit settings from their parent."
        footer={
          <>
            <span className="text-xs text-muted">Prefix is printed on invoices &amp; vouchers</span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" type="button" onClick={() => setAddUnitOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" form="group-add-unit-form" loading={addUnit.isPending}>
                {addUnit.isPending ? "Adding…" : "Add unit"}
              </Button>
            </div>
          </>
        }
      >
        <form id="group-add-unit-form" onSubmit={submitUnit} className="grid gap-3.5">
          <Field label="Under" htmlFor="unit-parent">
            <Select id="unit-parent" required value={parentId} onChange={(e) => setParentId(e.target.value)}>
              {adminUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {optionLabel(u)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Name" htmlFor="unit-name">
            <Input id="unit-name" required maxLength={80} placeholder="Gileara Academy" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Number prefix" htmlFor="unit-prefix" hint="2–5 capital letters, printed on every number">
            <Input
              id="unit-prefix"
              required
              maxLength={5}
              pattern="[A-Za-z]{2,5}"
              placeholder="GAC"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value.toUpperCase())}
            />
          </Field>
          {isSubsidiary && (
            <Field label="Registered legal name (for a subsidiary)" htmlFor="unit-legal">
              <Input id="unit-legal" maxLength={160} placeholder="New Company Limited" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
            </Field>
          )}
        </form>
      </Dialog>

      <Dialog
        open={uploadAssetOpen}
        onOpenChange={setUploadAssetOpen}
        size="sm"
        title="Upload logo or icon"
        description="PNG or JPEG; automatically resized before upload."
        footer={
          <>
            <span className="text-xs text-muted">Applies to unit and child units</span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" type="button" onClick={() => setUploadAssetOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" form="group-upload-asset-form" loading={uploadAsset.isPending}>
                {uploadAsset.isPending ? "Uploading…" : "Upload"}
              </Button>
            </div>
          </>
        }
      >
        <form id="group-upload-asset-form" onSubmit={submitAsset} className="grid gap-3.5">
          <Field label="Unit" htmlFor="asset-unit">
            <Select id="asset-unit" required value={assetUnitId} onChange={(e) => setAssetUnitId(e.target.value)}>
              {adminUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {optionLabel(u)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Which image" htmlFor="asset-name">
            <Select id="asset-name" value={assetName} onChange={(e) => setAssetName(e.target.value as "logo" | "icon")}>
              <option value="logo">Wide logo (expenditure form header)</option>
              <option value="icon">Square icon (invoice header, app)</option>
            </Select>
          </Field>
          <Field label="Image file" htmlFor="asset-file" hint="PNG or JPEG; it is shrunk before upload">
            <input
              id="asset-file"
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg"
              required
              className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-text hover:file:bg-surface-2"
            />
          </Field>
        </form>
      </Dialog>
    </FlatSection>
  );
}

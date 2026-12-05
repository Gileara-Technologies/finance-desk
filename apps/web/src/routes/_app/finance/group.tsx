import type { GroupUnit, Unit } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Building2, Download, ExternalLink, Image as ImageIcon, Plus, Users } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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

  const switchUnit = (unitId: string, to?: "/finance" | "/finance/invoices" | "/finance/expenditure" | "/finance/budget") => {
    rememberUnit(unitId);
    void qc.invalidateQueries();
    if (to) {
      void navigate({ to });
    } else {
      const target = ordered.find((u) => u.id === unitId);
      toast(`Working in ${target?.name ?? "selected unit"}.`);
    }
  };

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
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">No units assigned</h1>
        <p className="mt-2 text-sm text-muted">Your account has no role on any unit yet. Ask an admin to add you.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Reporting</p>
          <h1 className="flex items-baseline gap-2.5 text-2xl font-semibold">
            <span>Group view</span>
            {data && <span className="text-lg font-normal text-muted tabular-nums">{data.year}</span>}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Issued and paid invoices, and submitted, approved and paid expenditure, for this year. Each unit shows its own figures and the total for itself and the units beneath it. You see only the units your roles cover.
          </p>
        </div>
        <div className="cx-actions">
          {ordered.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </Button>
          )}
        </div>
      </div>

      {error && <p className="mt-6 text-sm text-danger">{(error as Error).message}</p>}
      {isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {data && (
        <>
          {ordered.length > 0 && (
            <section aria-label="Group totals" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label="Invoiced" value={cedis(kpis.invoiced)} detail={`${kpis.invoices} invoice${kpis.invoices === 1 ? "" : "s"}`} />
              <Kpi label="Received" value={cedis(kpis.received)} detail={kpis.invoiced > 0 ? `${Math.round((kpis.received / kpis.invoiced) * 100)}% collected` : "Nothing invoiced yet"} />
              <Kpi label="Outstanding" value={cedis(kpis.outstanding)} detail="Issued, not yet received" tone={kpis.outstanding > 0 ? "warn" : undefined} />
              <Kpi
                label="Paid out"
                value={cedis(kpis.paid)}
                detail={`${kpis.requests} request${kpis.requests === 1 ? "" : "s"} · ${cedis(kpis.pending)} pending`}
              />
            </section>
          )}

          <Card className="mt-6">
            <CardHeader>
              <h2 className="font-semibold">By unit</h2>
            </CardHeader>
            <CardBody>
              {!ordered.length ? (
                <p className="text-sm text-muted">Nothing to show yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-medium">Unit</th>
                        <th className="py-2 pr-3 text-right font-medium">Invoices</th>
                        <th className="py-2 pr-3 text-right font-medium">Invoiced (GHS)</th>
                        <th className="py-2 pr-3 text-right font-medium">Received</th>
                        <th className="py-2 pr-3 text-right font-medium">Outstanding</th>
                        <th className="py-2 pr-3 text-right font-medium">Requests</th>
                        <th className="py-2 pr-3 text-right font-medium">Pending spend</th>
                        <th className="py-2 pr-3 text-right font-medium">Approved spend</th>
                        <th className="py-2 pr-3 text-right font-medium">Paid out</th>
                        <th className="py-2 text-right font-medium">Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordered.map((u) => (
                        <GroupRow
                          key={u.id}
                          unit={u}
                          depth={Math.min(3, Math.max(0, depthOf(u) - minDepth))}
                          hasChildren={childParents.has(u.id)}
                          isCurrent={currentUnit?.id === u.id}
                          onSwitch={switchUnit}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {isAdminAnywhere && <AdminSection adminUnits={adminUnits} allUnits={me?.units ?? []} />}
    </div>
  );
}

function GroupRow({
  unit: u,
  depth,
  hasChildren,
  isCurrent,
  onSwitch,
}: {
  unit: GroupUnit;
  depth: number;
  hasChildren: boolean;
  isCurrent: boolean;
  onSwitch: (id: string, to?: "/finance" | "/finance/invoices" | "/finance/expenditure" | "/finance/budget") => void;
}) {
  const f = hasChildren ? u.total : u.own;
  return (
    <tr className="border-b border-border last:border-0 hover:bg-surface-2/40">
      <td className="py-2.5 pr-3">
        <div style={{ paddingLeft: `${depth * 18}px` }}>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => onSwitch(u.id, "/finance")} className="text-left font-medium hover:text-accent hover:underline">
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
      </td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{f.invoices}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{cedis(f.invoiced)}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{cedis(f.received)}</td>
      <td className={cn("whitespace-nowrap py-2.5 pr-3 text-right tabular-nums", n(f.outstanding) > 0 && "font-medium text-warn")}>{cedis(f.outstanding)}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{f.requests}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{cedis(f.expenditurePending)}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{cedis(f.expenditureApproved)}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{cedis(f.expenditurePaid)}</td>
      <td className="whitespace-nowrap py-2.5 text-right">
        <div className="inline-flex items-center gap-2 text-xs">
          <button type="button" onClick={() => onSwitch(u.id, "/finance/invoices")} className="text-accent hover:underline">
            Invoices
          </button>
          <button type="button" onClick={() => onSwitch(u.id, "/finance/expenditure")} className="text-accent hover:underline">
            Spend
          </button>
          <button type="button" onClick={() => onSwitch(u.id, "/finance/budget")} className="text-accent hover:underline">
            Budget
          </button>
        </div>
      </td>
    </tr>
  );
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "warn" }) {
  return (
    <div className={cn("rounded-lg border bg-surface p-4", tone === "warn" ? "border-warn/60" : "border-border")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold tabular-nums">{value}</strong>
      <span className={cn("text-sm", tone === "warn" ? "text-warn" : "text-muted")}>{detail}</span>
    </div>
  );
}

/** Admin tools moved from group.html: add a unit, upload a unit logo/icon, and open People and access. */
function AdminSection({ adminUnits, allUnits }: { adminUnits: Unit[]; allUnits: Unit[] }) {
  const qc = useQueryClient();
  const minDepth = allUnits.length ? Math.min(...allUnits.map(depthOf)) : 0;
  const optionLabel = (u: Unit) => `${"\u2003".repeat(Math.max(0, depthOf(u) - minDepth))}${u.name} (${u.prefix})`;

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
    <section aria-label="Units and people" className="mt-10">
      <h2 className="text-lg font-semibold">Units and people</h2>
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <h3 className="flex items-center gap-2 font-semibold">
              <Building2 className="h-4 w-4 text-muted" aria-hidden /> Add a unit
            </h3>
          </CardHeader>
          <CardBody>
            <form onSubmit={submitUnit} className="grid gap-3">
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
              <div className="pt-1">
                <Button type="submit" disabled={addUnit.isPending}>
                  <Plus className="h-4 w-4" aria-hidden /> {addUnit.isPending ? "Adding…" : "Add unit"}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="flex items-center gap-2 font-semibold">
              <ImageIcon className="h-4 w-4 text-muted" aria-hidden /> Logo and icon
            </h3>
          </CardHeader>
          <CardBody>
            <form onSubmit={submitAsset} className="grid gap-3">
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
              <div className="pt-1">
                <Button type="submit" disabled={uploadAsset.isPending}>
                  {uploadAsset.isPending ? "Shrinking and uploading…" : "Upload"}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="flex items-center gap-2 font-semibold">
              <Users className="h-4 w-4 text-muted" aria-hidden /> People and access
            </h3>
          </CardHeader>
          <CardBody className="flex flex-col justify-between gap-4">
            <p className="text-sm text-muted">Add people, set their job title and their role on each unit, or switch someone off.</p>
            <div>
              <a
                href={pageLink("/people.html")}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-hover"
              >
                Open People and access <ExternalLink className="h-4 w-4" aria-hidden />
              </a>
            </div>
          </CardBody>
        </Card>
      </div>
    </section>
  );
}

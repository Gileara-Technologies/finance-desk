import type { ApprovalRules, BackupEntry, CompanySettings, Unit } from "@finance-desk/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Plus, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { atLeast } from "@/lib/access";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { address, desktop, requestInit, saveBlob } from "@/lib/platform";
import { useCurrentUnit } from "@/lib/session";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/finance/settings")({ component: SettingsPage });

type Colleague = { email: string; name?: string; title?: string; active?: boolean };
type TextField =
  | "legalName"
  | "tin"
  | "mdEmail"
  | "paymentTermsDays"
  | "address"
  | "phone"
  | "email"
  | "tagline"
  | "bankName"
  | "bankBranch"
  | "bankAccountName"
  | "bankAccountNumber"
  | "momoNetwork"
  | "momoNumber"
  | "momoName";

const TEXT_FIELDS: TextField[] = [
  "legalName",
  "tin",
  "mdEmail",
  "paymentTermsDays",
  "address",
  "phone",
  "email",
  "tagline",
  "bankName",
  "bankBranch",
  "bankAccountName",
  "bankAccountNumber",
  "momoNetwork",
  "momoNumber",
  "momoName",
];

// Held by the legal company: a service unit shows them but changes them on that company.
const LEGAL_ONLY = new Set<TextField>([
  "legalName",
  "tin",
  "mdEmail",
  "bankName",
  "bankBranch",
  "bankAccountName",
  "bankAccountNumber",
  "momoNetwork",
  "momoNumber",
  "momoName",
]);

const MODULES = [
  { key: "finance", label: "Finance", about: "Invoices, expenditure, the books, payroll and tax." },
  { key: "hr", label: "HR", about: "Staff records, leave, reviews and recruitment (from 0.17)." },
  { key: "procurement", label: "Procurement", about: "Requisitions to payment, suppliers and contracts (from 0.18)." },
] as const;

type FormState = Record<TextField, string> & { vatRegistered: boolean; onlineVatPayments: boolean };

function toForm(s: CompanySettings): FormState {
  return {
    legalName: s.legalName ?? "",
    tin: s.tin ?? "",
    mdEmail: s.mdEmail ?? "",
    paymentTermsDays: s.paymentTermsDays != null ? String(s.paymentTermsDays) : "",
    address: s.address ?? "",
    phone: s.phone ?? "",
    email: s.email ?? "",
    tagline: s.tagline ?? "",
    bankName: s.bankName ?? "",
    bankBranch: s.bankBranch ?? "",
    bankAccountName: s.bankAccountName ?? "",
    bankAccountNumber: s.bankAccountNumber ?? "",
    momoNetwork: s.momoNetwork ?? "",
    momoNumber: s.momoNumber ?? "",
    momoName: s.momoName ?? "",
    vatRegistered: Boolean(s.vatRegistered),
    onlineVatPayments: Boolean(s.onlineVatPayments),
  };
}

/** Direct JSON call for legacy endpoints not yet in @finance-desk/contracts (colleagues, assets, modules). */
async function rawJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      address(path),
      requestInit({
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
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
    throw new ApiError(String(d.error || `The server answered ${res.status}`), res.status, d);
  }
  return data as T;
}

/** Shrink an uploaded PNG/JPEG so it stays under the server's base64 limit; logos stay PNG for transparency. */
async function shrinkImage(file: File, { max = 2048, limit = 1_350_000 } = {}): Promise<{ contentType: string; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
      i.src = url;
    });
    for (const m of [max, Math.round(max * 0.75), Math.round(max * 0.5), Math.round(max * 0.35)]) {
      const scale = Math.min(1, m / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not prepare the image in this browser.");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/png", 0.9);
      const data = dataUrl.split(",")[1] || "";
      if (data.length < limit) return { contentType: "image/png", data };
    }
    throw new Error("The image is still too large after shrinking. Use a smaller file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Company settings: legal/contact/bank/MoMo/VAT details, branding, backups, reported problems, modules, and approval rules. */
function SettingsPage() {
  const unit = useCurrentUnit();
  const finance = atLeast(unit, "finance");
  const admin = atLeast(unit, "admin");

  const settingsQuery = useQuery({
    queryKey: ["settings", unit?.id],
    queryFn: () => api("GET /api/settings", { unit: unit?.id }),
    enabled: Boolean(unit),
  });

  const colleaguesQuery = useQuery({
    queryKey: ["colleagues"],
    queryFn: () => rawJson<{ people: Colleague[] }>("GET", "/api/colleagues").catch(() => ({ people: [] })),
    enabled: Boolean(unit),
    staleTime: 60_000,
  });

  const settings = settingsQuery.data;
  const people = colleaguesQuery.data?.people ?? [];
  const lead = settings && unit
    ? settings.isLegal
      ? `${unit.name} keeps its own legal details.`
      : `${unit.name} is a service of ${settings.serviceOf}: its legal name, TIN, bank and VAT come from that company.`
    : "";

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">This unit</p>
      <h1 className="text-2xl font-semibold">Settings</h1>
      {lead && <p className="mt-1 max-w-3xl text-sm text-muted">{lead}</p>}

      {settingsQuery.error && <p className="mt-6 text-sm text-danger">{(settingsQuery.error as Error).message}</p>}
      {settingsQuery.isLoading && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {unit && settings && (
        <div className="mt-6 space-y-6">
          <CompanyDetailsPanel unit={unit} settings={settings} people={people} finance={finance} />
          <BrandPanel unit={unit} admin={admin} />
          <BackupsPanel />
          <ErrorsPanel />
          <ModulesPanel unit={unit} admin={admin} />
          <ApprovalRulesPanel unit={unit} people={people} admin={admin} />
        </div>
      )}
    </div>
  );
}

// ---- Company details ----

function CompanyDetailsPanel({
  unit,
  settings,
  people,
  finance,
}: {
  unit: Unit;
  settings: CompanySettings;
  people: Colleague[];
  finance: boolean;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(() => toForm(settings));
  const [status, setStatus] = useState("");
  const legal = Boolean(settings.isLegal);

  useEffect(() => {
    setForm(toForm(settings));
    setStatus("");
  }, [settings, unit.id]);

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { ...settings, vatRegistered: form.vatRegistered, onlineVatPayments: form.onlineVatPayments };
      for (const k of TEXT_FIELDS) body[k] = form[k].trim();
      return api("PUT /api/settings", { body, unit: unit.id });
    },
    onSuccess: (saved) => {
      qc.setQueryData(["settings", unit.id], saved);
      setForm(toForm(saved));
      const msg = "Saved. New documents use these details.";
      setStatus(msg);
      toast(msg);
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    },
  });

  const isDisabled = (k: TextField) => !finance || (!legal && LEGAL_ONLY.has(k));
  const set = (k: TextField) => (value: string) => setForm((f) => ({ ...f, [k]: value }));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!finance) return;
    setStatus("");
    save.mutate();
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="font-semibold">Company details</h2>
          <p className="mt-0.5 text-sm text-muted">
            {finance
              ? "Printed on every new invoice, quote, purchase order, statement and expenditure form. Issuing a document freezes a copy of them on it."
              : "Printed on every new document. Finance can change them."}
          </p>
        </div>
      </CardHeader>
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-6">
          {!legal && (
            <p className="rounded-md border border-border bg-surface-2 px-3.5 py-2.5 text-sm text-muted">
              Switch to {settings.serviceOf} to change its legal name, TIN, bank, mobile money or VAT. The address, phones, email and tagline here are {unit.name}&apos;s own.
            </p>
          )}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Legal</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Legal name (as registered)" htmlFor="co-legalName" className="sm:col-span-2">
                <Input
                  id="co-legalName"
                  required
                  maxLength={160}
                  value={form.legalName}
                  disabled={isDisabled("legalName")}
                  onChange={(e) => set("legalName")(e.target.value)}
                />
              </Field>
              <Field label="TIN" htmlFor="co-tin">
                <Input
                  id="co-tin"
                  maxLength={20}
                  placeholder="e.g. C00XXXXXXXX"
                  autoComplete="off"
                  value={form.tin}
                  disabled={isDisabled("tin")}
                  onChange={(e) => set("tin")(e.target.value)}
                />
              </Field>
              <Field label="Default payment terms (days)" htmlFor="co-paymentTermsDays">
                <Input
                  id="co-paymentTermsDays"
                  inputMode="numeric"
                  maxLength={3}
                  value={form.paymentTermsDays}
                  disabled={isDisabled("paymentTermsDays")}
                  onChange={(e) => set("paymentTermsDays")(e.target.value)}
                />
              </Field>
              <Field label="Company MD (gives operational oversight on expenditure)" htmlFor="co-mdEmail" className="sm:col-span-2">
                <Select
                  id="co-mdEmail"
                  value={form.mdEmail}
                  disabled={isDisabled("mdEmail")}
                  onChange={(e) => set("mdEmail")(e.target.value)}
                >
                  <option value="">Not set: any approver gives oversight</option>
                  {people.map((p) => (
                    <option key={p.email} value={p.email}>
                      {p.name ? `${p.name}${p.title ? `, ${p.title}` : ""}` : p.email}
                    </option>
                  ))}
                  {form.mdEmail && !people.some((p) => p.email === form.mdEmail) && (
                    <option value={form.mdEmail}>{form.mdEmail}</option>
                  )}
                </Select>
              </Field>
              <Field label="Registered address" htmlFor="co-address" className="sm:col-span-2">
                <Textarea
                  id="co-address"
                  rows={3}
                  maxLength={400}
                  value={form.address}
                  disabled={isDisabled("address")}
                  onChange={(e) => set("address")(e.target.value)}
                />
              </Field>
              <Field label="Phones (one per line)" htmlFor="co-phone">
                <Textarea
                  id="co-phone"
                  rows={3}
                  value={form.phone}
                  disabled={isDisabled("phone")}
                  onChange={(e) => set("phone")(e.target.value)}
                />
              </Field>
              <Field label="Email" htmlFor="co-email">
                <Input
                  id="co-email"
                  type="email"
                  maxLength={160}
                  value={form.email}
                  disabled={isDisabled("email")}
                  onChange={(e) => set("email")(e.target.value)}
                />
              </Field>
              <Field label="Tagline (printed on the expenditure form)" htmlFor="co-tagline" className="sm:col-span-2">
                <Input
                  id="co-tagline"
                  maxLength={120}
                  value={form.tagline}
                  disabled={isDisabled("tagline")}
                  onChange={(e) => set("tagline")(e.target.value)}
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3 border-t border-border pt-5">
            <h3 className="text-sm font-semibold">Bank</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bank" htmlFor="co-bankName">
                <Input id="co-bankName" maxLength={120} value={form.bankName} disabled={isDisabled("bankName")} onChange={(e) => set("bankName")(e.target.value)} />
              </Field>
              <Field label="Branch" htmlFor="co-bankBranch">
                <Input id="co-bankBranch" maxLength={120} value={form.bankBranch} disabled={isDisabled("bankBranch")} onChange={(e) => set("bankBranch")(e.target.value)} />
              </Field>
              <Field label="Account name" htmlFor="co-bankAccountName">
                <Input
                  id="co-bankAccountName"
                  maxLength={160}
                  value={form.bankAccountName}
                  disabled={isDisabled("bankAccountName")}
                  onChange={(e) => set("bankAccountName")(e.target.value)}
                />
              </Field>
              <Field label="Account number" htmlFor="co-bankAccountNumber">
                <Input
                  id="co-bankAccountNumber"
                  maxLength={40}
                  autoComplete="off"
                  value={form.bankAccountNumber}
                  disabled={isDisabled("bankAccountNumber")}
                  onChange={(e) => set("bankAccountNumber")(e.target.value)}
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3 border-t border-border pt-5">
            <h3 className="text-sm font-semibold">Mobile money</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Network" htmlFor="co-momoNetwork">
                <Input
                  id="co-momoNetwork"
                  maxLength={40}
                  placeholder="MTN"
                  value={form.momoNetwork}
                  disabled={isDisabled("momoNetwork")}
                  onChange={(e) => set("momoNetwork")(e.target.value)}
                />
              </Field>
              <Field label="Number" htmlFor="co-momoNumber">
                <Input id="co-momoNumber" maxLength={20} value={form.momoNumber} disabled={isDisabled("momoNumber")} onChange={(e) => set("momoNumber")(e.target.value)} />
              </Field>
              <Field label="Name on the wallet" htmlFor="co-momoName" className="sm:col-span-2">
                <Input id="co-momoName" maxLength={160} value={form.momoName} disabled={isDisabled("momoName")} onChange={(e) => set("momoName")(e.target.value)} />
              </Field>
            </div>
          </section>

          <section className="space-y-3 border-t border-border pt-5">
            <h3 className="text-sm font-semibold">Tax</h3>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                id="set-vat"
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-border-strong"
                checked={form.vatRegistered}
                disabled={!finance || !legal}
                onChange={(e) => setForm((f) => ({ ...f, vatRegistered: e.target.checked }))}
              />
              <span>Registered for VAT with the GRA. Until this is on, invoices do not add NHIL, the GETFund levy or VAT.</span>
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                id="set-vat-online"
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-border-strong"
                checked={form.onlineVatPayments}
                disabled={!finance || !legal}
                onChange={(e) => setForm((f) => ({ ...f, onlineVatPayments: e.target.checked }))}
              />
              <span>Pay VAT online in this system</span>
            </label>
          </section>

          {(finance || status) && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {finance && (
                <Button type="submit" disabled={save.isPending}>
                  {save.isPending ? "Saving…" : "Save company details"}
                </Button>
              )}
              {status && <p className={cn("text-sm", save.isError ? "text-danger" : "text-muted")}>{status}</p>}
            </div>
          )}
        </form>
      </CardBody>
    </Card>
  );
}

// ---- Logo and icon ----

function BrandPanel({ unit, admin }: { unit: Unit; admin: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<"logo" | "icon">("logo");
  const [urls, setUrls] = useState<{ logo: string | null; icon: string | null }>({ logo: null, icon: null });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const loadAsset = useCallback(
    async (name: "logo" | "icon") => {
      try {
        const res = await fetch(address(`/api/units/${encodeURIComponent(unit.id)}/assets/${name}`), requestInit());
        if (!res.ok) return null;
        return URL.createObjectURL(await res.blob());
      } catch {
        return null;
      }
    },
    [unit.id],
  );

  useEffect(() => {
    let alive = true;
    const created: string[] = [];
    setStatus("");
    void Promise.all([loadAsset("logo"), loadAsset("icon")]).then(([logo, icon]) => {
      if (logo) created.push(logo);
      if (icon) created.push(icon);
      if (!alive) {
        for (const u of created) URL.revokeObjectURL(u);
        return;
      }
      setUrls((prev) => {
        if (prev.logo) URL.revokeObjectURL(prev.logo);
        if (prev.icon) URL.revokeObjectURL(prev.icon);
        return { logo, icon };
      });
    });
    return () => {
      alive = false;
      for (const u of created) URL.revokeObjectURL(u);
    };
  }, [loadAsset]);

  const pick = (name: "logo" | "icon") => {
    targetRef.current = name;
    fileRef.current?.click();
  };

  const onFileChange = async () => {
    const input = fileRef.current;
    const file = input?.files?.[0];
    if (input) input.value = "";
    if (!file) return;
    const target = targetRef.current;
    setBusy(true);
    setStatus("Uploading…");
    try {
      const image = await shrinkImage(file, { max: target === "icon" ? 1024 : 2048 });
      await rawJson("PUT", `/api/units/${encodeURIComponent(unit.id)}/assets/${target}`, image);
      const fresh = await loadAsset(target);
      setUrls((prev) => {
        if (prev[target]) URL.revokeObjectURL(prev[target]!);
        return { ...prev, [target]: fresh };
      });
      const msg = `Saved the ${target}. New documents for ${unit.name}, and units beneath it without their own, use it.`;
      setStatus(msg);
      toast(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="font-semibold">Logo and icon</h2>
          <p className="mt-0.5 text-sm text-muted">
            The logo goes on documents; the icon shows in the unit picker. Units without their own use the one above them. Use a PNG with a clear background, at least 1000 pixels across, for sharp printing.
            {!admin && " Admins of this unit can change them."}
          </p>
        </div>
      </CardHeader>
      <CardBody>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["logo", "icon"] as const).map((name) => (
            <figure key={name} className="rounded-lg border border-border bg-surface-2/40 p-4">
              <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-border bg-surface p-3">
                {urls[name] ? (
                  <img
                    src={urls[name]!}
                    alt={`${unit.name} ${name}`}
                    className={cn("max-h-full max-w-full object-contain", name === "icon" && "h-16 w-16")}
                  />
                ) : (
                  <span className="text-xs text-muted">{name === "logo" ? "No logo yet" : "No icon yet"}</span>
                )}
              </div>
              <figcaption className="mt-3 flex items-center justify-between gap-2 text-sm">
                <span className="font-medium capitalize">{name}</span>
                {admin && (
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => pick(name)}>
                    <Upload className="h-3.5 w-3.5" aria-hidden />
                    {name === "logo" ? "Upload a logo" : "Upload an icon"}
                  </Button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={() => void onFileChange()} />
        {status && <p className="mt-3 text-sm text-muted">{status}</p>}
      </CardBody>
    </Card>
  );
}

// ---- Backups (holding company admins only) ----

function BackupsPanel() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const backupsQuery = useQuery({
    queryKey: ["backups"],
    queryFn: () => api("GET /api/backups", { unit: "" }),
    retry: false,
  });

  const runNow = useMutation({
    mutationFn: () => api("POST /api/backups/run", { unit: "" }),
    onMutate: () => setStatus("Backing up…"),
    onSuccess: (done) => {
      const msg = `Saved: ${done.tables} tables, ${done.rows} rows.`;
      setStatus(msg);
      toast(msg);
      void qc.invalidateQueries({ queryKey: ["backups"] });
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    },
  });

  if (backupsQuery.isError || !backupsQuery.data) return null;
  const data = backupsQuery.data;

  const download = async (b: BackupEntry) => {
    setDownloadingId(b.id);
    try {
      const res = await fetch(address(`/api/backups/${encodeURIComponent(b.id)}/download`), requestInit());
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "The backup could not be downloaded.");
      }
      const where = await saveBlob(await res.blob(), b.name, ["Backups"]);
      const msg = desktop
        ? `Saved ${where}. Keep it somewhere safe.`
        : `Downloaded ${b.name}. Keep it somewhere safe: it holds every company's records.`;
      setStatus(msg);
      toast(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-wrap">
        <div>
          <h2 className="font-semibold">Backups</h2>
          <p className="mt-0.5 text-sm text-muted">
            Every night Centra saves the whole register to{" "}
            {data.separate ? "its own storage bucket, apart from the database" : "storage apart from the database (the files bucket for now; a separate backups bucket is better)"}.
            {" "}The last 35 are kept. Only admins of the holding company see this.
          </p>
        </div>
        <Button variant="secondary" size="sm" disabled={runNow.isPending} onClick={() => runNow.mutate()}>
          {runNow.isPending ? "Backing up…" : "Back up now"}
        </Button>
      </CardHeader>
      <CardBody className="space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Taken</th>
                <th className="py-2 pr-3 text-right font-medium">Tables</th>
                <th className="py-2 pr-3 text-right font-medium">Rows</th>
                <th className="py-2 pr-3 text-right font-medium">Size</th>
                <th className="py-2 pr-3 font-medium">State</th>
                <th className="py-2 text-right font-medium" />
              </tr>
            </thead>
            <tbody>
              {data.backups.length ? (
                data.backups.map((b) => (
                  <tr key={b.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{new Date(b.at).toLocaleString("en-GB")}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{b.tables}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{b.rows}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{Math.max(1, Math.round(b.bytes / 1024))} KB</td>
                    <td className={cn("py-2 pr-3", b.status !== "ok" && "text-danger")}>
                      {b.status === "ok" ? "Saved" : `Failed: ${b.error || "Unknown error"}`}
                    </td>
                    <td className="py-2 text-right">
                      {b.status === "ok" && (
                        <Button variant="secondary" size="sm" disabled={downloadingId === b.id} onClick={() => void download(b)}>
                          <Download className="h-3.5 w-3.5" aria-hidden />
                          {downloadingId === b.id ? "Downloading…" : "Download"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="py-4 text-sm text-muted">
                    No backups yet. The first runs tonight, or press Back up now.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          To restore: download a backup, then run <code className="rounded bg-surface-2 px-1 py-0.5">node scripts/restore-backup.mjs &lt;file&gt; &gt; restore.sql</code> and load it into a new database with{" "}
          <code className="rounded bg-surface-2 px-1 py-0.5">wrangler d1 execute</code>. Sign-in sessions and authenticator apps are not in backups.
        </p>
        {status && <p className="text-sm text-muted">{status}</p>}
      </CardBody>
    </Card>
  );
}

// ---- Problems reported (holding company top admin only) ----

function ErrorsPanel() {
  const qc = useQueryClient();
  const [show, setShow] = useState<"open" | "all">("open");
  const [errorNote, setErrorNote] = useState("");

  const errorsQuery = useQuery({
    queryKey: ["errors", show],
    queryFn: () => api("GET /api/errors", { query: { show }, unit: "" }),
    retry: false,
  });

  const resolve = useMutation({
    mutationFn: (id: string) => api("POST /api/errors/:id/resolve", { params: { id }, unit: "" }),
    onSuccess: () => {
      setErrorNote("");
      void qc.invalidateQueries({ queryKey: ["errors"] });
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setErrorNote(msg);
      toast(msg, "warn");
    },
  });

  if (errorsQuery.isError || !errorsQuery.data) return null;
  const data = errorsQuery.data;
  const summary = data.open
    ? `${data.open} open, seen ${data.times} time${data.times === 1 ? "" : "s"} in all.`
    : "Nothing open. Centra has not seen a problem it has not been told is dealt with.";

  return (
    <Card>
      <CardHeader className="flex-wrap">
        <div>
          <h2 className="font-semibold">Problems reported</h2>
          <p className="mt-0.5 text-sm text-muted">
            Errors on people&apos;s screens and on the server, kept so they can be fixed before anyone has to report them. Each problem is counted when it happens again. Mark one dealt with once it is fixed; it opens again if it comes back.
          </p>
        </div>
        <Select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as "open" | "all")} className="h-9 w-28">
          <option value="open">Open</option>
          <option value="all">All</option>
        </Select>
      </CardHeader>
      <CardBody className="space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Last seen</th>
                <th className="py-2 pr-3 font-medium">Where</th>
                <th className="py-2 pr-3 font-medium">What happened</th>
                <th className="py-2 pr-3 text-right font-medium">Times</th>
                <th className="py-2 pr-3 font-medium">Version</th>
                <th className="py-2 text-right font-medium" />
              </tr>
            </thead>
            <tbody>
              {data.errors.length ? (
                data.errors.map((e) => (
                  <tr key={e.id} className="border-b border-border align-top last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{new Date(e.lastAt).toLocaleString("en-GB")}</td>
                    <td className="py-2 pr-3">
                      {e.source === "server" ? "Server" : "Screen"} · {e.page || "-"}
                    </td>
                    <td className="py-2 pr-3">
                      <div>{e.message}</div>
                      {e.detail && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs text-accent hover:underline">Details</summary>
                          <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2.5 text-xs">
                            {`${e.detail}${e.lastEmail ? `\n\nLast seen by ${e.lastEmail}` : ""}${e.userAgent ? `\n${e.userAgent}` : ""}`}
                          </pre>
                        </details>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{e.count}</td>
                    <td className="whitespace-nowrap py-2 pr-3">{e.version || "-"}</td>
                    <td className="whitespace-nowrap py-2 text-right">
                      {!e.resolvedAt ? (
                        <Button variant="secondary" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate(e.id)}>
                          Dealt with
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">Dealt with</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="py-4 text-sm text-muted">
                    {show === "open" ? "No open problems." : "No problems reported."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className={cn("text-sm", errorNote ? "text-danger" : "text-muted")}>{errorNote || summary}</p>
      </CardBody>
    </Card>
  );
}

// ---- Modules ----

function ModulesPanel({ unit, admin }: { unit: Unit; admin: boolean }) {
  const qc = useQueryClient();
  const [mods, setMods] = useState<Record<"finance" | "hr" | "procurement", boolean>>(() => ({
    finance: unit.modules?.finance !== false,
    hr: unit.modules?.hr !== false,
    procurement: unit.modules?.procurement !== false,
  }));
  const [status, setStatus] = useState("");
  const [savingKey, setSavingKey] = useState<string | null>(null);

  useEffect(() => {
    setMods({
      finance: unit.modules?.finance !== false,
      hr: unit.modules?.hr !== false,
      procurement: unit.modules?.procurement !== false,
    });
    setStatus(admin ? "" : "Only an admin of this unit can switch modules.");
  }, [unit.id, unit.modules, admin]);

  const toggle = async (key: "finance" | "hr" | "procurement", label: string, enabled: boolean) => {
    setMods((m) => ({ ...m, [key]: enabled }));
    setSavingKey(key);
    try {
      await rawJson("PUT", `/api/units/${encodeURIComponent(unit.id)}/modules`, { module: key, enabled });
      const msg = `${label} is ${enabled ? "on" : "off"} for ${unit.name}.`;
      setStatus(msg);
      toast(msg);
      void qc.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setMods((m) => ({ ...m, [key]: !enabled }));
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="font-semibold">Modules</h2>
          <p className="mt-0.5 text-sm text-muted">
            Which parts of Centra this unit uses. A setting covers the units beneath it. Finance is always on. Who holds which HR and Procurement role is set under People; the organisation and approval chains are on the Organisation page.
          </p>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <div className="space-y-3">
          {MODULES.map(({ key, label, about }) => (
            <label key={key} className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-border-strong"
                checked={mods[key]}
                disabled={!admin || key === "finance" || savingKey === key}
                onChange={(e) => void toggle(key, label, e.target.checked)}
              />
              <span>
                <strong className="font-medium">{label}</strong>
                <span className="block text-xs text-muted">{about}</span>
              </span>
            </label>
          ))}
        </div>
        {status && <p className="text-sm text-muted">{status}</p>}
      </CardBody>
    </Card>
  );
}

// ---- Approval rules by amount ----

type EditableTier = { key: number; over: string; label: string; approvers: string };

function rowsFromRules(data: ApprovalRules, admin: boolean, nextKey: () => number): EditableTier[] {
  const rows = data.tiers.map((t) => ({
    key: nextKey(),
    over: t.over ? Number(t.over).toLocaleString("en-GH") : "",
    label: t.label,
    approvers: t.approvers.join(", "),
  }));
  if (!rows.length && admin) rows.push({ key: nextKey(), over: "", label: "", approvers: "" });
  return rows;
}

function ApprovalRulesPanel({ unit, people, admin }: { unit: Unit; people: Colleague[]; admin: boolean }) {
  const qc = useQueryClient();
  const keySeq = useRef(1);
  const nextKey = () => keySeq.current++;
  const [rows, setRows] = useState<EditableTier[]>([]);
  const [status, setStatus] = useState("");

  const rulesQuery = useQuery({
    queryKey: ["approval-rules", unit.id],
    queryFn: () => api("GET /api/approval-rules", { unit: unit.id }),
  });

  useEffect(() => {
    if (!rulesQuery.data) return;
    setRows(rowsFromRules(rulesQuery.data, admin, nextKey));
    setStatus("");
  }, [rulesQuery.data, admin, unit.id]);

  const save = useMutation({
    mutationFn: () => {
      const tiers = rows
        .map((r) => ({
          over: r.over.trim().replaceAll(",", ""),
          label: r.label.trim(),
          approvers: r.approvers
            .trim()
            .split(/[,;\s]+/)
            .filter(Boolean),
        }))
        .filter((t) => t.over || t.label || t.approvers.length);
      return api("PUT /api/approval-rules", { body: { tiers }, unit: unit.id });
    },
    onSuccess: (saved) => {
      qc.setQueryData(["approval-rules", unit.id], saved);
      setRows(rowsFromRules(saved, admin, nextKey));
      const msg = saved.tiers.length
        ? "Saved. New and returned requests follow these rules from now."
        : "Rules removed for this unit.";
      setStatus(msg);
      toast(msg);
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setStatus(msg);
      toast(msg, "warn");
    },
  });

  const data = rulesQuery.data;
  const lead = !data
    ? "Expenditure requests above an amount need a named person to sign off before finance authorises them. Rules cover this unit and every unit beneath it."
    : data.fromUnitId && !data.own
      ? `${unit.name} follows the rules set on ${data.fromUnitName}. Saving rules here replaces them for ${unit.name} and the units beneath it.`
      : data.tiers.length
        ? `Requests above these amounts need the sign-off before finance authorises them. They cover ${unit.name} and every unit beneath it.`
        : "No rules yet: finance authorises any amount. Add a tier, e.g. above 10,000 needs a director.";

  const updateRow = (key: number, field: "over" | "label" | "approvers", value: string) => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="font-semibold">Approval rules by amount</h2>
          <p className="mt-0.5 text-sm text-muted">{lead}</p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {rulesQuery.error && <p className="text-sm text-danger">{(rulesQuery.error as Error).message}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="w-36 py-2 pr-3 font-medium">Above (GHS)</th>
                <th className="w-48 py-2 pr-3 font-medium">Sign-off name</th>
                <th className="py-2 pr-3 font-medium">Who can sign (emails)</th>
                <th className="w-24 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">
                    <Input
                      inputMode="decimal"
                      placeholder="10,000"
                      value={r.over}
                      disabled={!admin}
                      onChange={(e) => updateRow(r.key, "over", e.target.value)}
                      className="h-9"
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      maxLength={40}
                      placeholder="Director"
                      value={r.label}
                      disabled={!admin}
                      onChange={(e) => updateRow(r.key, "label", e.target.value)}
                      className="h-9"
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      list="rules-people"
                      placeholder="name@example.com, another@example.com"
                      value={r.approvers}
                      disabled={!admin}
                      onChange={(e) => updateRow(r.key, "approvers", e.target.value)}
                      className="h-9"
                    />
                  </td>
                  <td className="py-2 text-right">
                    {admin && (
                      <Button variant="ghost" size="sm" onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        Remove
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && !admin && (
                <tr>
                  <td colSpan={4} className="py-4 text-sm text-muted">
                    No approval tiers set.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <datalist id="rules-people">
          {people.map((p) => (
            <option key={p.email} value={p.email} label={p.name || p.email} />
          ))}
        </datalist>
        {admin && (
          <div className="cx-actions flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRows((list) => [...list, { key: nextKey(), over: "", label: "", approvers: "" }])}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add a tier
            </Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save rules"}
            </Button>
          </div>
        )}
        {status && <p className={cn("text-sm", save.isError ? "text-danger" : "text-muted")}>{status}</p>}
      </CardBody>
    </Card>
  );
}

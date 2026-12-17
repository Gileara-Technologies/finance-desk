import type { Me, PasskeyItem, PushState, SecondFactorStart, SessionItem, Unit, VaultField } from "@finance-desk/contracts";
import { qrSvg } from "@finance-desk/core/qr";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bell, Camera, KeyRound, Laptop, Lock, Mail, ShieldCheck, Trash2, UserCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SignatureField, useSavedSignature, type SignatureValue } from "@/components/SignatureField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { ApiError, api, currentUnitId, serverUrl } from "@/lib/api";
import { address, desktop, requestInit } from "@/lib/platform";
import { useCurrentUnit, useMe } from "@/lib/session";
import { setModuleColours, useModuleColours, useTheme, type ThemeChoice } from "@/lib/theme";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/profile")({ component: ProfilePage });

const ROLE_CAN: Record<string, string> = {
  viewer: "See invoices, requests, budgets and reports",
  staff: "Draft invoices; raise expenditure and invoice requests",
  approver: "Everything staff can; endorse or send back other people's requests",
  finance: "Everything an approver can; issue invoices, verify, authorise and pay",
  admin: "Everything finance can; add units, people and roles",
};

const KIND_LABEL: Record<string, string> = {
  holding: "Holding company",
  subsidiary: "Subsidiary",
  component: "Component",
};

const ID_TYPES = ["Ghana Card", "Passport", "Driver's licence", "Voter ID"];

interface Colleague {
  email: string;
  name: string;
  title?: string;
  active?: boolean;
}

interface StandIn {
  id: string;
  person: string;
  personName: string;
  standIn: string;
  standInName: string;
  startsOn: string;
  endsOn: string;
  note: string;
  cancelled: boolean;
  state: string;
}

interface ReportSub {
  report: string;
  label: string;
  when: string;
  on: boolean;
  lastSentAt: string | null;
}

interface ReportSubscriptions {
  company: string;
  allowed: boolean;
  reports: ReportSub[];
  elsewhere: { company: string; report: string; label: string }[];
}

/** Direct JSON call for cross-module routes (colleagues, stand-ins, report subscriptions). */
async function rawApi<T>(method: string, path: string, body?: unknown, unitId?: string): Promise<T> {
  let res: Response;
  try {
    const unit = unitId === undefined ? currentUnitId() : unitId;
    res = await fetch(
      address(path),
      requestInit({
        method,
        headers: { "Content-Type": "application/json", ...(unit ? { "X-Unit": unit } : {}) },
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

function accraToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
}

function ago(iso: string): string {
  const diff = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (Number.isNaN(diff)) return iso;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`;
  return `${Math.floor(diff / 86400)} d ago`;
}

function initialsOf(name: string, email: string): string {
  const src = (name || email || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function detectDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone or iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  return "This device";
}

function explainPasskeyError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) {
    if (err.name === "NotAllowedError") return "The passkey was cancelled or timed out. Try again, or use the emailed code.";
    if (err.name === "InvalidStateError") return "This device already has a passkey for you.";
    return err.message;
  }
  return "The passkey did not work.";
}

function base64UrlToUint8Array(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Crop to the middle square and shrink to JPEG under the server's base64 limit. */
async function shrinkPhoto(file: File, max = 512, limit = 380_000): Promise<{ contentType: "image/jpeg"; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
      i.src = url;
    });
    const side = Math.min(img.width, img.height);
    const sx = (img.width - side) / 2;
    const sy = (img.height - side) / 2;
    for (const m of [max, Math.round(max * 0.75), Math.round(max * 0.5), Math.round(max * 0.35)]) {
      const scale = Math.min(1, m / side);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(side * scale));
      canvas.height = Math.max(1, Math.round(side * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      const data = dataUrl.split(",")[1] || "";
      if (data.length < limit) return { contentType: "image/jpeg", data };
    }
    throw new Error("The image is still too large after shrinking. Use a smaller file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Your profile: name, photo, notices, reporting, private vault, signature, stand-ins, sessions, push, passkeys, 2FA, reports, and access. */
function ProfilePage() {
  const meQuery = useMe();
  const me = meQuery.data;

  if (meQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
        <p className="text-sm text-muted">Loading your profile…</p>
      </div>
    );
  }

  if (meQuery.error || !me) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 md:px-8">
        <p className="text-sm text-danger">{meQuery.error instanceof Error ? meQuery.error.message : "Could not load your profile."}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 md:px-8">
      <header>
        <p className="text-xs font-medium text-muted">Account</p>
        <h1 className="text-base font-semibold tracking-[-0.02em]">Your profile</h1>
      </header>

      <ProfileDetailsCard me={me} />
      <NoticePrefsCard me={me} />
      <ReportingLinesCard me={me} />
      <PrivateVaultCard />
      <SignatureCard />
      <StandInsCard me={me} />
      <SessionsCard />
      <PushNoticesCard />
      <PasskeysCard />
      <AuthenticatorCard />
      <AppearanceCard />
      <ReportsByEmailCard />
      <AccessCard units={me.units} />
    </div>
  );
}

// ---- 1. Profile details, photo, and email digest ----

function ProfileDetailsCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const initialDigest = (me as Record<string, unknown>).digest === "daily" ? "daily" : "instant";

  const [name, setName] = useState(me.name || "");
  const [title, setTitle] = useState(me.title || "");
  const [digest, setDigest] = useState<"instant" | "daily">(initialDigest);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    setName(me.name || "");
    setTitle(me.title || "");
    setDigest((me as Record<string, unknown>).digest === "daily" ? "daily" : "instant");
  }, [me]);

  useEffect(() => {
    if (!me.photoAt) {
      setPhotoUrl(null);
      return;
    }
    const src = `/api/people/photo?email=${encodeURIComponent(me.email)}&v=${encodeURIComponent(me.photoAt)}`;
    const { direct, fetchBlob } = serverUrl(src);
    if (direct) {
      setPhotoUrl(direct);
      return;
    }
    let gone = false;
    let made = "";
    fetchBlob().then(
      (u) => {
        if (gone) URL.revokeObjectURL(u);
        else setPhotoUrl((made = u));
      },
      () => undefined,
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [me.email, me.photoAt]);

  const onPhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setStatus("Uploading your photo…");
    try {
      const image = await shrinkPhoto(file);
      await api("PUT /api/me/photo", { body: image, unit: "" });
      setPreviewUrl(`data:${image.contentType};base64,${image.data}`);
      await qc.invalidateQueries({ queryKey: ["me"] });
      setStatus("Photo saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus("");
    try {
      const saved = await api("PUT /api/me", { body: { name, title, digest }, unit: "" });
      await qc.invalidateQueries({ queryKey: ["me"] });
      setStatus(
        "Saved. Colleagues now see you as " +
          (saved.title ? `${saved.name}, ${saved.title}.` : `${saved.name}.`) +
          (saved.digest === "daily" ? " Emails come once a day." : ""),
      );
      toast("Profile saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  const shownPhoto = previewUrl || photoUrl;

  return (
    <Card>
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Change your photo"
              className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border-strong bg-surface-2 text-lg font-semibold text-text hover:opacity-90"
            >
              {shownPhoto ? <img src={shownPhoto} alt="Your photo" className="h-full w-full object-cover" /> : initialsOf(name || me.name, me.email)}
            </button>
            <div className="space-y-1">
              <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
                <Camera className="h-4 w-4" aria-hidden />
                Change photo
              </Button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              capture="user"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                void onPhotoFile(f);
              }}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name" htmlFor="profile-name">
              <Input id="profile-name" required maxLength={120} autoComplete="name" placeholder="Amos Mensah" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Job title" htmlFor="profile-title">
              <Input id="profile-title" maxLength={80} autoComplete="organization-title" placeholder="Finance Manager" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
          </div>

          <Field label="Email" htmlFor="profile-email">
            <Input id="profile-email" readOnly value={me.email} className="bg-surface-2 text-muted" />
          </Field>

          <fieldset className="space-y-2 rounded-md border border-border p-3.5">
            <legend className="px-1 text-sm font-medium">Emails about things that need you</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="digest" value="instant" checked={digest === "instant"} onChange={() => setDigest("instant")} />
              One email for each notice, as it happens
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="digest" value="daily" checked={digest === "daily"} onChange={() => setDigest("daily")} />
              One email a day at 6:00 with everything since the last one
            </label>
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            {status && <p className="text-sm text-muted">{status}</p>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

// ---- 2. Which notices come by email ----

function NoticePrefsCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const raw = me as Record<string, unknown>;
  const categories = useMemo(() => (raw.noticeCategories && typeof raw.noticeCategories === "object" ? (raw.noticeCategories as Record<string, string>) : {}), [raw.noticeCategories]);
  const initialPrefs = useMemo(() => {
    const src = raw.noticePrefs && typeof raw.noticePrefs === "object" ? (raw.noticePrefs as Record<string, string>) : {};
    const out: Record<string, "email" | "app"> = {};
    for (const key of Object.keys(categories)) out[key] = src[key] === "app" ? "app" : "email";
    return out;
  }, [categories, raw.noticePrefs]);

  const [prefs, setPrefs] = useState<Record<string, "email" | "app">>(initialPrefs);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    setPrefs(initialPrefs);
  }, [initialPrefs]);

  const entries = Object.entries(categories);
  if (!entries.length) return null;

  const save = async () => {
    setSaving(true);
    setStatus("");
    try {
      await api("PUT /api/me", { body: { noticePrefs: prefs }, unit: "" });
      await qc.invalidateQueries({ queryKey: ["me"] });
      setStatus("Saved.");
      toast("Preferences saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Which notices come by email</CardTitle>
          <p className="mt-1 text-xs text-muted">Every notice shows under the bell. Choose which also come by email.</p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="divide-y divide-border">
          {entries.map(([key, label]) => (
            <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="text-sm">{label}</span>
              <Select
                aria-label={label}
                className="h-9 w-48"
                value={prefs[key] ?? "email"}
                onChange={(e) => setPrefs((prev) => ({ ...prev, [key]: e.target.value === "app" ? "app" : "email" }))}
              >
                <option value="email">Email and Centra</option>
                <option value="app">Centra only</option>
              </Select>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => void save()} loading={saving}>
            {saving ? "Saving…" : "Save choices"}
          </Button>
          {status && <p className="text-sm text-muted">{status}</p>}
        </div>
      </CardBody>
    </Card>
  );
}

// ---- 3. Who you report to ----

function ReportingLinesCard({ me }: { me: Me }) {
  const raw = me as Record<string, unknown>;
  const functionalSupervisor = (raw.functionalSupervisor as { email?: string; name?: string } | null | undefined) ?? null;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Who you report to</CardTitle>
          <p className="mt-1 text-xs text-muted">Ask HR or an admin if this is wrong.</p>
        </div>
      </CardHeader>
      <CardBody>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <span className="block text-xs text-muted">Line manager</span>
            {me.lineManager ? <p className="mt-1 text-sm font-medium">{me.lineManager.name || me.lineManager.email}</p> : <p className="mt-1 text-sm text-muted">Not set yet</p>}
          </div>
          <div>
            <span className="block text-xs text-muted">Functional supervisor</span>
            {functionalSupervisor ? <p className="mt-1 text-sm font-medium">{functionalSupervisor.name || functionalSupervisor.email}</p> : <p className="mt-1 text-sm text-muted">None</p>}
          </div>
          {Boolean(me.reportsCount) && (
            <div>
              <span className="block text-xs text-muted">Reporting to you</span>
              <p className="mt-1 text-sm font-semibold">
                {me.reportsCount} {me.reportsCount === 1 ? "person" : "people"}
              </p>
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

// ---- 4. Your private details (Restricted vault) ----

function PrivateVaultCard() {
  const vaultQuery = useQuery({
    queryKey: ["me", "vault"],
    queryFn: () => api("GET /api/me/vault", { unit: "" }),
  });

  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!vaultQuery.data) return;
    const next: Record<string, string> = {};
    for (const f of vaultQuery.data.fields) next[f.key] = f.value;
    setValues(next);
    setStatus(vaultQuery.data.updatedAt ? `Last saved ${String(vaultQuery.data.updatedAt).slice(0, 10)}.` : "");
  }, [vaultQuery.data]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus("");
    try {
      const body: Record<string, string> = {};
      for (const [k, v] of Object.entries(values)) body[k] = v.trim();
      const saved = await api("PUT /api/me/vault", { body, unit: "" });
      setStatus(saved.updatedAt ? `Saved (${String(saved.updatedAt).slice(0, 10)}).` : "Saved.");
      toast("Private details saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-muted" aria-hidden />
            Your private details
          </CardTitle>
          <p className="mt-1 text-xs text-muted">
            Only you and the people the group has named can see these. Each view is logged.
          </p>
        </div>
      </CardHeader>
      <CardBody>
        {vaultQuery.isLoading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : vaultQuery.error ? (
          <p className="text-sm text-danger">{vaultQuery.error instanceof Error ? vaultQuery.error.message : "Could not load your private details."}</p>
        ) : (
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {(vaultQuery.data?.fields ?? []).map((f: VaultField) => (
                <Field key={f.key} label={f.label} htmlFor={`vault-${f.key}`} className={f.key === "homeAddress" ? "sm:col-span-2" : undefined}>
                  {f.key === "homeAddress" ? (
                    <Textarea id={`vault-${f.key}`} autoComplete="off" value={values[f.key] ?? ""} onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))} />
                  ) : (
                    <Input
                      id={`vault-${f.key}`}
                      type={f.key === "dateOfBirth" ? "date" : "text"}
                      list={f.key === "idType" ? "id-types" : undefined}
                      autoComplete="off"
                      value={values[f.key] ?? ""}
                      onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}
                    />
                  )}
                </Field>
              ))}
            </div>
            <datalist id="id-types">
              {ID_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : "Save private details"}
              </Button>
              {status && <p className="text-sm text-muted">{status}</p>}
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

// ---- 5. Your signature ----

function SignatureCard() {
  const qc = useQueryClient();
  const saved = useSavedSignature().data ?? "";
  const [sig, setSig] = useState<SignatureValue>({ dataUrl: "", keep: true });
  const [resetKey, setResetKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  const onChange = useCallback((v: SignatureValue) => setSig(v), []);

  const save = async () => {
    if (!sig.dataUrl) {
      setStatus("Sign in the box first.");
      return;
    }
    if (sig.dataUrl === saved) {
      setStatus("That is already your saved signature. Press Sign again to change it.");
      return;
    }
    setSaving(true);
    setStatus("");
    try {
      const res = await api("PUT /api/me/signature", { body: { signature: sig.dataUrl } });
      qc.setQueryData(["me", "signature"], res.signature);
      setResetKey((k) => k + 1);
      setStatus("Saved. Your approvals are signed with it.");
      toast("Signature saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    setStatus("");
    try {
      const res = await api("PUT /api/me/signature", { body: { signature: "" } });
      qc.setQueryData(["me", "signature"], res.signature);
      setResetKey((k) => k + 1);
      setStatus("Removed. You will sign each approval by hand.");
      toast("Signature removed.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Your signature</CardTitle>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <SignatureField key={resetKey} onChange={onChange} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => void save()} loading={saving}>
            {saving ? "Saving…" : "Save signature"}
          </Button>
          {Boolean(saved) && (
            <Button type="button" variant="secondary" onClick={() => void remove()} disabled={saving}>
              Remove
            </Button>
          )}
          {status && <p className="text-sm text-muted">{status}</p>}
        </div>
      </CardBody>
    </Card>
  );
}

// ---- 6. When you are away (Stand-ins) ----

function StandInsCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const today = accraToday();

  const colleaguesQuery = useQuery({
    queryKey: ["colleagues"],
    queryFn: () => rawApi<{ people: Colleague[] }>("GET", "/api/colleagues", undefined, "").catch(() => ({ people: [] })),
  });
  const standInsQuery = useQuery({
    queryKey: ["stand-ins"],
    queryFn: () => rawApi<{ standIns: StandIn[] }>("GET", "/api/stand-ins", undefined, ""),
  });

  const choices = useMemo(
    () => (colleaguesQuery.data?.people ?? []).filter((p) => p.active !== false && p.email.toLowerCase() !== me.email.toLowerCase()),
    [colleaguesQuery.data, me.email],
  );
  const activeStandIns = useMemo(() => (standInsQuery.data?.standIns ?? []).filter((s) => !s.cancelled), [standInsQuery.data]);

  const [standIn, setStandIn] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus("");
    try {
      const saved = await rawApi<StandIn>("POST", "/api/stand-ins", { standIn, startsOn, endsOn, note }, "");
      setStatus(`${saved.standInName || saved.standIn} will stand in for you from ${saved.startsOn} to ${saved.endsOn}. They have been told.`);
      toast("Stand-in saved.");
      setNote("");
      await qc.invalidateQueries({ queryKey: ["stand-ins"] });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      await rawApi("POST", `/api/stand-ins/${encodeURIComponent(id)}/cancel`, {}, "");
      setStatus("Cancelled.");
      await qc.invalidateQueries({ queryKey: ["stand-ins"] });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-muted" aria-hidden />
            When you are away
          </CardTitle>
          <p className="mt-1 text-xs text-muted">
            They act with your roles, never admin, and are recorded under their own name.
          </p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Stand-in" htmlFor="away-person" className="sm:col-span-2 lg:col-span-1">
            <Select id="away-person" required value={standIn} onChange={(e) => setStandIn(e.target.value)}>
              <option value="">{choices.length ? "Choose a colleague" : "Ask an admin to set a stand-in"}</option>
              {choices.map((p) => (
                <option key={p.email} value={p.email}>
                  {p.name ? `${p.name} (${p.email})` : p.email}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="First day away" htmlFor="away-from">
            <Input id="away-from" type="date" required min={today} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Last day away" htmlFor="away-to">
            <Input id="away-to" type="date" required min={today} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="away-note">
            <Input id="away-note" maxLength={200} placeholder="Annual leave" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
            <Button type="submit" loading={saving}>
              {saving ? "Saving…" : "Set stand-in"}
            </Button>
            {status && <p className="text-sm text-muted">{status}</p>}
          </div>
        </form>

        <ul className="divide-y divide-border">
          {activeStandIns.length ? (
            activeStandIns.map((s) => {
              const mine = s.person.toLowerCase() === me.email.toLowerCase();
              const when = s.startsOn === s.endsOn ? s.startsOn : `${s.startsOn} to ${s.endsOn}`;
              const summary = mine
                ? `${s.standInName || s.standIn} stands in for you, ${when}`
                : `${s.standIn.toLowerCase() === me.email.toLowerCase() ? "You stand in" : `${s.standInName || s.standIn} stands in`} for ${s.personName || s.person}, ${when}`;
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span>{summary}</span>
                  <div className="flex items-center gap-2">
                    <Badge tone={s.state === "active" ? "ok" : "neutral"}>{s.state === "active" ? "Now" : "Planned"}</Badge>
                    <Button type="button" variant="secondary" size="sm" onClick={() => void cancel(s.id)}>
                      Cancel
                    </Button>
                  </div>
                </li>
              );
            })
          ) : (
            <li className="py-1 text-sm text-muted">No stand-ins set.</li>
          )}
        </ul>
      </CardBody>
    </Card>
  );
}

// ---- 7. Where you are signed in (Sessions) ----

function SessionsCard() {
  const qc = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api("GET /api/sessions", { unit: "" }),
  });

  const [status, setStatus] = useState("");
  const sessions = sessionsQuery.data?.sessions ?? [];
  const othersCount = sessions.filter((s) => !s.current).length;

  const endOne = async (s: SessionItem) => {
    try {
      await api("POST /api/sessions/:id/end", { params: { id: s.id }, unit: "" });
      setStatus(`Signed out of ${s.device}.`);
      await qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const endOthers = async () => {
    try {
      const done = await api("POST /api/sessions/:id/end", { params: { id: "others" }, unit: "" });
      setStatus(`Signed out of ${done.ended} other session${done.ended === 1 ? "" : "s"}.`);
      await qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Card>
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-muted" aria-hidden />
            Where you are signed in
          </CardTitle>
          <p className="mt-1 text-xs text-muted">Each sign-in lasts 12 hours.</p>
        </div>
        {othersCount > 0 && (
          <Button type="button" variant="secondary" size="sm" onClick={() => void endOthers()}>
            Sign out everywhere else
          </Button>
        )}
      </CardHeader>
      <CardBody className="space-y-3">
        {sessionsQuery.isLoading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <ul className="divide-y divide-border">
            {sessions.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <span>
                  {x.device}
                  {x.appVersion ? ` (Centra ${x.appVersion})` : ""}: signed in {ago(x.signedInAt)}, last used {ago(x.lastSeenAt)}
                </span>
                {x.current ? (
                  <Badge tone="ok">This device</Badge>
                ) : (
                  <Button type="button" variant="secondary" size="sm" onClick={() => void endOne(x)}>
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {status && <p className="text-sm text-muted">{status}</p>}
      </CardBody>
    </Card>
  );
}

// ---- 8. Lock-screen notices (Web Push) ----

function PushNoticesCard() {
  const supported = typeof window !== "undefined" && !desktop && "serviceWorker" in navigator && "PushManager" in window;
  const pushQuery = useQuery({
    queryKey: ["me", "push"],
    queryFn: () => api("GET /api/me/push", { unit: "" }),
    enabled: supported,
  });

  const [state, setState] = useState<PushState | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pushQuery.data) setState(pushQuery.data);
  }, [pushQuery.data]);

  if (!supported || !state) return null;

  const turnOn = async () => {
    setBusy(true);
    setStatus("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus("Notices are blocked for Centra in this browser. Allow them in the browser's site settings, then try again.");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToUint8Array(state.key) }));
      const subJson = sub.toJSON() as { endpoint?: string; [k: string]: unknown };
      const next = await api("POST /api/me/push", { body: { ...subJson, endpoint: subJson.endpoint || sub.endpoint }, unit: "" });
      setState(next);
      setStatus("On. Notices now reach this device's lock screen.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async (id: string) => {
    setBusy(true);
    try {
      const next = await api("DELETE /api/me/push", { body: { id }, unit: "" });
      setState(next);
      if (!next.devices.length) {
        const reg = await navigator.serviceWorker.getRegistration("/sw.js");
        const mine = await reg?.pushManager.getSubscription();
        if (mine) await mine.unsubscribe().catch(() => undefined);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    try {
      await api("POST /api/me/push/test", { unit: "" });
      setStatus("Sent. It should appear in a few seconds.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-muted" aria-hidden />
            Lock-screen notices
          </CardTitle>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {state.devices.length > 0 && (
          <ul className="divide-y divide-border">
            {state.devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <span>
                  {d.device || "A device"} · since {String(d.createdAt).slice(0, 10)}
                  {d.lastOkAt ? ` · last notice ${String(d.lastOkAt).slice(0, 10)}` : ""}
                </span>
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void turnOff(d.id)}>
                  Turn off
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={!state.enabled || busy} onClick={() => void turnOn()}>
            Turn on for this device
          </Button>
          {state.devices.length > 0 && (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void sendTest()}>
              Send a test notice
            </Button>
          )}
          {!state.enabled ? (
            <p className="text-sm text-muted">Not switched on for Centra yet: the administrator adds the notice keys on the server first.</p>
          ) : status ? (
            <p className="text-sm text-muted">{status}</p>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}

// ---- 9. Passkeys ----

function PasskeysCard() {
  const supported = typeof window !== "undefined" && !desktop && window.isSecureContext && browserSupportsWebAuthn();
  const passkeysQuery = useQuery({
    queryKey: ["me", "passkeys"],
    queryFn: () => api("GET /api/me/passkeys", { unit: "" }),
    enabled: supported,
  });

  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (passkeysQuery.data) setPasskeys(passkeysQuery.data.passkeys);
  }, [passkeysQuery.data]);

  if (!supported) return null;

  const addPasskey = async () => {
    setBusy(true);
    setStatus("Follow your device's prompt…");
    try {
      const { options, challengeId } = await api("POST /api/me/passkeys/options", { unit: "" });
      const response = await startRegistration({
        optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"],
      });
      const updated = await api("POST /api/me/passkeys", {
        body: { challengeId, response: response as unknown as Record<string, unknown>, name: detectDeviceName() },
        unit: "",
      });
      setPasskeys(updated.passkeys);
      setStatus("Passkey added. Next time, choose Sign in with a passkey.");
    } catch (err) {
      setStatus(explainPasskeyError(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      const updated = await api("DELETE /api/me/passkeys/:id", { params: { id }, unit: "" });
      setPasskeys(updated.passkeys);
      setStatus("Removed. Delete it from the device too, in its passwords or passkeys settings.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-muted" aria-hidden />
            Passkeys
          </CardTitle>
          <p className="mt-1 text-xs text-muted">
            Sign in with this device&apos;s fingerprint, face or PIN instead of an emailed code. A passkey stays on your device (or your phone&apos;s or computer&apos;s password manager); Centra keeps only a public key. It also stands in for the authenticator app.
          </p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <ul className="divide-y divide-border">
          {passkeys.length ? (
            passkeys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <span>
                  {k.name} · added {String(k.createdAt).slice(0, 10)}
                  {k.lastUsedAt ? ` · last used ${String(k.lastUsedAt).slice(0, 10)}` : ""}
                </span>
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void remove(k.id)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Remove
                </Button>
              </li>
            ))
          ) : (
            <li className="py-1 text-sm text-muted">No passkeys yet.</li>
          )}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={busy} onClick={() => void addPasskey()}>
            Add a passkey on this device
          </Button>
          {status && <p className="text-sm text-muted">{status}</p>}
        </div>
      </CardBody>
    </Card>
  );
}

// ---- Appearance: kept on this device ----

function AppearanceCard() {
  const [theme, setTheme] = useTheme();
  const coloured = useModuleColours();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
      </CardHeader>
      <CardBody className="space-y-3">
        <Field label="Theme" htmlFor="appearance-theme">
          <Select id="appearance-theme" className="max-w-56" value={theme} onChange={(e) => setTheme(e.target.value as ThemeChoice)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="high-contrast">High contrast</option>
            <option value="system">Same as this device</option>
          </Select>
        </Field>
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={coloured} onChange={(e) => setModuleColours(e.target.checked)} />
          <span>
            A colour per module
            <span className="block text-xs text-muted">Off: Centra is Cobalt everywhere. On: Finance, HR, Procurement, Inventory and Projects each take their own colour.</span>
          </span>
        </label>
      </CardBody>
    </Card>
  );
}

// ---- 10. Authenticator app (2FA / TOTP) ----

function AuthenticatorCard() {
  const qc = useQueryClient();
  const factorQuery = useQuery({
    queryKey: ["me", "second-factor"],
    queryFn: () => api("GET /api/me/second-factor", { unit: "" }),
  });

  const [setupData, setSetupData] = useState<SecondFactorStart | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [setupError, setSetupError] = useState("");
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeCode, setRemoveCode] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const state = factorQuery.data;
  const [stopCode, setStopCode] = useState("");
  const [bothError, setBothError] = useState("");

  const setBoth = async (on: boolean) => {
    setBusy(true);
    setBothError("");
    try {
      await api("POST /api/me/second-factor/both", { body: { on, code: stopCode }, unit: "" });
      setStopCode("");
      await qc.invalidateQueries({ queryKey: ["me", "second-factor"] });
    } catch (err) {
      setBothError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const startSetup = async () => {
    setBusy(true);
    setStatus("");
    setSetupError("");
    setSetupCode("");
    try {
      const started = await api("POST /api/me/second-factor/start", { unit: "" });
      setSetupData(started);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSetupError("");
    try {
      await api("POST /api/me/second-factor/confirm", { body: { code: setupCode }, unit: "" });
      setSetupData(null);
      setSetupCode("");
      toast("Authenticator app is on. Keep the phone safe; if it is lost, an admin can remove it.");
      await qc.invalidateQueries({ queryKey: ["me", "second-factor"] });
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setRemoveError("");
    try {
      await api("POST /api/me/second-factor/remove", { body: { code: removeCode }, unit: "" });
      setRemoveOpen(false);
      setRemoveCode("");
      await qc.invalidateQueries({ queryKey: ["me", "second-factor"] });
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const qrDataUri = useMemo(
    () => (setupData ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(setupData.uri, 200))}` : ""),
    [setupData],
  );

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-muted" aria-hidden />
            Authenticator app
          </CardTitle>
          <p className="mt-1 text-xs text-muted">
            Sign in with a code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password and others) instead of waiting for an email. You can also ask for both codes, so that your email alone is not enough.
          </p>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {!state?.enabled ? (
            <Button type="button" disabled={busy || factorQuery.isLoading} onClick={() => void startSetup()}>
              Set up an authenticator app
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setRemoveCode("");
                setRemoveError("");
                setRemoveOpen(true);
              }}
            >
              Remove it
            </Button>
          )}
        </div>
        {state?.enabled && (
          <p className="text-sm text-muted">
            On since {String(state.since).slice(0, 10)}. {state.both ? "Signing in asks for the emailed code and then the app's code." : "Signing in takes either an emailed code or the app's code."}
          </p>
        )}
        {state?.enabled && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            {state.bothRequired ? (
              <p className="text-sm">An admin requires both codes for your account.</p>
            ) : state.both ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void setBoth(false);
                }}
              >
                <Field label="Code from the app" htmlFor="totp-stop-code">
                  <Input id="totp-stop-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={stopCode} onChange={(e) => setStopCode(e.target.value)} />
                </Field>
                <Button type="submit" variant="secondary" disabled={busy}>
                  Stop asking for both
                </Button>
              </form>
            ) : (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void setBoth(true)}>
                Ask for both codes when I sign in
              </Button>
            )}
            {bothError && (
              <p role="alert" className="text-sm text-danger">
                {bothError}
              </p>
            )}
          </div>
        )}
        {status && <p className="text-sm text-danger">{status}</p>}

        <Dialog
          open={Boolean(setupData)}
          onOpenChange={(open) => {
            if (!open) setSetupData(null);
          }}
          title="Set up an authenticator app"
          description="1. In your authenticator app, add an account and scan the QR code below (or, on this phone, open the link). 2. Type the 6-digit code the app now shows for Centra."
        >
          {setupData && (
            <form onSubmit={confirmSetup} className="space-y-4">
              <figure className="flex flex-col items-center gap-2 rounded-lg border border-border bg-surface-2 p-4">
                <img src={qrDataUri} alt="Authenticator QR code" width={200} height={200} className="rounded bg-white p-2" />
                <figcaption className="text-xs text-muted">Scan this with the authenticator app.</figcaption>
              </figure>
              <div className="space-y-1 text-sm">
                <p>
                  <a href={setupData.uri} className="text-accent hover:underline">
                    Open in my authenticator app (on a phone)
                  </a>
                </p>
                <p className="text-xs text-muted">
                  If it cannot scan, type this key: <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-text">{setupData.secret}</code>
                </p>
              </div>
              <Field label="Code from the app" htmlFor="totp-confirm-code" error={setupError || undefined}>
                <Input
                  id="totp-confirm-code"
                  required
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  placeholder="123456"
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                />
              </Field>
              <div className="cx-actions flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setSetupData(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={busy}>
                  {busy ? "Checking…" : "Turn it on"}
                </Button>
              </div>
            </form>
          )}
        </Dialog>

        <Dialog open={removeOpen} onOpenChange={setRemoveOpen} title="Remove the authenticator app?" description="Signing in will use emailed codes only.">
          <form onSubmit={confirmRemove} className="space-y-4">
            <Field label="Code from the app now" htmlFor="totp-remove-code" error={removeError || undefined}>
              <Input
                id="totp-remove-code"
                required
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={removeCode}
                onChange={(e) => setRemoveCode(e.target.value)}
              />
            </Field>
            <div className="cx-actions flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRemoveOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={busy}>
                {busy ? "Removing…" : "Remove it"}
              </Button>
            </div>
          </form>
        </Dialog>
      </CardBody>
    </Card>
  );
}

// ---- 11. Reports by email ----

function ReportsByEmailCard() {
  const unit = useCurrentUnit();
  const qc = useQueryClient();
  const reportsQuery = useQuery({
    queryKey: ["reports", "subscriptions", unit?.id ?? ""],
    queryFn: () => rawApi<ReportSubscriptions>("GET", "/api/reports/subscriptions", undefined, unit?.id),
    enabled: Boolean(unit),
  });

  const [status, setStatus] = useState("");
  const [sending, setSending] = useState<string | null>(null);

  const data = reportsQuery.data;
  if (!data || (!data.allowed && !data.elsewhere.length)) return null;

  const toggle = async (r: ReportSub, on: boolean) => {
    setStatus("");
    try {
      await rawApi<ReportSubscriptions>("PUT", "/api/reports/subscriptions", { report: r.report, on }, unit?.id);
      setStatus(on ? `${r.label} will come ${r.when}.` : `${r.label} turned off.`);
      await qc.invalidateQueries({ queryKey: ["reports", "subscriptions", unit?.id ?? ""] });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const sendNow = async (r: ReportSub) => {
    setSending(r.report);
    setStatus("");
    try {
      await rawApi("POST", "/api/reports/send", { report: r.report }, unit?.id);
      setStatus(`${r.label} sent to your email.`);
      toast(`${r.label} sent to your email.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(msg);
      toast(msg, "warn");
    } finally {
      setSending(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-muted" aria-hidden />
            Reports by email
          </CardTitle>
          {!data.allowed && (
            <p className="mt-1 text-xs text-muted">{`You do not have the finance role on ${data.company}, so its reports cannot be sent to you.`}</p>
          )}
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <ul className="divide-y divide-border">
          {data.allowed &&
            data.reports.map((r) => (
              <li key={r.report} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={r.on} onChange={(e) => void toggle(r, e.target.checked)} />
                  <span>
                    {r.label}, {r.when}
                    {r.lastSentAt ? ` (last sent ${String(r.lastSentAt).slice(0, 10)})` : ""}
                  </span>
                </label>
                <Button type="button" variant="secondary" size="sm" loading={sending === r.report} onClick={() => void sendNow(r)}>
                  {sending === r.report ? "Sending…" : "Send me one now"}
                </Button>
              </li>
            ))}
          {data.elsewhere.map((e) => (
            <li key={`${e.company}-${e.report}`} className="py-2.5 text-sm text-muted">
              {e.label} for {e.company} (switch to that company to change it)
            </li>
          ))}
        </ul>
        {status && <p className="text-sm text-muted">{status}</p>}
      </CardBody>
    </Card>
  );
}

// ---- 12. Your access ----

function AccessCard({ units }: { units: Unit[] }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Your access</CardTitle>
          <p className="mt-1 text-xs text-muted">
            {units.length ? null : "This account has no role on any unit yet. Ask an admin to add you."}
          </p>
        </div>
      </CardHeader>
      {units.length > 0 && (
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Unit</th>
                  <th className="py-2 pr-3 font-medium">Kind</th>
                  <th className="py-2 pr-3 font-medium">Your role</th>
                  <th className="py-2 font-medium">You can</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">{u.path && u.path.length ? u.path.join(" / ") : u.name}</td>
                    <td className="whitespace-nowrap py-2 pr-3">{KIND_LABEL[u.kind] || u.kind}</td>
                    <td className="whitespace-nowrap py-2 pr-3">
                      {u.role ? <Badge tone={u.role === "admin" ? "warn" : u.role === "finance" ? "ok" : "neutral"}>{u.role}</Badge> : <span className="text-muted">–</span>}
                    </td>
                    <td className="py-2 text-muted">{u.role ? ROLE_CAN[u.role] || "" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      )}
    </Card>
  );
}

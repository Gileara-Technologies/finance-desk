import {
  INTEGRATION_EVENT_META,
  INTEGRATION_SCOPE_LABEL,
  INTEGRATION_SCOPES,
  type IntegrationApiKey,
  type IntegrationEvent,
  type IntegrationScope,
  type IntegrationWebhook,
  type WebhookKind,
  type WebhookTestResult,
} from "@finance-desk/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { z } from "zod";
import {
  FlatSection,
  MetricTile,
  PageBody,
  PageHeader,
  PageShell,
  StatStrip,
} from "@/components/layout";
import { SettingsLayout, type SettingsNavGroup } from "@/components/layout/SettingsLayout";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import {
  useCreateApiKey,
  useCreateWebhook,
  useDeleteWebhook,
  useIntegrationApiKeys,
  useIntegrationWebhooks,
  useRevokeApiKey,
  useTestWebhook,
  useUpdateWebhook,
} from "@/lib/integrations";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";

const IntegrationsTabSchema = z.enum(["discord", "webhooks", "api-keys"]);
type IntegrationsTab = z.infer<typeof IntegrationsTabSchema>;

export const Route = createFileRoute("/_app/integrations")({
  validateSearch: z.object({
    tab: IntegrationsTabSchema.optional().catch(undefined),
  }),
  component: IntegrationsPage,
});

const EVENTS_BY_MODULE = INTEGRATION_SCOPES.map((mod) => ({
  module: mod,
  label: INTEGRATION_SCOPE_LABEL[mod],
  events: INTEGRATION_EVENT_META.filter((e) => e.module === mod),
}));

const EVENT_META_MAP = new Map(INTEGRATION_EVENT_META.map((e) => [e.event, e] as const));

const SCOPE_BADGE_TONE: Record<IntegrationScope, NonNullable<BadgeProps["tone"]>> = {
  finance: "ok",
  hr: "info",
  procurement: "warn",
  inventory: "info",
  projects: "neutral",
};

const DISCORD_URL_RE =
  /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+/;

function DiscordLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
    </svg>
  );
}

function maskWebhookUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 4 && parts.includes("webhooks")) {
      const idx = parts.indexOf("webhooks");
      const id = parts[idx + 1] ?? "";
      return `${parsed.origin}/api/webhooks/${id}/••••••••`;
    }
    return url.length > 64 ? `${url.slice(0, 56)}…` : url;
  } catch {
    return url;
  }
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 45) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 14) return `${day}d ago`;
  return formatWhen(iso);
}

async function copyText(text: string, label: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} copied to clipboard`);
    return true;
  } catch {
    toast("Could not access clipboard. Select and copy manually.", "warn");
    return false;
  }
}

function DeliveryStatusBadge({
  lastStatus,
  lastError,
  lastSentAt,
  liveResult,
}: {
  lastStatus: number | null;
  lastError: string | null;
  lastSentAt: string | null;
  liveResult?: WebhookTestResult;
}) {
  const status = liveResult ? liveResult.status : lastStatus;
  const error = liveResult ? liveResult.error : lastError;
  const sentAt = liveResult ? liveResult.sentAt : lastSentAt;

  if (!sentAt && status === null && !error) {
    return (
      <Badge variant="outline" tone="neutral" dot>
        Not tested yet
      </Badge>
    );
  }

  const ok = status !== null && status >= 200 && status < 300 && !error;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {ok ? (
        <Badge
          variant="soft"
          tone="ok"
          dot
          title={sentAt ? `Last delivered ${formatWhen(sentAt)}` : undefined}
        >
          {status} OK
          {sentAt ? ` · ${formatRelative(sentAt)}` : ""}
          {liveResult ? ` · ${liveResult.durationMs}ms` : ""}
        </Badge>
      ) : (
        <Badge variant="soft" tone="danger" dot title={error || undefined}>
          {status ? `HTTP ${status}` : "Delivery error"}
          {sentAt ? ` · ${formatRelative(sentAt)}` : ""}
        </Badge>
      )}
      {error && !ok && (
        <span className="max-w-xs truncate text-xs text-danger" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}

// ---- Webhook Add / Edit Dialog ----

function WebhookFormDialog({
  open,
  onOpenChange,
  kind,
  editing,
  adminUnits,
  defaultEntityId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: WebhookKind;
  editing: IntegrationWebhook | null;
  adminUnits: Array<{ id: string; name: string }>;
  defaultEntityId: string;
}) {
  const createWebhook = useCreateWebhook();
  const updateWebhook = useUpdateWebhook();

  const [name, setName] = useState(editing?.name ?? "");
  const [entityId, setEntityId] = useState(editing?.entityId ?? defaultEntityId);
  const [url, setUrl] = useState(editing?.url ?? "");
  const [events, setEvents] = useState<IntegrationEvent[]>(
    editing?.events ?? ["invoice.issued", "expense.submitted"],
  );
  const [error, setError] = useState<string | null>(null);

  const isDiscord = kind === "discord";
  const busy = createWebhook.isPending || updateWebhook.isPending;
  const formId = "webhook-config-form";

  function toggleEvent(ev: IntegrationEvent) {
    setEvents((prev) =>
      prev.includes(ev) ? prev.filter((item) => item !== ev) : [...prev, ev],
    );
  }

  function toggleModule(modEvents: IntegrationEvent[]) {
    const allSelected = modEvents.every((ev) => events.includes(ev));
    if (allSelected) {
      setEvents((prev) => prev.filter((ev) => !modEvents.includes(ev)));
    } else {
      setEvents((prev) => [...new Set([...prev, ...modEvents])]);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();

    if (!trimmedName) {
      setError(
        isDiscord ? "Enter a channel name, e.g. #finance-alerts" : "Enter a webhook name",
      );
      return;
    }
    if (!entityId) {
      setError("Choose a company or unit scope");
      return;
    }
    if (isDiscord && !DISCORD_URL_RE.test(trimmedUrl)) {
      setError("Paste a valid Discord webhook URL (https://discord.com/api/webhooks/...)");
      return;
    }
    if (!isDiscord && !trimmedUrl.startsWith("https://")) {
      setError("Generic webhook URLs must start with https://");
      return;
    }
    if (!events.length) {
      setError("Select at least one Centra event to subscribe to");
      return;
    }

    try {
      if (editing) {
        await updateWebhook.mutateAsync({
          id: editing.id,
          body: {
            entityId,
            name: trimmedName,
            url: trimmedUrl,
            events,
          },
        });
        toast(isDiscord ? "Discord channel updated" : "Webhook updated");
      } else {
        await createWebhook.mutateAsync({
          entityId,
          kind,
          name: trimmedName,
          url: trimmedUrl,
          events,
        });
        toast(
          isDiscord
            ? "Discord channel connected — click Test to verify"
            : "Outgoing webhook created with HMAC-SHA256 signing secret",
        );
      }
      onOpenChange(false);
    } catch (err) {
      setError((err as Error)?.message || "Could not save webhook");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={
        editing
          ? isDiscord
            ? "Edit Discord channel"
            : "Edit outgoing webhook"
          : isDiscord
            ? "Connect Discord channel"
            : "Add outgoing webhook"
      }
      description={
        isDiscord
          ? "Centra posts formatted embeds to this Discord channel for subscribed events. Holdings-level connections receive subsidiary events."
          : "Centra sends HMAC-SHA256 signed JSON POST requests to this endpoint (Zapier, Make, n8n, or custom services)."
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {editing ? "Save changes" : isDiscord ? "Connect channel" : "Create webhook"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={isDiscord ? "Channel name" : "Webhook name"}
            htmlFor="wh-name"
            hint={isDiscord ? "e.g. #finance-alerts, #hr-onboarding" : "e.g. Zapier Finance Sync"}
          >
            <Input
              id="wh-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isDiscord ? "#finance-alerts" : "n8n Automation"}
              required
            />
          </Field>

          <Field label="Company / Unit scope" htmlFor="wh-entity">
            <Select
              id="wh-entity"
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              required
            >
              {adminUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field
          label={isDiscord ? "Discord Webhook URL" : "Endpoint URL (HTTPS)"}
          htmlFor="wh-url"
          hint={
            isDiscord
              ? "Server Settings → Integrations → Webhooks → Copy Webhook URL"
              : "Must be a public HTTPS URL. Signed with X-Centra-Signature."
          }
        >
          <Input
            id="wh-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={
              isDiscord
                ? "https://discord.com/api/webhooks/1234567890/abcdef..."
                : "https://hooks.zapier.com/hooks/catch/..."
            }
            required
          />
        </Field>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-text">Subscribed events</span>
            <span className="text-xs tabular-nums text-muted">{events.length} selected</span>
          </div>
          <div className="space-y-3 rounded-lg border border-border bg-surface-2/40 p-3">
            {EVENTS_BY_MODULE.map((group) => {
              const modEventIds = group.events.map((e) => e.event);
              const allChecked = modEventIds.every((ev) => events.includes(ev));
              return (
                <div key={group.module} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted">
                      {group.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleModule(modEventIds)}
                      className="text-xs font-medium text-accent hover:underline"
                    >
                      {allChecked ? "Clear" : "Select all"}
                    </button>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {group.events.map((ev) => {
                      const checked = events.includes(ev.event);
                      return (
                        <label
                          key={ev.event}
                          className={cn(
                            "flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors",
                            checked
                              ? "border-accent/60 bg-surface text-text"
                              : "border-transparent bg-surface/60 text-muted hover:bg-surface",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEvent(ev.event)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-border accent-accent"
                          />
                          <span className="leading-tight">
                            <span className="block font-medium text-text">{ev.label}</span>
                            <span className="block font-mono text-[11px] text-muted">
                              {ev.event}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ---- Generate API Key Dialog ----

function CreateApiKeyDialog({
  open,
  onOpenChange,
  adminUnits,
  defaultEntityId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminUnits: Array<{ id: string; name: string }>;
  defaultEntityId: string;
  onCreated: (created: { apiKey: IntegrationApiKey; token: string }) => void;
}) {
  const createKey = useCreateApiKey();
  const [name, setName] = useState("");
  const [entityId, setEntityId] = useState(defaultEntityId);
  const [scopes, setScopes] = useState<IntegrationScope[]>(["finance"]);
  const [error, setError] = useState<string | null>(null);

  const formId = "create-api-key-form";

  function toggleScope(scope: IntegrationScope) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Give this API key a descriptive name");
      return;
    }
    if (!entityId) {
      setError("Choose a company or unit scope");
      return;
    }
    if (!scopes.length) {
      setError("Select at least one module scope");
      return;
    }
    try {
      const res = await createKey.mutateAsync({
        entityId,
        name: name.trim(),
        scopes,
      });
      setName("");
      setScopes(["finance"]);
      onOpenChange(false);
      onCreated(res);
    } catch (err) {
      setError((err as Error)?.message || "Could not generate API key");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Generate scoped API key"
      description="Create a revocable API key scoped to specific Centra modules. The raw secret token is shown only once."
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={createKey.isPending}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={createKey.isPending}>
            {!createKey.isPending && <KeyRound className="h-3.5 w-3.5" />}
            Generate key
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Key name" htmlFor="key-name" hint="e.g. BI Dashboard, ERP Sync">
            <Input
              id="key-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ERP Sync"
              required
            />
          </Field>

          <Field label="Company / Unit scope" htmlFor="key-entity">
            <Select
              id="key-entity"
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              required
            >
              {adminUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div>
          <span className="mb-2 block text-sm font-medium text-text">Module scopes</span>
          <div className="grid gap-2 sm:grid-cols-3">
            {INTEGRATION_SCOPES.map((scope) => {
              const checked = scopes.includes(scope);
              return (
                <label
                  key={scope}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors",
                    checked
                      ? "border-accent/60 bg-surface font-medium text-text"
                      : "border-border bg-surface-2/40 text-muted hover:bg-surface",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleScope(scope)}
                    className="h-4 w-4 rounded border-border accent-accent"
                  />
                  {INTEGRATION_SCOPE_LABEL[scope]}
                </label>
              );
            })}
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ---- Connection Hairline Row (Discord & Generic Webhooks) ----

function ConnectionRow({
  wh,
  isTesting,
  liveResult,
  showSecret,
  onToggleSecret,
  onTest,
  onToggleActive,
  onEdit,
  onDelete,
}: {
  wh: IntegrationWebhook;
  isTesting: boolean;
  liveResult?: WebhookTestResult;
  showSecret?: boolean;
  onToggleSecret?: () => void;
  onTest: () => void;
  onToggleActive: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isDiscord = wh.kind === "discord";

  return (
    <div
      className={cn(
        "space-y-3 py-4 transition-colors",
        !wh.active && "opacity-70",
      )}
    >
      {/* Top row: identity on left, action buttons on right */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={cn(
              "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border",
              isDiscord ? "bg-[#5865F2]/10 text-[#5865F2]" : "bg-surface-2 text-muted",
            )}
          >
            {isDiscord ? <Hash className="h-4 w-4" /> : <Webhook className="h-4 w-4" />}
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-[13.5px] font-semibold text-text">{wh.name}</h3>
              <Badge variant="soft" tone={wh.active ? "ok" : "neutral"} dot>
                {wh.active ? "Active" : "Paused"}
              </Badge>
              {wh.entityName && (
                <Badge variant="outline" tone="neutral" className="gap-1">
                  <Building2 className="h-3 w-3 shrink-0" />
                  {wh.entityName}
                </Badge>
              )}
            </div>

            <p className="truncate font-mono text-xs text-muted" title={wh.url}>
              {isDiscord ? maskWebhookUrl(wh.url) : wh.url}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={onTest} loading={isTesting}>
            {!isTesting && <Send className="h-3.5 w-3.5" />}
            Test
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onToggleActive}
            title={wh.active ? "Pause notifications" : "Resume notifications"}
          >
            {wh.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {wh.active ? "Pause" : "Resume"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-danger hover:bg-danger-bg"
            onClick={onDelete}
            aria-label={`Delete ${wh.name}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Generic webhook signing secret strip */}
      {!isDiscord && wh.secret && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-surface-2/40 px-3 py-1.5 text-xs">
          <span className="font-medium text-muted">HMAC secret:</span>
          <code className="font-mono text-text">
            {showSecret ? wh.secret : `${wh.secret.slice(0, 10)}••••••••••••••••`}
          </code>
          <div className="ml-auto flex items-center gap-3">
            {onToggleSecret && (
              <button
                type="button"
                onClick={onToggleSecret}
                className="inline-flex items-center gap-1 text-muted transition-colors hover:text-text"
              >
                {showSecret ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" /> Hide
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" /> Reveal
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyText(wh.secret!, "Signing secret")}
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
          </div>
        </div>
      )}

      {/* Event outline badges + semantic delivery status */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
        <div className="flex flex-wrap gap-1.5">
          {wh.events.map((ev) => {
            const meta = EVENT_META_MAP.get(ev);
            const tone = meta ? SCOPE_BADGE_TONE[meta.module] : "neutral";
            return (
              <Badge
                key={ev}
                variant="outline"
                tone={tone}
                title={`${meta ? `${INTEGRATION_SCOPE_LABEL[meta.module]} · ` : ""}${ev}`}
              >
                {meta?.label ?? ev}
              </Badge>
            );
          })}
        </div>

        <DeliveryStatusBadge
          lastStatus={wh.lastStatus}
          lastError={wh.lastError}
          lastSentAt={wh.lastSentAt}
          liveResult={liveResult}
        />
      </div>
    </div>
  );
}

// ---- Main Page ----

function IntegrationsPage() {
  const me = useMe().data;
  const currentUnit = useCurrentUnit();
  const { tab: searchTab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  const activeTab: IntegrationsTab = searchTab ?? "discord";
  const setTab = (next: IntegrationsTab) => {
    void navigate({ search: { tab: next }, replace: true });
  };

  const adminUnits = useMemo(
    () => (me?.units ?? []).filter((u) => u.role === "admin"),
    [me?.units],
  );
  const isAdmin = adminUnits.length > 0;

  const [scopeFilter, setScopeFilter] = useState<string>("all");
  const defaultEntityId =
    (scopeFilter !== "all" ? scopeFilter : undefined) ??
    (currentUnit && adminUnits.some((u) => u.id === currentUnit.id)
      ? currentUnit.id
      : adminUnits[0]?.id ?? "");

  const webhooksQuery = useIntegrationWebhooks(
    scopeFilter === "all" ? undefined : scopeFilter,
    isAdmin,
  );
  const apiKeysQuery = useIntegrationApiKeys(
    scopeFilter === "all" ? undefined : scopeFilter,
    isAdmin,
  );

  const updateWebhook = useUpdateWebhook();
  const deleteWebhook = useDeleteWebhook();
  const testWebhook = useTestWebhook();
  const revokeApiKey = useRevokeApiKey();

  // Dialog & UI state
  const [webhookDialog, setWebhookDialog] = useState<{
    open: boolean;
    kind: WebhookKind;
    editing: IntegrationWebhook | null;
  }>({ open: false, kind: "discord", editing: null });
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [revealedToken, setRevealedToken] = useState<{
    apiKey: IntegrationApiKey;
    token: string;
  } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [liveResults, setLiveResults] = useState<Record<string, WebhookTestResult>>({});
  const [confirmDelete, setConfirmDelete] = useState<IntegrationWebhook | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<IntegrationApiKey | null>(null);
  const [guideOverride, setGuideOverride] = useState<boolean | null>(null);

  const allWebhooks = webhooksQuery.data?.webhooks ?? [];
  const discordChannels = useMemo(
    () => allWebhooks.filter((w) => w.kind === "discord"),
    [allWebhooks],
  );
  const genericWebhooks = useMemo(
    () => allWebhooks.filter((w) => w.kind === "webhook"),
    [allWebhooks],
  );
  const apiKeys = apiKeysQuery.data?.apiKeys ?? [];

  const activeDiscordCount = useMemo(
    () => discordChannels.filter((w) => w.active).length,
    [discordChannels],
  );
  const activeWebhookCount = useMemo(
    () => genericWebhooks.filter((w) => w.active).length,
    [genericWebhooks],
  );
  const activeKeyCount = useMemo(() => apiKeys.filter((k) => k.active).length, [apiKeys]);

  // Delivery health summary across outgoing webhooks
  const webhookHealth = useMemo(() => {
    const tested = genericWebhooks.filter(
      (w) => w.lastSentAt !== null || w.lastStatus !== null || Boolean(liveResults[w.id]),
    );
    if (!tested.length) return { label: "No deliveries yet", tone: "muted" as const };
    const failing = tested.filter((w) => {
      const live = liveResults[w.id];
      const status = live ? live.status : w.lastStatus;
      const err = live ? live.error : w.lastError;
      return status === null || status < 200 || status >= 300 || Boolean(err);
    });
    if (failing.length > 0) {
      return {
        label: `${failing.length} failing`,
        tone: "danger" as const,
      };
    }
    return { label: "All healthy", tone: "ok" as const };
  }, [genericWebhooks, liveResults]);

  const showGuide =
    guideOverride !== null ? guideOverride : discordChannels.length === 0;

  const navGroups: SettingsNavGroup[] = useMemo(
    () => [
      {
        heading: "Channels",
        items: [
          {
            id: "discord",
            label: "Discord",
            icon: <DiscordLogo className="h-3.5 w-3.5" />,
            badge: (
              <Badge variant="outline" tone="neutral">
                {discordChannels.length}
              </Badge>
            ),
          },
          {
            id: "webhooks",
            label: "Webhooks",
            icon: <Webhook className="h-3.5 w-3.5" />,
            badge: (
              <Badge variant="outline" tone="neutral">
                {genericWebhooks.length}
              </Badge>
            ),
          },
        ],
      },
      {
        heading: "Developer",
        items: [
          {
            id: "api-keys",
            label: "API Keys",
            icon: <KeyRound className="h-3.5 w-3.5" />,
            badge: (
              <Badge variant="outline" tone="neutral">
                {activeKeyCount}
              </Badge>
            ),
          },
        ],
      },
    ],
    [discordChannels.length, genericWebhooks.length, activeKeyCount],
  );

  if (!me) {
    return (
      <PageShell>
        <PageHeader icon={<Plug />} title="Integrations" />
        <PageBody>
          <div className="flex items-center justify-center py-16 text-sm text-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading integrations…
          </div>
        </PageBody>
      </PageShell>
    );
  }

  if (!isAdmin) {
    return (
      <PageShell>
        <PageHeader icon={<Plug />} title="Integrations" />
        <PageBody>
          <div className="mx-auto mt-4 max-w-lg rounded-xl border border-border/60 bg-surface-2/50 px-8 py-10 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-warn">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <h2 className="text-[15px] font-semibold text-text">
              Administrator access required
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Only administrators can connect Discord channels, configure outgoing webhooks, or
              generate API keys.
            </p>
          </div>
        </PageBody>
      </PageShell>
    );
  }

  async function handleTest(wh: IntegrationWebhook) {
    setTestingId(wh.id);
    try {
      const result = await testWebhook.mutateAsync(wh.id);
      setLiveResults((prev) => ({ ...prev, [wh.id]: result }));
      if (result.ok) {
        toast(
          wh.kind === "discord"
            ? `Test embed delivered to ${wh.name} (HTTP ${result.status})`
            : `Test payload delivered to ${wh.name} (HTTP ${result.status})`,
        );
      } else {
        toast(result.error || `Delivery failed (HTTP ${result.status ?? "error"})`, "warn");
      }
    } catch (err) {
      toast((err as Error)?.message || "Could not send test message", "warn");
    } finally {
      setTestingId(null);
    }
  }

  async function handleToggleActive(wh: IntegrationWebhook) {
    try {
      await updateWebhook.mutateAsync({ id: wh.id, body: { active: !wh.active } });
      toast(wh.active ? `Paused ${wh.name}` : `Resumed ${wh.name}`);
    } catch (err) {
      toast((err as Error)?.message || "Could not update webhook", "warn");
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return;
    try {
      await deleteWebhook.mutateAsync(confirmDelete.id);
      toast(`Removed ${confirmDelete.name}`);
      setConfirmDelete(null);
    } catch (err) {
      toast((err as Error)?.message || "Could not delete webhook", "warn");
    }
  }

  async function handleConfirmRevoke() {
    if (!confirmRevoke) return;
    try {
      await revokeApiKey.mutateAsync(confirmRevoke.id);
      toast(`Revoked API key "${confirmRevoke.name}"`);
      setConfirmRevoke(null);
    } catch (err) {
      toast((err as Error)?.message || "Could not revoke API key", "warn");
    }
  }

  function openPrimaryAction() {
    if (activeTab === "discord") {
      setWebhookDialog({ open: true, kind: "discord", editing: null });
    } else if (activeTab === "webhooks") {
      setWebhookDialog({ open: true, kind: "webhook", editing: null });
    } else {
      setCreateKeyOpen(true);
    }
  }

  const primaryCtaLabel =
    activeTab === "discord"
      ? "Connect Discord"
      : activeTab === "webhooks"
        ? "Add webhook"
        : "New API key";

  return (
    <PageShell>
      <PageHeader
        icon={<Plug />}
        title="Integrations"
        actions={
          <>
            {adminUnits.length > 1 && (
              <Select
                aria-label="Filter by company or unit"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="h-8 w-48 max-w-full px-2.5 text-[13px]"
              >
                <option value="all">All admin units</option>
                {adminUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            )}
            <Button onClick={openPrimaryAction}>
              <Plus className="h-3.5 w-3.5" />
              {primaryCtaLabel}
            </Button>
          </>
        }
      />

      <PageBody flush>
        {/* Continuous Hairline KPI Strip */}
        <StatStrip cols={3}>
          <MetricTile
            label="Connected Discord"
            value={activeDiscordCount}
            hint={
              discordChannels.length !== activeDiscordCount
                ? `${activeDiscordCount} active of ${discordChannels.length}`
                : activeDiscordCount === 1
                  ? "1 active channel"
                  : `${activeDiscordCount} active channels`
            }
            tone={activeDiscordCount > 0 ? "ok" : "default"}
            onClick={() => setTab("discord")}
          />
          <MetricTile
            label="Outgoing Webhooks"
            value={activeWebhookCount}
            hint={webhookHealth.label}
            tone={
              webhookHealth.tone === "danger"
                ? "danger"
                : webhookHealth.tone === "ok"
                  ? "ok"
                  : "default"
            }
            onClick={() => setTab("webhooks")}
          />
          <MetricTile
            label="Active API Keys"
            value={activeKeyCount}
            hint={
              apiKeys.length > activeKeyCount
                ? `${apiKeys.length - activeKeyCount} revoked`
                : "SHA-256 hashed"
            }
            tone={activeKeyCount > 0 ? "accent" : "default"}
            onClick={() => setTab("api-keys")}
          />
        </StatStrip>

        {/* Nested Paystack-style Settings Layout */}
        <SettingsLayout
          title="Integrations"
          groups={navGroups}
          activeId={activeTab}
          onSelect={(id) => setTab(id as IntegrationsTab)}
          wide
        >
          {/* ---- SECTION 1: DISCORD CHANNELS ---- */}
          {activeTab === "discord" && (
            <FlatSection
              title="Discord channels"
              icon={<DiscordLogo className="h-3.5 w-3.5 text-[#5865F2]" />}
              badge={
                <Badge variant="outline" tone="neutral">
                  {discordChannels.length}
                </Badge>
              }
              action={
                discordChannels.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setGuideOverride(!showGuide)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
                  >
                    {showGuide ? "Hide setup guide" : "Setup guide"}
                    {showGuide ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : undefined
              }
            >
              {/* Collapsible 3-step Discord Setup Disclosure */}
              {showGuide && (
                <div className="mt-4 rounded-xl border border-border/70 bg-surface-2/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#5865F2]/15 text-[#5865F2]">
                        <DiscordLogo className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[13px] font-semibold text-text">
                        Connect a Discord channel in 3 steps
                      </span>
                    </div>
                    {discordChannels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setGuideOverride(false)}
                        className="text-xs font-medium text-muted transition-colors hover:text-text"
                      >
                        Collapse
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Connect at Holdings level to stream subsidiary alerts automatically, or scope
                    to a single company.
                  </p>
                  <div className="mt-3 grid gap-2.5 md:grid-cols-3">
                    {[
                      {
                        step: "1",
                        title: "Open Discord Webhooks",
                        detail: "Server Settings → Integrations → Webhooks.",
                      },
                      {
                        step: "2",
                        title: "Copy Webhook URL",
                        detail: "Create a channel webhook (e.g. #finance-alerts) and copy its URL.",
                      },
                      {
                        step: "3",
                        title: "Subscribe & Test",
                        detail: "Paste the URL in Centra, pick events, and click Test.",
                      },
                    ].map((s) => (
                      <div
                        key={s.step}
                        className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-surface px-3 py-2.5"
                      >
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold tabular-nums text-text">
                          {s.step}
                        </span>
                        <div className="min-w-0 text-xs leading-relaxed">
                          <div className="font-medium text-text">{s.title}</div>
                          <div className="text-muted">{s.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {webhooksQuery.isLoading ? (
                <div className="flex items-center gap-2 py-10 text-sm text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading Discord channels…
                </div>
              ) : discordChannels.length === 0 ? (
                <div className="mt-4 rounded-xl border border-border/60 bg-surface-2/50 px-8 py-10 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-[#5865F2]">
                    <DiscordLogo className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-text">
                    No Discord channels connected
                  </h3>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                    Stream live invoice, expense, HR onboarding, procurement, and project embeds
                    directly into your team&apos;s Discord channels.
                  </p>
                  <Button
                    className="mt-4"
                    onClick={() =>
                      setWebhookDialog({ open: true, kind: "discord", editing: null })
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Connect Discord
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border/70">
                  {discordChannels.map((wh) => (
                    <ConnectionRow
                      key={wh.id}
                      wh={wh}
                      isTesting={testingId === wh.id}
                      liveResult={liveResults[wh.id]}
                      onTest={() => void handleTest(wh)}
                      onToggleActive={() => void handleToggleActive(wh)}
                      onEdit={() =>
                        setWebhookDialog({ open: true, kind: "discord", editing: wh })
                      }
                      onDelete={() => setConfirmDelete(wh)}
                    />
                  ))}
                </div>
              )}
            </FlatSection>
          )}

          {/* ---- SECTION 2: GENERIC OUTGOING WEBHOOKS ---- */}
          {activeTab === "webhooks" && (
            <FlatSection
              title="Outgoing webhooks"
              icon={<Webhook className="h-3.5 w-3.5" />}
              badge={
                <Badge variant="outline" tone="neutral">
                  {genericWebhooks.length}
                </Badge>
              }
            >
              <div className="border-b border-border/60 py-2.5 text-xs text-muted">
                Signed HTTP webhooks for Zapier, Make, n8n, or custom backends. Every request
                includes{" "}
                <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-text">
                  X-Centra-Signature: sha256=&lt;hmac&gt;
                </code>{" "}
                computed over the raw JSON body.
              </div>

              {webhooksQuery.isLoading ? (
                <div className="flex items-center gap-2 py-10 text-sm text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading webhooks…
                </div>
              ) : genericWebhooks.length === 0 ? (
                <div className="mt-4 rounded-xl border border-border/60 bg-surface-2/50 px-8 py-10 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-muted">
                    <Webhook className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-text">
                    No outgoing webhooks configured
                  </h3>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                    Push signed JSON events from Centra into Zapier, Make, n8n, or your own backend
                    whenever key business actions occur.
                  </p>
                  <Button
                    className="mt-4"
                    onClick={() =>
                      setWebhookDialog({ open: true, kind: "webhook", editing: null })
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add webhook
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border/70">
                  {genericWebhooks.map((wh) => (
                    <ConnectionRow
                      key={wh.id}
                      wh={wh}
                      isTesting={testingId === wh.id}
                      liveResult={liveResults[wh.id]}
                      showSecret={Boolean(revealedSecrets[wh.id])}
                      onToggleSecret={() =>
                        setRevealedSecrets((prev) => ({ ...prev, [wh.id]: !prev[wh.id] }))
                      }
                      onTest={() => void handleTest(wh)}
                      onToggleActive={() => void handleToggleActive(wh)}
                      onEdit={() =>
                        setWebhookDialog({ open: true, kind: "webhook", editing: wh })
                      }
                      onDelete={() => setConfirmDelete(wh)}
                    />
                  ))}
                </div>
              )}
            </FlatSection>
          )}

          {/* ---- SECTION 3: SCOPED API KEYS ---- */}
          {activeTab === "api-keys" && (
            <FlatSection
              title="Scoped API keys"
              icon={<KeyRound className="h-3.5 w-3.5" />}
              badge={
                <Badge variant="outline" tone="neutral">
                  {activeKeyCount} active
                </Badge>
              }
            >
              <div className="border-b border-border/60 py-2.5 text-xs text-muted">
                Keys are stored as one-way SHA-256 hashes and can be revoked immediately.
              </div>

              {apiKeysQuery.isLoading ? (
                <div className="flex items-center gap-2 py-10 text-sm text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading API keys…
                </div>
              ) : apiKeys.length === 0 ? (
                <div className="mt-4 rounded-xl border border-border/60 bg-surface-2/50 px-8 py-10 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-muted">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-text">No API keys yet</h3>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                    Generate module-scoped API keys to connect external reporting tools or internal
                    scripts to Centra.
                  </p>
                  <Button className="mt-4" onClick={() => setCreateKeyOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    New API key
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border text-[11px] uppercase tracking-[0.04em] text-muted">
                      <tr>
                        <th className="py-2.5 pr-4 font-semibold">Name</th>
                        <th className="px-3 py-2.5 font-semibold">Prefix</th>
                        <th className="px-3 py-2.5 font-semibold">Scopes</th>
                        <th className="px-3 py-2.5 font-semibold">Status</th>
                        <th className="px-3 py-2.5 font-semibold">Created</th>
                        <th className="py-2.5 pl-3 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {apiKeys.map((k) => (
                        <tr
                          key={k.id}
                          className={cn(
                            "transition-colors hover:bg-surface-2/35",
                            !k.active && "opacity-60",
                          )}
                        >
                          <td className="py-3.5 pr-4">
                            <div className="text-[13px] font-medium text-text">{k.name}</div>
                            {k.entityName && (
                              <div className="text-xs text-muted">{k.entityName}</div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs text-muted">
                            {k.keyPrefix}••••
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex flex-wrap gap-1">
                              {k.scopes.map((s) => (
                                <Badge key={s} variant="outline" tone={SCOPE_BADGE_TONE[s]}>
                                  {INTEGRATION_SCOPE_LABEL[s]}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5">
                            {k.active ? (
                              <Badge variant="soft" tone="ok" dot>
                                Active
                              </Badge>
                            ) : (
                              <Badge variant="soft" tone="danger" dot>
                                Revoked
                              </Badge>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-xs tabular-nums text-muted">
                            <div>{formatWhen(k.createdAt)}</div>
                            {k.lastUsedAt && (
                              <div className="text-[11px]">Used {formatWhen(k.lastUsedAt)}</div>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-3.5 pl-3 text-right">
                            {k.active ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-danger hover:bg-danger-bg"
                                onClick={() => setConfirmRevoke(k)}
                              >
                                <Ban className="h-3.5 w-3.5" />
                                Revoke
                              </Button>
                            ) : (
                              <span className="text-xs tabular-nums text-muted">
                                {k.revokedAt ? `Revoked ${formatWhen(k.revokedAt)}` : "Revoked"}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </FlatSection>
          )}
        </SettingsLayout>
      </PageBody>

      {/* ---- DIALOGS ---- */}
      {webhookDialog.open && (
        <WebhookFormDialog
          key={webhookDialog.editing?.id ?? `new-${webhookDialog.kind}`}
          open={webhookDialog.open}
          onOpenChange={(open) => setWebhookDialog((prev) => ({ ...prev, open }))}
          kind={webhookDialog.kind}
          editing={webhookDialog.editing}
          adminUnits={adminUnits}
          defaultEntityId={defaultEntityId}
        />
      )}

      <CreateApiKeyDialog
        open={createKeyOpen}
        onOpenChange={setCreateKeyOpen}
        adminUnits={adminUnits}
        defaultEntityId={defaultEntityId}
        onCreated={(created) => {
          setTokenCopied(false);
          setRevealedToken(created);
        }}
      />

      {/* One-time API Key Copy Modal */}
      <Dialog
        open={Boolean(revealedToken)}
        onOpenChange={(open) => {
          if (!open) setRevealedToken(null);
        }}
        size="md"
        title="Copy your new API key"
        description={
          revealedToken ? `Key "${revealedToken.apiKey.name}" has been created.` : undefined
        }
        footer={
          revealedToken ? (
            <>
              <Button
                variant="secondary"
                onClick={async () => {
                  const ok = await copyText(revealedToken.token, "API key");
                  if (ok) setTokenCopied(true);
                }}
              >
                {tokenCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy API key
                  </>
                )}
              </Button>
              <Button onClick={() => setRevealedToken(null)}>I&apos;ve saved this key</Button>
            </>
          ) : undefined
        }
      >
        {revealedToken && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn-bg px-3.5 py-3 text-xs text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Store this secret key in a safe place now. For your security, Centra only stores
                its SHA-256 hash and will never display this token again.
              </span>
            </div>

            <div className="rounded-lg border border-border bg-surface-2 p-3">
              <code className="block select-all break-all font-mono text-xs text-text">
                {revealedToken.token}
              </code>
            </div>
          </div>
        )}
      </Dialog>

      {/* Confirm Delete Webhook */}
      <Dialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        size="sm"
        title={`Remove ${confirmDelete?.kind === "discord" ? "Discord channel" : "webhook"}?`}
        description="Centra will stop sending notifications to this destination immediately."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmDelete(null)}
              disabled={deleteWebhook.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleConfirmDelete}
              loading={deleteWebhook.isPending}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Are you sure you want to remove{" "}
          <span className="font-semibold text-text">{confirmDelete?.name}</span>?
        </p>
      </Dialog>

      {/* Confirm Revoke API Key */}
      <Dialog
        open={Boolean(confirmRevoke)}
        onOpenChange={(open) => {
          if (!open) setConfirmRevoke(null);
        }}
        size="sm"
        title="Revoke API key?"
        description="Any integration using this key will lose access immediately. This cannot be undone."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmRevoke(null)}
              disabled={revokeApiKey.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleConfirmRevoke}
              loading={revokeApiKey.isPending}
            >
              Revoke key
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Revoke <span className="font-semibold text-text">{confirmRevoke?.name}</span> (
          <code className="font-mono text-xs">{confirmRevoke?.keyPrefix}••••</code>)?
        </p>
      </Dialog>
    </PageShell>
  );
}

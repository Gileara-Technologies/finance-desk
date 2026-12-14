import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/cn";

export type AlertBannerTone = "info" | "warn" | "danger" | "ok";

export type AlertBannerProps = {
  tone?: AlertBannerTone;
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  dismissKey?: string;
  onDismiss?: () => void;
  className?: string;
};

const STORAGE_PREFIX = "centra.banner.";

const TONE_STYLES: Record<AlertBannerTone, { container: string; icon: string; Icon: typeof Info }> = {
  info: {
    container: "border-info/25 bg-info-bg",
    icon: "text-info",
    Icon: Info,
  },
  warn: {
    container: "border-warn/25 bg-warn-bg",
    icon: "text-warn",
    Icon: AlertTriangle,
  },
  danger: {
    container: "border-danger/25 bg-danger-bg",
    icon: "text-danger",
    Icon: AlertCircle,
  },
  ok: {
    container: "border-success/25 bg-success-bg",
    icon: "text-success",
    Icon: CheckCircle2,
  },
};

function isBannerDismissed(dismissKey?: string): boolean {
  if (!dismissKey) return false;
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${dismissKey}`) === "1";
  } catch {
    return false;
  }
}

export function AlertBanner({
  tone = "info",
  title,
  children,
  action,
  dismissKey,
  onDismiss,
  className,
}: AlertBannerProps) {
  const [dismissed, setDismissed] = useState(() => isBannerDismissed(dismissKey));

  useEffect(() => {
    setDismissed(isBannerDismissed(dismissKey));
  }, [dismissKey]);

  if (dismissed) return null;

  const { container, icon, Icon } = TONE_STYLES[tone];
  const canDismiss = Boolean(dismissKey || onDismiss);

  function handleDismiss() {
    if (dismissKey) {
      try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${dismissKey}`, "1");
      } catch {
        // Ignore storage errors (e.g. private mode / quota)
      }
    }
    setDismissed(true);
    onDismiss?.();
  }

  return (
    <div
      role={tone === "danger" || tone === "warn" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3.5 py-2.5 text-[12.5px] leading-5 text-text",
        container,
        className,
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", icon)} aria-hidden="true" />
      <div className="min-w-[180px] flex-1">
        {title ? <div className="font-semibold leading-5 text-text">{title}</div> : null}
        <div className={cn("leading-5 text-text-2", title && "mt-0.5")}>{children}</div>
      </div>
      {(action || canDismiss) && (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {action}
          {canDismiss && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface/60 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

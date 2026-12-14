import * as Dialog from "@radix-ui/react-dialog";
import { Check, ExternalLink, Link2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";

export interface DetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  onPopOut?: () => void;
  popOutLabel?: string;
  copyUrl?: string;
  headerActions?: ReactNode;
  width?: "md" | "lg";
  children: ReactNode;
}

const WIDTH_CLASSES: Record<NonNullable<DetailSheetProps["width"]>, string> = {
  md: "w-[min(540px,100vw)]",
  lg: "w-[min(660px,100vw)]",
};

function resolveCopyUrl(copyUrl: string): string {
  if (/^https?:\/\//i.test(copyUrl)) return copyUrl;
  if (typeof window === "undefined") return copyUrl;
  const normalized = copyUrl.startsWith("/") ? copyUrl : `/${copyUrl}`;
  const isNextBase = window.location.pathname.startsWith("/next/") || window.location.pathname === "/next";
  const prefix = isNextBase && !normalized.startsWith("/next/") ? "/next" : "";
  return `${window.location.origin}${prefix}${normalized}`;
}

/**
 * Right-docked Linear/Attio-style detail side-sheet.
 * Keeps background list context visible with a light backdrop while providing a
 * sticky header, copy-link & pop-out chrome, and an independently scrollable body.
 */
export function DetailSheet({
  open,
  onOpenChange,
  title,
  subtitle,
  badge,
  onPopOut,
  popOutLabel = "Pop out",
  copyUrl,
  headerActions,
  width = "md",
  children,
}: DetailSheetProps) {
  const [entered, setEntered] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      setCopied(false);
      return;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  async function handleCopyLink() {
    if (!copyUrl) return;
    const url = resolveCopyUrl(copyUrl);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        throw new Error("Clipboard unavailable");
      }
      setCopied(true);
      toast("Link copied to clipboard.");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast("Could not copy link.", "warn");
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={cn(
            "fixed inset-0 z-40 bg-black/20 transition-opacity duration-150 motion-reduce:transition-none",
            entered ? "opacity-100" : "opacity-0",
          )}
        />
        <Dialog.Content
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex max-w-full flex-col border-l border-border-strong bg-surface shadow-2xl outline-none",
            "transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none",
            WIDTH_CLASSES[width],
            entered ? "translate-x-0 opacity-100" : "translate-x-6 opacity-0 motion-reduce:translate-x-0",
          )}
        >
          {/* Sticky header */}
          <header className="shrink-0 border-b border-border bg-surface">
            {/* Compact chrome strip: badge on left, utility controls on right */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-surface-2/50 px-5 py-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                {badge}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {headerActions}

                {copyUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    title="Copy link"
                    aria-label="Copy link"
                    className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:translate-y-[0.5px]"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-ok" aria-hidden="true" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">{copied ? "Copied" : "Copy link"}</span>
                  </button>
                )}

                {onPopOut && (
                  <button
                    type="button"
                    onClick={onPopOut}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-text transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:translate-y-[0.5px]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{popOutLabel}</span>
                  </button>
                )}

                <Dialog.Close
                  aria-label="Close"
                  title="Close (Esc)"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:translate-y-[0.5px]"
                >
                  <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Dialog.Close>
              </div>
            </div>

            {/* Title & subtitle block */}
            <div className="px-5 py-3.5">
              <Dialog.Title className="text-[16px] font-semibold leading-6 tracking-[-0.02em] text-text break-words">
                {title}
              </Dialog.Title>
              {subtitle ? (
                <Dialog.Description className="mt-1 text-[12.5px] leading-5 text-muted">
                  {subtitle}
                </Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">Detail panel</Dialog.Description>
              )}
            </div>
          </header>

          {/* Independent scrollable body */}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

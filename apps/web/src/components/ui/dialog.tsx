import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type DialogSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<DialogSize, string> = {
  sm: "max-w-[440px]",
  md: "max-w-[540px]",
  lg: "max-w-[680px]",
};

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: DialogSize;
  /** Optional sticky sub-bar rendered between the header and scrollable body (e.g. step rail). */
  subheader?: ReactNode;
  /** Optional pinned Discord-style footer bar rendered below the scrollable body. */
  footer?: ReactNode;
  children: ReactNode;
}

/** A Discord-style dialog over the page, closed with Escape, the close button, or a click outside. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  subheader,
  footer,
  children,
}: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px]" />
        <D.Content
          className={cn(
            "fixed left-1/2 top-1/2 z-50 flex max-h-[88vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl focus:outline-none",
            SIZE_CLASS[size],
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <D.Title className="text-[15px] font-semibold leading-5 tracking-[-0.015em] text-text">
                {title}
              </D.Title>
              {description ? (
                <D.Description className="mt-1 text-xs leading-4 text-muted">
                  {description}
                </D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close
              aria-label="Close"
              className="-mr-1 -mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="h-4 w-4" />
            </D.Close>
          </div>

          {subheader ? (
            <div className="shrink-0 border-b border-border bg-surface-2/35 px-5 py-2.5">
              {subheader}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

          {footer ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface-2/60 px-5 py-3">
              {footer}
            </div>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

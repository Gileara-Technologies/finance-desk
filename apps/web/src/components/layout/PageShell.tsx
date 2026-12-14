import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type PageMaxWidth = "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl" | "5xl" | "6xl" | "full";

const MAX_WIDTH_CLASS: Record<PageMaxWidth, string> = {
  md: "mx-auto w-full max-w-md",
  lg: "mx-auto w-full max-w-lg",
  xl: "mx-auto w-full max-w-xl",
  "2xl": "mx-auto w-full max-w-2xl",
  "3xl": "mx-auto w-full max-w-3xl",
  "4xl": "mx-auto w-full max-w-4xl",
  "5xl": "mx-auto w-full max-w-5xl",
  "6xl": "mx-auto w-full max-w-6xl",
  full: "w-full",
};

export interface PageShellProps extends HTMLAttributes<HTMLDivElement> {
  /** Optional width constraint for narrow settings/form pages. Defaults to full workspace width. */
  maxWidth?: PageMaxWidth;
  /** Lock shell to viewport height (h-full overflow-hidden) for split-pane master-detail workspaces. */
  fixed?: boolean;
  children: ReactNode;
}

export function PageShell({ maxWidth, fixed = false, className, children, ...props }: PageShellProps) {
  return (
    <div
      className={cn(
        "flex flex-col bg-surface",
        fixed ? "h-full min-h-0 overflow-hidden" : "min-h-full shrink-0",
        maxWidth && MAX_WIDTH_CLASS[maxWidth],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface PageHeaderProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Optional tab bar rendered flush on the bottom border of the header. */
  tabs?: ReactNode;
  /** Stick to the top of the scrolling workspace canvas. Defaults to true. */
  sticky?: boolean;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  icon,
  actions,
  tabs,
  sticky = true,
  className,
  ...props
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "shrink-0 border-b border-border bg-surface/80 backdrop-blur-md",
        sticky && "sticky top-0 z-10",
        tabs ? "pt-4 pb-0" : "py-4",
        className,
      )}
      {...props}
    >
      <div className="mx-auto w-full max-w-[1360px] px-7 sm:px-10 lg:px-14">
        <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5", tabs && "pb-3")}>
          <div className="flex min-w-[200px] flex-1 items-center gap-3">
            {icon && (
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent [&_svg]:h-4 [&_svg]:w-4"
                aria-hidden="true"
              >
                {icon}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="truncate text-[16px] font-semibold leading-6 tracking-[-0.02em] text-text">{title}</h1>
                {badge && <span className="inline-flex max-w-full items-center">{badge}</span>}
              </div>
              {subtitle && <p className="mt-0.5 truncate text-[12.5px] leading-4 text-muted">{subtitle}</p>}
            </div>
          </div>
          {actions && (
            <div className="flex max-w-full flex-wrap items-center gap-2 print:hidden">{actions}</div>
          )}
        </div>
        {tabs && <div className="-mb-px [&>[role=tablist]]:border-b-0">{tabs}</div>}
      </div>
    </header>
  );
}

export interface PageBodyProps extends HTMLAttributes<HTMLDivElement> {
  /** Optional width constraint for the content region while keeping PageHeader full-bleed. */
  maxWidth?: PageMaxWidth;
  /** Render edge-to-edge with zero outer padding for flush StatStrip, FilterBar, DataGrid, and FlatSection bands. */
  flush?: boolean;
  children: ReactNode;
}

export function PageBody({ maxWidth, flush = false, className, children, ...props }: PageBodyProps) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-7 py-6 sm:px-10 sm:py-7 lg:px-14 lg:py-8",
        !maxWidth && "max-w-[1360px]",
        flush ? "flex min-h-0 flex-1 flex-col gap-6" : "flex-1 space-y-6",
        maxWidth && MAX_WIDTH_CLASS[maxWidth],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SplitWorkspaceProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function SplitWorkspace({ className, children, ...props }: SplitWorkspaceProps) {
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row", className)} {...props}>
      {children}
    </div>
  );
}

export interface ListPaneProps extends HTMLAttributes<HTMLDivElement> {
  /** Optional fixed header (e.g. search input or filter controls) pinned above the scrolling list. */
  header?: ReactNode;
  /** Optional fixed footer (e.g. count or pagination) pinned below the scrolling list. */
  footer?: ReactNode;
  /** Hide the list pane on small viewports when a detail item is active. */
  hiddenOnMobile?: boolean;
  children: ReactNode;
}

export function ListPane({ header, footer, hiddenOnMobile = false, className, children, ...props }: ListPaneProps) {
  return (
    <aside
      className={cn(
        "flex min-h-0 w-full shrink-0 flex-col border-b border-border bg-surface md:w-[310px] md:border-b-0 md:border-r",
        hiddenOnMobile && "hidden md:flex",
        className,
      )}
      {...props}
    >
      {header && <div className="shrink-0 border-b border-border px-3 py-2.5">{header}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <div className="shrink-0 border-t border-border px-3 py-2">{footer}</div>}
    </aside>
  );
}

export interface DetailPaneProps extends HTMLAttributes<HTMLDivElement> {
  /** Optional fixed header pinned above the scrollable detail canvas. */
  header?: ReactNode;
  /** Hide the detail pane on small viewports when no item is selected. */
  hiddenOnMobile?: boolean;
  /** Disable default inner padding when the detail view renders its own full-bleed layout. */
  padded?: boolean;
  children: ReactNode;
}

export function DetailPane({
  header,
  hiddenOnMobile = false,
  padded = true,
  className,
  children,
  ...props
}: DetailPaneProps) {
  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg",
        hiddenOnMobile && "hidden md:flex",
        className,
      )}
      {...props}
    >
      {header && <div className="shrink-0 border-b border-border bg-surface/75 px-5 py-3 md:px-6">{header}</div>}
      <div className={cn("min-h-0 flex-1 overflow-y-auto", padded && "px-5 py-4 md:px-6")}>{children}</div>
    </section>
  );
}

export interface InspectorRowProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  value: ReactNode;
  /** Render the value in monospace for IDs, codes, and reference numbers. */
  mono?: boolean;
}

export function InspectorRow({ label, value, mono = false, className, ...props }: InspectorRowProps) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4 border-b border-border/70 py-1.5 text-[12.5px] last:border-b-0",
        className,
      )}
      {...props}
    >
      <span className="shrink-0 text-muted">{label}</span>
      <span className={cn("min-w-0 text-right font-medium text-text tabular-nums", mono && "font-mono text-[12px]")}>
        {value}
      </span>
    </div>
  );
}

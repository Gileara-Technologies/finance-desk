import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SplitCanvasProps extends HTMLAttributes<HTMLDivElement> {
  /** Primary flat canvas content (or both main column and InspectorRail when `rail` is omitted). */
  children: ReactNode;
  /** Optional right-hand InspectorRail. When provided, `children` is automatically wrapped in the primary `min-w-0 flex-1 flex flex-col` column. */
  rail?: ReactNode;
  /** Additional classes for the primary column wrapper when `rail` is provided. */
  mainClassName?: string;
}

export function SplitCanvas({ children, rail, mainClassName, className, ...props }: SplitCanvasProps) {
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-4 md:gap-6 lg:flex-row", className)} {...props}>
      {rail ? (
        <>
          <div className={cn("flex min-w-0 flex-1 flex-col gap-4 md:gap-6", mainClassName)}>{children}</div>
          {rail}
        </>
      ) : (
        children
      )}
    </div>
  );
}

export interface InspectorRailProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
}

export function InspectorRail({ children, className, ...props }: InspectorRailProps) {
  return (
    <aside
      className={cn(
        "flex w-full shrink-0 flex-col gap-4 md:gap-6 lg:w-[300px]",
        className,
      )}
      {...props}
    >
      {children}
    </aside>
  );
}

export interface InspectorSectionProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}

export function InspectorSection({ title, action, children, className, ...props }: InspectorSectionProps) {
  return (
    <section data-card="" className={cn("rounded-xl border border-border bg-surface px-5 py-4 md:px-6", className)} {...props}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-sm font-semibold tracking-[-0.01em] text-text">{title}</h2>
        {action && <div className="flex items-center gap-1.5">{action}</div>}
      </div>
      <div>{children}</div>
    </section>
  );
}

export interface FlatSectionProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** Add standard horizontal and vertical padding to the section body. Defaults to false for full-bleed lists/tables. */
  padded?: boolean;
}

export function FlatSection({
  title,
  icon,
  badge,
  action,
  children,
  padded = false,
  className,
  ...props
}: FlatSectionProps) {
  return (
    <section data-card="" className={cn("shrink-0 overflow-hidden rounded-xl border border-border bg-surface", className)} {...props}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border/70 px-5 py-3 md:px-6">
        <div className="flex min-w-0 grow items-center gap-2">
          {icon && (
            <span className="inline-flex shrink-0 items-center text-muted [&_svg]:h-3.5 [&_svg]:w-3.5" aria-hidden="true">
              {icon}
            </span>
          )}
          <h2 className="truncate text-sm font-semibold tracking-[-0.01em] text-text">{title}</h2>
          {badge && <span className="inline-flex shrink-0 items-center">{badge}</span>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      <div data-flush={padded ? undefined : ""} className={cn(padded && "px-5 py-4 md:px-6")}>{children}</div>
    </section>
  );
}

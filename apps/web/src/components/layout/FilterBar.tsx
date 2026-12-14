import { X } from "lucide-react";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface FilterBarProps extends HTMLAttributes<HTMLDivElement> {
  /** Left-aligned filter inputs, search boxes, and view selectors. */
  children?: ReactNode;
  /** Right-aligned compact action buttons. */
  actions?: ReactNode;
  /** Optional handler rendered as a crisp accent "Clear all" link when active filters exist. */
  onClearAll?: () => void;
  /** Label for the clear-all link (defaults to "Clear all"). */
  clearAllLabel?: string;
}

export function FilterBar({
  children,
  actions,
  onClearAll,
  clearAllLabel = "Clear all",
  className,
  ...props
}: FilterBarProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-3.5 gap-y-2.5 border-y border-border bg-surface-2/35 px-4 py-3 print:hidden",
        className,
      )}
      {...props}
    >
      {(children || onClearAll) && (
        <div className="flex min-w-[220px] flex-1 flex-wrap items-end gap-2">
          {children}
          {onClearAll && (
            <button
              type="button"
              onClick={onClearAll}
              className="h-8 px-1 text-xs font-medium text-accent transition-colors hover:underline"
            >
              {clearAllLabel}
            </button>
          )}
        </div>
      )}
      {actions && <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:ml-auto">{actions}</div>}
    </div>
  );
}

export interface FilterTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
}

/** Paystack-style dashed hairline trigger button (e.g. "+ Add filter" / "Filter by date"). */
export function FilterTrigger({ icon, type = "button", className, children, ...props }: FilterTriggerProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 select-none items-center gap-1.5 rounded-lg border border-dashed border-border-strong bg-transparent px-2.5 text-xs font-medium text-muted transition-colors hover:border-accent/60 hover:text-text active:translate-y-[0.5px] disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {icon && <span className="flex shrink-0 items-center [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>}
      {children}
    </button>
  );
}

export interface FilterChipProps extends HTMLAttributes<HTMLSpanElement> {
  label: string;
  value?: ReactNode;
  onRemove?: () => void;
  removeLabel?: string;
}

/** Paystack-style active filter pill with solid hairline outline and crisp remove button. */
export function FilterChip({
  label,
  value,
  onRemove,
  removeLabel,
  className,
  ...props
}: FilterChipProps) {
  return (
    <span
      className={cn(
        "inline-flex h-8 select-none items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-text",
        className,
      )}
      {...props}
    >
      {value !== undefined ? (
        <>
          <span className="text-muted">{label}:</span>
          <span className="font-medium text-text">{value}</span>
        </>
      ) : (
        <span className="font-medium text-text">{label}</span>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? `Remove ${label} filter`}
          className="-mr-0.5 inline-flex h-4 w-4 items-center justify-center rounded text-muted transition-colors hover:bg-surface-2 hover:text-text"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

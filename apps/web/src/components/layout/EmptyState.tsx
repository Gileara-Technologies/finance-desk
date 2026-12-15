import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** Tighter vertical spacing for cards or narrow split-pane panels. */
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, compact = false, className, ...props }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-dashed border-border-strong bg-surface/50 px-6 text-center",
        compact ? "py-7" : "py-10",
        "[[data-card]_&]:border-0 [[data-card]_&]:bg-transparent",
        className,
      )}
      {...props}
    >
      {icon && (
        <div
          className="mb-2.5 flex items-center justify-center text-muted [&_svg]:h-6 [&_svg]:w-6"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <p className="text-sm font-semibold text-text">{title}</p>
      {description && <p className="mt-1 max-w-md text-[13px] leading-5 text-muted">{description}</p>}
      {action && <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

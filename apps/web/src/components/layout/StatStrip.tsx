import { Link } from "@tanstack/react-router";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type StatStripCols = 2 | 3 | 4 | 5;

const COLS_CLASS: Record<StatStripCols, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  5: "sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5",
};

export interface StatStripProps extends HTMLAttributes<HTMLDivElement> {
  cols?: StatStripCols;
  children: ReactNode;
}

export function StatStrip({ cols = 4, className, children, ...props }: StatStripProps) {
  return (
    <div
      className={cn(
        "grid divide-y divide-border border-y border-border bg-surface sm:divide-x sm:divide-y-0",
        COLS_CLASS[cols],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export type MetricTileTone = "default" | "accent" | "ok" | "warn" | "danger";

const TONE_DOT_CLASS: Record<Exclude<MetricTileTone, "default">, string> = {
  accent: "bg-[var(--cx-module)]",
  ok: "bg-success",
  warn: "bg-warn",
  danger: "bg-danger",
};

const TONE_VALUE_CLASS: Record<MetricTileTone, string> = {
  default: "text-text",
  accent: "text-text",
  ok: "text-text",
  warn: "text-warn",
  danger: "text-danger",
};

export interface MetricTileProps {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  badge?: ReactNode;
  tone?: MetricTileTone;
  onClick?: () => void;
  to?: string;
  className?: string;
}

export function MetricTile({
  label,
  value,
  hint,
  badge,
  tone = "default",
  onClick,
  to,
  className,
}: MetricTileProps) {
  const interactive = Boolean(to || onClick);
  const labelText = typeof label === "string" ? label : undefined;
  const hintText = typeof hint === "string" ? hint : undefined;
  const tileClass = cn(
    "relative block w-full overflow-hidden bg-surface px-4 py-4 text-left first:pl-1 sm:px-5",
    interactive &&
      "cursor-pointer transition-colors hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
    className,
  );

  const content = (
    <>
      <div className="flex items-center justify-between gap-1.5">
        <span className="flex min-w-0 items-center gap-1.5">
          {tone !== "default" && (
            <span
              aria-hidden="true"
              className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT_CLASS[tone])}
            />
          )}
          <span
            title={labelText}
            className="truncate text-[10.5px] font-semibold uppercase tracking-[0.05em] text-text/65"
          >
            {label}
          </span>
        </span>
        {badge && <span className="inline-flex shrink-0 items-center">{badge}</span>}
      </div>
      <div
        className={cn(
          "mt-0.5 truncate text-[17px] font-semibold leading-6 tracking-[-0.02em] tabular-nums",
          TONE_VALUE_CLASS[tone],
        )}
      >
        {value}
      </div>
      {hint && (
        <div title={hintText} className="truncate text-[11px] leading-4 text-muted">
          {hint}
        </div>
      )}
    </>
  );

  if (to) {
    return (
      <Link to={to as never} onClick={onClick} className={tileClass}>
        {content}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={tileClass}>
        {content}
      </button>
    );
  }

  return <div className={tileClass}>{content}</div>;
}

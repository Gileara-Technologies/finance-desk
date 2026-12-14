import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";

export type DonutTone = "ok" | "warn" | "danger" | "info" | "accent" | "neutral";

export interface DonutSegment {
  label: string;
  value: number;
  color?: string;
  tone?: DonutTone;
}

export interface DonutChartProps {
  title?: string;
  subtitle?: string;
  totalLabel?: string;
  segments: DonutSegment[];
  size?: number;
  thickness?: number;
  className?: string;
}

const TONE_COLOR: Record<DonutTone, string> = {
  accent: "var(--cx-module, var(--cx-accent))",
  ok: "var(--cx-success)",
  warn: "var(--cx-warn)",
  danger: "var(--cx-danger)",
  info: "var(--cx-info)",
  neutral: "var(--cx-border-strong)",
};

const FALLBACK_COLORS = [
  "var(--cx-module, var(--cx-accent))",
  "var(--cx-series-1)",
  "var(--cx-series-2)",
  "var(--cx-series-3)",
  "var(--cx-warn)",
  "var(--cx-border-strong)",
];

function resolveSegmentColor(seg: DonutSegment, index: number): string {
  if (seg.color) return seg.color;
  if (seg.tone) return TONE_COLOR[seg.tone];
  return FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

export function DonutChart({
  title,
  subtitle,
  totalLabel = "Total",
  segments,
  size = 128,
  thickness = 16,
  className,
}: DonutChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { normalized, total, arcs, radius, circumference } = useMemo(() => {
    const safeSize = Math.max(72, size);
    const safeThickness = Math.min(Math.max(6, thickness), safeSize / 2 - 4);
    const r = (safeSize - safeThickness) / 2;
    const c = 2 * Math.PI * r;

    const clean = (segments ?? []).map((seg, idx) => ({
      ...seg,
      safeValue: Number.isFinite(seg.value) && seg.value > 0 ? seg.value : 0,
      resolvedColor: resolveSegmentColor(seg, idx),
    }));

    const sum = clean.reduce((acc, s) => acc + s.safeValue, 0);

    let offset = 0;
    const computedArcs = clean.map((seg) => {
      const pct = sum > 0 ? seg.safeValue / sum : 0;
      const length = pct * c;
      const dashOffset = -offset;
      offset += length;
      return {
        ...seg,
        pct,
        length,
        dashOffset,
      };
    });

    return {
      normalized: clean,
      total: sum,
      arcs: computedArcs,
      radius: r,
      circumference: c,
    };
  }, [segments, size, thickness]);

  const activeArc = activeIndex !== null ? arcs[activeIndex] ?? null : null;
  const centerValue = activeArc ? activeArc.safeValue.toLocaleString() : total.toLocaleString();
  const centerCaption = activeArc
    ? `${activeArc.label} (${Math.round(activeArc.pct * 100)}%)`
    : totalLabel;

  const safeSize = Math.max(72, size);
  const safeThickness = Math.min(Math.max(6, thickness), safeSize / 2 - 4);
  const center = safeSize / 2;

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {(title || subtitle) && (
        <div className="mb-3 min-w-0">
          {title && (
            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
              {title}
            </div>
          )}
          {subtitle && (
            <div className="mt-0.5 text-[12px] text-muted">{subtitle}</div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-5">
        <div
          className="relative shrink-0"
          style={{ width: safeSize, height: safeSize }}
          onMouseLeave={() => setActiveIndex(null)}
        >
          <svg
            role="img"
            aria-label={title ? `${title} breakdown` : "Breakdown donut chart"}
            width={safeSize}
            height={safeSize}
            viewBox={`0 0 ${safeSize} ${safeSize}`}
            className="block -rotate-90"
          >
            {/* Clean neutral track ring (always visible; sole ring when total === 0) */}
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="var(--cx-border)"
              strokeWidth={safeThickness}
              data-testid="donut-track"
            />

            {total > 0 &&
              arcs.map((arc, idx) => {
                if (arc.safeValue <= 0) return null;
                const isDimmed = activeIndex !== null && activeIndex !== idx;
                return (
                  <circle
                    key={`${arc.label}-${idx}`}
                    cx={center}
                    cy={center}
                    r={radius}
                    fill="none"
                    stroke={arc.resolvedColor}
                    strokeWidth={activeIndex === idx ? safeThickness + 2 : safeThickness}
                    strokeDasharray={`${arc.length} ${circumference}`}
                    strokeDashoffset={arc.dashOffset}
                    strokeLinecap="butt"
                    className="cursor-pointer transition-opacity duration-150"
                    style={{ opacity: isDimmed ? 0.35 : 1 }}
                    onMouseEnter={() => setActiveIndex(idx)}
                  />
                );
              })}
          </svg>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
            <span
              data-testid="donut-center-value"
              className="max-w-full truncate text-[17px] font-semibold leading-5 tracking-[-0.02em] text-text tabular-nums"
            >
              {centerValue}
            </span>
            <span
              data-testid="donut-center-label"
              className="mt-0.5 max-w-full truncate text-[10.5px] font-medium text-muted"
            >
              {centerCaption}
            </span>
          </div>
        </div>

        {/* Compact legend */}
        <ul className="flex min-w-[140px] flex-1 flex-col gap-1.5">
          {normalized.length === 0 ? (
            <li className="text-[12px] text-muted">No breakdown data</li>
          ) : (
            arcs.map((arc, idx) => {
              const isActive = activeIndex === idx;
              const pctLabel = total > 0 ? `${Math.round(arc.pct * 100)}%` : "0%";
              return (
                <li key={`${arc.label}-${idx}`}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseLeave={() => setActiveIndex(null)}
                    onFocus={() => setActiveIndex(idx)}
                    onBlur={() => setActiveIndex((prev) => (prev === idx ? null : prev))}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded px-1.5 py-0.5 text-left transition-colors",
                      isActive ? "bg-surface-2" : "hover:bg-surface-2/60",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: arc.resolvedColor }}
                      />
                      <span className="truncate text-[12px] text-text-2">{arc.label}</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-text tabular-nums">
                      {arc.safeValue.toLocaleString()}
                      <span className="ml-1.5 text-[11px] font-normal text-muted">{pctLabel}</span>
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}

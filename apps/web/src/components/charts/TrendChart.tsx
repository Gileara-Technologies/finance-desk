import { useId, useMemo, useState } from "react";
import { cn } from "@/lib/cn";

export interface TrendPoint {
  label: string;
  value: number;
}

export interface TrendChartProps {
  title?: string;
  value?: string;
  subtitle?: string;
  points: TrendPoint[];
  formatValue?: (v: number) => string;
  ceilingLabel?: string;
  height?: number;
  className?: string;
}

const VIEW_WIDTH = 600;
const PAD_TOP = 14;
const PAD_BOTTOM = 10;

interface PlottedPoint {
  label: string;
  value: number;
  x: number;
  y: number;
  xPct: number;
  yPct: number;
}

function buildLinePath(pts: PlottedPoint[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) {
    return `M 0 ${pts[0].y.toFixed(2)} L ${VIEW_WIDTH} ${pts[0].y.toFixed(2)}`;
  }

  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = (p1.x - p0.x) * 0.35;
    d += ` C ${(p0.x + dx).toFixed(2)} ${p0.y.toFixed(2)}, ${(p1.x - dx).toFixed(2)} ${p1.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  return d;
}

function buildAreaPath(pts: PlottedPoint[], viewHeight: number): string {
  if (pts.length === 0) return "";
  const baseline = viewHeight - PAD_BOTTOM;
  const line = buildLinePath(pts);
  if (pts.length === 1) {
    return `${line} L ${VIEW_WIDTH} ${baseline.toFixed(2)} L 0 ${baseline.toFixed(2)} Z`;
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  return `${line} L ${last.x.toFixed(2)} ${baseline.toFixed(2)} L ${first.x.toFixed(2)} ${baseline.toFixed(2)} Z`;
}

export function TrendChart({
  title,
  value,
  subtitle,
  points,
  formatValue = (v) => v.toLocaleString(),
  ceilingLabel,
  height = 148,
  className,
}: TrendChartProps) {
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const safeHeight = Math.max(80, height);

  const { plotted, maxValue, isEmpty } = useMemo(() => {
    if (!points || points.length === 0) {
      return { plotted: [] as PlottedPoint[], maxValue: 0, isEmpty: true };
    }

    const values = points.map((p) => (Number.isFinite(p.value) ? p.value : 0));
    const max = Math.max(...values, 0);
    const min = Math.min(...values, 0);
    const span = max - min;
    const plotHeight = safeHeight - PAD_TOP - PAD_BOTTOM;

    const coords: PlottedPoint[] = points.map((pt, idx) => {
      const val = Number.isFinite(pt.value) ? pt.value : 0;
      const xRatio = points.length === 1 ? 0.5 : idx / (points.length - 1);
      const x = xRatio * VIEW_WIDTH;

      let y: number;
      if (max === 0 && min === 0) {
        y = safeHeight - PAD_BOTTOM;
      } else if (span === 0) {
        y = PAD_TOP + plotHeight * 0.45;
      } else {
        const norm = (val - min) / span;
        y = PAD_TOP + (1 - norm) * plotHeight;
      }

      return {
        label: pt.label,
        value: val,
        x,
        y,
        xPct: xRatio * 100,
        yPct: (y / safeHeight) * 100,
      };
    });

    return { plotted: coords, maxValue: max, isEmpty: false };
  }, [points, safeHeight]);

  const linePath = useMemo(() => buildLinePath(plotted), [plotted]);
  const areaPath = useMemo(() => buildAreaPath(plotted, safeHeight), [plotted, safeHeight]);

  const activePoint = activeIndex !== null ? plotted[activeIndex] ?? null : null;
  const resolvedCeiling = ceilingLabel ?? (isEmpty ? undefined : formatValue(maxValue));

  const startLabel = plotted.length > 0 ? plotted[0].label : null;
  const endLabel = plotted.length > 1 ? plotted[plotted.length - 1].label : null;

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {(title || value || subtitle) && (
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            {title && (
              <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
                {title}
              </div>
            )}
            {value && (
              <div className="mt-0.5 text-[22px] font-semibold leading-7 tracking-[-0.025em] text-text tabular-nums">
                {value}
              </div>
            )}
          </div>
          {subtitle && (
            <div className="text-[12px] text-muted">{subtitle}</div>
          )}
        </div>
      )}

      <div
        className="relative w-full select-none"
        style={{ height: safeHeight }}
        onMouseLeave={() => setActiveIndex(null)}
      >
        {resolvedCeiling && !isEmpty && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 z-10 -translate-y-0.5 bg-surface/85 px-1 text-[10.5px] font-medium text-muted tabular-nums"
          >
            {resolvedCeiling}
          </div>
        )}

        <svg
          role="img"
          aria-label={title ? `${title} trend chart` : "Trend chart"}
          viewBox={`0 0 ${VIEW_WIDTH} ${safeHeight}`}
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--cx-module, var(--cx-accent))" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--cx-module, var(--cx-accent))" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Single subtle dashed reference ceiling line */}
          <line
            x1="0"
            y1={PAD_TOP}
            x2={VIEW_WIDTH}
            y2={PAD_TOP}
            stroke="var(--cx-border-strong)"
            strokeWidth="1"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
            opacity="0.7"
          />

          {/* Subtle baseline */}
          <line
            x1="0"
            y1={safeHeight - PAD_BOTTOM}
            x2={VIEW_WIDTH}
            y2={safeHeight - PAD_BOTTOM}
            stroke="var(--cx-border)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />

          {!isEmpty && (
            <>
              <path d={areaPath} fill={`url(#${gradientId})`} />
              <path
                d={linePath}
                fill="none"
                stroke="var(--cx-module, var(--cx-accent))"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>

        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="text-[12px] text-muted">No trend data yet</span>
          </div>
        )}

        {/* Interactive hover targets */}
        {!isEmpty && (
          <div className="absolute inset-0 flex">
            {plotted.map((pt, idx) => (
              <button
                key={`${pt.label}-${idx}`}
                type="button"
                aria-label={`${pt.label}: ${formatValue(pt.value)}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onFocus={() => setActiveIndex(idx)}
                onBlur={() => setActiveIndex((prev) => (prev === idx ? null : prev))}
                className="h-full flex-1 cursor-crosshair bg-transparent focus:outline-none"
              />
            ))}
          </div>
        )}

        {/* Active hairline, dot & tooltip */}
        {activePoint && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-[10px] top-[14px] w-px bg-border-strong/80"
              style={{ left: `${activePoint.xPct}%` }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-[var(--cx-module,var(--cx-accent))] shadow-xs"
              style={{
                left: `${activePoint.xPct}%`,
                top: `${activePoint.yPct}%`,
              }}
            />
            <div
              role="status"
              data-testid="trend-tooltip"
              className={cn(
                "pointer-events-none absolute top-1 z-20 rounded-md border border-border bg-surface px-2.5 py-1.5 shadow-sm",
                activePoint.xPct > 72
                  ? "-translate-x-full"
                  : activePoint.xPct < 28
                    ? "translate-x-0"
                    : "-translate-x-1/2",
              )}
              style={{
                left: `${Math.min(Math.max(activePoint.xPct, 4), 96)}%`,
              }}
            >
              <div className="whitespace-nowrap text-[10.5px] font-medium text-muted">
                {activePoint.label}
              </div>
              <div className="whitespace-nowrap text-[12.5px] font-semibold text-text tabular-nums">
                {formatValue(activePoint.value)}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Crisp start / end x-axis labels */}
      {startLabel && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
          <span className="truncate">{startLabel}</span>
          {endLabel && <span className="truncate text-right">{endLabel}</span>}
        </div>
      )}
    </div>
  );
}

import type { Insights } from "@finance-desk/contracts";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/layout";
import { cn } from "@/lib/cn";
import type { Cell } from "@/lib/export";
import { cedis } from "@/lib/hr";

type Monthly = Insights["monthly"][number];
const SERIES = [
  { key: "invoiced", label: "Invoiced", color: "var(--color-series-1)" },
  { key: "received", label: "Received", color: "var(--color-series-2)" },
  { key: "spent", label: "Spent", color: "var(--color-series-3)" },
] as const;
const n = (v: string | number | undefined) => Number(v || 0);
const compact = (v: number) => new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const monthName = (ym: string, short = false) => {
  const [y, m] = ym.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: short ? "short" : "long",
    ...(short ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y!, (m || 1) - 1, 1)));
};

export function ChartFrame({ title, headerRight, className, children }: { title: string; headerRight?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("min-w-0 overflow-hidden rounded-xl border border-border bg-surface", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
        {headerRight}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact title={children} />;

export function ChartTable({ headers, rows, numeric = [] }: { headers: string[]; rows: Cell[][]; numeric?: number[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-border bg-surface-2/35 text-left text-[11px] text-muted">
            {headers.map((h, i) => (
              <th
                key={h}
                className={cn(
                  "py-2 pr-3 font-medium first:pl-5 last:pr-5 md:first:pl-6 md:last:pr-6",
                  numeric.includes(i) && "text-right",
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, r) => (
            <tr key={r} className="transition-colors hover:bg-surface-2/40">
              {row.map((cell, i) => (
                <td
                  key={i}
                  className={cn(
                    "py-2.5 pr-3 first:pl-5 last:pr-5 md:first:pl-6 md:last:pr-6",
                    i > 0 && "whitespace-nowrap",
                    numeric.includes(i) && "text-right tabular-nums",
                  )}
                >
                  {String(cell ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A bar with 4px rounded ends at the top, anchored square to the baseline. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Month by month: invoiced, received and spent as grouped bars, with a tooltip per month and a table view. */
export function MonthChart({ monthly, className }: { monthly: Monthly[]; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [asTable]);

  const totals = SERIES.map((s) => monthly.reduce((sum, m) => sum + n(m[s.key]), 0));
  const nothing = totals.every((t) => !t);
  const max = Math.max(1, ...monthly.flatMap((m) => SERIES.map((s) => n(m[s.key]))));
  const narrow = width < 560;
  const H = narrow ? 220 : 270;
  const padL = narrow ? 40 : 56;
  const padB = 28;
  const padT = 12;
  const innerW = width - padL - 8;
  const innerH = H - padB - padT;
  const group = innerW / monthly.length;
  const barW = Math.max(3, Math.min(18, (group - (narrow ? 4 : 10)) / SERIES.length));
  const x0 = (i: number) => padL + i * group + (group - barW * SERIES.length) / 2;

  return (
    <ChartFrame
      title="Month by month"
      className={className}
      headerRight={
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {SERIES.map((s, i) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label} <span className="tabular-nums text-muted">{cedis(totals[i]!)}</span>
            </span>
          ))}
          <button type="button" onClick={() => setAsTable((v) => !v)} className="font-medium text-accent hover:underline">
            {asTable ? "Show chart" : "Show table"}
          </button>
        </div>
      }
    >
      {nothing ? (
        <Empty>Nothing invoiced, received or spent in this year yet.</Empty>
      ) : asTable ? (
        <div className="-mx-4 -my-4">
          <ChartTable
            headers={["Month", ...SERIES.map((s) => s.label)]}
            numeric={[1, 2, 3]}
            rows={monthly.map((m) => [monthName(m.month), ...SERIES.map((s) => cedis(m[s.key]))])}
          />
        </div>
      ) : (
        <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
          <svg
            viewBox={`0 0 ${width} ${H}`}
            width={width}
            height={H}
            role="img"
            aria-label="Invoiced, received and spent, by month"
            className="block max-w-full"
          >
            {Array.from({ length: 5 }, (_, i) => {
              const y = padT + innerH - (innerH * i) / 4;
              return (
                <g key={i}>
                  <line x1={padL} x2={width - 8} y1={y} y2={y} stroke="var(--color-border)" strokeWidth={i ? 1 : 1.5} />
                  <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-muted text-[11px]">
                    {compact((max * i) / 4)}
                  </text>
                </g>
              );
            })}
            {monthly.map((m, i) => (
              <g key={m.month}>
                {hover === i && <rect x={padL + i * group} y={padT} width={group} height={innerH} fill="var(--color-surface-2)" />}
                {SERIES.map((s, j) => {
                  const v = n(m[s.key]);
                  const h = (innerH * v) / max;
                  if (!v) return null;
                  return (
                    <path
                      key={s.key}
                      d={barPath(x0(i) + j * barW, padT + innerH - Math.max(1.5, h), Math.max(1, barW - (narrow ? 1 : 2)), Math.max(1.5, h))}
                      fill={s.color}
                    />
                  );
                })}
                <text x={padL + i * group + group / 2} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                  {narrow ? monthName(m.month, true).charAt(0) : monthName(m.month, true)}
                </text>
                <rect
                  x={padL + i * group}
                  y={padT}
                  width={group}
                  height={innerH + padB}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  tabIndex={0}
                  aria-label={`${monthName(m.month)}: ${SERIES.map((s) => `${s.label} ${cedis(m[s.key])}`).join(", ")}`}
                />
              </g>
            ))}
          </svg>
          {hover !== null && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-2 z-10 w-60 rounded-md border border-border bg-surface p-3 text-sm shadow-lg"
              style={{ left: Math.min(Math.max(0, padL + hover * group + group / 2 - 120), width - 240) }}
            >
              <p className="mb-1 font-medium">{monthName(monthly[hover]!.month)}</p>
              {SERIES.map((s) => (
                <p key={s.key} className="flex items-center justify-between gap-4">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                    {s.label}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{cedis(monthly[hover]![s.key])}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}

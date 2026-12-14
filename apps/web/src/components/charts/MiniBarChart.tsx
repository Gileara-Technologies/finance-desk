import { cn } from "@/lib/cn";

export type MiniBarTone = "accent" | "ok" | "warn" | "danger" | "neutral";

export interface MiniBarItem {
  label: string;
  value: number;
  formatted?: string;
  tone?: MiniBarTone;
}

export interface MiniBarChartProps {
  title?: string;
  items: MiniBarItem[];
  className?: string;
}

const TONE_FILL: Record<MiniBarTone, string> = {
  accent: "var(--cx-module, var(--cx-accent))",
  ok: "var(--cx-success)",
  warn: "var(--cx-warn)",
  danger: "var(--cx-danger)",
  neutral: "var(--cx-muted)",
};

export function MiniBarChart({ title, items, className }: MiniBarChartProps) {
  const safeItems = (items ?? []).map((item) => ({
    ...item,
    safeValue: Number.isFinite(item.value) && item.value > 0 ? item.value : 0,
  }));

  const maxValue = safeItems.reduce((acc, item) => Math.max(acc, item.safeValue), 0);

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {title && (
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-text/65">
          {title}
        </div>
      )}

      {safeItems.length === 0 ? (
        <div className="py-3 text-[12px] text-muted">No data yet</div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {safeItems.map((item, idx) => {
            const widthPct = maxValue > 0 ? Math.max((item.safeValue / maxValue) * 100, item.safeValue > 0 ? 2 : 0) : 0;
            const fill = TONE_FILL[item.tone ?? "accent"];
            return (
              <div key={`${item.label}-${idx}`} className="min-w-0">
                <div className="mb-1 flex items-baseline justify-between gap-3">
                  <span
                    title={item.label}
                    className="min-w-0 truncate text-[12px] font-medium text-text-2"
                  >
                    {item.label}
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold text-text tabular-nums">
                    {item.formatted ?? item.safeValue.toLocaleString()}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                  <div
                    data-testid="minibar-fill"
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: fill,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

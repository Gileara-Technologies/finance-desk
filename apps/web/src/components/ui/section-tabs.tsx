import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The sections of one page (Profit and loss, Balance sheet…). An underlined row, one line tall:
 * when the labels are wider than the screen the row scrolls sideways instead of wrapping.
 */
export function SectionTabs<T extends string>({ label, items, value, onChange }: { label: string; items: { id: T; label: ReactNode }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex select-none gap-0.5 overflow-x-auto border-b border-border">
      {items.map((item) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 pb-2 pt-1.5 text-[13px] font-medium transition-colors",
              active ? "text-text after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent" : "text-muted hover:text-text",
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

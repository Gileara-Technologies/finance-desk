import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SettingsNavItem {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
}

export interface SettingsNavGroup {
  heading?: string;
  items: SettingsNavItem[];
}

export interface SettingsLayoutProps {
  title: string;
  groups: SettingsNavGroup[];
  activeId: string;
  onSelect: (id: string) => void;
  children: ReactNode;
  className?: string;
  /** Allow wider content (e.g. tables and org charts) instead of the default max-w-3xl form column. */
  wide?: boolean;
}

/**
 * Paystack-style nested settings layout:
 * - Desktop (`md+`): 210px sticky left sub-navigation with subtle uppercase group headings
 *   and a calm, focused right content column.
 * - Mobile (`< md`): Collapses into a horizontal scrollable pill strip with zero overflow.
 */
export function SettingsLayout({
  title,
  groups,
  activeId,
  onSelect,
  children,
  className,
  wide = false,
}: SettingsLayoutProps) {
  const flatItems = groups.flatMap((g) => g.items);

  return (
    <div className={cn("flex min-w-0 flex-col gap-6 md:flex-row md:items-start md:gap-8 lg:gap-10", className)}>
      {/* Mobile: horizontal scrollable pill strip */}
      <div
        role="tablist"
        aria-label={title}
        className="flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto border-b border-border/70 pb-3 md:hidden"
      >
        {flatItems.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelect(item.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
                active
                  ? "bg-[var(--cx-accent-tint)]/60 font-medium text-accent"
                  : "text-muted hover:bg-surface-2/70 hover:text-text",
              )}
            >
              {item.icon && (
                <span className="inline-flex shrink-0 items-center [&_svg]:h-3.5 [&_svg]:w-3.5" aria-hidden="true">
                  {item.icon}
                </span>
              )}
              <span>{item.label}</span>
              {item.badge && <span className="inline-flex shrink-0 items-center">{item.badge}</span>}
            </button>
          );
        })}
      </div>

      {/* Desktop: sticky 210px left sub-navigation column */}
      <nav
        aria-label={title}
        className="hidden w-[210px] shrink-0 border-r border-border/70 pr-5 md:sticky md:top-24 md:block"
      >
        <div className="space-y-5">
          {groups.map((group, idx) => (
            <div key={group.heading ?? idx} className="space-y-1">
              {group.heading && (
                <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted/80">
                  {group.heading}
                </p>
              )}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => onSelect(item.id)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
                          active
                            ? "bg-[var(--cx-accent-tint)]/60 font-medium text-accent"
                            : "text-muted hover:bg-surface-2/70 hover:text-text",
                        )}
                      >
                        {item.icon && (
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center [&_svg]:h-3.5 [&_svg]:w-3.5",
                              active ? "text-accent" : "text-muted/80",
                            )}
                            aria-hidden="true"
                          >
                            {item.icon}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">{item.label}</span>
                        {item.badge && <span className="inline-flex shrink-0 items-center">{item.badge}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      {/* Focused right content column */}
      <div className={cn("min-w-0 flex-1", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>
    </div>
  );
}

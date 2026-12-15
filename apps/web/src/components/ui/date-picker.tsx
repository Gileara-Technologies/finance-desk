import * as Popover from "@radix-ui/react-popover";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

export interface DatePickerProps {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  "aria-label"?: string;
  id?: string;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayLocal(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function parseIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function formatDisplayDate(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return "";
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Parses quick date expressions:
 * - `t` / `today` / `tomorrow` / `yesterday`
 * - relative offsets: `+3d`, `-1w`, `+2m`, `-1y`
 * - exact ISO date: `YYYY-MM-DD`
 */
export function parseQuickDate(input: string, baseDate: Date = todayLocal()): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;

  const base = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());

  if (trimmed === "t" || trimmed === "today") {
    return toIsoDate(base);
  }
  if (trimmed === "tomorrow") {
    base.setDate(base.getDate() + 1);
    return toIsoDate(base);
  }
  if (trimmed === "yesterday") {
    base.setDate(base.getDate() - 1);
    return toIsoDate(base);
  }

  const rel = /^([+-])\s*(\d+)\s*([dwmy])$/.exec(trimmed);
  if (rel) {
    const sign = rel[1] === "-" ? -1 : 1;
    const amount = Number(rel[2]) * sign;
    const unit = rel[3];
    if (unit === "d") {
      base.setDate(base.getDate() + amount);
    } else if (unit === "w") {
      base.setDate(base.getDate() + amount * 7);
    } else if (unit === "m") {
      base.setMonth(base.getMonth() + amount);
    } else if (unit === "y") {
      base.setFullYear(base.getFullYear() + amount);
    }
    return toIsoDate(base);
  }

  const parsed = parseIsoDate(trimmed);
  return parsed ? toIsoDate(parsed) : null;
}

interface CalendarCell {
  iso: string;
  day: number;
  inMonth: boolean;
  label: string;
}

function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Monday-first offset: Sun (0) -> 6, Mon (1) -> 0, ..., Sat (6) -> 5
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startOffset);

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const iso = toIsoDate(d);
    cells.push({
      iso,
      day: d.getDate(),
      inMonth: d.getMonth() === monthIndex && d.getFullYear() === year,
      label: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`,
    });
  }
  return cells;
}

export function DatePicker({
  value,
  onChange,
  placeholder = "Select date",
  "aria-label": ariaLabel,
  id,
  disabled = false,
  clearable = false,
  className,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const selectedDate = useMemo(() => parseIsoDate(value), [value]);
  const todayIso = toIsoDate(todayLocal());

  const [viewYear, setViewYear] = useState(() => (selectedDate ?? todayLocal()).getFullYear());
  const [viewMonth, setViewMonth] = useState(() => (selectedDate ?? todayLocal()).getMonth());
  const [quickInput, setQuickInput] = useState("");
  const [quickError, setQuickError] = useState(false);
  const quickInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      const anchor = parseIsoDate(value) ?? todayLocal();
      setViewYear(anchor.getFullYear());
      setViewMonth(anchor.getMonth());
      setQuickInput("");
      setQuickError(false);
    }
  }, [open, value]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const displayValue = useMemo(() => formatDisplayDate(value), [value]);
  const showInlineClear = clearable && Boolean(value) && !disabled;

  function selectIso(iso: string) {
    onChange(iso);
    setOpen(false);
  }

  function shiftMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  function handleQuickKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const parsed = parseQuickDate(quickInput);
      if (parsed) {
        setQuickError(false);
        selectIso(parsed);
      } else {
        setQuickError(true);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <div className={cn("relative inline-flex w-full items-center", className)}>
        <Popover.Trigger asChild>
          <button
            id={id}
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={cn(
              "inline-flex h-8 w-full items-center gap-2 rounded-md border border-border-strong bg-surface px-2.5 text-left text-[13px] transition-colors",
              "dark:bg-surface-2",
              "hover:border-accent/60 focus:border-accent focus:outline-none",
              "disabled:pointer-events-none disabled:opacity-50",
              showInlineClear && "pr-7",
            )}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className={cn("min-w-0 flex-1 truncate tabular-nums", displayValue ? "text-text" : "text-muted")}>
              {displayValue || placeholder}
            </span>
          </button>
        </Popover.Trigger>

        {showInlineClear && (
          <button
            type="button"
            aria-label="Clear date"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-muted transition-colors hover:bg-surface-2 hover:text-text"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            quickInputRef.current?.focus();
          }}
          className="z-[60] w-[264px] rounded-lg border border-border-strong bg-surface p-2.5 text-text shadow-md outline-none"
        >
          {/* Quick date entry */}
          <div className="mb-2">
            <input
              ref={quickInputRef}
              type="text"
              value={quickInput}
              onChange={(e) => {
                setQuickInput(e.target.value);
                if (quickError) setQuickError(false);
              }}
              onKeyDown={handleQuickKeyDown}
              placeholder="today, +3d, -1w, YYYY-MM-DD"
              aria-label="Quick date input"
              aria-invalid={quickError ? "true" : undefined}
              className={cn(
                "h-7 w-full rounded-md border border-border-strong bg-surface-2 px-2 text-xs text-text placeholder:text-muted focus:border-accent focus:outline-none",
                quickError && "border-danger focus:border-danger",
              )}
            />
          </div>

          {/* Month header */}
          <div className="mb-2 flex items-center justify-between gap-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text active:translate-y-[0.5px]"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="select-none text-[13px] font-semibold tracking-[-0.01em] text-text tabular-nums">
              {MONTHS_LONG[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text active:translate-y-[0.5px]"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Weekday headings */}
          <div className="mb-1 grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((wd) => (
              <span key={wd} className="select-none py-0.5 text-[11px] font-medium text-muted">
                {wd}
              </span>
            ))}
          </div>

          {/* Day grid */}
          <div className="grid grid-cols-7 gap-0.5" role="grid" aria-label={`${MONTHS_LONG[viewMonth]} ${viewYear}`}>
            {cells.map((cell) => {
              const isSelected = value === cell.iso;
              const isToday = todayIso === cell.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  aria-label={cell.label}
                  aria-pressed={isSelected}
                  data-iso={cell.iso}
                  onClick={() => selectIso(cell.iso)}
                  className={cn(
                    "inline-flex h-7 w-full items-center justify-center rounded-md text-xs tabular-nums transition-colors active:translate-y-[0.5px]",
                    isSelected
                      ? "bg-primary font-semibold text-white hover:bg-primary-hover"
                      : isToday
                        ? "font-semibold text-accent ring-1 ring-inset ring-accent/50 hover:bg-surface-2"
                        : cell.inMonth
                          ? "text-text hover:bg-surface-2"
                          : "text-muted/50 hover:bg-surface-2 hover:text-text",
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Footer actions */}
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
            <button
              type="button"
              onClick={() => selectIso(todayIso)}
              className="inline-flex h-6 items-center rounded px-2 text-xs font-medium text-accent transition-colors hover:bg-[var(--cx-accent-tint)] active:translate-y-[0.5px]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="inline-flex h-6 items-center rounded px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text active:translate-y-[0.5px]"
            >
              Clear
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

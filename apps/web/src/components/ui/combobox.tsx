import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

export interface ComboboxOption {
  value: string;
  label: string;
  hint?: string;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  "aria-label"?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}

export function Combobox({
  options,
  value,
  onChange,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  "aria-label": ariaLabel,
  id,
  disabled = false,
  className,
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedOption = useMemo(() => options.find((opt) => opt.value === value) ?? null, [options, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      if (opt.label.toLowerCase().includes(q)) return true;
      if (opt.value.toLowerCase().includes(q)) return true;
      if (opt.hint && opt.hint.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [options, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      const selectedIdx = options.findIndex((opt) => opt.value === value);
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
    }
  }, [open, options, value]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(filtered.length > 0 ? 0 : -1);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const container = listRef.current;
    if (!container) return;
    const item = container.children[activeIndex] as HTMLElement | undefined;
    if (item && typeof item.scrollIntoView === "function") {
      item.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  function selectOption(opt: ComboboxOption) {
    onChange(opt.value);
    setOpen(false);
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex(filtered.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectOption(target);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  }

  const activeOptionId = activeIndex >= 0 && filtered[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <Popover.Root open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <Popover.Trigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          className={cn(
            "inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border border-border-strong bg-surface px-2.5 text-left text-[13px] transition-colors",
            "dark:bg-surface-2",
            "hover:border-accent/60 focus:border-accent focus:outline-none",
            "disabled:pointer-events-none disabled:opacity-50",
            className,
          )}
        >
          <span className={cn("min-w-0 flex-1 truncate", selectedOption ? "text-text" : "text-muted")}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            searchRef.current?.focus();
          }}
          className="z-[60] w-[var(--radix-popover-trigger-width)] min-w-[220px] overflow-hidden rounded-lg border border-border-strong bg-surface p-1 text-text shadow-md outline-none"
        >
          <div className="flex items-center gap-1.5 border-b border-border px-2 pb-1.5 pt-1">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              aria-autocomplete="list"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              className="h-6 w-full !border-0 !bg-transparent text-[13px] text-text placeholder:text-muted focus:outline-none"
            />
          </div>

          <div ref={listRef} id={listboxId} role="listbox" className="mt-1 max-h-60 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-xs text-muted">No matching options</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <div
                    key={opt.value}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[13px] transition-colors",
                      isActive ? "bg-surface-2 text-text" : "text-text",
                      isSelected && "font-medium",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate leading-tight">{opt.label}</div>
                      {opt.hint && <div className="truncate text-[11px] font-normal text-muted">{opt.hint}</div>}
                    </div>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />}
                  </div>
                );
              })
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

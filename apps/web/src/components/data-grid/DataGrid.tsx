import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, RotateCcw, X } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useListKeyboardNav } from "@/lib/keyboard";

export type DataGridDensity = "compact" | "comfortable" | "tall";

export interface DataGridColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  width?: number;
  minWidth?: number;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  stickyLeft?: boolean;
  hideable?: boolean;
  className?: string;
}

export interface DataGridProps<T> {
  id: string;
  columns: readonly DataGridColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  onRowOpen?: (row: T) => void;
  rowClassName?: (row: T) => string;
  selectable?: (row: T) => boolean;
  selectedKeys?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  bulkActions?: ReactNode;
  toolbarLeft?: ReactNode;
  enableKeyboardNav?: boolean;
  /** Render edge-to-edge without outer card framing (Architecture 2 default). Set false for embedded dialog tables. */
  flush?: boolean;
  empty?: ReactNode;
  className?: string;
}

interface PersistedGridState {
  density: DataGridDensity;
  widths: Record<string, number>;
  hidden: string[];
}

interface SortState {
  key: string;
  dir: "asc" | "desc";
}

const DENSITIES: readonly { value: DataGridDensity; label: string }[] = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Comfortable" },
  { value: "tall", label: "Tall" },
];

const DENSITY_CELL_CLASSES: Record<DataGridDensity, string> = {
  compact: "py-2.5 px-3 lg:px-2.5 text-[13px] leading-5",
  comfortable: "py-3.5 px-3 lg:px-2.5 text-sm leading-5",
  tall: "py-4 px-4 text-[14px] leading-5",
};

const ALIGN_CLASSES: Record<"left" | "right" | "center", string> = {
  left: "text-left",
  right: "text-right",
  center: "text-center",
};

function storageKey(id: string): string {
  return `centra.grid.${id}`;
}

function isDensity(v: unknown): v is DataGridDensity {
  return v === "compact" || v === "comfortable" || v === "tall";
}

function getStorage(): Storage | null {
  try {
    const store = typeof window !== "undefined" ? window.localStorage : globalThis.localStorage;
    if (store && typeof store.getItem === "function" && typeof store.setItem === "function") {
      return store;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function readPersistedState(id: string): PersistedGridState {
  const fallback: PersistedGridState = { density: "compact", widths: {}, hidden: [] };
  try {
    const raw = getStorage()?.getItem(storageKey(id));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedGridState> | null;
    if (!parsed || typeof parsed !== "object") return fallback;

    const density = isDensity(parsed.density) ? parsed.density : "compact";
    const widths: Record<string, number> = {};
    if (parsed.widths && typeof parsed.widths === "object") {
      for (const [k, v] of Object.entries(parsed.widths)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 40) {
          widths[k] = Math.round(v);
        }
      }
    }
    const hidden = Array.isArray(parsed.hidden) ? parsed.hidden.filter((x): x is string => typeof x === "string") : [];
    return { density, widths, hidden };
  } catch {
    return fallback;
  }
}

function writePersistedState(id: string, state: PersistedGridState): void {
  try {
    getStorage()?.setItem(storageKey(id), JSON.stringify(state));
  } catch {
    /* ignore storage failures in private browsing / quota exceeded */
  }
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(el.closest("button, a, input, select, textarea, label, [role='checkbox'], [role='menuitem']"));
}

function defaultSortValue<T>(row: T, key: string): string | number {
  if (row && typeof row === "object" && key in row) {
    const val = (row as Record<string, unknown>)[key];
    if (typeof val === "number" || typeof val === "string") return val;
  }
  return "";
}

function noop(): void {
  /* intentionally empty */
}

export function DataGrid<T>({
  id,
  columns,
  rows,
  rowKey,
  onRowOpen,
  rowClassName,
  selectable,
  selectedKeys,
  onSelectedChange,
  bulkActions,
  toolbarLeft,
  enableKeyboardNav = true,
  flush = true,
  empty,
  className,
}: DataGridProps<T>) {
  const [persisted, setPersisted] = useState<PersistedGridState>(() => readPersistedState(id));
  const [sort, setSort] = useState<SortState | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const loadedIdRef = useRef<string>(id);

  useEffect(() => {
    if (loadedIdRef.current !== id) {
      loadedIdRef.current = id;
      setPersisted(readPersistedState(id));
    }
  }, [id]);

  const updatePersisted = useCallback(
    (updater: (prev: PersistedGridState) => PersistedGridState) => {
      setPersisted((prev) => {
        const next = updater(prev);
        writePersistedState(id, next);
        return next;
      });
    },
    [id],
  );

  const { density, widths, hidden } = persisted;
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);

  const visibleColumns = useMemo(
    () => columns.filter((col) => col.hideable === false || !hiddenSet.has(col.key)),
    [columns, hiddenSet],
  );

  const hideableColumns = useMemo(() => columns.filter((col) => col.hideable !== false), [columns]);

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key && c.sortable);
    if (!col) return rows;
    const extract = col.sortValue ?? ((row: T) => defaultSortValue(row, col.key));
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = extract(a);
      const bv = extract(b);
      if (typeof av === "number" && typeof bv === "number") {
        if (av === bv) return 0;
        return (av < bv ? -1 : 1) * factor;
      }
      return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" }) * factor;
    });
  }, [rows, columns, sort]);

  const selectionEnabled = Boolean(selectedKeys && onSelectedChange);

  const isRowSelectable = useCallback(
    (row: T) => (selectable ? selectable(row) : true),
    [selectable],
  );

  const selectableKeys = useMemo(() => {
    if (!selectionEnabled) return [];
    return sortedRows.filter(isRowSelectable).map(rowKey);
  }, [selectionEnabled, sortedRows, isRowSelectable, rowKey]);

  const allSelected = useMemo(
    () => Boolean(selectionEnabled && selectableKeys.length > 0 && selectableKeys.every((k) => selectedKeys!.has(k))),
    [selectionEnabled, selectableKeys, selectedKeys],
  );

  const someSelected = useMemo(
    () => Boolean(selectionEnabled && !allSelected && selectableKeys.some((k) => selectedKeys!.has(k))),
    [selectionEnabled, allSelected, selectableKeys, selectedKeys],
  );

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const toggleAll = useCallback(() => {
    if (!selectedKeys || !onSelectedChange) return;
    const next = new Set(selectedKeys);
    if (allSelected) {
      for (const k of selectableKeys) next.delete(k);
    } else {
      for (const k of selectableKeys) next.add(k);
    }
    onSelectedChange(next);
  }, [selectedKeys, onSelectedChange, allSelected, selectableKeys]);

  const toggleRow = useCallback(
    (key: string) => {
      if (!selectedKeys || !onSelectedChange) return;
      const next = new Set(selectedKeys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      onSelectedChange(next);
    },
    [selectedKeys, onSelectedChange],
  );

  const handleSort = useCallback((col: DataGridColumn<T>) => {
    if (!col.sortable) return;
    setSort((prev) => {
      if (!prev || prev.key !== col.key) return { key: col.key, dir: "asc" };
      return { key: col.key, dir: prev.dir === "asc" ? "desc" : "asc" };
    });
  }, []);

  const startResize = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>, col: DataGridColumn<T>) => {
      e.preventDefault();
      e.stopPropagation();
      const th = e.currentTarget.parentElement;
      const startX = e.clientX;
      const startWidth = th ? th.getBoundingClientRect().width : (widths[col.key] ?? col.width ?? 140);
      const minW = col.minWidth ?? 60;

      const onMove = (ev: MouseEvent) => {
        const nextWidth = Math.max(minW, Math.round(startWidth + (ev.clientX - startX)));
        updatePersisted((prev) => ({
          ...prev,
          widths: { ...prev.widths, [col.key]: nextWidth },
        }));
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [widths, updatePersisted],
  );

  const toggleColumnVisibility = useCallback(
    (key: string) => {
      updatePersisted((prev) => {
        const currentlyHidden = prev.hidden.includes(key);
        if (currentlyHidden) {
          return { ...prev, hidden: prev.hidden.filter((k) => k !== key) };
        }
        // Keep at least one column visible at all times.
        const remainingVisible = columns.filter((c) => c.key !== key && (c.hideable === false || !prev.hidden.includes(c.key)));
        if (remainingVisible.length === 0) return prev;
        return { ...prev, hidden: [...prev.hidden, key] };
      });
    },
    [columns, updatePersisted],
  );

  const resetWidths = useCallback(() => {
    updatePersisted((prev) => ({ ...prev, widths: {} }));
  }, [updatePersisted]);

  const showAllColumns = useCallback(() => {
    updatePersisted((prev) => ({ ...prev, hidden: [] }));
  }, [updatePersisted]);

  const kbEnabled = Boolean(onRowOpen) && enableKeyboardNav !== false;
  const kb = useListKeyboardNav({
    items: sortedRows,
    onOpen: onRowOpen ?? noop,
    enabled: kbEnabled,
  });

  const cellDensityClass = DENSITY_CELL_CLASSES[density];
  const hiddenCount = hideableColumns.filter((c) => hiddenSet.has(c.key)).length;
  const showBulkBar = Boolean(selectionEnabled && selectedKeys && selectedKeys.size > 0 && bulkActions);

  return (
    <div
      data-grid-id={id}
      data-density={density}
      className={cn(
        "relative flex flex-col bg-surface",
        flush ? "overflow-hidden rounded-xl border border-border/80" : "overflow-hidden rounded-lg border border-border",
        "[[data-card]_&]:rounded-none [[data-card]_&]:border-0",
        className,
      )}
    >
      {/* Compact header utility bar */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border",
          flush ? "bg-surface px-4 py-2.5" : "bg-surface-2/60 px-3 py-2",
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden max-sm:w-full max-sm:justify-center">{toolbarLeft}</div>

        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-center">
          {/* Density segmented toggle */}
          <div
            role="group"
            aria-label="Row density"
            className="inline-flex items-center rounded-md border border-border bg-bg/70 p-0.5"
          >
            {DENSITIES.map((opt) => {
              const active = density === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updatePersisted((prev) => ({ ...prev, density: opt.value }))}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs font-medium transition-colors active:translate-y-[0.5px]",
                    active
                      ? "bg-surface text-text shadow-2xs ring-1 ring-border"
                      : "text-muted hover:text-text",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Columns visibility popover */}
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-text transition-colors hover:bg-surface-2 active:translate-y-[0.5px]"
              >
                <Columns3 className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                <span>Columns</span>
                {hiddenCount > 0 && (
                  <span className="rounded bg-surface-2 px-1 text-[11px] tabular-nums text-muted">
                    -{hiddenCount}
                  </span>
                )}
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={6}
                className="z-50 w-56 rounded-lg border border-border-strong bg-surface p-2 text-text shadow-lg"
              >
                <div className="mb-1.5 flex items-center justify-between px-1.5 py-0.5">
                  <span className="text-[11px] font-semibold text-muted">
                    Visible columns
                  </span>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={showAllColumns}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      Show all
                    </button>
                  )}
                </div>

                {hideableColumns.length === 0 ? (
                  <p className="px-1.5 py-1.5 text-xs text-muted">All columns are pinned.</p>
                ) : (
                  <div className="max-h-60 space-y-0.5 overflow-y-auto">
                    {hideableColumns.map((col) => {
                      const visible = !hiddenSet.has(col.key);
                      const isLastVisible = visible && visibleColumns.length <= 1;
                      return (
                        <label
                          key={col.key}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface-2",
                            isLastVisible && "cursor-not-allowed opacity-60",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={visible}
                            disabled={isLastVisible}
                            onChange={() => toggleColumnVisibility(col.key)}
                            className="h-3.5 w-3.5 rounded border-border-strong accent-primary"
                          />
                          <span className="min-w-0 flex-1 truncate">{col.header || col.key}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="mt-2 border-t border-border pt-1.5">
                  <button
                    type="button"
                    onClick={resetWidths}
                    className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Reset widths</span>
                  </button>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      {/* Scrollable table body or empty state */}
      {rows.length === 0 ? (
        <div className="px-4 py-12">
          {empty ?? <p className="text-center text-sm text-muted">No records to display.</p>}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left tabular-nums">
            <thead className="sticky top-0 z-[2] bg-surface-2">
              <tr className="border-b border-border">
                {selectionEnabled && (
                  <th
                    scope="col"
                    className="sticky left-0 z-[3] w-10 bg-surface-2 px-3 py-2.5 text-center"
                  >
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="Select all rows"
                      checked={allSelected}
                      disabled={selectableKeys.length === 0}
                      onChange={toggleAll}
                      className="h-3.5 w-3.5 rounded border-border-strong align-middle accent-primary"
                    />
                  </th>
                )}

                {visibleColumns.map((col) => {
                  const align = col.align ?? "left";
                  const isSorted = sort?.key === col.key;
                  const colWidth = widths[col.key] ?? col.width;
                  const ariaSort = col.sortable
                    ? isSorted
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                    : undefined;

                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={ariaSort}
                      style={{
                        width: colWidth ? `${colWidth}px` : undefined,
                        minWidth: col.minWidth ? `${col.minWidth}px` : undefined,
                      }}
                      className={cn(
                        "relative select-none whitespace-nowrap bg-surface-2 px-3 py-2.5 text-xs md:whitespace-normal md:px-2 font-semibold text-muted",
                        ALIGN_CLASSES[align],
                        col.stickyLeft && (selectionEnabled ? "sticky left-10 z-[3]" : "sticky left-0 z-[3]"),
                        col.className,
                      )}
                    >
                      {col.sortable ? (
                        <button
                          type="button"
                          onClick={() => handleSort(col)}
                          className={cn(
                            "inline-flex items-center gap-1 font-semibold text-muted transition-colors hover:text-text",
                            align === "right" && "flex-row-reverse",
                          )}
                        >
                          <span>{col.header}</span>
                          {isSorted ? (
                            sort.dir === "asc" ? (
                              <ArrowUp className="h-3.5 w-3.5 shrink-0 text-text" aria-hidden="true" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5 shrink-0 text-text" aria-hidden="true" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-45" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}

                      {/* Drag-to-resize handle */}
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Resize ${typeof col.header === "string" ? col.header : col.key} column`}
                        onMouseDown={(e) => startResize(e, col)}
                        className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize transition-colors hover:bg-accent/60 active:bg-accent"
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-border">
              {sortedRows.map((row, idx) => {
                const key = rowKey(row);
                const isSelected = Boolean(selectionEnabled && selectedKeys?.has(key));
                const canSelect = isRowSelectable(row);
                const kbProps = kbEnabled ? kb.rowProps(idx) : undefined;

                return (
                  <tr
                    key={key}
                    {...kbProps}
                    data-selected={isSelected ? "true" : undefined}
                    onClick={
                      onRowOpen
                        ? (e) => {
                            if (isInteractiveTarget(e.target)) return;
                            onRowOpen(row);
                          }
                        : undefined
                    }
                    className={cn(
                      "group transition-colors hover:bg-surface-2/70",
                      onRowOpen && "cursor-pointer",
                      isSelected && "bg-[var(--cx-accent-tint)]/50",
                      rowClassName?.(row),
                    )}
                  >
                    {selectionEnabled && (
                      <td
                        className={cn(
                          "sticky left-0 z-[1] w-10 bg-surface text-center group-hover:bg-surface-2/70",
                          cellDensityClass,
                          isSelected && "bg-[var(--cx-accent-tint)]/50",
                        )}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select row ${key}`}
                          checked={isSelected}
                          disabled={!canSelect}
                          onChange={() => toggleRow(key)}
                          className="h-3.5 w-3.5 rounded border-border-strong align-middle accent-primary disabled:opacity-40"
                        />
                      </td>
                    )}

                    {visibleColumns.map((col) => {
                      const align = col.align ?? "left";
                      const colWidth = widths[col.key] ?? col.width;
                      return (
                        <td
                          key={col.key}
                          style={{
                            width: colWidth ? `${colWidth}px` : undefined,
                            minWidth: col.minWidth ? `${col.minWidth}px` : undefined,
                          }}
                          className={cn(
                            "text-text",
                            cellDensityClass,
                            ALIGN_CLASSES[align],
                            align === "right" && "whitespace-nowrap",
                            col.stickyLeft &&
                              cn(
                                "sticky z-[1] bg-surface group-hover:bg-surface-2/70",
                                selectionEnabled ? "left-10" : "left-0",
                                isSelected && "bg-[var(--cx-accent-tint)]/50",
                              ),
                            col.className,
                          )}
                        >
                          {col.render(row)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Sticky/floating bottom bulk action bar */}
      {showBulkBar && (
        <div
          role="region"
          aria-label="Bulk actions"
          className="sticky bottom-3 z-[4] mx-3 my-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-strong bg-surface px-3.5 py-2 shadow-lg"
        >
          <span className="text-xs font-semibold tabular-nums text-text">
            {selectedKeys!.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {bulkActions}
            <button
              type="button"
              onClick={() => onSelectedChange!(new Set())}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text active:translate-y-[0.5px]"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

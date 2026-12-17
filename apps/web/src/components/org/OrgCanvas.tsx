// An open canvas for the organogram, in the manner of Obsidian Canvas: cards joined by curves on a
// dotted board that pans and zooms. The tree is laid out automatically; any card can be dragged,
// and where it was put is remembered on this device.
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, ChevronRight, Ellipsis, Maximize2, Minus, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export interface CanvasNode {
  id: string;
  parentId: string | null;
  title: string;
  subtitle?: string;
  /** A short label above the title: what kind of card it is. */
  tag?: string;
  accent?: string;
  /** What can be done with the card: a small menu in its corner. */
  menu?: { label: string; onSelect: () => void; danger?: boolean }[];
}

const W = 208;
const H = 84;
const GAP_X = 24;
const GAP_Y = 64;
/** More leaves than this under one card are listed downwards, so the chart stays narrow enough to read. */
const STACK_OVER = 2;
const INDENT = 28;

type Point = { x: number; y: number };

/** A tidy top-down tree: each parent centred over its children; a group of leaves stacks downwards. */
export function layoutTree(nodes: CanvasNode[], collapsed: Set<string>) {
  const known = new Set(nodes.map((n) => n.id));
  const kids = new Map<string, CanvasNode[]>();
  const roots: CanvasNode[] = [];
  for (const n of nodes) {
    if (n.parentId && known.has(n.parentId)) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
    else roots.push(n);
  }
  const at = new Map<string, Point>();
  const seen = new Set<string>();
  const stacked = new Set<string>();
  let nextX = 0;
  const place = (n: CanvasNode, depth: number): number => {
    seen.add(n.id);
    const below = collapsed.has(n.id) ? [] : (kids.get(n.id) ?? []).filter((c) => !seen.has(c.id));
    let x: number;
    if (below.length > STACK_OVER && below.every((c) => collapsed.has(c.id) || !kids.get(c.id))) {
      x = nextX;
      below.forEach((c, i) => {
        seen.add(c.id);
        stacked.add(c.id);
        at.set(c.id, { x: x + INDENT, y: (depth + 1) * (H + GAP_Y) + i * (H + 20) });
      });
      nextX += W + INDENT + GAP_X;
    } else if (!below.length) {
      x = nextX;
      nextX += W + GAP_X;
    } else {
      const xs = below.map((c) => place(c, depth + 1));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    at.set(n.id, { x, y: depth * (H + GAP_Y) });
    return x;
  };
  for (const r of roots) place(r, 0);
  return { at, stacked, childCount: new Map([...kids].map(([id, c]) => [id, c.length])) };
}

function readStored(key: string): Record<string, Point> {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") as Record<string, Point>;
  } catch {
    return {};
  }
}

export function OrgCanvas({ nodes, storageKey, empty }: { nodes: CanvasNode[]; storageKey: string; empty?: ReactNode }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<Record<string, Point>>(() => readStored(storageKey));
  const [view, setView] = useState({ x: 40, y: 32, z: 1 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number } | null>(null);
  const fitted = useRef("");

  useEffect(() => setMoved(readStored(storageKey)), [storageKey]);

  const { at, stacked, childCount } = useMemo(() => layoutTree(nodes, collapsed), [nodes, collapsed]);
  const pos = useCallback((id: string) => moved[id] ?? at.get(id)!, [moved, at]);
  const shown = nodes.filter((n) => at.has(n.id));

  /** `least` is the smallest zoom: opening keeps the cards readable, "Fit" shows everything. */
  const fit = useCallback((least = 0.2) => {
    const el = box.current;
    if (!el || !at.size) return;
    const points = [...at.keys()].map(pos);
    const minX = Math.min(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const width = Math.max(...points.map((p) => p.x)) + W - minX;
    const height = Math.max(...points.map((p) => p.y)) + H - minY;
    const z = Math.max(least, Math.min(1, (el.clientWidth - 48) / width, (el.clientHeight - 48) / height));
    // Too wide to show whole: open on the top card.
    const top = shown.find((n) => !n.parentId || !at.has(n.parentId));
    const x = width * z <= el.clientWidth || !top ? (el.clientWidth - width * z) / 2 - minX * z : el.clientWidth / 2 - (pos(top.id).x + W / 2) * z;
    setView({ z, x, y: 24 - minY * z });
  }, [at, pos, shown]);

  // Fit once for each chart, when its cards first arrive.
  useEffect(() => {
    if (shown.length && fitted.current !== storageKey) {
      fitted.current = storageKey;
      fit(0.7);
    }
  }, [shown.length, storageKey, fit]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    const px = cx ?? el.clientWidth / 2;
    const py = cy ?? el.clientHeight / 2;
    setView((v) => {
      const z = Math.max(0.2, Math.min(2, v.z * factor));
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
    });
  }, []);

  // The wheel zooms about the pointer. Attached by hand so the page does not scroll with it.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  const down = (e: ReactPointerEvent, id: string | null) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    // A card's menu is drawn outside the board, but React still passes its pointer events up to the
    // card. Starting a drag there captures the pointer and the menu item never gets its click.
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.stopPropagation();
    const origin = id ? pos(id) : view;
    drag.current = { id, sx: e.clientX, sy: e.clientY, ox: origin.x, oy: origin.y };
    box.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.id) setMoved((m) => ({ ...m, [d.id!]: { x: d.ox + dx / view.z, y: d.oy + dy / view.z } }));
    else setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
  };
  const up = () => {
    if (drag.current?.id) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(moved));
      } catch {
        // Private mode or a full store: the move lasts until the page closes.
      }
    }
    drag.current = null;
  };

  const reset = () => {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Nothing was saved.
    }
    setMoved({});
    fitted.current = "";
  };

  const keys = (e: React.KeyboardEvent) => {
    const step = 60;
    const pan: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (pan[e.key]) {
      e.preventDefault();
      setView((v) => ({ ...v, x: v.x + pan[e.key][0], y: v.y + pan[e.key][1] }));
    } else if (e.key === "+" || e.key === "=") zoomAt(1.2);
    else if (e.key === "-") zoomAt(1 / 1.2);
    else if (e.key === "0") fit();
  };

  if (!nodes.length) return <>{empty}</>;

  return (
    <div className="relative min-h-[480px] flex-1 overflow-hidden rounded-xl border border-border bg-surface-2/40">
      <div
        ref={box}
        tabIndex={0}
        role="application"
        aria-label="Organogram. Arrow keys move, plus and minus zoom, 0 fits everything."
        className="absolute inset-0 cursor-grab touch-none select-none active:cursor-grabbing"
        style={{ backgroundImage: "radial-gradient(var(--color-border-strong, #c5ced8) 1px, transparent 1px)", backgroundSize: `${22 * view.z}px ${22 * view.z}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={(e) => down(e, null)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={keys}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
            {shown.map((n) => {
              if (!n.parentId || !at.has(n.parentId)) return null;
              const a = pos(n.parentId);
              const b = pos(n.id);
              const x1 = a.x + W / 2;
              const y1 = a.y + H;
              const x2 = b.x + W / 2;
              const y2 = b.y;
              const mid = (y1 + y2) / 2;
              const d = stacked.has(n.id)
                ? `M ${a.x + INDENT / 2} ${y1} V ${b.y + H / 2 - 10} Q ${a.x + INDENT / 2} ${b.y + H / 2}, ${a.x + INDENT / 2 + 10} ${b.y + H / 2} H ${b.x}`
                : `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
              return <path key={n.id} d={d} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-border-strong" />;
            })}
          </svg>
          {shown.map((n) => {
            const p = pos(n.id);
            const count = childCount.get(n.id) ?? 0;
            const closed = collapsed.has(n.id);
            return (
              <div
                key={n.id}
                onPointerDown={(e) => down(e, n.id)}
                className="absolute flex flex-col justify-center rounded-xl border border-border bg-surface px-3.5 shadow-sm"
                style={{ left: p.x, top: p.y, width: W, height: H, borderTop: `3px solid ${n.accent ?? "var(--cx-module)"}` }}
              >
                {n.menu && n.menu.length > 0 && (
                  <Menu.Root>
                    <Menu.Trigger asChild>
                      <button type="button" aria-label={`Actions for ${n.title}`} className="absolute right-1.5 top-1.5 rounded p-0.5 text-muted hover:bg-surface-2 hover:text-text">
                        <Ellipsis className="h-4 w-4" aria-hidden />
                      </button>
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Content align="end" sideOffset={4} collisionPadding={8} className="z-50 min-w-44 rounded-lg border border-border-strong bg-surface p-1 shadow-xl">
                        {n.menu.map((m) => (
                          <Menu.Item key={m.label} onSelect={m.onSelect} className={cn("flex cursor-pointer items-center rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-surface-2", m.danger ? "text-danger" : "text-text")}>
                            {m.label}
                          </Menu.Item>
                        ))}
                      </Menu.Content>
                    </Menu.Portal>
                  </Menu.Root>
                )}
                {n.tag && <span className="truncate pr-6 text-[11px] font-medium text-muted">{n.tag}</span>}
                <span className="truncate text-[13px] font-semibold text-text" title={n.title}>
                  {n.title}
                </span>
                {n.subtitle && (
                  <span className="truncate text-xs text-muted" title={n.subtitle}>
                    {n.subtitle}
                  </span>
                )}
                {count > 0 && (
                  <button
                    type="button"
                    className={cn("absolute -bottom-3 left-1/2 flex h-6 -translate-x-1/2 items-center gap-0.5 rounded-full border border-border bg-surface px-1.5 text-[11px] text-muted hover:text-text")}
                    aria-label={`${closed ? "Show" : "Hide"} the ${count} below ${n.title}`}
                    aria-expanded={!closed}
                    onClick={() =>
                      setCollapsed((c) => {
                        const next = new Set(c);
                        if (!next.delete(n.id)) next.add(n.id);
                        return next;
                      })
                    }
                  >
                    {closed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    {count}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="absolute bottom-3 right-3 flex gap-1 rounded-lg border border-border bg-surface p-1 shadow-sm">
        <Button size="sm" variant="ghost" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2)}>
          <Minus className="h-4 w-4" />
        </Button>
        <span className="flex w-11 items-center justify-center text-xs tabular-nums text-muted">{Math.round(view.z * 100)}%</span>
        <Button size="sm" variant="ghost" aria-label="Zoom in" onClick={() => zoomAt(1.2)}>
          <Plus className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" aria-label="Fit everything" title="Fit everything" onClick={() => fit()}>
          <Maximize2 className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" aria-label="Put cards back" title="Put cards back" onClick={reset}>
          <RotateCcw className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * Linear-style J / K (or ArrowDown / ArrowUp) + Enter keyboard navigation for register tables & lists.
 * Automatically pauses when typing in a field or when a modal dialog is open.
 */
export function useListKeyboardNav<T>({
  items,
  onOpen,
  enabled = true,
}: {
  items: readonly T[];
  onOpen: (item: T) => void;
  enabled?: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    if (activeIndex >= items.length) setActiveIndex(items.length - 1);
  }, [items.length, activeIndex]);

  useEffect(() => {
    if (!enabled || items.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e.target)) return;
      if (document.querySelector("[role='dialog']")) return;

      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next = prev < 0 ? 0 : Math.min(items.length - 1, prev + 1);
          requestAnimationFrame(() => {
            document.querySelector(`[data-list-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
          });
          return next;
        });
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next = prev <= 0 ? 0 : prev - 1;
          requestAnimationFrame(() => {
            document.querySelector(`[data-list-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
          });
          return next;
        });
      } else if (e.key === "Enter" && activeIndex >= 0 && items[activeIndex] !== undefined) {
        e.preventDefault();
        onOpen(items[activeIndex]!);
      } else if (e.key === "Escape" && activeIndex >= 0) {
        setActiveIndex(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, items, activeIndex, onOpen]);

  const rowProps = (index: number) => ({
    "data-list-idx": index,
    "data-kb-active": activeIndex === index ? "true" : undefined,
    onMouseEnter: () => setActiveIndex(index),
  });

  return { activeIndex, setActiveIndex, rowProps };
}

// Short notes after an action ("Approved 3 requests", "Downloaded Tracker.csv"), shown for a few
// seconds at the foot of the screen. One <Toaster /> sits in the shell; anything may call toast().
import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "./cn";

type Note = { id: number; text: string; tone: "info" | "warn" };
let notes: Note[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(text: string, tone: Note["tone"] = "info") {
  const id = next++;
  notes = [...notes, { id, text, tone }].slice(-4);
  emit();
  setTimeout(() => dismiss(id), tone === "warn" ? 9000 : 5000);
}

function dismiss(id: number) {
  notes = notes.filter((n) => n.id !== id);
  emit();
}

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => notes,
  );
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {list.map((n) => (
        <div key={n.id} role="status" className={cn("pointer-events-auto flex max-w-lg items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg", n.tone === "warn" ? "border-warn/40 bg-warn-bg text-text" : "border-border bg-surface text-text")}>
          <span className="flex-1">{n.text}</span>
          <button type="button" aria-label="Dismiss" className="text-muted hover:text-text" onClick={() => dismiss(n.id)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

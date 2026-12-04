import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/lib/session";

type Values = Record<string, unknown>;
type View = { name: string; values: Values };

/** Read and write the browser's store, quietly doing nothing in a private window. */
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window */
  }
}

/**
 * Saved filters for a list, the same store as the old pages: chips apply a saved view, "Save this
 * view" keeps the current filters under a name, and the last filters used come back next time.
 * Kept for this person in this browser.
 */
export function SavedViews<V extends Values>({ list, values, apply }: { list: string; values: V; apply: (v: Partial<V>) => void }) {
  const email = String(useMe().data?.email ?? "").toLowerCase();
  const storeKey = `centra.views:${list}:${email}`;
  const lastKey = `centra.lastview:${list}:${email}`;
  const [views, setViews] = useState<View[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const restored = useRef(false);

  // Once the person is known: their views, and the filters they used last.
  useEffect(() => {
    if (!email || restored.current) return;
    restored.current = true;
    setViews(read<View[]>(storeKey, []));
    const last = read<Partial<V> | null>(lastKey, null);
    if (last) apply(last);
  }, [email, storeKey, lastKey, apply]);

  // Remember the filters as they change.
  useEffect(() => {
    if (email && restored.current) write(lastKey, values);
  }, [email, lastKey, values]);

  const keep = (next: View[]) => {
    const list12 = next.slice(0, 12);
    setViews(list12);
    write(storeKey, list12);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Views</span>
      {views.map((v) => (
        <span key={v.name} className="inline-flex items-center rounded-full border border-border bg-surface-2">
          <button type="button" className="px-3 py-0.5 hover:text-accent" onClick={() => apply(v.values as Partial<V>)}>
            {v.name}
          </button>
          <button type="button" aria-label={`Remove the view ${v.name}`} className="pr-2 text-muted hover:text-danger" onClick={() => keep(views.filter((x) => x.name !== v.name))}>
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      {naming ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim().slice(0, 30);
            if (!n) return;
            keep([...views.filter((x) => x.name !== n), { name: n, values }]);
            setName("");
            setNaming(false);
          }}
        >
          <Input aria-label="Name for this view" placeholder="e.g. Waiting over a week" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-48" autoFocus />
          <Button type="submit" size="sm">
            Save view
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <button type="button" className="text-accent hover:underline" onClick={() => setNaming(true)}>
          Save this view
        </button>
      )}
    </div>
  );
}

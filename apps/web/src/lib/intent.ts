// "Open the form when you get there": a quick action names a page and the page opens its new-item
// form once it is ready. Held in memory, so a reload never reopens a form.
import { useEffect, useRef } from "react";

let pending = "";

export function askToCreate(path: string) {
  pending = path;
}

/** On the page at `path`: run `open` once when a quick action asked for it and the page is ready. */
export function useCreateIntent(path: string, ready: boolean, open: () => unknown) {
  const run = useRef(open);
  run.current = open;
  useEffect(() => {
    if (ready && pending === path) {
      pending = "";
      void run.current();
    }
  }, [path, ready]);
}

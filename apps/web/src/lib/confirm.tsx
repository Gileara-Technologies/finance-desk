// Asks "are you sure?" inside the app instead of with the browser's own pop-up, which looks foreign,
// cannot be styled for a phone and is blocked in some desktop shells. One <ConfirmHost /> sits in the
// shell; anything may await askConfirm(). Escape, the close button or "Keep" answer false.
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

type Ask = { message: string; title: string; confirmLabel: string; cancelLabel: string; danger: boolean; resolve: (ok: boolean) => void };
let current: Ask | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function askConfirm(
  message: string,
  opts: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => {
    current = {
      message,
      title: opts.title ?? "Are you sure?",
      confirmLabel: opts.confirmLabel ?? "Continue",
      cancelLabel: opts.cancelLabel ?? "Cancel",
      danger: opts.danger ?? false,
      resolve,
    };
    emit();
  });
}

function answer(ok: boolean) {
  const ask = current;
  current = null;
  emit();
  ask?.resolve(ok);
}

export function ConfirmHost() {
  const ask = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return (
    <Dialog
      open={!!ask}
      onOpenChange={(open) => !open && answer(false)}
      title={ask?.title ?? "Are you sure?"}
      description={ask?.message}
      size="sm"
      footer={
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="secondary" onClick={() => answer(false)}>
            {ask?.cancelLabel ?? "Cancel"}
          </Button>
          <Button type="button" variant={ask?.danger ? "danger" : "primary"} onClick={() => answer(true)}>
            {ask?.confirmLabel ?? "Continue"}
          </Button>
        </div>
      }
    >
      <p className="sr-only">{ask?.message}</p>
    </Dialog>
  );
}

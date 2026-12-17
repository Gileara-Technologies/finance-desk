import * as D from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { SignInForm } from "@/components/SignInForm";
import { Button } from "@/components/ui/button";
import { api, ApiError, isSigningOut, UNAUTHORISED_EVENT } from "@/lib/api";
import { useMe } from "@/lib/session";

/**
 * When the session ends, sign in again where you are. The page stays underneath with whatever
 * was typed into it; after signing in, what failed to load is fetched again.
 */
export function SessionExpired() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [ended, setEnded] = useState<string | null>(null);
  const checking = useRef(false);
  const email = me?.email;

  useEffect(() => {
    if (!email) return;
    const onRefused = () => {
      if (checking.current || isSigningOut()) return;
      checking.current = true;
      // One refused call is not proof: ask who is signed in before interrupting anyone.
      void api("GET /api/me")
        .catch((error) => {
          if (error instanceof ApiError && error.status === 401 && !isSigningOut()) setEnded(email);
        })
        .finally(() => {
          checking.current = false;
        });
    };
    window.addEventListener(UNAUTHORISED_EVENT, onRefused);
    return () => window.removeEventListener(UNAUTHORISED_EVENT, onRefused);
  }, [email]);

  const signedIn = async () => {
    const now = await api("GET /api/me");
    // A passkey can belong to someone else: start clean, so nothing of the first person shows.
    if (now.email !== ended) return window.location.reload();
    setEnded(null);
    await qc.invalidateQueries();
  };

  const keep = (e: Event) => e.preventDefault();

  return (
    <D.Root open={Boolean(ended)}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[60] bg-black/70" />
        <D.Content
          onEscapeKeyDown={keep}
          onInteractOutside={keep}
          className="fixed left-1/2 top-1/2 z-[60] max-h-[92vh] w-[calc(100vw-2rem)] max-w-[420px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border-strong bg-surface p-6 shadow-2xl focus:outline-none"
        >
          <D.Title className="text-lg font-semibold text-text">Your session ended</D.Title>
          <D.Description className="mt-1 text-sm text-muted">Sign in again to carry on. This page stays as you left it.</D.Description>
          {ended && <SignInForm lockedEmail={ended} onDone={signedIn} />}
          {/* Leaving throws away what is on the page, so it is a full load of the sign-in page. */}
          <Button type="button" variant="ghost" className="mt-2 w-full" onClick={() => window.location.reload()}>
            Sign in as someone else
          </Button>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

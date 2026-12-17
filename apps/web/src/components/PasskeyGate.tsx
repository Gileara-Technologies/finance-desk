import { startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import * as D from "@radix-ui/react-dialog";
import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError, auth, PASSKEY_EVENT } from "@/lib/api";

type Owed = "enroll" | "signin";

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone or iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  return "This device";
}

function explain(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) {
    if (err.name === "NotAllowedError") return "The passkey was cancelled or timed out. Try again.";
    if (err.name === "InvalidStateError") return "This device already has a passkey for you. Sign out and sign in with it.";
    return err.message;
  }
  return "The passkey did not work.";
}

/**
 * Some roles (Admin, Finance, HR, Procurement) must sign in with a passkey. Someone signed in another
 * way sees this over the page: add a passkey, or, with one already, sign in again using it.
 * When the very first request of the app is refused for this, the shell never mounts, so the page
 * shows the gate directly with `initial` (routes/_app.tsx).
 */
export function PasskeyGate({ initial = null }: { initial?: Owed | null }) {
  const [owed, setOwed] = useState<Owed | null>(initial);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const on = (e: Event) => setOwed((e as CustomEvent<Owed>).detail);
    window.addEventListener(PASSKEY_EVENT, on);
    return () => window.removeEventListener(PASSKEY_EVENT, on);
  }, []);

  const supported = typeof window !== "undefined" && window.isSecureContext && browserSupportsWebAuthn();

  const add = async () => {
    setBusy(true);
    setStatus("Follow your device's prompt…");
    try {
      const { options, challengeId } = await api("POST /api/me/passkeys/options", { unit: "" });
      const response = await startRegistration({ optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"] });
      await api("POST /api/me/passkeys", { body: { challengeId, response: response as unknown as Record<string, unknown>, name: deviceName() }, unit: "" });
      // The session is still a code sign-in, so sign out and use the new passkey to come back in.
      setStatus("Passkey added. Signing you out so you can sign in with it…");
      await auth.signOut();
      window.location.reload();
    } catch (err) {
      setStatus(explain(err));
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await auth.signOut();
    } finally {
      window.location.reload();
    }
  };

  return (
    <D.Root open={owed !== null}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[70] bg-black/75" />
        <D.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[70] max-h-[92vh] w-[calc(100vw-2rem)] max-w-[440px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border-strong bg-surface p-6 shadow-2xl focus:outline-none"
        >
          <div className="flex items-center gap-2 text-text">
            <KeyRound className="h-5 w-5 text-accent" aria-hidden />
            <D.Title className="text-lg font-semibold">{owed === "signin" ? "Sign in with your passkey" : "Add a passkey to carry on"}</D.Title>
          </div>
          <D.Description className="mt-2 text-sm text-muted">
            {owed === "signin"
              ? "Your role gives you access to money, pay or people's records, so it needs the stronger sign-in. You have a passkey; sign out and use Sign in with a passkey."
              : "Your role gives you access to money, pay or people's records, so it needs a passkey: your device's fingerprint, face or PIN. Add one now. You then sign in with it from now on."}
          </D.Description>
          {owed === "enroll" && !supported && <p className="mt-3 text-sm text-danger">This browser cannot make a passkey here. Open Centra in Chrome, Edge, Safari or the desktop app over a secure address, or ask an admin.</p>}
          {status && (
            <p role="status" className="mt-3 text-sm text-text">
              {status}
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={signOut} disabled={busy}>
              Sign out
            </Button>
            {owed === "enroll" && (
              <Button type="button" onClick={add} disabled={busy || !supported}>
                {busy ? "Working…" : "Add a passkey"}
              </Button>
            )}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

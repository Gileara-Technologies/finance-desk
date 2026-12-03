import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, auth } from "@/lib/api";
import { desktop } from "@/lib/platform";

export const Route = createFileRoute("/signin")({
  validateSearch: z.object({ next: z.string().optional() }),
  component: SignIn,
});

type Step = { kind: "email" } | { kind: "code"; email: string; to: string } | { kind: "app"; email: string; code: string };

/** Sign in with an emailed code (then an authenticator app if the person has one), or a passkey. */
function SignIn() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>({ kind: "email" });
  const [value, setValue] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    // Only come back to a page inside the new app.
    const back = next && next.startsWith("/") && !next.startsWith("//") ? next.replace(/^\/next/, "") || "/" : "/";
    navigate({ to: back });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(step.kind === "email" ? "Sending…" : "Checking…");
    try {
      if (step.kind === "email") {
        const sent = await auth.requestCode(value.trim());
        setStep({ kind: "code", email: value.trim(), to: sent.to || value.trim() });
        setValue("");
        setStatus("");
      } else if (step.kind === "code") {
        await auth.verify({ email: step.email, code: value.replace(/\s+/g, "") });
        await done();
      } else {
        await auth.verify({ email: step.email, code: step.code, totp: value.replace(/\s+/g, "") });
        await done();
      }
    } catch (error) {
      if (step.kind === "code" && error instanceof ApiError && error.data.needTotp) {
        setStep({ kind: "app", email: step.email, code: value.replace(/\s+/g, "") });
        setValue("");
        setStatus("");
      } else {
        setStatus(error instanceof Error ? error.message : String(error));
        if (step.kind === "app") setStep({ kind: "email" });
      }
    } finally {
      setBusy(false);
    }
  };

  const passkey = async () => {
    setBusy(true);
    setStatus("Waiting for your passkey…");
    try {
      const { options, challengeId } = await auth.passkeyOptions();
      const response = await startAuthentication({ optionsJSON: options as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
      await auth.passkeyVerify(challengeId, response);
      await done();
    } catch (error) {
      setStatus(error instanceof Error && error.name === "NotAllowedError" ? "The passkey was not used. Try again, or sign in with a code." : error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const lead =
    step.kind === "email" ? "Sign in with your work email. We'll send you a code." : step.kind === "code" ? `We sent a code to ${step.to}. Type it here.` : "Now type the 6-digit code from your authenticator app for Centra.";

  return (
    <div className="flex min-h-full items-center justify-center bg-side p-4">
      <div className="w-full max-w-sm rounded-xl bg-surface p-8 shadow-lg">
        <img src="/brand/centra-logo.svg" alt="Centra" className="mx-auto h-14 dark:hidden" />
        <img src="/brand/centra-logo-white.svg" alt="Centra" className="mx-auto hidden h-14 dark:block" />
        <p className="mt-6 text-sm text-muted">{lead}</p>
        <form onSubmit={submit} className="mt-4">
          <Label htmlFor="signin-value">{step.kind === "email" ? "Email" : "Code"}</Label>
          <Input
            id="signin-value"
            autoFocus
            required
            type={step.kind === "email" ? "email" : "text"}
            inputMode={step.kind === "email" ? "email" : "numeric"}
            autoComplete={step.kind === "email" ? "email" : "one-time-code"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" className="mt-4 w-full" disabled={busy}>
            {step.kind === "email" ? "Send me a code" : "Sign in"}
          </Button>
        </form>
        {step.kind === "email" && !desktop && browserSupportsWebAuthn() && (
          <Button variant="secondary" className="mt-3 w-full" onClick={passkey} disabled={busy}>
            <KeyRound className="h-4 w-4" />
            Sign in with a passkey
          </Button>
        )}
        {step.kind !== "email" && (
          <button className="mt-3 w-full text-center text-sm text-accent hover:underline" onClick={() => (setStep({ kind: "email" }), setValue(""), setStatus(""))}>
            Use a different email
          </button>
        )}
        <p role="status" aria-live="polite" className="mt-4 min-h-5 text-sm text-danger">
          {status}
        </p>
      </div>
    </div>
  );
}

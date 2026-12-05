import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, auth } from "@/lib/api";
import { cn } from "@/lib/cn";
import { desktop } from "@/lib/platform";

export const Route = createFileRoute("/signin")({
  validateSearch: z.object({ next: z.string().optional() }),
  component: SignIn,
});

type Step = { kind: "email" } | { kind: "code"; email: string; to: string } | { kind: "app"; email: string; code: string };

const HERO_POINTS = [
  "Finance, HR and Procurement in one place",
  "Entered once, used everywhere: every step signed",
  "For each company in the AFH group",
];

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

  const onEmailStep = step.kind === "email";
  const lead =
    step.kind === "email"
      ? "Enter your approved email. We will send you a 6-digit code."
      : step.kind === "code"
        ? `We sent a code to ${step.to}. It works once and expires in 10 minutes.`
        : "Now type the 6-digit code from your authenticator app for Centra.";

  return (
    <section className="grid h-full w-full grid-cols-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-bg md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]" aria-labelledby="signin-title">
      {/* Branded hero panel (ported from legacy hub.html / theme.css) */}
      <div
        aria-hidden="true"
        className="relative hidden place-items-center overflow-hidden p-12 text-white md:grid"
        style={{
          background:
            "radial-gradient(900px 600px at 20% 10%, #1c5b86 0%, transparent 60%), radial-gradient(700px 500px at 90% 90%, #13807f 0%, transparent 60%), linear-gradient(160deg, #0b2440 0%, #0c1d31 100%)",
        }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: "repeating-linear-gradient(120deg, rgba(255, 255, 255, .025) 0 2px, transparent 2px 22px)",
          }}
        />
        <div className="relative z-10 max-w-[420px]">
          <img src="/brand/centra-mark.svg" alt="" className="h-[120px] w-[120px] drop-shadow-[0_12px_30px_rgba(0,0,0,0.35)]" />
          <p className="mt-[18px] text-[34px] font-bold tracking-[0.16em]">CENTRA</p>
          <p className="mb-[26px] mt-0.5 text-[13px] uppercase tracking-[0.3em] text-[#9ecbe0]">Finance · HR · Procurement</p>
          <ul className="grid list-none gap-3 p-0">
            {HERO_POINTS.map((point) => (
              <li key={point} className="relative pl-7 text-[15px] leading-[1.45] text-[#d9e6f2]">
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1 h-4 w-4 rounded-full"
                  style={{
                    background: "rgba(39, 224, 216, 0.18)",
                    boxShadow: "inset 0 0 0 2px #27e0d8",
                  }}
                />
                {point}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Sign-in card side */}
      <div className="grid place-items-center px-5 py-8">
        <div className="w-full max-w-[420px] rounded-2xl border border-border bg-surface px-8 pb-7 pt-8 shadow-lg">
          <div className="mb-3 md:hidden">
            <img src="/brand/centra-logo.svg" alt="Centra" className="h-14 dark:hidden" />
            <img src="/brand/centra-logo-white.svg" alt="Centra" className="hidden h-14 dark:block" />
          </div>

          <ol className="mb-[18px] flex list-none items-center gap-3 p-0" aria-label="Signing in">
            <li className={cn("flex items-center gap-2 text-[12.5px] font-semibold", onEmailStep ? "text-text" : "text-muted")}>
              <span
                className={cn(
                  "grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] text-[11px]",
                  onEmailStep ? "border-accent bg-accent text-white" : "border-accent text-accent",
                )}
              >
                {onEmailStep ? "1" : "✓"}
              </span>
              Your email
            </li>
            <li className={cn("flex items-center gap-2 text-[12.5px] font-semibold", !onEmailStep ? "text-text" : "text-muted")}>
              <span
                className={cn(
                  "grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] text-[11px]",
                  !onEmailStep ? "border-accent bg-accent text-white" : "border-border-strong",
                )}
              >
                2
              </span>
              The code
            </li>
          </ol>

          <h1 id="signin-title" className="text-2xl font-semibold tracking-[-0.01em] text-text">
            Sign in to Centra
          </h1>
          <p className="mt-1.5 text-sm text-muted">{lead}</p>

          <form onSubmit={submit} className="mt-5 grid gap-3">
            <div>
              <Label htmlFor="signin-value">
                {step.kind === "email" ? "Work email" : step.kind === "code" ? "The 6-digit code from the email" : "Authenticator app code"}
              </Label>
              <Input
                id="signin-value"
                autoFocus
                required
                type={step.kind === "email" ? "email" : "text"}
                inputMode={step.kind === "email" ? "email" : "numeric"}
                autoComplete={step.kind === "email" ? "email" : "one-time-code"}
                maxLength={step.kind === "email" ? undefined : 7}
                placeholder={step.kind === "email" ? "name@company.com" : "000000"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className={cn(
                  "min-h-[46px] text-base",
                  step.kind !== "email" && "pl-[0.45em] text-center font-mono text-[26px] font-semibold leading-none tracking-[0.45em]",
                )}
              />
            </div>

            <Button type="submit" className="min-h-[46px] w-full text-[15px]" disabled={busy}>
              {step.kind === "email" ? "Send me a code" : "Sign in"}
            </Button>
          </form>

          {step.kind === "email" && !desktop && browserSupportsWebAuthn() && (
            <Button variant="secondary" className="mt-3 min-h-[42px] w-full" onClick={passkey} disabled={busy}>
              <KeyRound className="h-4 w-4" />
              Sign in with a passkey
            </Button>
          )}

          {step.kind !== "email" && (
            <Button
              type="button"
              variant="secondary"
              className="mt-3 min-h-[42px] w-full"
              onClick={() => (setStep({ kind: "email" }), setValue(""), setStatus(""))}
            >
              Use a different email
            </Button>
          )}

          {status && (
            <p role="status" aria-live="polite" className="mt-4 text-sm text-danger">
              {status}
            </p>
          )}

          <p className="mt-4 text-xs text-muted">
            Only approved addresses can sign in. Ask your admin if yours is not on the list.
          </p>
        </div>
      </div>
    </section>
  );
}

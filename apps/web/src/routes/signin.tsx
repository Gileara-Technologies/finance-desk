import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { KeyRound, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { z } from "zod";
import { StandaloneWindowBar } from "@/components/shell/WindowControls";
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
type BusyAction = "submit" | "passkey" | null;

const OTP_LENGTH = 6;
const EMPTY_DIGITS = () => Array.from({ length: OTP_LENGTH }, () => "");

const HERO_POINTS = [
  "Finance, HR, Procurement and Inventory in one place",
  "Entered once, used everywhere: every step signed",
  "One account across your company and group",
];

/** Sign in with an emailed code (then an authenticator app if the person has one), or a passkey. */
function SignIn() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>({ kind: "email" });
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState<string[]>(EMPTY_DIGITS);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<BusyAction>(null);
  const [focusTick, setFocusTick] = useState(0);

  const submittingRef = useRef(false);
  const pendingFocusRef = useRef(false);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (step.kind !== "email" && !busy && pendingFocusRef.current) {
      pendingFocusRef.current = false;
      otpRefs.current[0]?.focus();
    }
  }, [step.kind, busy, focusTick]);

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    // Only come back to a page inside the new app.
    const back = next && next.startsWith("/") && !next.startsWith("//") ? next.replace(/^\/next/, "") || "/" : "/";
    navigate({ to: back });
  };

  const submitEmail = async () => {
    if (submittingRef.current) return;
    const trimmed = email.trim();
    if (!trimmed) return;
    submittingRef.current = true;
    setBusy("submit");
    setError("");
    try {
      const sent = await auth.requestCode(trimmed);
      pendingFocusRef.current = true;
      setDigits(EMPTY_DIGITS());
      setStep({ kind: "code", email: trimmed, to: sent.to || trimmed });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      submittingRef.current = false;
      setBusy(null);
    }
  };

  const submitCode = async (rawCode: string) => {
    if (submittingRef.current || step.kind === "email") return;
    const clean = rawCode.replace(/\D/g, "");
    if (clean.length !== OTP_LENGTH) return;
    submittingRef.current = true;
    setBusy("submit");
    setError("");
    try {
      if (step.kind === "code") {
        await auth.verify({ email: step.email, code: clean });
        await done();
      } else {
        await auth.verify({ email: step.email, code: step.code, totp: clean });
        await done();
      }
    } catch (err) {
      if (step.kind === "code" && err instanceof ApiError && err.data.needTotp) {
        pendingFocusRef.current = true;
        setDigits(EMPTY_DIGITS());
        setStep({ kind: "app", email: step.email, code: clean });
      } else {
        setError(err instanceof Error ? err.message : String(err));
        setDigits(EMPTY_DIGITS());
        if (step.kind === "app") {
          setStep({ kind: "email" });
        } else {
          pendingFocusRef.current = true;
          setFocusTick((n) => n + 1);
        }
      }
    } finally {
      submittingRef.current = false;
      setBusy(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind === "email") {
      void submitEmail();
    } else {
      void submitCode(digits.join(""));
    }
  };

  const applyOtpDigits = (nextDigits: string[], nextFocusIndex: number) => {
    setDigits(nextDigits);
    if (error) setError("");
    if (nextDigits.every((d) => d.length === 1)) {
      void submitCode(nextDigits.join(""));
    } else {
      otpRefs.current[Math.min(Math.max(nextFocusIndex, 0), OTP_LENGTH - 1)]?.focus();
    }
  };

  const handleOtpChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = [...digits];
      next[index] = "";
      setDigits(next);
      return;
    }
    if (cleaned.length === 1) {
      const next = [...digits];
      next[index] = cleaned;
      applyOtpDigits(next, Math.min(index + 1, OTP_LENGTH - 1));
      return;
    }
    if (cleaned.length === 2 && digits[index]) {
      const nextDigit = cleaned[0] === digits[index] ? cleaned[1]! : cleaned[0]!;
      const next = [...digits];
      next[index] = nextDigit;
      applyOtpDigits(next, Math.min(index + 1, OTP_LENGTH - 1));
      return;
    }
    const start = cleaned.length >= OTP_LENGTH ? 0 : index;
    const next = [...digits];
    for (let offset = 0; offset < cleaned.length && start + offset < OTP_LENGTH; offset++) {
      next[start + offset] = cleaned[offset]!;
    }
    applyOtpDigits(next, Math.min(start + cleaned.length, OTP_LENGTH - 1));
  };

  const handleOtpKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const next = [...digits];
      if (next[index]) {
        next[index] = "";
        setDigits(next);
      } else if (index > 0) {
        next[index - 1] = "";
        setDigits(next);
        otpRefs.current[index - 1]?.focus();
      }
      return;
    }
    if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      e.preventDefault();
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    const start = pasted.length >= OTP_LENGTH ? 0 : index;
    const next = [...digits];
    for (let offset = 0; offset < pasted.length && start + offset < OTP_LENGTH; offset++) {
      next[start + offset] = pasted[offset]!;
    }
    applyOtpDigits(next, Math.min(start + pasted.length, OTP_LENGTH - 1));
  };

  const passkey = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy("passkey");
    setError("");
    try {
      const { options, challengeId } = await auth.passkeyOptions();
      const response = await startAuthentication({ optionsJSON: options as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
      await auth.passkeyVerify(challengeId, response);
      await done();
    } catch (err) {
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "The passkey was not used. Try again, or sign in with a code."
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      submittingRef.current = false;
      setBusy(null);
    }
  };

  const onEmailStep = step.kind === "email";
  const otpCode = digits.join("");
  const lead =
    step.kind === "email"
      ? "Enter your work email address to receive a 6-digit sign-in code."
      : step.kind === "code"
        ? `We sent a 6-digit code to ${step.to}. It works once and expires in 10 minutes.`
        : "Enter the 6-digit code from your authenticator app for Centra.";

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-bg">
      <StandaloneWindowBar />
      <section className="grid min-h-0 flex-1 w-full grid-cols-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-bg md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]" aria-labelledby="signin-title">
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
          <p className="mb-[26px] mt-0.5 text-[13px] uppercase tracking-[0.3em] text-[#9ecbe0]">Finance · HR · Procurement · Inventory</p>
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
      <div className="grid place-items-center px-4 py-8 sm:px-5">
        <div className="w-full max-w-[420px] rounded-2xl border border-border bg-surface px-6 pb-7 pt-8 shadow-lg sm:px-8">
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
            {step.kind === "email" ? (
              <div>
                <Label htmlFor="signin-email">Work email</Label>
                <Input
                  id="signin-email"
                  autoFocus
                  required
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  disabled={Boolean(busy)}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError("");
                  }}
                  className="min-h-[46px] border-[1.5px] text-base focus:border-accent focus:outline-none focus-visible:outline-none focus:ring-0 focus:shadow-none"
                />
              </div>
            ) : (
              <div>
                <Label id="signin-code-label" htmlFor="signin-otp-0">
                  {step.kind === "code" ? "6-digit code from your email" : "Authenticator app code"}
                </Label>
                <div role="group" aria-labelledby="signin-code-label" className="grid grid-cols-6 gap-2 sm:gap-2.5">
                  {digits.map((digit, index) => (
                    <input
                      key={index}
                      id={index === 0 ? "signin-otp-0" : undefined}
                      ref={(el) => {
                        otpRefs.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete={index === 0 ? "one-time-code" : "off"}
                      maxLength={OTP_LENGTH}
                      aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
                      aria-invalid={error ? true : undefined}
                      disabled={Boolean(busy)}
                      value={digit}
                      onChange={(e) => handleOtpChange(index, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(index, e)}
                      onPaste={(e) => handleOtpPaste(index, e)}
                      onFocus={(e) => e.currentTarget.select()}
                      className={cn(
                        "h-12 w-full min-w-0 rounded-lg border-[1.5px] bg-surface text-center font-mono text-xl font-semibold text-text transition-colors sm:h-14 sm:text-2xl",
                        "focus:border-accent focus:outline-none focus-visible:outline-none focus:ring-0 focus:shadow-none",
                        "disabled:cursor-not-allowed disabled:opacity-60",
                        error ? "border-danger" : digit ? "border-accent/70" : "border-border-strong",
                      )}
                    />
                  ))}
                </div>
              </div>
            )}

            <Button
              type="submit"
              className="min-h-[46px] w-full text-[15px]"
              disabled={Boolean(busy) || (!onEmailStep && otpCode.length < OTP_LENGTH)}
              aria-busy={busy === "submit"}
            >
              {busy === "submit" ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span className="sr-only">{onEmailStep ? "Sending sign-in code" : "Verifying code"}</span>
                </>
              ) : onEmailStep ? (
                "Send me a code"
              ) : (
                "Sign in"
              )}
            </Button>
          </form>

          {step.kind === "email" && !desktop && browserSupportsWebAuthn() && (
            <Button
              variant="secondary"
              className="mt-3 min-h-[42px] w-full"
              onClick={passkey}
              disabled={Boolean(busy)}
              aria-busy={busy === "passkey"}
            >
              {busy === "passkey" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span className="sr-only">Waiting for your passkey</span>
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  Sign in with a passkey
                </>
              )}
            </Button>
          )}

          {step.kind !== "email" && (
            <Button
              type="button"
              variant="secondary"
              className="mt-3 min-h-[42px] w-full"
              disabled={Boolean(busy)}
              onClick={() => {
                setStep({ kind: "email" });
                setDigits(EMPTY_DIGITS());
                setError("");
              }}
            >
              Use a different email
            </Button>
          )}

          {error && (
            <p role="alert" aria-live="polite" className="mt-4 text-sm text-danger">
              {error}
            </p>
          )}

          <p className="mt-4 text-xs text-muted">
            Use your company work email across any group entity. Contact your administrator if you need access.
          </p>
        </div>
      </div>
    </section>
    </div>
  );
}

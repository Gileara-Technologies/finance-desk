import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { KeyRound, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, auth } from "@/lib/api";
import { cn } from "@/lib/cn";
import { desktop } from "@/lib/platform";

type Step = { kind: "email" } | { kind: "method"; email: string } | { kind: "code"; email: string; to: string } | { kind: "app"; email: string } | { kind: "both"; email: string; code: string };
type BusyAction = "submit" | "passkey" | null;

const OTP_LENGTH = 6;
const EMPTY_DIGITS = () => Array.from({ length: OTP_LENGTH }, () => "");

/**
 * The ways in: an emailed code or an authenticator app code (the person chooses), or a passkey.
 * Used by the sign-in page, and with `lockedEmail` by the dialog shown when a session ends.
 */
export function SignInForm({ lockedEmail, onDone, onStep }: { lockedEmail?: string; onDone: () => unknown; onStep?: (onEmailStep: boolean) => void }) {
  const [step, setStep] = useState<Step>(lockedEmail ? { kind: "method", email: lockedEmail } : { kind: "email" });
  const [email, setEmail] = useState(lockedEmail ?? "");
  const [digits, setDigits] = useState<string[]>(EMPTY_DIGITS);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<BusyAction>(null);
  const [focusTick, setFocusTick] = useState(0);

  const submittingRef = useRef(false);
  const pendingFocusRef = useRef(false);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if ((step.kind === "code" || step.kind === "app" || step.kind === "both") && !busy && pendingFocusRef.current) {
      pendingFocusRef.current = false;
      otpRefs.current[0]?.focus();
    }
  }, [step.kind, busy, focusTick]);

  const chooseMethod = () => {
    const trimmed = email.trim();
    if (!trimmed) return;
    setError("");
    setStep({ kind: "method", email: trimmed });
  };

  const sendCode = async () => {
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

  const useApp = () => {
    const trimmed = email.trim();
    pendingFocusRef.current = true;
    setDigits(EMPTY_DIGITS());
    setError("");
    setStep({ kind: "app", email: trimmed });
  };

  const submitCode = async (rawCode: string) => {
    if (submittingRef.current || (step.kind !== "code" && step.kind !== "app" && step.kind !== "both")) return;
    const clean = rawCode.replace(/\D/g, "");
    if (clean.length !== OTP_LENGTH) return;
    submittingRef.current = true;
    setBusy("submit");
    setError("");
    try {
      const body = { email: step.email, code: clean };
      if (step.kind === "code") await auth.verify(body);
      else if (step.kind === "app") await auth.totp(body);
      else await auth.verify({ email: step.email, code: step.code, totp: clean });
      await onDone();
    } catch (err) {
      // An account that asks for both: the emailed code was right, now the app's.
      if (step.kind === "code" && err instanceof ApiError && err.data.needTotp) setStep({ kind: "both", email: step.email, code: clean });
      else setError(err instanceof Error ? err.message : String(err));
      setDigits(EMPTY_DIGITS());
      pendingFocusRef.current = true;
      setFocusTick((n) => n + 1);
    } finally {
      submittingRef.current = false;
      setBusy(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind === "email") chooseMethod();
    else if (step.kind === "method") void sendCode();
    else void submitCode(digits.join(""));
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
      await onDone();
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
  useEffect(() => onStep?.(onEmailStep), [onEmailStep, onStep]);
  const otpCode = digits.join("");
  const onCodeStep = step.kind === "code" || step.kind === "app" || step.kind === "both";
  const lead =
    step.kind === "email"
      ? "Enter your work email address."
      : step.kind === "method"
        ? `Choose how to sign in as ${step.email}. With a passkey set, use it.`
        : step.kind === "code"
        ? `We sent a 6-digit code to ${step.to}. It works once and expires in 10 minutes.`
        : "Enter the 6-digit code from your authenticator app for Centra.";

  const passkeyAvailable = (step.kind === "email" || step.kind === "method") && !desktop && browserSupportsWebAuthn();
  // Once a passkey is set it is the only way in for some roles, so on the choice step it comes first.
  const showPasskeyFirst = passkeyAvailable && step.kind === "method";
  const passkeyButton = (variant: "primary" | "secondary") => (
    <Button
      type="button"
      variant={variant}
      className={cn("min-h-[42px] w-full", variant === "secondary" && "mt-3")}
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
  );

  return (
    <>
      <p className="mt-1.5 text-sm text-muted">{lead}</p>
      {showPasskeyFirst && <div className="mt-5">{passkeyButton("primary")}</div>}

      <form onSubmit={submit} className={cn("grid gap-3", showPasskeyFirst ? "mt-3" : "mt-5")}>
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
        ) : onCodeStep ? (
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
        ) : null}

        <Button
          type="submit"
          className="min-h-[46px] w-full text-sm"
          variant={showPasskeyFirst ? "secondary" : "primary"}
          disabled={Boolean(busy) || (onCodeStep && otpCode.length < OTP_LENGTH)}
          aria-busy={busy === "submit"}
        >
          {busy === "submit" ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span className="sr-only">{step.kind === "method" ? "Sending sign-in code" : "Verifying code"}</span>
            </>
          ) : onEmailStep ? (
            "Continue"
          ) : step.kind === "method" ? (
            "Email me a code"
          ) : (
            "Sign in"
          )}
        </Button>
        {step.kind === "method" && (
          <Button type="button" variant="secondary" className="min-h-[46px] w-full text-sm" disabled={Boolean(busy)} onClick={useApp}>
            Use my authenticator app
          </Button>
        )}
      </form>

      {!showPasskeyFirst && passkeyAvailable && passkeyButton("secondary")}

      {onCodeStep && (
        <Button
          type="button"
          variant="ghost"
          className="mt-3 min-h-[42px] w-full"
          disabled={Boolean(busy)}
          onClick={() => {
            setStep({ kind: "method", email: email.trim() });
            setDigits(EMPTY_DIGITS());
            setError("");
          }}
        >
          Sign in another way
        </Button>
      )}

      {step.kind !== "email" && !lockedEmail && (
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
    </>
  );
}

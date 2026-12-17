import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { SignInForm } from "@/components/SignInForm";
import { StandaloneWindowBar } from "@/components/shell/WindowControls";
import { cn } from "@/lib/cn";

export const Route = createFileRoute("/signin")({
  validateSearch: z.object({ next: z.string().optional() }),
  component: SignIn,
});

const HERO_POINTS = [
  "Entered once, used everywhere: every step signed",
  "One account across your company and group",
];

/** The sign-in page. The form itself is components/SignInForm.tsx. */
function SignIn() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [onEmailStep, setOnEmailStep] = useState(true);

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    // Only come back to a page inside the new app.
    const back = next && next.startsWith("/") && !next.startsWith("//") ? next.replace(/^\/next/, "") || "/" : "/";
    navigate({ to: back });
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-bg">
      <StandaloneWindowBar />
      <section className="grid min-h-0 flex-1 w-full grid-cols-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-bg md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]" aria-labelledby="signin-title">
      {/* Brand panel: the Centra navy of the sidebar, plain. The mark and the module list carry the identity. */}
      <div aria-hidden="true" className="relative hidden place-items-center overflow-hidden bg-[#0c1d31] p-12 text-white md:grid">
        <div className="relative z-10 max-w-[420px]">
          <img src="/brand/centra-mark.svg" alt="" className="h-[120px] w-[120px]" />
          <p className="mt-[18px] text-[34px] font-bold">Centra</p>
          <p className="mb-[26px] mt-0.5 text-[14px] text-[#9ecbe0]">Finance, HR, Procurement, Inventory and Projects</p>
          <ul className="grid list-none gap-3 p-0">
            {HERO_POINTS.map((point) => (
              <li key={point} className="relative pl-7 text-sm leading-[1.45] text-[#d9e6f2]">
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
            <li className={cn("flex items-center gap-2 text-[13px] font-semibold", onEmailStep ? "text-text" : "text-muted")}>
              <span
                className={cn(
                  "grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] text-[11px]",
                  onEmailStep ? "border-primary bg-primary text-white" : "border-accent text-accent",
                )}
              >
                {onEmailStep ? "1" : "✓"}
              </span>
              Your email
            </li>
            <li className={cn("flex items-center gap-2 text-[13px] font-semibold", !onEmailStep ? "text-text" : "text-muted")}>
              <span
                className={cn(
                  "grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] text-[11px]",
                  !onEmailStep ? "border-primary bg-primary text-white" : "border-border-strong",
                )}
              >
                2
              </span>
              Sign-in code
            </li>
          </ol>

          <h1 id="signin-title" className="text-2xl font-semibold tracking-[-0.01em] text-text">
            Sign in to Centra
          </h1>
          <SignInForm onDone={done} onStep={setOnEmailStep} />

          <p className="mt-4 text-xs text-muted">
            Use your company work email across any group entity. Contact your administrator if you need access.
          </p>
        </div>
      </div>
    </section>
    </div>
  );
}

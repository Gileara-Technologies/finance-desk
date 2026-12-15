import { AlertCircle, ArrowLeft, ArrowRight, Check, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Dialog } from "./dialog";

export interface StepModalStep {
  id: string;
  title: string;
  subtitle?: string;
  content: ReactNode;
  canNext?: boolean;
  validate?: () => string | null | undefined;
}

export interface StepModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: "md" | "lg";
  steps: StepModalStep[];
  onFinish: () => void | Promise<void>;
  finishLabel?: string;
  loading?: boolean;
  initialStep?: number;
}

function clampStep(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(0, index), count - 1);
}

/**
 * Multi-step Discord-style modal for continuous-filling workflows.
 * Renders a numbered horizontal step rail under the header, inline step validation,
 * and a pinned Cancel / Back + Continue / Finish footer.
 */
export function StepModal({
  open,
  onOpenChange,
  title,
  description,
  size = "lg",
  steps,
  onFinish,
  finishLabel = "Finish",
  loading = false,
  initialStep = 0,
}: StepModalProps) {
  const [stepIndex, setStepIndex] = useState(() => clampStep(initialStep, steps.length));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const prevOpenRef = useRef(open);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStepIndex(clampStep(initialStep, steps.length));
      setError(null);
      setSubmitting(false);
    }
    prevOpenRef.current = open;
  }, [open, initialStep, steps.length]);

  const safeIndex = clampStep(stepIndex, steps.length);
  const currentStep = steps[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex >= steps.length - 1;
  const isBusy = Boolean(loading || submitting);
  const nextDisabled = currentStep?.canNext === false;

  const handleBack = () => {
    if (isFirst || isBusy) return;
    setError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  };

  const handleJump = (targetIndex: number) => {
    if (isBusy || targetIndex >= safeIndex) return;
    setError(null);
    setStepIndex(targetIndex);
  };

  const handleNext = () => {
    if (!currentStep || isBusy || nextDisabled) return;
    const message = currentStep.validate?.();
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setStepIndex((i) => Math.min(steps.length - 1, i + 1));
  };

  const handleFinish = async () => {
    if (!currentStep || isBusy || nextDisabled) return;
    const message = currentStep.validate?.();
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onFinish();
    } finally {
      setSubmitting(false);
    }
  };

  const stepRail =
    steps.length > 0 ? (
      <nav aria-label="Progress" className="flex items-center gap-1.5 overflow-x-auto">
        {steps.map((step, index) => {
          const isCompleted = index < safeIndex;
          const isCurrent = index === safeIndex;
          const badge = (
            <span
              className={cn(
                "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors",
                isCurrent && "bg-primary text-white",
                isCompleted && "bg-success/15 text-success",
                !isCurrent && !isCompleted && "bg-surface-2 text-muted border border-border",
              )}
            >
              {isCompleted ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
            </span>
          );

          return (
            <Fragment key={step.id}>
              {index > 0 ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted/60" aria-hidden="true" />
              ) : null}
              {isCompleted ? (
                <button
                  type="button"
                  onClick={() => handleJump(index)}
                  disabled={isBusy}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-text/80 transition-colors hover:bg-surface-2 hover:text-text disabled:pointer-events-none"
                >
                  {badge}
                  <span className="whitespace-nowrap">{step.title}</span>
                </button>
              ) : (
                <span
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 px-1.5 py-0.5 text-xs",
                    isCurrent ? "font-semibold text-text" : "font-medium text-muted",
                  )}
                >
                  {badge}
                  <span className="whitespace-nowrap">{step.title}</span>
                </span>
              )}
            </Fragment>
          );
        })}
      </nav>
    ) : null;

  const footer = (
    <>
      <div className="flex items-center gap-2">
        {isFirst ? (
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isBusy}
          >
            Cancel
          </Button>
        ) : (
          <Button variant="secondary" onClick={handleBack} disabled={isBusy}>
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Back
          </Button>
        )}
      </div>
      <div className="flex items-center gap-3">
        {steps.length > 1 ? (
          <span className="hidden text-[11px] tabular-nums text-muted sm:inline">
            Step {safeIndex + 1} of {steps.length}
          </span>
        ) : null}
        {isLast ? (
          <Button
            variant="primary"
            onClick={() => void handleFinish()}
            loading={isBusy}
            disabled={nextDisabled}
          >
            {finishLabel}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={handleNext}
            disabled={isBusy || nextDisabled}
          >
            Continue
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Button>
        )}
      </div>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size={size}
      subheader={stepRail}
      footer={footer}
    >
      {currentStep ? (
        <div>
          {currentStep.subtitle ? (
            <p className="mb-3 text-xs leading-4 text-muted">{currentStep.subtitle}</p>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
          {currentStep.content}
        </div>
      ) : null}
    </Dialog>
  );
}

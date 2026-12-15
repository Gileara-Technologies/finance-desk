import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const badge = cva("inline-flex select-none items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium leading-4 tabular-nums", {
  variants: {
    variant: {
      soft: "",
      outline: "bg-transparent",
    },
    tone: {
      neutral: "",
      info: "",
      ok: "",
      warn: "",
      danger: "",
    },
  },
  compoundVariants: [
    { variant: "soft", tone: "neutral", className: "bg-surface-2 text-muted border border-border" },
    { variant: "soft", tone: "info", className: "bg-info-bg text-info border border-info/20" },
    { variant: "soft", tone: "ok", className: "bg-success-bg text-success border border-success/20" },
    { variant: "soft", tone: "warn", className: "bg-warn-bg text-warn border border-warn/20" },
    { variant: "soft", tone: "danger", className: "bg-danger-bg text-danger border border-danger/20" },
    { variant: "outline", tone: "neutral", className: "border border-border text-muted" },
    { variant: "outline", tone: "info", className: "border border-info/35 text-info" },
    { variant: "outline", tone: "ok", className: "border border-success/35 text-success" },
    { variant: "outline", tone: "warn", className: "border border-warn/35 text-warn" },
    { variant: "outline", tone: "danger", className: "border border-danger/35 text-danger" },
  ],
  defaultVariants: { variant: "soft", tone: "neutral" },
});

export type BadgeProps = HTMLAttributes<HTMLSpanElement> &
  VariantProps<typeof badge> & {
    dot?: boolean;
  };

export function Badge({ className, variant, tone, dot = false, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badge({ variant, tone }), className)} {...props}>
      {dot && <span aria-hidden="true" className="mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  );
}

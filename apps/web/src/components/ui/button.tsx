import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const button = cva(
  "inline-flex select-none items-center justify-center gap-1.5 rounded-md font-medium transition-colors active:translate-y-[0.5px] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-primary text-white hover:bg-primary-hover",
        secondary: "border border-border bg-surface text-text hover:border-accent/45 hover:bg-surface-2/50 hover:text-accent",
        ghost: "text-text hover:bg-surface-2",
        danger: "bg-[#b42318] text-white hover:bg-[#912018]",
      },
      size: { sm: "h-7 px-2.5 text-xs", md: "h-8 px-3 text-[13px]", icon: "h-8 w-8 text-[13px]" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof button> & {
    loading?: boolean;
  };

export function Button({
  className,
  variant,
  size,
  type = "button",
  loading = false,
  disabled,
  "aria-busy": ariaBusy,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading ? "true" : ariaBusy}
      className={cn(button({ variant, size }), className)}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      {size === "icon" && loading ? null : children}
    </button>
  );
}

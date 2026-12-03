import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-muted focus:border-accent focus:outline-none", className)} {...props} />;
}

export function Label({ className, ...props }: InputHTMLAttributes<HTMLLabelElement> & { htmlFor?: string }) {
  return <label className={cn("mb-1.5 block text-sm font-medium", className)} {...(props as object)} />;
}

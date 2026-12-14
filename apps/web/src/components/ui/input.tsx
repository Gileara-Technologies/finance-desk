import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn("h-8 w-full rounded-md border border-border-strong bg-surface px-2.5 text-[13px] text-text placeholder:text-muted focus:border-accent focus:outline-none focus-visible:outline-none focus:ring-0 aria-[invalid=true]:border-danger", className)} {...props} />;
});

export function Label({ className, ...props }: InputHTMLAttributes<HTMLLabelElement> & { htmlFor?: string }) {
  return <label className={cn("mb-1 block text-xs font-medium text-muted", className)} {...(props as object)} />;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn("min-h-20 w-full rounded-md border border-border-strong bg-surface px-2.5 py-2 text-[13px] text-text placeholder:text-muted focus:border-accent focus:outline-none focus-visible:outline-none focus:ring-0 aria-[invalid=true]:border-danger", className)} {...props} />;
});

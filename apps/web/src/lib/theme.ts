import { useEffect, useState } from "react";

export type ThemeChoice = "light" | "dark" | "high-contrast" | "system";
export type Theme = ThemeChoice;
const KEY = "centra.theme"; // shared with the old pages
const dark = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "high-contrast" ? v : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(choice: ThemeChoice = readTheme()) {
  const root = document.documentElement;
  root.dataset.theme =
    choice === "high-contrast"
      ? "high-contrast"
      : choice === "dark" || (choice === "system" && dark())
        ? "dark"
        : "light";
  root.dataset.themeChoice = choice;
}

/** The light/dark choice, saved and applied; Auto follows the system as it changes. */
export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  useEffect(() => {
    applyTheme(choice);
    try {
      localStorage.setItem(KEY, choice);
    } catch {
      /* private window */
    }
    const q = window.matchMedia?.("(prefers-color-scheme: dark)");
    const follow = () => applyTheme(choice);
    q?.addEventListener("change", follow);
    return () => q?.removeEventListener("change", follow);
  }, [choice]);
  return [choice, setChoice] as const;
}

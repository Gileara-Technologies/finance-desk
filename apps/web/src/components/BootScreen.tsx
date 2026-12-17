import { readModuleColours } from "@/lib/theme";
import { useEffect } from "react";
import { StandaloneWindowBar } from "@/components/shell/WindowControls";
import { MODULES, type ModuleKey } from "@/lib/modules";

const MODULE_PATTERN = /[\/#](finance|hr|procurement|inventory|projects)(?:\/|$|\s)/i;

/** Detects the active Centra module from a route path or the current browser location. */
export function detectModuleFromLocation(path?: string): ModuleKey {
  const loc =
    path && path.length > 0
      ? path.split("?")[0]
      : typeof window !== "undefined"
        ? `${window.location.pathname || ""} ${(window.location.hash || "").split("?")[0]}`
        : "";
  const match = MODULE_PATTERN.exec(loc);
  return match ? (match[1].toLowerCase() as ModuleKey) : "centra";
}

/** Module-aware loading overlay: breathing module mark inside a spinning accent ring. */
export function BootScreen({ module, text }: { module?: ModuleKey; text?: string }) {
  const modKey = module ?? detectModuleFromLocation();
  const mod = MODULES[modKey];
  const label = text ?? `Opening ${mod.title}…`;

  useEffect(() => {
    document.documentElement.dataset.module = readModuleColours() ? modKey : "centra";
  }, [modKey]);

  return (
    <div className="fd-boot" data-module={readModuleColours() ? modKey : "centra"} role="status" aria-live="polite">
      <div className="fixed inset-x-0 top-0 z-[10000]">
        <StandaloneWindowBar />
      </div>
      <div className="fd-boot-spin" aria-hidden="true">
        <svg className="fd-boot-ring" viewBox="0 0 100 100">
          <circle className="fd-boot-track" cx="50" cy="50" r="46" />
          <circle className="fd-boot-arc" cx="50" cy="50" r="46" />
        </svg>
        <img src={mod.mark} alt={mod.title} />
      </div>
      <p className="fd-boot-label">{label}</p>
    </div>
  );
}

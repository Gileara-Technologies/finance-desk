import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { desktop, desktopOs, type DesktopOS, windowClose, windowIsMaximized, windowMinimize, windowToggleMaximize } from "@/lib/platform";

/** Hook returning the resolved desktop OS ("windows" | "macos" | "linux" | "web"). */
export function useDesktopOs(): DesktopOS {
  const [os, setOs] = useState<DesktopOS>(desktop ? "windows" : "web");
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void desktopOs().then((v) => {
      if (alive) setOs(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return os;
}

/** Native-feel Windows/Linux window buttons (hidden on web and macOS, where OS traffic lights live on the left). */
export function WindowControls() {
  const os = useDesktopOs();
  const [maximized, setMaximized] = useState(true);

  useEffect(() => {
    if (!desktop || os === "macos") return;
    let alive = true;
    const sync = () => {
      void windowIsMaximized().then((m) => {
        if (alive) setMaximized(m);
      });
    };
    sync();
    window.addEventListener("resize", sync);
    return () => {
      alive = false;
      window.removeEventListener("resize", sync);
    };
  }, [os]);

  if (!desktop || os === "macos") return null;

  const toggleMax = async () => {
    const next = await windowToggleMaximize();
    setMaximized(next);
  };

  return (
    <div className="flex h-full shrink-0 items-stretch select-none" role="group" aria-label="Window controls">
      <button
        type="button"
        aria-label="Minimize"
        title="Minimize"
        onClick={() => void windowMinimize()}
        className="inline-flex w-11 items-center justify-center text-side-text/80 transition-colors hover:bg-white/10 hover:text-white"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label={maximized ? "Restore" : "Maximize"}
        title={maximized ? "Restore" : "Maximize"}
        onClick={() => void toggleMax()}
        className="inline-flex w-11 items-center justify-center text-side-text/80 transition-colors hover:bg-white/10 hover:text-white"
      >
        {maximized ? <Copy className="h-3 w-3 -scale-x-100" /> : <Square className="h-3 w-3" />}
      </button>
      <button
        type="button"
        aria-label="Close"
        title="Close"
        onClick={() => void windowClose()}
        className="inline-flex w-11 items-center justify-center text-side-text/80 transition-colors hover:bg-[#e81123] hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Lightweight frameless titlebar for non-AppShell screens (Sign In, Boot, Offline, Not Found)
 * when running inside the Tauri desktop app, so the window is always draggable and closable.
 */
export function StandaloneWindowBar() {
  const os = useDesktopOs();
  if (!desktop) return null;
  return (
    <div
      data-tauri-drag-region
      onDoubleClick={() => void windowToggleMaximize()}
      className="cx-titlebar flex h-[36px] shrink-0 select-none items-center justify-between border-b border-white/[0.06] text-side-text"
    >
      <div data-tauri-drag-region className={`flex items-center gap-2 px-3 text-xs font-medium ${os === "macos" ? "pl-[76px]" : ""}`}>
        <img src="/brand/centra-mark.svg" alt="" className="h-4 w-4" />
        <span data-tauri-drag-region className="text-white/90">
          Centra
        </span>
      </div>
      <div data-tauri-drag-region className="flex-1" />
      <WindowControls />
    </div>
  );
}

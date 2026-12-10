import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { appVersion } from "@/lib/news";
import { checkUpdate, desktop, installUpdate, type UpdateInfo } from "@/lib/platform";
import { toast } from "@/lib/toast";

let startupCheck: Promise<UpdateInfo | null> | null = null;
const SHOW_UPDATE = "centra:update-found";

/**
 * "Check for updates": in the desktop app asks the release feed now and offers a newer version;
 * on the web the page is always the newest, so it says so and how to load it.
 */
export async function checkForUpdates() {
  const version = appVersion();
  if (!desktop) {
    toast(`The web app is always the newest version (${version}). Refresh the page to load it.`);
    return;
  }
  const info = await checkUpdate();
  if (!info) {
    toast("Couldn't reach the update server. Check the connection and try again.", "warn");
    return;
  }
  if (info.available) window.dispatchEvent(new CustomEvent<UpdateInfo>(SHOW_UPDATE, { detail: info }));
  else toast(`You have the newest version of Centra, ${info.current}.`);
}

/** The version and a link to check, at the foot of the menu. */
export function VersionLine() {
  return (
    <p className="cx-version flex items-center justify-between gap-2 text-xs text-side-muted">
      <span>Centra {appVersion()}</span>
      <button type="button" className="cx-version-check underline-offset-2 hover:text-white hover:underline" onClick={() => void checkForUpdates()}>
        Check for updates
      </button>
    </p>
  );
}

/** In the desktop app, offers a newer version once each time the app starts, as the old pages do. */
export function DesktopUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    if (!startupCheck) startupCheck = checkUpdate();
    void startupCheck.then((u) => {
      if (active && u?.available) setInfo(u);
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const show = (e: Event) => setInfo((e as CustomEvent<UpdateInfo>).detail);
    window.addEventListener(SHOW_UPDATE, show);
    return () => window.removeEventListener(SHOW_UPDATE, show);
  }, []);
  if (!info?.available) return null;
  // The release notes end with a Download section for the website; the app stops before it.
  const notes: string[] = [];
  for (const line of (info.notes ?? "").split("\n")) {
    if (/^#+\s*(download|install)/i.test(line)) break;
    const text = line.replace(/^#+\s*/, "").replace(/^[-*]\s+/, "").trim();
    if (text) notes.push(text);
  }
  const install = async () => {
    setBusy(true);
    setStatus(`Downloading Centra ${info.available}. Your system may ask you to allow the installer.`);
    try {
      await installUpdate();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && setInfo(null)} title={`Centra ${info.available} is ready to install`} description={`You have ${info.current}. Installing closes Centra and opens the new version. Your work is saved on the server.`}>
      {notes.length > 0 && (
        <div className="mb-4 max-h-64 space-y-1 overflow-y-auto text-sm">
          {notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      )}
      {status && <p className="mb-3 text-sm text-muted">{status}</p>}
      <div className="cx-actions flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => setInfo(null)}>
          Later
        </Button>
        <Button disabled={busy} onClick={install}>
          Install and restart
        </Button>
      </div>
    </Dialog>
  );
}

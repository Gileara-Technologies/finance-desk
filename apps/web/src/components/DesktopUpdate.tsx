import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { checkUpdate, desktop, installUpdate, type UpdateInfo } from "@/lib/platform";

let asked = false;

/** In the desktop app, offers a newer version once each time the app starts, as the old pages do. */
export function DesktopUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!desktop || asked) return;
    asked = true;
    void checkUpdate().then((u) => u?.available && setInfo(u));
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
      <div className="flex justify-end gap-2">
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

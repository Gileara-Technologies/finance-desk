import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SignaturePad } from "@/components/hr/SignaturePad";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

const KEY = ["me", "signature"];

/** The person's saved signature (a PNG data URL), or "". */
export const useSavedSignature = () => useQuery({ queryKey: KEY, queryFn: () => api("GET /api/me/signature").then((d) => d.signature), staleTime: 10 * 60_000 });

/** After a signed step went through: keep a new drawing as the saved signature, when asked. */
export async function rememberSignature(qc: ReturnType<typeof useQueryClient>, dataUrl: string, keep: boolean) {
  if (!keep || !dataUrl) return;
  const saved = await api("PUT /api/me/signature", { body: { signature: dataUrl } }).catch(() => null);
  if (saved) qc.setQueryData(KEY, saved.signature);
}

export type SignatureValue = { dataUrl: string; keep: boolean };

/**
 * Sign a step: pick from your saved signature (when one exists), or draw / import a new image
 * signature, and optionally save the new one for next time.
 */
export function SignatureField({ onChange, label = "Your signature" }: { onChange: (v: SignatureValue) => void; label?: string }) {
  const savedQuery = useSavedSignature();
  const saved = savedQuery.data ?? "";
  const [mode, setMode] = useState<"saved" | "new">("saved");
  const [drawn, setDrawn] = useState("");
  const [keep, setKeep] = useState(true);
  const showSaved = mode === "saved" && Boolean(saved);

  useEffect(() => {
    onChange(showSaved ? { dataUrl: saved, keep: false } : { dataUrl: drawn, keep });
  }, [showSaved, saved, drawn, keep, onChange]);

  return (
    <div className="grid gap-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        {saved && (
          <div className="inline-flex rounded-md border border-border bg-surface-2 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("saved")}
              className={cn("rounded px-2.5 py-1 font-medium transition-colors", showSaved ? "bg-primary text-white" : "text-muted hover:text-text")}
            >
              Use saved signature
            </button>
            <button
              type="button"
              onClick={() => setMode("new")}
              className={cn("rounded px-2.5 py-1 font-medium transition-colors", !showSaved ? "bg-primary text-white" : "text-muted hover:text-text")}
            >
              Draw or import new
            </button>
          </div>
        )}
      </div>
      {savedQuery.isLoading ? (
        <p className="text-xs text-muted">Loading saved signature…</p>
      ) : showSaved ? (
        <div className="rounded-md border border-border-strong bg-white p-2">
          <img src={saved} alt="Your saved signature" className="h-[100px] max-w-[360px] object-contain" />
        </div>
      ) : (
        <>
          <SignaturePad onChange={setDrawn} label="Sign here or import an image" />
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Save as my signature for next time
          </label>
        </>
      )}
    </div>
  );
}

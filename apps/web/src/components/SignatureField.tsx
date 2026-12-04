import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SignaturePad } from "@/components/hr/SignaturePad";
import { api } from "@/lib/api";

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
 * Sign a step, as on the old pages: the saved signature is shown when there is one, with "Sign
 * again" to draw a new one; a new drawing can be kept for next time.
 */
export function SignatureField({ onChange, label = "Your signature" }: { onChange: (v: SignatureValue) => void; label?: string }) {
  const saved = useSavedSignature().data ?? "";
  const [usingSaved, setUsingSaved] = useState(true);
  const [drawn, setDrawn] = useState("");
  const [keep, setKeep] = useState(true);
  const showSaved = usingSaved && Boolean(saved);

  useEffect(() => {
    onChange(showSaved ? { dataUrl: saved, keep: false } : { dataUrl: drawn, keep });
  }, [showSaved, saved, drawn, keep, onChange]);

  return (
    <div className="grid gap-2 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium">{label}</span>
        {showSaved && (
          <button type="button" className="text-accent hover:underline" onClick={() => setUsingSaved(false)}>
            Sign again
          </button>
        )}
      </div>
      {showSaved ? (
        <div className="rounded-md border border-border-strong bg-white p-2">
          <img src={saved} alt="Your saved signature" className="h-[100px] max-w-[360px] object-contain" />
        </div>
      ) : (
        <>
          <SignaturePad onChange={setDrawn} label="Sign here" />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Save as my signature for next time
          </label>
        </>
      )}
    </div>
  );
}

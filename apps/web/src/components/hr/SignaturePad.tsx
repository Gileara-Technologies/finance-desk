import { Eraser, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const W = 360;
const H = 120;

/**
 * Draw a signature with a finger, pen or mouse, or import an image file.
 * Gives a PNG data URL (small enough for the server's limit), or "" when cleared.
 */
export function SignaturePad({ onChange, label = "Draw your signature" }: { onChange: (dataUrl: string) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  const hasDrawn = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);
  const [importError, setImportError] = useState("");

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f1b2d";
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    setImportError("");
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (!hasDrawn.current) {
      hasDrawn.current = true;
      setEmpty(false);
    }
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (hasDrawn.current && ref.current) onChange(ref.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current;
    if (!c) return;
    c.getContext("2d")!.clearRect(0, 0, W, H);
    hasDrawn.current = false;
    setEmpty(true);
    setImportError("");
    onChange("");
  };

  const importImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportError("");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      ctx.clearRect(0, 0, W, H);
      const pad = 8;
      const maxW = W - pad * 2;
      const maxH = H - pad * 2;
      const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
      const dw = (img.naturalWidth || maxW) * scale;
      const dh = (img.naturalHeight || maxH) * scale;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      hasDrawn.current = true;
      setEmpty(false);
      onChange(c.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setImportError("Could not read that image. Try a PNG, JPEG, WebP or SVG file.");
    };
    img.src = url;
  };

  return (
    <div>
      <div className="relative overflow-hidden rounded-md border border-border-strong bg-white">
        <canvas
          ref={ref}
          width={W}
          height={H}
          aria-label={label}
          role="img"
          className="block h-[120px] w-full max-w-[360px] touch-none"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerLeave={up}
        />
        {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-400">{label}</span>}
        <div className="pointer-events-none absolute bottom-6 left-4 right-4 border-b border-dashed border-gray-300" />
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={importImage} />
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
          <Upload className="h-3.5 w-3.5" /> Import image
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={clear} disabled={empty}>
          <Eraser className="h-3.5 w-3.5" /> Clear
        </Button>
      </div>
      {importError && <p className="mt-1 text-xs text-danger">{importError}</p>}
    </div>
  );
}

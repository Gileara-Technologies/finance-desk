import { Eraser } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const W = 360;
const H = 120;

/**
 * Draw a signature with a finger, pen or mouse. Gives a PNG data URL (small enough for the server's
 * limit), or "" when cleared.
 */
export function SignaturePad({ onChange, label = "Draw your signature" }: { onChange: (dataUrl: string) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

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
    if (empty) setEmpty(false);
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (!empty && ref.current) onChange(ref.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current;
    if (!c) return;
    c.getContext("2d")!.clearRect(0, 0, W, H);
    setEmpty(true);
    onChange("");
  };

  return (
    <div>
      <div className="relative rounded-md border border-border-strong bg-white">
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
      <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={clear} disabled={empty}>
        <Eraser className="h-4 w-4" /> Clear
      </Button>
    </div>
  );
}

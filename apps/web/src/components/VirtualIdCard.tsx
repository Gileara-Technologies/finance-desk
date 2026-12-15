import type { IdCard } from "@finance-desk/contracts";
import { toast } from "@/lib/toast";
import { qrSvg } from "@finance-desk/core/qr";
import { Building2, Droplet, Phone, Printer, RotateCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { address } from "@/lib/platform";

const DEFAULT_BRAND_LOGO = "/brand/centra-mark.svg";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function resolveAbsUrl(path: string | null): string | null {
  if (!path) return null;
  const full = address(path);
  if (/^https?:\/\//i.test(full)) return full;
  if (typeof window === "undefined") return full;
  return new URL(full, window.location.origin).toString();
}

export function verifyUrlFor(item: IdCard): string | null {
  if (!item.card?.verifyToken) return null;
  const base =
    typeof window !== "undefined" && window.location.origin.startsWith("http")
      ? window.location.origin
      : (window.FINANCE_DESK_CONFIG?.server ?? "").replace(/\/$/, "");
  const path = item.card.verifyPath || `/next/verify/id/${encodeURIComponent(item.card.verifyToken)}`;
  return base ? `${base}${path}` : path;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function effectiveStatus(item: IdCard): "active" | "revoked" | "unissued" {
  if (!item.card) return "unissued";
  if (item.card.status === "revoked" || item.employeeStatus === "left") return "revoked";
  return "active";
}

/** Realistic CR80 Front Face (85.6mm × 53.98mm -> aspect-[856/540]). No expiry date. */
export function IdCardFront({ item, className }: { item: IdCard; className?: string }) {
  const status = effectiveStatus(item);
  const logoSrc = address(item.logoUrl || DEFAULT_BRAND_LOGO);
  const isDefaultLogo = !item.logoUrl || item.logoUrl.startsWith("/brand/");
  const photoSrc = item.photoUrl ? address(item.photoUrl) : null;

  return (
    <div
      className={cn(
        "relative flex aspect-[856/540] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-lg select-none",
        className,
      )}
    >
      {/* Top executive header */}
      <div className="relative flex items-center justify-between gap-2 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-4 py-2.5 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className={cn(
              "flex h-7 shrink-0 items-center justify-center rounded-md bg-white/95 shadow-xs",
              isDefaultLogo ? "w-7 p-1" : "max-w-[110px] px-1.5 py-0.5",
            )}
          >
            <img
              src={logoSrc}
              alt={isDefaultLogo ? "Centra" : item.entityName}
              className={cn("object-contain", isDefaultLogo ? "h-5 w-5" : "h-5 max-w-[96px]")}
            />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold tracking-wide uppercase text-white">{item.entityName}</p>
            <p className="truncate text-[9px] tracking-wider uppercase text-slate-300">Staff Identification</p>
          </div>
        </div>

        {/* Active / Revoked status indicator */}
        {status === "active" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-emerald-200 ring-1 ring-emerald-400/40">
            <ShieldCheck className="h-3 w-3 text-emerald-300" />
            ACTIVE
          </span>
        )}
        {status === "revoked" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/25 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-rose-200 ring-1 ring-rose-400/50">
            <ShieldAlert className="h-3 w-3 text-rose-300" />
            REVOKED
          </span>
        )}
        {status === "unissued" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-amber-200 ring-1 ring-amber-400/40">
            UNISSUED
          </span>
        )}
      </div>

      {/* Main identity body */}
      <div className="relative flex flex-1 items-center gap-3.5 px-4 py-3">
        {/* Staff photo or initials */}
        <div className="relative shrink-0">
          {photoSrc ? (
            <img
              src={photoSrc}
              alt={item.fullName}
              className="h-[88px] w-[74px] rounded-xl border border-slate-200 object-cover shadow-sm"
            />
          ) : (
            <div className="flex h-[88px] w-[74px] items-center justify-center rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-slate-100 text-xl font-bold tracking-tight text-indigo-900 shadow-sm">
              {initialsOf(item.fullName)}
            </div>
          )}
        </div>

        {/* Details */}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <h3 className="truncate text-[16px] font-bold leading-tight text-slate-900">{item.fullName}</h3>
          <p className="mt-0.5 truncate text-[12px] font-medium text-indigo-700">{item.jobTitle}</p>

          <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[10px]">
            <div>
              <p className="text-[8.5px] font-semibold uppercase tracking-wider text-slate-500">Staff ID</p>
              <p className="font-mono text-[11px] font-semibold text-slate-800">{item.staffNumber}</p>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1 text-[8.5px] font-semibold uppercase tracking-wider text-slate-500">
                <Building2 className="h-2.5 w-2.5 shrink-0" />
                Department
              </p>
              <p className="truncate text-[11px] font-medium text-slate-700">{item.departmentName || "General"}</p>
            </div>
          </div>
        </div>

        {/* Revoked diagonal watermark */}
        {status === "revoked" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/45">
            <span className="-rotate-12 rounded-md border-2 border-rose-600 px-3 py-0.5 text-sm font-black tracking-[0.2em] text-rose-600 uppercase shadow-sm">
              REVOKED
            </span>
          </div>
        )}
      </div>

      {/* Footer: employing legal entity */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-1.5 text-[9.5px] text-slate-600">
        <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-slate-700">
          <Building2 className="h-3 w-3 shrink-0 text-slate-500" />
          <span className="truncate">{item.legalEntityName}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[9px] font-semibold text-slate-500">
          <ShieldCheck className="h-3 w-3 text-indigo-600" />
          OFFICIAL ID
        </span>
      </div>
    </div>
  );
}

/** Realistic CR80 Back Face (85.6mm × 53.98mm): Blood Group, Emergency Phone, QR Code, Return Notice. */
export function IdCardBack({ item, className }: { item: IdCard; className?: string }) {
  const verifyUrl = verifyUrlFor(item);
  const qrMarkup = useMemo(() => (verifyUrl ? qrSvg(verifyUrl, 108) : null), [verifyUrl]);
  const logoSrc = address(item.logoUrl || DEFAULT_BRAND_LOGO);
  const isDefaultLogo = !item.logoUrl || item.logoUrl.startsWith("/brand/");

  return (
    <div
      className={cn(
        "relative flex aspect-[856/540] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-lg select-none",
        className,
      )}
    >
      {/* Top strip */}
      <div className="flex items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <div
            className={cn(
              "flex h-4.5 shrink-0 items-center justify-center rounded bg-white/95",
              isDefaultLogo ? "w-4.5 p-0.5" : "max-w-[54px] px-1 py-0.5",
            )}
          >
            <img
              src={logoSrc}
              alt={isDefaultLogo ? "Centra" : item.entityName}
              className={cn("object-contain", isDefaultLogo ? "h-3.5 w-3.5" : "h-3.5 max-w-[46px]")}
            />
          </div>
          <span className="truncate text-[9.5px] font-semibold tracking-wider uppercase text-slate-200">
            Emergency &amp; Verification
          </span>
        </div>
        <span className="shrink-0 font-mono text-[9.5px] text-slate-300">{item.staffNumber}</span>
      </div>

      {/* Body */}
      <div className="flex flex-1 items-center gap-3 px-4 py-2.5">
        {/* Left: Blood group, Emergency phone, Return notice */}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
          <div className="grid grid-cols-[auto_1fr] items-center gap-2.5">
            <div className="flex flex-col items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-center">
              <span className="flex items-center gap-0.5 text-[8px] font-semibold uppercase tracking-wider text-rose-700">
                <Droplet className="h-2.5 w-2.5" /> Blood
              </span>
              <span className="mt-0.5 text-[14px] font-extrabold leading-none text-rose-700">
                {item.card?.bloodGroup || "–"}
              </span>
            </div>

            <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <p className="flex items-center gap-1 text-[8px] font-semibold uppercase tracking-wider text-slate-500">
                <Phone className="h-2.5 w-2.5" /> Emergency Contact
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] font-semibold text-slate-900">
                {item.card?.emergencyPhone || "Not recorded"}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[8.5px] leading-snug text-slate-600">
            <p className="font-semibold text-slate-800">If found, please return to:</p>
            <p className="flex items-center gap-1 truncate font-medium text-slate-700">
              <Building2 className="h-2.5 w-2.5 shrink-0 text-slate-500" />
              <span className="truncate">{item.legalEntityName}</span>
            </p>
            {item.companyAddress && <p className="line-clamp-2 text-slate-500">{item.companyAddress}</p>}
            {(item.companyPhone || item.companyEmail) && (
              <p className="truncate text-slate-500">
                {[item.companyPhone, item.companyEmail].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
        </div>

        {/* Right: Scannable QR Code */}
        <div className="flex shrink-0 flex-col items-center justify-center">
          {qrMarkup ? (
            <div
              className="overflow-hidden rounded-lg border border-slate-200 bg-white p-1 shadow-xs"
              dangerouslySetInnerHTML={{ __html: qrMarkup }}
            />
          ) : (
            <div className="flex h-[108px] w-[108px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2 text-center text-[9px] text-slate-500">
              Issue card to generate verification QR
            </div>
          )}
          <span className="mt-1 text-[8px] font-semibold tracking-wider uppercase text-slate-500">
            Scan to verify
          </span>
        </div>
      </div>

      {/* Bottom notice */}
      <div className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50 px-4 py-1 text-center text-[8px] text-slate-500">
        <span>Property of {item.legalEntityName}. Non-transferable.</span>
      </div>
    </div>
  );
}

/** Interactive Virtual ID Card with Front/Back flip toggle (or side-by-side mode). */
export function VirtualIdCard({
  item,
  layout = "flip",
  showPrintButton = false,
  className,
}: {
  item: IdCard;
  layout?: "flip" | "both";
  showPrintButton?: boolean;
  className?: string;
}) {
  const [side, setSide] = useState<"front" | "back">("front");
  const status = effectiveStatus(item);

  if (layout === "both") {
    return (
      <div className={cn("grid gap-4 md:grid-cols-2", className)}>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Front (85.6 × 53.98 mm)</p>
          <IdCardFront item={item} />
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Back (85.6 × 53.98 mm)</p>
          <IdCardBack item={item} />
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <div className="w-full max-w-[420px]">
        {side === "front" ? <IdCardFront item={item} /> : <IdCardBack item={item} />}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSide("front")}
            className={cn(
              "rounded-md px-3 py-1 font-medium transition-colors",
              side === "front" ? "bg-surface text-text shadow-xs" : "text-muted hover:text-text",
            )}
          >
            Front
          </button>
          <button
            type="button"
            onClick={() => setSide("back")}
            className={cn(
              "rounded-md px-3 py-1 font-medium transition-colors",
              side === "back" ? "bg-surface text-text shadow-xs" : "text-muted hover:text-text",
            )}
          >
            Back
          </button>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setSide((s) => (s === "front" ? "back" : "front"))}
        >
          <RotateCw className="h-3.5 w-3.5" /> Flip card
        </Button>

        {showPrintButton && item.card && (
          <Button type="button" variant="secondary" size="sm" onClick={() => printSingleIdCard(item)}>
            <Printer className="h-3.5 w-3.5" /> Print card
          </Button>
        )}
      </div>

      {status === "revoked" && (
        <p className="flex items-center gap-1.5 text-xs text-danger">
          <ShieldAlert className="h-3.5 w-3.5" />
          This ID card has been revoked{item.card?.revokeReason ? `: ${item.card.revokeReason}` : "."}
        </p>
      )}
      {status === "active" && (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-success" />
          Active virtual ID · Scan the QR code on the back for live verification.
        </p>
      )}
    </div>
  );
}

// ---- Standalone CR80 & A4 Batch Print Helpers ----

const PRINT_CARD_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif; color: #0f172a; background: #fff; }
  .card {
    position: relative;
    width: 85.6mm;
    height: 53.98mm;
    border-radius: 3.2mm;
    border: 0.25mm solid #cbd5e1;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: #ffffff;
  }
  .front-head {
    background: linear-gradient(90deg, #0f172a 0%, #1e293b 55%, #1e1b4b 100%);
    color: #fff;
    padding: 2.4mm 3.4mm;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2mm;
  }
  .brand { display: flex; align-items: center; gap: 2mm; min-width: 0; }
  .logo-box { background: rgba(255,255,255,0.96); border-radius: 1.2mm; padding: 0.6mm 1.4mm; height: 6.4mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .logo-box.logo-mark { width: 6.4mm; padding: 0.8mm; }
  .logo-box img { max-height: 5mm; max-width: 24mm; object-fit: contain; display: block; }
  .logo-box.logo-mark img { width: 4.8mm; height: 4.8mm; }
  .back-brand { display: flex; align-items: center; gap: 1.5mm; min-width: 0; }
  .back-logo-box { background: rgba(255,255,255,0.96); border-radius: 0.9mm; height: 4.2mm; padding: 0.4mm 0.9mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .back-logo-box.logo-mark { width: 4.2mm; padding: 0.45mm; }
  .back-logo-box img { max-height: 3.3mm; max-width: 11mm; object-fit: contain; display: block; }
  .back-logo-box.logo-mark img { width: 3.3mm; height: 3.3mm; }
  .brand-name { font-size: 2.7mm; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .brand-sub { font-size: 1.9mm; text-transform: uppercase; letter-spacing: 0.08em; color: #cbd5e1; }
  .pill { display: inline-flex; align-items: center; gap: 0.8mm; font-size: 2mm; font-weight: 700; padding: 0.6mm 1.8mm; border-radius: 999px; letter-spacing: 0.05em; flex-shrink: 0; }
  .pill-active { background: rgba(16,185,129,0.22); color: #a7f3d0; border: 0.2mm solid rgba(52,211,153,0.45); }
  .pill-revoked { background: rgba(244,63,94,0.28); color: #fecdd3; border: 0.2mm solid rgba(251,113,133,0.5); }
  .ico { width: 2.4mm; height: 2.4mm; flex-shrink: 0; display: inline-block; vertical-align: middle; }
  .ico-sm { width: 2.1mm; height: 2.1mm; flex-shrink: 0; display: inline-block; vertical-align: middle; }
  .inline-row { display: inline-flex; align-items: center; gap: 0.9mm; min-width: 0; }
  .front-body { position: relative; flex: 1; display: flex; align-items: center; gap: 3.2mm; padding: 2.8mm 3.4mm; }
  .photo { width: 17.5mm; height: 21mm; border-radius: 2.2mm; border: 0.25mm solid #cbd5e1; object-fit: cover; flex-shrink: 0; }
  .initials { width: 17.5mm; height: 21mm; border-radius: 2.2mm; border: 0.25mm solid #c7d2fe; background: linear-gradient(135deg, #eef2ff 0%, #f1f5f9 100%); color: #312e81; font-weight: 800; font-size: 5.5mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .info { min-width: 0; flex: 1; }
  .name { font-size: 4mm; font-weight: 800; line-height: 1.15; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .title { font-size: 2.8mm; font-weight: 600; color: #4338ca; margin-top: 0.6mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm; margin-top: 2.4mm; }
  .meta-label { display: flex; align-items: center; gap: 0.7mm; font-size: 1.85mm; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; }
  .meta-val { font-size: 2.55mm; font-weight: 600; color: #1e293b; margin-top: 0.3mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .front-foot { border-top: 0.2mm solid #f1f5f9; background: #f8fafc; padding: 1.4mm 3.4mm; display: flex; align-items: center; justify-content: space-between; gap: 2mm; font-size: 2.15mm; color: #334155; }
  .front-foot .tag { display: inline-flex; align-items: center; gap: 0.8mm; font-size: 1.9mm; font-weight: 600; color: #64748b; font-family: ui-monospace, monospace; flex-shrink: 0; }
  .watermark { position: absolute; inset: 0; background: rgba(255,255,255,0.45); display: flex; align-items: center; justify-content: center; }
  .watermark span { transform: rotate(-12deg); border: 0.5mm solid #e11d48; color: #e11d48; font-weight: 900; font-size: 4mm; letter-spacing: 0.2em; padding: 0.8mm 2.8mm; border-radius: 1.2mm; }

  .back-head { background: #0f172a; color: #fff; padding: 1.8mm 3.4mm; display: flex; align-items: center; justify-content: space-between; gap: 2mm; font-size: 2.1mm; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
  .back-body { flex: 1; display: flex; align-items: center; gap: 2.8mm; padding: 2.4mm 3.4mm; }
  .back-left { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1.8mm; }
  .emerg-row { display: grid; grid-template-columns: auto 1fr; gap: 2mm; align-items: stretch; }
  .blood-box { border: 0.25mm solid #fecdd3; background: #fff1f2; border-radius: 1.6mm; padding: 1.2mm 2.2mm; text-align: center; display: flex; flex-direction: column; justify-content: center; align-items: center; }
  .blood-lbl { display: inline-flex; align-items: center; gap: 0.6mm; font-size: 1.75mm; font-weight: 700; text-transform: uppercase; color: #e11d48; }
  .blood-val { font-size: 3.6mm; font-weight: 900; color: #be123c; line-height: 1.1; margin-top: 0.4mm; }
  .phone-box { border: 0.25mm solid #e2e8f0; background: #f8fafc; border-radius: 1.6mm; padding: 1.2mm 2.2mm; min-width: 0; display: flex; flex-direction: column; justify-content: center; }
  .phone-lbl { display: inline-flex; align-items: center; gap: 0.7mm; font-size: 1.75mm; font-weight: 700; text-transform: uppercase; color: #64748b; }
  .phone-val { font-size: 2.6mm; font-weight: 700; color: #0f172a; margin-top: 0.4mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .return-box { border: 0.2mm solid #e2e8f0; background: #f8fafc; border-radius: 1.6mm; padding: 1.3mm 2mm; font-size: 1.95mm; line-height: 1.3; color: #475569; }
  .return-box strong { color: #0f172a; display: block; }
  .qr-col { flex-shrink: 0; display: flex; flex-direction: column; align-items: center; }
  .qr-box { border: 0.2mm solid #e2e8f0; border-radius: 1.6mm; padding: 1mm; background: #fff; line-height: 0; }
  .qr-box svg { width: 22mm; height: 22mm; display: block; }
  .qr-cap { font-size: 1.75mm; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-top: 0.8mm; }
  .back-foot { border-top: 0.2mm solid #f1f5f9; background: #f8fafc; padding: 1mm 3.4mm; text-align: center; font-size: 1.8mm; color: #94a3b8; }
`;

const SVG_SHIELD_CHECK = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>`;
const SVG_SHIELD_ALERT = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`;
const SVG_BUILDING = `<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/></svg>`;
const SVG_DROPLET = `<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg>`;
const SVG_PHONE = `<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;

function renderCardFrontHtml(item: IdCard): string {
  const status = effectiveStatus(item);
  const logoSrc = resolveAbsUrl(item.logoUrl || DEFAULT_BRAND_LOGO)!;
  const isDefaultLogo = !item.logoUrl || item.logoUrl.startsWith("/brand/");
  const photoSrc = resolveAbsUrl(item.photoUrl);
  const statusHtml =
    status === "active"
      ? `<span class="pill pill-active">${SVG_SHIELD_CHECK}ACTIVE</span>`
      : `<span class="pill pill-revoked">${status === "revoked" ? `${SVG_SHIELD_ALERT}REVOKED` : "UNISSUED"}</span>`;

  return `
    <div class="card">
      <div class="front-head">
        <div class="brand">
          <div class="logo-box${isDefaultLogo ? " logo-mark" : ""}"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(isDefaultLogo ? "Centra" : item.entityName)}" /></div>
          <div style="min-width:0">
            <div class="brand-name">${escapeHtml(item.entityName)}</div>
            <div class="brand-sub">Staff Identification</div>
          </div>
        </div>
        ${statusHtml}
      </div>
      <div class="front-body">
        ${
          photoSrc
            ? `<img class="photo" src="${escapeHtml(photoSrc)}" alt="${escapeHtml(item.fullName)}" />`
            : `<div class="initials">${escapeHtml(initialsOf(item.fullName))}</div>`
        }
        <div class="info">
          <div class="name">${escapeHtml(item.fullName)}</div>
          <div class="title">${escapeHtml(item.jobTitle)}</div>
          <div class="meta-grid">
            <div>
              <div class="meta-label">Staff ID</div>
              <div class="meta-val mono">${escapeHtml(item.staffNumber)}</div>
            </div>
            <div>
              <div class="meta-label">${SVG_BUILDING}Department</div>
              <div class="meta-val">${escapeHtml(item.departmentName || "General")}</div>
            </div>
          </div>
        </div>
        ${status === "revoked" ? `<div class="watermark"><span>REVOKED</span></div>` : ""}
      </div>
      <div class="front-foot">
        <span class="inline-row" style="font-weight:600;color:#334155"><span style="color:#94a3b8;display:inline-flex">${SVG_BUILDING}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(item.legalEntityName)}</span></span>
        <span class="tag"><span style="color:#4f46e5;display:inline-flex">${SVG_SHIELD_CHECK}</span>OFFICIAL ID</span>
      </div>
    </div>
  `;
}

function renderCardBackHtml(item: IdCard): string {
  const url = verifyUrlFor(item);
  const logoSrc = resolveAbsUrl(item.logoUrl || DEFAULT_BRAND_LOGO)!;
  const isDefaultLogo = !item.logoUrl || item.logoUrl.startsWith("/brand/");
  const qr = url ? qrSvg(url, 96) : `<div style="width:22mm;height:22mm;display:flex;align-items:center;justify-content:center;font-size:2mm;color:#94a3b8;text-align:center">Unissued</div>`;
  const contactLine = [item.companyPhone, item.companyEmail].filter(Boolean).join(" · ");

  return `
    <div class="card">
      <div class="back-head">
        <div class="back-brand">
          <div class="back-logo-box${isDefaultLogo ? " logo-mark" : ""}"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(isDefaultLogo ? "Centra" : item.entityName)}" /></div>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Emergency &amp; Verification</span>
        </div>
        <span class="mono" style="flex-shrink:0">${escapeHtml(item.staffNumber)}</span>
      </div>
      <div class="back-body">
        <div class="back-left">
          <div class="emerg-row">
            <div class="blood-box">
              <div class="blood-lbl">${SVG_DROPLET}Blood</div>
              <div class="blood-val">${escapeHtml(item.card?.bloodGroup || "–")}</div>
            </div>
            <div class="phone-box">
              <div class="phone-lbl">${SVG_PHONE}Emergency Phone</div>
              <div class="phone-val mono">${escapeHtml(item.card?.emergencyPhone || "Not recorded")}</div>
            </div>
          </div>
          <div class="return-box">
            <strong>If found, please return to:</strong>
            <div class="inline-row" style="color:#334155;font-weight:600"><span style="color:#94a3b8;display:inline-flex">${SVG_BUILDING}</span><span>${escapeHtml(item.legalEntityName)}</span></div>
            ${item.companyAddress ? `<div>${escapeHtml(item.companyAddress)}</div>` : ""}
            ${contactLine ? `<div>${escapeHtml(contactLine)}</div>` : ""}
          </div>
        </div>
        <div class="qr-col">
          <div class="qr-box">${qr}</div>
          <div class="qr-cap">Scan to verify</div>
        </div>
      </div>
      <div class="back-foot">Property of ${escapeHtml(item.legalEntityName)}. Non-transferable.</div>
    </div>
  `;
}

function openPrintDocument(title: string, bodyHtml: string, extraCss: string) {
  const win = window.open("", "_blank", "width=960,height=720");
  if (!win) {
    toast("Please allow pop-ups in your browser to print ID cards.", "warn");
    return;
  }
  win.document.open();
  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${PRINT_CARD_CSS}\n${extraCss}</style>
</head>
<body>
  ${bodyHtml}
  <script>
    (function () {
      var imgs = Array.prototype.slice.call(document.images || []);
      var remaining = imgs.filter(function (img) { return !img.complete; }).length;
      function go() { setTimeout(function () { window.focus(); window.print(); }, 180); }
      if (remaining === 0) { go(); return; }
      var done = 0;
      function check() { done++; if (done >= remaining) go(); }
      imgs.forEach(function (img) {
        if (!img.complete) { img.onload = check; img.onerror = check; }
      });
      setTimeout(go, 2500);
    })();
  </script>
</body>
</html>`);
  win.document.close();
}

/** Print a single CR80 PVC card (Page 1 = Front, Page 2 = Back). */
export function printSingleIdCard(item: IdCard) {
  const extraCss = `
    @page { size: 85.6mm 53.98mm; margin: 0; }
    .cr80-page { width: 85.6mm; height: 53.98mm; page-break-after: always; break-after: page; }
    .cr80-page:last-child { page-break-after: auto; break-after: auto; }
    .card { border: none; border-radius: 0; }
  `;
  const html = `
    <div class="cr80-page">${renderCardFrontHtml(item)}</div>
    <div class="cr80-page">${renderCardBackHtml(item)}</div>
  `;
  openPrintDocument(`Staff ID: ${item.fullName} (${item.staffNumber})`, html, extraCss);
}

/** Print selected staff ID cards on A4 sheet(s) with subtle crop/cut marks (4 front+back pairs per page). */
export function printBatchIdCardsA4(items: IdCard[]) {
  if (!items.length) return;
  const extraCss = `
    @page { size: A4 portrait; margin: 10mm; }
    body { padding: 0; }
    .sheet {
      width: 190mm;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 7mm;
      page-break-after: always;
      break-after: page;
    }
    .sheet:last-child { page-break-after: auto; break-after: auto; }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      font-size: 2.6mm;
      color: #64748b;
      border-bottom: 0.2mm solid #e2e8f0;
      padding-bottom: 1.5mm;
    }
    .pair-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .crop-wrap {
      position: relative;
      padding: 2.5mm;
    }
    /* Subtle precision crop marks at all four corners */
    .crop-wrap::before,
    .crop-wrap::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    .crop-mark {
      position: absolute;
      width: 3.5mm;
      height: 3.5mm;
      pointer-events: none;
    }
    .cm-tl { top: 0; left: 0; border-top: 0.25mm solid #94a3b8; border-left: 0.25mm solid #94a3b8; }
    .cm-tr { top: 0; right: 0; border-top: 0.25mm solid #94a3b8; border-right: 0.25mm solid #94a3b8; }
    .cm-bl { bottom: 0; left: 0; border-bottom: 0.25mm solid #94a3b8; border-left: 0.25mm solid #94a3b8; }
    .cm-br { bottom: 0; right: 0; border-bottom: 0.25mm solid #94a3b8; border-right: 0.25mm solid #94a3b8; }
  `;

  const wrapCrop = (inner: string) => `
    <div class="crop-wrap">
      <span class="crop-mark cm-tl"></span>
      <span class="crop-mark cm-tr"></span>
      <span class="crop-mark cm-bl"></span>
      <span class="crop-mark cm-br"></span>
      ${inner}
    </div>
  `;

  const pages: string[] = [];
  const perPage = 4;
  for (let i = 0; i < items.length; i += perPage) {
    const slice = items.slice(i, i + perPage);
    const pageNum = Math.floor(i / perPage) + 1;
    const totalPages = Math.ceil(items.length / perPage);
    const rowsHtml = slice
      .map(
        (item) => `
          <div class="pair-row">
            ${wrapCrop(renderCardFrontHtml(item))}
            ${wrapCrop(renderCardBackHtml(item))}
          </div>
        `,
      )
      .join("");
    pages.push(`
      <div class="sheet">
        <div class="sheet-header">
          <span>Staff ID cards: batch sheet (85.6 × 53.98 mm)</span>
          <span>Page ${pageNum} of ${totalPages} · ${items.length} staff</span>
        </div>
        ${rowsHtml}
      </div>
    `);
  }

  openPrintDocument(`Staff ID Cards Batch (${items.length})`, pages.join(""), extraCss);
}

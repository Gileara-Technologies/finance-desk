import type { IdCard } from "@finance-desk/contracts";
import { toast } from "@/lib/toast";
import { qrSvg } from "@finance-desk/core/qr";
import { Printer, RotateCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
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

// The card is laid out on an 856 x 540 grid (10 units per millimetre of an 85.6 x 53.98 mm CR80 card).
// On screen one unit is 1/8.56 of the card's width (container query units), in print it is 0.1 mm.
const NAVY = "#0a2a4a";
const NAVY_2 = "#0d3558";
const TEAL = "#1fd3d0";
const TEAL_DEEP = "#0e7a8c";
const CARD_BG = `linear-gradient(135deg, ${NAVY} 0%, ${NAVY_2} 45%, ${TEAL_DEEP} 120%)`;
const CIRCUIT_PATHS = `<g fill="none" stroke="currentColor" stroke-width="2"><path d="M40 60h120l40 40h110"/><path d="M0 200h90l30 30h160l40-40h80"/><path d="M60 330h70l40-40h140"/><path d="M200 540v-90l40-40h160"/><path d="M120 120v80"/><path d="M290 230v120l-30 30h-60"/></g><g fill="currentColor"><circle cx="160" cy="60" r="7"/><circle cx="310" cy="100" r="7"/><circle cx="120" cy="230" r="7"/><circle cx="400" cy="190" r="7"/><circle cx="170" cy="290" r="7"/><circle cx="310" cy="290" r="7"/><circle cx="400" cy="410" r="7"/><circle cx="200" cy="380" r="7"/></g>`;

const u = (n: number) => `${(n / 8.56).toFixed(3)}cqw`;
const clamp2: CSSProperties = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" };
const ellipsis: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const labelStyle: CSSProperties = { fontSize: u(15), letterSpacing: ".2em", textTransform: "uppercase", opacity: 0.78 };

/** The unit a person belongs to: their service or component unit, else their department, else the company. */
function unitOf(item: IdCard): string {
  return item.unitName || item.departmentName || item.entityName;
}

function CardShell({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn("relative aspect-[856/540] w-full overflow-hidden text-white shadow-lg select-none", className)}
      style={{ containerType: "inline-size", background: CARD_BG, borderRadius: u(36), fontFamily: '"Segoe UI", system-ui, sans-serif' }}
    >
      <svg
        viewBox="0 0 400 540"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 h-full w-auto"
        style={{ opacity: 0.09, color: "#bff6f4" }}
        dangerouslySetInnerHTML={{ __html: CIRCUIT_PATHS }}
      />
      <div className="absolute inset-0 flex flex-col" style={{ padding: `${u(44)} ${u(52)}` }}>
        {children}
      </div>
      <div className="absolute right-0 bottom-0 left-0" style={{ height: u(10), background: `linear-gradient(90deg, ${TEAL}, #7ceaf0)` }} />
    </div>
  );
}

function BrandRow({ item, sub }: { item: IdCard; sub: string }) {
  const logoSrc = address(item.logoUrl || DEFAULT_BRAND_LOGO);
  return (
    <div className="flex items-center" style={{ gap: u(22) }}>
      <div className="grid shrink-0 place-items-center bg-white" style={{ width: u(84), height: u(84), borderRadius: u(20) }}>
        <img src={logoSrc} alt={`${item.entityName} logo`} className="object-contain" style={{ width: u(60), height: u(60) }} />
      </div>
      <div className="min-w-0">
        <div style={{ ...ellipsis, fontWeight: 700, letterSpacing: ".42em", fontSize: u(30), textTransform: "uppercase" }}>{item.entityName}</div>
        <div style={{ fontSize: u(17), letterSpacing: ".22em", textTransform: "uppercase", opacity: 0.82, marginTop: u(6) }}>{sub}</div>
      </div>
    </div>
  );
}

/** CR80 front (85.6mm x 53.98mm): name, staff ID and unit only. */
export function IdCardFront({ item, className }: { item: IdCard; className?: string }) {
  const status = effectiveStatus(item);
  const photoSrc = item.photoUrl ? address(item.photoUrl) : null;
  return (
    <CardShell className={className}>
      <BrandRow item={item} sub="Staff identification" />
      <div className="grid flex-1 items-start" style={{ gridTemplateColumns: `1fr ${u(210)}`, gap: u(36), marginTop: u(34) }}>
        <div className="min-w-0">
          <div style={{ ...clamp2, fontSize: u(44), fontWeight: 700, lineHeight: 1.08, overflowWrap: "anywhere" }}>{item.fullName}</div>
          <div className="grid" style={{ gridTemplateColumns: "auto 1fr", columnGap: u(30), rowGap: u(14), marginTop: u(22) }}>
            <span style={{ ...labelStyle, alignSelf: "center" }}>Staff ID</span>
            <span style={{ ...ellipsis, fontSize: u(22), fontWeight: 600, fontFamily: "ui-monospace, Consolas, monospace" }}>{item.staffNumber}</span>
            <span style={{ ...labelStyle, alignSelf: "center" }}>Unit</span>
            <span style={{ ...ellipsis, fontSize: u(22), fontWeight: 600 }}>{unitOf(item)}</span>
          </div>
        </div>
        {photoSrc ? (
          <img src={photoSrc} alt={item.fullName} className="object-cover" style={{ width: u(210), height: u(270), borderRadius: u(22), border: `${u(3)} solid rgba(255,255,255,.7)` }} />
        ) : (
          <div
            className="grid place-items-center"
            role="img"
            aria-label={`Initials ${initialsOf(item.fullName)}`}
            style={{ width: u(210), height: u(270), borderRadius: u(22), border: `${u(3)} solid rgba(255,255,255,.7)`, background: "rgba(255,255,255,.12)", fontSize: u(64), fontWeight: 700, letterSpacing: ".04em" }}
          >
            {initialsOf(item.fullName)}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between" style={{ gap: u(20), borderTop: `${u(2)} solid rgba(255,255,255,.22)`, paddingTop: u(16), fontSize: u(17), letterSpacing: ".16em", textTransform: "uppercase" }}>
        <span style={ellipsis}>{item.legalEntityName}</span>
        {status === "unissued" && <span style={{ ...ellipsis, flexShrink: 0 }}>Not yet issued</span>}
      </div>
      {status === "revoked" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" style={{ background: "rgba(10,42,74,.62)" }}>
          <span style={{ transform: "rotate(-12deg)", border: `${u(5)} solid #ff8a9b`, color: "#ffc2cb", padding: `${u(6)} ${u(28)}`, borderRadius: u(12), fontSize: u(54), fontWeight: 900, letterSpacing: ".2em" }}>REVOKED</span>
        </div>
      )}
    </CardShell>
  );
}

/** CR80 back: blood group, emergency contact, return address and the QR code, which is for emergencies only. */
export function IdCardBack({ item, className }: { item: IdCard; className?: string }) {
  const verifyUrl = verifyUrlFor(item);
  const qrMarkup = useMemo(() => (verifyUrl ? qrSvg(verifyUrl, 108) : null), [verifyUrl]);
  const contact = [item.companyPhone, item.companyEmail].filter(Boolean).join(" · ");
  const box: CSSProperties = { border: `${u(2)} solid rgba(255,255,255,.3)`, borderRadius: u(18), padding: `${u(14)} ${u(18)}` };
  return (
    <CardShell className={className}>
      <div className="grid flex-1 items-center" style={{ gridTemplateColumns: `1fr ${u(250)}`, gap: u(40), margin: `${u(-4)} 0` }}>
        <div className="grid min-w-0" style={{ gap: u(20) }}>
          <div className="grid" style={{ gridTemplateColumns: `${u(150)} 1fr`, gap: u(20) }}>
            <div style={box}>
              <span className="block" style={{ ...labelStyle, marginBottom: u(6) }}>Blood</span>
              <span style={{ fontSize: u(40), fontWeight: 700, lineHeight: 1 }}>{item.card?.bloodGroup || "Not recorded"}</span>
            </div>
            <div className="min-w-0" style={box}>
              <span className="block" style={{ ...labelStyle, marginBottom: u(6) }}>Emergency contact</span>
              <span className="block" style={{ ...ellipsis, fontSize: u(22), fontWeight: 600 }}>{item.card?.emergencyPhone || "Not recorded"}</span>
            </div>
          </div>
          <div style={{ fontSize: u(18), lineHeight: 1.35 }}>
            <b className="block" style={{ fontSize: u(19), marginBottom: u(4) }}>If found, please return to:</b>
            <div style={ellipsis}>{item.legalEntityName}</div>
            {item.companyAddress && <div style={clamp2}>{item.companyAddress}</div>}
            {contact && <div style={ellipsis}>{contact}</div>}
          </div>
        </div>
        <div className="flex flex-col items-center" style={{ gap: u(14) }}>
          {qrMarkup ? (
            <div className="overflow-hidden bg-white [&>svg]:block [&>svg]:h-full [&>svg]:w-full" style={{ borderRadius: u(18), padding: u(12), width: u(230), height: u(230) }} dangerouslySetInnerHTML={{ __html: qrMarkup }} />
          ) : (
            <div className="grid place-items-center bg-white text-center" style={{ borderRadius: u(18), padding: u(12), width: u(230), height: u(230), color: "#4a5d70", fontSize: u(18) }}>
              Issue the card to create its QR code
            </div>
          )}
          <div style={{ fontSize: u(17), letterSpacing: ".16em", maxWidth: u(230), lineHeight: 1.3, textTransform: "uppercase", fontWeight: 600, textAlign: "center" }}>For emergencies only</div>
        </div>
      </div>
      <div style={{ ...ellipsis, textAlign: "center", fontSize: u(17), letterSpacing: ".1em", textTransform: "uppercase", opacity: 0.85, borderTop: `${u(2)} solid rgba(255,255,255,.22)`, paddingTop: u(14) }}>
        Property of {item.legalEntityName}
      </div>
    </CardShell>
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
          Active virtual ID. The QR code on the back is for emergencies only.
        </p>
      )}
    </div>
  );
}

// ---- Standalone CR80 & A4 Batch Print Helpers ----

// Print uses the same 856 x 540 grid at 0.1 mm per unit, so the printed card matches the screen.
const mm = (n: number) => `${(n / 10).toFixed(2)}mm`;
const PRINT_CARD_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body { font-family: "Segoe UI", system-ui, sans-serif; background: #fff; }
  .card { position: relative; width: 85.6mm; height: 53.98mm; border-radius: ${mm(36)}; overflow: hidden; color: #fff; background: ${CARD_BG}; line-height: 1.25; }
  .card * { min-width: 0; }
  .circuit { position: absolute; right: 0; top: 0; height: 100%; width: auto; opacity: .09; color: #bff6f4; }
  .pad { position: absolute; inset: 0; padding: ${mm(44)} ${mm(52)}; display: flex; flex-direction: column; }
  .accent { position: absolute; left: 0; right: 0; bottom: 0; height: ${mm(10)}; background: linear-gradient(90deg, ${TEAL}, #7ceaf0); }
  .brand { display: flex; align-items: center; gap: ${mm(22)}; }
  .tile { width: ${mm(84)}; height: ${mm(84)}; border-radius: ${mm(20)}; background: #fff; display: grid; place-items: center; flex: none; }
  .tile img { width: ${mm(60)}; height: ${mm(60)}; object-fit: contain; display: block; }
  .word { font-weight: 700; letter-spacing: .42em; font-size: ${mm(30)}; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: ${mm(17)}; letter-spacing: .22em; text-transform: uppercase; opacity: .82; margin-top: ${mm(6)}; }
  .main { display: grid; grid-template-columns: 1fr ${mm(210)}; gap: ${mm(36)}; margin-top: ${mm(34)}; flex: 1; align-items: start; }
  .name { font-size: ${mm(44)}; font-weight: 700; line-height: 1.08; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .facts { display: grid; grid-template-columns: auto 1fr; column-gap: ${mm(30)}; row-gap: ${mm(14)}; margin-top: ${mm(22)}; }
  .k { font-size: ${mm(15)}; letter-spacing: .2em; text-transform: uppercase; opacity: .78; align-self: center; display: block; }
  .v { font-size: ${mm(22)}; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mono { font-family: ui-monospace, Consolas, monospace; }
  .photo { width: ${mm(210)}; height: ${mm(270)}; border-radius: ${mm(22)}; border: ${mm(3)} solid rgba(255,255,255,.7); object-fit: cover; background: rgba(255,255,255,.12); display: grid; place-items: center; font-size: ${mm(64)}; font-weight: 700; letter-spacing: .04em; }
  .foot { display: flex; justify-content: space-between; align-items: center; gap: ${mm(20)}; border-top: ${mm(2)} solid rgba(255,255,255,.22); padding-top: ${mm(16)}; font-size: ${mm(17)}; letter-spacing: .16em; text-transform: uppercase; }
  .foot span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .watermark { position: absolute; inset: 0; background: rgba(10,42,74,.62); display: flex; align-items: center; justify-content: center; }
  .watermark span { transform: rotate(-12deg); border: ${mm(5)} solid #ff8a9b; color: #ffc2cb; padding: ${mm(6)} ${mm(28)}; border-radius: ${mm(12)}; font-size: ${mm(54)}; font-weight: 900; letter-spacing: .2em; }
  .bgrid { display: grid; grid-template-columns: 1fr ${mm(250)}; gap: ${mm(40)}; flex: 1; align-items: center; margin: ${mm(-4)} 0; }
  .stack { display: grid; gap: ${mm(20)}; }
  .pair { display: grid; grid-template-columns: ${mm(150)} 1fr; gap: ${mm(20)}; }
  .box { border: ${mm(2)} solid rgba(255,255,255,.3); border-radius: ${mm(18)}; padding: ${mm(14)} ${mm(18)}; }
  .box .k { margin-bottom: ${mm(6)}; }
  .big { font-size: ${mm(40)}; font-weight: 700; line-height: 1; }
  .ret { font-size: ${mm(18)}; line-height: 1.35; }
  .ret b { display: block; font-size: ${mm(19)}; margin-bottom: ${mm(4)}; }
  .ret div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ret div.wrap { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .qrcol { display: flex; flex-direction: column; align-items: center; gap: ${mm(14)}; }
  .qrbox { background: #fff; border-radius: ${mm(18)}; padding: ${mm(12)}; width: ${mm(230)}; height: ${mm(230)}; line-height: 0; }
  .qrbox svg { display: block; width: 100%; height: 100%; }
  .qrnone { display: grid; place-items: center; text-align: center; color: #4a5d70; font-size: ${mm(18)}; line-height: 1.2; }
  .cap { font-size: ${mm(17)}; letter-spacing: .16em; max-width: ${mm(230)}; line-height: 1.3; text-transform: uppercase; font-weight: 600; text-align: center; }
  .prop { text-align: center; font-size: ${mm(17)}; letter-spacing: .1em; text-transform: uppercase; opacity: .85; border-top: ${mm(2)} solid rgba(255,255,255,.22); padding-top: ${mm(14)}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

function cardFrame(inner: string): string {
  return `<div class="card"><svg class="circuit" viewBox="0 0 400 540" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${CIRCUIT_PATHS}</svg>${inner}<div class="accent"></div></div>`;
}

function brandHtml(item: IdCard, sub: string): string {
  const logoSrc = resolveAbsUrl(item.logoUrl || DEFAULT_BRAND_LOGO)!;
  return `<div class="brand"><div class="tile"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(item.entityName)} logo" /></div><div style="min-width:0"><div class="word">${escapeHtml(item.entityName)}</div><div class="sub">${sub}</div></div></div>`;
}

function renderCardFrontHtml(item: IdCard): string {
  const status = effectiveStatus(item);
  const photoSrc = resolveAbsUrl(item.photoUrl);
  const photo = photoSrc
    ? `<img class="photo" src="${escapeHtml(photoSrc)}" alt="${escapeHtml(item.fullName)}" />`
    : `<div class="photo" role="img" aria-label="Initials ${escapeHtml(initialsOf(item.fullName))}">${escapeHtml(initialsOf(item.fullName))}</div>`;
  return cardFrame(`
    <div class="pad">
      ${brandHtml(item, "Staff identification")}
      <div class="main">
        <div><div class="name">${escapeHtml(item.fullName)}</div>
          <div class="facts"><span class="k">Staff ID</span><span class="v mono">${escapeHtml(item.staffNumber)}</span><span class="k">Unit</span><span class="v">${escapeHtml(unitOf(item))}</span></div>
        </div>
        ${photo}
      </div>
      <div class="foot"><span>${escapeHtml(item.legalEntityName)}</span>${status === "unissued" ? "<span>Not yet issued</span>" : ""}</div>
    </div>
    ${status === "revoked" ? `<div class="watermark"><span>REVOKED</span></div>` : ""}`);
}

function renderCardBackHtml(item: IdCard): string {
  const url = verifyUrlFor(item);
  const qr = url ? qrSvg(url, 108) : `<div class="qrnone">Issue the card to create its QR code</div>`;
  const contact = [item.companyPhone, item.companyEmail].filter(Boolean).join(" · ");
  return cardFrame(`
    <div class="pad">
      <div class="bgrid">
        <div class="stack">
          <div class="pair">
            <div class="box"><span class="k">Blood</span><span class="big">${escapeHtml(item.card?.bloodGroup || "Not recorded")}</span></div>
            <div class="box"><span class="k">Emergency contact</span><div class="v">${escapeHtml(item.card?.emergencyPhone || "Not recorded")}</div></div>
          </div>
          <div class="ret"><b>If found, please return to:</b>
            <div>${escapeHtml(item.legalEntityName)}</div>
            ${item.companyAddress ? `<div class="wrap">${escapeHtml(item.companyAddress)}</div>` : ""}
            ${contact ? `<div>${escapeHtml(contact)}</div>` : ""}
          </div>
        </div>
        <div class="qrcol"><div class="qrbox">${qr}</div><div class="cap">For emergencies only</div></div>
      </div>
      <div class="prop">Property of ${escapeHtml(item.legalEntityName)}</div>
    </div>`);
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

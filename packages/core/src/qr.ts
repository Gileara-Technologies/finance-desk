// A QR code as an SVG, for setting up an authenticator app by scanning instead of typing the key.
// Uses qrcode-generator (MIT, Kazuhiko Arase) for the encoding; drawing is ours.
import qrcode from "qrcode-generator";

/** The dark modules of a QR code for `text`, error correction M. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** An SVG with a 4-module quiet zone, black on white, sized by `px`. */
export function qrSvg(text: string, px = 200): string {
  const m = qrMatrix(text);
  const n = m.length + 8;
  let path = "";
  m.forEach((row, r) => row.forEach((dark, c) => {
    if (dark) path += `M${c + 4} ${r + 4}h1v1h-1z`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

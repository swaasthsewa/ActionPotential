// Booth_QR (task 15.1, AC-R2.2a, AC-R2.2b): the booth address as a QR code for the printed poster. Pure: no I/O, no React.
// Encoder: qrcode-generator (MIT, no dependencies; docs/decisions.md "Booth_QR library"). This module only asks it for the
// module matrix and draws the SVG path itself, so the page renders an inline <svg> with attributes and classes (the CSP
// forbids style attributes) and no HTML string from the library is ever injected.
import qrcode from "qrcode-generator";

/** Error correction M (about 15% of the code can be damaged) suits a printed poster that may be creased or partly covered. */
export const QR_ERROR_CORRECTION = "M" as const;
/** The QR standard asks for a light margin of four modules on every side; scanners fail more often without it. */
export const QR_QUIET_ZONE = 4;

export interface BoothQr {
  /** The exact text encoded, so the poster and the code can be compared. */
  text: string;
  /** Modules per side of the code itself, without the quiet zone (21 for version 1, plus 4 per version). */
  moduleCount: number;
  /** Side of the SVG viewBox in modules: moduleCount plus the quiet zone on both sides. */
  size: number;
  /** One SVG path drawing every dark module, in viewBox units (one unit per module), offset by the quiet zone. */
  path: string;
  /** Row-major module matrix without the quiet zone (true = dark), for tests and for other renderers. */
  modules: boolean[][];
}

/** Encodes `text` (byte mode, UTF-8) with the smallest version that fits. Returns null when it cannot be encoded. */
export function boothQr(text: string): BoothQr | null {
  if (text === "") return null;
  let qr: ReturnType<typeof qrcode>;
  try {
    qr = qrcode(0, QR_ERROR_CORRECTION);
    // The library's byte mode keeps the low 8 bits of each char code, so pass the UTF-8 bytes as a binary string.
    qr.addData(String.fromCharCode(...new TextEncoder().encode(text)), "Byte");
    qr.make();
  } catch {
    return null;
  }
  const n = qr.getModuleCount();
  const modules: boolean[][] = [];
  for (let r = 0; r < n; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
    modules.push(row);
  }
  return { text, moduleCount: n, size: n + 2 * QR_QUIET_ZONE, path: modulesPath(modules, QR_QUIET_ZONE), modules };
}

/** Draws each horizontal run of dark modules as one rectangle: "M x y h w v 1 h -w z". */
export function modulesPath(modules: boolean[][], offset: number): string {
  const parts: string[] = [];
  modules.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) c++;
      const w = c - start;
      parts.push(`M${start + offset} ${r + offset}h${w}v1h-${w}z`);
    }
  });
  return parts.join("");
}

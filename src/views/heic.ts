// HEIC photos in Expo Mode (CR-01 task 40.1; CR1-R15.1, CR-U05, AC-R29.6). Pure and browser-safe, so the decisions are unit
// tested and components/expo-capture.tsx only does the canvas work. iPhones save HEIC by default. The phone first tries to
// decode the photo itself (createImageBitmap) and export a JPEG from a canvas; only when its browser cannot decode HEIC does
// Expo Mode ask for a JPEG photo. The server never stores HEIC: its sniff (src/modules/upload) refuses it.

/** ISO-BMFF major brands of HEIC and HEIF stills and sequences. `msf1` is the HEIF image-sequence brand. */
export const HEIC_BRANDS: readonly string[] = ["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1"];

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Quality of the JPEG made from a HEIC photo. */
export const HEIC_JPEG_QUALITY = 0.9;
/** Quality of the JPEG made when a photo over 10 MB is scaled down (the rule that was here before). */
export const SCALED_JPEG_QUALITY = 0.85;
/** The longest edge of a scaled-down photo: still sharp enough for the card reader. */
export const SCALED_EDGE = 2000;

export const HEIC_REFUSED =
  "Use a JPEG photo. This phone's browser cannot read HEIC photos, so set the camera to Most Compatible (JPEG) and take it again.";
export const NOT_A_PHOTO = "Use a JPEG or PNG photo. This file is not one, so it cannot be read.";
export const PHOTO_TOO_LARGE = "This photo is still over 10 MB after scaling it down. Take it again at a lower resolution.";

/** The major brand of an ISO-BMFF file (bytes 8 to 11 after "ftyp" at 4 to 7), or null. */
export function majorBrand(head: Uint8Array): string | null {
  if (head.length < 12) return null;
  if (String.fromCharCode(head[4]!, head[5]!, head[6]!, head[7]!) !== "ftyp") return null;
  return String.fromCharCode(head[8]!, head[9]!, head[10]!, head[11]!);
}

export interface PhotoFacts {
  /** The declared MIME type; phones sometimes send none. */
  type: string;
  name: string;
  /** The first 12 bytes or more. */
  head: Uint8Array;
}

export type PhotoKind = "heic" | "jpeg_or_png" | "other";

/** HEIC by type, extension or content; JPEG or PNG by type (or no type); anything else is refused. */
export function classifyPhoto(f: PhotoFacts): PhotoKind {
  const brand = majorBrand(f.head);
  if (/^image\/hei[cf](-sequence)?$/i.test(f.type) || /\.(heic|heif)$/i.test(f.name) || (brand !== null && HEIC_BRANDS.includes(brand.toLowerCase()))) return "heic";
  if (f.type === "" || /^image\/(jpeg|png)$/i.test(f.type)) return "jpeg_or_png";
  return "other";
}

/** The canvas size for a decoded photo: its own size, or scaled so the longest edge is SCALED_EDGE. Never upscaled. */
export function canvasSize(width: number, height: number, scaled: boolean): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (!scaled) return { width: w, height: h };
  const k = Math.min(1, SCALED_EDGE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** The JPEG exports to try for a decoded HEIC photo, in order: full size at 0.9, then scaled to 2000 px at 0.9. */
export function heicExports(width: number, height: number): { width: number; height: number; quality: number }[] {
  const full = canvasSize(width, height, false);
  const small = canvasSize(width, height, true);
  const out = [{ ...full, quality: HEIC_JPEG_QUALITY }];
  if (small.width !== full.width || small.height !== full.height) out.push({ ...small, quality: HEIC_JPEG_QUALITY });
  return out;
}

export type HeicOutcome = { ok: true; exportIndex: number } | { ok: false; message: string };

/**
 * What the phone does after trying a HEIC photo. `decoded` is false when createImageBitmap (or the canvas) failed; `sizes`
 * are the byte sizes of the JPEGs made, in heicExports order (null for one that failed). The first one within 10 MB wins.
 */
export function heicOutcome(decoded: boolean, sizes: readonly (number | null)[]): HeicOutcome {
  if (!decoded) return { ok: false, message: HEIC_REFUSED };
  const i = sizes.findIndex((s) => s !== null && s > 0 && s <= MAX_PHOTO_BYTES);
  if (i >= 0) return { ok: true, exportIndex: i };
  return sizes.some((s) => s !== null && s > 0) ? { ok: false, message: PHOTO_TOO_LARGE } : { ok: false, message: HEIC_REFUSED };
}

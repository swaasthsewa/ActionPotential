// Photo preparation in the browser, shared by Expo Mode (components/expo-capture.tsx) and the card batch upload
// (components/expo/card-batch-upload.tsx). CR1-R15.1, AC-R29.6: a HEIC photo is decoded on the phone and exported as a JPEG
// from a canvas; only when this browser cannot decode HEIC is the user asked for a JPEG photo (src/views/heic.ts holds the
// rules and the words). A JPEG or PNG over 10 MB is scaled down to a JPEG first. Browser only: it uses createImageBitmap and
// canvas, so it is called from event handlers, never during render.
// CR-02 W3-E11 (CR2-R43.1): stitchSides puts the back of a card under its front in one JPEG (stitchLayout).
import { stitchLayout } from "../../src/modules/cards/sides.ts";
import { HEIC_REFUSED, MAX_PHOTO_BYTES, NOT_A_PHOTO, PHOTO_TOO_LARGE, SCALED_JPEG_QUALITY, canvasSize, classifyPhoto, heicExports, heicOutcome } from "../../src/views/heic.ts";

export function toJpeg(c: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", quality));
}

export function draw(bmp: ImageBitmap, size: { width: number; height: number }): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  c.width = size.width;
  c.height = size.height;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

/** CR1-R15.1: decode the HEIC photo on the phone and export a JPEG (0.9), scaled down when it would pass 10 MB. */
export async function heicToJpeg(f: File): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(f);
  } catch {
    // This browser cannot decode HEIC: ask for a JPEG photo (the only case that does).
  }
  if (!bmp) {
    const r = heicOutcome(false, []);
    return r.ok ? { ok: false, message: HEIC_REFUSED } : r;
  }
  const blobs: (Blob | null)[] = [];
  try {
    for (const plan of heicExports(bmp.width, bmp.height)) {
      const c = draw(bmp, plan);
      const b = c ? await toJpeg(c, plan.quality) : null;
      blobs.push(b);
      if (b && b.size > 0 && b.size <= MAX_PHOTO_BYTES) break;
    }
  } finally {
    bmp.close();
  }
  const r = heicOutcome(true, blobs.map((b) => (b ? b.size : null)));
  if (!r.ok) return r;
  const blob = blobs[r.exportIndex];
  return blob ? { ok: true, blob } : { ok: false, message: PHOTO_TOO_LARGE };
}

/** Scales a JPEG or PNG over 10 MB down to a JPEG in the browser. */
export async function fitPhoto(f: File): Promise<Blob> {
  if (f.size <= MAX_PHOTO_BYTES) return f;
  const bmp = await createImageBitmap(f);
  try {
    const c = draw(bmp, canvasSize(bmp.width, bmp.height, true));
    const b = c ? await toJpeg(c, SCALED_JPEG_QUALITY) : null;
    if (!b || b.size > MAX_PHOTO_BYTES) throw new Error("scale failed");
    return b;
  } finally {
    bmp.close();
  }
}

/** A card photo ready to send: a JPEG or PNG within 10 MB, or the words for why it cannot be used (Expo Mode's words). */
export async function preparePhoto(f: File): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
  const kind = classifyPhoto({ type: f.type, name: f.name, head });
  if (kind === "other") return { ok: false, message: NOT_A_PHOTO };
  if (kind === "heic") return heicToJpeg(f);
  try {
    return { ok: true, blob: await fitPhoto(f) };
  } catch {
    return { ok: false, message: PHOTO_TOO_LARGE };
  }
}

/**
 * The front and the back of a card as one JPEG within 10 MB: front above, back below, each in a slot of the same size on white
 * (stitchLayout), so the capture job knows each side by where its text is. Throws when this browser cannot draw it.
 */
export async function stitchSides(front: Blob, back: Blob): Promise<Blob> {
  const [f, b] = await Promise.all([createImageBitmap(front), createImageBitmap(back)]);
  try {
    const plan = stitchLayout(f, b);
    const c = document.createElement("canvas");
    c.width = plan.width;
    c.height = plan.height;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(f, plan.front.x, plan.front.y, plan.front.width, plan.front.height);
    ctx.drawImage(b, plan.back.x, plan.back.y, plan.back.width, plan.back.height);
    for (const quality of [0.9, SCALED_JPEG_QUALITY, 0.7]) {
      const blob = await toJpeg(c, quality);
      if (blob && blob.size > 0 && blob.size <= MAX_PHOTO_BYTES) return blob;
    }
    throw new Error("too large");
  } finally {
    f.close();
    b.close();
  }
}

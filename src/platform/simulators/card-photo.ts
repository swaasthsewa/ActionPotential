// Synthetic business-card photos (Sandbox_Mode only), for the browser specs, the gallery (tasks 21.1, 32.2) and the demo seed's
// kept card (CR1-R49.1). A real PNG (so the card review screen shows an image) with six grey text lines laid out where the Vision
// Simulator puts its regions (cardLineBox). The Simulator (cards.ts) picks the card it reads by the first byte of the photo's
// SHA-256, so `cardPhoto(card)` tries a random tEXt chunk until the hash picks the wanted card.
// Lives in src/ because app code (the demo copy writer) cannot import from scripts/; scripts/lib/card-photo.ts re-exports it.
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/** Where line `i` (0 to 5, top to bottom) of a card photo sits, as fractions of the image: the Vision Simulator's region layout. */
export const cardLineBox = (i: number): { x: number; y: number; width: number; height: number } => ({ x: 0.08, y: 0.12 + i * 0.13, width: 0.8, height: 0.1 });

/** A real PNG that looks like a business card: six grey text lines where the Vision Simulator puts its regions. */
export function cardPng(nonce: Buffer): Buffer {
  const w = 420;
  const h = 240;
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3, 0xff);
    for (let x = 0; x < w; x++) {
      const border = x < 3 || y < 3 || x >= w - 3 || y >= h - 3;
      const fy = y / h;
      const line = Math.floor((fy - 0.12) / 0.13);
      const inLine = line >= 0 && line < 6 && fy - 0.12 - line * 0.13 > 0.025 && fy - 0.12 - line * 0.13 < 0.075;
      const ink = inLine && x / w > 0.08 && x / w < 0.08 + (line === 0 ? 0.55 : 0.75 - line * 0.06);
      const v = border ? 0x55 : ink ? (line === 0 ? 0x22 : 0x66) : 0xff;
      row[1 + x * 3] = v;
      row[2 + x * 3] = v;
      row[3 + x * 3] = border ? 0x77 : v;
    }
    row[0] = 0;
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("tEXt", Buffer.concat([Buffer.from("Comment\0", "latin1"), Buffer.from(nonce.toString("hex"), "latin1")])),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * A unique card photo. With `card`, the photo is one the Vision Simulator reads as that entry of SIMULATED_CARDS
 * (src/platform/simulators/cards.ts picks by the first byte of the photo's SHA-256): 5 is "Suresh Pillai", who has a phone
 * and no email, so his follow-up goes by WhatsApp.
 */
export function cardPhoto(card?: number): { name: string; mimeType: string; buffer: Buffer } {
  for (;;) {
    const png = cardPng(randomBytes(12));
    if (card === undefined || createHash("sha256").update(png).digest()[0] % 6 === card) return { name: "card.png", mimeType: "image/png", buffer: png };
  }
}

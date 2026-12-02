// A real PNG of a badge with a QR code, for the Badge QR browser spec (CR-01 task 50.2, AC-R3.6). The code is drawn with
// qrcode-generator (MIT, already a dependency for the booth QR), black on white with the 4-module quiet zone, on a white badge,
// so the phone's decoder (BarcodeDetector or jsqr) reads it as a camera photo of a badge would be read.
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import qrcode from "qrcode-generator";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const x of b) c = (crcTable[(c ^ x) & 0xff] as number) ^ (c >>> 8);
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

/** A greyscale PNG of a badge holding `text` as a QR code: 8 px per module, a 4-module quiet zone and a white margin. */
export function qrBadgePng(text: string): Buffer {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const scale = 8;
  const quiet = 4;
  const margin = 24;
  const side = (n + quiet * 2) * scale + margin * 2;
  const rows: Buffer[] = [];
  for (let y = 0; y < side; y++) {
    const row = Buffer.alloc(1 + side, 0xff);
    row[0] = 0;
    for (let x = 0; x < side; x++) {
      const mx = Math.floor((x - margin) / scale) - quiet;
      const my = Math.floor((y - margin) / scale) - quiet;
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.isDark(my, mx);
      // A thin grey badge border outside the quiet zone, as a lanyard card would have.
      const border = x < 3 || y < 3 || x >= side - 3 || y >= side - 3;
      row[1 + x] = dark ? 0x00 : border ? 0x99 : 0xff;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    // A random comment, so each photo is a new file.
    chunk("tEXt", Buffer.concat([Buffer.from("Comment\0", "latin1"), Buffer.from(randomBytes(8).toString("hex"), "latin1")])),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const badgePhoto = (text: string) => ({ name: "badge.png", mimeType: "image/png", buffer: qrBadgePng(text) });

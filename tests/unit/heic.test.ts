// HEIC photos in Expo Mode (CR-01 task 40.1): CR1-R15.1, CR-U05, AC-R29.6. The decisions of src/views/heic.ts; the canvas work in
// components/expo-capture.tsx is covered by tests/e2e/expo.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canvasSize,
  classifyPhoto,
  HEIC_BRANDS,
  HEIC_JPEG_QUALITY,
  HEIC_REFUSED,
  heicExports,
  heicOutcome,
  majorBrand,
  MAX_PHOTO_BYTES,
  PHOTO_TOO_LARGE,
  SCALED_EDGE,
} from "../../src/views/heic.ts";
import { sniff } from "../../src/modules/upload/index.ts";

const ftyp = (brand: string): Uint8Array => new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test("the major brand is read from an ISO-BMFF header, and nothing else is mistaken for one", () => {
  assert.equal(majorBrand(ftyp("heic")), "heic");
  assert.equal(majorBrand(ftyp("msf1")), "msf1");
  assert.equal(majorBrand(PNG), null);
  assert.equal(majorBrand(new Uint8Array(4)), null);
});

test("HEIC is found by type, by extension, or by content, including the msf1 sequence brand (CR1-R15.1)", () => {
  assert.ok(HEIC_BRANDS.includes("msf1") && HEIC_BRANDS.includes("mif1") && HEIC_BRANDS.includes("heic"));
  for (const brand of ["heic", "heix", "hevc", "mif1", "msf1", "MSF1"]) {
    assert.equal(classifyPhoto({ type: "", name: "card.jpg", head: ftyp(brand) }), "heic", brand);
  }
  assert.equal(classifyPhoto({ type: "image/heic", name: "x", head: PNG }), "heic");
  assert.equal(classifyPhoto({ type: "image/heif-sequence", name: "x", head: PNG }), "heic");
  assert.equal(classifyPhoto({ type: "", name: "IMG_0001.HEIC", head: PNG }), "heic");
  assert.equal(classifyPhoto({ type: "", name: "IMG_0001.heif", head: PNG }), "heic");
});

test("JPEG, PNG and an untyped file pass; any other type is refused", () => {
  assert.equal(classifyPhoto({ type: "image/jpeg", name: "a.jpg", head: PNG }), "jpeg_or_png");
  assert.equal(classifyPhoto({ type: "image/png", name: "a.png", head: PNG }), "jpeg_or_png");
  assert.equal(classifyPhoto({ type: "", name: "a", head: PNG }), "jpeg_or_png");
  assert.equal(classifyPhoto({ type: "image/gif", name: "a.gif", head: PNG }), "other");
  assert.equal(classifyPhoto({ type: "application/pdf", name: "a.pdf", head: PNG }), "other");
});

test("the server sniff and the phone agree that msf1 is HEIC", () => {
  assert.equal(sniff(ftyp("msf1")), "heic");
  assert.equal(sniff(ftyp("mif1")), "heic");
});

test("a decoded HEIC photo is exported at full size first, then scaled to the 2000 px edge, both at quality 0.9", () => {
  assert.deepEqual(heicExports(4032, 3024), [
    { width: 4032, height: 3024, quality: HEIC_JPEG_QUALITY },
    { width: SCALED_EDGE, height: 1500, quality: HEIC_JPEG_QUALITY },
  ]);
  assert.equal(HEIC_JPEG_QUALITY, 0.9);
  // A small photo is never upscaled, so there is only one export to try.
  assert.deepEqual(heicExports(1200, 900), [{ width: 1200, height: 900, quality: 0.9 }]);
  assert.deepEqual(canvasSize(3000, 6000, true), { width: 1000, height: 2000 });
  assert.deepEqual(canvasSize(0, 0, false), { width: 1, height: 1 });
});

test("only a photo the phone cannot decode asks for a JPEG photo; a decoded one uses the first export within 10 MB", () => {
  assert.deepEqual(heicOutcome(false, []), { ok: false, message: HEIC_REFUSED });
  assert.match(HEIC_REFUSED, /^Use a JPEG photo\./);
  assert.deepEqual(heicOutcome(true, [2_000_000]), { ok: true, exportIndex: 0 });
  assert.deepEqual(heicOutcome(true, [MAX_PHOTO_BYTES + 1, 3_000_000]), { ok: true, exportIndex: 1 });
  assert.deepEqual(heicOutcome(true, [null, 3_000_000]), { ok: true, exportIndex: 1 }, "a canvas too large for the phone falls back to the scaled one");
  assert.deepEqual(heicOutcome(true, [MAX_PHOTO_BYTES + 1, MAX_PHOTO_BYTES + 1]), { ok: false, message: PHOTO_TOO_LARGE });
  assert.deepEqual(heicOutcome(true, [null, null]), { ok: false, message: HEIC_REFUSED }, "no JPEG could be made at all");
  assert.deepEqual(heicOutcome(true, [0]), { ok: false, message: HEIC_REFUSED }, "an empty export is not a photo");
});

test("every refusal gives its reason in plain words, with no exclamation mark", () => {
  for (const m of [HEIC_REFUSED, PHOTO_TOO_LARGE]) {
    assert.ok(!m.includes("!"));
    assert.ok(m.length > 40);
  }
});

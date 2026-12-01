// Task 15.1 Booth_QR (AC-R2.2a, AC-R2.2b): the poster's QR code encodes exactly the booth address, with a quiet zone, and
// decodes back with an independent reader (tests/unit/qr-decode.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boothQr, modulesPath, QR_QUIET_ZONE } from "../../src/views/booth-qr.ts";
import { boothUrl, eventToken } from "../../src/views/events.ts";
import { readQr } from "./qr-decode.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const KEY = "test-master-key-not-a-secret";

test("a booth address decodes back to itself, at level M", () => {
  const url = boothUrl("https://app.example", eventToken(KEY, WS, "77777777-7777-4777-8777-777777777777").token);
  const q = boothQr(url);
  assert.ok(q);
  const read = readQr(q.modules);
  assert.equal(read.text, url);
  assert.equal(read.ecLevel, "M");
  assert.equal(q.text, url);
});

test("many booth addresses and base URLs round-trip, across versions and masks", () => {
  const bases = ["https://app.example", "http://localhost:3000", "https://ap.203-0-113-10.sslip.io", "https://booth.events.example.com/sub/path/"];
  const masks = new Set<number>();
  const versions = new Set<number>();
  for (const base of bases)
    for (let i = 0; i < 25; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const url = boothUrl(base, eventToken(KEY, WS, id).token);
      const q = boothQr(url);
      assert.ok(q, url);
      const read = readQr(q.modules);
      assert.equal(read.text, url);
      masks.add(read.mask);
      versions.add(read.version);
    }
  assert.ok(masks.size >= 3, `several masks exercised (${[...masks].join(",")})`);
  assert.ok(versions.size >= 2, `several versions exercised (${[...versions].join(",")})`);
});

test("UTF-8 text survives byte mode", () => {
  const text = "https://app.example/c/e/caf\u00e9";
  assert.equal(readQr(boothQr(text)!.modules).text, text);
});

test("size and quiet zone: the viewBox is the code plus four light modules on every side", () => {
  const q = boothQr("https://app.example/c/e/AAAAAAAAAAAAAAAAAAAAAA")!;
  assert.equal(QR_QUIET_ZONE, 4);
  assert.equal((q.moduleCount - 17) % 4, 0, "a valid QR side length");
  assert.equal(q.modules.length, q.moduleCount);
  assert.equal(q.size, q.moduleCount + 8);
  // Every rectangle lies inside the code area, never in the quiet zone.
  for (const m of q.path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    assert.ok(x >= 4 && y >= 4 && x + w <= q.size - 4 && y + 1 <= q.size - 4, m[0]);
  }
  // The top-left finder's first row is seven dark modules starting at the quiet-zone offset.
  assert.ok(q.path.startsWith("M4 4h7v1h-7z"));
});

test("the path draws exactly the dark modules", () => {
  const grid = [
    [true, true, false],
    [false, false, false],
    [true, false, true],
  ];
  assert.equal(modulesPath(grid, 4), "M4 4h2v1h-2zM4 6h1v1h-1zM6 6h1v1h-1z");
  const q = boothQr("https://app.example/c/e/x")!;
  const dark = q.modules.flat().filter(Boolean).length;
  const drawn = [...q.path.matchAll(/h(\d+)v1/g)].reduce((a, m) => a + Number(m[1]), 0);
  assert.equal(drawn, dark);
});

test("the path holds only drawing commands and numbers, so nothing from the URL reaches the SVG markup", () => {
  const q = boothQr('https://app.example/c/e/"><script>x</script>')!;
  assert.match(q.path, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
});

test("empty or oversized text gives no image, and the poster falls back to the printed address", () => {
  assert.equal(boothQr(""), null);
  assert.equal(boothQr("x".repeat(3000)), null);
});

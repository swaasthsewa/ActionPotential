// Stitch_Board geometry (CR-01 task 25.1): CR1-R33.2; Addendum 15.14 D3 "Centre: the SVG". 1 to 4 sources, the hub, the
// synapse and the output axon on the fixed 460 x 150 viewBox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AXON_PATH, HUB, SYNAPSE, VIEWBOX, initials, veinPath, veinYs, veins } from "../../src/views/stitch-geometry.ts";

test("the viewBox, hub and synapse are the D3 values", () => {
  assert.deepEqual(VIEWBOX, { width: 460, height: 150 });
  assert.deepEqual(HUB, { cx: 230, cy: 75, r: 24 });
  assert.deepEqual(SYNAPSE, { cx: 350, cy: 75, r: 14 });
  assert.equal(AXON_PATH, "M 254,75 C 310,75 350,75 445,75");
  // The axon leaves the hub's right edge and passes through the synapse.
  assert.equal(HUB.cx + HUB.r, 254);
});

test("one source sits on the hub's level; two, three and four are spread evenly from y 18 to y 132", () => {
  assert.deepEqual(veinYs(1), [75]);
  assert.deepEqual(veinYs(2), [18, 132]);
  assert.deepEqual(veinYs(3), [18, 75, 132]);
  assert.deepEqual(veinYs(4), [18, 55, 95, 132]);
  for (let n = 1; n <= 4; n++) {
    const ys = veinYs(n);
    assert.equal(ys.length, n);
    assert.ok(ys.every((y) => y >= 18 && y <= 132), `${n} sources stay inside the band`);
    assert.deepEqual([...ys].sort((a, b) => a - b), ys, "top to bottom");
  }
});

test("four sources use the approved design's four curves exactly", () => {
  assert.deepEqual(
    veins(4).map((v) => v.d),
    ["M 10,18 C 120,18 140,75 230,75", "M 10,55 C 120,55 150,75 230,75", "M 10,95 C 120,95 150,75 230,75", "M 10,132 C 120,132 140,75 230,75"],
  );
});

test("every vein starts at the left edge and ends on the hub centre, for 1 to 4 sources", () => {
  for (let n = 1; n <= 4; n++) {
    for (const v of veins(n)) {
      assert.match(v.d, new RegExp(`^M 10,${v.y} C 120,${v.y} (140|150),75 230,75$`));
    }
  }
  assert.equal(veinPath(75), "M 10,75 C 120,75 150,75 230,75");
});

test("counts outside 1 to 4 are clamped, and nothing draws for no source", () => {
  assert.deepEqual(veins(0), []);
  assert.deepEqual(veins(-3), []);
  assert.deepEqual(veins(Number.NaN), []);
  assert.equal(veins(9).length, 4);
  assert.deepEqual(veinYs(2.7), [18, 132]);
});

test("initials for the hub come from the first and last word", () => {
  assert.equal(initials("Priya Nair"), "PN");
  assert.equal(initials("Rohan  K. Mehta"), "RM");
  assert.equal(initials("asha"), "AS");
  assert.equal(initials("  "), "?");
  assert.equal(initials(null), "?");
  assert.equal(initials("Ōta Ren"), "ŌR");
});

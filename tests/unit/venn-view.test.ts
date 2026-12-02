// The parallax Venn's view-model (CR-01 task 37.3): CR1-R26.1 to CR1-R26.3, Addendum 15.14 D1 "Hero, right column".
// Geometry at the positions of D1, the five regions in tab order on their layers, and the inspector words built from counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { VennCounts } from "../../components/showcase/types.ts";
import { activatesRegion, countOf, isVennRegion, VENN_CIRCLES, VENN_CORE, VENN_CORE_NOTE, VENN_GATE, VENN_ORDER, VENN_START, VENN_VIEWBOX, vennRegions } from "../../src/views/venn.ts";

const COUNTS: VennCounts = { memory: 42, evidence: 118, consent: 17, withdrawn: 2, minors: 1, gate: 9, core: 6, sample: true };

test("the three circles sit on the back, middle and front layers at the positions of D1 (CR1-R26.1)", () => {
  assert.deepEqual(VENN_VIEWBOX, { width: 420, height: 290 });
  assert.deepEqual(
    VENN_CIRCLES.map((c) => [c.id, c.layer, c.cx, c.cy, c.r]),
    [
      ["memory", "plx-back", 155, 118, 88],
      ["evidence", "plx-mid", 265, 118, 88],
      ["consent", "plx-front", 210, 195, 88],
    ],
  );
  assert.deepEqual(VENN_CIRCLES[0].labels.map((l) => l.text), ["Conversation", "Memory"]);
  assert.deepEqual(VENN_CIRCLES[1].labels.map((l) => l.text), ["Grounded", "Evidence"]);
  assert.deepEqual(VENN_CIRCLES[2].labels, [{ text: "Signed consent passport", x: 210, y: 256 }]);
  assert.deepEqual([VENN_GATE.cx, VENN_GATE.cy, VENN_GATE.r], [210, 96, 16]);
  assert.deepEqual([VENN_CORE.cx, VENN_CORE.cy, VENN_CORE.r], [210, 148, 26]);
  // Every label lies inside its own circle, and both nodes inside the overlap they stand for.
  for (const c of VENN_CIRCLES) for (const l of c.labels) assert.ok(Math.hypot(l.x - c.cx, l.y - c.cy) < c.r, `${c.id} ${l.text}`);
  const inside = (x: number, y: number, id: string) => {
    const c = VENN_CIRCLES.find((k) => k.id === id);
    assert.ok(c);
    return Math.hypot(x - c.cx, y - c.cy) < c.r;
  };
  assert.ok(inside(VENN_GATE.cx, VENN_GATE.cy, "memory") && inside(VENN_GATE.cx, VENN_GATE.cy, "evidence") && !inside(VENN_GATE.cx, VENN_GATE.cy, "consent"), "Gate: memory and evidence, no consent");
  assert.ok(["memory", "evidence", "consent"].every((id) => inside(VENN_CORE.cx, VENN_CORE.cy, id)), "core: all three");
});

test("five regions in tab order, the core chosen first, and Enter or Space activates (CR1-R26.2)", () => {
  assert.deepEqual(VENN_ORDER, ["memory", "evidence", "consent", "gate", "core"]);
  assert.equal(VENN_START, "core");
  assert.ok(activatesRegion("Enter") && activatesRegion(" ") && activatesRegion("Spacebar"));
  for (const k of ["Tab", "Escape", "a", "ArrowRight"]) assert.equal(activatesRegion(k), false, k);
  for (const id of VENN_ORDER) assert.ok(isVennRegion(id));
  for (const v of ["", "Core", "toString", null, 3]) assert.equal(isVennRegion(v), false, String(v));
});

test("each region's inspector words come from the counts (CR1-R26.2, CR1-R26.3)", () => {
  const r = vennRegions(COUNTS);
  assert.equal(r.core.title, "6 ready");
  assert.match(r.core.description, /^6 people are in memory, with evidence behind every fact and a valid consent basis\./);
  assert.equal(r.memory.description, "42 people found across chats, mail and cards. Role emails and shared phones are never merged automatically.");
  assert.match(r.evidence.description, /^118 facts, and every one points to a quote or a card region\. Uncertain ones go to Review/);
  assert.match(r.consent.description, /^17 active receipts, 2 withdrawn, 1 minor protected\./);
  assert.match(r.gate.description, /^9 people are held back by the Consent Gate until a basis is recorded\./);
  assert.deepEqual(
    VENN_ORDER.map((id) => r[id].title),
    ["Conversation memory", "Grounded evidence", "Signed consent passport", "Consent Gate", "6 ready"],
  );
  // Each button has its own name with its count, and each region names itself in the header pill.
  assert.deepEqual(
    VENN_ORDER.map((id) => r[id].label),
    ["Conversation memory: 42 people", "Grounded evidence: 118 facts", "Signed consent passport: 17 active receipts", "Consent Gate: 9 held back", "Core: 6 ready, act now"],
  );
  assert.equal(new Set(VENN_ORDER.map((id) => r[id].pill)).size, 5);
  for (const id of VENN_ORDER) assert.equal(r[id].id, id);
  // A different workspace (a demo copy) gives different words: nothing is fixed in the view.
  const other = vennRegions({ ...COUNTS, core: 2, memory: 7 });
  assert.equal(other.core.title, "2 ready");
  assert.match(other.memory.description, /^7 people found/);
});

/** Lower-case words, as axe's label-content-name-mismatch compares them (punctuation dropped). */
const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

test("each button's name contains the words drawn on it, in order (WCAG 2.5.3, label in name)", () => {
  const r = vennRegions(COUNTS);
  const drawn: Record<string, string> = {
    ...Object.fromEntries(VENN_CIRCLES.map((c) => [c.id, c.labels.map((l) => l.text).join(" ")])),
    gate: "Gate",
    core: `${r.core.title} ${VENN_CORE_NOTE}`,
  };
  assert.equal(drawn.memory, "Conversation Memory");
  assert.equal(drawn.core, "6 ready Act now");
  for (const id of VENN_ORDER) {
    const name = words(r[id].label).join(" ");
    assert.ok(` ${name} `.includes(` ${words(drawn[id]).join(" ")} `), `${id}: "${r[id].label}" contains "${drawn[id]}"`);
  }
  // The component draws exactly these words: the circle lines with a space between them, and the core's count then the note.
  const src = readFileSync(join(import.meta.dirname, "..", "..", "components", "showcase", "venn.tsx"), "utf8");
  assert.match(src, /\{i > 0 \? " " : null\}\s*<tspan x=\{l\.x\} y=\{l\.y\}>/);
  assert.match(src, /\{regions\.core\.title\}\s*<\/text>\{" "\}\s*<text className="venn-core-note"[^>]*>\s*\{VENN_CORE_NOTE\}/);
});

test("singular counts read naturally, and a broken count reads as 0", () => {
  const one = vennRegions({ memory: 1, evidence: 1, consent: 1, withdrawn: 1, minors: 1, gate: 1, core: 1, sample: false });
  assert.match(one.core.description, /^1 person is in memory/);
  assert.match(one.memory.description, /^1 person found/);
  assert.match(one.evidence.description, /^1 fact, and it points to/);
  assert.match(one.consent.description, /^1 active receipt, 1 withdrawn, 1 minor protected\./);
  assert.match(one.gate.description, /^1 person is held back/);
  assert.equal(one.memory.label, "Conversation memory: 1 person");
  for (const [n, want] of [[Number.NaN, 0], [-3, 0], [Infinity, 0], [4.7, 4], [0, 0]] as const) assert.equal(countOf(n), want, String(n));
  const broken = vennRegions({ memory: Number.NaN, evidence: -1, consent: 0, withdrawn: 0, minors: 0, gate: 0, core: Number.POSITIVE_INFINITY, sample: true });
  assert.equal(broken.core.title, "0 ready");
  for (const id of VENN_ORDER) assert.doesNotMatch(`${broken[id].label} ${broken[id].description}`, /NaN|Infinity|-1/);
});

test("the copy follows the voice: no exclamation marks or banned words", () => {
  const r = vennRegions(COUNTS);
  for (const id of VENN_ORDER) {
    const all = `${r[id].label} ${r[id].pill} ${r[id].title} ${r[id].description}`;
    assert.doesNotMatch(all, /!|guarantee|unlock|effortless|100%|certified|spam/i, id);
  }
});

test("the island: a client component on the parallax stage, buttons with names, an aria-live inspector, no inline style (CR1-R26)", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "components", "showcase", "venn.tsx"), "utf8");
  assert.match(src, /^"use client";/);
  assert.match(src, /export function Venn\(\{ counts \}: \{ counts: VennCounts \}\)/);
  assert.match(src, /className="venn-box parallax-stage"/);
  assert.match(src, /id="venn-stage"/);
  assert.match(src, /role: "button",\s*tabIndex: 0,\s*"aria-label": regions\[id\]\.label/);
  assert.match(src, /aria-live="polite"/);
  assert.match(src, /counts\.sample \? <span className="sim-tag">Sample data<\/span>/);
  assert.match(src, /import "\.\.\/\.\.\/styles\/pages\/showcase-islands\.css";/);
  assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|style=\{/);
});

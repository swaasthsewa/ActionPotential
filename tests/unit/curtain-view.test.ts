// The X-ray curtain's view-model (CR-01 task 37.4): CR1-R27.1 to CR1-R27.4, CR1-P6, Addendum 15.14 D1 "X-ray curtain"; the range
// input below 640 px and at off, CR2-R17.2 (CR-02 W1-K2; tests/unit/showcase-curtain-css.test.ts has the full CSS checks).
// The split maths behind the slider handle, the range input and pointer drag, and both panels' words from one CurtainSample.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CurtainSample } from "../../components/showcase/types.ts";
import {
  clampSplit,
  curtainView,
  keySplit,
  revealSplit,
  safeHref,
  splitCss,
  splitFromPointer,
  splitNow,
  splitText,
  SPLIT_MAX,
  SPLIT_MIN,
  SPLIT_START,
  SPLIT_STEP,
  SPLIT_VAR,
} from "../../src/views/curtain.ts";

const SAMPLE: CurtainSample = {
  rawChat: [
    { at: "12/03/2026, 10:41", author: "Meera Kapoor", text: "Namaste Anil ji, 40 sets ka rate kya hoga?" },
    { at: "12/03/2026, 10:45", author: "Anil Sharma", text: "₹1,850 per set, 40 sets ka total ₹74,000." },
    { at: "12/03/2026, 10:52", author: "Meera Kapoor", text: "Principal se baat karke Friday tak confirm karti hoon." },
  ],
  rawCard: ["MEERA KAPOOR", "Head of Purchase", "Kapoor Public School", "+91 99999 01001"],
  skippedNoise: [
    { sender: "newsletter@offers.example.com", reason: "Newsletter" },
    { sender: "mailer-daemon@mail.example.com", reason: "Delivery report" },
  ],
  skippedCount: 7,
  person: { name: "Meera Kapoor", organisation: "Kapoor Public School", stalledDays: 23, score: 82 },
  quotedPrice: { text: "₹1,850 per set", quote: "₹1,850 per set, 40 sets ka total ₹74,000." },
  promise: { text: "Friday tak confirm", quote: "Principal se baat karke Friday tak confirm karti hoon." },
  basis: "Agreed at the booth on 12 Mar, for follow-ups by WhatsApp.",
  stitchHref: "/people/01936a1e-0000-7000-8000-000000000001",
  reviveHref: "/revival?person=01936a1e-0000-7000-8000-000000000001",
  simulated: true,
};

// CR2-R17.3 (W6-02) replaces the 10 to 92 of CR1-R27.2: at 10 the raw panel was a sliver with half-cut text.
test("the split runs from 25 to 85 and starts at 52 (CR1-R27.2, CR2-R17.3)", () => {
  assert.deepEqual([SPLIT_MIN, SPLIT_MAX, SPLIT_START, SPLIT_STEP, SPLIT_VAR], [25, 85, 52, 5, "--xray"]);
  assert.equal(clampSplit(0), 25);
  assert.equal(clampSplit(24.99), 25);
  assert.equal(clampSplit(120), 85);
  assert.equal(clampSplit(85.01), 85);
  assert.equal(clampSplit(33.333), 33.3);
  assert.equal(clampSplit(Number.NaN), 52);
  assert.equal(clampSplit(Number.POSITIVE_INFINITY), 52);
  assert.equal(splitCss(52), "52%");
  assert.equal(splitCss(200), "85%");
  assert.equal(splitCss(10), "25%");
  assert.equal(splitNow(47.6), 48);
  assert.equal(splitText(52), "Raw input covers 52% of the card, stitched output 48%");
});

test("arrow keys move 5%, Page keys 20%, Home and End jump to the ends; other keys are left to the page (CR1-R27.2)", () => {
  assert.equal(keySplit(52, "ArrowRight"), 57);
  assert.equal(keySplit(52, "ArrowUp"), 57);
  assert.equal(keySplit(52, "ArrowLeft"), 47);
  assert.equal(keySplit(52, "ArrowDown"), 47);
  assert.equal(keySplit(52, "PageUp"), 72);
  assert.equal(keySplit(52, "PageDown"), 32);
  assert.equal(keySplit(52, "Home"), 25);
  assert.equal(keySplit(52, "End"), 85);
  assert.equal(keySplit(82, "ArrowRight"), 85, "stops at the end");
  assert.equal(keySplit(27, "ArrowLeft"), 25, "stops at the start");
  assert.equal(keySplit(85, "PageUp"), 85);
  assert.equal(keySplit(32, "PageDown"), 25);
  for (const k of ["Tab", "Enter", " ", "a", "Escape"]) assert.equal(keySplit(52, k), null, k);
  // Pressing Right from the start 12 times reaches the end and stays there.
  let s = SPLIT_START;
  for (let i = 0; i < 12; i++) s = keySplit(s, "ArrowRight") ?? s;
  assert.equal(s, 85);
});

test("a pointer sets the split from its place across the curtain, held inside 25 to 85", () => {
  assert.equal(splitFromPointer(300, 100, 400), 50);
  assert.equal(splitFromPointer(100, 100, 400), 25);
  assert.equal(splitFromPointer(0, 100, 400), 25);
  assert.equal(splitFromPointer(999, 100, 400), 85);
  assert.equal(splitFromPointer(233.3, 100, 400), 33.3);
  assert.equal(splitFromPointer(300, 100, 0), null, "a curtain with no width");
  assert.equal(splitFromPointer(Number.NaN, 100, 400), null);
});

test("a focused link under the raw panel moves the curtain back to uncover it, and only then", () => {
  assert.equal(revealSplit(80, 60), 58, "the link starts at 60%: the curtain moves to just before it");
  assert.equal(revealSplit(40, 60), 40, "already visible");
  assert.equal(revealSplit(85, 5), 25, "never below the minimum");
  assert.equal(revealSplit(70, Number.NaN), 70);
});

test("the raw panel: the solid pill, the import's skipped count, chat lines with time and author, card text and senders (CR1-R27.1, CR1-R27.4)", () => {
  const { before } = curtainView(SAMPLE);
  assert.equal(before.rawPill, "Raw input: WhatsApp .txt + scanned card + .eml");
  assert.equal(before.noise, "Noise filtered: 7 newsletters skipped", "the skipped count, not the length of the sample list");
  assert.equal(curtainView({ ...SAMPLE, skippedCount: 1 }).before.noise, "Noise filtered: 1 newsletter skipped");
  assert.equal(curtainView({ ...SAMPLE, skippedCount: -4 }).before.noise, "Noise filtered: 0 newsletters skipped");
  assert.deepEqual(before.chat.map((m) => [m.at, m.author, m.text]), SAMPLE.rawChat.map((m) => [m.at, m.author, m.text]));
  assert.deepEqual(before.card.map((l) => l.text), SAMPLE.rawCard);
  assert.deepEqual(before.skipped.map((n) => [n.sender, n.reason]), SAMPLE.skippedNoise.map((n) => [n.sender, n.reason]));
  // React keys are unique in each list, even when two lines are the same.
  const twice = curtainView({ ...SAMPLE, rawCard: ["Same", "Same"] }).before.card.map((l) => l.key);
  assert.equal(new Set(twice).size, 2);
});

test("the stitched panel: pills, name and organisation, the stall line, the price and promise with quotes, the basis and links (CR1-R27.1)", () => {
  const { after } = curtainView(SAMPLE);
  assert.equal(after.mergedPill, "Merged across 3 sources");
  assert.equal(after.scorePill, "Score 82 revival");
  assert.equal(after.simulated, true);
  assert.equal(after.name, "Meera Kapoor");
  assert.equal(after.organisation, "Kapoor Public School");
  assert.equal(after.stalled, "Stalled: price quoted, no reply (23 days quiet)");
  assert.deepEqual(after.price, { text: "₹1,850 per set", quote: SAMPLE.quotedPrice?.quote });
  assert.deepEqual(after.promise, { text: "Friday tak confirm", quote: SAMPLE.promise?.quote });
  assert.equal(after.passportTitle, "Signed consent passport · Ed25519 verified");
  assert.equal(after.basis, SAMPLE.basis);
  assert.deepEqual(after.stitch, { label: "Open Stitch Board", href: SAMPLE.stitchHref });
  assert.deepEqual(after.revive, { label: "Draft revival", href: SAMPLE.reviveHref });
  assert.equal(after.rulesTitle, "Rules in force");
  assert.deepEqual(after.rules, ["Every digit in a draft must match a source quote.", "A withdrawal blocks waiting drafts at once."]);

  const bare = curtainView({ ...SAMPLE, quotedPrice: null, promise: null, simulated: false, person: { ...SAMPLE.person, score: null, stalledDays: 1 } }).after;
  assert.equal(bare.scorePill, null);
  assert.equal(bare.simulated, false);
  assert.equal(bare.stalled, "Stalled: no reply (1 day quiet)");
  assert.equal(bare.price, null);
  assert.equal(bare.noPrice, "None quoted");
  assert.equal(bare.promise, null);
  assert.equal(bare.noPromise, "No promise tracked");
  assert.equal(curtainView({ ...SAMPLE, person: { ...SAMPLE.person, stalledDays: null } }).after.stalled, null);
});

test("links stay on this site: another origin or a script URL becomes '#'", () => {
  assert.equal(safeHref("/people/abc"), "/people/abc");
  assert.equal(safeHref("/revival?person=abc#draft"), "/revival?person=abc#draft");
  for (const bad of ["//evil.example.com/x", "/\\evil.example.com", "https://evil.example.com", "javascript:alert(1)", "people/abc", ""]) assert.equal(safeHref(bad), "#", bad);
  const v = curtainView({ ...SAMPLE, stitchHref: "javascript:alert(1)", reviveHref: "//evil.example.com" }).after;
  assert.equal(v.stitch.href, "#");
  assert.equal(v.revive.href, "#");
});

test("sample text that looks like HTML stays the same string, for React to render as text (CR1-P6)", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const v = curtainView({ ...SAMPLE, rawChat: [{ at: evil, author: evil, text: evil }], rawCard: [evil], person: { ...SAMPLE.person, name: evil } });
  assert.deepEqual([v.before.chat[0].at, v.before.chat[0].author, v.before.chat[0].text, v.before.card[0].text, v.after.name], [evil, evil, evil, evil, evil]);
});

test("the island: a slider handle with its ARIA, a labelled range, the split through the CSSOM, pointer capture, text only", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "components", "showcase", "xray-curtain.tsx"), "utf8");
  assert.match(src, /^"use client";/);
  assert.match(src, /export function XrayCurtain\(\{ sample \}: \{ sample: CurtainSample \}\)/);
  assert.match(src, /role="slider"/);
  for (const a of ["aria-valuemin={SPLIT_MIN}", "aria-valuemax={SPLIT_MAX}", "aria-valuenow={now}", 'aria-label="Drag to compare raw input and stitched output"']) assert.ok(src.includes(a), a);
  assert.match(src, /type="range"\s+min=\{SPLIT_MIN\}\s+max=\{SPLIT_MAX\}/);
  assert.match(src, /<label htmlFor=\{rangeId\}>\{RANGE_LABEL\}<\/label>/);
  assert.match(src, /style\.setProperty\(SPLIT_VAR, splitCss\(/);
  assert.match(src, /setPointerCapture\(e\.pointerId\)/);
  assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|style=\{/);
});

test("every page show starts at 52: a page back from the back-forward cache resets the split and drops focus; no restored range value; no focus on load (CR2-R17.3)", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "components", "showcase", "xray-curtain.tsx"), "utf8");
  // Firefox restores a range input's old value on reload and Back unless autocomplete is off.
  assert.match(src, /type="range"[^>]*autoComplete="off"/);
  // The back-forward cache keeps the dragged split and the focus; pageshow with persisted puts both back.
  assert.match(src, /addEventListener\("pageshow", /);
  assert.match(src, /removeEventListener\("pageshow", /);
  const show = src.slice(src.indexOf("const onShow"), src.indexOf('addEventListener("pageshow"'));
  assert.match(show, /if \(!e\.persisted\) return;/);
  assert.match(show, /apply\(SPLIT_START\)/);
  assert.match(show, /\.blur\(\)/);
  // Nothing focuses the handle or the range on load: no autoFocus, and the one focus() call is the pointer drag's.
  assert.doesNotMatch(src, /autoFocus|autofocus/);
  assert.equal(src.match(/\.focus\(/g)?.length, 1);
  assert.ok(src.slice(src.indexOf("const onPointerDown"), src.indexOf("const onPointerMove")).includes("handle.current?.focus({ preventScroll: true });"));
});

test("the stylesheet clips the raw panel at --xray; below 640 px and at off the range replaces the handle (CR1-R27.3, CR2-R17.2)", () => {
  const css = readFileSync(join(import.meta.dirname, "..", "..", "styles", "pages", "showcase-islands.css"), "utf8");
  assert.ok(css.includes("clip-path: inset(0 calc(100% - var(--xray, 52%)) 0 0);"));
  assert.match(css, /\.curtain-handle \{[^}]*width: 46px;[^}]*height: 46px;/);
  for (const at of ["@media (max-width: 639.98px) {", ':root[data-motion="off"] .curtain-range {', "@media (prefers-reduced-motion: reduce) {"]) assert.ok(css.includes(at), at);
  assert.match(css, /:root\[data-motion="off"\] \.curtain-handle,\s*:root\[data-motion="off"\] \.curtain-divider \{\s*display: none;/);
  // CR2-R17.2: the range input is never hidden.
  assert.doesNotMatch(css, /\.curtain-range \{\s*display: none;/);
});

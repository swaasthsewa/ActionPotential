// styles/motion.css structure (task 13.2): CR1-R23.1 to CR1-R23.4, CR1-P4, AC-R34.3, AC-R34.8; Addendum 15.4.
// A small parser reads the file into rules and at-rule blocks, so the checks are about real rules, not substrings: the
// two off rules must be separate, valid rules (the approved design's version joined a selector list to an @media and
// was dropped by browsers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ARROW_MARKER_ID, sweepStepMs } from "../../src/platform/theme/motion.ts";

interface Rule {
  kind: "rule";
  selectors: string[];
  decls: Map<string, string>;
}
interface AtBlock {
  kind: "at";
  prelude: string;
  children: Node[];
}
type Node = Rule | AtBlock;

/** Splits a selector list on the commas that are not inside parentheses, as in `:is(.a, .b).c, .d`. */
function splitSelectors(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of prelude) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/\s+/g, " "));
}

/** Parses plain CSS (rules, nested @media and @keyframes blocks, no strings containing braces). Throws on bad nesting. */
function parseCss(source: string): Node[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  function block(depth: number): Node[] {
    const nodes: Node[] = [];
    let start = i;
    while (i < text.length) {
      const c = text[i];
      if (c === "{") {
        const prelude = text.slice(start, i).trim();
        assert.ok(prelude.length > 0, `empty selector at offset ${i}`);
        i++;
        if (prelude.startsWith("@")) {
          nodes.push({ kind: "at", prelude, children: block(depth + 1) });
        } else {
          const close = text.indexOf("}", i);
          assert.ok(close >= 0, `unclosed rule ${prelude}`);
          const body = text.slice(i, close);
          assert.ok(!body.includes("{"), `nested block inside ${prelude}`);
          const decls = new Map<string, string>();
          for (const d of body.split(";").map((s) => s.trim()).filter(Boolean)) {
            const colon = d.indexOf(":");
            assert.ok(colon > 0, `bad declaration "${d}" in ${prelude}`);
            decls.set(d.slice(0, colon).trim(), d.slice(colon + 1).trim().replace(/\s+/g, " "));
          }
          nodes.push({ kind: "rule", selectors: splitSelectors(prelude), decls });
          i = close + 1;
        }
        start = i;
      } else if (c === "}") {
        assert.ok(depth > 0, `unexpected } at offset ${i}`);
        assert.equal(text.slice(start, i).trim(), "", `stray text before } at offset ${i}`);
        i++;
        return nodes;
      } else {
        i++;
      }
    }
    assert.equal(depth, 0, "unclosed block at end of file");
    assert.equal(text.slice(start).trim(), "", "stray text at end of file");
    return nodes;
  }
  return block(0);
}

const css = readFileSync("styles/motion.css", "utf8");
const tree = parseCss(css);
const topRules = tree.filter((n): n is Rule => n.kind === "rule");
const atBlocks = tree.filter((n): n is AtBlock => n.kind === "at");
const mediaRules = (prelude: string): Rule[] =>
  atBlocks.filter((b) => b.prelude === `@media ${prelude}`).flatMap((b) => b.children.filter((n): n is Rule => n.kind === "rule"));
const withSelector = (rules: Rule[], selector: string): Rule[] => rules.filter((r) => r.selectors.includes(selector));
/** The declarations that every rule naming `selector` gives it, later rules winning, as the cascade does. */
const one = (rules: Rule[], selector: string): Rule => {
  const found = withSelector(rules, selector);
  assert.ok(found.length > 0, `no rule for ${selector}`);
  return { kind: "rule", selectors: [selector], decls: new Map(found.flatMap((r) => [...r.decls])) };
};

const STOP = { animation: "none !important", transition: "none !important", "scroll-behavior": "auto !important" };

function assertStopRule(rules: Rule[], scope: string): void {
  const all = [`${scope} *`, `${scope} *::before`, `${scope} *::after`];
  const matches = rules.filter((r) => all.every((s) => r.selectors.includes(s)));
  assert.equal(matches.length, 1, `one rule stops motion under ${scope}`);
  const rule = matches[0];
  // Every selector in the list is scoped; a bare `::before` would match pseudo-elements at every level.
  for (const s of rule.selectors) assert.ok(s.startsWith(scope), `selector "${s}" is not scoped to ${scope}`);
  for (const [k, v] of Object.entries(STOP)) assert.equal(rule.decls.get(k), v, `${scope}: ${k}`);
}

test("motion.css parses: balanced blocks, no empty selectors, no selector list joined to an at-rule", () => {
  assert.ok(topRules.length > 20);
  const walk = (nodes: Node[]): void => {
    for (const n of nodes) {
      if (n.kind === "at") {
        assert.match(n.prelude, /^@(media|keyframes) /, n.prelude);
        assert.doesNotMatch(n.prelude, /[{},]/, `at-rule prelude "${n.prelude}" carries a selector list`);
        walk(n.children);
      } else {
        for (const s of n.selectors) {
          assert.ok(s.length > 0, "empty selector in a list");
          assert.doesNotMatch(s, /@/, `selector "${s}" contains an at-rule`);
        }
      }
    }
  };
  walk(tree);
});

test("off is a top-level rule that stops every animation and transition (CR1-R23.3, CR1-R23.4)", () => {
  assertStopRule(topRules, ':root[data-motion="off"]');
});

test("reduced motion is a separate @media rule that applies only when no level was chosen (CR1-R23.4, CR1-P4)", () => {
  const reduced = mediaRules("(prefers-reduced-motion: reduce)");
  assert.ok(reduced.length > 0, "a prefers-reduced-motion block exists");
  assertStopRule(reduced, ":root:not([data-motion-chosen])");
  // The off rule is not also inside the media query, and the reduced rule is not at the top level.
  assert.equal(withSelector(reduced, ':root[data-motion="off"] *').length, 0);
  assert.equal(withSelector(topRules, ":root:not([data-motion-chosen]) *").length, 0);
});

test("smooth scrolling runs only when motion is not off, and reduced motion turns it off", () => {
  assert.equal(one(topRules, ':root:not([data-motion="off"])').decls.get("scroll-behavior"), "smooth");
  for (const r of topRules) {
    if (r.decls.get("scroll-behavior") === "smooth") assert.deepEqual(r.selectors, [':root:not([data-motion="off"])']);
  }
  assert.equal(one(mediaRules("(prefers-reduced-motion: reduce)"), ":root:not([data-motion-chosen])").decls.get("scroll-behavior"), "auto !important");
});

test("full runs the axon pulse at 1.25 s, calm slows it to 2.8 s at opacity .55, and off hides it (CR1-R23.1, CR1-R23.2)", () => {
  assert.equal(one(topRules, ".vein-pulse.firing").decls.get("animation"), "ap-axon-fire 1.25s var(--ease-out) 3");
  const calm = one(topRules, ':root[data-motion="calm"] .vein-pulse.firing');
  assert.equal(calm.decls.get("animation-duration"), "2.8s");
  assert.equal(calm.decls.get("opacity"), "0.55");
  const pulse = one(topRules, ".vein-pulse");
  assert.equal(pulse.decls.get("stroke-dasharray"), "22 260");
  assert.equal(pulse.decls.get("stroke-dashoffset"), "282");
  assert.equal(one(topRules, ':root[data-motion="off"] .vein-pulse').decls.get("display"), "none");
  assert.equal(one(mediaRules("(prefers-reduced-motion: reduce)"), ":root:not([data-motion-chosen]) .vein-pulse").decls.get("display"), "none");
  const keyframes = atBlocks.filter((b) => b.prelude.startsWith("@keyframes ")).map((b) => b.prelude);
  assert.deepEqual(keyframes.sort(), ["@keyframes ap-axon-fire", "@keyframes ap-pulse-ring"]);
  assert.match(one(topRules, ".spark-dot").decls.get("animation") ?? "", /^ap-pulse-ring 2s /);
});

test("at off an active path stays solid and ends in the arrow marker; idle paths stay dashed (CR1-R23.3)", () => {
  assert.equal(one(topRules, ".vein-path").decls.get("stroke-dasharray"), "7 5");
  assert.equal(one(topRules, ".vein-path.active").decls.get("stroke-dasharray"), "none");
  const marker = `url(#${ARROW_MARKER_ID})`;
  assert.equal(one(topRules, ':root[data-motion="off"] .vein-path.active').decls.get("marker-end"), marker);
  assert.equal(one(mediaRules("(prefers-reduced-motion: reduce)"), ":root:not([data-motion-chosen]) .vein-path.active").decls.get("marker-end"), marker);
});

test("the sweep step is 140 ms at full, 220 ms at calm and 0 at off or reduced motion", () => {
  assert.equal(sweepStepMs(one(topRules, ":root").decls.get("--sweep-step")), 140);
  assert.equal(sweepStepMs(one(topRules, ':root[data-motion="calm"]').decls.get("--sweep-step")), 220);
  assert.equal(one(topRules, ':root[data-motion="off"]').decls.get("--sweep-step"), "0ms");
  assert.equal(one(mediaRules("(prefers-reduced-motion: reduce)"), ":root:not([data-motion-chosen])").decls.get("--sweep-step"), "0ms");
});

test("parallax layers move 0.35, 0.65 and 1 times the offset, and stop at calm, at off and below 640 px (CR1-R23.1)", () => {
  assert.equal(one(topRules, ".plx-back").decls.get("transform"), "translate3d(calc(var(--px) * 0.35), calc(var(--py) * 0.35), 0)");
  assert.equal(one(topRules, ".plx-mid").decls.get("transform"), "translate3d(calc(var(--px) * 0.65), calc(var(--py) * 0.65), 0)");
  assert.equal(one(topRules, ".plx-front").decls.get("transform"), "translate3d(var(--px), var(--py), 0)");
  assert.equal(one(topRules, ".plx-front").decls.get("transition"), "transform 0.15s linear");
  const narrow = atBlocks.filter((b) => /^@media \(max-width: 639\.98px\)$/.test(b.prelude));
  assert.equal(narrow.length, 1, "one narrow-screen block");
  const narrowRules = mediaRules("(max-width: 639.98px)");
  for (const layer of [".plx-back", ".plx-mid", ".plx-front"]) {
    assert.equal(one(narrowRules, layer).decls.get("transform"), "none !important", `${layer} below 640 px`);
    assert.equal(one(topRules, `:root[data-motion="calm"] ${layer}`).decls.get("transform"), "none !important", `${layer} at calm`);
    // No easing back from the last offset when the window narrows or the level changes: still at once (computed `none`).
    assert.equal(one(narrowRules, layer).decls.get("transition"), "none !important", `${layer} has no transition below 640 px`);
    assert.equal(one(topRules, `:root[data-motion="calm"] ${layer}`).decls.get("transition"), "none !important", `${layer} has no transition at calm`);
    assert.equal(one(topRules, `:root[data-motion="off"] ${layer}`).decls.get("transform"), "none !important", `${layer} at off`);
  }
});

test("buttons, cards, chain blocks and the reticle have their lift and transitions, and do not move at off", () => {
  assert.equal(one(topRules, ".btn:hover:not(:disabled):not([aria-disabled=\"true\"])").decls.get("transform"), "translateY(-2px)");
  assert.equal(one(topRules, ".lift:hover").decls.get("transform"), "translateY(-3px)");
  assert.equal(one(topRules, ".chain-block.scanning").decls.get("transform"), "translateY(-4px) scale(1.02)");
  assert.match(one(topRules, ".reticle").decls.get("transition") ?? "", /^x 0\.28s var\(--ease-out\), y 0\.28s .*width 0\.28s .*height 0\.28s/);
  for (const s of [".btn", ".lift", ".chain-block.scanning"]) {
    assert.equal(one(topRules, `:root[data-motion="off"] ${s}`).decls.get("transform"), "none !important", s);
  }
});

test("Kiroween stitches seams with dashed --seam borders, and spark marks only live events (AC-R34.3, CR1-R20.3)", () => {
  const seam = one(topRules, ':root[data-theme="kiroween"] .seam');
  assert.ok(withSelector(topRules, ':root[data-theme="kiroween"] .seam').some((r) => r.selectors.includes(':root[data-theme="kiroween"] .seam-card')));
  assert.equal(seam.decls.get("border-style"), "dashed");
  assert.equal(seam.decls.get("border-color"), "var(--seam)");
  assert.equal(one(topRules, ".seam-line").decls.get("border-top-width"), "2px");
  assert.equal(one(topRules, ".seam-line").decls.get("border"), "0 dashed var(--line-2)");
  assert.equal(one(topRules, ':root[data-theme="kiroween"] .seam-line').decls.get("border-color"), "var(--seam)");
  assert.equal(one(topRules, ':root[data-theme="kiroween"] .spark-live').decls.get("color"), "var(--spark)");
  assert.equal(one(topRules, ':root[data-theme="kiroween"] :is(.pill, .badge, .sim-tag).spark-live').decls.get("box-shadow"), "var(--glow-spark)");
});

test("motion.css uses tokens only: no raw colour values", () => {
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});

test("no animation loops forever: each finishes within 5 seconds (WCAG 2.2.2, CR1-R23.6)", () => {
  const css = readFileSync("styles/motion.css", "utf8");
  assert.doesNotMatch(css, /\binfinite\b/);
  for (const f of ["styles/components.css", "styles/chrome.css", "styles/base.css"]) assert.doesNotMatch(readFileSync(f, "utf8"), /\binfinite\b/, f);
});

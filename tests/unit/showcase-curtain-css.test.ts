// The showcase curtain's range input on phones and with motion off (CR-02 W1-K2): CR2-R17.2, CR1-R27.3, AC-R34.6.
// styles/pages/showcase-islands.css is parsed into rules (the same way as tests/unit/styles.test.ts), so the checks are about
// real declarations: no rule, in any media block or motion level, hides the range input or its label; it is 44 px high and full
// width below 640 px and at off; the handle and the divider may hide there; and the raw panel keeps its clip, so moving the
// range still changes what is shown. The island keeps a visible label and a hint tied to the input.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkText } from "../../scripts/check-copy.ts";
import { RANGE_HINT, RANGE_LABEL } from "../../src/views/showcase-curtain.ts";

interface Rule {
  /** The at-rule preludes this rule sits in, outermost first ("" for none). */
  media: string;
  selectors: string[];
  decls: [string, string][];
}

const CSS = readFileSync("styles/pages/showcase-islands.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const TSX = readFileSync("components/showcase/xray-curtain.tsx", "utf8");
const TOKENS = readFileSync("styles/tokens.css", "utf8");

/** Splits on the commas that are not inside parentheses. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
}

/** Plain CSS with one level of at-rule nesting, as the stylesheet uses. */
function parse(text: string): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  const walk = (media: string): void => {
    let start = i;
    while (i < text.length) {
      const c = text[i];
      if (c === "{") {
        const prelude = text.slice(start, i).trim().replace(/\s+/g, " ");
        i++;
        if (prelude.startsWith("@")) {
          walk(prelude);
        } else {
          const close = text.indexOf("}", i);
          const decls = text
            .slice(i, close)
            .split(";")
            .map((d) => d.trim())
            .filter(Boolean)
            .map((d): [string, string] => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]);
          out.push({ media, selectors: splitTop(prelude), decls });
          i = close + 1;
        }
        start = i;
      } else if (c === "}") {
        i++;
        return;
      } else i++;
    }
  };
  walk("");
  return out;
}

const RULES = parse(CSS);
const value = (r: Rule, prop: string): string | undefined => [...r.decls].reverse().find(([p]) => p === prop)?.[1];
/** Every rule whose selector names `cls` as its last compound (the element itself, not a descendant). */
const rulesOn = (cls: RegExp): Rule[] => RULES.filter((r) => r.selectors.some((s) => cls.test(s)));
const RANGE = /\.curtain-range( input| label)?$/;
const NARROW = "@media (max-width: 639.98px)";
const OFF = ':root[data-motion="off"]';
const REDUCED = ":root:not([data-motion-chosen])";

test("no rule hides the range input or its label, at any width or motion level (CR2-R17.2)", () => {
  const hiding = rulesOn(RANGE).filter((r) => value(r, "display") === "none" || value(r, "visibility") === "hidden" || value(r, "opacity") === "0" || value(r, "clip-path") !== undefined);
  assert.deepEqual(
    hiding.map((r) => `${r.media} ${r.selectors.join(", ")}`),
    [],
  );
  assert.doesNotMatch(TSX, /curtain-range[^"]*visually-hidden|visually-hidden[^"]*curtain-range/);
});

test("the range input is 44 px high everywhere and full width below 640 px, at off and under reduced motion", () => {
  const base = RULES.find((r) => r.media === "" && r.selectors.length === 1 && r.selectors[0] === ".curtain-range input");
  assert.ok(base, "a base rule for .curtain-range input");
  assert.equal(value(base, "min-height"), "var(--layout-target)");
  assert.match(TOKENS, /--layout-target:\s*44px;/);
  assert.equal(value(base, "max-width"), "100%");
  const full = (media: string, prefix: string) => {
    const input = RULES.find((r) => r.media === media && r.selectors.includes(`${prefix}.curtain-range input`.trim()));
    const field = RULES.find((r) => r.media === media && r.selectors.includes(`${prefix}.curtain-range`.trim()));
    assert.equal(input && value(input, "width"), "100%", `${media} ${prefix}: input width`);
    assert.equal(field && value(field, "flex"), "1 1 100%", `${media} ${prefix}: field takes the whole row`);
  };
  full(NARROW, "");
  full("", `${OFF} `);
  full("@media (prefers-reduced-motion: reduce)", `${REDUCED} `);
});

test("the handle and the divider hide below 640 px and at off, and the range replaces them (CR1-R27.3)", () => {
  for (const [media, prefix] of [
    [NARROW, ""],
    ["", `${OFF} `],
    ["@media (prefers-reduced-motion: reduce)", `${REDUCED} `],
  ] as const) {
    for (const part of [".curtain-handle", ".curtain-divider"]) {
      const r = RULES.find((x) => x.media === media && x.selectors.includes(`${prefix}${part}`) && value(x, "display") === "none");
      assert.ok(r, `${media} ${prefix}${part} is hidden`);
    }
  }
});

test("the raw panel keeps its clip there, so the range still changes what is shown", () => {
  const cleared = rulesOn(/\.curtain-before$/).filter((r) => value(r, "clip-path") === "none");
  assert.deepEqual(cleared.map((r) => `${r.media} ${r.selectors.join(", ")}`), []);
  const clip = RULES.find((r) => r.media === "" && r.selectors.length === 1 && r.selectors[0] === ".curtain-before");
  assert.match(clip ? (value(clip, "clip-path") ?? "") : "", /var\(--xray/);
});

test("the island keeps a visible label for the range, a hint tied to it, and the keyboard-native input", () => {
  assert.match(TSX, /<label htmlFor=\{rangeId\}>\{RANGE_LABEL\}<\/label>/);
  assert.match(TSX, /id=\{rangeId\}\s+type="range"\s+min=\{SPLIT_MIN\}\s+max=\{SPLIT_MAX\}/);
  assert.match(TSX, /aria-describedby=\{hintId\}/);
  assert.match(TSX, /<p id=\{hintId\} className="small muted curtain-range-hint">/);
  assert.match(TSX, /onChange=\{\(e\) => apply\(Number\(e\.currentTarget\.value\)\)\}/);
  assert.equal(RANGE_LABEL, "X-ray split position");
  for (const line of [RANGE_LABEL, RANGE_HINT]) assert.deepEqual(checkText("src/views/showcase-curtain.ts", line), [], line);
});

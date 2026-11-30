import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTokens, ratio } from "../../scripts/check-contrast.ts";

test("black on white is 21:1", () => {
  assert.equal(Math.round(ratio("#000", "#ffffff")), 21);
});

test("passing pair passes in every theme", () => {
  const t = { themes: { light: { pairs: [{ name: "body", fg: "#111111", bg: "#ffffff" }] }, dark: { pairs: [{ name: "body", fg: "#eeeeee", bg: "#111111" }] } } };
  assert.deepEqual(checkTokens(t), []);
});

test("failing pair is reported with its ratio", () => {
  const t = { themes: { light: { pairs: [{ name: "muted", fg: "#999999", bg: "#ffffff" }] } } };
  const f = checkTokens(t);
  assert.equal(f.length, 1);
  assert.equal(f[0].theme, "light");
  assert.equal(f[0].name, "muted");
  assert.equal(f[0].ratio, 2.85);
  assert.equal(f[0].required, 4.5);
});

test("large text needs only 3:1", () => {
  const pair = { name: "h1", fg: "#808080", bg: "#ffffff" };
  assert.equal(checkTokens({ themes: { t: { pairs: [pair] } } }).length, 1);
  assert.equal(checkTokens({ themes: { t: { pairs: [{ ...pair, large: true }] } } }).length, 0);
});

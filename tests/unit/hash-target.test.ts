// HashTarget (CR2-R15.1, CR2-R5.3): only a plain element id from the #fragment is used, and the island is mounted once in
// the root layout, so a fragment link to a streamed page lands on its element.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hashTargetId } from "../../components/shell/hash-target-model.ts";

test("hashTargetId keeps plain ids and refuses anything else", () => {
  assert.equal(hashTargetId("#passport-wallet"), "passport-wallet");
  assert.equal(hashTargetId("#trust-passport-h"), "trust-passport-h");
  assert.equal(hashTargetId("venn-stage"), "venn-stage");
  for (const bad of ["", "#", "#1abc", "#a b", "#a\"]", "#%E0%A4", "#x<img>", `#${"a".repeat(81)}`]) assert.equal(hashTargetId(bad), null, bad);
});

test("the root layout mounts HashTarget once", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.equal(layout.match(/<HashTarget \/>/g)?.length, 1);
});

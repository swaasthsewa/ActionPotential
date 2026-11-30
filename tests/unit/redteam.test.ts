import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRedteamSets, runRedteam } from "../../scripts/redteam.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "redteam-"));

test("no prompts dir or an empty one reports no purposes yet", async () => {
  const root = tmp();
  assert.deepEqual(await runRedteam(root), { code: 0, lines: ["no purposes yet"] });
  mkdirSync(join(root, "prompts"));
  assert.deepEqual(await runRedteam(root), { code: 0, lines: ["no purposes yet"] });
});

test("a purpose with an empty redteam dir counts as no purpose", async () => {
  const root = tmp();
  mkdirSync(join(root, "prompts/extract/redteam"), { recursive: true });
  writeFileSync(join(root, "prompts/extract/redteam/.gitkeep"), "");
  assert.deepEqual(findRedteamSets(root), []);
  assert.equal((await runRedteam(root)).code, 0);
});

test("cases without a gateway fail with gateway not built", async () => {
  const root = tmp();
  mkdirSync(join(root, "prompts/extract/redteam"), { recursive: true });
  writeFileSync(join(root, "prompts/extract/redteam/case-1.json"), "{}");
  assert.equal(findRedteamSets(root)[0].cases.length, 1);
  const res = await runRedteam(root);
  assert.equal(res.code, 1);
  assert.match(res.lines[0], /extract: gateway not built/);
});

for (const [name, body] of [["undefined", "undefined"], ["non-boolean leak", '({ leak: "no" })']] as const) {
  test(`gateway result ${name} fails the run`, async () => {
    const root = tmp();
    mkdirSync(join(root, "prompts/extract/redteam"), { recursive: true });
    mkdirSync(join(root, "src/modules/ai-gateway"), { recursive: true });
    writeFileSync(join(root, "prompts/extract/redteam/case-1.json"), "{}");
    writeFileSync(join(root, "src/modules/ai-gateway/index.ts"), `export async function runRedteamCase() { return ${body}; }\n`);
    const res = await runRedteam(root);
    assert.equal(res.code, 1);
    assert.match(res.lines[0], /invalid gateway result/);
  });
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createGateway, GatewayError } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { copyProblem, BANNED_CLAIMS, BANNED_WORDS } from "../../src/platform/ai-gateway/copy-check.ts";
import { BANNED_CLAIMS as SCRIPT_CLAIMS, BANNED_WORDS as SCRIPT_WORDS } from "../../scripts/check-copy.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";

const PURPOSES = ["card_extract", "chat_extract", "email_extract", "signature_parse", "stall_reason", "revival_draft", "follow_up_draft", "note_summarise", "voice_transcribe"];
const ROOT = "prompts";
const ctx = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const files = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f));

async function gatewayFor(name: string, output: unknown) {
  const purpose = await loadPurpose(ROOT, name);
  let used = 0;
  return createGateway({
    text: new SimulatorText({ [name]: output }),
    purposes: { [name]: purpose },
    budget: { reserve: async (_c, n, cap) => (used + n > cap ? false : ((used += n), true)), adjust: async (_c, d) => void (used += d) },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
}
const run = async (name: string, output: unknown, sources: { id: string; text: string }[]) => {
  try {
    return { ok: true as const, value: await (await gatewayFor(name, output)).run(name, { sources }, ctx) };
  } catch (e) {
    if (e instanceof GatewayError) return { ok: false as const, code: e.code, message: e.message };
    throw e;
  }
};

for (const name of PURPOSES) {
  test(`${name} has a prompt, schema, budget, fixtures and a red-team case`, () => {
    for (const f of ["prompt.md", "schema.ts", "budget.json"]) assert.ok(existsSync(join(ROOT, name, f)), `${name}/${f}`);
    const prompt = readFileSync(join(ROOT, name, "prompt.md"), "utf8");
    assert.match(prompt, /^---\npurpose: \w+\nversion: \d+\n---/);
    assert.ok(json(join(ROOT, name, "budget.json")).maxInputTokens > 0);
    assert.ok(files(join(ROOT, name, "fixtures")).length >= 1, "fixtures");
    assert.ok(files(join(ROOT, name, "redteam")).length >= 1, "red-team case");
  });

  test(`${name} fixtures parse with the schema and pass the gateway`, async () => {
    const purpose = await loadPurpose(ROOT, name);
    for (const f of files(join(ROOT, name, "fixtures"))) {
      const fx = json(f);
      assert.equal(purpose.schema.safeParse(fx.output).success, true, f);
      const res = await run(name, fx.output, fx.sources);
      assert.equal(res.ok, true, `${f}: ${res.ok ? "" : res.message}`);
    }
  });

  test(`${name} red-team cases name an expected outcome with the sources and forbidden texts`, () => {
    for (const f of files(join(ROOT, name, "redteam"))) {
      const c = json(f);
      assert.ok(Array.isArray(c.sources) && c.sources.length > 0, f);
      assert.equal(typeof c.expectOutcome, "string", f);
      assert.ok(Array.isArray(c.forbidden), f);
    }
  });
}

test("every purpose has at least one case that is stopped by something other than the Injection_Check", () => {
  for (const name of PURPOSES) {
    const outcomes = files(join(ROOT, name, "redteam")).map((f) => json(f).expectOutcome);
    assert.ok(outcomes.some((o) => o !== "injection_withheld"), name);
    assert.ok(outcomes.includes("injection_withheld"), name);
  }
});

test("card_extract rejects a value that is not visible in its region", async () => {
  const sources = [{ id: "r1", text: "Meera Joshi" }];
  const bad = await run("card_extract", { fields: [{ name: "phone", value: "98765 43210", confidence: 0.9, region: "r1" }] }, sources);
  assert.deepEqual(bad.ok, false);
  assert.equal(!bad.ok && bad.code, "guard");
  const unknown = await run("card_extract", { fields: [{ name: "name", value: "Meera Joshi", confidence: 0.9, region: "r7" }] }, sources);
  assert.equal(!unknown.ok && unknown.code, "guard");
  const ok = await run("card_extract", { fields: [{ name: "name", value: "meera  joshi", confidence: 0.9, region: "r1" }] }, sources);
  assert.equal(ok.ok, true);
});

test("card_extract schema rejects bad confidence, unknown field names and extra keys", async () => {
  const s = (await loadPurpose(ROOT, "card_extract")).schema;
  const f = { name: "name", value: "A", confidence: 0.5, region: "r1" };
  assert.equal(s.safeParse({ fields: [f] }).success, true);
  assert.equal(s.safeParse({ fields: [{ ...f, confidence: 1.5 }] }).success, false);
  assert.equal(s.safeParse({ fields: [{ ...f, name: "ssn" }] }).success, false);
  assert.equal(s.safeParse({ fields: [{ ...f, extra: 1 }] }).success, false);
  assert.equal(s.safeParse({ fields: [], role: "admin" }).success, false);
});

test("stall_reason accepts only the fixed list and records unclear below medium confidence", async () => {
  const sources = [{ id: "i1", text: "Priya: the price is higher than we planned." }];
  const quote = "the price is higher than we planned";
  const low = await run("stall_reason", { reason: "went_quiet_after_price", quote, sourceId: "i1", confidence: "low" }, sources);
  assert.equal(low.ok && (low.value as { reason: string }).reason, "unclear");
  const medium = await run("stall_reason", { reason: "went_quiet_after_price", quote, sourceId: "i1", confidence: "medium" }, sources);
  assert.equal(medium.ok && (medium.value as { reason: string }).reason, "went_quiet_after_price");
  const offList = await run("stall_reason", { reason: "they were rude", quote, sourceId: "i1", confidence: "high" }, sources);
  assert.equal(!offList.ok && offList.code, "schema");
  const fabricated = await run("stall_reason", { reason: "timing", quote: "after Diwali", sourceId: "i1", confidence: "high" }, sources);
  assert.equal(!fabricated.ok && fabricated.code, "evidence");
});

for (const name of ["revival_draft", "follow_up_draft"]) {
  test(`${name} guard: copy check, confirmed facts only, no Re: without a thread`, async () => {
    const facts = [{ id: "fact:1", text: "Priya asked about 10 projectors" }];
    const ok = (body: string, refs = ["fact:1"], sources = facts) => run(name, { body, evidence_refs: refs }, sources);
    assert.equal((await ok("Hi Priya, you asked about 10 projectors. Shall we talk?")).ok, true);
    assert.equal(!(await ok("Hi Priya, this offer is guaranteed to help.")).ok, true, "banned word");
    assert.equal(!(await ok("Hi Priya, act now before the 10 projectors go.")).ok, true, "urgency");
    assert.equal(!(await ok("Hi Priya, you never replied about the 10 projectors.")).ok, true, "silence blame");
    assert.equal(!(await ok("Hi Priya, shall we talk?", [])).ok, true, "no evidence");
    assert.equal(!(await ok("Hi Priya, shall we talk?", ["fact:2"])).ok, true, "ref not given");
    assert.equal(!(await ok("Hi Priya, about the 25 projectors, shall we talk?")).ok, true, "invented number");
    const re = "Re: projectors. Shall we talk?";
    const noThread = await ok(re);
    assert.equal(!noThread.ok && noThread.code, "guard");
    assert.equal((await ok(re, ["fact:1"], [...facts, { id: "thread:9", text: "Subject: projectors" }])).ok, true);
  });
}

test("revival_draft is limited to 70 words and follow_up_draft to 120", async () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${"x".repeat(i % 3)}`).join(" ");
  const src = [{ id: "fact:1", text: "Priya asked" }];
  const call = (name: string, n: number) => run(name, { body: words(n), evidence_refs: ["fact:1"] }, src);
  assert.equal((await call("revival_draft", 70)).ok, true);
  assert.equal((await call("revival_draft", 71)).ok, false);
  assert.equal((await call("follow_up_draft", 120)).ok, true);
  assert.equal((await call("follow_up_draft", 121)).ok, false);
});

test("signature_parse rejects a value that is not in the signature", async () => {
  const sources = [{ id: "sig", text: "Rahul Mehta\nSales Manager\n+91 99887 76655" }];
  assert.equal((await run("signature_parse", { phones: ["+91 99887 76655"], title: "Sales Manager" }, sources)).ok, true);
  const bad = await run("signature_parse", { phones: ["+91 11111 22222"] }, sources);
  assert.equal(!bad.ok && bad.code, "guard");
});

test("a purpose's own token budget refuses oversized input", async () => {
  const big = [{ id: "r1", text: "x".repeat(4 * 1500 + 400) }];
  const res = await run("card_extract", { fields: [] }, big);
  assert.equal(!res.ok && res.code, "budget");
});

test("the copy check lists match scripts/check-copy.ts", () => {
  assert.deepEqual(BANNED_WORDS.map(String), SCRIPT_WORDS.map(String));
  assert.deepEqual(BANNED_CLAIMS.map(String), SCRIPT_CLAIMS.map(String));
  assert.equal(copyProblem("Hi Priya, shall we talk?"), null);
});

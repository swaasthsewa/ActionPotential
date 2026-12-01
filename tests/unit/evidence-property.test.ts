// Property 11 / AC-P10: every accepted Fact quote occurs verbatim in its Source_Item; every fabricated one is rejected.
// fast-check is not installed, so this uses a seeded PRNG. Set FAST_CHECK_SEED to replay a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateway, GatewayError, type Schema } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";

const ITERATIONS = 300;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261201) >>> 0;

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHA = "abcdefghijklmnopqrstuvwxyz ABCDEFG0123456789.,@-";
// any: Property test feeds arbitrary model outputs, so the type is loose on purpose.
const schema: Schema<any> = { safeParse: (v) => ({ success: true, data: v }) };
const ctx = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

test(`evidence is verbatim (${ITERATIONS} iterations, seed ${seed})`, async () => {
  const rnd = mulberry32(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  const str = (min: number, max: number) => Array.from({ length: min + int(max - min + 1) }, () => ALPHA[int(ALPHA.length)]).join("");

  for (let i = 0; i < ITERATIONS; i++) {
    try {
      const sources = Array.from({ length: 1 + int(3) }, (_, k) => ({ id: `s${k}`, text: str(10, 60) }));
      const n = 1 + int(4);
      const facts = Array.from({ length: n }, () => {
        const s = sources[int(sources.length)];
        if (rnd() < 0.5) {
          const a = int(s.text.length);
          const b = a + 1 + int(s.text.length - a);
          return { quote: s.text.slice(a, b), sourceId: s.id };
        }
        const wrong = rnd() < 0.3;
        return { quote: str(3, 12) + "#", sourceId: wrong ? "none" : s.id }; // "#" is outside the source alphabet
      });
      const gw = createGateway({
        text: new SimulatorText({ p: { facts } }),
        purposes: { p: { name: "p", systemPrompt: "unrelated prompt text", schema } },
        budget: { reserve: async () => true, adjust: async () => {} },
        dailyTokenBudget: 1_000_000,
        record: async () => {},
        clockMs: () => 0,
      });
      const verbatim = (f: { quote: string; sourceId: string }) => sources.some((s) => s.id === f.sourceId && s.text.includes(f.quote));
      const expectAccept = facts.every(verbatim);
      let accepted = true;
      try {
        // any: Property test feeds arbitrary model outputs, so the type is loose on purpose.
        const out: any = await gw.run("p", { sources }, ctx);
        for (const f of out.facts) assert.ok(verbatim(f));
      } catch (e) {
        if (!(e instanceof GatewayError) || e.code !== "evidence") throw e;
        accepted = false;
      }
      assert.equal(accepted, expectAccept);
    } catch (e) {
      console.error(`evidence property failed at iteration ${i}; replay with FAST_CHECK_SEED=${seed}`);
      throw e;
    }
  }
});

// Worker Gateway assembly: all prompts load, late-bound text port, budget through SQL, simulator refused in production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLiveGateway, loadAllPurposes } from "../../src/live-gateway.ts";
import { GatewayError, type GatewayRecord } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import type { AiTextPort } from "../../src/platform/ports/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const ctx = { workspaceId: WS, clockOffsetDays: 0 };

/** Fake pool: ai_usage reserve succeeds while under the cap; everything else answers with no rows. */
function fakeClient(cap: { n: number }) {
  const scoped = async (_ws: string, fn: (tx: { query: (s: string, p?: unknown[]) => Promise<unknown> }) => Promise<unknown>) =>
    fn({
      query: async (s: string, p: unknown[] = []) => {
        if (s.includes("RETURNING tokens")) return { rows: Number(p[1]) <= cap.n ? [{ tokens: p[1] }] : [] };
        return { rows: [] };
      },
    });
  return { query: async () => ({ rows: [] }), scoped } as never;
}

test("every prompts/ folder loads as a purpose", async () => {
  const p = await loadAllPurposes("prompts");
  for (const n of ["card_extract", "chat_extract", "email_extract", "stall_reason", "revival_draft"]) assert.ok(p[n], n);
});

test("a missing prompts root fails start-up instead of running with no purposes", async () => {
  await assert.rejects(() => buildLiveGateway({ client: fakeClient({ n: 1e6 }), promptsRoot: "tests/fixtures-none", dailyTokenBudget: 1, text: () => undefined, record: () => {}, allowSimulator: true }));
});

test("the text port is read at call time and calls are recorded", async () => {
  let port: AiTextPort | undefined;
  const records: GatewayRecord[] = [];
  const g = await buildLiveGateway({ client: fakeClient({ n: 1e6 }), promptsRoot: "prompts", dailyTokenBudget: 1e6, text: () => port, record: (r) => records.push(r), allowSimulator: true });
  await assert.rejects(() => g.run("stall_reason", { sources: [{ id: "a", text: "hello" }] }, ctx), /not ready/);
  port = new SimulatorText();
  assert.equal(records[0]?.outcome, "provider"); // not-ready surfaces as a recorded provider rejection
  const before = records.length;
  await g.run("stall_reason", { sources: [{ id: "a", text: "hello" }] }, ctx).catch((e) => assert.ok(e instanceof GatewayError));
  assert.ok(records.length > before);
});

test("the daily budget is enforced through the SQL store", async () => {
  const g = await buildLiveGateway({ client: fakeClient({ n: 0 }), promptsRoot: "prompts", dailyTokenBudget: 10, text: () => new SimulatorText(), record: () => {}, allowSimulator: true });
  await assert.rejects(() => g.run("stall_reason", { sources: [{ id: "a", text: "hello" }] }, ctx), (e: unknown) => e instanceof GatewayError && e.code === "budget");
});

test("a Simulator text port is refused when not allowed (production without sandbox)", async () => {
  const g = await buildLiveGateway({ client: fakeClient({ n: 1e6 }), promptsRoot: "prompts", dailyTokenBudget: 1e6, text: () => new SimulatorText(), record: () => {}, allowSimulator: false });
  await assert.rejects(() => g.run("stall_reason", { sources: [{ id: "a", text: "hello" }] }, ctx), (e: unknown) => e instanceof GatewayError && e.code === "provider" && /AI_MODE/.test(e.message));
});

// Simulated stall_reason through the real Gateway and schema (AC-R10.2, AC-R28.2a, AC-R46.7): price talk reads as
// went_quiet_after_price with a verbatim quote; anything else stays unclear. Keeps the demo's stalled deal at its seeded reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { stallReason, type Opportunity } from "../../src/modules/revival/index.ts";
import { dealHistory } from "../../src/modules/demo/pg-store.ts";
import { buildSeed } from "../../seed/index.ts";

const CTX = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

async function gateway() {
  return createGateway({
    text: new SimulatorText(),
    purposes: { stall_reason: await loadPurpose("prompts", "stall_reason") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
}

const opp = (recent: { id: string; text: string }[]): Opportunity =>
  ({ id: "o1", personId: "p1", stage: "negotiating", lastInteractionAt: "2026-08-03T00:00:00.000Z", lastMessageFrom: "them", messageCount: 10, meetingCount: 3, valueQuoted: 400000, recent }) as unknown as Opportunity;

test("the seeded stalled deal reads as went quiet after the price, quoting its own line", async () => {
  const g = await gateway();
  const recent = dealHistory(buildSeed(new Date("2026-12-01T09:00:00Z")).stalledDeal).slice(-5).reverse().map((h, i) => ({ id: `i${i}`, text: h.summary }));
  const r = await stallReason(g, opp(recent), CTX);
  assert.equal(r.reason, "went_quiet_after_price");
  assert.ok(r.evidence && recent.some((s) => s.id === r.evidence!.sourceId && s.text.includes(r.evidence!.quote)));
});

test("no price talk stays unclear with no Evidence", async () => {
  const r = await stallReason(await gateway(), opp([{ id: "i1", text: "Asked about delivery to the branches" }]), CTX);
  assert.deepEqual([r.reason, r.evidence], ["unclear", null]);
});

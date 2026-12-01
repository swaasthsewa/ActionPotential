// Card_Reader (task 21.1), simulated drafts against the real guards (tasks 21.5, 23.5), clear-no detection and the demo's
// stalled deal (tasks 23.1, 25.2). AC-R4.3, AC-R28.1a, AC-R28.6a, AC-R10.1, AC-R10.5, AC-R10.6b, AC-R11, AC-R13.8
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCardReader, CARD_READ, type CardReaderDeps } from "../../src/modules/cards/reader.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorVision } from "../../src/platform/simulators/index.ts";
import { simulateFollowUp, simulateRevival } from "../../src/platform/simulators/extract-rules.ts";
import { wrapData, type GatewayRecord } from "../../src/platform/ai-gateway/index.ts";
import type { AiVisionPort } from "../../src/platform/ports/index.ts";
import { isClearNo, score, detectStalled, type Opportunity } from "../../src/modules/revival/index.ts";
import { clearNoOf } from "../../src/job-deps.ts";
import { dealHistory } from "../../src/modules/demo/pg-store.ts";
import { buildSeed } from "../../seed/index.ts";

const CTX = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const FIXTURE = { regions: [{ id: "r1", text: "Kavya Reddy", box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 } }, { id: "r2", text: " ", box: { x: 0.1, y: 0.3, width: 0.5, height: 0.1 } }] };

async function reader(port: AiVisionPort | undefined, over: Partial<CardReaderDeps> = {}) {
  let used = 0;
  const records: GatewayRecord[] = [];
  const r = createCardReader({
    vision: () => port,
    purpose: await loadPurpose("prompts", CARD_READ),
    budget: { reserve: async (_c, n, cap) => (used + n > cap ? false : ((used += n), true)), adjust: async (_c, d) => void (used += d) },
    dailyTokenBudget: 100_000,
    record: async (x) => void records.push(x),
    clockMs: () => 0,
    allowSimulator: true,
    ...over,
  });
  return { r, records, used: () => used };
}
const live = (fn: AiVisionPort["read"]): AiVisionPort => ({ kind: "live", read: fn });

test("a live reading returns the regions with text, records the call and charges the reported tokens", async () => {
  let seen = "";
  const { r, records, used } = await reader(live(async (req) => ((seen = req.purpose), { output: FIXTURE, tokens: 900 })));
  const out = await r.read(PHOTO, CTX);
  assert.deepEqual(out, { ok: true, regions: [FIXTURE.regions[0]], simulated: false, unreadable: false });
  assert.equal(seen, "card_read");
  assert.equal(used(), 900);
  assert.equal(records[0].outcome, "ok");
});

test("no port, a refused Simulator, the budget, a provider error and a bad answer each fail with a reason", async () => {
  assert.equal((await (await reader(undefined)).r.read(PHOTO, CTX)).ok === false, true);
  const noSim = await (await reader(new SimulatorVision(), { allowSimulator: false })).r.read(PHOTO, CTX);
  assert.equal(!noSim.ok && noSim.code, "not_set_up");
  const poor = await (await reader(live(async () => ({ output: FIXTURE, tokens: 1 })), { dailyTokenBudget: 10 })).r.read(PHOTO, CTX);
  assert.equal(!poor.ok && poor.code, "budget");
  const down = await reader(live(async () => {
    throw new Error("timeout");
  }));
  const d = await down.r.read(PHOTO, CTX);
  assert.equal(!d.ok && d.code, "provider");
  assert.equal(down.used(), 0, "the reserved tokens are given back");
  const junk = await (await reader(live(async () => ({ output: { regions: [{ id: "r1", text: "x", box: { x: 2, y: 0, width: 1, height: 1 } }] }, tokens: 5 })))).r.read(PHOTO, CTX);
  assert.equal(!junk.ok && junk.code, "schema");
});

test("the Vision Simulator reads a synthetic card and says it is simulated", async () => {
  const out = await (await reader(new SimulatorVision())).r.read(PHOTO, CTX);
  assert.ok(out.ok && out.simulated && out.regions.length >= 4);
  const again = await (await reader(new SimulatorVision())).r.read(PHOTO, CTX);
  assert.deepEqual(again, out, "the same photo reads the same way");
});

test("the simulated follow-up and revival drafts pass their real guards", async () => {
  const follow = await loadPurpose("prompts", "follow_up_draft");
  const fInput = { sources: [{ id: "fact:person", text: "Kavya Reddy" }, { id: "fact:event", text: "Delhi Stationery Expo" }] };
  const f = simulateFollowUp(wrapData(fInput.sources));
  assert.equal(follow.schema.safeParse(f).success, true);
  assert.equal(follow.guard?.(f, fInput) ?? null, null);
  assert.match(f.body, /^Hi Kavya, thank you for stopping by our stall at Delhi Stationery Expo\./);

  const revival = await loadPurpose("prompts", "revival_draft");
  const rInput = { sources: [{ id: "context:stall", text: "went_quiet_after_price" }, { id: "context:now", text: "Our new term prices start next month." }] };
  const r = simulateRevival(wrapData(rInput.sources));
  assert.equal(revival.schema.safeParse(r).success, true);
  assert.equal(revival.guard?.(r, rInput) ?? null, null);
  assert.match(r.body, /Would it help to talk about the price again\?/);
  assert.match(r.body, /just tell me and I will not follow up/);
  const long = simulateRevival(wrapData([{ id: "context:now", text: "word ".repeat(80).trim() }]));
  assert.ok(long.body.split(/\s+/).length <= 70);
});

test("a clear no is recognised in English and Hinglish, and an unassessed reply counts as no", () => {
  for (const t of ["Not interested, thanks", "No thank you.", "Please stop messaging me", "We went with another supplier", "Humein nahi chahiye", "ab mat bhejo"]) assert.equal(isClearNo(t), true, t);
  for (const t of ["Will review the quote with my partner", "Can you send the price list?", "No problem, Friday works"]) assert.equal(isClearNo(t), false, t);
  assert.equal(clearNoOf(null), true);
  assert.equal(clearNoOf(undefined), true);
  assert.equal(clearNoOf(true), true);
  assert.equal(clearNoOf(false), false);
});

test("the demo's stalled deal history gives the seed's counts and scores 82 (task 25.1)", () => {
  const at = new Date("2026-12-01T00:00:00Z");
  const d = buildSeed(at).stalledDeal;
  const h = dealHistory(d);
  assert.equal(h.filter((x) => x.channel !== "meeting").length, d.messageCount);
  assert.equal(h.filter((x) => x.channel === "meeting").length, d.meetingCount);
  const last = h[h.length - 1];
  assert.equal(last.direction, "inbound");
  assert.equal(last.at, d.lastInteractionAt);
  assert.equal(isClearNo(last.summary), false, "their last message is not a no");
  const opp: Opportunity = { id: "o", personId: "p", status: "open", stage: d.stage, lastInteractionAt: last.at, lastMessageFrom: "them", lastMessageClearNo: clearNoOf(false), messageCount: d.messageCount, meetingCount: d.meetingCount, valueQuoted: d.valueQuoted, recent: [] };
  assert.equal(detectStalled([opp], CTX, 45, () => at).length, 1);
  assert.equal(score(opp, d.stallReason, at).score, 82);
});

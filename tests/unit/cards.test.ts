// Card_Extractor over Simulator fixtures. AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import type { AiTextPort } from "../../src/platform/ports/index.ts";
import { extractCard, extractCards, type CardInput } from "../../src/modules/cards/index.ts";
import { CTX } from "./consent-fakes.ts";

const box = (n: number) => ({ x: 0, y: n * 0.2, width: 1, height: 0.2 });
const fixture = (name: string) => JSON.parse(readFileSync(`prompts/card_extract/fixtures/${name}.json`, "utf8"));

const field = (name: string, value: string, region: string, confidence = 0.9) => ({ name, value, confidence, region });
/** Model output per card, keyed by the card prefix of the region ids (`c1_r1` belongs to card c1). */
const OUTPUT: Record<string, unknown> = {
  c1: fixture("expo-card").output && {
    fields: fixture("expo-card").output.fields.map((f: { region: string }) => ({ ...f, region: `c1_${f.region}` })),
  },
  c3: { fields: [], unreadable: true },
  c4: { fields: [] },
  c5: { fields: [field("name", "Ravi Shah", "c5_r1"), field("email", "ravi@shah.example", "c5_r2", 0.5), field("phone", "98450 11111", "c5_r2"), field("phone", "98450 22222", "c5_r3")] },
  c6: { fields: [{ name: "name", value: "Not in the card", confidence: 0.9, region: "c6_r1" }] },
};

const text: AiTextPort = {
  kind: "simulator",
  async generate(req) {
    const id = /\[source (\w+?)_/.exec(req.data)![1]!;
    return new SimulatorText({ card_extract: OUTPUT[id] }).generate(req);
  },
};

async function gateway() {
  const purpose = await loadPurpose("prompts", "card_extract");
  let used = 0;
  let calls = 0;
  const gw = createGateway({
    text: { kind: "simulator", generate: (r) => (calls++, text.generate(r)) },
    purposes: { card_extract: purpose },
    budget: { reserve: async (_c, n, cap) => (used + n > cap ? false : ((used += n), true)), adjust: async (_c, d) => void (used += d) },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
  return { gw, calls: () => calls };
}

const card = (id: string, texts: string[]): CardInput => ({ cardId: id, regions: texts.map((t, i) => ({ id: `${id}_r${i + 1}`, text: t, box: box(i) })) });

const C1 = card("c1", ["Priya Nair", "Head of Procurement, Lakshmi Schools", "+91 98765 43210  priya@lakshmischools.example", "Stall 14, Hall B"]);
const BLANK = card("c2", ["", "  "]);
const SMUDGE = card("c3", ["~~ ## ~~"]);
const FLYER = card("c4", ["Sale 50% off all week"]);
const C5 = card("c5", ["Ravi Shah", "ravi@shah.example 98450 11111", "98450 22222"]);

test("extracts each field with its image region and confidence (AC-R4.3)", async () => {
  const { gw } = await gateway();
  const o = await extractCard(gw, C1, CTX);
  assert.equal(o.status, "extracted");
  if (o.status !== "extracted") return;
  assert.equal(o.card.name?.value, "Priya Nair");
  assert.equal(o.card.name?.regionId, "c1_r1");
  assert.deepEqual(o.card.name?.box, box(0));
  assert.equal(o.card.name?.confidence, 0.97);
  assert.equal(o.card.title?.value, "Head of Procurement");
  assert.equal(o.card.organisation?.regionId, "c1_r2");
  assert.deepEqual(o.card.phones.map((p) => p.value), ["+91 98765 43210"]);
  assert.deepEqual(o.card.emails.map((p) => p.value), ["priya@lakshmischools.example"]);
  assert.equal(o.card.website, null);
  assert.equal(o.card.address, null);
});

test("region text no field accounts for is kept as other text with its region", async () => {
  const { gw } = await gateway();
  const o = await extractCard(gw, C1, CTX);
  assert.equal(o.status, "extracted");
  if (o.status !== "extracted") return;
  assert.deepEqual(o.card.other, [{ text: "Stall 14, Hall B", regionId: "c1_r4", box: box(3) }]);
});

test("several phones and emails are all kept", async () => {
  const { gw } = await gateway();
  const o = await extractCard(gw, C5, CTX);
  assert.equal(o.status, "extracted");
  if (o.status !== "extracted") return;
  assert.deepEqual(o.card.phones.map((p) => [p.value, p.regionId]), [["98450 11111", "c5_r2"], ["98450 22222", "c5_r3"]]);
  assert.equal(o.card.emails[0]?.confidence, 0.5);
});

test("a card with no text is unreadable and the gateway is not called", async () => {
  const { gw, calls } = await gateway();
  assert.deepEqual(await extractCard(gw, BLANK, CTX), { cardId: "c2", status: "unreadable" });
  assert.equal(calls(), 0);
});

test("a card the model reports unreadable is unreadable (AC-R4.4)", async () => {
  const { gw } = await gateway();
  assert.deepEqual(await extractCard(gw, SMUDGE, CTX), { cardId: "c3", status: "unreadable" });
});

test("readable text with no card fields is reported as not a card (AC-R4.4)", async () => {
  const { gw } = await gateway();
  assert.deepEqual(await extractCard(gw, FLYER, CTX), { cardId: "c4", status: "not_a_card" });
});

test("a card with only a title or address is not a business card", async () => {
  const only = { fields: [field("title", "Manager", "c7_r1"), field("address", "Pune", "c7_r1")] };
  const port: AiTextPort = { kind: "simulator", generate: (r) => new SimulatorText({ card_extract: only }).generate(r) };
  const purpose = await loadPurpose("prompts", "card_extract");
  const gw = createGateway({
    text: port, purposes: { card_extract: purpose }, budget: { reserve: async () => true, adjust: async () => {} },
    dailyTokenBudget: 1_000_000, record: async () => {}, clockMs: () => 0,
  });
  assert.equal((await extractCard(gw, card("c7", ["Manager, Pune"]), CTX)).status, "not_a_card");
});

test("a refused call is reported as failed with its code (a value not visible in its region)", async () => {
  const { gw } = await gateway();
  assert.deepEqual(await extractCard(gw, card("c6", ["Somebody Else"]), CTX), { cardId: "c6", status: "failed", code: "guard" });
});

test("an unreadable card, a non-card and a refusal do not stop the later cards (AC-R4.5)", async () => {
  const { gw } = await gateway();
  const r = await extractCards(gw, [BLANK, SMUDGE, FLYER, card("c6", ["Somebody Else"]), C1, C5], CTX);
  assert.deepEqual(r.outcomes.map((o) => [o.cardId, o.status]), [
    ["c2", "unreadable"], ["c3", "unreadable"], ["c4", "not_a_card"], ["c6", "failed"], ["c1", "extracted"], ["c5", "extracted"],
  ]);
  assert.deepEqual(r.counts, { extracted: 2, unreadable: 2, notACard: 1, failed: 1 });
});

test("an empty batch gives an empty result", async () => {
  const { gw } = await gateway();
  assert.deepEqual(await extractCards(gw, [], CTX), { outcomes: [], counts: { extracted: 0, unreadable: 0, notACard: 0, failed: 0 } });
});

test("malformed model output never throws: a missing fields array fails the card, bad fields are dropped", async () => {
  const reply = (out: unknown) => ({ run: async () => out }) as unknown as Parameters<typeof extractCard>[0];
  const c = card("c8", ["Asha Rao", "asha@rao.example"]);
  assert.deepEqual(await extractCard(reply({}), c, CTX), { cardId: "c8", status: "failed", code: "invalid_output" });
  assert.deepEqual(await extractCard(reply(null), c, CTX), { cardId: "c8", status: "failed", code: "invalid_output" });
  const mixed = { fields: [field("name", "Asha Rao", "c8_r1", 1.4), field("name", "Asha Rao", "nope"), field("name", "Asha Rao", "c8_r1", Number.NaN), field("email", "asha@rao.example", "c8_r2", 0.8), null] };
  const r = await extractCard(reply(mixed), c, CTX);
  assert.equal(r.status, "extracted");
  if (r.status !== "extracted") return;
  assert.equal(r.card.name, null);
  assert.equal(r.card.emails[0]?.regionId, "c8_r2");
  assert.ok(r.card.emails[0]?.box);
});

// The seed's dashboard cases (CR-01 task 18.1): CR1-R49.1, CR1-R49.2, with AC-R13.4, AC-R13.8, AC-R24.7, AC-R10.1, AC-R9.2.
// Pure checks of buildSeed: the five cases are there with reserved data, they leave the existing seed (and so the demo-path e2e)
// as it was, and the dates behave at every time of day. tests/unit/demo-seed-cases-pg.test.ts checks a written copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeed, rupees, type SeedCase, type SeedCaseKey } from "../../seed/index.ts";
import { COUNTERPART_EMAIL, PRIYA_PHONE } from "../../seed/whatsapp.ts";
import { parseMailbox } from "../../src/modules/import-mailbox/index.ts";
import { detectStalled, stallReason, type Opportunity } from "../../src/modules/revival/index.ts";
import { nextAction, type NextActionFacts } from "../../src/modules/next-action/index.ts";
import { DEMO_VISITOR } from "../../src/modules/demo/actions.ts";
import { seedCardReading } from "../../src/modules/demo/pg-store.ts";
import { SIMULATED_CARDS, simulatedCardRegions } from "../../src/platform/simulators/cards.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { scanText } from "../../scripts/scan-secrets.ts";

const AT = new Date("2026-12-01T09:00:00.000Z");
const CTX = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };
const HOUR_MS = 3_600_000;
const caseOf = (key: SeedCaseKey, at = AT): SeedCase => {
  const c = buildSeed(at).cases.find((x) => x.key === key);
  assert.ok(c, key);
  return c;
};
/** The case's deal as the revival store reads it: the history's last line and counts, the 5 newest lines as `recent`. */
const asOpportunity = (c: SeedCase): Opportunity => {
  const lines = c.history.filter((h) => h.direction !== "met");
  const last = lines[lines.length - 1];
  assert.ok(last && c.deal);
  return {
    id: `o-${c.key}`,
    personId: `p-${c.key}`,
    status: "open",
    stage: c.deal.stage === "won" ? "negotiating" : c.deal.stage,
    lastInteractionAt: last.at,
    lastMessageFrom: last.direction === "outbound" ? "us" : "them",
    lastMessageClearNo: false,
    messageCount: lines.filter((h) => h.channel !== "meeting").length,
    meetingCount: lines.filter((h) => h.channel === "meeting").length,
    valueQuoted: c.deal.valueQuoted,
    recent: [...c.history].reverse().slice(0, 5).map((h, i) => ({ id: `i${i}`, text: h.summary })),
  };
};
const facts = (over: Partial<NextActionFacts>): NextActionFacts => ({
  status: "active",
  withdrawnAt: null,
  hasFollowUpBasis: true,
  awaitingMyReply: false,
  promiseDueDates: [],
  hotEventTimes: [],
  opportunity: null,
  saidNo: false,
  isMinor: false,
  lastRevivedAt: null,
  ...over,
});

test("the seed holds the five dashboard cases of CR1-R49.1, once each", () => {
  const keys = buildSeed(AT).cases.map((c) => c.key);
  assert.deepEqual([...keys].sort(), ["hot_capture", "minor_guardian", "owes_reply", "withdrawn_quoted", "won_deal"]);
  assert.deepEqual(buildSeed(AT).cases.map((c) => c.person.name), ["Ananya Rao", "Aarav Patel", "Vikram Desai", "Suresh Kulkarni", "Rohan Mehta"]);
});

test("the existing seed is unchanged: the stalled deal, the people, the events and their captures (CR1-R49.2)", () => {
  const s = buildSeed(AT);
  assert.equal(s.stalledDeal.person, "Kabir Mehta");
  assert.equal(s.stalledDeal.expectedScore, 82);
  assert.equal(s.stalledDeal.valueQuoted, 200_000);
  assert.equal(s.stalledDeal.summary, "Went quiet after the price, 4 months ago, score 82.");
  const byKey = new Map(s.events.map((e) => [e.key, e]));
  assert.deepEqual(
    (["expo", "earlier_expo", "open_house"] as const).map((k) => [byKey.get(k)?.name, byKey.get(k)?.captures.map((c) => c.name)]),
    [
      ["Delhi Stationery Expo", ["Aarav Khanna", "Bhavna Pillai", "Chirag Oberoi", "Deepa Nambiar", "Eshaan Gill"]],
      ["Pune Book Fair", ["Priya Nair"]],
      ["Greenfield School Open House", ["Farah Siddiqui", "Gaurav Bedi"]],
    ],
  );
  // The demo-path e2e captures two cards at the Delhi expo and expects "7 cards captured": the cases add none there.
  for (const c of s.cases) assert.notEqual("event" in c.source ? c.source.event : null, "expo", c.key);
  // The two new Events carry no seed captures of their own; only the cases write there.
  assert.deepEqual([byKey.get("mumbai_expo")?.captures, byKey.get("college_fair")?.captures], [[], []]);
});

test("the Delhi expo stays the most recent trade show, so the demo visitor still signs up at its booth", () => {
  const s = buildSeed(AT);
  const shows = s.events.filter((e) => e.kind === "trade_show").sort((a, b) => b.endsOn.localeCompare(a.endsOn));
  assert.equal(shows[0]?.key, "expo");
  assert.ok(shows[0]!.endsOn > shows[1]!.endsOn, "no tie on ends_on, which demoBoothEvent sorts by");
});

test("only reserved, distinct contact data: example.com addresses, +91 99999 0xxxx phones, no clash with any other seed person", () => {
  const s = buildSeed(AT);
  const taken = new Set<string>([
    ...s.events.flatMap((e) => e.captures.flatMap((c) => [c.name, c.email, c.phone])),
    s.stalledDeal.person,
    s.stalledDeal.email,
    s.stalledDeal.phone,
    DEMO_VISITOR.name,
    DEMO_VISITOR.email,
    `+91 ${DEMO_VISITOR.phone}`,
    ...SIMULATED_CARDS.flat(),
    ...parseMailbox(s.mailbox.mbox).kept.flatMap((m) => [m.from ?? ""]),
  ].filter((v): v is string => typeof v === "string" && v !== ""));
  const seen = new Set<string>();
  for (const c of s.cases) {
    const p = c.person;
    // CR1-R46.1, AC-R38.2: a minor's own contact is never recorded; their guardian's contact is, on the Guardian_Request.
    if (c.minor) {
      assert.deepEqual([p.email, p.phone], [null, null]);
      assert.match(c.guardian?.contact ?? "", /^[a-z0-9.]+@[a-z0-9-]+\.example\.com$/);
    }
    const email = c.minor ? (c.guardian?.contact ?? "") : (p.email ?? "");
    const phone = c.minor ? null : (p.phone ?? "");
    assert.match(email, /^[a-z0-9.]+@[a-z0-9-]+\.example\.com$/, email);
    if (phone !== null) assert.match(phone, /^\+91 99999 0\d{4}$/, phone);
    for (const v of [p.name, email, ...(phone === null ? [] : [phone])]) {
      assert.ok(![...taken].some((t) => t.includes(v)), `${v} is used elsewhere in the seed`);
      assert.ok(!seen.has(v), `${v} is used by two cases`);
      seen.add(v);
    }
    assert.ok(!s.chat.text.includes(email) && !(phone !== null && s.chat.text.includes(phone)) && !s.chat.text.includes(p.name), `${p.name} is not in the sample chat`);
    if (c.capture?.card) assert.deepEqual([c.capture.card.name, c.capture.card.email, c.capture.card.phone], [p.name, p.email, p.phone]);
  }
  assert.deepEqual(scanText("seed/cases.json", JSON.stringify(s.cases)), []);
});

test("withdrawn person: a quoted deal of Rs 65,000 that is stalled, read by the Simulator as went quiet after the price", async () => {
  const c = caseOf("withdrawn_quoted");
  assert.equal(c.person.organisation, "Lotus Public Trust");
  assert.equal(c.withdrawn, true);
  assert.equal(c.source.kind, "conversation");
  assert.deepEqual([c.deal?.stage, c.deal?.valueQuoted, c.deal?.stallReason], ["quoted", 65_000, "went_quiet_after_price"]);
  assert.equal(detectStalled([asOpportunity(c)], CTX, 45, () => AT).length, 1);
  const gateway = createGateway({
    text: new SimulatorText(),
    purposes: { stall_reason: await loadPurpose("prompts", "stall_reason") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
  // The copy labels the seeded reason Simulated, so it must be the reading the Simulator gives for this history.
  assert.equal((await stallReason(gateway, asOpportunity(c), CTX)).reason, c.deal?.stallReason);
});

test("minor: Aarav Patel, under 18, at the BrightFuture College Fair (a college fair), with the booth form note, no basis and a guardian contact (CR1-R46.1)", () => {
  const s = buildSeed(AT);
  const c = caseOf("minor_guardian");
  assert.equal(c.minor, true);
  assert.equal(c.source.kind, "booth_form");
  const fair = s.events.find((e) => e.key === (c.source.kind === "booth_form" ? c.source.event : ""));
  assert.deepEqual([fair?.name, fair?.kind], ["BrightFuture College Fair", "college_fair"]);
  assert.deepEqual([c.person.email, c.person.phone, c.guardian?.contact], [null, null, "kavita.patel@patel-family.example.com"]);
  assert.deepEqual(c.history.map((h) => h.summary), ["Answered under 18 on the booth form"]);
  assert.equal(c.deal, null);
  assert.equal(c.capture, undefined);
});

test("won deal: Vikram Desai, Narmada Publishers, Rs 1,85,000, with the quote in the history", () => {
  const c = caseOf("won_deal");
  assert.equal(c.person.organisation, "Narmada Publishers");
  assert.deepEqual([c.deal?.stage, c.deal?.valueQuoted], ["won", 185_000]);
  assert.equal(rupees(185_000), "Rs 1,85,000");
  // Recent enough not to be stalled while it was open.
  assert.equal(detectStalled([asOpportunity(c)], CTX, 45, () => AT).length, 0);
});

test("owes a reply: Suresh Kulkarni met at the Pune Book Fair, a Rs 88,000 quote, and his message is the last one", () => {
  const s = buildSeed(AT);
  const c = caseOf("owes_reply");
  assert.equal(c.person.organisation, "Deccan Vidya Mandir");
  assert.deepEqual(c.source, { kind: "card", event: "earlier_expo" });
  assert.equal(s.events.find((e) => e.key === "earlier_expo")?.name, "Pune Book Fair");
  assert.equal(c.capture?.agreement, "card_given", "the card given for a follow-up is his basis");
  assert.deepEqual([c.deal?.stage, c.deal?.valueQuoted], ["quoted", 88_000]);
  assert.equal(c.history.at(-1)?.direction, "inbound");
  assert.equal(detectStalled([asOpportunity(c)], CTX, 45, () => AT).length, 0, "an active deal, not a stalled one");
  const a = nextAction(facts({ awaitingMyReply: c.history.at(-1)?.direction === "inbound" }), AT);
  assert.deepEqual([a.kind, a.reason], ["follow_up", "You owe them a reply"]);
});

test("hot capture: Rohan Mehta of Apex Engineering, tagged hot under 72 hours ago at every time of day, with a booth form basis", () => {
  for (const hour of [0, 6, 12, 18, 23]) {
    const at = new Date(`2026-12-01T${String(hour).padStart(2, "0")}:59:00.000Z`);
    const c = caseOf("hot_capture", at);
    const age = at.getTime() - new Date(c.capture?.capturedAt ?? "").getTime();
    assert.ok(age > 0 && age < 72 * HOUR_MS, `captured ${age / HOUR_MS} hours before ${at.toISOString()}`);
    const a = nextAction(facts({ hotEventTimes: [c.capture?.capturedAt ?? ""] }), at);
    assert.deepEqual([a.kind, a.reason], ["follow_up", "Tagged hot at an event in the last 3 days"]);
  }
  const c = caseOf("hot_capture");
  assert.equal(c.person.organisation, "Apex Engineering");
  assert.equal(c.capture?.tag, "hot");
  assert.deepEqual(c.source, { kind: "booth_form", event: "mumbai_expo" });
  assert.equal(buildSeed(AT).events.find((e) => e.key === "mumbai_expo")?.kind, "trade_show");
});

test("the kept card: each field has its region, placed where the card photo and the Vision Simulator put that line", () => {
  const c = caseOf("hot_capture");
  assert.ok(c.capture?.card);
  const card = seedCardReading("cap-1", c.capture.card);
  // A photo the Simulator reads as a six-line card, so every line has a region to compare with.
  let n = 0;
  while (simulatedCardRegions(new Uint8Array([n])).length < 6) n++;
  const sim = simulatedCardRegions(new Uint8Array([n]));
  const fields = [card.name, card.title, card.organisation, card.phones[0], card.emails[0], card.website];
  assert.deepEqual(fields.map((f) => f?.value), ["Rohan Mehta", "Purchase Manager", "Apex Engineering", "+91 99999 01054", "rohan.mehta@apex-engineering.example.com", "www.apex-engineering.example.com"]);
  fields.forEach((f, i) => {
    assert.equal(f?.regionId, `r${i + 1}`);
    assert.deepEqual(f?.box, sim[i]?.box);
    assert.ok(f && f.confidence > 0 && f.confidence <= 1);
  });
  assert.equal(card.cardId, "cap-1");
  assert.deepEqual([card.address, card.other], [null, []]);
});

test("every quoted price line states the deal's amount, which the price Fact quotes", () => {
  for (const c of buildSeed(AT).cases) {
    const priced = c.history.filter((h) => h.quotesPrice);
    if (c.deal?.valueQuoted == null) {
      assert.equal(priced.length, 0, c.key);
      continue;
    }
    assert.equal(priced.length, 1, c.key);
    assert.ok(priced[0]!.summary.includes(rupees(c.deal.valueQuoted)), priced[0]!.summary);
  }
});

test("the three-source person needs nothing new: Priya Nair's card phone is in the chat and her card address sends a mail thread", () => {
  const s = buildSeed(AT);
  const priya = s.events.flatMap((e) => e.captures).find((c) => c.name === "Priya Nair");
  assert.ok(priya?.savedAsPerson && priya.email && priya.phone === PRIYA_PHONE);
  assert.ok(s.chat.text.includes(PRIYA_PHONE));
  const box = parseMailbox(s.mailbox.mbox);
  assert.ok(box.kept.some((m) => (m.from ?? "").includes(priya.email!)), "a mail from the address on her card");
  assert.ok(s.chat.text.includes(COUNTERPART_EMAIL));
});

test("the cases move with the Clock: the same reading gives the same cases, a later one moves every date", () => {
  const a = buildSeed(AT).cases;
  const b = buildSeed(new Date(AT.getTime() + 10 * 86_400_000)).cases;
  assert.deepEqual(buildSeed(AT).cases, a);
  const dates = (cs: SeedCase[]) => cs.flatMap((c) => [...c.history.map((h) => h.at), ...(c.capture ? [c.capture.capturedAt] : [])]);
  const before = dates(a);
  const after = dates(b);
  assert.equal(before.length, after.length);
  before.forEach((d, i) => assert.equal(new Date(after[i]!).getTime() - new Date(d).getTime(), 10 * 86_400_000));
});

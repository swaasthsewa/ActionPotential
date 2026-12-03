// CR1-R35.1, CR1-R35.3 (Revival lens), CR1-R36.1 to CR1-R36.5, CR1-R37.1 to CR1-R37.3, OD-P = A (CR-01 tasks 28.1 to 28.4):
// the Deal_Autopsy view. Each stalled deal of an active adult is a card with its pills, finding, stitch link, seismograph,
// why-now chips and the preflight strip from reviveChecks; withdrawn, erased and minor people are protected, named only in a
// Demo_Copy or for the owner on the Audit lens; the Audit lens adds the checks' AC ids, the stall reading and the dates.
// CR2-R10.2 (W1-C2): the kicker reads "Revival › Deal autopsy"; "Resurrection" is only the Kiroween theme's kicker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIVE_CHECK_PENDING, REVIVE_PASSES, REVIVE_REFUSALS, reviveChecks } from "../../src/modules/revival/checks.ts";
import type { Opportunity } from "../../src/modules/revival/index.ts";
import {
  AUTOPSY_KICKER,
  AUTOPSY_THEME_KICKER,
  MINOR_REASON,
  dealAutopsyPageView,
  lensHref,
  parseLens,
  preflightView,
  protectedSummary,
  protectedView,
  stitchLink,
  type AutopsyData,
  type AutopsyPerson,
  type AutopsyViewer,
  type PersonAutopsyRecords,
} from "../../src/views/deal-autopsy.ts";
import { PROTECTED_REASONS, PROTECTED_TITLE } from "../../src/views/pipeline-board.ts";

const AT = new Date("2026-12-01T06:30:00Z");
const system = () => AT;
const DAY = 86_400_000;
const ago = (d: number): string => new Date(AT.getTime() - d * DAY).toISOString();

const opp = (id: string, personId: string, over: Partial<Opportunity> = {}): Opportunity => ({
  id, personId, status: "open", stage: "negotiating", lastInteractionAt: ago(120), lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 20, meetingCount: 1, valueQuoted: 200_000, recent: [], ...over,
});
const person = (id: string, over: Partial<AutopsyPerson> = {}): AutopsyPerson => ({
  id, name: "Kabir Mehta", organisation: "Mehta Stationers", status: "active", minor: false, withdrawnAt: null, withdrawnByReceipt: false, ...over,
});
const kabirRecords = (over: Partial<PersonAutopsyRecords> = {}): PersonAutopsyRecords => ({
  interactions: [
    { id: "i1", at: ago(240), direction: "inbound", channel: "email", summary: "Asked for notebooks and art kits for 12 branches" },
    { id: "i2", at: ago(228), direction: "outbound", channel: "meeting", summary: "Met at their office to go through the order" },
    { id: "i3", at: ago(156), direction: "outbound", channel: "email", summary: "Quoted Rs 2,00,000 for the full order" },
    { id: "i4", at: ago(120), direction: "inbound", channel: "whatsapp", summary: "Said they will review the quote with their partner" },
  ],
  whyNow: { promises: [], quotes: [{ id: "i3", quote: "Quoted Rs 2,00,000 for the full order", amountMinor: 20_000_000, at: ago(156), interactionId: "i3", simulated: false }], specs: [], visits: [] },
  thread: { id: "t1", subject: "Catalogue for the new term" },
  basis: { whatsapp: true, email: true },
  basisMethods: { whatsapp: ["import_existing_conversation"], email: ["import_existing_conversation"] },
  lastInboundClearNo: false,
  latestDraft: null,
  ...over,
});

function data(over: Partial<AutopsyData> = {}): AutopsyData {
  return {
    opportunities: [opp("o-kabir", "p-kabir"), opp("o-ananya", "p-ananya", { lastInteractionAt: ago(86), valueQuoted: 65_000 }), opp("o-minor", "p-minor", { lastInteractionAt: ago(70) }), opp("o-gone", "p-gone")],
    stallReasons: { "o-kabir": "went_quiet_after_price", "o-ananya": "went_quiet_after_price", "o-minor": "timing", "o-gone": "timing" },
    stallSimulated: new Set(["o-kabir"]),
    names: { "p-kabir": "Kabir Mehta" },
    people: {
      "p-kabir": person("p-kabir"),
      "p-ananya": person("p-ananya", { name: "Ananya Rao", organisation: "Lotus Public Trust", status: "withdrawn", withdrawnAt: ago(14), withdrawnByReceipt: true }),
      "p-minor": person("p-minor", { name: "Aarav Patel", organisation: null, minor: true }),
      "p-gone": person("p-gone", { name: "[erased]", organisation: null, status: "erased" }),
    },
    records: { "p-kabir": kabirRecords() },
    ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
    ...over,
  };
}
const viewer = (over: Partial<AutopsyViewer> = {}): AutopsyViewer => ({ role: "owner", demo: true, lens: "sales", ...over });

test("CR1-R37.3: only active adults are revival cards; the withdrawn, the erased and the minor are not", () => {
  const v = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system);
  assert.deepEqual(v.cards.map((c) => c.personId), ["p-kabir"]);
  assert.equal(v.sentence, "1 stalled deal is worth reviving");
  assert.equal(v.kicker, "Revival › Deal autopsy");
});

test("CR2-R10.2: the heading says Revival in every state; Resurrection is only the Kiroween theme's kicker", () => {
  const ready = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system);
  const failed = dealAutopsyPageView({ ok: false }, viewer(), system);
  for (const v of [ready, failed]) {
    assert.equal(v.kicker, AUTOPSY_KICKER);
    assert.equal(v.themeKicker, AUTOPSY_THEME_KICKER);
    assert.ok(v.kicker.startsWith("Revival"));
    assert.ok(!v.kicker.includes("Resurrection"));
    assert.ok(!v.sentence.includes("Resurrection"));
  }
  assert.equal(AUTOPSY_THEME_KICKER, "Resurrection");
});

test("CR1-R36.1: the pills, the name and organisation, the finding with Simulated, and the stitch link", () => {
  const c = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system).cards[0];
  assert.match(c.scorePill, /^Score \d+ · 120 days quiet$/);
  assert.deepEqual(c.basisPill, { text: "Basis: valid", tint: "leaf" });
  assert.equal(c.quotedPill, "Quoted ₹2,00,000");
  assert.equal(c.heading, "Kabir Mehta · Mehta Stationers");
  assert.equal(c.finding, "They went quiet after the price");
  assert.equal(c.findingSimulated, true);
  assert.deepEqual(c.stitch, { label: "Inspect the 3-source stitch", href: "/people/p-kabir" });
  assert.match(c.summary, /^Went quiet after the price, 4 months ago, score \d+\.$/);
});

test("CR1-R36.2: the seismograph comes from the real dates, with the quote marker at the quote", () => {
  const c = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system).cards[0];
  assert.equal(c.seismograph.daysQuiet, 120);
  assert.equal(c.seismograph.quote?.label, "Quoted ₹2,00,000");
  assert.equal(c.seismograph.quote?.x, c.seismograph.spikes.find((s) => s.id === "i3")?.x);
  assert.equal(c.seismograph.label, "Activity from 5 Apr to 3 Aug, then 120 days with no reply. Quoted ₹2,00,000 on 28 Jun.");
});

test("CR1-R36.3 and CR1-R36.4: the fact chip is preselected and fills the reason; email names the existing thread", () => {
  const f = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system).cards[0].form;
  assert.deepEqual(f.chips.map((c) => [c.id, c.preselected, c.fact]), [["quote:i3", true, true], ["generic:budget_close", false, false], ["generic:dispatch_slot", false, false]]);
  assert.equal(f.reasonDefault, "I have an updated quote for you, following the ₹2,00,000 one.");
  assert.equal(f.chips[0].quote, "Quoted Rs 2,00,000 for the full order");
  assert.deepEqual(f.channels, [{ value: "whatsapp", label: "WhatsApp" }, { value: "email", label: "Email (re: Catalogue for the new term)" }]);
  assert.equal(f.defaultChannel, "whatsapp");
  assert.equal(f.submitLabel, "Update draft on the Approval Desk");
  const noThread = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ thread: null }) } }) }, viewer(), system).cards[0].form;
  assert.equal(noThread.channels[1].label, "Email");
});

test("CR1-R36.5: the strip shows the six checks in order; before a draft the last two run after drafting", () => {
  const f = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system).cards[0].form;
  const s = f.preflight.whatsapp;
  assert.deepEqual(s.items.map((i) => i.id), ["basis", "minor", "clear_no", "cooldown", "injection", "digits"]);
  assert.deepEqual(s.items.map((i) => i.state), ["pass", "pass", "pass", "pass", "pending", "pending"]);
  assert.equal(s.items[4].reason, REVIVE_CHECK_PENDING);
  assert.equal(s.items[4].reason, "Runs after the draft is written");
  assert.equal(s.items[0].reason, REVIVE_PASSES.basis);
  assert.equal(s.blocked, false);
});

test("CR1-R36.5: a failed check blocks with its reason; a channel without a basis is not the default", () => {
  const noWa = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ basis: { whatsapp: false, email: true } }) } }) }, viewer(), system).cards[0];
  assert.equal(noWa.form.preflight.whatsapp.blocked, true);
  assert.equal(noWa.form.preflight.whatsapp.firstFailure, REVIVE_REFUSALS.no_basis);
  assert.equal(noWa.form.defaultChannel, "email");
  assert.deepEqual(noWa.basisPill, { text: "Basis: valid", tint: "leaf" });
  const none = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ basis: { whatsapp: false, email: false }, lastInboundClearNo: null }) } }) }, viewer(), system).cards[0];
  assert.equal(none.form.defaultChannel, "whatsapp");
  assert.deepEqual(none.basisPill, { text: "No valid basis", tint: "coral" });
  assert.deepEqual(none.form.preflight.whatsapp.items.filter((i) => i.state === "fail").map((i) => i.id), ["basis", "clear_no"]);
  assert.equal(none.form.preflight.whatsapp.items[2].reason, REVIVE_REFUSALS.clear_no_unchecked);
});

test("CR1-R36.5: after a revival draft, the cooldown fails and the injection and digit checks run on the stored draft", () => {
  const latestDraft = { createdAt: ago(1), text: "Hello, following the Rs 2,00,000 quote. Would a call suit you?", sources: [{ id: "fact:quote:i3", text: "Quoted Rs 2,00,000 for the full order" }] };
  const s = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ latestDraft }) } }) }, viewer(), system).cards[0].form.preflight.whatsapp;
  assert.deepEqual(s.items.map((i) => i.state), ["pass", "pass", "pass", "fail", "pass", "pass"]);
  assert.equal(s.firstFailure, REVIVE_REFUSALS.cooldown);
  const bad = { ...latestDraft, text: "Hello, it is 99999 now." };
  const b = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ latestDraft: bad }) } }) }, viewer(), system).cards[0].form.preflight.whatsapp;
  assert.equal(b.items[5].state, "fail");
  assert.equal(b.items[5].reason, REVIVE_REFUSALS.digits);
  // A draft from before the deal went quiet is not a revival of it.
  const old = dealAutopsyPageView({ ok: true, data: data({ records: { "p-kabir": kabirRecords({ latestDraft: { ...latestDraft, createdAt: ago(200) } }) } }) }, viewer(), system).cards[0].form.preflight.whatsapp;
  assert.equal(old.blocked, false);
});

test("preflightView keeps the gate's checks and reasons word for word", () => {
  const checks = reviveChecks({ hasFollowUpBasis: true, minor: true, lastRevivedAt: null }, { lastMessageClearNo: false, stallReason: "timing" }, { at: AT });
  const v = preflightView(checks, "email");
  assert.equal(v.channel, "email");
  assert.deepEqual(v.items.map((i) => i.reason), checks.map((c) => c.reason));
  assert.equal(v.items[1].label, "Marked as under 18");
  assert.equal(v.firstFailure, REVIVE_REFUSALS.minor);
});

test("CR1-R35: the lens is kept in the URL, and the Audit lens adds AC ids, the stall reading and the interaction dates", () => {
  assert.equal(parseLens("audit"), "audit");
  assert.equal(parseLens(["audit", "sales"]), "audit");
  assert.equal(parseLens("bogus"), "sales");
  assert.equal(parseLens(undefined), "sales");
  assert.equal(lensHref("audit"), "/revival?lens=audit");
  const sales = dealAutopsyPageView({ ok: true, data: data() }, viewer(), system);
  assert.equal(sales.cards[0].audit, null);
  assert.deepEqual(sales.lens.map((l) => [l.label, l.current]), [["Sales action lens", true], ["DPDP audit lens", false]]);
  const audit = dealAutopsyPageView({ ok: true, data: data() }, viewer({ lens: "audit" }), system).cards[0].audit;
  assert.ok(audit);
  const ids = audit.checks.flatMap((c) => c.acIds);
  for (const ac of ["AC-R10.1", "AC-R10.5", "AC-P10"]) assert.ok(ids.includes(ac), ac);
  assert.match(audit.stallReading, /^went_quiet_after_price, read by the Simulator's fixed rules/);
  assert.deepEqual(audit.basisMethods, [{ channel: "WhatsApp", methods: "imported earlier conversation" }, { channel: "Email", methods: "imported earlier conversation" }]);
  assert.deepEqual(audit.interactionDates.map((d) => d.text), ["5 Apr 2026 · inbound · Email", "17 Apr 2026 · outbound · Meeting", "28 Jun 2026 · outbound · Email", "3 Aug 2026 · inbound · WhatsApp"]);
});

test("CR1-R37.1 and CR1-R37.2: protected people, named in a Demo_Copy with their reasons", () => {
  const p = protectedView(data(), viewer(), system);
  assert.equal(p.count, 3);
  assert.equal(p.summary, "3 stalled contacts stopped by the Consent Gate");
  assert.deepEqual(
    p.people.map((x) => [x.title, x.reason]),
    [
      ["Aarav Patel", MINOR_REASON],
      ["Ananya Rao · Lotus Public Trust", "Withdrew their consent on the receipt link 14 days ago."],
      [PROTECTED_TITLE, PROTECTED_REASONS.erased],
    ],
  );
  assert.equal(MINOR_REASON, "Marked as under 18. A guardian's consent is needed first.");
});

test("OD-P = A: a real workspace shows the count and the reasons only, and names only for the owner on the Audit lens", () => {
  for (const v of [viewer({ demo: false }), viewer({ demo: false, role: "staff" }), viewer({ demo: false, role: "staff", lens: "audit" })]) {
    const p = protectedView(data(), v, system);
    assert.equal(p.count, 3);
    assert.ok(p.people.every((x) => x.title === PROTECTED_TITLE && !x.named), JSON.stringify(v));
  }
  const owner = protectedView(data(), viewer({ demo: false, lens: "audit" }), system);
  assert.deepEqual(owner.people.filter((x) => x.named).map((x) => x.title), ["Aarav Patel", "Ananya Rao · Lotus Public Trust"]);
  assert.equal(owner.people.find((x) => !x.named)?.reason, PROTECTED_REASONS.erased, "an erased person is never named");
});

test("protected entries: one per person, only stalled deals, and a plain withdrawal reason without a receipt", () => {
  const d = data({
    opportunities: [opp("o1", "p-ananya"), opp("o2", "p-ananya"), opp("o3", "p-minor", { lastInteractionAt: ago(5) })],
  });
  d.people["p-ananya"] = { ...d.people["p-ananya"], withdrawnByReceipt: false, withdrawnAt: ago(1) };
  const p = protectedView(d, viewer(), system);
  assert.deepEqual(p.people.map((x) => x.reason), ["Withdrew their consent 1 day ago."]);
  assert.equal(protectedSummary(1), "1 stalled contact stopped by the Consent Gate");
});

test("page states: error, and empty with the pipeline link", () => {
  const e = dealAutopsyPageView({ ok: false }, viewer());
  assert.equal(e.state, "error");
  assert.deepEqual(e.action, { label: "Try again", href: "/revival" });
  const empty = dealAutopsyPageView({ ok: true, data: data({ opportunities: [] }) }, viewer(), system);
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "No stalled deals are worth reviving right now");
  assert.equal(empty.protected.count, 0);
  assert.equal(stitchLink("p 1", []).href, "/people/p%201");
});

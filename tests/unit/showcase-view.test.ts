// The showcase home view (CR-01 task 37.2): CR1-R25.2 (Sample_Data only, labelled sample), CR1-R25.3 (the pills, the h1, the
// lead and the launch card of D1), CR1-R25.4 (each persona and its page), CR1-R25.5 (the product cycle's four cards), and the
// Addendum 16.8 teasers. The props for the Venn, the curtain and the playground come straight from generated/sample-data.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkText } from "../../scripts/check-copy.ts";
import { DEMO_PERSONAS } from "../../src/modules/demo/index.ts";
import { parseDemoNext } from "../../src/views/demo-next.ts";
import { SAMPLE_DATA, SHOWCASE_H1, loadShowcaseHome, showcaseHomeView, wantsShowcase, type CycleCard } from "../../src/views/showcase.ts";

const visitor = loadShowcaseHome({ mode: "visitor", demoEnabled: true });
const copy = loadShowcaseHome({ mode: "copy", demoEnabled: true });

test("the hero: three pills (coral, leaf, glass with the spark dot), the h1 and the lead of D1", () => {
  assert.deepEqual(visitor.pills, [
    { text: "Frankenstein · Stitch four sources", tone: "coral", spark: false },
    { text: "DPDP receipts built in", tone: "leaf", spark: false },
    { text: "All facts link to evidence", tone: "glass", spark: true },
  ]);
  assert.equal(visitor.h1, "Every conversation you already had becomes one consented pipeline.");
  assert.equal(SHOWCASE_H1, visitor.h1);
  assert.match(visitor.lead, /visiting cards, Hinglish WhatsApp exports and quiet email threads/);
  assert.match(visitor.lead, /nobody is drafted without a valid basis/);
});

test("the launch card: three persona sign-ins with their pages; founder first and primary", () => {
  assert.equal(visitor.launch.title, "Try in 3 minutes with sample data");
  assert.equal(visitor.launch.tag, "Simulated sandbox");
  const b = visitor.launch.buttons;
  assert.ok(b);
  assert.deepEqual(
    b.map((x) => [x.label, x.primary, x.start.persona, x.start.next, x.start.action]),
    [
      ["Enter as founder", true, "owner", "/", "/api/auth/demo"],
      ["Expo booth staff (one-hand app)", false, "booth_staff", "expo", "/api/auth/demo"],
      ["Admissions and minors rule", false, "admissions_officer", "minor", "/api/auth/demo"],
    ],
  );
  for (const x of b) {
    assert.ok((DEMO_PERSONAS as readonly string[]).includes(x.start.persona));
    assert.ok(parseDemoNext(x.start.next), x.label);
  }
  assert.match(visitor.launch.note, /Admissions opens a student under 18 and the guardian link/);
});

test("with the demo switched off the launch card says so and offers no button", () => {
  const off = loadShowcaseHome({ mode: "visitor", demoEnabled: false });
  assert.equal(off.launch.buttons, null);
  assert.equal(off.launch.note, "The demo is switched off on this site.");
  assert.ok(off.cycle.cards.every((c) => c.to.kind === "link"), "no card posts a sign-in that would be refused");
});

const target = (c: CycleCard) => (c.to.kind === "link" ? `link ${c.to.href}` : `start ${c.to.persona} ${c.to.next}`);

test("the product cycle: four numbered cards; signed out they start a copy, and the consent card links to /trust", () => {
  assert.equal(visitor.cycle.kicker, "Complete product cycle");
  assert.equal(visitor.cycle.h2, "Explore every closed loop");
  assert.deepEqual(visitor.cycle.cards.map((c) => [c.n, c.title]), [[1, "Today and Kanban"], [2, "The Stitch Board"], [3, "Autopsy and outcome desk"], [4, "Consent chain and Expo"]]);
  assert.deepEqual(visitor.cycle.cards.map(target), ["start owner /pipeline", "start owner stitch", "start owner /revival", "link /trust"]);
  for (const c of visitor.cycle.cards) assert.ok(c.text.length > 0);
});

test("inside a demo copy the cycle cards and the curtain open the copy's own pages", () => {
  assert.deepEqual(copy.cycle.cards.map(target), ["link /pipeline", "link /api/demo/open?to=stitch", "link /revival", "link /consent"]);
  assert.equal(copy.curtain.stitchHref, "/api/demo/open?to=stitch");
  assert.equal(copy.curtain.reviveHref, "/revival");
  assert.equal(visitor.curtain.stitchHref, "/demo?next=stitch");
});

test("the islands get Sample_Data as it is: the Venn counts (labelled sample), the curtain and the three presets", () => {
  assert.deepEqual(visitor.venn, { ...SAMPLE_DATA.venn, sample: true });
  assert.equal(visitor.venn.sample, true);
  assert.deepEqual(visitor.curtain, SAMPLE_DATA.curtain);
  assert.deepEqual(visitor.presets, SAMPLE_DATA.presets);
  assert.deepEqual(visitor.presets.map((p) => p.label), ["Hinglish WhatsApp + ₹ price", "Industrial machinery .eml thread", "College fair minor (under 18, guardian gate)"]);
});

test("the Addendum 16.8 teasers: how it works in three steps, and pricing", () => {
  assert.equal(visitor.steps.kicker, "How it works in three steps");
  assert.equal(visitor.steps.items.length, 3);
  assert.deepEqual(visitor.steps.link, { kind: "link", href: "/how-it-works", label: "See how it works" });
  assert.deepEqual(visitor.pricing.link, { kind: "link", href: "/pricing", label: "See pricing" });
  assert.match(visitor.pricing.text, /Prices exclude GST/);
});

test("the copy passes the copy check: no banned words or claims, no exclamation marks", () => {
  const all = JSON.stringify(showcaseHomeView(SAMPLE_DATA, { mode: "visitor", demoEnabled: true }));
  assert.deepEqual(checkText("showcase.json", all), []);
  assert.doesNotMatch(all, /!/);
});

test("/?view=showcase is the only way a member asks for the showcase", () => {
  assert.equal(wantsShowcase("showcase"), true);
  for (const v of [undefined, "", "today", ["showcase"], "Showcase"]) assert.equal(wantsShowcase(v), false, String(v));
});

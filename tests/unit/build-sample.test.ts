// Sample_Data build (CR-01 task 36.1): CR1-R25.2, CR1-P5, CR1-R26.3 (Venn counts from the seed), CR1-R27.4 (skipped count),
// CR1-R28.1 (the three playground presets), Addendum 15.14 D1. The committed generated/sample-data.json must be exactly what
// scripts/build-sample.ts writes, and it is built from the seed with no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSampleData, PRESETS, renderSampleData, SAMPLE_AT, SAMPLE_PATH } from "../../scripts/build-sample.ts";
import { buildSeed } from "../../seed/index.ts";
import { NEWSLETTER_COUNT, THREAD_COUNT } from "../../seed/mailbox.ts";
import { simulateExtract } from "../../src/platform/simulators/extract-rules.ts";
import { wrapData } from "../../src/platform/ai-gateway/index.ts";
import { runPlayground } from "../../src/platform/simulators/playground-rules.ts";
import { parseDemoNext } from "../../src/views/demo-next.ts";

const data = await buildSampleData();

test("the committed generated/sample-data.json is exactly what the build writes (run scripts/build-sample.ts after a seed change)", () => {
  assert.equal(readFileSync(SAMPLE_PATH, "utf8"), renderSampleData(data));
});

test("the build is deterministic: the same fixed date gives the same file, and the date is the fixed one", async () => {
  assert.equal(renderSampleData(await buildSampleData(SAMPLE_AT)), renderSampleData(data));
  assert.equal(data.builtAt, SAMPLE_AT.toISOString());
  assert.equal(data.version, 1);
  assert.equal(data.workspaceName, buildSeed(SAMPLE_AT).workspaceName);
});

test("people: the copy's rows, the imported senders and the booth cards, each with one consent state", () => {
  const byName = new Map(data.people.map((p) => [p.name, p]));
  assert.equal(new Set(data.people.map((p) => p.id)).size, data.people.length, "ids are unique");
  assert.equal(byName.get("Kabir Mehta")?.consent, "active");
  assert.equal(byName.get("Ananya Rao")?.consent, "withdrawn");
  assert.equal(byName.get("Ananya Rao")?.activeReceipts, 0);
  assert.equal(byName.get("Aarav Patel")?.consent, "minor");
  assert.equal(byName.get("Aarav Khanna")?.consent, "none", "a booth card holds no basis");
  // Priya Nair is stitched from three sources: her saved card, the chat line that gives her number, and her mail thread.
  assert.deepEqual(byName.get("Priya Nair")?.sourceKinds, ["card", "chat_window", "mail_thread"]);
  // Meera Kapoor's chat joins her mail thread through the address she writes in the chat.
  assert.deepEqual(byName.get("Meera Kapoor")?.sourceKinds, ["chat_window", "mail_thread"]);
  for (const p of data.people) {
    assert.ok(["active", "withdrawn", "minor", "none"].includes(p.consent), p.name);
    assert.equal(p.activeReceipts > 0, p.consent === "active", p.name);
    for (const s of p.sourceIds) assert.ok(data.sources.some((x) => x.id === s), `${p.name}: ${s}`);
  }
  // Mentioned-only people are not listed.
  assert.equal(data.people.filter((p) => p.name === "Sunita Verma").length, 1);
});

test("facts quote their source: every fact names a known source and every quote or card region is non-empty", () => {
  const seed = buildSeed(SAMPLE_AT);
  assert.ok(data.facts.length > 0);
  for (const f of data.facts) {
    assert.ok(data.sources.some((s) => s.id === f.sourceId), f.id);
    assert.ok(f.quote.trim().length > 0, f.id);
    assert.ok(f.quote.includes(f.value) || f.kind === "price", f.id);
    if (f.sourceId.startsWith("chat-")) assert.ok(seed.chat.text.includes(f.quote.replace(/^\[[^\]]*\]\s*/, "").replace(/^You: /, "")), f.id);
  }
  // The chat's three prices are found, each quoting its line; the low-confidence budget remark waits for Review.
  const chatPrices = data.facts.filter((f) => f.kind === "price" && f.sourceId.startsWith("chat-")).map((f) => f.value);
  for (const v of ["Rs 48,500", "Rs 12,750", "Rs 9,200 per carton"]) assert.ok(chatPrices.includes(v), v);
  assert.equal(data.facts.filter((f) => f.kind === "objection").length, 0);
});

test("the stalled deal scores 82, went quiet after the price, 120 days ago", () => {
  const d = data.stalledDeal;
  assert.equal(d.person, "Kabir Mehta");
  assert.equal(d.score, 82);
  assert.equal(d.daysQuiet, 120);
  assert.equal(d.valueText, "Rs 2,00,000");
  assert.equal(d.stallReason, "went_quiet_after_price");
  assert.equal(d.factors.reduce((n, f) => n + f.points, 0) >= 81, true);
});

test("Venn counts follow from the people and facts, and are labelled sample", () => {
  const v = data.venn;
  assert.equal(v.sample, true);
  assert.equal(v.memory, data.people.length);
  assert.equal(v.evidence, data.facts.filter((f) => f.personId !== null).length);
  assert.equal(v.consent, data.people.reduce((n, p) => n + p.activeReceipts, 0));
  assert.equal(v.withdrawn, 1);
  assert.equal(v.minors, 1);
  assert.equal(v.gate, data.people.filter((p) => p.factCount > 0 && p.consent === "none").length);
  assert.equal(v.core, data.people.filter((p) => p.factCount > 0 && p.consent === "active").length);
  assert.ok(v.gate > 0 && v.core > 0, "both nodes have someone in them");
  assert.ok(v.core + v.gate <= v.memory);
});

test("the funnel counts the copy's deals by board column: one captured, one quoted, two quiet, one won", () => {
  assert.deepEqual(
    data.funnel.map((f) => [f.stage, f.count]),
    [["all", 5], ["captured", 1], ["talked", 0], ["quoted", 1], ["quiet", 2], ["won", 1]],
  );
  assert.ok(data.funnel.every((f) => f.label.length > 0));
});

test("the mailbox report and the curtain's skipped noise come from the import's skip list", () => {
  assert.equal(data.mailbox.skipped, NEWSLETTER_COUNT);
  assert.equal(data.mailbox.threads, THREAD_COUNT);
  assert.equal(data.mailbox.skippedSenders.reduce((n, s) => n + s.count, 0), NEWSLETTER_COUNT);
  const c = data.curtain;
  assert.equal(c.skippedCount, NEWSLETTER_COUNT);
  assert.ok(c.skippedNoise.length > 0 && c.skippedNoise.length <= 3);
  for (const n of c.skippedNoise) assert.ok(data.mailbox.skippedSenders.some((s) => s.sender === n.sender && s.reason === n.reason));
});

test("the curtain shows the three-source person: raw chat lines from the export, her card, a tracked promise and safe links", () => {
  const seed = buildSeed(SAMPLE_AT);
  const c = data.curtain;
  assert.equal(c.person.name, "Priya Nair");
  assert.equal(c.person.organisation, "Nair Books");
  assert.ok(c.rawChat.length >= 3);
  for (const m of c.rawChat) assert.ok(seed.chat.text.includes(`${m.at} - ${m.author}: ${m.text}`), m.text);
  assert.ok(c.rawChat.at(-1)?.text.includes("Priya Nair"));
  assert.deepEqual(c.rawCard.slice(0, 3), ["Priya Nair", "Founder", "Nair Books"]);
  assert.ok(c.promise && c.promise.quote.includes(c.promise.text));
  assert.equal(c.simulated, true);
  assert.ok(c.basis.length > 0);
  for (const href of [c.stitchHref, c.reviveHref]) {
    assert.match(href, /^\/demo\?next=/);
    assert.ok(parseDemoNext(decodeURIComponent(href.slice("/demo?next=".length))), href);
  }
});

test("the three playground presets: Hinglish with a ₹ price, an industrial machinery mail thread, a college fair minor", () => {
  assert.deepEqual(data.presets, PRESETS);
  assert.deepEqual(data.presets.map((p) => p.id), ["hinglish", "email", "minor"]);
  const facts = (text: string) => simulateExtract(wrapData([{ id: "p", text }])).facts;
  const [hinglish, email, minor] = data.presets;
  assert.ok(facts(hinglish.text).some((f) => f.kind === "price" && f.value.startsWith("₹18,500")));
  assert.ok(facts(hinglish.text).some((f) => f.kind === "promise"));
  assert.ok(facts(email.text).some((f) => f.kind === "price" && /4\.5 lakh/.test(f.value)));
  assert.ok(facts(email.text).some((f) => f.kind === "promise"));
  assert.match(minor.text, /Age: 17/);
  assert.match(minor.text, /Class: 12/);
  assert.match(minor.text, /Guardian consent: pending/);
  // The browser rules give each preset the gate the label promises.
  assert.deepEqual(data.presets.map((p) => runPlayground(p.text).gate), ["valid", "valid", "minor"]);
  // Synthetic only: reserved domains and the reserved phone range.
  for (const p of data.presets) {
    for (const m of p.text.matchAll(/[\w.+-]+@([\w.-]+)/g)) assert.match(m[1], /(^|\.)example\.com$|\.test$/, m[0]);
    for (const m of p.text.matchAll(/\+91 \d{5} \d{5}/g)) assert.match(m[0], /^\+91 99999 0\d{4}$/, m[0]);
  }
});

test("the sample holds only synthetic contacts: reserved domains and the reserved phone range", () => {
  const text = renderSampleData(data);
  for (const m of text.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) assert.match(m[1], /(^|\.)example\.com$|\.test$/, m[0]);
  for (const m of text.matchAll(/\+91[ -]?\d{5}[ -]?\d{5}/g)) assert.match(m[0].replace(/[ -]/g, ""), /^\+91999990\d{4}$/, m[0]);
});

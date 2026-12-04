// Paste and stitch on /demo (CR-02 W2-K5): CR2-R26.3, CR2-R32.5. The sample chat, the paste box for each kind of viewer,
// the board's stages, the fixed words of every refusal, and the files that keep motion off at its end state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEMO_PASTE_NEXT, DEMO_PASTE_PHONE, DEMO_PASTE_REPLY, demoPasteSample, parsePastedId, pasteBoardView, pasteBoxView, pasteErrorText, type PasteResultData,
} from "../../src/views/demo-paste.ts";
import { planSnippet, SNIPPET_REFUSALS } from "../../src/modules/imports/snippet.ts";
import { PRIYA_PHONE } from "../../seed/whatsapp.ts";
import { buildSeed } from "../../seed/index.ts";

const AT = new Date("2026-12-03T06:00:00.000Z");
const ID = "0190a4c2-1d2e-7f00-8000-000000000001";
const PERSON = "0190a4c2-1d2e-7f00-8000-0000000000aa";

test("the sample is a short Hinglish WhatsApp chat from the seed's Priya Nair, dated the day before the Clock", () => {
  const s = demoPasteSample(AT);
  const lines = s.split("\n");
  assert.equal(lines.length, 4);
  for (const l of lines) assert.match(l, /^02\/12\/2026, \d\d:\d\d - (Priya Nair|You): /);
  assert.equal(DEMO_PASTE_PHONE, PRIYA_PHONE, "the number on her card in every owner copy");
  assert.ok(s.includes(DEMO_PASTE_PHONE));
  assert.match(s, /bhej dijiye|mile the/, "Hinglish");
  const priya = buildSeed(AT).events.flatMap((e) => e.captures).find((c) => c.name === "Priya Nair");
  assert.ok(priya?.savedAsPerson, "her card is saved as a person, so the paste joins her");
  // Only reserved numbers: +91 99999 0xxxx.
  for (const m of s.matchAll(/\+91[\d ]+/g)) assert.match(m[0].trim(), /^\+91 99999 0\d{4}$/);
  // ZG's importer reads it as a one-to-one chat with the user, not as free text, a group or a question.
  const plan = planSnippet(s);
  assert.equal(plan.kind, "chat");
  assert.ok(plan.kind === "chat" && plan.counterpart === "Priya Nair" && plan.messageCount === 4);
  assert.doesNotMatch(DEMO_PASTE_REPLY, /\d/, "the reply holds no number for the number check to ground");
});

test("the paste box: a copy pastes, a visitor starts an owner copy first, a real member is sent to Imports", () => {
  const copy = pasteBoxView("copy", AT);
  assert.deepEqual(copy.form, { action: "/api/demo/paste", button: "Paste and stitch" });
  assert.equal(copy.elsewhere, null);
  const visitor = pasteBoxView("visitor", AT);
  assert.deepEqual(visitor.form, { action: "/api/auth/demo", button: "Start a demo copy to paste" });
  assert.equal(DEMO_PASTE_NEXT, "/demo#paste");
  const member = pasteBoxView("member", AT);
  assert.equal(member.form, null, "nothing from /demo lands in a real workspace");
  assert.deepEqual(member.elsewhere, { label: "Paste a chat on Imports", href: "/imports/new" });
  for (const v of [copy, visitor, member]) {
    assert.equal(v.heading, "Paste a chat and watch it stitch");
    assert.equal(v.sample, demoPasteSample(AT));
  }
});

const data = (over: Partial<PasteResultData>): PasteResultData => ({ importId: ID, status: "done", person: null, sources: [], draft: null, ...over });

test("the board moves from reading to joined to drafted, and says each stage in words", () => {
  const reading = pasteBoardView(data({ status: "processing" }));
  assert.equal(reading.stage, "reading");
  assert.equal(reading.refresh, true);
  assert.equal(reading.sentence, "Reading the pasted chat. This page checks again every 3 seconds.");
  assert.equal(pasteBoardView(data({ status: "needs_answer" })).stage, "question");
  assert.equal(pasteBoardView(data({ status: "failed" })).stage, "stopped");
  assert.equal(pasteBoardView(data({})).stage, "nobody");

  const sources = [
    { id: "c1", kind: "card" as const, label: "Card read at Pune Book Fair" },
    { id: "w1", kind: "whatsapp" as const, label: "WhatsApp export, line 3" },
  ];
  const joined = pasteBoardView(data({ person: { id: PERSON, name: "Priya Nair" }, sources }));
  assert.equal(joined.stage, "joined");
  assert.equal(joined.refresh, false);
  assert.equal(joined.canDraft, true);
  assert.equal(joined.draft, null);
  assert.equal(joined.sentence, "The pasted chat joined Priya Nair: 2 sources, one person. Draft a reply to see it wait on the Approval desk.");
  assert.deepEqual(joined.person, { name: "Priya Nair", initials: "PN", href: `/people/${PERSON}` });
  assert.deepEqual(joined.sources.map((s) => [s.kind, s.label, s.vein.y]), [["card", "Card read at Pune Book Fair", 18], ["whatsapp", "WhatsApp export, line 3", 132]]);
  for (const s of joined.sources) assert.match(s.vein.d, /^M 10,\d+ C .* 230,75$/, "each vein meets the person's hub");

  const drafted = pasteBoardView(data({ person: { id: PERSON, name: "Priya Nair" }, sources, draft: { channel: "whatsapp", status: "waiting" } }));
  assert.equal(drafted.stage, "drafted");
  assert.equal(drafted.canDraft, false);
  assert.deepEqual(drafted.draft, { label: "WhatsApp draft, waiting for your approval", href: "/approvals" });
  assert.match(drafted.sentence, /A draft reply is waiting for your approval on the Approval desk\. Nothing is sent until you hand it over\.$/);
  assert.match(drafted.axon, /^M 254,75 /);
  // At most four veins fit the board; the sentence still counts every source.
  const many = pasteBoardView(data({ person: { id: PERSON, name: "Priya Nair" }, sources: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, kind: "mail" as const, label: `Mail ${i}` })) }));
  assert.equal(many.sources.length, 4);
  assert.match(many.sentence, /6 sources, one person/);
  // A person id that is not a uuid never becomes a link of its own.
  assert.equal(pasteBoardView(data({ person: { id: "p_x", name: "X" }, sources })).person?.href, `/imports/${ID}`);
});

test("refusals keep ZG's words for the importer's codes and fixed words for the demo's; anything else shows nothing", () => {
  assert.equal(pasteErrorText("paste_group"), SNIPPET_REFUSALS.paste_group);
  assert.equal(pasteErrorText("paste_too_large"), SNIPPET_REFUSALS.paste_too_large);
  assert.match(pasteErrorText("not_demo") ?? "", /^Paste and stitch on this page runs only in a demo copy\./);
  assert.match(pasteErrorText("limit_imports_month") ?? "", /plan limit/);
  for (const bad of [undefined, null, "", "Your account is locked", "toString", "__proto__"]) assert.equal(pasteErrorText(bad), null, String(bad));
  assert.equal(parsePastedId(ID.toUpperCase()), ID);
  for (const bad of ["../x", "1", null, 5, `${ID}#x`]) assert.equal(parsePastedId(bad), null, String(bad));
});

test("the board's motion is CSS that runs once and ends where the off level starts", () => {
  const css = readFileSync("styles/pages/demo.css", "utf8");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "tokens only");
  assert.doesNotMatch(css, /infinite/, "no animation loops");
  const shorthands = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? "");
  assert.ok(shorthands.length >= 3);
  for (const a of shorthands) assert.match(a, /\bboth$/, `${a}: holds its start state during a delay and its end state after`);
  // The base rules are the end state: drawn veins, a visible hub and draft (no opacity 0 outside @keyframes).
  const outsideKeyframes = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.doesNotMatch(outsideKeyframes, /opacity:\s*0\b/);
  assert.match(outsideKeyframes, /\.demo-stitch-vein,\s*\.demo-stitch-axon\s*\{[^}]*stroke-dashoffset:\s*0;/);
  const motion = readFileSync("styles/motion.css", "utf8");
  assert.match(motion, /:root\[data-motion="off"\] \*,[\s\S]*?animation: none !important;/, "the off level switches every animation off");
  const board = readFileSync("components/stitch/paste-stitch.tsx", "utf8");
  assert.match(board, /aria-hidden="true"/);
  assert.doesNotMatch(board, /style=\{/, "no inline styles (CSP)");
  const page = readFileSync("app/demo/page.tsx", "utf8");
  assert.match(page, /<AppPage\s+kicker="Demo"\s+title="Try ActionPotential"/);
  // W5-03 (CR2-R32.7): the button text comes from demoPageView, which keeps "Sign in as ..." for a visitor and a member
  // (tests/unit/demo.test.ts) and says "Start a fresh copy as ..." in a demo copy.
  assert.match(page, /<button type="submit">\{p\.button\}<\/button>/, "the persona buttons take their text from the view");
});

// The Judge_Tour (CR-01 task 38.1): CR1-R24.1 (header text), CR1-R24.2 (the 9 steps of Addendum 15.6, the current step, progress
// under `ap-judge-tour`), CR1-R24.3 (a visitor's step starts a demo copy first), Addendum 16.12 (inside a copy, links go straight).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EMPTY_PROGRESS,
  JUDGE_TOUR_KEY,
  JUDGE_TOUR_STEPS,
  TOUR_STEP_COUNT,
  currentStep,
  parseProgress,
  serializeProgress,
  setStepDone,
  startsOpen,
  stepLink,
  tourTitle,
  visitorNote,
} from "../../src/platform/judge-tour.ts";
import { copyHref, demoStartHref, parseDemoNext } from "../../src/views/demo-next.ts";

test("nine steps in the order and words of Addendum 15.6, numbered 1 to 9", () => {
  assert.equal(TOUR_STEP_COUNT, 9);
  assert.deepEqual(JUDGE_TOUR_STEPS.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(JUDGE_TOUR_STEPS[0].text, "Try the Hinglish playground and the X-ray curtain");
  assert.equal(JUDGE_TOUR_STEPS[1].text, "Inspect the parallax Venn (Memory, Evidence, Consent)");
  assert.equal(JUDGE_TOUR_STEPS[2].text, "Cross-filter the pipeline funnel into the Kanban board");
  assert.equal(JUDGE_TOUR_STEPS[8].text, "Offline Expo capture in two taps (three at a college fair), the visitor handshake QR and the MCP privacy redaction");
  // CR2-R33.1 (W2-Z1): time travel joins step 6 and the handshake QR step 9, so the tour keeps its nine steps.
  assert.match(JUDGE_TOUR_STEPS[5].text, /^Move the clock 30 days/);
  assert.deepEqual(
    JUDGE_TOUR_STEPS.map((s) => s.next),
    ["/?view=showcase", "/?view=showcase#venn-stage", "/pipeline", "stitch", "card-xray", "/revival", "/consent#trust-panel", "/consent#passport-wallet", "/lab"],
  );
});

test("every step target is on the demo sign-in allow-list, so a step can always start a copy and open its page", () => {
  for (const s of JUDGE_TOUR_STEPS) assert.ok(parseDemoNext(s.next), `step ${s.n}: ${s.next}`);
});

test("a visitor opens the public steps straight away; the others start a demo copy as the owner, with a no-script fallback", () => {
  const links = JUDGE_TOUR_STEPS.map((s) => stepLink(s, "visitor"));
  assert.deepEqual(links[0], { kind: "link", href: "/" });
  assert.deepEqual(links[1], { kind: "link", href: "/#venn-stage" });
  assert.deepEqual(links[8], { kind: "link", href: "/lab" }, "/lab is public and links even before it exists (phase G)");
  for (const i of [2, 3, 4, 5, 6, 7]) {
    const l = links[i];
    assert.equal(l.kind, "start", `step ${i + 1}`);
    assert.equal(l.href, demoStartHref(JUDGE_TOUR_STEPS[i].next));
  }
  assert.equal(visitorNote(), "Steps 3 to 8 open in your own demo copy, made as the owner with sample data.");
});

test("inside a demo copy every step is a plain link: paths as they are, copy-only pages through the read-only open route", () => {
  const links = JUDGE_TOUR_STEPS.map((s) => stepLink(s, "copy"));
  assert.ok(links.every((l) => l.kind === "link"));
  assert.deepEqual(links.map((l) => l.href), JUDGE_TOUR_STEPS.map((s) => copyHref(s.next)));
  assert.equal(links[0].href, "/?view=showcase");
  assert.equal(links[3].href, "/api/demo/open?to=stitch");
  assert.equal(links[4].href, "/api/demo/open?to=card-xray");
  assert.equal(links[2].href, "/pipeline");
});

test("the current step: the showcase is step 1 (2 at the Venn), a person's page step 4 (5 at the card X-ray), and so on", () => {
  assert.equal(currentStep({ pathname: "/" }, "visitor"), 1);
  assert.equal(currentStep({ pathname: "/", hash: "#venn-stage" }, "visitor"), 2);
  assert.equal(currentStep({ pathname: "/" }, "copy"), null, "a copy's / is Today, not a tour step");
  assert.equal(currentStep({ pathname: "/", search: "?view=showcase" }, "copy"), 1);
  assert.equal(currentStep({ pathname: "/", search: "?view=showcase", hash: "#venn-stage" }, "copy"), 2);
  assert.equal(currentStep({ pathname: "/pipeline" }, "copy"), 3);
  assert.equal(currentStep({ pathname: "/pipeline/" }, "copy"), 3);
  assert.equal(currentStep({ pathname: "/people/0a1b" }, "copy"), 4);
  assert.equal(currentStep({ pathname: "/people/0a1b", hash: "#card-xray" }, "copy"), 5);
  assert.equal(currentStep({ pathname: "/people" }, "copy"), null);
  assert.equal(currentStep({ pathname: "/revival" }, "copy"), 6);
  assert.equal(currentStep({ pathname: "/approvals" }, "copy"), 6);
  assert.equal(currentStep({ pathname: "/consent" }, "copy"), 7);
  assert.equal(currentStep({ pathname: "/consent", hash: "#trust-panel" }, "copy"), 7);
  assert.equal(currentStep({ pathname: "/consent", hash: "#passport-wallet" }, "copy"), 8);
  assert.equal(currentStep({ pathname: "/lab" }, "visitor"), 9);
  assert.equal(currentStep({ pathname: "/capture/ev1" }, "copy"), 9);
  for (const p of ["/trust", "/pricing", "/features", "/demo", "/events"]) assert.equal(currentStep({ pathname: p }, "visitor"), null, p);
});

test("the header reads Judge Mode (3-minute tour · n/9), n being the ticked steps", () => {
  assert.equal(tourTitle(EMPTY_PROGRESS), "Judge Mode (3-minute tour · 0/9)");
  assert.equal(tourTitle({ done: [1, 4, 9], open: true }), "Judge Mode (3-minute tour · 3/9)");
});

test("progress is stored under ap-judge-tour and survives a round trip; ticking and unticking keep the other steps", () => {
  assert.equal(JUDGE_TOUR_KEY, "ap-judge-tour");
  let p = setStepDone(EMPTY_PROGRESS, 3, true);
  p = setStepDone(p, 1, true);
  p = setStepDone(p, 3, true);
  assert.deepEqual(p.done, [1, 3]);
  p = setStepDone(p, 1, false);
  assert.deepEqual(p.done, [3]);
  assert.deepEqual(setStepDone(p, 10, true), p, "an unknown step is ignored");
  const stored = serializeProgress({ ...p, open: false });
  assert.equal(stored, '{"done":[3],"open":false}');
  assert.deepEqual(parseProgress(stored), { done: [3], open: false });
});

test("unreadable or hand-edited progress reads as no progress, never as an error", () => {
  for (const raw of [null, undefined, "", "not json", "[]", "42", "null", '{"done":"1"}']) assert.deepEqual(parseProgress(raw), { done: [], open: null }, String(raw));
  assert.deepEqual(parseProgress('{"done":[9,1,1,0,10,2.5,"3"],"open":"yes"}'), { done: [1, 9], open: null });
});

test("the panel starts as the visitor left it, else open on wide screens and folded to the header on phones", () => {
  assert.equal(startsOpen(EMPTY_PROGRESS, true), true);
  assert.equal(startsOpen(EMPTY_PROGRESS, false), false, "at 360 px it is the header button alone");
  assert.equal(startsOpen({ done: [], open: false }, true), false);
  assert.equal(startsOpen({ done: [], open: true }, false), true);
});

test("the island renders the header as a button with aria-expanded, and 44 px label rows with a checkbox and a link", () => {
  const island = readFileSync(join(import.meta.dirname, "..", "..", "components", "shell", "judge-tour.tsx"), "utf8");
  assert.match(island, /^"use client";/);
  assert.match(island, /<button[^>]*className="ap-hud-head"[^>]*aria-expanded=\{shown\}/);
  assert.match(island, /<label className=\{isCurrent \? "ap-hud-step current" : "ap-hud-step"\}/);
  assert.match(island, /<input type="checkbox"/);
  assert.doesNotMatch(island, /style=\{/, "no inline style attributes (CSP style-src 'self')");
  const css = readFileSync(join(import.meta.dirname, "..", "..", "styles", "judge-tour.css"), "utf8");
  assert.match(css, /\.ap-hud \{[^}]*width: min\(330px, 92vw\);/);
  assert.match(css, /\.ap-hud-body \{[^}]*max-height: 300px;[^}]*overflow-y: auto;/);
  assert.match(css, /\.ap-hud-step \{[^}]*min-height: var\(--layout-target\);/);
  assert.match(css, /\.ap-hud-head \{[^}]*background: var\(--plum-bar\);/);
});

test("tour step 8 opens the Passport wallet on /consent (CR2-R5.3)", async () => {
  const { JUDGE_TOUR_STEPS } = await import("../../src/platform/judge-tour.ts");
  assert.equal(JUDGE_TOUR_STEPS.find((s) => s.n === 8)?.next, "/consent#passport-wallet");
});

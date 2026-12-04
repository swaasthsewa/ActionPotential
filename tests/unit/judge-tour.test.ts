// The Judge_Tour (CR-01 task 38.1): CR1-R24.1 (header text), CR1-R24.2 (the steps of Addendum 15.6, the current step, progress
// under `ap-judge-tour`), CR1-R24.3 (a visitor's step starts a demo copy first), Addendum 16.12 (inside a copy, links go straight).
// CR2-R33.2 (W5-05): 11 steps. Paste-and-stitch (10) and the quick lead (11) have their own steps, and step 9 opens Expo Mode
// for the copy's booth event instead of /lab. The tests below that pinned 9 steps, step 9 on /lab and "n/9" now say so.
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
  stepTextParts,
  tourTitle,
  visitorNote,
} from "../../src/platform/judge-tour.ts";
import { copyHref, demoStartHref, parseDemoNext } from "../../src/views/demo-next.ts";

test("eleven steps: the nine of Addendum 15.6 keep their numbers, then paste-and-stitch and the quick lead (CR2-R33.2)", () => {
  assert.equal(TOUR_STEP_COUNT, 11);
  assert.ok(TOUR_STEP_COUNT <= 11, "the tour stays at 11 steps or fewer");
  assert.deepEqual(JUDGE_TOUR_STEPS.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(JUDGE_TOUR_STEPS[0].text, "Try the Hinglish playground and the X-ray curtain");
  assert.equal(JUDGE_TOUR_STEPS[1].text, "Inspect the parallax Venn (Memory, Evidence, Consent)");
  assert.equal(JUDGE_TOUR_STEPS[2].text, "Cross-filter the pipeline funnel into the Kanban board");
  // W5-05: step 9 now opens Expo Mode (the handshake QR is there); the MCP redaction is still part of it, on Kiro Lab.
  assert.equal(JUDGE_TOUR_STEPS[8].text, "Offline Expo capture in two taps (three at a college fair), the visitor handshake QR, then the MCP privacy redaction on Kiro Lab");
  assert.equal(JUDGE_TOUR_STEPS[8].where, "Expo Mode");
  assert.equal(JUDGE_TOUR_STEPS[9].text, "Paste a chat and watch it stitch to Priya Nair");
  assert.equal(JUDGE_TOUR_STEPS[10].text, "Add a quick lead");
  // CR2-R33.1 (W2-Z1): time travel joins step 6 and the handshake QR step 9.
  assert.match(JUDGE_TOUR_STEPS[5].text, /^Move the clock 30 days/);
  assert.deepEqual(
    JUDGE_TOUR_STEPS.map((s) => s.next),
    ["/?view=showcase", "/?view=showcase#venn-stage", "/pipeline", "stitch", "card-xray", "/revival", "/consent#trust-panel", "/consent#passport-wallet", "expo", "/demo#paste", "/people/new"],
  );
});

test("steps 1 to 9 keep their numbers and subjects, so progress stored before W5-05 keeps its meaning without a migration", () => {
  // Ticks are stored as step numbers. Steps 1 to 9 keep their numbers and subjects (9 is still the Expo, handshake and
  // redaction step), and 10 and 11 are new, so an old `done` list reads the same and needs no migration.
  assert.deepEqual(parseProgress('{"done":[1,8,9],"open":true}'), { done: [1, 8, 9], open: true });
  assert.deepEqual(parseProgress('{"done":[10,11],"open":false}'), { done: [10, 11], open: false });
  assert.deepEqual(parseProgress('{"done":[11,12],"open":false}'), { done: [11], open: false }, "12 is not a step");
});

test("every step target is on the demo sign-in allow-list, so a step can always start a copy and open its page", () => {
  for (const s of JUDGE_TOUR_STEPS) assert.ok(parseDemoNext(s.next), `step ${s.n}: ${s.next}`);
});

test("a visitor opens the public steps straight away; the others start a demo copy as the owner, with a no-script fallback", () => {
  const links = JUDGE_TOUR_STEPS.map((s) => stepLink(s, "visitor"));
  assert.deepEqual(links[0], { kind: "link", href: "/" });
  assert.deepEqual(links[1], { kind: "link", href: "/#venn-stage" });
  // W5-05: step 9 now opens Expo Mode, whose event id exists only in a copy, so it starts one, like steps 10 and 11.
  assert.deepEqual(links[8], { kind: "start", next: "expo", href: "/demo?next=expo" });
  assert.deepEqual(links[9], { kind: "start", next: "/demo#paste", href: "/demo?next=%2Fdemo%23paste" });
  assert.deepEqual(links[10], { kind: "start", next: "/people/new", href: "/demo?next=%2Fpeople%2Fnew" });
  for (const i of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const l = links[i];
    assert.equal(l.kind, "start", `step ${i + 1}`);
    assert.equal(l.href, demoStartHref(JUDGE_TOUR_STEPS[i].next));
  }
  assert.equal(visitorNote(), "Steps 3 to 11 open in your own demo copy, made as the owner with sample data.");
});

test("inside a demo copy every step is a plain link: paths as they are, copy-only pages through the read-only open route", () => {
  const links = JUDGE_TOUR_STEPS.map((s) => stepLink(s, "copy"));
  assert.ok(links.every((l) => l.kind === "link"));
  assert.deepEqual(links.map((l) => l.href), JUDGE_TOUR_STEPS.map((s) => copyHref(s.next)));
  assert.equal(links[0].href, "/?view=showcase");
  assert.equal(links[3].href, "/api/demo/open?to=stitch");
  assert.equal(links[4].href, "/api/demo/open?to=card-xray");
  assert.equal(links[2].href, "/pipeline");
  // W5-05: Expo Mode for the copy's booth event goes through the read-only open route, which looks the event id up in the
  // signed-in copy; the paste box and the quick lead page are the same path in every copy.
  assert.equal(links[8].href, "/api/demo/open?to=expo");
  assert.equal(links[9].href, "/demo#paste");
  assert.equal(links[10].href, "/people/new");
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
  assert.equal(currentStep({ pathname: "/lab" }, "visitor"), 9, "the MCP redaction on Kiro Lab is still part of step 9");
  assert.equal(currentStep({ pathname: "/capture/ev1" }, "copy"), 9);
  for (const p of ["/trust", "/pricing", "/features", "/demo", "/events"]) assert.equal(currentStep({ pathname: p }, "visitor"), null, p);
});

test("the current step for the new steps: /demo at #paste is step 10 and /people/new is step 11, never step 4 (W5-05)", () => {
  assert.equal(currentStep({ pathname: "/demo", hash: "#paste" }, "copy"), 10);
  assert.equal(currentStep({ pathname: "/demo", search: "?pasted=0a1b", hash: "#paste" }, "copy"), 10, "the stitch board after a paste");
  assert.equal(currentStep({ pathname: "/demo", hash: "#paste" }, "visitor"), 10);
  assert.equal(currentStep({ pathname: "/demo" }, "copy"), null, "the persona buttons are not a step");
  assert.equal(currentStep({ pathname: "/demo", search: "?next=%2Fdemo%23paste" }, "visitor"), null);
  assert.equal(currentStep({ pathname: "/people/new" }, "copy"), 11);
  assert.equal(currentStep({ pathname: "/people/new/" }, "copy"), 11);
  assert.equal(currentStep({ pathname: "/people/new", search: "?done=added&person=0a1b&method=staff_verbal" }, "copy"), 11, "the result of a quick lead");
  assert.equal(currentStep({ pathname: "/people/0a1b" }, "copy"), 4, "a person's page is still step 4");
});

test("the header reads Judge Mode (3-minute tour · n/11), n being the ticked steps", () => {
  assert.equal(tourTitle(EMPTY_PROGRESS), "Judge Mode (3-minute tour · 0/11)");
  assert.equal(tourTitle({ done: [1, 4, 9], open: true }), "Judge Mode (3-minute tour · 3/11)");
  assert.equal(tourTitle({ done: [10, 11], open: true }), "Judge Mode (3-minute tour · 2/11)");
});

test("progress is stored under ap-judge-tour and survives a round trip; ticking and unticking keep the other steps", () => {
  assert.equal(JUDGE_TOUR_KEY, "ap-judge-tour");
  let p = setStepDone(EMPTY_PROGRESS, 3, true);
  p = setStepDone(p, 1, true);
  p = setStepDone(p, 3, true);
  assert.deepEqual(p.done, [1, 3]);
  p = setStepDone(p, 1, false);
  assert.deepEqual(p.done, [3]);
  assert.deepEqual(setStepDone(p, 12, true), p, "an unknown step is ignored (12; 10 and 11 are steps since W5-05)");
  assert.deepEqual(setStepDone(p, 11, true).done, [3, 11]);
  const stored = serializeProgress({ ...p, open: false });
  assert.equal(stored, '{"done":[3],"open":false}');
  assert.deepEqual(parseProgress(stored), { done: [3], open: false });
});

test("unreadable or hand-edited progress reads as no progress, never as an error", () => {
  for (const raw of [null, undefined, "", "not json", "[]", "42", "null", '{"done":"1"}']) assert.deepEqual(parseProgress(raw), { done: [], open: null }, String(raw));
  // W5-05: 10 became a step, so the out-of-range number in this hand edit is now 12.
  assert.deepEqual(parseProgress('{"done":[9,1,1,0,12,2.5,"3"],"open":"yes"}'), { done: [1, 9], open: null });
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

// W6-03 (CR2-R32.8): on phones the folded panel covered the agreement answers and the Capture button in Expo Mode.
test("W6-03: the folded panel is a compact pill on Expo Mode pages only (/capture/<event>)", async () => {
  const { compactTour } = await import("../../src/platform/judge-tour.ts");
  for (const p of ["/capture/0a1b", "/capture/0a1b/", "/capture/9c0e3c1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e"]) assert.equal(compactTour(p), true, p);
  for (const p of ["/", "/capture", "/captures/0a1b", "/events/0a1b", "/demo", "/lab", "/people/new"]) assert.equal(compactTour(p), false, p);
});

test("W6-03: the pill shows 'Judge Mode' and keeps the full header as its name: the two parts join to the title", async () => {
  const { titleParts } = await import("../../src/platform/judge-tour.ts");
  for (const p of [EMPTY_PROGRESS, { done: [1, 4, 9], open: true }]) {
    const t = titleParts(p);
    assert.equal(t.lead, "Judge Mode");
    assert.equal(t.lead + t.rest, tourTitle(p));
    assert.match(t.lead + t.rest, /^Judge Mode \(3-minute tour · \d+\/\d+\)$/);
  }
});

test("W6-03: below 768 px the page ends with the panel's height plus 16 px of room, and the CSS uses that value", async () => {
  const { TOUR_BAR_HEIGHT_PX, TOUR_PAGE_ROOM_PX } = await import("../../src/platform/judge-tour.ts");
  // The folded panel: the 44 px header button (--layout-target) inside a 2 px border on each side.
  assert.equal(TOUR_BAR_HEIGHT_PX, 44 + 2 * 2);
  assert.equal(TOUR_PAGE_ROOM_PX, TOUR_BAR_HEIGHT_PX + 16);
  const css = readFileSync(join(import.meta.dirname, "..", "..", "styles", "judge-tour.css"), "utf8");
  const phone = css.slice(css.indexOf("@media (max-width: 767.98px)"));
  assert.ok(css.includes("@media (max-width: 767.98px)"), "a rule below 768 px");
  assert.match(phone, new RegExp(`\\.has-judge-tour \\.ap-main \\{[^}]*padding-bottom: ${TOUR_PAGE_ROOM_PX}px;`));
  assert.match(phone, new RegExp(`:root:has\\(body\\.has-judge-tour\\) \\{[^}]*scroll-padding-bottom: ${TOUR_PAGE_ROOM_PX}px;`));
  // The pill: at most 48 px tall (one 44 px header row in the 2 px border) and 160 px wide; the rest of the title is
  // zero-size text that stays in the button's accessible name.
  assert.match(phone, /\.ap-hud\[data-compact\] \{[^}]*width: auto;[^}]*max-width: 160px;/);
  assert.match(phone, /\.ap-hud\[data-compact\] \.ap-hud-head \{[^}]*white-space: nowrap;/);
  assert.match(phone, /\.ap-hud\[data-compact\] \.ap-hud-more \{[^}]*font-size: 0;/);
  assert.doesNotMatch(phone, /\.ap-hud\[data-compact\] \.ap-hud-more \{[^}]*(display: none|visibility: hidden)/, "the hidden words stay in the name");
});

test("W6-03: the island marks the folded panel compact on /capture/* and keeps aria-expanded and aria-controls", () => {
  const island = readFileSync(join(import.meta.dirname, "..", "..", "components", "shell", "judge-tour.tsx"), "utf8");
  assert.match(island, /data-compact=\{compact && !shown \? "" : undefined\}/);
  assert.match(island, /compactTour\(window\.location\.pathname\)/);
  assert.match(island, /<button[^>]*aria-expanded=\{shown\} aria-controls=\{bodyId\}/);
  assert.match(island, /<span className="ap-hud-more">\{title\.rest\}<\/span>/);
});

// ---------- W6-01 (CR2-R5.4): step 9 opens Expo Mode and still offers Kiro Lab as its own link ----------
test("W6-01: step 9's text shows Kiro Lab as a separate link to /lab, while the row still opens Expo Mode (CR2-R5.4, CR2-R33.2)", () => {
  const nine = JUDGE_TOUR_STEPS[8];
  assert.equal(nine.next, "expo", "the row still opens Expo Mode");
  assert.deepEqual(stepLink(nine, "copy"), { kind: "link", href: "/api/demo/open?to=expo" });
  const parts = stepTextParts(nine);
  assert.deepEqual(parts.also, { label: "Kiro Lab", href: "/lab" });
  assert.equal(parts.lead, "Offline Expo capture in two taps (three at a college fair), the visitor handshake QR, then the MCP privacy redaction on");
  assert.equal(`${parts.lead} ${parts.also?.label}`, nine.text, "the words read as before");
  // /lab is public, so the Kiro Lab link is the same for a visitor and inside a copy, and it is still step 9.
  assert.equal(currentStep({ pathname: "/lab" }, "copy"), 9);
  // Every other step is one link with its whole text.
  for (const s of JUDGE_TOUR_STEPS.filter((x) => x.n !== 9)) assert.deepEqual(stepTextParts(s), { lead: s.text, also: null }, `step ${s.n}`);
  assert.equal(TOUR_STEP_COUNT, 11);
});

test("W6-01: the island renders a step's second link beside the row's link, never inside it (CR2-R5.4)", () => {
  const island = readFileSync(join(import.meta.dirname, "..", "..", "components", "shell", "judge-tour.tsx"), "utf8");
  assert.match(island, /stepTextParts\(s\)/);
  assert.match(island, /<a className="ap-hud-also" href=\{parts\.also\.href\}>\s*\{parts\.also\.label\}\s*<\/a>/);
  // The row's link closes before the second link opens: no link inside a link.
  const row = island.slice(island.indexOf('<a className="ap-hud-link"'), island.indexOf('<a className="ap-hud-also"'));
  assert.match(row, /<\/a>/, "the row's link ends before Kiro Lab");
  const css = readFileSync(join(import.meta.dirname, "..", "..", "styles", "judge-tour.css"), "utf8");
  assert.match(css, /\.ap-hud-also \{[^}]*text-decoration: underline;/);
});

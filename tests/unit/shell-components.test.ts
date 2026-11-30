import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BADGE_KINDS,
  LEGAL_BANNER,
  SUMMARY_MAX,
  emptyState,
  errorState,
  evidencePopover,
  legalBanner,
  liveRegion,
  offlineState,
  partialState,
  simulatedLabel,
  skeletonView,
  statusBadge,
  summarySlot,
  touchTarget,
} from "../../components/shell-model.ts";

test("every status badge has a plain word, a tone and an icon", () => {
  assert.deepEqual(
    BADGE_KINDS.map((k) => statusBadge(k).word),
    ["Needs review", "Confirmed", "Merged", "Consent valid", "Consent withdrawn", "No basis to contact", "Draft waiting", "Handed over"],
  );
  for (const k of BADGE_KINDS) {
    const b = statusBadge(k);
    assert.ok(b.icon && b.tone);
  }
  assert.equal(statusBadge("consent_withdrawn").tone, "bad");
  assert.equal(statusBadge("consent_valid").tone, "good");
});

test("the summary slot keeps one tidy sentence and falls back when blank or too long", () => {
  assert.equal(summarySlot("  Two   drafts wait. ", "x"), "Two drafts wait.");
  assert.equal(summarySlot("", "fallback"), "fallback");
  assert.equal(summarySlot(null, "fallback"), "fallback");
  assert.equal(summarySlot("a".repeat(SUMMARY_MAX + 1), "fallback"), "fallback");
});

test("the skeleton is busy, labelled and bounded", () => {
  assert.deepEqual(skeletonView("Loading people", 2), { rows: 2, busy: true, label: "Loading people" });
  assert.equal(skeletonView("x", 0).rows, 3);
  assert.equal(skeletonView("x", 99).rows, 10);
});

test("empty state has exactly one button that links somewhere", () => {
  const s = emptyState("Add an import to begin.", { label: "Add an import", href: "/imports/new" });
  assert.equal(s.kind, "empty");
  assert.deepEqual(s.action, { label: "Add an import", href: "/imports/new" });
  assert.equal(s.live, "polite");
});

test("error and offline states offer a retry and interrupt assistive tech", () => {
  for (const s of [errorState(), offlineState()]) {
    assert.equal(s.action?.label, "Try again");
    assert.equal(s.role, "alert");
    assert.equal(s.live, "assertive");
  }
  assert.match(errorState("Custom").message, /Custom/);
  assert.match(offlineState().message, /offline|online/);
});

test("partial state says how many items are shown and missing, with no button", () => {
  const s = partialState(1, 2);
  assert.equal(s.message, "Showing 1 item. 2 items could not be loaded.");
  assert.equal(s.action, null);
  assert.equal(s.role, "status");
});

test("the Simulated label is the word Simulated", () => {
  assert.equal(simulatedLabel().label, "Simulated");
});

test("the Evidence popover lists trimmed items or says none was recorded", () => {
  assert.deepEqual(evidencePopover([" said yes ", ""]).items, ["said yes"]);
  assert.equal(evidencePopover([]).empty, "No evidence was recorded.");
  assert.equal(evidencePopover(["a"]).empty, null);
});

test("the legal banner says Not legal advice", () => {
  assert.match(legalBanner().text, /^Not legal advice/);
  assert.equal(legalBanner().text, LEGAL_BANNER);
});

test("touch targets are at least 44 by 44 px", () => {
  assert.equal(touchTarget(44, 44).ok, true);
  assert.equal(touchTarget(30, 44).ok, false);
  assert.deepEqual(touchTarget(30, 20), { ok: false, width: 44, height: 44 });
});

test("live regions are polite by default and assertive when urgent", () => {
  assert.deepEqual(liveRegion("Saved"), { role: "status", ariaLive: "polite", text: "Saved" });
  assert.deepEqual(liveRegion("Failed", true), { role: "alert", ariaLive: "assertive", text: "Failed" });
});

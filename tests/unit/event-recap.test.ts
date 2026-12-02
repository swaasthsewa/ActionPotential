// The post-event recap on /events/[id] (CR-01 task 40.2): CR1-R43.3, CR1-R43.4, CR1-R43.5, OD-Q = A, OD-S = A.
// The three measured numbers, "Not measured yet" without data, the self-consent share's definition, and the visitor link rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boothPath, eventRecap, isVisitorFormLink, NOT_MEASURED, percentText, recapMetrics, secondsText, STANDEE_NOTE, standeeTitle } from "../../src/views/event-recap.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const none = { captureSeconds: [], cardsCaptured: 0, capturedPersonIds: [], selfQrPersonIds: [] };

test("with no data every number is null and every metric reads 'Not measured yet'", () => {
  const r = eventRecap(none);
  assert.deepEqual(r, { medianCaptureSeconds: null, cardsCaptured: null, selfConsentShare: null, selfConsentPeople: 0, reachedPeople: 0 });
  const m = recapMetrics(r);
  assert.deepEqual(m.map((x) => x.id), ["capture_time", "cards", "self_consent"]);
  assert.ok(m.every((x) => x.value === NOT_MEASURED && !x.measured && x.detail === null));
  assert.equal(NOT_MEASURED, "Not measured yet");
});

test("the capture time is the median of the timed captures; untimed cards still count as captured", () => {
  const r = eventRecap({ ...none, captureSeconds: [12, 6.5, 8.4], cardsCaptured: 7 });
  assert.equal(r.medianCaptureSeconds, 8.4);
  assert.equal(r.cardsCaptured, 7);
  const [time, cards] = recapMetrics(r);
  assert.deepEqual([time.value, time.tone, time.measured], ["8.4 s", "leaf", true]);
  assert.deepEqual([cards.value, cards.label], ["7", "Cards captured in Expo Mode"]);
  assert.equal(recapMetrics(eventRecap({ ...none, cardsCaptured: 1 }))[1].label, "Card captured in Expo Mode");
  // Cards without any timing: the count is measured, the time is not.
  const untimed = recapMetrics(eventRecap({ ...none, cardsCaptured: 3 }));
  assert.deepEqual([untimed[0].value, untimed[1].value], [NOT_MEASURED, "3"]);
});

test("the self-consent share is people who used the booth form over everyone reached at the event, each person once", () => {
  // A and B filled in the form (B ticked two purposes, so two receipts); C and D were captured from cards; B was also captured.
  const r = eventRecap({ ...none, capturedPersonIds: [C, D, B, C], selfQrPersonIds: [A, B, B] });
  assert.equal(r.selfConsentPeople, 2);
  assert.equal(r.reachedPeople, 4);
  assert.equal(r.selfConsentShare, 0.5);
  const share = recapMetrics(r)[2];
  assert.deepEqual([share.value, share.tone, share.measured], ["50%", "coral", true]);
  assert.equal(share.detail, "2 of 4 people reached here filled in the booth form themselves");
  // Only card captures: measured, and 0%.
  assert.equal(recapMetrics(eventRecap({ ...none, capturedPersonIds: [C] }))[2].value, "0%");
  // Only the booth form: 100% is honest when it is exact.
  assert.equal(recapMetrics(eventRecap({ ...none, selfQrPersonIds: [A] }))[2].value, "100%");
  assert.equal(recapMetrics(eventRecap({ ...none, selfQrPersonIds: [A] }))[2].detail, "1 of 1 person reached here filled in the booth form themselves");
  // Ids are compared without case.
  assert.equal(eventRecap({ ...none, capturedPersonIds: [A.toUpperCase()], selfQrPersonIds: [A] }).reachedPeople, 1);
});

test("numbers are written plainly: one decimal under 10 s, whole seconds above, no rounding to 0% or 100%", () => {
  assert.equal(secondsText(8.44), "8.4 s");
  assert.equal(secondsText(3), "3.0 s");
  assert.equal(secondsText(12.6), "13 s");
  assert.equal(percentText(0.68), "68%");
  assert.equal(percentText(0.004), "1%");
  assert.equal(percentText(0.996), "99%");
  assert.equal(percentText(0), "0%");
  assert.equal(percentText(1), "100%");
});

test("the standee words and the visitor link: a booth form link, never a receipt link (OD-Q = A)", () => {
  assert.equal(standeeTitle("Sharma Educational Supplies"), "Booth self-consent standee QR (Sharma Educational Supplies)");
  assert.equal(STANDEE_NOTE, "Show on a tablet or print A5 when the venue Wi-Fi drops");
  assert.equal(boothPath("https://app.example.com/c/e/AbC_12-x"), "/c/e/AbC_12-x");
  assert.ok(isVisitorFormLink("https://app.example.com/c/e/AbC_12-x"));
  assert.ok(isVisitorFormLink("http://localhost:3000/c/e/AbC_12-x"));
  assert.ok(isVisitorFormLink("https://example.com/app/c/e/AbC"), "a base URL with a path prefix");
  assert.ok(!isVisitorFormLink("https://app.example.com/c/r/AbC_12-x"), "a receipt link is never copied");
  assert.ok(!isVisitorFormLink("https://app.example.com/c/r/x/c/e/AbC"));
  assert.ok(!isVisitorFormLink("/c/e/AbC"), "a full address, so it works when pasted");
  assert.ok(!isVisitorFormLink("javascript:alert(1)//c/e/x"));
});

// CR-02 W1-E3: Expo Mode says why sync stopped. CR2-R12.3. A 401 (or a redirect to /signin) reads as signed out and shows
// "Sign in again to sync N cards" with a sign-in link back to the capture page; a 503 or any other busy answer shows
// "Will retry"; a stored or refused answer stops nothing. The phone keeps every waiting capture in both stopped cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { capturePath, signInHref, SYNC_RETRY_SECONDS, syncAnswerKind, syncBanner } from "../../src/views/expo-sync.ts";

const EVENT = "11111111-2222-4333-8444-555555555555";

test("each answer of the capture sync is read as stored, refused, signed out or busy", () => {
  assert.equal(syncAnswerKind({ status: 200, bodyOk: true }), "stored");
  assert.equal(syncAnswerKind({ status: 200, bodyOk: false }), "busy", "not the route's JSON: try again later");
  assert.equal(syncAnswerKind({ status: 422, bodyOk: false }), "refused");
  assert.equal(syncAnswerKind({ status: 413 }), "refused");
  assert.equal(syncAnswerKind({ status: 401, bodyOk: false }), "signed_out");
  // No cookie at all: the middleware redirects to /signin; with redirect "manual" that is an opaque redirect.
  assert.equal(syncAnswerKind({ status: 0, type: "opaqueredirect" }), "signed_out");
  assert.equal(syncAnswerKind({ status: 200, redirected: true, url: "https://booth.example.com/signin" }), "signed_out");
  assert.equal(syncAnswerKind({ status: 200, redirected: true, url: "https://booth.example.com/elsewhere" }), "busy");
  for (const status of [503, 500, 502, 429, 403, 404]) assert.equal(syncAnswerKind({ status }), "busy", String(status));
});

test("CR2-R12.3: signed out shows 'Sign in again to sync N cards' with a link that returns to this capture page", () => {
  const b = syncBanner("signed_out", 3, EVENT);
  assert.ok(b);
  assert.equal(b.kind, "signed_out");
  assert.match(b.text, /^Sign in again to sync 3 cards\./);
  assert.match(b.text, /stay saved on this phone/);
  assert.deepEqual(b.link, { href: `/signin?next=%2Fcapture%2F${EVENT}`, label: "Sign in again" });
  assert.equal(syncBanner("signed_out", 1, EVENT)?.text.startsWith("Sign in again to sync 1 card."), true);
  assert.equal(signInHref(EVENT), `/signin?next=${encodeURIComponent(capturePath(EVENT))}`);
  assert.equal(capturePath("a/../b"), "/capture/a%2F..%2Fb", "only a capture page is ever named");
});

test("CR2-R12.3: busy shows 'Will retry' and how many wait; nothing waiting or a working sync shows nothing", () => {
  const b = syncBanner("busy", 2, EVENT);
  assert.equal(b?.kind, "busy");
  assert.equal(b?.text, `The server is busy, so 2 cards wait on this phone. Will retry in ${SYNC_RETRY_SECONDS} seconds.`);
  assert.equal(b?.link, null);
  assert.equal(syncBanner("busy", 1, EVENT)?.text, `The server is busy, so 1 card waits on this phone. Will retry in ${SYNC_RETRY_SECONDS} seconds.`);
  assert.equal(syncBanner("busy", 0, EVENT), null);
  assert.equal(syncBanner(null, 4, EVENT), null);
});

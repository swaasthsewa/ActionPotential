// CR-02 W1-E5: nameless cards and blurry minors go to review instead of vanishing. CR2-R12.5, CR2-P5, CR1-R50.9.
// A capture with no readable name is kept for review with its photo (an adult's read details with it; a minor's capture keeps
// no contact field, only the photo); the member's review makes the person (a basis per channel) or the minor's name-only
// person, and the photo is deleted; a card with a phone and an email records one basis per channel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { basisChannels, MINOR_CAPTURE_WORDS, NO_NAME_WORDS, processCapture, reviewStateOf, reviewedDetailsOf, type ProcessDeps, type StoredCapture } from "../../src/modules/capture/index.ts";
import { captureReviewPage, cardReviewErrorMessage, NAMELESS_SENTENCES, parseNamelessReview, type CaptureReviewInput } from "../../src/views/card-review.ts";
import { eventCapturesView, NEEDS_NAME_TITLE } from "../../src/views/event-captures.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const CAP = "33333333-3333-4333-8333-333333333333";
const NOW = "2026-12-01T10:00:00.000Z";
const ctx = { workspaceId: WS, clockOffsetDays: 0 };
const box = { x: 0, y: 0, width: 1, height: 0.2 };
const CONTACT_KEYS = ["phone", "email", "organisation", "title", "website", "address", "phones", "emails"];

type Field = { name: string; value: string; confidence: number; region: string };
const regions = [
  { id: "r0", text: "Sunrise Traders", box },
  { id: "r1", text: "+91 99999 01801", box },
  { id: "r2", text: "orders@sunrise.example.com", box },
  { id: "r3", text: "Priya Nair", box },
];
const NO_NAME: Field[] = [
  { name: "organisation", value: "Sunrise Traders", confidence: 0.9, region: "r0" },
  { name: "phone", value: "+91 99999 01801", confidence: 0.9, region: "r1" },
  { name: "email", value: "orders@sunrise.example.com", confidence: 0.9, region: "r2" },
];
const WITH_NAME: Field[] = [...NO_NAME, { name: "name", value: "Priya Nair", confidence: 0.9, region: "r3" }];

function fakes(stored: Partial<StoredCapture>, opts: { fields?: Field[]; unreadable?: boolean } = {}) {
  const calls = {
    people: [] as Parameters<ProcessDeps["ensurePerson"]>[1][],
    basis: [] as Parameters<ProcessDeps["recordBasis"]>[1][],
    followUps: [] as string[],
    minors: [] as Parameters<NonNullable<ProcessDeps["recordMinor"]>>[1][],
    finished: [] as Parameters<ProcessDeps["finish"]>[2][],
  };
  let current: StoredCapture = { id: CAP, workspaceId: WS, agreement: "card_given", capturedBy: "member-1", capturedAt: NOW, image: new Uint8Array([1, 2, 3]), status: "synced", noticeVersion: "v1", eventName: "Delhi Stationery Expo", eventId: EVENT, ...stored };
  const deps: ProcessDeps = {
    gateway: { run: async () => ({ fields: opts.fields ?? WITH_NAME }) as never } as unknown as Gateway,
    load: async () => current,
    readCard: async () => ({ ok: true, simulated: true, unreadable: opts.unreadable === true, regions: opts.unreadable ? [] : regions }) as never,
    ensurePerson: async (_ws, p) => (calls.people.push(p), "person-1"),
    recordBasis: async (_ws, b) => void calls.basis.push(b),
    followUp: async (_ws, f) => (calls.followUps.push(f.channel), "Follow-up drafted: waiting on the Approval desk."),
    finish: async (_ws, _id, r) => {
      calls.finished.push(r);
      current = { ...current, status: r.status, fields: r.fields };
    },
    recordMinor: async (_ws, m) => {
      calls.minors.push(m);
      current = { ...current, status: "done", fields: m.fields };
      return "minor-1";
    },
  };
  return { deps, calls, set: (over: Partial<StoredCapture>) => void (current = { ...current, ...over }) };
}

test("CR2-R12.5: an adult's card with no readable name is kept for review with its photo and details, and no person yet", async () => {
  const { deps, calls } = fakes({}, { fields: NO_NAME });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "done");
  assert.deepEqual([calls.people.length, calls.basis.length, calls.followUps.length], [0, 0, 0]);
  const f = calls.finished[0];
  assert.ok(f);
  assert.equal(f.keepPhoto, true, "the photo is kept for the review");
  assert.equal(f.personId, null);
  assert.ok(f.card, "the read card stays, for the review");
  assert.deepEqual([f.fields.review, f.fields.reason, f.fields.phone, f.fields.email], ["no_name", NO_NAME_WORDS, "+91 99999 01801", "orders@sunrise.example.com"]);
});

test("CR2-R12.5: a blurry photo (nothing readable) is kept for review instead of being dropped", async () => {
  const { deps, calls } = fakes({}, { unreadable: true });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "unreadable");
  assert.deepEqual(calls.finished.map((f) => [f.status, f.keepPhoto, f.card ?? null, f.fields.review]), [["unreadable", true, null, "no_name"]]);
});

test("CR2-P5: a minor with no readable name keeps no contact field, only the photo (and the guardian contact staff typed)", async () => {
  for (const opts of [{ fields: NO_NAME }, { unreadable: true }]) {
    const { deps, calls } = fakes({ adult: false, agreement: "not_asked", guardianContact: "+919999901802" }, opts);
    await processCapture(deps, WS, CAP, ctx);
    assert.deepEqual([calls.people.length, calls.basis.length, calls.minors.length], [0, 0, 0], "no person until the review");
    const f = calls.finished[0];
    assert.ok(f);
    assert.equal(f.keepPhoto, true);
    assert.equal(f.card ?? null, null, "the read card holds the minor's contact details, so it is not kept");
    assert.deepEqual(f.fields, { minor: true, review: "no_name", guardian: MINOR_CAPTURE_WORDS.no_name });
    for (const k of CONTACT_KEYS) assert.ok(!(k in f.fields), `no ${k} for a minor`);
    assert.doesNotMatch(JSON.stringify(f), /99999 01801|sunrise|Sunrise/);
  }
});

test("CR2-R12.5, CR1-R50.9: a card with a phone and an email records a basis per channel, each with its own identifier", async () => {
  const { deps, calls } = fakes({ agreement: "card_given" });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "done");
  assert.deepEqual(calls.basis.map((b) => [b.channel, b.agreement, b.capturedBy, b.personal]), [
    ["email", "card_given", "member-1", { name: "Priya Nair", email: "orders@sunrise.example.com" }],
    ["whatsapp", "card_given", "member-1", { name: "Priya Nair", phone: "+919999901801" }],
  ]);
  assert.deepEqual(calls.followUps, ["email"], "one follow-up for the one conversation, on the first channel");
  const verbal = fakes({ agreement: "staff_verbal" });
  await processCapture(verbal.deps, WS, CAP, ctx);
  assert.deepEqual(verbal.calls.basis.map((b) => [b.channel, b.agreement]), [["email", "staff_verbal"], ["whatsapp", "staff_verbal"]]);
  const notAsked = fakes({ agreement: "not_asked" });
  await processCapture(notAsked.deps, WS, CAP, ctx);
  assert.deepEqual([notAsked.calls.people.length, notAsked.calls.basis.length], [1, 0], "not asked records nothing (AC-R36.5)");
  // One channel only: one basis.
  assert.deepEqual(basisChannels(null, "+919999901801"), [{ channel: "whatsapp", personal: { phone: "+919999901801" } }]);
  assert.deepEqual(basisChannels("a@b.example.com", null), [{ channel: "email", personal: { email: "a@b.example.com" } }]);
  assert.deepEqual(basisChannels(null, null), []);
});

test("CR2-R12.5: once a member names an adult's capture, the job makes the person with a basis per channel, and runs once", async () => {
  const { deps, calls, set } = fakes({}, { fields: NO_NAME });
  await processCapture(deps, WS, CAP, ctx);
  // The review (src/modules/capture/pg-store.ts) deletes the photo and leaves the typed details for the job.
  set({ status: "done", image: null, fields: { ...calls.finished[0]!.fields, review: "naming", reviewed: { name: "Priya Nair", phone: "+91 99999 01801", email: "Orders@Sunrise.example.com" } } });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "done");
  assert.deepEqual(calls.people, [{ name: "Priya Nair", organisation: "Sunrise Traders", email: "orders@sunrise.example.com", phone: "+919999901801" }]);
  assert.deepEqual(calls.basis.map((b) => b.channel), ["email", "whatsapp"]);
  const last = calls.finished[calls.finished.length - 1]!;
  assert.deepEqual([last.status, last.personId, last.card ?? null, last.keepPhoto ?? false], ["done", "person-1", null, false]);
  assert.equal(last.fields.review, "named");
  assert.equal(last.fields.name, "Priya Nair");
  assert.ok(!("reviewed" in last.fields) && !("reason" in last.fields));
  assert.equal(await processCapture(deps, WS, CAP, ctx), "skipped", "a retried job does nothing");
  assert.equal(calls.people.length, 1);
});

test("CR2-P5: once a member names a minor's capture, only the name-only person and the guardian request are made", async () => {
  const { deps, calls, set } = fakes({ adult: false, agreement: "not_asked", guardianContact: "kavita@patel-family.example.com" }, { unreadable: true });
  await processCapture(deps, WS, CAP, ctx);
  set({ status: "unreadable", image: null, fields: { ...calls.finished[0]!.fields, review: "naming", reviewed: { name: "Ishaan Rao", phone: null, email: null } } });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "done");
  assert.equal(calls.people.length, 0);
  assert.equal(calls.basis.length, 0);
  assert.equal(calls.minors.length, 1);
  const m = calls.minors[0]!;
  assert.deepEqual([m.name, m.contact], ["Ishaan Rao", { kind: "email", value: "kavita@patel-family.example.com" }]);
  assert.deepEqual(m.fields, { name: "Ishaan Rao", minor: true, review: "named", guardian: MINOR_CAPTURE_WORDS.link });
  assert.equal(await processCapture(deps, WS, CAP, ctx), "skipped");
});

test("the review states are read only from known words", () => {
  assert.equal(reviewStateOf({ review: "no_name" }), "no_name");
  assert.equal(reviewStateOf({ review: "drop table" }), null);
  assert.equal(reviewStateOf(null), null);
  assert.deepEqual(reviewedDetailsOf({ reviewed: { name: " A ", phone: "", email: 7 } }), { name: "A", phone: null, email: null });
  assert.equal(reviewedDetailsOf({ reviewed: { name: "" } }), null);
});

// ---------- the review page and its form ----------

const form = (o: Record<string, string>) => (k: string) => o[k];

test("CR2-R12.5: the review form needs a name and, for an adult, a phone or an email; a minor's form keeps the name only", () => {
  assert.deepEqual(parseNamelessReview(false, form({ action: "remove" })), { ok: true, value: { action: "remove" } });
  assert.deepEqual(parseNamelessReview(false, form({ action: "nope" })), { ok: false, code: "badForm" });
  assert.deepEqual(parseNamelessReview(false, form({ action: "name", name: "  " })), { ok: false, code: "name" });
  assert.deepEqual(parseNamelessReview(false, form({ action: "name", name: "Priya Nair" })), { ok: false, code: "contact" });
  assert.deepEqual(parseNamelessReview(false, form({ action: "name", name: "Priya Nair", phone: "call me" })), { ok: false, code: "phone" });
  assert.deepEqual(parseNamelessReview(false, form({ action: "name", name: "Priya Nair", email: "nope" })), { ok: false, code: "email" });
  assert.deepEqual(parseNamelessReview(false, form({ action: "name", name: " Priya   Nair ", phone: "+91 99999 01801", email: "Orders@Sunrise.example.com" })), {
    ok: true,
    value: { action: "name", details: { name: "Priya Nair", phone: "+91 99999 01801", email: "orders@sunrise.example.com" } },
  });
  // CR2-P5: whatever a minor's form carries, only the name is read.
  assert.deepEqual(parseNamelessReview(true, form({ action: "name", name: "Ishaan Rao", phone: "+91 99999 01803", email: "ishaan@example.com" })), {
    ok: true,
    value: { action: "name", details: { name: "Ishaan Rao", phone: null, email: null } },
  });
  for (const code of ["name", "contact", "phone", "email"]) assert.ok(cardReviewErrorMessage(code), code);
});

const capture = (over: Partial<CaptureReviewInput>): CaptureReviewInput => ({ id: CAP, eventId: EVENT, eventName: "Expo", status: "done", fields: {}, card: null, hasImage: true, simulated: true, reviewedAt: null, ...over });

test("CR2-R12.5: the review page asks for the name, with the photo; a minor's page offers no contact field", () => {
  const adult = captureReviewPage({ ok: true, capture: capture({ fields: { review: "no_name", phone: "+91 99999 01801", email: "orders@sunrise.example.com", organisation: "Sunrise Traders" } }) });
  assert.equal(adult.state, "name");
  if (adult.state !== "name") return;
  assert.deepEqual([adult.minor, adult.imageSrc, adult.action], [false, `/api/captures/${CAP}/image`, `/api/captures/${CAP}/review`]);
  assert.deepEqual(adult.read, { phone: "+91 99999 01801", email: "orders@sunrise.example.com", organisation: "Sunrise Traders" });
  assert.equal(adult.sentence, NAMELESS_SENTENCES.adult);
  const minor = captureReviewPage({ ok: true, capture: capture({ status: "unreadable", fields: { review: "no_name", minor: true, guardian: MINOR_CAPTURE_WORDS.no_name } }) });
  assert.equal(minor.state, "name");
  if (minor.state !== "name") return;
  assert.deepEqual([minor.minor, minor.read], [true, null]);
  const purged = captureReviewPage({ ok: true, capture: capture({ hasImage: false, fields: { review: "no_name" } }) });
  assert.ok(purged.state === "name" && purged.imageSrc === null && purged.sentence.endsWith(NAMELESS_SENTENCES.purged));
  assert.deepEqual(captureReviewPage({ ok: true, capture: capture({ reviewedAt: NOW, hasImage: false, fields: { review: "naming" } }) }), { state: "waiting", sentence: NAMELESS_SENTENCES.naming, backHref: `/events/${EVENT}` });
  assert.deepEqual(captureReviewPage({ ok: true, capture: capture({ reviewedAt: NOW, hasImage: false, fields: { review: "discarded" } }) }), { state: "confirmed", sentence: NAMELESS_SENTENCES.removed, backHref: `/events/${EVENT}`, lines: [] });
  const named = captureReviewPage({ ok: true, capture: capture({ reviewedAt: NOW, hasImage: false, fields: { review: "named", name: "Priya Nair", phone: "+91 99999 01801" } }) });
  assert.ok(named.state === "confirmed" && named.lines.some((l) => l.value === "Priya Nair"));
});

test("CR2-R12.5: the event list names a capture kept for review", () => {
  const v = eventCapturesView([{ id: CAP, tag: "hot", agreement: "card_given", note: null, status: "unreadable", fields: { review: "no_name", reason: NO_NAME_WORDS }, simulated: true, capturedAt: NOW, personId: null }]);
  assert.equal(v.rows[0]?.title, NEEDS_NAME_TITLE);
  assert.equal(v.rows[0]?.needsName, true);
  assert.equal(v.rows[0]?.statusWord, "Needs review");
  assert.ok(v.rows[0]?.lines.includes(NO_NAME_WORDS));
});

// Expo Mode capture modes (CR-01 tasks 50.1 to 50.3; original tasks 47 and 48). CR1-R44.1, CR1-R44.2, AC-R3.3c, AC-R3.6,
// AC-R38.8. The sync of a badge or voice capture, the capture job's badge path (no AI call, not Simulated), the mode chips and
// the minor rule, the hint, the recorder helpers, and the views that show a badge capture and a voice note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { processCapture, SYNC_MESSAGES, validateSync, type ProcessDeps, type StoredCapture } from "../../src/modules/capture/index.ts";
import { parseBadgeQr } from "../../src/modules/cards/badge-qr.ts";
import { MAX_AUDIO_BYTES, MAX_QUEUED_AUDIO_BYTES, sniffAudio, VOICE_WORDS, voiceStatusOf } from "../../src/modules/capture/voice-note.ts";
import {
  activeMode,
  audioFileName,
  audioFits,
  captureHint,
  countdownText,
  micRefusal,
  MIC_BLOCKED,
  MIC_BUSY,
  MIC_FAILED,
  MIC_MISSING,
  modeChips,
  qrCanvasSize,
  recorderMime,
  secondsLeft,
  secondsText,
  shutterLabel,
  VOICE_MINOR_REASON,
  VOICE_NO_RECORDER,
  VOICE_NOT_SET_UP,
  VOICE_QUEUE_FULL,
  VOICE_TOO_LARGE,
  BADGE_NO_READER,
  type HintInput,
  type ModeInput,
} from "../../src/views/expo-modes.ts";
import { eventCapturesView, FROM_BADGE_QR } from "../../src/views/event-captures.ts";
import { captureReviewPage } from "../../src/views/card-review.ts";
import { FROM_BADGE, xrayCaption, xrayRows } from "../../src/views/card-xray.ts";
import { badgeCard } from "../../src/modules/cards/badge-qr.ts";
import { checkText } from "../../scripts/check-copy.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-12-01T10:00:00.000Z";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3]);
const VCARD = "BEGIN:VCARD\nVERSION:3.0\nFN:Kavya Reddy\nORG:Reddy International School\nTITLE:Head of Purchase\nTEL:+91 99999 01101\nEMAIL:Kavya@Reddy-School.example.com\nEND:VCARD";
const input = (over: Record<string, unknown> = {}) => ({ clientCaptureId: "abcdef0123456789", eventId: EVENT, tag: "hot", agreement: "card_given", note: "", capturedAt: "2026-12-01T09:59:00.000Z", image: PNG, ...over });

// ---------- the sync ----------

test("a badge capture with a vCard is stored with its parsed contact and no photo (AC-R3.6)", () => {
  const r = validateSync(input({ image: null, badgeText: VCARD }), NOW);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.capture.source, "badge_qr");
  assert.equal(r.capture.image, null);
  assert.equal(r.capture.imageType, null);
  assert.equal(r.capture.badge?.name, "Kavya Reddy");
  // A photo sent with it is never kept: the details come from the code.
  const withPhoto = validateSync(input({ badgeText: VCARD }), NOW);
  assert.ok(withPhoto.ok && withPhoto.capture.image === null && withPhoto.capture.source === "badge_qr");
});

test("the server parses the badge itself: a link, plain text or an oversize code is refused with the reason", () => {
  for (const badgeText of ["https://expo.example.com/b/1", "VISITOR 12", "x".repeat(5000), "BEGIN:VCARD\nURL:https://a.example.com\nEND:VCARD"]) {
    const r = validateSync(input({ image: null, badgeText }), NOW);
    assert.deepEqual(r.ok ? null : [r.code, r.message], ["badge", SYNC_MESSAGES.badge], badgeText.slice(0, 20));
  }
  // An empty badge text is no badge: the photo is required as before.
  const blank = validateSync(input({ image: null, badgeText: "  " }), NOW);
  assert.equal(blank.ok ? "ok" : blank.code, "image_missing");
  const photo = validateSync(input({ badgeText: "" }), NOW);
  assert.ok(photo.ok && photo.capture.source === "card_photo" && photo.capture.imageType === "png" && photo.capture.badge === null);
});

test("a voice note travels with the capture, sniffed by its bytes and capped at 5 MB (AC-R3.3c)", () => {
  const ok = validateSync(input({ audio: WEBM }), NOW);
  assert.ok(ok.ok && ok.capture.audioType === "webm" && ok.capture.audio === WEBM);
  const none = validateSync(input({ audio: new Uint8Array(0) }), NOW);
  assert.ok(none.ok && none.capture.audio === null && none.capture.audioType === null);
  const big = new Uint8Array(MAX_AUDIO_BYTES + 1);
  big.set(WEBM);
  const tooBig = validateSync(input({ audio: big }), NOW);
  assert.equal(tooBig.ok ? "ok" : tooBig.code, "audio_too_large");
  const junk = validateSync(input({ audio: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) }), NOW);
  assert.equal(junk.ok ? "ok" : junk.code, "not_audio");
  const badge = validateSync(input({ image: null, badgeText: VCARD, audio: WEBM }), NOW);
  assert.ok(badge.ok && badge.capture.audioType === "webm", "a badge capture may carry a voice note too");
});

test("a minor's capture keeps no voice note, whatever the phone sent (AC-R38.8)", () => {
  const r = validateSync(input({ adult: "no", audio: WEBM }), NOW);
  assert.ok(r.ok && r.capture.audio === null && r.capture.audioType === null);
  const adult = validateSync(input({ adult: "yes", audio: WEBM }), NOW);
  assert.ok(adult.ok && adult.capture.audio !== null);
});

test("sniffAudio knows WebM, Ogg and audio MP4, and refuses HEIC and anything else", () => {
  assert.equal(sniffAudio(WEBM), "webm");
  assert.equal(sniffAudio(new TextEncoder().encode("OggS\0\x02rest")), "ogg");
  const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);
  assert.equal(sniffAudio(ftyp("M4A ")), "mp4");
  assert.equal(sniffAudio(ftyp("isom")), "mp4");
  assert.equal(sniffAudio(ftyp("heic")), null);
  assert.equal(sniffAudio(ftyp("mif1")), null);
  assert.equal(sniffAudio(PNG), null);
  assert.equal(sniffAudio(new Uint8Array([0x1a, 0x45])), null);
  assert.equal(voiceStatusOf("done"), "done");
  assert.equal(voiceStatusOf("deleted"), null);
});

// ---------- the capture job ----------

function badgeFakes(stored: Partial<StoredCapture>) {
  const calls = { read: 0, gateway: 0, people: [] as Parameters<ProcessDeps["ensurePerson"]>[1][], basis: 0, followUps: [] as boolean[], finished: [] as Parameters<ProcessDeps["finish"]>[2][], minors: 0 };
  const reading = parseBadgeQr(VCARD);
  const deps: ProcessDeps = {
    gateway: { run: async () => ((calls.gateway += 1), { fields: [] }) as never },
    load: async () => ({ id: "c1", workspaceId: WS, agreement: "card_given", capturedBy: "member-1", capturedAt: NOW, image: null, status: "synced", noticeVersion: "v1", eventName: "Delhi Stationery Expo", eventId: EVENT, badge: reading.kind === "contact" ? reading.contact : null, ...stored }),
    readCard: async () => {
      calls.read += 1;
      throw new Error("a badge capture must not be read by the Vision port");
    },
    ensurePerson: async (_ws, p) => (calls.people.push(p), "person-1"),
    recordBasis: async () => void (calls.basis += 1),
    followUp: async (_ws, f) => (calls.followUps.push(f.simulated), "Follow-up drafted: waiting on the Approval desk."),
    finish: async (_ws, _id, r) => void calls.finished.push(r),
    recordMinor: async () => ((calls.minors += 1), "minor-1"),
  };
  return { deps, calls };
}

test("a badge capture becomes a person from the code's fields with no AI call, high confidence and not Simulated (AC-R3.6)", async () => {
  const { deps, calls } = badgeFakes({});
  assert.equal(await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "done");
  assert.deepEqual([calls.read, calls.gateway], [0, 0], "neither the Vision port nor the Gateway is called");
  assert.deepEqual(calls.people, [{ name: "Kavya Reddy", organisation: "Reddy International School", email: "kavya@reddy-school.example.com", phone: "+919999901101" }]);
  // CR2-R12.5 (CR1-R50.9): the badge has a phone and an email, so a basis is recorded on each channel; one follow-up.
  assert.equal(calls.basis, 2);
  assert.deepEqual(calls.followUps, [false], "the follow-up draft is not Simulated either");
  const f = calls.finished[0];
  assert.ok(f);
  assert.equal(f.status, "done");
  assert.equal(f.simulated, false);
  assert.equal(f.card?.name?.value, "Kavya Reddy");
  assert.equal(f.card?.name?.confidence, 1);
  assert.equal(f.card?.title?.value, "Head of Purchase");
  assert.equal(f.fields.organisation, "Reddy International School");
});

test("a minor's badge capture keeps only the name, as a photographed card does", async () => {
  const { deps, calls } = badgeFakes({ adult: false });
  await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
  assert.deepEqual([calls.minors, calls.people.length, calls.basis, calls.read], [1, 0, 0, 0]);
});

// ---------- the mode chips and the minor rule ----------

const modes = (over: Partial<ModeInput> = {}): ModeInput => ({ selected: "card_photo", minor: false, support: { recorder: true, qr: true }, voiceOffered: true, ...over });

test("all three modes are offered once they can run, and the selected one is pressed (CR1-R44.2)", () => {
  const chips = modeChips(modes({ selected: "badge_qr" }));
  assert.deepEqual(chips.map((c) => [c.label, c.ready, c.pressed, c.note]), [
    ["Card photo", true, false, null],
    ["Badge QR", true, true, null],
    ["Voice note", true, false, null],
  ]);
  assert.equal(activeMode(modes({ selected: "voice_note" })), "voice_note");
});

test("a minor at a college fair gets no voice note: the chip is disabled with the reason (AC-R38.8)", () => {
  const i = modes({ selected: "voice_note", minor: true });
  const voice = modeChips(i).find((c) => c.id === "voice_note");
  assert.deepEqual([voice?.ready, voice?.pressed, voice?.note, voice?.reason], [false, false, "Not offered", VOICE_MINOR_REASON]);
  assert.equal(VOICE_MINOR_REASON, "Voice notes are not offered for under-18 visitors.");
  assert.equal(activeMode(i), "card_photo", "the capture falls back to the card photo");
  assert.equal(modeChips(i).find((c) => c.id === "card_photo")?.pressed, true);
  assert.equal(modeChips(i).find((c) => c.id === "badge_qr")?.ready, true, "a minor's badge may still be read (only the name is kept)");
});

test("'Coming soon' only where a mode cannot run here, with the reason", () => {
  const noRecorder = modeChips(modes({ support: { recorder: false, qr: true } })).find((c) => c.id === "voice_note");
  assert.deepEqual([noRecorder?.ready, noRecorder?.note, noRecorder?.reason], [false, "Coming soon", VOICE_NO_RECORDER]);
  const notSetUp = modeChips(modes({ voiceOffered: false })).find((c) => c.id === "voice_note");
  assert.deepEqual([notSetUp?.note, notSetUp?.reason], ["Coming soon", VOICE_NOT_SET_UP]);
  const noQr = modeChips(modes({ support: { recorder: true, qr: false } })).find((c) => c.id === "badge_qr");
  assert.deepEqual([noQr?.ready, noQr?.note, noQr?.reason], [false, "Coming soon", BADGE_NO_READER]);
  // Before the page has read the browser, a mode the site offers reads as ready (no flash of "Coming soon").
  assert.ok(modeChips(modes({ support: null })).every((c) => c.ready));
  // The minor's reason wins over the others.
  assert.equal(modeChips(modes({ minor: true, voiceOffered: false })).find((c) => c.id === "voice_note")?.reason, VOICE_MINOR_REASON);
  assert.ok(modeChips(modes()).find((c) => c.id === "card_photo")?.ready, "Card photo always runs");
});

const hint = (over: Partial<HintInput> = {}) =>
  captureHint({ mode: "card_photo", askAge: false, tag: null, tagLabel: null, shot: null, adult: null, recording: false, ageQuestion: "Are you 18 or older?", ageLabels: { adult: "18 or older", minor: "Under 18" }, ...over });

test("the hint keeps the Card photo words and says what to do in Badge QR and Voice note modes", () => {
  assert.equal(hint(), "Choose Hot, Warm or Cold, then take the photo. Or take the photo first.");
  assert.equal(hint({ shot: "photo" }), "Photo ready. Tap Hot, Warm or Cold to save it.");
  assert.equal(hint({ tag: "hot", tagLabel: "Hot" }), "Hot is chosen. Take the photo and it saves at once.");
  assert.equal(hint({ askAge: true }), 'Ask "Are you 18 or older?", choose Hot, Warm or Cold and take the photo, in any order. The third tap saves.');
  assert.equal(hint({ askAge: true, tag: "cold", shot: "photo" }), "Now tap 18 or older or Under 18 and it saves at once.");
  assert.equal(hint({ mode: "badge_qr" }), "Choose Hot, Warm or Cold, then photograph the QR code on the visitor's badge. Or photograph it first.");
  assert.equal(hint({ mode: "badge_qr", shot: "badge" }), "Badge QR read. Tap Hot, Warm or Cold to save it.");
  assert.equal(hint({ mode: "badge_qr", askAge: true, tag: "hot", adult: true }), "Now tap the badge photo and it saves at once.");
  assert.match(hint({ mode: "voice_note" }), /^Record the voice note first/);
  assert.match(hint({ recording: true }), /^Recording\. Stop the recording first/);
  assert.equal(shutterLabel("badge_qr", null, "Capture"), "Photograph the badge QR");
  assert.equal(shutterLabel("card_photo", null, "Capture in under 10 seconds"), "Capture in under 10 seconds");
  assert.equal(shutterLabel("voice_note", "photo", "Capture"), "Retake the photo");
  assert.equal(shutterLabel("badge_qr", "badge", "Capture"), "Scan another badge");
});

test("the countdown, the recorded length and the 60-second limit", () => {
  assert.equal(countdownText(60), "1:00 left");
  assert.equal(countdownText(58), "0:58 left");
  assert.equal(countdownText(5.2), "0:06 left");
  assert.equal(countdownText(-3), "0:00 left");
  assert.equal(countdownText(Number.NaN), "0:00 left");
  assert.equal(countdownText(500), "1:00 left");
  assert.deepEqual([secondsLeft(0), secondsLeft(1999), secondsLeft(60_000), secondsLeft(90_000)], [60, 59, 0, 0]);
  assert.deepEqual([secondsText(2100), secondsText(400), secondsText(75_000)], ["2 seconds", "1 second", "60 seconds"]);
});

test("the microphone refusals are plain and name what to do", () => {
  assert.equal(micRefusal("NotAllowedError"), MIC_BLOCKED);
  assert.equal(micRefusal("SecurityError"), MIC_BLOCKED);
  assert.equal(micRefusal("NotFoundError"), MIC_MISSING);
  assert.equal(micRefusal("NotReadableError"), MIC_BUSY);
  assert.equal(micRefusal("Whatever"), MIC_FAILED);
  for (const t of [MIC_BLOCKED, MIC_MISSING, MIC_BUSY, MIC_FAILED, VOICE_TOO_LARGE, VOICE_QUEUE_FULL, VOICE_MINOR_REASON, VOICE_NO_RECORDER, VOICE_NOT_SET_UP, BADGE_NO_READER, ...Object.values(VOICE_WORDS), SYNC_MESSAGES.badge, SYNC_MESSAGES.audio_too_large, SYNC_MESSAGES.not_audio]) {
    assert.deepEqual(checkText("copy", t), [], t);
    assert.doesNotMatch(t, /!/);
  }
});

test("the Offline_Queue's audio cap: 5 MB a note and 40 MB in all", () => {
  assert.deepEqual(audioFits(0, 1000), { ok: true });
  assert.deepEqual(audioFits(0, MAX_AUDIO_BYTES + 1), { ok: false, message: VOICE_TOO_LARGE });
  assert.deepEqual(audioFits(MAX_QUEUED_AUDIO_BYTES - 10, 11), { ok: false, message: VOICE_QUEUE_FULL });
  assert.deepEqual(audioFits(0, 0), { ok: false, message: MIC_FAILED });
});

test("the recorder picks a format the sync accepts, and the file is named for it", () => {
  assert.equal(recorderMime((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(recorderMime(() => true), "audio/webm;codecs=opus");
  assert.equal(recorderMime(() => false), null);
  assert.equal(recorderMime(() => {
    throw new Error("unknown type");
  }), null);
  assert.deepEqual([audioFileName("audio/webm;codecs=opus"), audioFileName("audio/ogg"), audioFileName("audio/mp4"), audioFileName("")], ["voice.webm", "voice.ogg", "voice.m4a", "voice.webm"]);
});

test("a photo is drawn for the QR reader at 1600 px on its longest side or less", () => {
  assert.deepEqual(qrCanvasSize(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(qrCanvasSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(qrCanvasSize(0, 0), { width: 1, height: 1 });
});

// ---------- the views ----------

test("the event's capture list marks a badge capture and shows a voice note's text or what became of it", () => {
  const base = { tag: "hot", agreement: "not_asked" as const, status: "done", simulated: false, capturedAt: NOW, personId: null };
  const v = eventCapturesView([
    { ...base, id: "a", note: null, fields: { name: "Kavya Reddy", organisation: "Reddy International School" }, source: "badge_qr" },
    { ...base, id: "b", note: "They asked for the price list.", fields: { name: "Arjun Nair" }, noteSimulated: true, voiceStatus: "done", simulated: true },
    { ...base, id: "c", note: null, fields: { name: "Farah Khan" }, voiceStatus: "failed" },
    { ...base, id: "d", note: "typed", fields: {}, status: "synced", source: "badge_qr", voiceStatus: "waiting" },
  ]);
  assert.deepEqual(v.rows[0]?.lines, [FROM_BADGE_QR, "Reddy International School"]);
  assert.equal(v.rows[0]?.simulated, false);
  assert.deepEqual([v.rows[1]?.note, v.rows[1]?.noteSimulated, v.rows[1]?.voiceLine], ["They asked for the price list.", true, null]);
  assert.deepEqual([v.rows[2]?.noteSimulated, v.rows[2]?.voiceLine], [false, VOICE_WORDS.failed]);
  assert.deepEqual([v.rows[3]?.title, v.rows[3]?.voiceLine], ["Badge waiting to be read", VOICE_WORDS.waiting]);
});

test("the card review of a badge capture draws the card, marks each detail 'From the badge QR' and is not Simulated", () => {
  const reading = parseBadgeQr(VCARD);
  assert.equal(reading.kind, "contact");
  if (reading.kind !== "contact") return;
  const card = badgeCard("c1", reading.contact);
  const page = captureReviewPage({ ok: true, capture: { id: "c1", eventId: EVENT, eventName: "Expo", status: "done", fields: {}, card, hasImage: false, simulated: false, reviewedAt: null, source: "badge_qr" } });
  assert.equal(page.state, "ready");
  if (page.state !== "ready") return;
  assert.deepEqual([page.imageSrc, page.simulated, page.source], [null, false, "badge_qr"]);
  assert.match(page.sentence, /read from the badge QR code, not from a photo/);
  const rows = xrayRows(page.card, {}, page.source);
  assert.deepEqual(rows.map((r) => [r.label, r.value, r.confidence, r.needsCheck]), [
    ["Name", "Kavya Reddy", FROM_BADGE, false],
    ["Job title", "Head of Purchase", FROM_BADGE, false],
    ["Organisation", "Reddy International School", FROM_BADGE, false],
    ["Phone number", "+91 99999 01101", FROM_BADGE, false],
    ["Email address", "Kavya@Reddy-School.example.com", FROM_BADGE, false],
  ]);
  assert.equal(FROM_BADGE, "From the badge QR");
  assert.equal(xrayCaption(null, false, "badge_qr"), "Select a detail to see it on the card drawn from the badge QR.");
  // A photo's card keeps its confidence words.
  assert.match(xrayRows(page.card, {})[0]?.confidence ?? "", /% sure$/);
  const confirmed = captureReviewPage({ ok: true, capture: { id: "c1", eventId: EVENT, eventName: "Expo", status: "done", fields: { name: "Kavya Reddy" }, card: null, hasImage: false, simulated: false, reviewedAt: NOW, source: "badge_qr" } });
  assert.equal(confirmed.sentence, "This card is confirmed. Its details came from the badge QR, so no photo was kept.");
});

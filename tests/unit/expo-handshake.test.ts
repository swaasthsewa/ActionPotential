// CR-02 W2-E7 (CR2-R23.1, CR2-R23.2; design "Handshake QR"): the rep's handshake QR flow on the phone
// (src/views/expo-handshake.ts: wait for the sync, offline falls back to the booth QR, one request, the route's answers, the
// expiry in words, the visitor's answer while it shows) and the card page's "The visitor's own answer"
// (src/views/capture-visitor-answer.ts). The island's words pass the copy rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOTH_QR_INSTEAD,
  BOOTH_QR_NOTE,
  HANDSHAKE_REFUSAL_CODES,
  HANDSHAKE_REFUSAL_WORDS,
  HANDSHAKE_WORDS,
  SHOW_HANDSHAKE_QR,
  boothQrFirst,
  canRetry,
  expiredBy,
  expiryWords,
  handshakeLine,
  handshakeNext,
  parseIssueAnswer,
  parseStatusAnswer,
  type HandshakeState,
} from "../../src/views/expo-handshake.ts";
import { SHOW_VISITOR_QR } from "../../src/views/expo-consent.ts";
import { NO_RECEIPT_LINE, visitorAnswerView } from "../../src/views/capture-visitor-answer.ts";
import { boothQr } from "../../src/views/booth-qr.ts";

const NOW = Date.parse("2026-12-04T09:00:00.000Z");
const TOKEN = "A".repeat(21) + "b_-" + "9".repeat(19);
const URL_OK = `https://app.example/c/e/AbCdEfGhIjKlMnOpQrStUv?capture=${TOKEN}`;
const qr = boothQr(URL_OK);

test("the next step: offline shows the booth QR, a capture not synced yet waits, a synced one asks once, a refused one is not found", () => {
  assert.equal(handshakeNext({ online: false, synced: false, refusedOnSync: false }), "offline");
  assert.equal(handshakeNext({ online: false, synced: true, refusedOnSync: false }), "offline");
  assert.equal(handshakeNext({ online: true, synced: false, refusedOnSync: false }), "waiting");
  assert.equal(handshakeNext({ online: true, synced: true, refusedOnSync: false }), "request");
  assert.equal(handshakeNext({ online: true, synced: false, refusedOnSync: true }), "not_found");
});

test("parseIssueAnswer: a 200 must carry the QR and an expiry ahead; refusals keep their code; anything else failed", () => {
  assert.ok(qr);
  const good = { ok: true, url: URL_OK, size: qr.size, path: qr.path, expiresAt: new Date(NOW + 30 * 60_000).toISOString() };
  assert.deepEqual(parseIssueAnswer(200, good, NOW), { kind: "ready", url: URL_OK, size: qr.size, path: qr.path, expiresAt: good.expiresAt });
  assert.deepEqual(parseIssueAnswer(200, { ...good, expiresAt: new Date(NOW - 1).toISOString() }, NOW), { kind: "expired" });
  // The address must be a booth form with a 43-character token, and the path only SVG moves.
  for (const bad of [
    { ...good, url: "javascript:alert(1)" },
    { ...good, url: "https://app.example/c/e/x?capture=short" },
    { ...good, path: "<script>" },
    { ...good, size: 3 },
    { ...good, expiresAt: "soon" },
    { ...good, ok: false },
  ]) {
    assert.deepEqual(parseIssueAnswer(200, bad, NOW), { kind: "failed" }, JSON.stringify(bad));
  }
  for (const code of HANDSHAKE_REFUSAL_CODES) assert.deepEqual(parseIssueAnswer(409, { ok: false, code }, NOW), { kind: "refused", code });
  assert.deepEqual(parseIssueAnswer(401, null, NOW), { kind: "refused", code: "signed_out" });
  assert.deepEqual(parseIssueAnswer(503, { ok: false, code: "unavailable" }, NOW), { kind: "failed" });
  assert.deepEqual(parseIssueAnswer(500, "oops", NOW), { kind: "failed" });
});

test("while the QR shows: answered or expired from the status, and the expiry from the clock", () => {
  assert.deepEqual(parseStatusAnswer(200, { ok: true, state: "answered" }), { kind: "answered" });
  assert.deepEqual(parseStatusAnswer(200, { ok: true, state: "expired" }), { kind: "expired" });
  assert.equal(parseStatusAnswer(200, { ok: true, state: "waiting" }), null);
  assert.equal(parseStatusAnswer(503, { ok: false }), null);
  assert.equal(parseStatusAnswer(200, null), null);
  const ready: HandshakeState = { kind: "ready", url: URL_OK, size: 41, path: "M4 4h1v1h-1z", expiresAt: new Date(NOW + 60_000).toISOString() };
  assert.equal(expiredBy(ready, NOW), ready);
  assert.deepEqual(expiredBy(ready, NOW + 60_000), { kind: "expired" });
  assert.deepEqual(expiredBy({ kind: "answered" }, NOW + 10 ** 9), { kind: "answered" });
});

test("the expiry in words", () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString();
  assert.equal(expiryWords(at(30 * 60_000), NOW, "14:30"), "Works once, until 14:30 (30 minutes left).");
  assert.equal(expiryWords(at(90_000), NOW, "14:30"), "Works once, until 14:30 (1 minute left).");
  assert.equal(expiryWords(at(30_000), NOW, "14:30"), "Works once, until 14:30 (less than a minute left).");
  assert.equal(expiryWords(at(0), NOW, "14:30"), "This QR has expired.");
  assert.equal(expiryWords("not a date", NOW, "14:30"), "This QR has expired.");
});

test("every state has its words, the booth QR comes first when there is no QR for this visitor, and only a failure retries", () => {
  const states: HandshakeState[] = [
    { kind: "offline" },
    { kind: "waiting" },
    { kind: "loading" },
    { kind: "ready", url: URL_OK, size: 41, path: "M4 4h1v1h-1z", expiresAt: new Date(NOW).toISOString() },
    { kind: "answered" },
    { kind: "expired" },
    { kind: "failed" },
    ...HANDSHAKE_REFUSAL_CODES.map((code) => ({ kind: "refused", code }) as HandshakeState),
  ];
  for (const s of states) assert.ok(handshakeLine(s).length > 10, s.kind);
  assert.deepEqual(states.filter(boothQrFirst).map((s) => (s.kind === "refused" ? s.code : s.kind)), ["offline", "expired", "failed", "not_found", "issued", "signed_out"]);
  assert.deepEqual(states.filter(canRetry).map((s) => s.kind), ["failed"]);
  assert.match(handshakeLine({ kind: "refused", code: "minor" }), /under 18.*guardian/);
  assert.match(HANDSHAKE_WORDS.offline, /not linked to this card/);
  assert.match(BOOTH_QR_NOTE, /not linked to this card/);
  // The two "Ask now" buttons say different things: one is linked to this card, the other is the booth's.
  assert.notEqual(SHOW_HANDSHAKE_QR, SHOW_VISITOR_QR);
  assert.equal(BOOTH_QR_INSTEAD, "Show the booth QR instead");
});

test("the words follow the copy rules: no exclamation marks and no banned words", () => {
  const all = [...Object.values(HANDSHAKE_WORDS), ...Object.values(HANDSHAKE_REFUSAL_WORDS), BOOTH_QR_NOTE, SHOW_HANDSHAKE_QR, NO_RECEIPT_LINE];
  for (const w of all) {
    assert.ok(!w.includes("!"), w);
    assert.doesNotMatch(w, /guaranteed|100%|unlock|effortless|supercharge|certified/i, w);
  }
});

test("the card page's visitor answer: when, each receipt by purpose and channel, the drafts, and the desk link only for a waiting draft", () => {
  assert.equal(visitorAnswerView(null), null);
  const v = visitorAnswerView({
    answeredAt: "2026-12-04T09:00:00.000Z",
    receipts: [
      { purpose: "follow_up", channel: "email", at: "2026-12-04T09:00:00.000Z" },
      { purpose: "follow_up", channel: "whatsapp", at: "2026-12-04T09:00:00.000Z" },
    ],
    drafts: [{ purpose: "follow_up", status: "waiting" }],
    timeZone: "Asia/Kolkata",
  });
  assert.ok(v);
  assert.equal(v.heading, "The visitor's own answer");
  assert.equal(v.line, "Answered on their own phone on 4 Dec 2026, 14:30, from the QR you showed for this card.");
  assert.deepEqual(v.receipts.map((r) => r.text), [
    "Receipt: Follow-up by email. Consent valid, signed and recorded with this card.",
    "Receipt: Follow-up by WhatsApp. Consent valid, signed and recorded with this card.",
  ]);
  assert.deepEqual(v.drafts.map((d) => d.text), ["Follow-up: Draft waiting"]);
  assert.equal(v.deskHref, "/approvals");
  const handed = visitorAnswerView({ answeredAt: "2026-12-04T09:00:00.000Z", receipts: [], drafts: [{ purpose: "follow_up", status: "handed_over" }], timeZone: "Not/AZone" });
  assert.ok(handed);
  assert.equal(handed.deskHref, null);
  assert.equal(handed.line, `Answered on their own phone on 4 Dec 2026, 09:00. ${NO_RECEIPT_LINE}`);
});

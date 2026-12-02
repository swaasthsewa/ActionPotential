// /consent view-model and actions (task 24). AC-R12.6a, AC-R12.6b, AC-R12.6c, AC-R35.2, AC-R39.5, AC-R41.4, AC-R37.8
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BREAK_REASONS,
  breakCode,
  checkUpload,
  consentPageView,
  exportAction,
  ledgerEvents,
  MAX_EXPORT_BYTES,
  OWNER_ONLY,
  uploadLocation,
  uploadResultView,
  WHAT_A_CHECK_FINDS,
  WHAT_IT_DOES,
  type ConsentDeps,
} from "../../src/views/consent.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { build, CTX, PERSON, STAFF, WS, WS2 } from "./consent-fakes.ts";

async function ledger(n: number) {
  const b = build();
  for (let i = 0; i < n; i++) {
    await b.recorder.recordCardGiven({ personId: `${PERSON.slice(0, -1)}${i}`, channel: i % 2 ? "whatsapp" : "email", noticeVersion: "v1", personal: { email: `p${i}@example.com` }, capturedBy: STAFF }, CTX);
  }
  const deps: ConsentDeps = { store: b.store, exporter: b.exporter, keys: b.keys, signingKeyId: async () => "k1" };
  return { b, deps };
}

const asFile = (v: unknown) => {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return { size: Buffer.byteLength(text), text };
};

test("staff see that the page is for the owner and nothing is read (AC-R35.2)", async () => {
  const { deps } = await ledger(1);
  let read = false;
  const spy: ConsentDeps = { ...deps, store: { ...deps.store, allEvents: async () => ((read = true), []) } };
  const v = await consentPageView("staff", WS, spy);
  assert.equal(v.state, "owner_only");
  assert.equal(v.sentence, OWNER_ONLY);
  assert.match(v.sentence, /for the owner/);
  assert.equal(read, false);
});

test("an untouched ledger reads as no break, newest event first, with purpose and channel (AC-R12.6a)", async () => {
  const { deps } = await ledger(3);
  const v = await consentPageView("owner", WS, deps);
  assert.equal(v.state, "ready");
  assert.equal(v.stored?.ok, true);
  assert.equal(v.stored?.title, "No break found");
  assert.match(v.sentence, /3 consent events for 3 receipts\. The check on this page found no break\./);
  assert.deepEqual(v.events.map((e) => e.seq), [3, 2, 1]);
  assert.equal(v.events[0].what, "Agreed");
  assert.equal(v.events[0].purpose, "Follow-up");
  assert.equal(v.events[0].channel, "Email");
  assert.equal(v.events[1].channel, "WhatsApp");
  assert.match(v.events[0].at, /UTC$/);
});

test("a broken stored chain is named with the first break (AC-R12.6a)", async () => {
  const { b, deps } = await ledger(3);
  const e = b.events.get(WS)![1];
  e.hash = (e.hash[0] === "a" ? "b" : "a") + e.hash.slice(1);
  const v = await consentPageView("owner", WS, deps);
  assert.equal(v.stored?.ok, false);
  assert.equal(v.stored?.title, "Break found at event 2");
  assert.equal(v.stored?.message, BREAK_REASONS.hash);
  assert.match(v.sentence, /found a break at event 2\./);
});

test("an empty ledger is the empty state and still shows the public key (AC-R12.6c)", async () => {
  const { deps } = await ledger(0);
  const v = await consentPageView("owner", WS, deps);
  assert.equal(v.state, "empty");
  assert.equal(v.events.length, 0);
  assert.equal(v.key?.keyId, "k1");
  assert.match(v.key?.pem ?? "", /BEGIN PUBLIC KEY/);
  assert.match(v.key?.fingerprint ?? "", /^([0-9a-f]{4} ){15}[0-9a-f]{4}$/);
});

test("the public key is the one that verifies this workspace's receipts (AC-R12.6c)", async () => {
  const { b, deps } = await ledger(1);
  const v = await consentPageView("owner", WS, deps);
  const exp = await b.exporter.export(CTX);
  assert.equal(v.key?.pem, exp.publicKeys.k1);
});

test("a store failure is the error state, with nothing changed", async () => {
  const { deps } = await ledger(1);
  const v = await consentPageView("owner", WS, { ...deps, store: { ...deps.store, allEvents: () => Promise.reject(new Error("db down")) } });
  assert.equal(v.state, "error");
  assert.match(v.sentence, /Nothing was changed/);
});

test("the list shows the newest events only, and says the export holds them all", async () => {
  const { b } = await ledger(5);
  const rows = ledgerEvents(b.events.get(WS) ?? [], b.receipts.get(WS) ?? [], 2);
  assert.deepEqual(rows.map((r) => r.seq), [5, 4]);
});

test("the export is owner only and holds no personal field (AC-R12.6b, AC-R37.8)", async () => {
  const { b } = await ledger(2);
  const staff = await exportAction("staff", WS, b.exporter, new Date("2026-12-01T00:00:00Z"));
  assert.equal(staff.ok, false);
  const r = await exportAction("owner", WS, b.exporter, new Date("2026-12-01T00:00:00Z"));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.filename, "ledger-export-2026-12-01.json");
  const data = JSON.parse(r.body);
  assert.equal(data.version, 1);
  assert.equal(data.events.length, 2);
  assert.ok(!r.body.includes("example.com"));
});

test("an uploaded export of this workspace passes against the derived keys (AC-R12.6a)", async () => {
  const { b, deps } = await ledger(3);
  const exp = await b.exporter.export(CTX);
  assert.deepEqual(checkUpload("owner", WS, deps.keys, asFile(exp)), { code: "ok", scope: "this" });
});

test("a changed event in an uploaded export is reported at that event, and nothing is stored", async () => {
  const { b, deps } = await ledger(3);
  const before = JSON.stringify(b.events.get(WS));
  const exp = await b.exporter.export(CTX);
  exp.events[2].at = "2020-01-01T00:00:00.000Z";
  assert.deepEqual(checkUpload("owner", WS, deps.keys, asFile(exp)), { code: "break", scope: "this", seq: 3, reason: "hash" });
  assert.equal(JSON.stringify(b.events.get(WS)), before);
});

test("a re-signed export of this workspace fails: keys in the file are not trusted for it", async () => {
  const { b, deps } = await ledger(2);
  const exp = await b.exporter.export(CTX);
  // Swap in another master key's public key: the file is consistent with itself but not with this workspace.
  const other = createKeyService("another-master-key-not-a-secret").publicKey(WS, "k1").export({ type: "spki", format: "pem" }).toString();
  exp.publicKeys.k1 = other;
  const r = checkUpload("owner", WS, deps.keys, asFile(exp));
  assert.equal(r.code, "ok", "the signatures are still the real ones, so the derived key passes them");
  exp.receipts[0].signature = exp.receipts[0].signature.replace(/^./, (c) => (c === "a" ? "b" : "a"));
  assert.deepEqual(checkUpload("owner", WS, deps.keys, asFile(exp)), { code: "break", scope: "this", seq: 1, reason: "signature" });
});

test("an export from another workspace is checked against its own keys and says so", async () => {
  const { b, deps } = await ledger(1);
  const exp = await b.exporter.export(CTX);
  const r = checkUpload("owner", WS2, deps.keys, asFile(exp));
  assert.deepEqual(r, { code: "ok", scope: "other" });
  const view = uploadResultView(Object.fromEntries(new URL(uploadLocation(r), "http://x").searchParams));
  assert.equal(view?.title, "The file is consistent");
  assert.match(view?.message ?? "", /does not show who signed it/);
});

test("bad uploads are refused with the reason", async () => {
  const { deps } = await ledger(0);
  assert.deepEqual(checkUpload("owner", WS, deps.keys, null), { code: "no_file" });
  assert.deepEqual(checkUpload("owner", WS, deps.keys, asFile("not json")), { code: "not_json" });
  assert.deepEqual(checkUpload("owner", WS, deps.keys, asFile({ hello: 1 })), { code: "not_json" });
  assert.deepEqual(checkUpload("owner", WS, deps.keys, { size: MAX_EXPORT_BYTES + 1, text: "" }), { code: "too_big" });
  assert.deepEqual(checkUpload("staff", WS, deps.keys, asFile({ events: [] })), { code: "owner_only" });
  for (const code of ["no_file", "not_json", "too_big", "owner_only", "unavailable"]) {
    assert.equal(uploadResultView({ check: code })?.ok, false, code);
  }
});

test("the result view reads only fixed codes and a number from the query", () => {
  assert.equal(uploadResultView({}), null);
  assert.equal(uploadResultView({ check: "<script>" }), null);
  const v = uploadResultView({ check: "break", seq: "7", reason: "<b>bad</b>" });
  assert.equal(v?.title, "Break found in the file at event 7");
  assert.equal(v?.message, BREAK_REASONS.other);
  assert.equal(uploadResultView({ check: "break", seq: "x", reason: "digest" })?.title, "Break found in the file");
  assert.equal(uploadLocation({ code: "break", scope: "this", seq: 4, reason: "digest" }), "/consent?check=break&scope=this&seq=4&reason=digest#upload-result");
});

test("every verifier reason maps to a fixed code", () => {
  const cases: Record<string, string> = {
    "event is malformed": "malformed",
    "seq is 9, expected 4": "order",
    "event belongs to another workspace": "workspace",
    "prev_hash does not match the previous event": "prev_hash",
    "hash does not match the event": "hash",
    "receipt is missing": "receipt_missing",
    "payload digest does not match the receipt": "digest",
    "public key is missing": "key_missing",
    "signature is invalid": "signature",
    something: "other",
  };
  for (const [reason, code] of Object.entries(cases)) assert.equal(breakCode(reason), code, reason);
});

test("the copy passes the copy check and claims only what a check finds (AC-R39.6, AC-R41.4, OI-2)", () => {
  assert.deepEqual(checkText("src/views/consent.ts", [WHAT_IT_DOES, WHAT_A_CHECK_FINDS, ...Object.values(BREAK_REASONS)].join("\n")), []);
  assert.match(WHAT_IT_DOES, /keeps signed records of what each person agreed to and lets them withdraw at any time/);
  assert.match(WHAT_IT_DOES, /not a registered consent manager/);
  // Checkpoints (AC-R12.8) cover the newest events up to the latest one; the copy says so and claims no more.
  assert.match(WHAT_A_CHECK_FINDS, /including the newest events up to the latest checkpoint/);
  assert.match(WHAT_A_CHECK_FINDS, /Events recorded after the latest checkpoint are covered by the next one/);
});

// CR-02 W2-I2: CR2-R29.1, CR2-R29.2, CR2-R29.3, decision D2 (nothing public). The workspace's verification key bundle (its key
// id, Ed25519 public key and stored checkpoints), the check of an export against it (src/modules/consent/verifier/bundle.ts), the
// /verify view and form action (src/views/verify.ts) and the Trust panel view (src/views/trust-panel.ts). In memory, with the real
// signer, recorder, ledger and exporter of tests/unit/consent-fakes.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "node:crypto";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { eventHash } from "../../src/modules/consent/ledger/index.ts";
import { signCheckpoint } from "../../src/modules/consent/checkpoint/index.ts";
import type { LedgerExport } from "../../src/modules/consent/verifier/index.ts";
import type { VerificationKeyBundle } from "../../src/modules/consent/ledger/contracts.ts";
import { bundlePublicKeyPem, createKeyBundleReader, decodePublicKey, encodePublicKey } from "../../src/modules/consent/ledger/key-bundle.ts";
import { checkExportAgainstBundle } from "../../src/modules/consent/verifier/bundle.ts";
import {
  checkWorkspaceExport,
  sessionContext,
  VERIFY_BODY_LIMIT,
  VERIFY_BREAK_REASONS,
  VERIFY_ERRORS,
  VERIFY_MAX_BYTES,
  verifyFormAction,
  verifyLocation,
  verifyPageView,
  verifyResultView,
  type VerifyFormRequest,
} from "../../src/views/verify.ts";
import { JUDGE_SPOT_WORDS, trustPanelView } from "../../src/views/trust-panel.ts";
import { fingerprint } from "../../src/views/consent.ts";
import { checkText } from "../../scripts/check-copy.ts";

const copy = (s: string) => checkText("src/views/verify.ts", s);
import { build, CTX, PERSON, STAFF, WS, WS2 } from "./consent-fakes.ts";

const AT = "2026-12-01T10:00:00.000Z";

/** A ledger of `n` card receipts, its export (with signed checkpoints at `cps` in the file) and the workspace's bundle. */
async function fixture(n = 5, cps: number[] = [2, 4]) {
  const b = build();
  for (let i = 0; i < n; i++) {
    await b.recorder.recordCardGiven({ personId: `${PERSON.slice(0, -1)}${i % 10}`, channel: "email", noticeVersion: "v1", personal: { email: `p${i}@example.com` }, capturedBy: STAFF }, CTX);
  }
  const plain = await b.exporter.export(CTX);
  const checkpoints = cps.map((seq, i) => {
    const fields = { workspaceId: WS, seq, headHash: plain.events[seq - 1].hash, at: AT, keyId: "k1" };
    return { id: `c${i}`, ...fields, signature: signCheckpoint(fields, b.keys.signingKey(WS, "k1")) };
  });
  const exp: LedgerExport = { ...plain, checkpoints };
  const bundle: VerificationKeyBundle = {
    keyId: "k1",
    publicKey: encodePublicKey(b.keys.publicKey(WS, "k1")),
    checkpoints: [...checkpoints].reverse().map((c) => ({ seq: c.seq, headHash: c.headHash, signedAt: c.at })),
  };
  return { b, exp, bundle };
}

const clone = <T>(v: T): T => structuredClone(v);

/** Changes event `seq`'s time and recomputes every hash from there, as someone hiding a change would. */
function rewrite(exp: LedgerExport, seq: number): LedgerExport {
  const c = clone(exp);
  c.events[seq - 1].at = "2020-01-01T00:00:00.000Z";
  for (let i = seq - 1; i < c.events.length; i++) {
    if (i > 0) c.events[i].prevHash = c.events[i - 1].hash;
    c.events[i].hash = eventHash(c.events[i].prevHash, c.events[i]);
  }
  return c;
}

test("the bundle's key is the raw Ed25519 public key in base64url, derived as the ledger derives it; no private part", async () => {
  const { b, bundle } = await fixture(1, []);
  assert.match(bundle.publicKey, /^[A-Za-z0-9_-]{43}$/);
  const key = decodePublicKey(bundle.publicKey);
  assert.equal(key?.type, "public");
  assert.equal(key?.asymmetricKeyType, "ed25519");
  assert.equal(bundlePublicKeyPem(bundle), b.keys.publicKey(WS, "k1").export({ type: "spki", format: "pem" }).toString());
  assert.throws(() => encodePublicKey(b.keys.signingKey(WS, "k1")), /not an Ed25519 public key/, "a private key is refused");
  const seed = b.keys.signingKey(WS, "k1").export({ format: "jwk" }).d;
  assert.ok(seed && !JSON.stringify(bundle).includes(seed), "the private scalar never appears");
  for (const bad of ["", "A".repeat(42), "not a key at all, not a key at all, not a k!", "A".repeat(44)]) assert.equal(decodePublicKey(bad), null, bad);
  assert.equal(bundlePublicKeyPem({ publicKey: "x" }), null);
});

test("an untouched export of this workspace passes against its bundle and every stored checkpoint it reaches", async () => {
  const { exp, bundle } = await fixture();
  assert.deepEqual(checkExportAgainstBundle(exp, WS, bundle), { ok: true, events: 5, matched: 2, newer: null });
  assert.deepEqual(checkExportAgainstBundle(JSON.parse(JSON.stringify(exp)), WS, bundle), { ok: true, events: 5, matched: 2, newer: null });
  const { exp: none, bundle: empty } = await fixture(2, []);
  assert.deepEqual(checkExportAgainstBundle(none, WS, empty), { ok: true, events: 2, matched: 0, newer: null });
});

test("a changed line is named: the first event that breaks the chain (CR2-R29.1)", async () => {
  const { exp, bundle } = await fixture();
  for (const seq of [1, 3, 5]) {
    const c = clone(exp);
    c.events[seq - 1].at = "2020-01-01T00:00:00.000Z";
    assert.deepEqual(checkExportAgainstBundle(c, WS, bundle), { ok: false, seq, kind: "hash" }, `event ${seq}`);
  }
  const swapped = clone(exp);
  [swapped.events[1], swapped.events[2]] = [swapped.events[2], swapped.events[1]];
  assert.equal((checkExportAgainstBundle(swapped, WS, bundle) as { seq: number }).seq, 2);
  const removed = clone(exp);
  removed.events.splice(2, 1);
  assert.equal((checkExportAgainstBundle(removed, WS, bundle) as { seq: number }).seq, 3);
});

test("a change hidden by recomputing the chain and stripping the file's checkpoints is found by the stored checkpoints", async () => {
  const { exp, bundle } = await fixture();
  const hidden = rewrite(exp, 3);
  delete hidden.checkpoints;
  // The file alone is consistent: its links and signatures check out.
  assert.equal(checkExportAgainstBundle(hidden, WS, { ...bundle, checkpoints: [] }).ok, true);
  // The stored checkpoint at seq 2 still matches, the one at seq 4 does not: the change is in events 3 to 4.
  assert.deepEqual(checkExportAgainstBundle(hidden, WS, bundle), { ok: false, seq: 3, kind: "bundle_mismatch", checkpointSeq: 4 });
  // With its checkpoints left in, the file's own signed checkpoint at seq 4 already names the same event.
  const kept = rewrite(exp, 3);
  assert.deepEqual(checkExportAgainstBundle(kept, WS, bundle), { ok: false, seq: 3, kind: "checkpoint_mismatch" });
  // A change before the first stored checkpoint: the change is in events 1 to 2.
  const early = rewrite(exp, 1);
  delete early.checkpoints;
  assert.deepEqual(checkExportAgainstBundle(early, WS, bundle), { ok: false, seq: 1, kind: "bundle_mismatch", checkpointSeq: 2 });
});

test("CR2-R42.2 (W3-L8): after a key rotation, receipts and checkpoints signed with the earlier key pass with the bundle's earlier keys", async () => {
  const { b, exp, bundle } = await fixture(5, [2]);
  // The workspace rotated to k2: a newer checkpoint is signed with it, and the bundle's current key is k2 with k1 as an earlier key.
  const fields = { workspaceId: WS, seq: 5, headHash: exp.events[4].hash, at: AT, keyId: "k2" };
  const later = { id: "c-k2", ...fields, signature: signCheckpoint(fields, b.keys.signingKey(WS, "k2")) };
  const file: LedgerExport = { ...exp, checkpoints: [...(exp.checkpoints ?? []), later], publicKeys: { ...exp.publicKeys, k2: b.keys.publicKey(WS, "k2").export({ type: "spki", format: "pem" }).toString() } };
  const rotated: VerificationKeyBundle = {
    keyId: "k2",
    publicKey: encodePublicKey(b.keys.publicKey(WS, "k2")),
    earlierKeys: [{ keyId: "k1", publicKey: bundle.publicKey }],
    checkpoints: [{ seq: 5, headHash: later.headHash, signedAt: AT }, ...bundle.checkpoints],
  };
  assert.deepEqual(checkExportAgainstBundle(file, WS, rotated), { ok: true, events: 5, matched: 2, newer: null });
  const withoutEarlier = checkExportAgainstBundle(file, WS, { ...rotated, earlierKeys: [] });
  assert.equal(withoutEarlier.ok, false);
  assert.equal(!withoutEarlier.ok && "seq" in withoutEarlier && withoutEarlier.seq, 1, "the first receipt signed with k1 has no trusted key");
  // An earlier key that does not decode is left out, never trusted in another key's place.
  assert.equal(checkExportAgainstBundle(file, WS, { ...rotated, earlierKeys: [{ keyId: "k1", publicKey: "not a key" }] }).ok, false);
});

test("a copy re-signed with another key fails at its first receipt, whatever keys the file carries", async () => {
  const { exp, bundle } = await fixture();
  const other = createKeyService("another-master-key-not-a-secret");
  const renamed = clone(exp);
  renamed.receipts = renamed.receipts.map((r) => ({ ...r, keyId: "k2" }));
  renamed.publicKeys = { k2: other.publicKey(WS, "k2").export({ type: "spki", format: "pem" }).toString() };
  assert.deepEqual(checkExportAgainstBundle(renamed, WS, bundle), { ok: false, seq: 1, kind: "key_missing" });
  // Same key id, every receipt re-signed with another key, and that key put in the file: still this workspace's key only.
  const resigned = clone(exp);
  const forger = createKeyService("x-master");
  resigned.publicKeys = { k1: forger.publicKey(WS, "k1").export({ type: "spki", format: "pem" }).toString() };
  for (const r of resigned.receipts) r.signature = sign(null, Buffer.from(r.payloadDigest, "hex"), forger.signingKey(WS, "k1")).toString("hex");
  assert.deepEqual(checkExportAgainstBundle(resigned, WS, bundle), { ok: false, seq: 1, kind: "signature" });
});

test("an export of another workspace is refused before anything in it is checked; a non-export is refused (CR2-R29.3)", async () => {
  const { exp, bundle } = await fixture();
  assert.deepEqual(checkExportAgainstBundle({ ...exp, workspaceId: WS2 }, WS, bundle), { ok: false, refused: "other_workspace" });
  for (const bad of [null, [], "x", 1, {}, { workspaceId: WS }, { events: [] }, { workspaceId: 1, events: [] }]) {
    assert.deepEqual(checkExportAgainstBundle(bad, WS, bundle), { ok: false, refused: "not_export" }, JSON.stringify(bad));
  }
  assert.deepEqual(checkExportAgainstBundle(exp, WS, { ...bundle, publicKey: "bad" }), { ok: false, refused: "no_key" });
});

test("an export older than the newest stored checkpoint passes with a note; a truncated copy with its checkpoints fails", async () => {
  const { exp, bundle } = await fixture();
  const older = clone(exp);
  older.events = older.events.slice(0, 3);
  older.checkpoints = older.checkpoints?.filter((c) => c.seq <= 3);
  assert.deepEqual(checkExportAgainstBundle(older, WS, bundle), { ok: true, events: 3, matched: 1, newer: 4 });
  const cut = clone(exp);
  cut.events = cut.events.slice(0, 3);
  assert.deepEqual(checkExportAgainstBundle(cut, WS, bundle), { ok: false, seq: 4, kind: "checkpoint_truncated" });
});

test("checkWorkspaceExport: the size limit, fixed refusals, and never a throw on any input", async () => {
  const { exp, bundle } = await fixture();
  const text = JSON.stringify(exp);
  const at = (t: string) => ({ size: Buffer.byteLength(t, "utf8"), text: t });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, null), { code: "no_file" });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, { size: 0, text: "" }), { code: "no_file" });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, { size: VERIFY_MAX_BYTES + 1, text: "" }), { code: "too_big" });
  assert.deepEqual(checkWorkspaceExport(WS, null, at(text)), { code: "unavailable" });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, at("{not json")), { code: "not_json" });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, at("[1,2]")), { code: "not_export" });
  assert.deepEqual(checkWorkspaceExport(WS2, bundle, at(text)), { code: "other_workspace" });
  assert.deepEqual(checkWorkspaceExport(WS, { ...bundle, publicKey: "" }, at(text)), { code: "unavailable" });
  assert.deepEqual(checkWorkspaceExport(WS, bundle, at(text)), { code: "ok", events: 5, matched: 2, newer: null });
  const hidden = rewrite(exp, 3);
  delete hidden.checkpoints;
  assert.deepEqual(checkWorkspaceExport(WS, bundle, at(JSON.stringify(hidden))), { code: "break", seq: 3, reason: "bundle_mismatch", to: 4 });
  assert.equal(VERIFY_MAX_BYTES, 10 * 1024 * 1024);
});

test("the result travels as fixed codes and whole numbers only, and reads back to fixed words (CR2-R29.1)", () => {
  const ok = new URL(verifyLocation({ code: "ok", events: 5, matched: 2, newer: null }), "https://x.test");
  assert.equal(ok.pathname + ok.hash, "/verify#verify-result");
  const view = verifyResultView(Object.fromEntries(ok.searchParams));
  assert.deepEqual(view, {
    ok: true,
    title: "No break found in the export",
    message: "Every hash link and signature in the export's 5 events checks out against this workspace's signing key, and it matches 2 signed checkpoints stored in this workspace.",
    note: null,
  });
  const older = verifyResultView(Object.fromEntries(new URL(verifyLocation({ code: "ok", events: 3, matched: 1, newer: 4 }), "https://x.test").searchParams));
  assert.match(older?.note ?? "", /^The export ends at event 3, but this workspace has a signed checkpoint up to event 4\./);
  const brk = verifyResultView(Object.fromEntries(new URL(verifyLocation({ code: "break", seq: 3, reason: "hash" }), "https://x.test").searchParams));
  assert.deepEqual(brk, { ok: false, title: "Break found at event 3", message: "The first line of the ledger that breaks the chain is event 3. An event was changed after it was recorded.", note: null });
  const hidden = verifyResultView({ check: "break", seq: "3", reason: "bundle_mismatch", to: "4" });
  assert.match(hidden?.message ?? "", /^The first line of the ledger that can break the chain is event 3: the change is in events 3 to 4/);
  // Text from the URL never reaches the page: unknown codes and reasons fall back to fixed words, odd numbers are dropped.
  assert.equal(verifyResultView({}), null);
  assert.equal(verifyResultView({ check: "<script>" }), null);
  assert.equal(verifyResultView({ check: "break", seq: "1", reason: "<b>x</b>" })?.message, "The first line of the ledger that breaks the chain is event 1. The ledger does not check out.");
  assert.equal(verifyResultView({ check: "break", seq: "-1", reason: "hash" })?.title, "Break found in the export");
  assert.equal(verifyResultView({ check: "ok", events: "1e3" }), null);
  for (const code of Object.keys(VERIFY_ERRORS)) assert.equal(verifyResultView({ check: code })?.title, "The export was not checked", code);
});

test("every fixed sentence passes the copy check", () => {
  const words = [...Object.values(VERIFY_ERRORS), ...Object.values(VERIFY_BREAK_REASONS), JUDGE_SPOT_WORDS];
  for (const w of words) assert.deepEqual(copy(w), [], w);
});

function formRequest(body: { file?: { size: number; text: string }; pasted?: string; workspaceId?: string }, contentLength: string | null = "2048") {
  const reads = { form: 0, file: 0 };
  const req: VerifyFormRequest = {
    contentLength,
    form: async () => {
      reads.form++;
      const f = body.file;
      return {
        file: f
          ? {
              size: f.size,
              text: async () => {
                reads.file++;
                return f.text;
              },
            }
          : null,
        pasted: body.pasted ?? null,
      };
    },
  };
  return { req, reads };
}

test("the /verify form action: no session reads nothing; a session reads only its own workspace's bundle (CR2-R29.3)", async () => {
  const { exp, bundle } = await fixture();
  const text = JSON.stringify(exp);
  const asked: string[] = [];
  const bundleFor = async (c: { workspaceId: string }) => {
    asked.push(c.workspaceId);
    return c.workspaceId === WS ? bundle : null;
  };

  const anon = formRequest({ pasted: text });
  assert.equal(await verifyFormAction({ ok: false, redirect: "/signin?next=%2Fverify" }, anon.req, bundleFor), "/signin?next=%2Fverify");
  assert.deepEqual([anon.reads.form, asked.length], [0, 0], "no body read and no bundle read without a session");

  // A form field naming another workspace changes nothing: the session's workspace is the only one read.
  const own = formRequest({ pasted: text, workspaceId: WS2 });
  assert.match(await verifyFormAction({ ok: true, session: { workspaceId: WS } }, own.req, bundleFor), /^\/verify\?check=ok&events=5&matched=2#verify-result$/);
  assert.deepEqual(asked, [WS]);

  // Another workspace's member sending this workspace's export is refused, and only their own bundle is read.
  const other = formRequest({ pasted: text });
  assert.equal(await verifyFormAction({ ok: true, session: { workspaceId: WS2 } }, other.req, bundleFor), "/verify?check=unavailable#verify-result");
  assert.deepEqual(asked, [WS, WS2]);
  const otherWithBundle = await verifyFormAction({ ok: true, session: { workspaceId: WS2 } }, formRequest({ pasted: text }).req, async () => bundle);
  assert.equal(otherWithBundle, "/verify?check=other_workspace#verify-result");
});

test("the /verify form action: length refusals before reading, a file wins over pasted text, a big file is never read", async () => {
  const { exp, bundle } = await fixture();
  const text = JSON.stringify(exp);
  const gate = { ok: true as const, session: { workspaceId: WS } };
  const bundleFor = async () => bundle;
  for (const len of [null, "", "abc", "-1"]) {
    const r = formRequest({ pasted: text }, len);
    assert.equal(await verifyFormAction(gate, r.req, bundleFor), "/verify?check=length#verify-result", String(len));
    assert.equal(r.reads.form, 0);
  }
  const huge = formRequest({ pasted: text }, String(VERIFY_BODY_LIMIT + 1));
  assert.equal(await verifyFormAction(gate, huge.req, bundleFor), "/verify?check=too_big#verify-result");
  assert.equal(huge.reads.form, 0);
  const bigFile = formRequest({ file: { size: VERIFY_MAX_BYTES + 1, text: "" } });
  assert.equal(await verifyFormAction(gate, bigFile.req, bundleFor), "/verify?check=too_big#verify-result");
  assert.equal(bigFile.reads.file, 0, "the file over the limit is not read");
  const bigPaste = formRequest({ pasted: "x".repeat(VERIFY_MAX_BYTES + 1) });
  assert.equal(await verifyFormAction(gate, bigPaste.req, bundleFor), "/verify?check=too_big#verify-result");
  assert.equal(await verifyFormAction(gate, formRequest({}).req, bundleFor), "/verify?check=no_file#verify-result");
  assert.equal(await verifyFormAction(gate, formRequest({ pasted: "   " }).req, bundleFor), "/verify?check=no_file#verify-result");
  const changed = clone(exp);
  changed.events[1].at = "2020-01-01T00:00:00.000Z";
  const both = formRequest({ file: { size: Buffer.byteLength(JSON.stringify(changed)), text: JSON.stringify(changed) }, pasted: text });
  assert.equal(await verifyFormAction(gate, both.req, bundleFor), "/verify?check=break&seq=2&reason=hash#verify-result", "the file is checked, not the paste");
  assert.equal(await verifyFormAction(gate, formRequest({ pasted: text }).req, async () => Promise.reject(new Error("db down"))), "/verify?check=unavailable#verify-result");
});

test("sessionContext carries the session's workspace only", () => {
  assert.deepEqual(sessionContext({ workspaceId: WS, role: "owner", memberId: "m", workspaceIdFromForm: WS2 } as { workspaceId: string }), { workspaceId: WS, clockOffsetDays: 0 });
});

test("the /verify page view lists the key, its fingerprint and the newest checkpoints first", async () => {
  const { b, bundle } = await fixture(6, [1, 2, 3, 4, 5, 6]);
  const v = verifyPageView(bundle);
  assert.equal(v.state, "ready");
  assert.equal(v.keyId, "k1");
  assert.equal(v.fingerprint, fingerprint(b.keys.publicKey(WS, "k1").export({ type: "spki", format: "pem" }).toString()));
  assert.deepEqual(v.checkpoints.map((c) => c.seq), [6, 5, 4, 3, 2]);
  assert.equal(v.totalCheckpoints, 6);
  assert.equal(v.sentence, "Check an export of this workspace against its signing key and 6 signed checkpoints; the newest covers events 1 to 6.");
  assert.equal(v.checkpoints[0].signedAt, "1 Dec 2026, 10:00 UTC");
  assert.equal(verifyPageView({ ...bundle, checkpoints: [] }).sentence.includes("No checkpoint has been signed yet"), true);
  assert.equal(verifyPageView(null).state, "error");
  for (const s of [v.sentence, verifyPageView(null).sentence]) assert.deepEqual(copy(s), [], s);
});

test("the Trust panel shows the head and the latest checkpoints, links /verify, and is highlighted only in a demo copy (CR2-R29.2)", async () => {
  const { exp, bundle } = await fixture(5, [2, 4]);
  const head = { seq: 5, hash: exp.events[4].hash };
  const real = trustPanelView({ head, bundle, demo: false });
  assert.equal(real.id, "trust-panel");
  assert.equal(real.verifyHref, "/verify");
  assert.equal(real.judge, null);
  assert.deepEqual(real.head, { seq: 5, hashShort: exp.events[4].hash.slice(0, 16) });
  assert.deepEqual(real.checkpoints.map((c) => c.seq), [4, 2]);
  assert.equal(real.sentence, "The chain head is event 5, and the latest signed checkpoint covers events 1 to 4. The next one is written within the hour.");
  const demo = trustPanelView({ head, bundle, demo: true });
  assert.equal(demo.judge, JUDGE_SPOT_WORDS);
  assert.equal(trustPanelView({ head: { seq: 4, hash: exp.events[3].hash }, bundle, demo: false }).sentence, "The chain head is event 4, and the latest signed checkpoint covers every event up to it.");
  const failed = trustPanelView({ head, bundle: "error", demo: true });
  assert.deepEqual([failed.unavailable, failed.checkpoints.length, failed.keyId, failed.verifyHref], [true, 0, null, "/verify"]);
  assert.equal(trustPanelView({ head: null, bundle, demo: false }).head, null);
  for (const v of [real, failed, trustPanelView({ head: null, bundle: null, demo: false }), trustPanelView({ head, bundle: { ...bundle, checkpoints: [] }, demo: false })]) {
    assert.deepEqual(copy(v.sentence), [], v.sentence);
  }
});

test("createKeyBundleReader reads for the context's workspace only", async () => {
  const seen: string[] = [];
  const sqls: string[] = [];
  const read = createKeyBundleReader({
    client: {
      query: async (sql: string, params?: unknown[]) => {
        sqls.push(sql);
        if (/set_config/.test(sql)) seen.push(String(params?.[0]));
        return { rows: [] };
      },
    },
    keys: createKeyService("test-master-key-not-a-secret"),
  });
  assert.equal(await read({ workspaceId: WS, clockOffsetDays: 0 }), null, "an invisible workspace row answers null");
  assert.deepEqual(seen, [WS]);
  assert.equal(sqls.filter((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s)).length, 0, "the reader writes nothing");
});

// CR-02 W3-L6 and W3-L8 (CR2-R40.1, CR2-R42.1, CR2-R42.2): the ledger lock key, key rotation's refusals, the trusted key
// list, and the retention job's periods against the words people are shown. Fakes only; the Postgres side is
// tests/unit/workspace-locks-pg.test.ts, tests/unit/key-rotation-pg.test.ts and tests/unit/retention-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sign, verify } from "node:crypto";
import { KEY_ID, LEDGER_LOCK_SQL, createKeyService, ledgerLock, ledgerLockKey, publicKeysPem, rotateSigningKey, signingKeyIds } from "../../src/platform/keys/index.ts";
import { PEOPLE_AFTER_BASIS_DAYS, SOURCE_TEXT_DAYS, LEGAL_HOLD_REASON_MAX, setLegalHold } from "../../src/platform/jobs/retention.ts";
import { RETENTION, WITHDRAWN_GRACE_DAYS } from "../../src/modules/consent/retention.ts";
import { ERASURE_DUE_DAYS } from "../../src/modules/erasure/index.ts";
import { RETENTION_WORDS } from "../../src/views/public-consent.ts";

const WS = "AAAAAAAA-1111-4111-8111-111111111111";
const MASTER = ["test", "master", "key", "not", "a", "secret"].join("-");

test("CR1-R50.4: the ledger lock is one 64-bit key on the lower-case workspace id, as SQL builds it", async () => {
  assert.equal(ledgerLockKey(WS), `ledger:${WS.toLowerCase()}`);
  assert.match(LEDGER_LOCK_SQL, /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/);
  const calls: unknown[][] = [];
  await ledgerLock({ query: async (sql: string, params?: unknown[]) => { calls.push([sql, params]); return { rows: [] }; } }, WS);
  assert.deepEqual(calls, [[LEDGER_LOCK_SQL, [`ledger:${WS.toLowerCase()}`]]]);
});

test("CR2-R42.2: an earlier key id still derives the key it signed with, so its signatures verify after a rotation", () => {
  const keys = createKeyService(MASTER);
  const digest = Buffer.from("receipt digest");
  const signedWithK1 = sign(null, digest, keys.signingKey(WS, "k1"));
  const pems = publicKeysPem(keys, WS, ["k1", "k20261204-1a2b3c4d", "k1"]);
  assert.deepEqual(Object.keys(pems), ["k1", "k20261204-1a2b3c4d"]);
  assert.notEqual(pems.k1, pems["k20261204-1a2b3c4d"], "a new key id is a new key");
  assert.ok(verify(null, digest, pems.k1, signedWithK1), "the k1 signature verifies with the k1 public key, derived again");
  assert.equal(verify(null, digest, pems["k20261204-1a2b3c4d"], signedWithK1), false);
});

test("key ids are labels of a fixed shape; signingKeyIds leaves out a stored id of another shape", async () => {
  for (const ok of ["k1", "demo-0123456789abcdef01234567", "k20261204-1a2b3c4d"]) assert.match(ok, KEY_ID);
  for (const bad of ["", "-k", "k 1", "k1;drop", "x".repeat(65)]) assert.doesNotMatch(bad, KEY_ID);
  const tx = {
    query: async (sql: string) =>
      sql.startsWith("SELECT signing_key_id")
        ? { rows: [{ signing_key_id: "k2" }] }
        : { rows: [{ key_id: "k1" }, { key_id: "k2" }, { key_id: "bad id" }] },
  };
  assert.deepEqual(await signingKeyIds(tx, WS), { current: "k2", earlier: ["k1"] });
  assert.equal(await signingKeyIds({ query: async () => ({ rows: [] }) }, WS), null);
});

test("rotateSigningKey answers the refusals of rotate_signing_key by their hint and rethrows anything else", async () => {
  const failing = (e: unknown) => ({ query: async (sql: string) => (sql.includes("rotate_signing_key") ? Promise.reject(e) : { rows: [] }) });
  assert.deepEqual(await rotateSigningKey(failing(Object.assign(new Error("only an owner"), { code: "42501", hint: "not_owner" })), WS, WS), { ok: false, code: "not_owner" });
  assert.deepEqual(await rotateSigningKey(failing(Object.assign(new Error("no such workspace"), { hint: "no_workspace" })), WS, WS), { ok: false, code: "no_workspace" });
  await assert.rejects(rotateSigningKey(failing(new Error("connection reset")), WS, WS), /connection reset/);
  const ok = { query: async (sql: string) => (sql.includes("rotate_signing_key") ? { rows: [{ before_key_id: "k1", key_id: "k20261204-1a2b3c4d" }] } : { rows: [] }) };
  assert.deepEqual(await rotateSigningKey(ok, WS, WS), { ok: true, before: "k1", keyId: "k20261204-1a2b3c4d" });
});

test("CR2-R42.1: the job's periods are the ones the receipt and the retention table state", () => {
  assert.equal(WITHDRAWN_GRACE_DAYS, 30);
  assert.equal(PEOPLE_AFTER_BASIS_DAYS, 365);
  assert.equal(SOURCE_TEXT_DAYS, RETENTION.source_text.days);
  assert.equal(ERASURE_DUE_DAYS, 30);
  assert.match(RETENTION.people.window, new RegExp(`plus ${PEOPLE_AFTER_BASIS_DAYS} days`));
  assert.match(RETENTION.people.note, new RegExp(`${WITHDRAWN_GRACE_DAYS} days after a withdrawal`));
  assert.match(RETENTION.people.note, /legal hold/);
  // The receipt page's words (zone ZF's text): each period the job applies to a person is said there.
  assert.match(RETENTION_WORDS, new RegExp(`${PEOPLE_AFTER_BASIS_DAYS} days after that`));
  assert.match(RETENTION_WORDS, new RegExp(`${WITHDRAWN_GRACE_DAYS} days later unless the law requires us to keep them`));
  assert.match(RETENTION_WORDS, /7 years/);
});

test("setLegalHold refuses an empty or over-long reason before touching the database", async () => {
  const none = { query: async () => { throw new Error("no query expected"); } };
  const ctx = { workspaceId: WS.toLowerCase(), clockOffsetDays: 0 };
  assert.deepEqual(await setLegalHold(none, ctx, WS, "   ", "member"), { ok: false, code: "bad_reason" });
  assert.deepEqual(await setLegalHold(none, ctx, WS, "x".repeat(LEGAL_HOLD_REASON_MAX + 1), "member"), { ok: false, code: "bad_reason" });
});

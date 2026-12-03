// AC-R12.2b, AC-R37.5, AC-R37.6, AC-R37.7
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { genesisHash, canonicalEvent } from "../../src/modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { build, CTX, PERSON, STAFF, WS, WS2 } from "./consent-fakes.ts";

const grant = (b: ReturnType<typeof build>, ctx = CTX) =>
  b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { email: "a@example.com" }, capturedBy: STAFF }, ctx);

test("first event chains from the fixed genesis value and later ones from the previous hash (AC-R37.5, AC-R37.6)", async () => {
  const b = build();
  await grant(b);
  await grant(b);
  const [e1, e2] = b.events.get(WS)!;
  assert.equal(e1.seq, 1);
  assert.equal(e1.prevHash, genesisHash(WS));
  assert.notEqual(genesisHash(WS), genesisHash(WS2));
  assert.equal(e1.hash, createHash("sha256").update(Buffer.from(e1.prevHash, "hex")).update(canonicalEvent(e1)).digest("hex"));
  assert.equal(e2.seq, 2);
  assert.equal(e2.prevHash, e1.hash);
});

test("the canonical event holds the digest and no personal field", async () => {
  const b = build();
  const r = await grant(b);
  const e = b.events.get(WS)![0];
  const text = canonicalEvent(e).toString("utf8");
  assert.ok(text.includes(r.payloadDigest));
  assert.ok(!text.includes("a@example.com"));
  assert.ok(!text.includes("fieldHashes"));
  assert.equal(e.at, "2026-12-01T09:00:00.000Z");
});

test("workspaces keep separate chains", async () => {
  const b = build();
  await grant(b);
  await grant(b, { workspaceId: WS2, clockOffsetDays: 0 }).catch(() => {});
  assert.equal(b.events.get(WS)!.length, 1);
});

test("the clock offset moves the event time (AC-R27.7)", async () => {
  const b = build();
  const r = await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: {}, capturedBy: STAFF }, { workspaceId: WS, clockOffsetDays: 2 });
  assert.equal(b.events.get(WS)![0].at, "2026-12-03T09:00:00.000Z");
  assert.equal(r.capturedAt, "2026-12-03T09:00:00.000Z");
});

test("a receipt that does not match its event is refused and nothing is written", async () => {
  const b = build();
  const r = b.signer.buildAndSign({ workspaceId: WS, personId: PERSON, purpose: "follow_up", channel: "email", basis: "consent", method: "self_qr", noticeVersion: "v1", capturedAt: new Date(0), personal: {} }, CTX);
  await assert.rejects(b.ledger.append({ kind: "granted", actor: "x", receiptId: r.id, payloadDigest: "00", receipt: r }, CTX));
  assert.equal(b.events.get(WS)?.length ?? 0, 0);
});

test("Postgres store takes the advisory lock inside the transaction, then reads the head (AC-R37.7, unverified SQL)", async () => {
  const log: string[] = [];
  const client = { query: async (sql: string) => (log.push(sql), { rows: [] }) };
  const store = createPgConsentStore(client);
  await store.withLock(WS, async (tx) => {
    assert.equal(await tx.head(), null);
  });
  assert.equal(log[0], "BEGIN");
  assert.ok(log[1].includes("set_config"));
  // CR-02 W3-L6 (CR1-R50.4): the 64-bit ledger lock, on the key erase_person and rotate_signing_key take (migration 0045).
  assert.ok(log[2].includes("pg_advisory_xact_lock(hashtextextended($1, 0))"));
  assert.ok(log[3].includes("FROM consent_events") && log[3].includes("ORDER BY seq DESC LIMIT 1"));
  assert.equal(log[4], "COMMIT");
});

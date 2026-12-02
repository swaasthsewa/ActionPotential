// Postgres tests for Expo Mode timing, the event recap and the note after sync (CR-01 tasks 40.1 and 40.2, migration 0030).
// CR1-R43.2, CR1-R43.3, CR1-R15.2, AC-R3.7b, OD-S = A. SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgCaptureStore, loadCaptureForReview, updateCaptureNote } from "../../src/modules/capture/pg-store.ts";
import { syncCapture } from "../../src/modules/capture/index.ts";
import { loadEventRecap, recentCaptureMedian } from "../../src/views/event-recap-store.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const PNG = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(16)]);
const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const NOW = "2026-12-01T12:00:00.000Z";

async function setup(pool: Pool) {
  const ws = await newWorkspace(pool, "expo-recap");
  return asRole(pool, "ap_app", ws, async (q) => {
    const member = (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws])).rows[0].id as string;
    const event = (await q("INSERT INTO events (workspace_id, name, kind, notice_version) VALUES ($1::uuid, 'Pune Book Fair', 'trade_show', 'v1') RETURNING id", [ws])).rows[0].id as string;
    const other = (await q("INSERT INTO events (workspace_id, name, kind, notice_version) VALUES ($1::uuid, 'Other fair', 'trade_show', 'v1') RETURNING id", [ws])).rows[0].id as string;
    return { ws, member, event, other };
  });
}

const person = (pool: Pool, ws: string, name: string) =>
  asRole(pool, "ap_app", ws, async (q) => (await q("INSERT INTO people (workspace_id, display_name) VALUES ($1::uuid, $2) RETURNING id", [ws, name])).rows[0].id as string);

/** A receipt row with dummy signature bytes: the recap reads only method, person and evidence. */
const receipt = (pool: Pool, ws: string, personId: string, method: string, evidence: string | null, purpose = "follow_up") =>
  asRole(pool, "ap_app", ws, (q) =>
    q(
      "INSERT INTO consent_receipts (workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, evidence_ref, field_hashes, payload_digest, key_id, signature) " +
        "VALUES ($1::uuid, $2::uuid, $3, 'email', 'consent', $4, 'v1', now(), $5, '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
      [ws, personId, purpose, method, evidence],
    ),
  );

test("a capture's start and save times go through the sync; an implausible pair is stored as no timing (CR1-R43.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event } = await setup(pool);
    const store = createPgCaptureStore(poolClient(pool));
    const send = (id: string, startedAt: unknown, savedAt: unknown) =>
      syncCapture(store, ws, member, { clientCaptureId: id, eventId: event, tag: "hot", agreement: "not_asked", note: null, capturedAt: at(8), startedAt, savedAt, image: PNG() }, NOW);
    assert.ok((await send("timed-0001", at(0), at(8.4))).ok);
    assert.ok((await send("backwards-01", at(9), at(1))).ok, "a backwards pair still stores the card");
    assert.ok((await send("too-long-001", at(0), at(601))).ok);
    assert.ok((await send("missing-0001", undefined, undefined)).ok, "an old phone that sends no timing");
    // The same client id again keeps the first timing: a capture syncs once.
    assert.ok((await send("timed-0001", at(0), at(2))).ok);
    const rows = await asRole(pool, "ap_app", ws, (q) =>
      q("SELECT client_capture_id AS id, extract(epoch FROM saved_at - started_at)::float8 AS s, started_at FROM captures WHERE workspace_id = $1::uuid ORDER BY client_capture_id", [ws]),
    );
    assert.deepEqual(
      rows.rows.map((r) => [r.id, r.s == null ? null : Number(r.s)]),
      [["backwards-01", null], ["missing-0001", null], ["timed-0001", 8.4], ["too-long-001", null]],
    );
    assert.equal((rows.rows.find((r) => r.id === "timed-0001")?.started_at as Date).toISOString(), at(0));
  } finally {
    await pool.end();
  }
});

test("the database refuses a timing pair that skips the sync's check", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event } = await setup(pool);
    const insert = (startedAt: string | null, savedAt: string | null) =>
      asRole(pool, "ap_app", ws, (q) =>
        q(
          "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, started_at, saved_at) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'hot', 'not_asked', $5::timestamptz, $6::timestamptz)",
          [ws, event, randomBytes(8).toString("hex"), member, startedAt, savedAt],
        ),
      );
    await insert(at(0), at(5));
    await insert(null, null);
    await assert.rejects(() => insert(at(5), at(0)), hasCode("23514"), "saved before started");
    await assert.rejects(() => insert(at(0), at(601)), hasCode("23514"), "over 10 minutes");
    await assert.rejects(() => insert(at(0), null), hasCode("23514"), "half a pair");
  } finally {
    await pool.end();
  }
});

test("the recap counts this event's cards, the median capture time and the self-consent share; another event's rows stay out", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, other } = await setup(pool);
    const client = poolClient(pool);
    // Nothing yet: every number is null, which the page shows as "Not measured yet".
    assert.deepEqual(await loadEventRecap(client, ws, event), { medianCaptureSeconds: null, cardsCaptured: null, selfConsentShare: null, selfConsentPeople: 0, reachedPeople: 0 });
    assert.equal(await recentCaptureMedian(client, ws), null);

    const store = createPgCaptureStore(client);
    const send = (eventId: string, id: string, seconds: number | null) =>
      syncCapture(store, ws, member, { clientCaptureId: id, eventId, tag: "warm", agreement: "card_given", note: null, capturedAt: at(1), startedAt: seconds === null ? null : at(0), savedAt: seconds === null ? null : at(seconds), image: PNG() }, NOW);
    for (const [id, s] of [["rc-cap-0001", 6], ["rc-cap-0002", 12], ["rc-cap-0003", 8.4], ["rc-cap-0004", null]] as const) assert.ok((await send(event, id, s)).ok);
    assert.ok((await send(other, "rc-other-01", 300)).ok);

    // People: Asha and Ravi used the booth form (Ravi ticked two purposes); Kiran's and Ravi's cards were read here.
    const [asha, ravi, kiran, meera] = [await person(pool, ws, "Asha Test"), await person(pool, ws, "Ravi Test"), await person(pool, ws, "Kiran Test"), await person(pool, ws, "Meera Test")];
    await receipt(pool, ws, asha, "self_qr", `event:${event};form:f1`);
    await receipt(pool, ws, ravi, "self_qr", `event:${event};form:f2`);
    await receipt(pool, ws, ravi, "self_qr", `event:${event};form:f2`, "event_updates");
    await receipt(pool, ws, kiran, "card_given", null);
    // Meera used the other event's form; a card_given receipt naming this event is not a self-consent.
    await receipt(pool, ws, meera, "self_qr", `event:${other};form:f3`);
    await receipt(pool, ws, kiran, "staff_verbal", `event:${event};form:x`);
    await asRole(pool, "ap_app", ws, async (q) => {
      await q("UPDATE captures SET person_id = $2::uuid WHERE workspace_id = $1::uuid AND client_capture_id = 'rc-cap-0001'", [ws, kiran]);
      await q("UPDATE captures SET person_id = $2::uuid WHERE workspace_id = $1::uuid AND client_capture_id = 'rc-cap-0002'", [ws, ravi]);
      await q("UPDATE captures SET person_id = $2::uuid WHERE workspace_id = $1::uuid AND client_capture_id = 'rc-other-01'", [ws, meera]);
    });

    const r = await loadEventRecap(client, ws, event);
    assert.equal(r.cardsCaptured, 4, "untimed cards count too");
    assert.equal(r.medianCaptureSeconds, 8.4);
    assert.deepEqual([r.selfConsentPeople, r.reachedPeople], [2, 3], "Asha and Ravi of Asha, Ravi and Kiran");
    assert.equal(r.selfConsentShare, 2 / 3);
    // The button's workspace median reads the last 20 timed captures of every event: 6, 12, 8.4 and 300.
    assert.equal(await recentCaptureMedian(client, ws), (8.4 + 12) / 2);

    // Another workspace sees none of it (forced RLS).
    const stranger = await newWorkspace(pool, "expo-recap-other");
    assert.equal((await loadEventRecap(client, stranger, event)).cardsCaptured, null);
  } finally {
    await pool.end();
  }
});

test("a member edits the note after sync; one audit row records it without the note's text (CR1-R15.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event } = await setup(pool);
    const client = poolClient(pool);
    const store = createPgCaptureStore(client);
    const synced = await syncCapture(store, ws, member, { clientCaptureId: "note-edit-01", eventId: event, tag: "cold", agreement: "not_asked", note: "first", capturedAt: at(1), image: PNG() }, NOW);
    assert.ok(synced.ok);
    const id = synced.ok ? synced.id : "";
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const secret = "Call Ravi on +91 99999 01234 about 40 desks";
    assert.equal(await updateCaptureNote(client, ctx, id, member, secret), "done");
    assert.equal((await loadCaptureForReview(client, ws, id))?.note, secret);
    assert.equal(await updateCaptureNote(client, ctx, id, member, secret), "same", "no change, no audit row");
    assert.equal(await updateCaptureNote(client, ctx, id, member, null), "done");
    assert.equal((await loadCaptureForReview(client, ws, id))?.note, null);

    const audit = await asRole(pool, "ap_app", ws, (q) => q("SELECT actor, action, entity, entity_id, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.note_edit' ORDER BY created_at, id", [ws]));
    assert.equal(audit.rows.length, 2);
    assert.deepEqual(audit.rows.map((r) => [r.actor, r.entity, r.entity_id]), [[member, "capture", id], [member, "capture", id]]);
    assert.deepEqual(audit.rows[0].before, { had_note: true });
    assert.deepEqual(audit.rows[0].after, { has_note: true, characters: secret.length });
    assert.deepEqual(audit.rows[1].after, { has_note: false, characters: 0 });
    const text = JSON.stringify(audit.rows);
    for (const piece of ["Ravi", "99999", "desks", "first"]) assert.ok(!text.includes(piece), `the audit row holds no part of the note (${piece})`);

    // A capture of another workspace is not found, and nothing is written there.
    const stranger = await newWorkspace(pool, "note-other");
    assert.equal(await updateCaptureNote(client, { workspaceId: stranger, clockOffsetDays: 0 }, id, member, "x"), "gone");
  } finally {
    await pool.end();
  }
});

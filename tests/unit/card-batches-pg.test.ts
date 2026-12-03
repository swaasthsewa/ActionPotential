// Card batches against a real Postgres (CR-02 W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.1, AC-R4.2a, AC-R4.8; migration 0044).
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app, such as a superuser).
// Covers: forced RLS on card_batches (another workspace sees and changes nothing, and cannot point a batch at this
// workspace's event); ap_app cannot delete a batch or change its count, and a confirmed batch cannot change; a capture joins
// only a confirmed batch of its own event and never past its count; the store's flow (create with the estimate, nothing read
// before the confirm, one card per index and a repeat is harmless, a few unplaced cards take the next places, HEIC refused
// with Expo Mode's words, card_given only when ticked, the capture job enqueued per card, audit rows); a college fair is
// refused; the demo copy's sample batch (12 Simulated photos at the confirm, refused outside a live demo copy); the demo
// purge removes a copy's batches. Synthetic data only. DATA LEFT BEHIND: append-only tables keep workspaces. Use a
// disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { cardPhoto } from "../../src/platform/simulators/card-photo.ts";
import { batchEstimate, estimateBasis } from "../../src/modules/cards/batch.ts";
import { addBatchCards, confirmCardBatch, createCardBatch, listCardBatches, loadCardBatch, startSampleCardBatch } from "../../src/modules/cards/batch-pg.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

const count = async (admin: Pool, sql: string, params: unknown[]): Promise<number> => Number((await admin.query(sql, params)).rows[0]?.n ?? 0);
const png = (): Uint8Array => new Uint8Array(cardPhoto(0).buffer);
const heic = (): Uint8Array => new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31]);
const SANDBOX = estimateBasis({ tokens: { inputTokens: 4000, outputTokens: 0 }, rates: { inputPer1kInr: 0.25, outputPer1kInr: 0 }, mode: "sandbox", day: "2026-12-03" });
const LIVE = estimateBasis({ tokens: { inputTokens: 4000, outputTokens: 0 }, rates: { inputPer1kInr: 0.25, outputPer1kInr: 0 }, mode: "live", day: "2026-12-03" });

async function withPools(fn: (s: ReturnType<typeof trustServices>, admin: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    await fn(trustServices(app), admin);
  } finally {
    await app.end();
    await admin.end();
  }
}

async function addEvent(s: ReturnType<typeof trustServices>, w: Workspace, kind = "trade_show"): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version) VALUES ($1::uuid, $2::uuid, 'Batch test expo', $3, 'v1')", [id, w.ws, kind]));
  return id;
}

async function newBatch(s: ReturnType<typeof trustServices>, w: Workspace, eventId: string, cards: number, basis = SANDBOX): Promise<string> {
  const r = await createCardBatch(s.client, w.ctx, w.staff, { eventId, estimate: batchEstimate(cards, basis) });
  assert.ok(r.ok, JSON.stringify(r));
  return r.ok ? r.id : "";
}

test("RLS and guards: another workspace sees nothing; ap_app cannot delete or re-count a batch; captures join only a confirmed batch, within its count", { skip }, async () => {
  await withPools(async (s, admin) => {
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const ev = await addEvent(s, a);
    const id = await newBatch(s, a, ev, 2);

    assert.equal(await loadCardBatch(s.client, b.ws, ev, id), null);
    assert.deepEqual(await listCardBatches(s.client, b.ws, ev), []);
    assert.equal(await confirmCardBatch(s.client, b.ctx, b.staff, ev, id, true), "not_found");
    assert.deepEqual(await addBatchCards(s.client, b.ctx, b.staff, ev, id, [{ index: 0, image: png() }]), { ok: false, code: "not_found" });
    assert.deepEqual(await asRole(admin, "ap_app", b.ws, async (q) => (await q("SELECT id FROM card_batches WHERE id = $1::uuid", [id])).rows), []);
    // B cannot hang a batch on A's event, nor make one with A's member.
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, (q) => q("INSERT INTO card_batches (workspace_id, event_id, count, estimate_micros, simulated, created_by, created_at) VALUES ($1::uuid, $2::uuid, 1, 0, true, $3::uuid, now())", [b.ws, ev, b.staff])),
      hasCode("23503"),
    );
    const evB = await addEvent(s, b);
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, (q) => q("INSERT INTO card_batches (workspace_id, event_id, count, estimate_micros, simulated, created_by, created_at) VALUES ($1::uuid, $2::uuid, 1, 0, true, $3::uuid, now())", [b.ws, evB, a.staff])),
      hasCode("23503"),
    );
    // No DELETE, no change of count or event; a simulated batch carries a zero estimate; at most 200 cards.
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("DELETE FROM card_batches WHERE id = $1::uuid", [id])), hasCode("42501"));
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE card_batches SET count = 200 WHERE id = $1::uuid", [id])), hasCode("42501"));
    await assert.rejects(
      asRole(admin, "ap_app", a.ws, (q) => q("INSERT INTO card_batches (workspace_id, event_id, count, estimate_micros, simulated, created_by, created_at) VALUES ($1::uuid, $2::uuid, 1, 5, true, $3::uuid, now())", [a.ws, ev, a.staff])),
      hasCode("23514"),
    );
    await assert.rejects(
      asRole(admin, "ap_app", a.ws, (q) => q("INSERT INTO card_batches (workspace_id, event_id, count, estimate_micros, simulated, created_by, created_at) VALUES ($1::uuid, $2::uuid, 201, 0, true, $3::uuid, now())", [a.ws, ev, a.staff])),
      hasCode("23514"),
    );
    // card_given can only be said by a confirm.
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE card_batches SET card_given = true WHERE id = $1::uuid", [id])), hasCode("23514"));
    const meta = (await admin.query("SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'card_batches'")).rows[0];
    assert.deepEqual(meta, { on: true, forced: true });

    // A capture cannot join the batch before it is confirmed (directly, past the store).
    const insertCap = (q: (sql: string, p?: unknown[]) => Promise<unknown>, batchId: string, cid: string) =>
      q(
        "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, batch_id) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'warm', 'not_asked', $5::uuid)",
        [a.ws, ev, cid, a.staff, batchId],
      );
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => insertCap(q, id, `direct-${randomUUID().slice(0, 8)}`)), hasCode("23503"));
    assert.deepEqual(await addBatchCards(s.client, a.ctx, a.staff, ev, id, [{ index: 0, image: png() }]), { ok: false, code: "not_confirmed" });
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM captures WHERE batch_id = $1::uuid", [id]), 0, "nothing is stored, so nothing is read, before the confirm");

    assert.equal(await confirmCardBatch(s.client, a.ctx, a.staff, ev, id, false), "confirmed");
    assert.equal(await confirmCardBatch(s.client, a.ctx, a.staff, ev, id, true), "already");
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE card_batches SET card_given = true WHERE id = $1::uuid", [id])), hasCode("23000"), "a confirmed batch cannot change");
    // Two places, so a third capture is refused even past the store; and a capture's batch cannot change.
    await asRole(admin, "ap_app", a.ws, (q) => insertCap(q, id, `direct-${randomUUID().slice(0, 8)}`));
    await asRole(admin, "ap_app", a.ws, (q) => insertCap(q, id, `direct-${randomUUID().slice(0, 8)}`));
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => insertCap(q, id, `direct-${randomUUID().slice(0, 8)}`)), hasCode("23514"));
    const other = await newBatch(s, a, ev, 1);
    await confirmCardBatch(s.client, a.ctx, a.staff, ev, other, false);
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE captures SET batch_id = $2::uuid WHERE batch_id = $1::uuid", [id, other])), hasCode("23000"));
    // A batch of another event cannot take this event's capture.
    const ev2 = await addEvent(s, a);
    await assert.rejects(
      asRole(admin, "ap_app", a.ws, (q) =>
        q("INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, batch_id) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'warm', 'not_asked', $5::uuid)", [
          a.ws,
          ev2,
          `direct-${randomUUID().slice(0, 8)}`,
          a.staff,
          other,
        ]),
      ),
      hasCode("23503"),
    );
  });
});

test("CR2-R22.1, CR2-R22.2: the estimate is stored, each photo becomes a capture of the batch with its job, a repeat stores nothing, HEIC is refused", { skip }, async () => {
  await withPools(async (s, admin) => {
    const w = await newTrustWorkspace(s.client);
    const ev = await addEvent(s, w);
    const id = await newBatch(s, w, ev, 4, LIVE);
    const loaded = await loadCardBatch(s.client, w.ws, ev, id);
    assert.deepEqual(
      { count: loaded?.batch.count, micros: loaded?.batch.estimateMicros, simulated: loaded?.batch.simulated, confirmed: loaded?.batch.confirmedAt, uploaded: loaded?.batch.uploaded, name: loaded?.batch.eventName },
      { count: 4, micros: 4_000_000, simulated: false, confirmed: null, uploaded: 0, name: "Batch test expo" },
    );
    assert.equal(await confirmCardBatch(s.client, w.ctx, w.staff, ev, id, false), "confirmed");

    const first = await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: 0, image: png() }]);
    assert.deepEqual(first, { ok: true, added: 1, repeated: 0, uploaded: 1, count: 4, refused: null });
    const again = await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: 0, image: png() }]);
    assert.deepEqual(again, { ok: true, added: 0, repeated: 1, uploaded: 1, count: 4, refused: null }, "the same place again is the same card (AC-P7)");
    // The no-script form: photos without a place take the next free ones; a HEIC one is refused with Expo Mode's words.
    const form = await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: null, image: png() }, { index: null, image: heic() }]);
    assert.deepEqual(form, { ok: true, added: 1, repeated: 0, uploaded: 2, count: 4, refused: "heic" });
    assert.deepEqual(await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: 4, image: png() }]), { ok: false, code: "index" });
    assert.deepEqual(await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: null, image: png() }, { index: null, image: png() }, { index: null, image: png() }]), { ok: false, code: "full" });

    const rows = (await admin.query("SELECT id, tag, agreement, status, client_capture_id, image IS NOT NULL AS has_image, captured_by FROM captures WHERE batch_id = $1::uuid ORDER BY client_capture_id", [id])).rows;
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.deepEqual({ tag: r.tag, agreement: r.agreement, status: r.status, has_image: r.has_image, by: r.captured_by }, { tag: "warm", agreement: "not_asked", status: "synced", has_image: true, by: w.staff });
      assert.equal(await count(admin, "SELECT count(*)::int AS n FROM jobs WHERE workspace_id = $1::uuid AND queue = 'capture_process' AND payload->>'captureId' = $2", [w.ws, String(r.id)]), 1, "the existing capture job reads each card");
    }
    assert.deepEqual(rows.map((r) => String(r.client_capture_id).split("-").pop()), ["0", "1"]);
    const view = await loadCardBatch(s.client, w.ws, ev, id);
    assert.deepEqual(view?.cards.map((c) => c.index), [0, 1]);
    assert.equal(view?.batch.uploaded, 2);

    const audit = (await admin.query("SELECT action, after FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2 ORDER BY created_at, id", [w.ws, id])).rows;
    assert.deepEqual(audit.map((r) => r.action), ["card_batch.create", "card_batch.confirm"]);
    assert.deepEqual(audit[0]?.after, { event: ev, count: 4, estimate_micros: 4_000_000, simulated: false, source: "upload" });
    assert.deepEqual(audit[1]?.after, { confirmed: true, count: 4, card_given: false });
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.sync' AND after->>'batch' = $2", [w.ws, id]), 2);
  });
});

test("AC-R4.8: card_given only when the member ticks it; a college fair and another workspace's event are refused", { skip }, async () => {
  await withPools(async (s, admin) => {
    const w = await newTrustWorkspace(s.client);
    const ev = await addEvent(s, w);
    const id = await newBatch(s, w, ev, 1);
    await confirmCardBatch(s.client, w.ctx, w.owner, ev, id, true);
    await addBatchCards(s.client, w.ctx, w.owner, ev, id, [{ index: 0, image: png() }]);
    assert.equal((await admin.query("SELECT agreement FROM captures WHERE batch_id = $1::uuid", [id])).rows[0]?.agreement, "card_given");
    assert.equal((await loadCardBatch(s.client, w.ws, ev, id))?.batch.cardGiven, true);

    const fair = await addEvent(s, w, "college_fair");
    assert.deepEqual(await createCardBatch(s.client, w.ctx, w.staff, { eventId: fair, estimate: batchEstimate(3, SANDBOX) }), { ok: false, code: "college_fair" });
    const other = await newTrustWorkspace(s.client);
    assert.deepEqual(await createCardBatch(s.client, other.ctx, other.staff, { eventId: ev, estimate: batchEstimate(3, SANDBOX) }), { ok: false, code: "not_found" });
    assert.deepEqual(await createCardBatch(s.client, w.ctx, w.staff, { eventId: ev, estimate: batchEstimate(3, SANDBOX), source: "sample" }), { ok: false, code: "not_demo" });
  });
});

test("CR2-R22.2: the sample batch in a demo copy gets 12 Simulated photos at the confirm, not before; refused outside a demo copy", { skip }, async () => {
  await withPools(async (s, admin) => {
    const plain = await newTrustWorkspace(s.client);
    await addEvent(s, plain);
    assert.deepEqual(await startSampleCardBatch(s.client, plain.ctx, plain.owner, SANDBOX), { ok: false, code: "not_demo" });
    const demo = await newTrustWorkspace(s.client, { demo: true });
    assert.deepEqual(await startSampleCardBatch(s.client, demo.ctx, demo.owner, SANDBOX), { ok: false, code: "no_event" });
    const ev = await addEvent(s, demo);
    const r = await startSampleCardBatch(s.client, demo.ctx, demo.owner, SANDBOX);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.location, `/events/${ev}/cards/${r.batchId}`);
    const before = await loadCardBatch(s.client, demo.ws, ev, r.batchId);
    assert.deepEqual({ count: before?.batch.count, source: before?.batch.source, micros: before?.batch.estimateMicros, simulated: before?.batch.simulated, cards: before?.cards.length }, { count: 12, source: "sample", micros: 0, simulated: true, cards: 0 });
    // An upload cannot add to a sample batch.
    assert.deepEqual(await addBatchCards(s.client, demo.ctx, demo.owner, ev, r.batchId, [{ index: 0, image: png() }]), { ok: false, code: "not_confirmed" });
    assert.equal(await confirmCardBatch(s.client, demo.ctx, demo.owner, ev, r.batchId, false), "confirmed");
    assert.deepEqual(await addBatchCards(s.client, demo.ctx, demo.owner, ev, r.batchId, [{ index: 0, image: png() }]), { ok: false, code: "full" });
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM captures WHERE batch_id = $1::uuid AND image IS NOT NULL AND image_type = 'png' AND agreement = 'not_asked'", [r.batchId]), 12);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM jobs WHERE workspace_id = $1::uuid AND queue = 'capture_process'", [demo.ws]), 12);
  });
});

test("the demo purge deletes an expired copy's batches and their captures", { skip }, async () => {
  await withPools(async (s, admin) => {
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    const ev = await addEvent(s, w);
    const id = await newBatch(s, w, ev, 2);
    await confirmCardBatch(s.client, w.ctx, w.staff, ev, id, false);
    await addBatchCards(s.client, w.ctx, w.staff, ev, id, [{ index: 0, image: png() }]);
    const counts = (await asRole(admin, "ap_app", w.ws, async (q) => (await q("SELECT purge_demo_workspace($1::uuid) AS c", [w.ws])).rows[0]?.c)) as Record<string, number>;
    assert.equal(counts.card_batches, 1);
    assert.equal(counts.captures, 1);
    assert.equal(counts.workspaces, 1);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM card_batches WHERE workspace_id = $1::uuid", [w.ws]), 0);
  });
});

// Postgres test for the seven-day purge of unconfirmed card photos (CR-01 task 26.2): CR1-R34.4, OD-H = A, AC-R27.7.
// On the workspace Clock (an offset of 3 days here), an unconfirmed photo taken 8 days ago is deleted and one taken 6 days ago
// is kept; the reading, its regions and the fields stay; one audit row names the batch; other workspaces are not touched.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { now } from "../../src/platform/clock/index.ts";
import { CARD_PHOTO_PURGE_ACTOR, CARD_PHOTO_PURGE_QUEUE, cardPhotoPurgeHandler } from "../../src/modules/capture/photo-purge.ts";
import { loadCaptureForReview } from "../../src/modules/capture/pg-store.ts";
import { captureReviewPage } from "../../src/views/card-review.ts";
import { asRole, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const DAY = 86_400_000;
const OFFSET_DAYS = 3;

async function workspace(pool: Pool): Promise<{ ws: string; event: string }> {
  const ws = randomUUID();
  const made = await asRole(pool, "ap_app", ws, async (q) => {
    await q("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'purge-test', 'k1')", [ws]);
    const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Expo', 'expo') RETURNING id", [ws])).rows[0].id as string;
    return { ws, event };
  });
  // Only the demo action, on a live demo copy, or a superuser may set a clock offset (migration 0045): the fixture is the superuser.
  await asRole(pool, "postgres", null, (q) => q("UPDATE workspaces SET clock_offset_days = $2 WHERE id = $1::uuid", [ws, OFFSET_DAYS]));
  return made;
}

/** A read card with its photo, taken `daysAgo` days before the workspace's now; optionally already confirmed. */
async function capture(pool: Pool, ws: string, event: string, daysAgo: number, at: Date, reviewed = false): Promise<string> {
  const card = { cardId: "c", name: { value: "Kavya Reddy", confidence: 0.9, regionId: "r1", box: { x: 0.1, y: 0.1, width: 0.8, height: 0.1 } }, title: null, organisation: null, phones: [], emails: [], website: null, address: null, other: [] };
  return asRole(pool, "ap_app", ws, async (q) =>
    (await q(
      "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, status, fields, card, image, image_type, reviewed_at) " +
        "VALUES ($1::uuid, $2::uuid, $3, $4::timestamptz, 'warm', 'not_asked', 'done', $5::jsonb, $6::jsonb, $7, 'png', $8::timestamptz) RETURNING id",
      [ws, event, `purge-${randomUUID().slice(0, 12)}`, new Date(at.getTime() - daysAgo * DAY).toISOString(), JSON.stringify({ name: "Kavya Reddy" }), JSON.stringify(card), reviewed ? null : randomBytes(32), reviewed ? at.toISOString() : null],
    )).rows[0].id as string,
  );
}

test("an 8-day-old unconfirmed photo is purged and a 6-day-old one is kept, on the workspace Clock (CR1-R34.4)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const tx = createPgTx(pool as unknown as PgPool);
    const { ws, event } = await workspace(pool);
    const at = now({ clockOffsetDays: OFFSET_DAYS });
    const old = await capture(pool, ws, event, 8, at);
    const recent = await capture(pool, ws, event, 6, at);
    const confirmed = await capture(pool, ws, event, 20, at, true);
    // Another workspace's old photo is outside this job's scope.
    const other = await workspace(pool);
    const foreign = await capture(pool, other.ws, other.event, 30, at);

    const job = { id: randomUUID(), workspaceId: ws, queue: CARD_PHOTO_PURGE_QUEUE, payload: {}, idempotencyKey: "daily:test", attempts: 1, leaseToken: randomUUID() };
    await withWorkspace(tx.client, ws, (t) => cardPhotoPurgeHandler()(job, t));

    const photos = async (w: string): Promise<Row[]> =>
      asRole(pool, "ap_app", w, async (q) => (await q("SELECT id, image IS NOT NULL AS has_image, card IS NOT NULL AS has_card, fields ->> 'name' AS name FROM captures WHERE workspace_id = $1::uuid", [w])).rows);
    const byId = new Map((await photos(ws)).map((r) => [String(r.id), r]));
    assert.equal(byId.get(old)!.has_image, false, "the 8-day-old photo is deleted");
    assert.equal(byId.get(old)!.has_card, true, "its reading and regions are kept");
    assert.equal(byId.get(old)!.name, "Kavya Reddy", "its fields are kept");
    assert.equal(byId.get(recent)!.has_image, true, "the 6-day-old photo is kept");
    assert.equal(byId.get(confirmed)!.has_image, false);
    assert.equal((await photos(other.ws)).find((r) => String(r.id) === foreign)!.has_image, true, "other workspaces are untouched");

    const audit = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT actor, action, entity_id, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.photo_purge'", [ws])).rows);
    assert.equal(audit.length, 1, "one audit row per batch");
    assert.equal(audit[0]!.actor, CARD_PHOTO_PURGE_ACTOR);
    const after = (typeof audit[0]!.after === "string" ? JSON.parse(audit[0]!.after) : audit[0]!.after) as { photos_deleted: number; captures: string[] };
    assert.equal(after.photos_deleted, 1);
    assert.deepEqual(after.captures, [old]);
    assert.ok(!JSON.stringify(audit).includes("Kavya"));

    // A second run finds nothing more and writes no row.
    await withWorkspace(tx.client, ws, (t) => cardPhotoPurgeHandler()(job, t));
    const again = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.photo_purge'", [ws])).rows);
    assert.equal(again[0]!.n, 1);

    // Two more days on the Clock and the other photo goes too.
    const later = () => new Date(Date.now() + 2 * DAY + 60_000);
    await withWorkspace(tx.client, ws, (t) => cardPhotoPurgeHandler({ system: later })(job, t));
    assert.equal((await photos(ws)).find((r) => String(r.id) === recent)!.has_image, false);

    // The purged card is still reviewed, on the drawn card (CR1-R34.1).
    const row = await loadCaptureForReview(tx.client, ws, old);
    assert.ok(row);
    const page = captureReviewPage({ ok: true, capture: row });
    assert.equal(page.state, "ready");
    if (page.state === "ready") assert.equal(page.imageSrc, null);
  } finally {
    await pool.end();
  }
});

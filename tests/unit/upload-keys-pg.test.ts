// Postgres test for migration 0048 and the S3 path of captures (CR-02 W3-L3; CR2-R37.1): a capture holds an S3 key of its own
// workspace instead of bytes, never both; the 0033 rules hold for keys too; dropping a photo or recording (confirm, purge, the
// voice job) or deleting the capture clears the key and enqueues one storage_delete job in the same transaction, only for the
// caller's own workspace; the sync stores keys and the Worker reads the photo through DirectUploads.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgCaptureStore, readCaptureImage } from "../../src/modules/capture/pg-store.ts";
import { syncCapture } from "../../src/modules/capture/index.ts";
import { deleteVoiceAudio } from "../../src/modules/capture/voice-pg-store.ts";
import { rawKey } from "../../src/platform/storage/raw-keys.ts";
import { createDirectUploads } from "../../src/platform/storage/direct-upload.ts";
import { createS3Storage } from "../../src/platform/storage/s3.ts";
import { STORAGE_DELETE_QUEUE } from "../../src/platform/storage/delete-job.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { fakeS3 } from "./s3-fake.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, ...Array.from({ length: 90 }, (_, i) => i)]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]);
const id = () => randomUUID().toLowerCase();

async function workspace(pool: Pool): Promise<{ ws: string; event: string; member: string }> {
  const ws = id();
  return asRole(pool, "ap_app", ws, async (q) => {
    await q("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'upload-keys', 'k1')", [ws]);
    const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Expo', 'expo') RETURNING id", [ws])).rows[0].id as string;
    const member = (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws])).rows[0].id as string;
    return { ws, event, member };
  });
}

const deletions = (pool: Pool, ws: string) =>
  asRole(pool, "ap_app", ws, async (q) => (await q("SELECT payload ->> 'key' AS key FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 ORDER BY created_at", [ws, STORAGE_DELETE_QUEUE])).rows.map((r) => String(r.key)));

const insertKeyed = (pool: Pool, ws: string, event: string, imageKey: string | null, extra: Record<string, unknown> = {}) =>
  asRole(pool, "ap_app", ws, async (q) =>
    (await q(
      "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, status, image_key, image_bytes, image_type, audio_key, audio_bytes, audio_type, voice_status, image, source) " +
        "VALUES ($1::uuid, $2::uuid, $3, now(), 'warm', 'not_asked', 'synced', $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id",
      [ws, event, `keys-${id().slice(0, 12)}`, imageKey, imageKey ? 1234 : null, imageKey ? "jpeg" : (extra.imageType ?? null), extra.audioKey ?? null, extra.audioKey ? 99 : null, extra.audioKey ? "webm" : null, extra.audioKey ? "waiting" : null, extra.image ?? null, extra.source ?? "card_photo"],
    )).rows[0].id as string,
  );

test("0048: a capture holds its own workspace's S3 key or bytes, never both, and the 0033 rules cover keys", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await workspace(pool);
    const b = await workspace(pool);
    await insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "card_photo", id()));
    const refused = async (f: () => Promise<unknown>, code = "23514") => assert.ok(await f().then(() => false, hasCode(code)), "refused");
    // Another workspace's key, a key of the wrong purpose, a key that is not a raw key, bytes and a key together.
    await refused(() => insertKeyed(pool, a.ws, a.event, rawKey(b.ws, "card_photo", id())));
    await refused(() => insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "voice_note", id())));
    await refused(() => insertKeyed(pool, a.ws, a.event, `${a.ws}/card_photo/${id()}`));
    await refused(() => insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "card_photo", id()), { image: Buffer.from(JPEG) }));
    // A badge capture has no photo either way; a recording key is typed and waiting like a recording.
    await refused(() => insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "card_photo", id()), { source: "badge_qr" }));
    await insertKeyed(pool, a.ws, a.event, null, { imageType: null, audioKey: rawKey(a.ws, "voice_note", id()), source: "badge_qr" });
  } finally {
    await pool.end();
  }
});

test("0048: dropping a photo or recording, or deleting the capture, enqueues one storage_delete in the same transaction", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await workspace(pool);
    const photo = rawKey(a.ws, "card_photo", id());
    const voice = rawKey(a.ws, "voice_note", id());
    const cap = await insertKeyed(pool, a.ws, a.event, photo, { audioKey: voice });
    assert.deepEqual(await deletions(pool, a.ws), []);
    // The card confirm and the purge set image = NULL, image_type = NULL: the key goes and one job is queued for it.
    await asRole(pool, "ap_app", a.ws, (q) => q("UPDATE captures SET image = NULL, image_type = NULL WHERE id = $1::uuid", [cap]));
    const row = await asRole(pool, "ap_app", a.ws, async (q) => (await q("SELECT image_key, image_bytes, audio_key FROM captures WHERE id = $1::uuid", [cap])).rows[0]);
    assert.deepEqual([row.image_key, row.image_bytes, row.audio_key], [null, null, voice]);
    assert.deepEqual(await deletions(pool, a.ws), [photo]);
    // The voice job drops the recording the same way (deleteVoiceAudio), and a repeat queues nothing new.
    const tx = createPgTx(pool as unknown as PgPool);
    await deleteVoiceAudio(tx.client, a.ws, cap);
    await deleteVoiceAudio(tx.client, a.ws, cap);
    assert.deepEqual(await deletions(pool, a.ws), [photo, voice]);
    // A rolled-back drop queues nothing.
    const other = rawKey(a.ws, "card_photo", id());
    const cap2 = await insertKeyed(pool, a.ws, a.event, other);
    await assert.rejects(withWorkspace(tx.client, a.ws, async (t) => {
      await t.query("UPDATE captures SET image_type = NULL WHERE id = $1::uuid", [cap2]);
      throw new Error("rolled back");
    }));
    assert.deepEqual(await deletions(pool, a.ws), [photo, voice]);
    // Deleting a capture: erase_person's role (ap_eraser) may not insert jobs, so its objects are left to the bucket's raw/
    // rule; a caller that may insert jobs, in the workspace's own context, queues the keys.
    const admin = await openPool();
    try {
      const cap3 = await insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "card_photo", id()));
      await asRole(admin, "ap_eraser", a.ws, (q) => q("DELETE FROM captures WHERE id = $1::uuid", [cap3]));
      assert.deepEqual(await deletions(pool, a.ws), [photo, voice]);
      await asRole(admin, "postgres", null, (q) => q("DELETE FROM captures WHERE id = $1::uuid", [cap2]));
      assert.deepEqual(await deletions(pool, a.ws), [photo, voice], "another (or no) workspace context queues nothing");
      const cap4 = await insertKeyed(pool, a.ws, a.event, rawKey(a.ws, "card_photo", id()));
      const key4 = await asRole(pool, "ap_app", a.ws, async (q) => (await q("SELECT image_key FROM captures WHERE id = $1::uuid", [cap4])).rows[0].image_key as string);
      await asRole(admin, "postgres", a.ws, (q) => q("DELETE FROM captures WHERE id = $1::uuid", [cap4]));
      assert.deepEqual(await deletions(pool, a.ws), [photo, voice, key4]);
    } finally {
      await admin.end();
    }
  } finally {
    await pool.end();
  }
});

test("the S3 sync stores keys, the image route streams from S3, and a confirm queues the object's deletion", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await workspace(pool);
    const tx = createPgTx(pool as unknown as PgPool);
    const s3 = fakeS3({ host: "ap-test.s3.ap-south-1.amazonaws.com", region: "ap-south-1", secrets: { [["AKIA", "PGTEST000000001"].join("")]: "pg-test-secret" }, now: () => new Date() });
    const uploads = createDirectUploads(createS3Storage({ bucket: "ap-test", region: "ap-south-1", credentials: { accessKeyId: ["AKIA", "PGTEST000000001"].join(""), secretAccessKey: "pg-test-secret" }, fetch: s3.fetch }));
    const t = await uploads.ticket(a.ws, { purpose: "card_photo", maxBytes: 10 * 1024 * 1024, contentTypes: ["image/jpeg"] }, { contentType: "image/jpeg", sizeBytes: JPEG.length });
    assert.ok(t.ok);
    if (!t.ok) return;
    assert.equal((await s3.browserPut(t.ticket.url, t.ticket.headers, JPEG)).status, 200);
    const got = await uploads.received(a.ws, { purpose: "card_photo", maxBytes: 10 * 1024 * 1024, contentTypes: ["image/jpeg"] }, t.ticket.key);
    assert.ok(got.ok);
    if (!got.ok) return;
    const r = await syncCapture(createPgCaptureStore(tx.client), a.ws, a.member, {
      clientCaptureId: `s3-${id().slice(0, 12)}`, eventId: a.event, tag: "hot", agreement: "not_asked", note: "", capturedAt: new Date().toISOString(), image: null,
      imageRef: { key: got.key, sizeBytes: got.sizeBytes, firstBytes: got.firstBytes },
    }, new Date().toISOString());
    assert.ok(r.ok, JSON.stringify(r));
    if (!r.ok) return;
    const row = await asRole(pool, "ap_app", a.ws, async (q) => (await q("SELECT image, image_key, image_bytes, image_type FROM captures WHERE id = $1::uuid", [r.id])).rows[0]);
    assert.deepEqual([row.image, row.image_key, row.image_bytes, row.image_type], [null, t.ticket.key, JPEG.length, "jpeg"]);
    const img = await readCaptureImage(tx.client, a.ws, r.id, uploads);
    assert.ok(img && !(img.bytes instanceof Uint8Array));
    assert.deepEqual([...new Uint8Array(await new Response(img!.bytes as ReadableStream<Uint8Array>).arrayBuffer())], [...JPEG]);
    assert.equal(await readCaptureImage(tx.client, a.ws, r.id, null), null, "without S3 a key cannot be read");
    // The card confirm drops the photo: the key goes and the object's deletion is queued; the Worker job then deletes it.
    await asRole(pool, "ap_app", a.ws, (q) => q("UPDATE captures SET image = NULL, image_type = NULL, reviewed_at = now() WHERE id = $1::uuid", [r.id]));
    assert.deepEqual(await deletions(pool, a.ws), [t.ticket.key]);
  } finally {
    await pool.end();
  }
});

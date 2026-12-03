// CR-02 W1-E5 on Postgres: nameless cards and blurry minors go to review. CR2-R12.5, CR2-P5, CR1-R50.9.
// A blurry card keeps its photo for review instead of finishing with no person; naming it on the review deletes the photo and
// the capture job makes the person with a receipt per channel; a minor's nameless capture keeps no contact field, only the
// photo until reviewed, and then the name-only person; removing a card keeps nothing. The ledger rows are only added.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). DATA LEFT BEHIND: use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { captureHandlers, createPgCaptureStore, reviewNamelessCapture } from "../../src/modules/capture/pg-store.ts";
import { CAPTURE_QUEUE } from "../../src/modules/capture/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, trustServices } from "./trust-pg-fixtures.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const blurry: CardReader = { read: async () => ({ ok: true, regions: [], simulated: true, unreadable: true }) };
const noGateway = { run: async () => Promise.reject(new Error("no AI call for a blurry card")) } as unknown as Gateway;

const rows = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

async function event(client: TxClient, ws: string, kind: string): Promise<string> {
  const id = randomUUID();
  await withWorkspace(client, ws, (tx) => tx.query("INSERT INTO events (id, workspace_id, name, kind, venue, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'Review Expo', $3, 'Pune', 'n1-r', 'Notice')", [id, ws, kind]));
  return id;
}

const job = (ws: string, captureId: string, key = `${CAPTURE_QUEUE}:${captureId}`) => ({ id: randomUUID(), workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId, clockOffsetDays: 0 }, idempotencyKey: key, attempts: 1, leaseToken: randomUUID() });

test("CR2-R12.5: a blurry adult card is kept for review; naming it deletes the photo and makes the person with a receipt per channel", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const expo = await event(s.client, w.ws, "trade_show");
    const made = await createPgCaptureStore(s.client).upsert(w.ws, w.staff, {
      clientCaptureId: randomUUID().replace(/-/g, ""), eventId: expo, tag: "hot", agreement: "staff_verbal", note: null, capturedAt: systemNow().toISOString(), startedAt: null, savedAt: null,
      image: PNG, imageType: "png", source: "card_photo", badge: null, audio: null, audioType: null, adult: null, guardianContact: null,
    });
    assert.ok("id" in made);
    if (!("id" in made)) return;
    const handle = captureHandlers({ client: s.client, gateway: noGateway, masterKey: MASTER, reader: blurry, appBaseUrl: "https://app.example" })[CAPTURE_QUEUE];
    await callHandler(handle, job(w.ws, made.id), s.client);
    const [kept] = await rows(s.client, w.ws, "SELECT status, person_id, image IS NOT NULL AS has_photo, reviewed_at, fields->>'review' AS review FROM captures WHERE id = $1::uuid", [made.id]);
    assert.deepEqual(kept, { status: "unreadable", person_id: null, has_photo: true, reviewed_at: null, review: "no_name" }, "kept for review, not dropped");

    const ctx = { workspaceId: w.ws, clockOffsetDays: 0 };
    const tag = w.ws.slice(0, 8);
    assert.equal(await reviewNamelessCapture(s.client, ctx, made.id, w.staff, { action: "name", details: { name: "Rohan Mehta", phone: "+91 99999 01811", email: `rohan.${tag}@example.test` } }), "done");
    assert.equal(await reviewNamelessCapture(s.client, ctx, made.id, w.staff, { action: "remove" }), "gone", "reviewed once");
    const [named] = await rows(s.client, w.ws, "SELECT image, card, reviewed_by, fields->>'review' AS review FROM captures WHERE id = $1::uuid", [made.id]);
    assert.deepEqual(named, { image: null, card: null, reviewed_by: w.staff, review: "naming" }, "the photo is deleted on review");
    const queued = await rows(s.client, w.ws, "SELECT idempotency_key FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 ORDER BY idempotency_key", [w.ws, CAPTURE_QUEUE]);
    assert.deepEqual(queued.map((j) => j.idempotency_key), [`${CAPTURE_QUEUE}:${made.id}`, `${CAPTURE_QUEUE}:${made.id}:named`]);

    await callHandler(handle, job(w.ws, made.id, `${CAPTURE_QUEUE}:${made.id}:named`), s.client);
    const [done] = await rows(s.client, w.ws, "SELECT status, person_id, fields FROM captures WHERE id = $1::uuid", [made.id]);
    assert.equal(done?.status, "done");
    const person = String(done?.person_id);
    assert.equal((done?.fields as Row).review, "named");
    assert.ok(!("reviewed" in (done?.fields as Row)));
    assert.deepEqual(await rows(s.client, w.ws, "SELECT display_name FROM people WHERE id = $1::uuid", [person]), [{ display_name: "Rohan Mehta" }]);
    const receipts = await rows(s.client, w.ws, "SELECT channel, method, purpose FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY channel", [w.ws, person]);
    assert.deepEqual(receipts, [
      { channel: "email", method: "staff_verbal", purpose: "event_updates" },
      { channel: "whatsapp", method: "staff_verbal", purpose: "event_updates" },
    ], "one receipt per channel (CR1-R50.9)");
    // A retried job makes no second person.
    await callHandler(handle, job(w.ws, made.id, `${CAPTURE_QUEUE}:${made.id}:named`), s.client);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM people WHERE workspace_id = $1::uuid AND display_name = 'Rohan Mehta'", [w.ws])).length, 1);
    const audit = await rows(s.client, w.ws, "SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.review_name'", [w.ws]);
    assert.deepEqual(audit.map((a) => (a.after as Row).typed_fields), [["name", "phone", "email"]]);
    assert.doesNotMatch(JSON.stringify(audit), /Rohan|99999|example\.test/, "the audit row names the fields, never their values");
  } finally {
    await app.end();
  }
});

test("CR2-P5: a minor's nameless capture keeps no contact field, only the photo until reviewed; then the name-only person", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const fair = await event(s.client, w.ws, "college_fair");
    const store = createPgCaptureStore(s.client);
    const base = { tag: "warm" as const, agreement: "not_asked" as const, note: null, capturedAt: systemNow().toISOString(), startedAt: null, savedAt: null, image: PNG, imageType: "png" as const, source: "card_photo" as const, badge: null, audio: null, audioType: null, adult: false };
    const one = await store.upsert(w.ws, w.staff, { ...base, clientCaptureId: randomUUID().replace(/-/g, ""), eventId: fair, guardianContact: "+919999901812" });
    const two = await store.upsert(w.ws, w.staff, { ...base, clientCaptureId: randomUUID().replace(/-/g, ""), eventId: fair, guardianContact: null });
    assert.ok("id" in one && "id" in two);
    if (!("id" in one) || !("id" in two)) return;
    const handle = captureHandlers({ client: s.client, gateway: noGateway, masterKey: MASTER, reader: blurry, appBaseUrl: "https://app.example" })[CAPTURE_QUEUE];
    for (const c of [one, two]) await callHandler(handle, job(w.ws, c.id), s.client);
    const [kept] = await rows(s.client, w.ws, "SELECT person_id, card, image IS NOT NULL AS has_photo, guardian_contact, fields FROM captures WHERE id = $1::uuid", [one.id]);
    assert.deepEqual([kept?.person_id, kept?.card, kept?.has_photo, kept?.guardian_contact], [null, null, true, "+919999901812"]);
    assert.deepEqual(Object.keys(kept?.fields as object).sort(), ["guardian", "minor", "review"], "no contact field for a minor");

    const ctx = { workspaceId: w.ws, clockOffsetDays: 0 };
    // Whatever the form carried, a minor's review keeps the name only.
    assert.equal(await reviewNamelessCapture(s.client, ctx, one.id, w.staff, { action: "name", details: { name: "Ananya Iyer", phone: "+91 99999 01813", email: "ananya@example.test" } }), "done");
    const [waiting] = await rows(s.client, w.ws, "SELECT image, fields FROM captures WHERE id = $1::uuid", [one.id]);
    assert.equal(waiting?.image, null);
    assert.deepEqual((waiting?.fields as Row).reviewed, { name: "Ananya Iyer", phone: null, email: null });
    await callHandler(handle, job(w.ws, one.id, `${CAPTURE_QUEUE}:${one.id}:named`), s.client);
    const [done] = await rows(s.client, w.ws, "SELECT person_id, guardian_contact, image, fields FROM captures WHERE id = $1::uuid", [one.id]);
    const person = String(done?.person_id);
    assert.deepEqual([done?.guardian_contact, done?.image], [null, null]);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT display_name, minor_flag FROM people WHERE id = $1::uuid", [person]), [{ display_name: "Ananya Iyer", minor_flag: true }]);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM identities WHERE person_id = $1::uuid", [person]), [], "no contact of the minor");
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM consent_receipts WHERE person_id = $1::uuid", [person]), []);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM guardian_requests WHERE person_id = $1::uuid", [person])).length, 1);
    assert.doesNotMatch(JSON.stringify(await rows(s.client, w.ws, "SELECT fields FROM captures WHERE id = $1::uuid", [one.id])), /01813|ananya@/);

    // Removing a card keeps nothing: no photo, no guardian contact, no person.
    assert.equal(await reviewNamelessCapture(s.client, ctx, two.id, w.staff, { action: "remove" }), "done");
    const [gone] = await rows(s.client, w.ws, "SELECT image, guardian_contact, person_id, fields->>'review' AS review FROM captures WHERE id = $1::uuid", [two.id]);
    assert.deepEqual(gone, { image: null, guardian_contact: null, person_id: null, review: "discarded" });
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM jobs WHERE workspace_id = $1::uuid AND idempotency_key = $2", [w.ws, `${CAPTURE_QUEUE}:${two.id}:named`])).length, 0);
  } finally {
    await app.end();
  }
});

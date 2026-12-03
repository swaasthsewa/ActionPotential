// CR-02 W3-E11 (CR2-R43.1) on Postgres: a two-sided card photo. The sync stores fields.sides, the capture job reads both sides
// in one go and merges them into one card (the Hindi name as written, its Latin form, phones from both sides), every outcome
// keeps fields.sides, the person is made with the name as written, and the confirmed card keeps the name and its Latin form
// while the photo is deleted. A one-sided capture's row is as before. SKIPPED unless AP_TEST_DATABASE_URL is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { captureHandlers, confirmCardReview, createPgCaptureStore, finishCapture, loadCaptureForReview } from "../../src/modules/capture/pg-store.ts";
import { CAPTURE_QUEUE, validateSync } from "../../src/modules/capture/index.ts";
import type { CardRegion } from "../../src/modules/cards/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";
import { captureReviewPage, parseCardCorrections } from "../../src/views/card-review.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, trustServices } from "./trust-pg-fixtures.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const fixture = JSON.parse(readFileSync("prompts/card_extract/fixtures/two-sided-card.json", "utf8")) as { sources: { id: string; text: string }[]; output: unknown };
/** r1 to r3 on the front (upper half of the photo), r4 to r7 on the back (lower half). */
const regions: CardRegion[] = fixture.sources.map((s, i) => ({ id: s.id, text: s.text, box: { x: 0.1, y: i < 3 ? 0.05 + i * 0.12 : 0.55 + (i - 3) * 0.1, width: 0.8, height: 0.08 } }));
const reader: CardReader = { read: async () => ({ ok: true, regions, simulated: false, unreadable: false }) };

const rows = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

async function event(client: TxClient, ws: string): Promise<string> {
  const id = randomUUID();
  await withWorkspace(client, ws, (tx) => tx.query("INSERT INTO events (id, workspace_id, name, kind, venue, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'Two Sides Expo', 'trade_show', 'Delhi', 'n1-s', 'Notice')", [id, ws]));
  return id;
}

async function sync(client: TxClient, ws: string, staff: string, eventId: string, sides: string | undefined): Promise<string> {
  const v = validateSync(
    { clientCaptureId: randomUUID().replace(/-/g, ""), eventId, tag: "warm", agreement: "not_asked", note: "", capturedAt: new Date(systemNow().getTime() - 1000).toISOString(), image: PNG, ...(sides ? { sides } : {}) },
    systemNow().toISOString(),
  );
  assert.ok(v.ok);
  if (!v.ok) throw new Error("refused");
  const r = await createPgCaptureStore(client).upsert(ws, staff, v.capture);
  if (!("id" in r)) throw new Error("not stored");
  return r.id;
}

const job = (ws: string, captureId: string) => ({ id: randomUUID(), workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId, clockOffsetDays: 0 }, idempotencyKey: `${CAPTURE_QUEUE}:${captureId}`, attempts: 1, leaseToken: randomUUID() });

test("CR2-R43.1: a two-sided card becomes one capture with both sides merged; the name is kept as written with its Latin form, and confirming keeps both", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const ev = await event(s.client, w.ws);
    const id = await sync(s.client, w.ws, w.staff, ev, "2");
    const [synced] = await rows(s.client, w.ws, "SELECT fields, image IS NOT NULL AS has_photo FROM captures WHERE id = $1::uuid", [id]);
    assert.deepEqual(synced, { fields: { sides: 2 }, has_photo: true }, "the sync records that the photo holds both sides");
    const audit = await rows(s.client, w.ws, "SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.sync' AND entity_id = $2", [w.ws, id]);
    assert.equal((audit[0]?.after as Row).sides, 2);

    const gateway = createGateway({
      text: new SimulatorText({ card_extract: fixture.output }),
      purposes: { card_extract: await loadPurpose("prompts", "card_extract") },
      budget: { reserve: async () => true, adjust: async () => undefined },
      dailyTokenBudget: 1_000_000,
      record: async () => {},
      clockMs: () => 0,
    });
    const handle = captureHandlers({ client: s.client, gateway, masterKey: MASTER, reader, appBaseUrl: "https://app.example" })[CAPTURE_QUEUE];
    await callHandler(handle, job(w.ws, id), s.client);

    const [read] = await rows(s.client, w.ws, "SELECT status, fields, card, person_id, image IS NOT NULL AS has_photo FROM captures WHERE id = $1::uuid", [id]);
    assert.equal(read?.status, "done");
    const fields = read?.fields as Row;
    assert.deepEqual([fields.sides, fields.name, fields.nameLatin, fields.title, fields.email, fields.phone], [2, "रवि कुमार", "Ravi Kumar", "Sales Manager", "ravi@sharda.example.com", "+91 99999 01107"]);
    const card = read?.card as Row;
    assert.equal(card.sides, 2);
    assert.deepEqual((card.setAside as Row[]).map((a) => [a.name, a.value]), [["title", "बिक्री प्रमुख"]]);
    assert.equal(read?.has_photo, true, "the photo with both sides is kept for the review");
    const [person] = await rows(s.client, w.ws, "SELECT display_name FROM people WHERE id = $1::uuid", [read?.person_id]);
    assert.equal(person?.display_name, "रवि कुमार", "the person's name is the one written on the card");

    // The review shows both sides; confirming keeps the name as written and its Latin form, and deletes the photo.
    const loaded = await loadCaptureForReview(s.client, w.ws, id);
    assert.ok(loaded?.card);
    if (!loaded?.card) return;
    const view = captureReviewPage({ ok: true, capture: loaded });
    assert.ok(view.state === "ready" && view.sides === 2 && view.nameLatin === "Ravi Kumar");
    const parsed = parseCardCorrections(loaded.card, () => undefined);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.equal(await confirmCardReview(s.client, w.ctx, id, w.staff, parsed.value.fields, parsed.value.changed), "done");
    const [done] = await rows(s.client, w.ws, "SELECT fields, image, card FROM captures WHERE id = $1::uuid", [id]);
    const after = done?.fields as Row;
    assert.deepEqual([after.name, after.nameLatin, after.sides, done?.image, done?.card], ["रवि कुमार", "Ravi Kumar", 2, null, null]);
  } finally {
    await app.end();
  }
});

test("CR2-R43.1: fields.sides outlives every outcome; a one-sided capture stores none", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const ev = await event(s.client, w.ws);
    const two = await sync(s.client, w.ws, w.staff, ev, "2");
    const one = await sync(s.client, w.ws, w.staff, ev, undefined);
    for (const id of [two, one]) {
      await withWorkspace(s.client, w.ws, (tx) => finishCapture(tx, w.ws, id, { status: "failed", fields: { reason: "The card could not be read (provider)." }, personId: null, simulated: false }));
    }
    const got = await rows(s.client, w.ws, "SELECT id, fields, image FROM captures WHERE id = ANY($1::uuid[])", [[two, one]]);
    const byId = new Map(got.map((r) => [String(r.id), r]));
    assert.deepEqual(byId.get(two)?.fields, { reason: "The card could not be read (provider).", sides: 2 });
    assert.deepEqual(byId.get(one)?.fields, { reason: "The card could not be read (provider)." });
    assert.equal(byId.get(two)?.image, null, "a failed card's photo is still dropped");
  } finally {
    await app.end();
  }
});

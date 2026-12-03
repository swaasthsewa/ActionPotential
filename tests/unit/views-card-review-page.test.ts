// Card review page, its Confirm action and the photo retention change (task 21.1). AC-R4.4, AC-R4.5, AC-R34.13, AC-R29.5a, AC-R33.9.
// Pure view logic plus the capture store's SQL against a recording fake client (no database).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CARD_REVIEW_ERRORS,
  captureReviewPage,
  cardReviewErrorMessage,
  parseCardCorrections,
  regionRect,
  type CaptureReviewInput,
} from "../../src/views/card-review.ts";
import type { CardField, ExtractedCard } from "../../src/modules/cards/index.ts";
import { confirmCardReview, finishCapture, loadCaptureForReview, readCaptureImage } from "../../src/modules/capture/pg-store.ts";
import { processCapture, type ProcessDeps } from "../../src/modules/capture/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const CAP = "55555555-5555-4555-8555-555555555555";
const EVENT = "66666666-6666-4666-8666-666666666666";
const f = (value: string, confidence: number, n: number): CardField => ({ value, confidence, regionId: `r${n}`, box: { x: 0.1, y: n * 0.2, width: 0.5, height: 0.15 } });
const CARD: ExtractedCard = {
  cardId: CAP,
  name: f("Priya Nair", 0.97, 0),
  title: null,
  organisation: f("Lakshmi Schools", 0.92, 1),
  phones: [f("+91 99999 01234", 0.95, 2), f("+91 99999 05678", 0.4, 3)],
  emails: [f("Priya@Lakshmi.example.com", 0.93, 4)],
  website: null,
  address: null,
  other: [],
};
const input = (over: Partial<CaptureReviewInput> = {}): CaptureReviewInput => ({
  id: CAP, eventId: EVENT, eventName: "Expo", status: "done", fields: {}, card: CARD, hasImage: true, simulated: true, reviewedAt: null, ...over,
});

test("region boxes become SVG numbers on a 0..1000 viewBox, clamped to the photo", () => {
  assert.deepEqual(regionRect({ x: 0.1, y: 0.25, width: 0.5, height: 0.2 }), { x: 100, y: 250, width: 500, height: 200 });
  assert.deepEqual(regionRect({ x: 0.8, y: -1, width: 0.5, height: 2 }), { x: 800, y: 0, width: 200, height: 1000 });
  assert.deepEqual(regionRect({ x: Number.NaN, y: 0, width: Number.POSITIVE_INFINITY, height: 0.1 }), { x: 0, y: 0, width: 0, height: 100 });
});

test("a read card with its photo is ready for review, with the image served by the members-only route (AC-R4.5)", () => {
  const v = captureReviewPage({ ok: true, capture: input() });
  assert.equal(v.state, "ready");
  if (v.state !== "ready") return;
  assert.equal(v.imageSrc, `/api/captures/${CAP}/image`);
  assert.equal(v.backHref, `/events/${EVENT}`);
  assert.equal(v.simulated, true);
  assert.match(v.sentence, /deleted when you confirm/);
});

test("waiting, unreadable, non-card, failed, photo-less and confirmed cards each get their own sentence (AC-R4.4)", () => {
  assert.equal(captureReviewPage({ ok: true, capture: input({ status: "synced", card: null, hasImage: true }) }).state, "waiting");
  const unreadable = captureReviewPage({ ok: true, capture: input({ status: "unreadable", card: null, hasImage: false }) });
  assert.equal(unreadable.state, "problem");
  assert.match(unreadable.sentence, /could not read this card/);
  assert.match(captureReviewPage({ ok: true, capture: input({ status: "not_a_card", card: null }) }).sentence, /does not look like a business card/);
  assert.match(captureReviewPage({ ok: true, capture: input({ status: "failed", card: null }) }).sentence, /could not process/);
  assert.match(captureReviewPage({ ok: true, capture: input({ card: null, hasImage: false }) }).sentence, /no photo to check against/);
  // CR1-R34.1, CR1-R34.4: once the seven-day purge took the photo, the reading is still reviewed, on the drawn card.
  const purged = captureReviewPage({ ok: true, capture: input({ hasImage: false }) });
  assert.equal(purged.state, "ready");
  if (purged.state === "ready") assert.equal(purged.imageSrc, null);
  assert.match(purged.sentence, /deleted after 7 days/);
  const done = captureReviewPage({ ok: true, capture: input({ reviewedAt: "2026-12-01T10:00:00.000Z", card: null, hasImage: false, fields: { name: "Priya Nair", phone: "+91 99999 01234", followUp: "x", title: null } }) });
  assert.equal(done.state, "confirmed");
  if (done.state === "confirmed") assert.deepEqual(done.lines, [{ label: "Name", value: "Priya Nair" }, { label: "Phone number", value: "+91 99999 01234" }]);
  const err = captureReviewPage({ ok: false });
  assert.equal(err.state, "error");
  assert.equal(err.backHref, null);
});

test("errors come from a fixed table", () => {
  assert.equal(cardReviewErrorMessage("reviewed"), CARD_REVIEW_ERRORS.reviewed);
  assert.equal(cardReviewErrorMessage("constructor"), null);
  assert.equal(cardReviewErrorMessage(undefined), null);
});

test("corrections: a missing input keeps the read value, an edit or a cleared box is saved and named, emails are lowercased", () => {
  const form: Record<string, string> = { "name:0": "  Priya   Nair ", "organisation:0": "Lakshmi Public School", "phone:1": "", "email:0": "PRIYA@lakshmi.example.com" };
  const r = parseCardCorrections(CARD, (k) => form[k]);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.value.fields, {
    name: "Priya Nair",
    // CR2-R43.1: a name in Latin letters needs no Latin form.
    nameLatin: null,
    title: null,
    organisation: "Lakshmi Public School",
    phone: "+91 99999 01234",
    email: "priya@lakshmi.example.com",
    website: null,
    address: null,
    phones: ["+91 99999 01234"],
    emails: ["priya@lakshmi.example.com"],
  });
  assert.deepEqual(r.value.changed, ["organisation:0", "phone:1"]);
  assert.deepEqual(parseCardCorrections(CARD, () => "x".repeat(301)), { ok: false, code: "tooLong" });
  const untouched = parseCardCorrections(CARD, () => undefined);
  assert.ok(untouched.ok && untouched.value.changed.length === 0);
});

// ---------- capture store SQL ----------

type Call = { sql: string; params: unknown[] };
function fake(reply: (sql: string) => unknown = () => undefined) {
  const log: Call[] = [];
  const client = { query: async (sql: string, params: unknown[] = []) => (log.push({ sql, params }), reply(sql) ?? { rows: [], rowCount: 0 }) };
  return { client, log };
}
const body = (log: Call[]) => log.filter((c) => !/^(BEGIN|COMMIT|ROLLBACK)$/.test(c.sql) && !c.sql.includes("set_config"));

test("finish keeps the photo and stores the regions for a read card, and drops the photo for any other outcome", async () => {
  const a = fake();
  await finishCapture(a.client, WS, CAP, { status: "done", fields: { name: "Priya Nair" }, personId: null, simulated: true, card: CARD });
  const kept = a.log[0]!;
  assert.match(kept.sql, /card = \$7::jsonb/);
  assert.match(kept.sql, /image = CASE WHEN \$7::jsonb IS NULL AND NOT \$8::boolean THEN NULL ELSE image END/);
  assert.deepEqual(JSON.parse(String(kept.params[6])), CARD);
  assert.equal(kept.params[7], false);
  for (const status of ["unreadable", "not_a_card", "failed"] as const) {
    const b = fake();
    await finishCapture(b.client, WS, CAP, { status, fields: {}, personId: null, simulated: false, card: CARD });
    assert.equal(b.log[0]!.params[6], null, `${status} keeps no card, so the photo is dropped`);
  }
  const c = fake();
  await finishCapture(c.client, WS, CAP, { status: "done", fields: {}, personId: null, simulated: false });
  assert.equal(c.log[0]!.params[6], null);
  // CR2-R12.5: a capture with no readable name keeps its photo (and a minor's guardian contact) for its review.
  const d = fake();
  await finishCapture(d.client, WS, CAP, { status: "unreadable", fields: { review: "no_name" }, personId: null, simulated: false, card: null, keepPhoto: true });
  assert.deepEqual([d.log[0]!.params[6], d.log[0]!.params[7]], [null, true]);
  assert.match(d.log[0]!.sql, /guardian_contact = CASE WHEN \$8::boolean THEN guardian_contact ELSE NULL END/);
});

test("processCapture hands the extracted card, with its regions, to finish", async () => {
  const finished: Parameters<ProcessDeps["finish"]>[2][] = [];
  const deps: ProcessDeps = {
    gateway: {
      run: async () => ({ fields: [{ name: "name", value: "Priya Nair", confidence: 0.9, region: "r0" }] }) as never,
    },
    load: async () => ({ id: CAP, workspaceId: WS, agreement: "not_asked", capturedBy: null, capturedAt: "2026-12-01T10:00:00.000Z", image: new Uint8Array([1]), status: "synced", noticeVersion: "v1", eventName: "Expo" }),
    readCard: async () => ({ ok: true, simulated: true, unreadable: false, regions: [{ id: "r0", text: "Priya Nair", box: { x: 0, y: 0, width: 1, height: 0.2 } }] }) as never,
    ensurePerson: async () => "p1",
    recordBasis: async () => {},
    finish: async (_ws, _id, r) => void finished.push(r),
  };
  const out = await processCapture(deps, WS, CAP, { workspaceId: WS, clockOffsetDays: 0 });
  if (out !== "done") return assert.fail(`capture ended as ${out}; the card fixture no longer matches extractCard`);
  assert.equal(finished[0]!.card?.name?.value, "Priya Nair");
  assert.equal(finished[0]!.card?.name?.regionId, "r0");
});

test("the review read never selects the photo bytes; the image read does, only while the photo is kept", async () => {
  const a = fake((sql) => (sql.includes("FROM captures c") ? { rows: [{ id: CAP, event_id: EVENT, event_name: "Expo", status: "done", fields: "{}", card: JSON.stringify(CARD), has_image: true, simulated: false, reviewed_at: null }] } : undefined));
  const row = await loadCaptureForReview(a.client, WS, CAP);
  assert.deepEqual(row?.card, CARD);
  assert.equal(row?.hasImage, true);
  assert.doesNotMatch(body(a.log)[0]!.sql, /c\.image,|c\.image FROM/);
  const b = fake((sql) => (sql.startsWith("SELECT image") ? { rows: [{ image: Buffer.from([0xff, 0xd8, 0xff]), image_type: "jpeg" }] } : undefined));
  const img = await readCaptureImage(b.client, WS, CAP);
  assert.equal(img?.type, "jpeg");
  assert.match(body(b.log)[0]!.sql, /image IS NOT NULL/);
  assert.equal(await readCaptureImage(fake().client, WS, CAP), null);
});

test("confirm saves the corrections, drops the photo and the regions, and audits only the changed field names", async () => {
  const { client, log } = fake((sql) => (sql.startsWith("SELECT status, reviewed_at") ? { rows: [{ status: "done", reviewed_at: null }] } : undefined));
  const fields = { name: "Priya Nair", phone: "+91 99999 01234" };
  assert.equal(await confirmCardReview(client, { workspaceId: WS, clockOffsetDays: 0 }, CAP, MEMBER, fields, ["phone:1"]), "done");
  const upd = body(log).find((c) => c.sql.startsWith("UPDATE captures"))!;
  assert.match(upd.sql, /fields = fields \|\| \$3::jsonb, image = NULL, image_type = NULL, card = NULL, reviewed_at = \$4::timestamptz, reviewed_by = \$5::uuid/);
  assert.deepEqual(JSON.parse(String(upd.params[2])), fields);
  assert.equal(upd.params[4], MEMBER);
  const audit = body(log).find((c) => c.sql.startsWith("INSERT INTO audit_log"))!;
  assert.equal(audit.params[3], "capture.review_confirm");
  assert.deepEqual(JSON.parse(String(audit.params[7])), { reviewed: true, changed_fields: ["phone:1"], image_dropped: true });
  assert.ok(!JSON.stringify(audit.params).includes("Priya"));
  assert.deepEqual(log.map((c) => c.sql).filter((s) => s === "COMMIT" || s === "ROLLBACK"), ["COMMIT"]);
});

test("confirm refuses a card already confirmed or not read, and changes nothing", async () => {
  const done = fake((sql) => (sql.startsWith("SELECT status") ? { rows: [{ status: "done", reviewed_at: "2026-12-01T10:00:00Z" }] } : undefined));
  assert.equal(await confirmCardReview(done.client, { workspaceId: WS, clockOffsetDays: 0 }, CAP, MEMBER, {}, []), "reviewed");
  const unread = fake((sql) => (sql.startsWith("SELECT status") ? { rows: [{ status: "unreadable", reviewed_at: null }] } : undefined));
  assert.equal(await confirmCardReview(unread.client, { workspaceId: WS, clockOffsetDays: 0 }, CAP, MEMBER, {}, []), "gone");
  assert.equal(await confirmCardReview(fake().client, { workspaceId: WS, clockOffsetDays: 0 }, CAP, MEMBER, {}, []), "gone");
  for (const l of [done.log, unread.log]) assert.ok(!l.some((c) => /^(UPDATE|INSERT)/.test(c.sql)));
});

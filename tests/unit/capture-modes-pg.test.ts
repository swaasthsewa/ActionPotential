// Capture modes on Postgres (CR-01 tasks 50.2 and 50.3; original tasks 47 and 48; migration 0033). CR1-R44.2, AC-R3.3c,
// AC-R3.6, AC-R28.6b, AC-R38.8, CR1-R3.3. A badge capture becomes a person with the organisation and identities and no AI call;
// a voice capture's transcript becomes its note (Simulated) and no recording remains, also when the job fails; the table's
// rules refuse a minor's recording and a badge photo; and RLS keeps one workspace's captures from another.
// CR-02 W1-E4 (CR2-R12.4): inside the job's own transaction, a try that breaks the database keeps the recording for the retry,
// and only the final attempt deletes it (with an audit row).
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). DATA LEFT BEHIND: use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { SimulatorSpeech, simulatedTranscript, simulateVoiceNote } from "../../src/platform/simulators/speech.ts";
import { CAPTURE_QUEUE, validateSync, type NewCapture } from "../../src/modules/capture/index.ts";
import { captureHandlers, createPgCaptureStore, listCaptures, loadCaptureForReview, updateCaptureNote, VOICE_QUEUE } from "../../src/modules/capture/pg-store.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { deleteVoiceAudio, voiceHandlers } from "../../src/modules/capture/voice-pg-store.ts";
import { DEFAULT_MAX_ATTEMPTS, callHandler } from "../../src/platform/jobs/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import type { AiSpeechPort } from "../../src/platform/ports/index.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const rows = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

async function setup(pool: Pool, kind = "trade_show") {
  const ws = await newWorkspace(pool, "capture-modes");
  const { member, event } = await asRole(pool, "ap_app", ws, async (q) => ({
    member: (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws])).rows[0].id as string,
    event: (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Badge Expo', $2) RETURNING id", [ws, kind])).rows[0].id as string,
  }));
  return { ws, member, event, client: poolClient(pool) };
}

const job = (ws: string, queue: string, captureId: string) => ({ id: randomUUID(), workspaceId: ws, queue, payload: { captureId, clockOffsetDays: 0 }, idempotencyKey: `${queue}:${captureId}`, attempts: 1, leaseToken: randomUUID() });

/** The sync's own checks, then the store: the route's path without HTTP. */
async function sync(client: TxClient, ws: string, member: string, event: string, over: Record<string, unknown>): Promise<string> {
  const v = validateSync({ clientCaptureId: randomUUID().replace(/-/g, ""), eventId: event, tag: "hot", agreement: "not_asked", note: "", capturedAt: new Date(systemNow().getTime() - 1000).toISOString(), image: PNG, ...over }, systemNow().toISOString());
  assert.ok(v.ok, v.ok ? "" : v.message);
  if (!v.ok) throw new Error("refused");
  const r = await createPgCaptureStore(client).upsert(ws, member, v.capture);
  assert.ok("id" in r);
  if (!("id" in r)) throw new Error("not stored");
  return r.id;
}

const noReader: CardReader = {
  read: async () => {
    throw new Error("a badge capture must not reach the Vision port");
  },
};
const noGateway = { run: async () => Promise.reject(new Error("no AI call for a badge")), runTagged: async () => Promise.reject(new Error("no AI call for a badge")) } as unknown as Gateway;

async function voiceGateway(): Promise<Gateway> {
  return createGateway({
    text: new SimulatorText(),
    purposes: { voice_transcribe: await loadPurpose("prompts", "voice_transcribe") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
}

test("a badge capture becomes a person with the organisation and identities, with no photo and no AI call (AC-R3.6)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, client } = await setup(pool);
    const tag = ws.slice(0, 8);
    const vcard = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Kiran Badgeholder\r\nORG:Dhruv Books\r\nTITLE:Buyer\r\nTEL;TYPE=work:+91 99999 01401\r\nEMAIL:Kiran.${tag}@Example.test\r\nEND:VCARD`;
    const id = await sync(client, ws, member, event, { badgeText: vcard });
    const [stored] = await rows(client, ws, "SELECT source, image, image_type, badge, audio, voice_status FROM captures WHERE id = $1::uuid", [id]);
    assert.deepEqual([stored?.source, stored?.image, stored?.image_type, stored?.audio, stored?.voice_status], ["badge_qr", null, null, null, null]);
    assert.equal((stored?.badge as Row).name, "Kiran Badgeholder");
    const jobs = await rows(client, ws, "SELECT queue FROM jobs WHERE workspace_id = $1::uuid ORDER BY queue", [ws]);
    assert.deepEqual(jobs.map((j) => j.queue), [CAPTURE_QUEUE], "no voice job without a recording");

    await callHandler(captureHandlers({ client, gateway: noGateway, masterKey: "test-master-key-for-capture-modes-01", reader: noReader, appBaseUrl: "http://localhost:3000" })[CAPTURE_QUEUE], job(ws, CAPTURE_QUEUE, id), client);

    const [done] = await rows(client, ws, "SELECT status, person_id, badge, card, fields, simulated FROM captures WHERE id = $1::uuid", [id]);
    assert.equal(done?.status, "done");
    assert.equal(done?.simulated, false);
    assert.equal(done?.badge, null, "once read, the badge's details live in card and fields only");
    assert.equal(((done?.card as Row).name as Row).value, "Kiran Badgeholder");
    assert.equal(((done?.card as Row).name as Row).confidence, 1);
    assert.equal((done?.fields as Row).organisation, "Dhruv Books");
    const personId = String(done?.person_id);
    const [person] = await rows(client, ws, "SELECT p.display_name, o.name AS organisation FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid", [ws, personId]);
    assert.deepEqual(person, { display_name: "Kiran Badgeholder", organisation: "Dhruv Books" });
    const ids = await rows(client, ws, "SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind", [ws, personId]);
    assert.deepEqual(ids.map((r) => [r.kind, r.value_normalised]), [["email", `kiran.${tag}@example.test`], ["phone", "+919999901401"]]);

    // The review screen and the event list read it as a badge capture.
    const review = await loadCaptureForReview(client, ws, id);
    assert.deepEqual([review?.source, review?.hasImage, review?.simulated], ["badge_qr", false, false]);
    assert.equal((await listCaptures(client, ws, event)).find((c) => c.id === id)?.source, "badge_qr");

    // Audit rows hold kinds and ids, never the badge's details.
    const audit = await rows(client, ws, "SELECT action, after FROM audit_log WHERE workspace_id = $1::uuid AND action IN ('capture.sync', 'person.create_from_card') ORDER BY action", [ws]);
    assert.deepEqual(audit.map((a) => a.action), ["capture.sync", "person.create_from_card"]);
    assert.equal((audit[0]?.after as Row).source, "badge_qr");
    assert.doesNotMatch(JSON.stringify(audit), /Badgeholder|Dhruv|example\.test|99999/i);
  } finally {
    await pool.end();
  }
});

test("a voice capture's transcript becomes the note, labelled Simulated, and no recording remains (AC-R3.3c, AC-R28.6b)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, client } = await setup(pool);
    const id = await sync(client, ws, member, event, { audio: new Uint8Array(WEBM), note: "Typed at the booth." });
    const [stored] = await rows(client, ws, "SELECT voice_status, audio_type, octet_length(audio) AS bytes, note, note_simulated FROM captures WHERE id = $1::uuid", [id]);
    assert.deepEqual(stored, { voice_status: "waiting", audio_type: "webm", bytes: WEBM.length, note: "Typed at the booth.", note_simulated: false });
    const jobs = await rows(client, ws, "SELECT queue, idempotency_key FROM jobs WHERE workspace_id = $1::uuid ORDER BY queue", [ws]);
    assert.deepEqual(jobs.map((j) => [j.queue, j.idempotency_key]), [[CAPTURE_QUEUE, `${CAPTURE_QUEUE}:${id}`], [VOICE_QUEUE, `${VOICE_QUEUE}:${id}`]], "the voice job is enqueued with the capture");

    const handle = voiceHandlers({ client, gateway: await voiceGateway(), speech: () => new SimulatorSpeech(), allowSimulator: true })[VOICE_QUEUE];
    await callHandler(handle, job(ws, VOICE_QUEUE, id), client);
    const expected = simulateVoiceNote(`[source transcript]\n${simulatedTranscript(WEBM)}`).text;
    const [after] = await rows(client, ws, "SELECT voice_status, audio, audio_type, note, note_simulated FROM captures WHERE id = $1::uuid", [id]);
    assert.deepEqual(after, { voice_status: "done", audio: null, audio_type: null, note: `Typed at the booth.\n${expected}`, note_simulated: true });
    const listed = (await listCaptures(client, ws, event)).find((c) => c.id === id);
    assert.deepEqual([listed?.voiceStatus, listed?.noteSimulated], ["done", true]);

    // A second run (a retried job) changes nothing.
    await callHandler(handle, job(ws, VOICE_QUEUE, id), client);
    assert.equal((await rows(client, ws, "SELECT note FROM captures WHERE id = $1::uuid", [id]))[0]?.note, `Typed at the booth.\n${expected}`);

    const audit = await rows(client, ws, "SELECT actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.voice_note'", [ws]);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, "system:capture_voice");
    assert.deepEqual([(audit[0]?.after as Row).voice_status, (audit[0]?.after as Row).recording_deleted, (audit[0]?.after as Row).simulated], ["done", true, true]);
    assert.ok(!JSON.stringify(audit).includes(expected.slice(0, 12)), "the note's text stays out of the audit log");

    // A member who rewrites the note owns it: the Simulated label goes.
    assert.equal(await updateCaptureNote(client, { workspaceId: ws, clockOffsetDays: 0 }, id, member, "Rewritten by the member."), "done");
    assert.equal((await rows(client, ws, "SELECT note_simulated FROM captures WHERE id = $1::uuid", [id]))[0]?.note_simulated, false);
  } finally {
    await pool.end();
  }
});

test("a voice note that fails is reported, and its recording is deleted all the same", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, client } = await setup(pool);
    const failing: AiSpeechPort = { kind: "live", model: "test-speech", transcribe: async () => Promise.reject(new Error("speech service down")) };
    const id = await sync(client, ws, member, event, { audio: new Uint8Array(WEBM) });
    await callHandler(voiceHandlers({ client, gateway: await voiceGateway(), speech: () => failing, allowSimulator: false })[VOICE_QUEUE], job(ws, VOICE_QUEUE, id), client);
    assert.deepEqual((await rows(client, ws, "SELECT voice_status, audio, note FROM captures WHERE id = $1::uuid", [id]))[0], { voice_status: "failed", audio: null, note: null });

    // A job that died before it could save: the finally's delete alone ends the wait.
    const stray = await sync(client, ws, member, event, { audio: new Uint8Array(WEBM) });
    await deleteVoiceAudio(client, ws, stray);
    assert.deepEqual((await rows(client, ws, "SELECT voice_status, audio FROM captures WHERE id = $1::uuid", [stray]))[0], { voice_status: "failed", audio: null });
  } finally {
    await pool.end();
  }
});

test("CR2-R12.4: a try that breaks the database keeps the recording for a retry; the final attempt deletes it", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, client } = await setup(pool);
    const id = await sync(client, ws, member, event, { audio: new Uint8Array(WEBM) });
    // A Gateway whose budget store fails: its own transaction aborts, as a failed save would. The job is staged (CR-02 W3-L1),
    // so no transaction of the job is open around the call and nothing the try did is kept.
    const breaking = {
      run: async () => Promise.reject(new Error("unused")),
      runTagged: async () => {
        await withWorkspace(client, ws, (tx) => tx.query("SELECT 1 / 0"));
        return { output: { text: "never", language: "en" }, simulated: false, purpose: "voice_transcribe", model: null };
      },
    } as unknown as Gateway;
    const handle = voiceHandlers({ client, gateway: breaking, speech: () => new SimulatorSpeech(), allowSimulator: true })[VOICE_QUEUE];
    // As runJob runs a staged handler: no transaction around it; each store call is a short transaction of its own.
    const runAs = (attempts: number) => callHandler(handle, { ...job(ws, VOICE_QUEUE, id), attempts }, client);
    for (let n = 1; n < DEFAULT_MAX_ATTEMPTS; n += 1) await assert.rejects(runAs(n), hasCode("22012"), `attempt ${n} reaches the Worker`);
    assert.deepEqual((await rows(client, ws, "SELECT voice_status, octet_length(audio) AS bytes FROM captures WHERE id = $1::uuid", [id]))[0], { voice_status: "waiting", bytes: WEBM.length }, "kept for the retry");
    await runAs(DEFAULT_MAX_ATTEMPTS);
    assert.deepEqual((await rows(client, ws, "SELECT voice_status, audio, audio_type FROM captures WHERE id = $1::uuid", [id]))[0], { voice_status: "failed", audio: null, audio_type: null });
    const audit = await rows(client, ws, "SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.voice_note' AND entity_id = $2", [ws, id]);
    assert.deepEqual(audit.map((a) => a.after), [{ voice_status: "failed", attempts: DEFAULT_MAX_ATTEMPTS, recording_deleted: true }]);

    // A working retry saves the note and drops the recording in the same commit.
    const ok = await sync(client, ws, member, event, { audio: new Uint8Array(WEBM) });
    const good = voiceHandlers({ client, gateway: await voiceGateway(), speech: () => new SimulatorSpeech(), allowSimulator: true })[VOICE_QUEUE];
    await callHandler(good, { ...job(ws, VOICE_QUEUE, ok), attempts: 2 }, client);
    assert.deepEqual((await rows(client, ws, "SELECT voice_status, audio FROM captures WHERE id = $1::uuid", [ok]))[0], { voice_status: "done", audio: null });
  } finally {
    await pool.end();
  }
});

test("the table refuses a minor's recording and a badge photo, and the store drops a minor's recording (AC-R38.8)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { ws, member, event, client } = await setup(pool, "college_fair");
    const base: NewCapture = {
      clientCaptureId: randomUUID().replace(/-/g, ""), eventId: event, tag: "warm", agreement: "not_asked", note: null, capturedAt: systemNow().toISOString(), startedAt: null, savedAt: null,
      image: PNG, imageType: "png", source: "card_photo", badge: null, audio: new Uint8Array(WEBM), audioType: "webm", adult: false, guardianContact: null,
    };
    const r = await createPgCaptureStore(client).upsert(ws, member, base);
    assert.ok("id" in r);
    if (!("id" in r)) return;
    assert.deepEqual((await rows(client, ws, "SELECT audio, voice_status FROM captures WHERE id = $1::uuid", [r.id]))[0], { audio: null, voice_status: null });
    assert.deepEqual((await rows(client, ws, "SELECT queue FROM jobs WHERE workspace_id = $1::uuid", [ws])).map((j) => j.queue), [CAPTURE_QUEUE]);

    const insert = (cols: string, vals: string, params: unknown[]) =>
      asRole(pool, "ap_app", ws, (q) => q(`INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, ${cols}) VALUES ($1::uuid, $2::uuid, $3, now(), 'hot', 'not_asked', ${vals})`, [ws, event, randomUUID().replace(/-/g, ""), ...params]));
    await assert.rejects(insert("adult, audio, audio_type, voice_status", "false, $4, 'webm', 'waiting'", [WEBM]), hasCode("23514"), "no recording for a minor");
    await assert.rejects(insert("adult, source, image, image_type", "true, 'badge_qr', $4, 'png'", [PNG]), hasCode("23514"), "a badge capture keeps no photo");
    await assert.rejects(insert("adult, audio, audio_type, voice_status", "true, $4, 'webm', 'done'", [WEBM]), hasCode("23514"), "a recording only while waiting");
    await assert.rejects(insert("adult, audio, voice_status", "true, $4, 'waiting'", [WEBM]), hasCode("23514"), "a recording has its type");
    await assert.rejects(insert("adult, badge", "true, '{\"name\":\"A\"}'::jsonb", []), hasCode("23514"), "a badge only on a badge capture");
  } finally {
    await pool.end();
  }
});

test("RLS: another workspace cannot read, change or delete a capture's recording or badge", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await setup(pool);
    const b = await setup(pool);
    const id = await sync(a.client, a.ws, a.member, a.event, { audio: new Uint8Array(WEBM) });
    assert.deepEqual(await rows(b.client, b.ws, "SELECT id FROM captures WHERE id = $1::uuid", [id]), []);
    assert.deepEqual(await rows(b.client, b.ws, "UPDATE captures SET audio = NULL, voice_status = 'failed' WHERE id = $1::uuid RETURNING id", [id]), []);
    await deleteVoiceAudio(b.client, b.ws, id);
    assert.equal(await loadCaptureForReview(b.client, b.ws, id), null);
    // Workspace B's voice job for A's capture finds nothing and changes nothing.
    await callHandler(voiceHandlers({ client: b.client, gateway: await voiceGateway(), speech: () => new SimulatorSpeech(), allowSimulator: true })[VOICE_QUEUE], job(b.ws, VOICE_QUEUE, id), b.client);
    assert.deepEqual((await rows(a.client, a.ws, "SELECT voice_status, octet_length(audio) AS bytes FROM captures WHERE id = $1::uuid", [id]))[0], { voice_status: "waiting", bytes: WEBM.length });
  } finally {
    await pool.end();
  }
});

// Ledger_Checkpoints and the read-only verify path against a real Postgres (original task 33.1; AC-R12.8, AC-R26.1b, AC-R32.7,
// AC-R37.8, CR1-R40.1, CR1-R39.4, CR1-P8). The hourly job runs through the handler compose() registers, on the job's workspace
// transaction, as the Worker runs it. SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0026 applied, a role that may
// SET ROLE ap_app). DATA LEFT BEHIND: the ledger is append-only, so the workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { compose } from "../../src/composition.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import type { PipelineDeps } from "../../src/modules/extract/pipeline/index.ts";
import { LEDGER_CHECKPOINT_QUEUE, verifyCheckpointSignature } from "../../src/modules/consent/checkpoint/index.ts";
import { loadLatestCheckpoint } from "../../src/modules/consent/checkpoint/pg-store.ts";
import { verifyLedger } from "../../src/modules/consent/verifier/index.ts";
import { consentPageView, verifyPostedCopy } from "../../src/views/consent.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";
import { KEY_ID, MASTER, ledgerState, newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";

const handler = compose({
  config: parseEnv({ NODE_ENV: "development", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgres://u:p@localhost:5432/db", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: MASTER }),
  pipeline: {} as PipelineDeps,
  revival: { store: {} as never, gateway: {} as never },
  demoCleanup: { store: { listExpired: async () => [], delete: async () => {} }, now: () => new Date() },
}).handlers[LEDGER_CHECKPOINT_QUEUE];

const job = (workspaceId: string) => ({ id: randomUUID(), workspaceId, queue: LEDGER_CHECKPOINT_QUEUE, payload: {}, idempotencyKey: "hourly:test", attempts: 1, leaseToken: randomUUID() });

async function withPools(fn: (app: Awaited<ReturnType<typeof openAppPool>>, admin: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    await fn(app, admin);
  } finally {
    await app.end();
    await admin.end();
  }
}

test("the hourly job signs the head once, skips an unmoved head, and the export and stored check carry the checkpoints (AC-R12.8)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const run = () => withWorkspace(s.client, w.ws, (tx) => callHandler(handler, job(w.ws), tx));

    await run();
    assert.equal(await loadLatestCheckpoint(s.client, w.ws), null, "an empty chain gets no checkpoint");

    const p = await seedPerson(s, w, `Cp${randomUUID().slice(0, 8)}`, 201);
    await run();
    const first = await loadLatestCheckpoint(s.client, w.ws);
    const events = await s.consent.allEvents(w.ws);
    assert.ok(first);
    assert.equal(first.seq, events.length);
    assert.equal(first.headHash, events[events.length - 1].hash);
    assert.equal(first.keyId, KEY_ID, "signed with the workspace signing key");
    assert.ok(verifyCheckpointSignature(first, s.keys.publicKey(w.ws, KEY_ID)));

    await run();
    await run();
    assert.equal((await ledgerState(s.client, w.ws)).checkpoints, 1, "idempotent: the head has not moved");

    await s.recorder.recordWithdrawal({ personId: p.id, purpose: "follow_up", actor: `person:${p.id}` }, w.ctx);
    await run();
    const second = await loadLatestCheckpoint(s.client, w.ws);
    assert.ok(second && second.seq === first.seq + 1);

    const exp = await s.exporter.export(w.ctx);
    assert.deepEqual(exp.checkpoints?.map((c) => c.seq), [first.seq, second.seq]);
    assert.ok(exp.publicKeys[KEY_ID]);
    assert.deepEqual(verifyLedger(JSON.parse(JSON.stringify(exp)), { trustedPublicKeys: exp.publicKeys }), { ok: true, keysTrusted: true });
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });

    // Dropping the newest event from the export is now found, at that event.
    const cut = JSON.parse(JSON.stringify(exp));
    cut.events.pop();
    const r = verifyLedger(cut, { trustedPublicKeys: exp.publicKeys });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.firstBreakSeq, second.seq);
    assert.equal(!r.ok && r.kind, "checkpoint_truncated");

    // Checkpoints stay append-only, and one seq is signed once.
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("UPDATE ledger_checkpoints SET seq = 1 WHERE workspace_id = $1::uuid", [w.ws])), hasCode("42501"));
    await assert.rejects(admin.query("DELETE FROM ledger_checkpoints WHERE workspace_id = $1::uuid", [w.ws]), (e: unknown) => hasCode("23000")(e));
    await assert.rejects(
      asRole(admin, "ap_app", w.ws, (q) =>
        q("INSERT INTO ledger_checkpoints (workspace_id, seq, head_hash, at, key_id, signature) VALUES ($1::uuid, $2, '\\x00'::bytea, now(), 'k1', '\\x00'::bytea)", [w.ws, second.seq]),
      ),
      hasCode("23505"),
    );
  });
});

test("the /consent view shows the latest checkpoint with its signature checked against the workspace key", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    await seedPerson(s, w, `View${randomUUID().slice(0, 8)}`, 211);
    const deps = { store: s.consent, keys: s.keys, exporter: s.exporter, signingKeyId: async () => KEY_ID, latestCheckpoint: (ws: string) => s.checkpointStore.latest(ws) };
    assert.equal((await consentPageView("owner", w.ws, deps)).checkpoint, null);
    const cp = await s.checkpoints.writeIfMoved(w.ctx);
    const v = await consentPageView("owner", w.ws, deps);
    assert.equal(v.state, "ready");
    assert.equal(v.checkpoint?.seq, cp?.seq);
    assert.equal(v.checkpoint?.signatureValid, true);
    assert.equal(v.stored?.ok, true);
  });
});

test("checking edited copies never changes the stored ledger: row counts and head hash stay the same (CR1-P8, CR1-R39.4)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const p = await seedPerson(s, w, `P8${randomUUID().slice(0, 8)}`, 221, { receipts: ["self_qr", "card"] });
    await s.checkpoints.writeIfMoved(w.ctx);
    await s.recorder.recordWithdrawal({ personId: p.id, purpose: "event_updates", actor: "person" }, w.ctx);
    await s.checkpoints.writeIfMoved(w.ctx);
    const before = await ledgerState(s.client, w.ws);
    const exp = await s.exporter.export(w.ctx);

    const edits: ((c: typeof exp) => void)[] = [
      () => {},
      (c) => void (c.events[1].kind = "withdrawn"),
      (c) => void c.events.splice(1, 1),
      (c) => void c.events.pop(),
      (c) => void (c.checkpoints![0].headHash = "00".repeat(32)),
      (c) => void (c.receipts.find((r) => r.id === c.events[0].receiptId)!.signature = "11".repeat(64)),
    ];
    const results = [];
    for (const edit of edits) {
      const copy = JSON.parse(JSON.stringify(exp));
      edit(copy);
      const text = JSON.stringify(copy);
      results.push(verifyPostedCopy("owner", w.ws, s.keys, text, Buffer.byteLength(text)));
    }
    assert.deepEqual(results.map((r) => [r.status, r.body.ok, r.body.brokenAt]), [
      [200, true, null],
      [200, false, 2],
      [200, false, 2],
      [200, false, exp.events.length],
      [200, false, exp.checkpoints![0].seq],
      [200, false, 1],
    ]);
    for (const r of results.slice(1)) assert.ok(r.body.reason.length > 0 && !/[<>]/.test(r.body.reason));
    assert.equal(verifyPostedCopy("staff", w.ws, s.keys, JSON.stringify(exp), 10).status, 403);
    assert.equal(verifyPostedCopy("owner", w.ws, s.keys, "{not json", 9).status, 400);
    await s.verifier.verifyStored(w.ctx);
    await consentPageView("owner", w.ws, { store: s.consent, keys: s.keys, exporter: s.exporter, signingKeyId: async () => KEY_ID, latestCheckpoint: (ws) => s.checkpointStore.latest(ws) });
    assert.deepEqual(await ledgerState(s.client, w.ws), before);
  });
});

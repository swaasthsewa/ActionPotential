// CR-02 W3-L8 (CR2-R42.2, AC-R14.3; original task 57): signing key rotation keeps every earlier receipt and checkpoint
// verifiable. Receipts and a checkpoint are signed with k1; the owner rotates; new receipts, a withdrawal of an old receipt and
// a new checkpoint follow under the new key. The exported ledger verifies against the keys of signingKeyIds() (the current id
// and every id a row names), and so does the stored ledger. Trusting only the current key, as a single-key bundle would, fails
// at the first old receipt: the reason the verification bundle must carry the earlier keys (request to Z0 and ZI).
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations to 0045 applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { publicKeysPem, rotateSigningKey, signingKeyIds } from "../../src/platform/keys/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { verifyCheckpointSignature } from "../../src/modules/consent/checkpoint/index.ts";
import { loadLatestCheckpoint } from "../../src/modules/consent/checkpoint/pg-store.ts";
import { verifyLedger } from "../../src/modules/consent/verifier/index.ts";
import { KEY_ID, newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";
import { skip } from "./pg-helpers.ts";

test("CR2-R42.2: after a rotation, receipts and checkpoints signed with the earlier key still verify", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const old = await seedPerson(s, w, `Rot${randomUUID().slice(0, 8)}`, 311, { receipts: ["self_qr", "card"] });
    const firstCheckpoint = await s.checkpoints.writeIfMoved(w.ctx);
    assert.ok(firstCheckpoint && firstCheckpoint.keyId === KEY_ID);

    const rotated = await rotateSigningKey(s.client, w.ws, w.owner);
    assert.ok(rotated.ok);
    const newKey = rotated.keyId;

    // After the rotation the app signs with the new key: a new person's receipt, a withdrawal of an old receipt, a checkpoint.
    const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: s.keys, signingKeyId: newKey }), ledger: s.ledger, store: s.consent });
    const fresh = randomUUID();
    await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Rotation Newcomer')", [fresh, w.ws]));
    const newReceipt = await recorder.recordCardGiven({ personId: fresh, channel: "email", noticeVersion: "v1", personal: { name: "Rotation Newcomer", email: "newcomer@example.com" }, capturedBy: w.staff }, w.ctx);
    assert.equal(newReceipt.keyId, newKey);
    await recorder.recordWithdrawal({ personId: old.id, purpose: "follow_up", actor: `person:${old.id}` }, w.ctx);
    const secondCheckpoint = await s.checkpoints.writeIfMoved(w.ctx);
    assert.ok(secondCheckpoint);
    assert.equal(secondCheckpoint.keyId, newKey, "the checkpoint job signs with the current key");
    const latest = await loadLatestCheckpoint(s.client, w.ws);
    assert.ok(latest && verifyCheckpointSignature(latest, s.keys.publicKey(w.ws, newKey)));

    const ids = await withWorkspace(s.client, w.ws, (tx) => signingKeyIds(tx, w.ws));
    assert.deepEqual(ids, { current: newKey, earlier: [KEY_ID] });
    const trusted = publicKeysPem(s.keys, w.ws, [ids.current, ...ids.earlier]);

    const exp = JSON.parse(JSON.stringify(await s.exporter.export(w.ctx)));
    assert.deepEqual(new Set(exp.receipts.map((r: { keyId: string }) => r.keyId)), new Set([KEY_ID, newKey]));
    assert.deepEqual(new Set(exp.checkpoints.map((c: { keyId: string }) => c.keyId)), new Set([KEY_ID, newKey]));
    assert.deepEqual(verifyLedger(exp, { trustedPublicKeys: trusted }), { ok: true, keysTrusted: true });
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });

    // The old checkpoint still verifies under the key it names.
    assert.ok(verifyCheckpointSignature(firstCheckpoint, s.keys.publicKey(w.ws, KEY_ID)));

    // Only the current key trusted: the first receipt signed with k1 has no trusted key.
    const currentOnly = verifyLedger(exp, { trustedPublicKeys: { [newKey]: trusted[newKey] } });
    assert.equal(currentOnly.ok, false);

    // A second rotation keeps both earlier keys.
    const again = await rotateSigningKey(s.client, w.ws, w.owner);
    assert.ok(again.ok);
    const ids2 = await withWorkspace(s.client, w.ws, (tx) => signingKeyIds(tx, w.ws));
    assert.deepEqual(ids2, { current: again.keyId, earlier: [KEY_ID, newKey] });
    assert.deepEqual(verifyLedger(exp, { trustedPublicKeys: publicKeysPem(s.keys, w.ws, [ids2.current, ...ids2.earlier]) }), { ok: true, keysTrusted: true });
  } finally {
    await app.end();
  }
});

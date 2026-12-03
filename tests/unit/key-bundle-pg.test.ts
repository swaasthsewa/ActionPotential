// CR-02 W2-I2 against a real Postgres: CR2-R29.1, CR2-R29.3, CR2-P6 (part: verifying never writes; the ledger row count and the
// head hash are unchanged after a verify), decision D2. The verification key bundle is read as ap_app inside the workspace's own
// scope (forced RLS), carries the key the ledger signs with and the stored checkpoints newest first, and nothing of another
// workspace. SKIPPED unless AP_TEST_DATABASE_URL is set (every migration applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: the ledger is append-only, so the workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { verificationKeyBundle } from "../../src/modules/consent/ledger/contracts.ts";
import { configureKeyBundle, createKeyBundleReader, encodePublicKey, readKeyBundle } from "../../src/modules/consent/ledger/key-bundle.ts";
import { loadLatestCheckpoint } from "../../src/modules/consent/checkpoint/pg-store.ts";
import { checkWorkspaceExport, verifyFormAction, type VerifyFormRequest } from "../../src/views/verify.ts";
import { openPool, skip, type Pool } from "./pg-helpers.ts";
import { rotateSigningKey } from "../../src/platform/keys/index.ts";
import { checkExportAgainstBundle } from "../../src/modules/consent/verifier/bundle.ts";
import { KEY_ID, ledgerState, newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";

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

const rows = (r: unknown): Record<string, unknown>[] => (r as { rows: Record<string, unknown>[] }).rows;

/** Every row a verify could touch, counted on the admin pool (RLS does not hide rows from it). */
async function footprint(admin: Pool, ws: string) {
  const n = async (t: string) => Number((await admin.query(`SELECT count(*)::int AS n FROM ${t} WHERE workspace_id = $1::uuid`, [ws])).rows[0]?.n);
  return { events: await n("consent_events"), receipts: await n("consent_receipts"), checkpoints: await n("ledger_checkpoints"), audit: await n("audit_log") };
}

const pasted = (text: string): VerifyFormRequest => ({ contentLength: String(Buffer.byteLength(text) + 200), form: async () => ({ file: null, pasted: text }) });

test("the bundle is the workspace's own key and checkpoints, newest first, and nothing of another workspace (CR2-R29.1, CR2-R29.3)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const a = await newTrustWorkspace(s.client, { name: "Bundle A" });
    const b = await newTrustWorkspace(s.client, { name: "Bundle B" });
    await seedPerson(s, a, `BundleA${Date.now()}`, 901);
    await s.checkpoints.writeIfMoved(a.ctx);
    await seedPerson(s, a, `BundleA2${Date.now()}`, 902);
    await s.checkpoints.writeIfMoved(a.ctx);
    await seedPerson(s, b, `BundleB${Date.now()}`, 903);
    await s.checkpoints.writeIfMoved(b.ctx);

    const bundle = await readKeyBundle(s.client, s.keys, a.ws);
    assert.ok(bundle);
    assert.deepEqual(Object.keys(bundle).sort(), ["checkpoints", "earlierKeys", "keyId", "publicKey"]);
    assert.deepEqual(bundle.earlierKeys, [], "no rotation yet, so no earlier key");
    assert.equal(bundle.keyId, KEY_ID);
    assert.equal(bundle.publicKey, encodePublicKey(s.keys.publicKey(a.ws, KEY_ID)));
    assert.deepEqual(bundle.checkpoints.map((c) => c.seq), [4, 2], "newest first");
    const latest = await loadLatestCheckpoint(s.client, a.ws);
    assert.deepEqual(bundle.checkpoints[0], { seq: latest?.seq, headHash: latest?.headHash, signedAt: latest?.at });
    assert.match(bundle.checkpoints[0].signedAt, /^\d{4}-\d{2}-\d{2}T/);

    const other = await readKeyBundle(s.client, s.keys, b.ws);
    assert.ok(other);
    assert.notEqual(other.publicKey, bundle.publicKey, "each workspace has its own derived key");
    assert.deepEqual(other.checkpoints.map((c) => c.seq), [2]);
    const bHeads = new Set(other.checkpoints.map((c) => c.headHash));
    assert.ok(bundle.checkpoints.every((c) => !bHeads.has(c.headHash)), "none of B's checkpoints in A's bundle");

    // Inside A's scope, B's workspace row and checkpoints are invisible, so the reader's queries cannot cross (forced RLS).
    await withWorkspace(s.client, a.ws, async (tx) => {
      assert.equal(rows(await tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [b.ws])).length, 0);
      assert.equal(rows(await tx.query("SELECT seq FROM ledger_checkpoints WHERE workspace_id = $1::uuid", [b.ws])).length, 0);
    });

    // Through the contract, wired as the Web process wires it.
    configureKeyBundle(() => createKeyBundleReader({ client: s.client, keys: s.keys }));
    try {
      assert.deepEqual(await verificationKeyBundle(a.ctx), bundle);
      assert.deepEqual(await verificationKeyBundle(b.ctx), other);
    } finally {
      configureKeyBundle(null);
    }
  });
});

test("CR2-P6 (part): verifying exports writes nothing; the ledger row count and head hash are unchanged", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const a = await newTrustWorkspace(s.client, { name: "Verify A" });
    const b = await newTrustWorkspace(s.client, { name: "Verify B" });
    await seedPerson(s, a, `VerifyA${Date.now()}`, 911);
    await s.checkpoints.writeIfMoved(a.ctx);
    await seedPerson(s, a, `VerifyA2${Date.now()}`, 912);
    await seedPerson(s, b, `VerifyB${Date.now()}`, 913);

    const beforeA = await ledgerState(s.client, a.ws);
    const beforeB = await ledgerState(s.client, b.ws);
    const rowsA = await footprint(admin, a.ws);
    const rowsB = await footprint(admin, b.ws);

    configureKeyBundle(() => createKeyBundleReader({ client: s.client, keys: s.keys }));
    try {
      const exp = await s.exporter.export(a.ctx);
      const text = JSON.stringify(exp);
      const gate = { ok: true as const, session: { workspaceId: a.ws } };
      assert.equal(await verifyFormAction(gate, pasted(text), verificationKeyBundle), "/verify?check=ok&events=4&matched=1#verify-result");

      // A changed line is named, against the stored checkpoint and the derived key.
      const changed = structuredClone(exp);
      changed.events[1].at = "2020-01-01T00:00:00.000Z";
      assert.equal(await verifyFormAction(gate, pasted(JSON.stringify(changed)), verificationKeyBundle), "/verify?check=break&seq=2&reason=hash#verify-result");
      const stripped = structuredClone(exp);
      delete stripped.checkpoints;
      stripped.events.splice(2);
      assert.match(await verifyFormAction(gate, pasted(JSON.stringify(stripped)), verificationKeyBundle), /check=ok&events=2&matched=1#/);

      // B's member checking A's export is refused, and only B's bundle is read.
      const gateB = { ok: true as const, session: { workspaceId: b.ws } };
      assert.equal(await verifyFormAction(gateB, pasted(text), verificationKeyBundle), "/verify?check=other_workspace#verify-result");
      assert.deepEqual(checkWorkspaceExport(b.ws, await verificationKeyBundle(b.ctx), { size: text.length, text }), { code: "other_workspace" });
      // No session: nothing read at all.
      assert.equal(await verifyFormAction({ ok: false, redirect: "/signin" }, pasted(text), verificationKeyBundle), "/signin");
    } finally {
      configureKeyBundle(null);
    }

    assert.deepEqual(await ledgerState(s.client, a.ws), beforeA, "A's ledger count and head hash are unchanged");
    assert.deepEqual(await ledgerState(s.client, b.ws), beforeB, "B's ledger is unchanged");
    assert.deepEqual(await footprint(admin, a.ws), rowsA, "no event, receipt, checkpoint or audit row written for A");
    assert.deepEqual(await footprint(admin, b.ws), rowsB, "nor for B");
    // The stored ledger still verifies after the checks.
    assert.deepEqual(await s.verifier.verifyStored(a.ctx), { ok: true, keysTrusted: true });
  });
});

test("CR2-R42.2 (W3-L8): after a key rotation the bundle carries the earlier key, and an export signed with both keys passes", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Bundle rotated" });
    const p = await seedPerson(s, w, `BundleRot${Date.now()}`, 904);
    await s.checkpoints.writeIfMoved(w.ctx);
    const rotated = await rotateSigningKey(s.client, w.ws, w.owner);
    assert.ok(rotated.ok);
    await s.recorder.recordWithdrawal({ personId: p.id, purpose: "follow_up", actor: `person:${p.id}` }, w.ctx);
    const cp = await s.checkpoints.writeIfMoved(w.ctx);
    assert.equal(cp?.keyId, rotated.keyId, "the new checkpoint is signed with the new key");

    const bundle = await readKeyBundle(s.client, s.keys, w.ws);
    assert.ok(bundle);
    assert.equal(bundle.keyId, rotated.keyId);
    assert.deepEqual(bundle.earlierKeys, [{ keyId: KEY_ID, publicKey: encodePublicKey(s.keys.publicKey(w.ws, KEY_ID)) }]);
    const exp = JSON.parse(JSON.stringify(await s.exporter.export(w.ctx)));
    assert.deepEqual(checkExportAgainstBundle(exp, w.ws, bundle), { ok: true, events: exp.events.length, matched: 2, newer: null });
    const currentOnly = checkExportAgainstBundle(exp, w.ws, { ...bundle, earlierKeys: [] });
    assert.equal(currentOnly.ok, false, "without the earlier key the receipts signed before the rotation have no trusted key");
  });
});


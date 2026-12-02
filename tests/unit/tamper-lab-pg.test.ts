// CR1-P8 against a real Postgres: every Tamper_Lab action on `/consent` leaves the stored ledger exactly as it was (row counts
// and head hash), and the answers are the ones the lab shows (CR-01 task 32.1; CR1-R39.2 to CR1-R39.5, CR1-R40.1, AC-P8).
// The lab's copy comes from consentPageView, as the page renders it, and each edit goes through verifyPostedCopy, the logic of
// POST /api/consent/verify. SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0026 applied, a role that may SET ROLE
// ap_app). DATA LEFT BEHIND: the ledger is append-only, so the workspace stays. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { consentPageView, verifyPostedCopy } from "../../src/views/consent.ts";
import { applyEdits, labTargets, TAMPERED_PURPOSE, type LabEdits } from "../../src/views/tamper-lab.ts";
import { skip } from "./pg-helpers.ts";
import { KEY_ID, ledgerState, newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";

test("the Tamper_Lab never changes the stored ledger, and names the break the server finds (CR1-P8)", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Lab Traders" });
    await seedPerson(s, w, `Lab${randomUUID().slice(0, 8)}`, 201);
    await seedPerson(s, w, `Lbb${randomUUID().slice(0, 8)}`, 202);
    const checkpoint = await s.checkpoints.writeIfMoved(w.ctx);
    assert.equal(checkpoint?.seq, 4);

    const view = await consentPageView("owner", w.ws, {
      store: s.consent,
      exporter: s.exporter,
      keys: s.keys,
      signingKeyId: async () => KEY_ID,
      latestCheckpoint: (ws) => s.checkpointStore.latest(ws),
    });
    assert.equal(view.state, "ready");
    assert.ok(view.lab);
    assert.equal(view.lab.initial.ok, true);
    assert.equal(view.lab.copy.events.length, 4);
    assert.ok(view.lab.copy.receipts.every((r) => r.fields?.purpose), "the lab's copy carries each receipt's signed fields");
    assert.equal(view.checkpoint?.seq, 4);

    const before = await ledgerState(s.client, w.ws);
    const t = labTargets(view.lab.copy);
    const post = (edits: LabEdits) => {
      const text = JSON.stringify(applyEdits(view.lab!.copy, edits, t));
      return verifyPostedCopy("owner", w.ws, s.keys, text, Buffer.byteLength(text));
    };
    const purpose = post({ purpose: TAMPERED_PURPOSE, deleted: false });
    assert.deepEqual([purpose.status, purpose.body.ok, purpose.body.brokenAt], [200, false, 2]);
    assert.match(purpose.body.reason, /^The payload digest changed on seq 2/);
    const deleted = post({ purpose: null, deleted: true });
    assert.deepEqual([deleted.body.ok, deleted.body.brokenAt], [false, 3]);
    assert.equal(deleted.body.reason, "The copy goes from seq 2 to seq 4, so seq 3 was removed. The signed checkpoint at seq 4 covers seq 1 to 4, so the removal stays provable even if the links were rebuilt.");
    const reset = post({ purpose: null, deleted: false });
    assert.deepEqual([reset.body.ok, reset.body.brokenAt], [true, null]);
    // A staff member is refused before anything is read.
    assert.equal(verifyPostedCopy("staff", w.ws, s.keys, "{}", 2).status, 403);

    assert.deepEqual(await ledgerState(s.client, w.ws), before, "row counts and head hash unchanged");
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
  } finally {
    await app.end();
  }
});

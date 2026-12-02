// Property 9: truncation detection via checkpoints (AC-P8b), against a real Postgres. Validates AC-R12.8 (original task 33.2,
// CR1-R40.1). Each iteration builds a stored chain through the basis recorder, writes signed checkpoints at random points, exports
// it, then damages the exported copy in one way. Untouched copies always verify; every damage covered by a checkpoint is reported
// at the right seq:
//   truncate (cut below the latest checkpoint)  -> the first removed seq, kind checkpoint_truncated
//   delete a middle event                       -> the removed seq
//   alter one event, hashes left as they were   -> that seq
//   alter one event and recompute every hash    -> the first seq after the last checkpoint that still matches (the break lies
//                                                  between two checkpoints); not detectable when no checkpoint covers it
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0026 applied). Seeded PRNG (mulberry32); set FAST_CHECK_SEED to replay.
// DATA LEFT BEHIND: one workspace per iteration (the ledger is append-only). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { eventHash } from "../../src/modules/consent/ledger/index.ts";
import { verifyLedger, type LedgerExport } from "../../src/modules/consent/verifier/index.ts";
import type { ConsentPurpose } from "../../src/modules/consent/types.ts";
import { skip } from "./pg-helpers.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { newTrustWorkspace, openAppPool, trustServices } from "./trust-pg-fixtures.ts";

const ITERATIONS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261222) >>> 0;
const PURPOSES: ConsentPurpose[] = ["follow_up", "event_updates", "marketing_email"];

test(`Property 9: a checkpoint reveals any removal or rewrite it covers, at the right seq (${ITERATIONS} iterations, seed ${seed})`, { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const rnd = mulberry32(seed);
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const seen = { truncate: 0, delete: 0, alter: 0, rechain: 0, rechainUncovered: 0 };

    for (let i = 0; i < ITERATIONS; i++) {
      const w = await newTrustWorkspace(s.client, { name: `prop9-${i}` });
      const people = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => randomUUID());
      await withWorkspace(s.client, w.ws, async (tx) => {
        for (const p of people) await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Person')", [p, w.ws]);
      });
      const ops = 3 + Math.floor(rnd() * 10);
      for (let k = 0; k < ops; k++) {
        const p = pick(people);
        const purpose = pick(PURPOSES);
        if (k > 0 && rnd() < 0.3) {
          await s.recorder.recordWithdrawal({ personId: p, purpose, actor: `person:${p}` }, w.ctx).catch(() => undefined);
        } else {
          await s.recorder.recordSelfQr({ personId: p, noticeVersion: "v1", personal: { name: `n${k}` }, ticks: [{ purpose, channel: rnd() < 0.5 ? "email" : "whatsapp" }] }, w.ctx);
        }
        if (rnd() < 0.35) await s.checkpoints.writeIfMoved(w.ctx);
      }
      if (rnd() < 0.5) await s.checkpoints.writeIfMoved(w.ctx);
      if (!(await s.checkpointStore.latest(w.ws))) await s.checkpoints.writeIfMoved(w.ctx);

      const exp: LedgerExport = JSON.parse(JSON.stringify(await s.exporter.export(w.ctx)));
      const keys = { trustedPublicKeys: exp.publicKeys };
      const n = exp.events.length;
      const cps = (exp.checkpoints ?? []).map((c) => c.seq);
      const maxCp = Math.max(...cps);
      assert.ok(cps.length > 0 && maxCp <= n, `iteration ${i}: checkpoints exported`);
      assert.deepEqual(verifyLedger(exp, keys), { ok: true, keysTrusted: true }, `iteration ${i}: untouched copy`);
      assert.deepEqual(verifyLedger(JSON.parse(JSON.stringify(exp))), { ok: true, keysTrusted: false }, `iteration ${i}: untouched copy, own keys`);
      assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true }, `iteration ${i}: stored ledger`);

      const copy: LedgerExport = JSON.parse(JSON.stringify(exp));
      const kind = n >= 2 ? pick(["truncate", "delete", "alter", "rechain"] as const) : pick(["truncate", "alter", "rechain"] as const);
      const r = (() => {
        if (kind === "truncate") {
          const keep = Math.floor(rnd() * maxCp); // keep seq 1..keep, so seq keep+1..n are gone, and keep+1 <= maxCp
          copy.events = copy.events.slice(0, keep);
          const res = verifyLedger(copy, keys);
          assert.ok(!res.ok && res.firstBreakSeq === keep + 1 && res.kind === "checkpoint_truncated", `iteration ${i}: truncate to ${keep}: ${JSON.stringify(res)}`);
          return res;
        }
        if (kind === "delete") {
          const j = Math.floor(rnd() * (n - 1)); // never the last, which is a truncation
          copy.events.splice(j, 1);
          const res = verifyLedger(copy, keys);
          assert.ok(!res.ok && res.firstBreakSeq === j + 1, `iteration ${i}: delete seq ${j + 1}: ${JSON.stringify(res)}`);
          return res;
        }
        const j = Math.floor(rnd() * n);
        const e = copy.events[j];
        const field = pick(["kind", "actor", "at", "payloadDigest", "prevHash"] as const);
        if (field === "kind") e.kind = e.kind === "granted" ? "withdrawn" : "granted";
        else if (field === "actor") e.actor = `${e.actor}-edited`;
        else if (field === "at") e.at = new Date(new Date(e.at).getTime() + 60_000).toISOString();
        else if (field === "payloadDigest") e.payloadDigest = "ab".repeat(32);
        else e.prevHash = "cd".repeat(32);
        if (kind === "alter") {
          const res = verifyLedger(copy, keys);
          assert.ok(!res.ok && res.firstBreakSeq === j + 1, `iteration ${i}: alter ${field} of seq ${j + 1}: ${JSON.stringify(res)}`);
          return res;
        }
        // Rechain: the forger recomputes every hash from the edited event on, so each link checks out again. A digest edit would
        // still fail at the receipt, so the forger keeps the digest.
        if (field === "payloadDigest") e.payloadDigest = exp.events[j].payloadDigest;
        let prev = j === 0 ? exp.events[0].prevHash : copy.events[j - 1].hash;
        for (let k = j; k < n; k++) {
          copy.events[k].prevHash = prev;
          copy.events[k].hash = eventHash(prev, copy.events[k]);
          prev = copy.events[k].hash;
        }
        const res = verifyLedger(copy, keys);
        const changed = copy.events[j].hash !== exp.events[j].hash;
        const covering = cps.filter((c) => c >= j + 1);
        if (!changed || covering.length === 0) {
          // Nothing changed (the edit was undone by the rechain), or no checkpoint covers the edit: the copy is consistent.
          seen.rechainUncovered++;
          assert.deepEqual(res, { ok: true, keysTrusted: true }, `iteration ${i}: rechain of seq ${j + 1} beyond the checkpoints`);
          return res;
        }
        const lastGood = Math.max(0, ...cps.filter((c) => c < j + 1));
        assert.ok(!res.ok && res.kind === "checkpoint_mismatch" && res.firstBreakSeq === lastGood + 1 && res.firstBreakSeq <= j + 1, `iteration ${i}: rechain of seq ${j + 1}: ${JSON.stringify(res)}`);
        return res;
      })();
      if (!r.ok) assert.ok(r.plain.length > 0, "the break is explained in plain words");
      seen[kind]++;
    }
    // Every kind of damage was exercised.
    for (const k of ["truncate", "delete", "alter", "rechain"] as const) assert.ok(seen[k] > 0, `${k} ran`);
  } finally {
    await pool.end();
  }
});

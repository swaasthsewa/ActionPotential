// Property 13: erasure leaves the ledger verifiable (AC-P12, CR1-P7), against a real Postgres. Validates AC-R40.7, AC-R40.4,
// AC-R40.5, AC-R40.6 and AC-R26.3 (original task 35.3, CR1-R42.1). Each iteration builds a workspace with 2 to 4 people, each with
// data in every person table and signed receipts, random withdrawals, random checkpoints and sometimes a merge, then erases one
// person (as the owner, by completing a request, or instantly in a demo copy). Then:
//   * the stored ledger and its export verify, signatures and checkpoints included, and the latest checkpoint signs the new head;
//   * no table holds the erased person's (or a person merged into them) name, email or phone;
//   * every other person's receipts, contact details, name and facts are exactly as before.
// Source items shared with another person are kept by design (tests/unit/erasure-pg.test.ts), so they are not generated here.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0026 applied, a role that may read every table, such as a superuser).
// Seeded PRNG (mulberry32); set FAST_CHECK_SEED to replay. DATA LEFT BEHIND: one workspace per iteration. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { verifyLedger } from "../../src/modules/consent/verifier/index.ts";
import type { ConsentPurpose } from "../../src/modules/consent/types.ts";
import { openPool, skip } from "./pg-helpers.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { newTrustWorkspace, openAppPool, seedPerson, tablesHolding, tenantTables, trustServices, type SeededPerson } from "./trust-pg-fixtures.ts";

const ITERATIONS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261223) >>> 0;
const PURPOSES: ConsentPurpose[] = ["follow_up", "event_updates"];

test(`Property 13: after an erasure the ledger verifies and no personal field of the person remains (${ITERATIONS} iterations, seed ${seed})`, { skip }, async () => {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    const s = trustServices(app);
    const rnd = mulberry32(seed);
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const tables = await tenantTables(admin);
    const paths = { owner: 0, request: 0, demo: 0, merged: 0 };

    for (let i = 0; i < ITERATIONS; i++) {
      const path = pick(["owner", "request", "demo"] as const);
      const w = await newTrustWorkspace(s.client, { demo: path === "demo", name: `prop13-${i}` });
      const people: SeededPerson[] = [];
      const count = 2 + Math.floor(rnd() * 3);
      for (let k = 0; k < count; k++) {
        const receipts = Array.from({ length: 1 + Math.floor(rnd() * 2) }, () => (rnd() < 0.6 ? "self_qr" : "card") as "self_qr" | "card");
        people.push(await seedPerson(s, w, `P13${i}x${k}${randomUUID().slice(0, 6)}`, i * 10 + k, { receipts }));
        if (rnd() < 0.4) await s.checkpoints.writeIfMoved(w.ctx);
      }
      for (let k = 0; k < Math.floor(rnd() * 4); k++) {
        const p = pick(people);
        await s.recorder.recordWithdrawal({ personId: p.id, purpose: pick(PURPOSES), actor: `person:${p.id}` }, w.ctx).catch(() => undefined);
        if (rnd() < 0.4) await s.checkpoints.writeIfMoved(w.ctx);
      }
      const target = pick(people);
      // Sometimes another person was merged into the target: the same human, erased with them.
      const group = new Set([target.id]);
      if (rnd() < 0.25) {
        const merged = pick(people.filter((p) => p.id !== target.id));
        await withWorkspace(s.client, w.ws, (tx) =>
          tx.query("INSERT INTO merges (workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, 'shared_phone', 'applied', $4::jsonb)", [
            w.ws, target.id, merged.id, JSON.stringify({ survivorId: target.name, mergedId: merged.name }),
          ]),
        );
        group.add(merged.id);
        paths.merged++;
      }
      const others = people.filter((p) => !group.has(p.id));
      const before = new Map<string, unknown>();
      for (const o of others) {
        const rows = await admin.query(
          "SELECT p.display_name, p.status, (SELECT array_agg(value_normalised ORDER BY value_normalised) FROM identities WHERE person_id = p.id) AS ids, " +
            "(SELECT count(*)::int FROM facts WHERE person_id = p.id) AS facts, (SELECT count(*)::int FROM interactions WHERE person_id = p.id) AS interactions FROM people p WHERE p.id = $1::uuid",
          [o.id],
        );
        before.set(o.id, { row: rows.rows[0], receipts: await s.consent.receiptsForPerson(w.ws, o.id) });
      }

      if (path === "owner") {
        const r = await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, target.id, w.owner);
        assert.ok(r.ok, `iteration ${i}: ${JSON.stringify(r)}`);
      } else if (path === "request") {
        const req = await s.erasure.requestErasure(w.ctx, target.id, target.receipts[0], `person:${target.id}`);
        assert.ok(req.ok && "request" in req, `iteration ${i}: request`);
        const r = await s.erasure.completeRequest({ ...w.ctx, role: "owner" }, req.request.id, w.owner);
        assert.ok(r.ok && r.completedRequests.length === 1, `iteration ${i}: ${JSON.stringify(r)}`);
      } else {
        const r = await s.erasure.eraseInDemoCopy(w.ctx, target.id, `person:${target.id}`);
        assert.ok(r.ok, `iteration ${i}: ${JSON.stringify(r)}`);
      }
      paths[path]++;

      // The ledger verifies, stored and exported, signatures and checkpoints included; the latest checkpoint signs the new head.
      assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true }, `iteration ${i}: stored`);
      const exp = JSON.parse(JSON.stringify(await s.exporter.export(w.ctx)));
      assert.deepEqual(verifyLedger(exp, { trustedPublicKeys: exp.publicKeys }), { ok: true, keysTrusted: true }, `iteration ${i}: export`);
      const head = exp.events[exp.events.length - 1];
      const latest = exp.checkpoints[exp.checkpoints.length - 1];
      assert.deepEqual([latest.seq, latest.headHash], [head.seq, head.hash], `iteration ${i}: checkpoint after the erasure`);
      assert.equal(head.kind, "erased");

      // Nothing personal of the erased people remains anywhere.
      for (const p of people.filter((x) => group.has(x.id))) {
        for (const needle of [p.name, p.email, p.phone]) {
          assert.deepEqual(await tablesHolding(admin, tables, w.ws, needle), {}, `iteration ${i}: ${needle} remains`);
        }
        for (const r of await s.consent.receiptsForPerson(w.ws, p.id)) assert.equal(r.fieldSalts, null, `iteration ${i}: salts of ${r.id}`);
      }
      // Everyone else is untouched.
      for (const o of others) {
        const rows = await admin.query(
          "SELECT p.display_name, p.status, (SELECT array_agg(value_normalised ORDER BY value_normalised) FROM identities WHERE person_id = p.id) AS ids, " +
            "(SELECT count(*)::int FROM facts WHERE person_id = p.id) AS facts, (SELECT count(*)::int FROM interactions WHERE person_id = p.id) AS interactions FROM people p WHERE p.id = $1::uuid",
          [o.id],
        );
        assert.deepEqual({ row: rows.rows[0], receipts: await s.consent.receiptsForPerson(w.ws, o.id) }, before.get(o.id), `iteration ${i}: ${o.name} untouched`);
      }
    }
    for (const k of ["owner", "request", "demo", "merged"] as const) assert.ok(paths[k] > 0, `${k} ran`);
  } finally {
    await app.end();
    await admin.end();
  }
});

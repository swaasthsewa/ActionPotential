// Property 14 (AC-P13) against a real Postgres, task 14.3. Validates AC-R12.2b, AC-R37.7.
// SKIPPED unless AP_TEST_DATABASE_URL is set (a database with migrations 0001 to 0009 applied, and a role that may insert
// workspaces, members and people and use the ap_app grants). It also needs the `pg` package, which is not installed here.
// DATA LEFT BEHIND: every iteration inserts a workspace, members and people and nothing removes them (the ledger is append-only,
// so the workspace cannot be deleted either). Point AP_TEST_DATABASE_URL at a disposable database, never a shared one.
// The pool sets the session role to ap_app (options -c role=ap_app), so forced RLS applies even when the URL is a superuser's.
// UNVERIFIED: this file has not been seen passing against Postgres yet; the CI `postgres` job is its first run. Task 14.3 stays unticked until it has passed. Seeded PRNG; set FAST_CHECK_SEED to replay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createLedger, eventHash, genesisHash } from "../../src/modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { mulberry32 } from "./consent-fakes.ts";

const URL = process.env.AP_TEST_DATABASE_URL;
const ITERATIONS = 100;
const MAX_PARALLEL = 12;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261203) >>> 0;

type Rows = { rows: Record<string, unknown>[] };

test(`concurrent appends in one workspace form one gap-free hash chain (${ITERATIONS} iterations, seed ${seed})`, { skip: URL ? false : "AP_TEST_DATABASE_URL is not set; needs a real Postgres" }, async () => {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number; options?: string }) => PgPool & { end(): Promise<void> } } };
  const pool = new pg.default.Pool({ connectionString: URL!, max: MAX_PARALLEL + 2, options: "-c role=ap_app" });
  try {
    const { client } = createPgTx(pool);
    const store = createPgConsentStore(client);
    const keys = createKeyService("test-master-key-not-a-secret");
    const signer = createReceiptSigner({ keys, signingKeyId: "k1" });
    const ledger = createLedger({ store });
    const recorder = createBasisRecorder({ signer, ledger, store });
    const rnd = mulberry32(seed);

    for (let i = 0; i < ITERATIONS; i++) {
      const ws = randomUUID();
      const staff = randomUUID();
      const n = 2 + Math.floor(rnd() * (MAX_PARALLEL - 1));
      const people = Array.from({ length: n }, () => randomUUID());
      await withWorkspace(client, ws, async (tx) => {
        await tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, $2, 'k1')", [ws, `prop14-${i}`]);
        await tx.query("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'staff')", [staff, ws, randomUUID()]);
        for (const p of people) await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Person')", [p, ws]);
      });

      const ctx = { workspaceId: ws, clockOffsetDays: 0 };
      await Promise.all(
        people.map((p, k) => recorder.recordCardGiven({ personId: p, channel: "email", noticeVersion: "v1", personal: { name: `n${k}` }, capturedBy: staff }, ctx)),
      );

      const events = await withWorkspace(client, ws, async (tx) =>
        ((await tx.query(
          "SELECT seq, kind, at, actor, receipt_id, encode(payload_digest, 'hex') AS payload_digest, encode(prev_hash, 'hex') AS prev_hash, encode(hash, 'hex') AS hash FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq",
          [ws],
        )) as Rows).rows,
      );
      assert.equal(events.length, n, `iteration ${i}: one event per append`);
      let prev = genesisHash(ws);
      events.forEach((e, idx) => {
        assert.equal(Number(e.seq), idx + 1, `iteration ${i}: seq is 1..N`);
        assert.equal(e.prev_hash, prev, `iteration ${i}: prev_hash of seq ${idx + 1} matches the previous hash`);
        const at = e.at instanceof Date ? e.at.toISOString() : String(e.at);
        assert.equal(
          e.hash,
          eventHash(prev, { workspaceId: ws, receiptId: String(e.receipt_id), seq: idx + 1, kind: e.kind as never, at, actor: String(e.actor), payloadDigest: String(e.payload_digest) }),
          `iteration ${i}: hash of seq ${idx + 1} recomputes`,
        );
        prev = String(e.hash);
      });
    }
  } finally {
    await pool.end();
  }
});

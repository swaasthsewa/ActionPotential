// purge_demo_workspace() (migration 0010) against a real Postgres, task 23.6. Validates AC-R13.2b, AC-R32.6.
// SKIPPED unless AP_TEST_DATABASE_URL is set (a database with migrations 0001 to 0010 applied, and a role that may SET ROLE ap_app).
// It also needs the `pg` package, which is not installed here.
// DATA LEFT BEHIND: workspaces that are not purged (non-demo, unexpired demo) stay in the database, and the ap_app direct
// DELETE case leaves its workspace too. Point AP_TEST_DATABASE_URL at a disposable database, never a shared one.
// UNVERIFIED: this file has not been seen passing against Postgres yet; the CI `postgres` job is its first run. Checked by reading against migrations 0001 to 0015.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const URL = process.env.AP_TEST_DATABASE_URL;
const skip = URL ? false : "AP_TEST_DATABASE_URL is not set; needs a real Postgres";

type Rows = { rows: Record<string, unknown>[] };
interface Conn { query(sql: string, params?: unknown[]): Promise<Rows>; release(): void }
interface Pool { connect(): Promise<Conn>; end(): Promise<void> }

const TENANT_TABLES = ["review_items", "consent_events", "ledger_checkpoints", "audit_log", "consent_receipts", "facts", "people", "events", "jobs", "members"];

async function openPool(): Promise<Pool> {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number }) => Pool } };
  return new pg.default.Pool({ connectionString: URL!, max: 4 });
}

/** Runs fn as ap_app inside one transaction scoped to a workspace (RLS applies), then commits. */
async function asApp<T>(pool: Pool, workspaceId: string, fn: (q: Conn["query"]) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE ap_app");
    await c.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    const out = await fn(c.query.bind(c));
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Seeds one workspace with a row in every table in TENANT_TABLES. demoExpiresSql is a SQL expression or null. */
async function seed(pool: Pool, ws: string, demoExpiresSql: string | null): Promise<void> {
  const member = randomUUID(), person = randomUUID(), receipt = randomUUID(), fact = randomUUID();
  await asApp(pool, ws, async (q) => {
    await q(`INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'purge-test', 'k1', ${demoExpiresSql ?? "NULL"})`, [ws]);
    await q("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'staff')", [member, ws, randomUUID()]);
    await q("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Person')", [person, ws]);
    await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Expo', 'expo')", [ws]);
    await q("INSERT INTO facts (id, workspace_id, person_id, kind, value) VALUES ($1::uuid, $2::uuid, $3::uuid, 'role', '\"CTO\"'::jsonb)", [fact, ws, person]);
    await q("INSERT INTO review_items (workspace_id, import_ref, reason, detail, source_ref, fact_id) VALUES ($1::uuid, 'i1', 'low_confidence', 'd', 's1', $2::uuid)", [ws, fact]);
    await q(
      "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_by, captured_at, field_hashes, payload_digest, key_id, signature) " +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'email', 'consent', 'card', 'v1', $4::uuid, now(), '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
      [receipt, ws, person, member],
    );
    await q(
      "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, 1, 'card_given', now(), 'staff', '\\x00'::bytea, '\\x01'::bytea)",
      [ws, receipt],
    );
    await q("INSERT INTO ledger_checkpoints (workspace_id, seq, head_hash, at, key_id, signature) VALUES ($1::uuid, 1, '\\x01'::bytea, now(), 'k1', '\\x00'::bytea)", [ws]);
    await q("INSERT INTO audit_log (workspace_id, actor, action, entity) VALUES ($1::uuid, 'staff', 'create', 'person')", [ws]);
    await q("INSERT INTO jobs (workspace_id, queue, idempotency_key) VALUES ($1::uuid, 'q', 'k')", [ws]);
  });
}

async function counts(pool: Pool, ws: string): Promise<Record<string, number>> {
  return asApp(pool, ws, async (q) => {
    const out: Record<string, number> = {};
    for (const t of TENANT_TABLES) out[t] = Number(((await q(`SELECT count(*) AS n FROM ${t} WHERE workspace_id = $1::uuid`, [ws])).rows[0] as { n: unknown }).n);
    out.workspaces = Number(((await q("SELECT count(*) AS n FROM workspaces WHERE id = $1::uuid", [ws])).rows[0] as { n: unknown }).n);
    return out;
  });
}

const purge = (pool: Pool, ws: string) => asApp(pool, ws, async (q) => (await q("SELECT purge_demo_workspace($1::uuid) AS counts", [ws])).rows[0].counts);
const allOne = Object.fromEntries([...TENANT_TABLES, "workspaces"].map((t) => [t, 1]));
const allZero = Object.fromEntries([...TENANT_TABLES, "workspaces"].map((t) => [t, 0]));

test("an expired demo workspace is fully purged and a second call returns NULL", { skip }, async () => {
  const pool = await openPool();
  try {
    const ws = randomUUID();
    await seed(pool, ws, "now() - interval '1 day'");
    assert.deepEqual(await counts(pool, ws), allOne);
    const result = (await purge(pool, ws)) as Record<string, number>;
    assert.equal(result.consent_events, 1);
    assert.equal(result.audit_log, 1);
    assert.equal(result.workspaces, 1);
    assert.deepEqual(await counts(pool, ws), allZero);
    assert.equal(await purge(pool, ws), null);
  } finally {
    await pool.end();
  }
});

test("a non-demo workspace is refused and every row remains", { skip }, async () => {
  const pool = await openPool();
  try {
    const ws = randomUUID();
    await seed(pool, ws, null);
    await assert.rejects(() => purge(pool, ws), /not an expired demo copy/);
    assert.deepEqual(await counts(pool, ws), allOne);
  } finally {
    await pool.end();
  }
});

test("an unexpired demo workspace is refused and untouched", { skip }, async () => {
  const pool = await openPool();
  try {
    const ws = randomUUID();
    await seed(pool, ws, "now() + interval '1 day'");
    await assert.rejects(() => purge(pool, ws), /not an expired demo copy/);
    assert.deepEqual(await counts(pool, ws), allOne);
  } finally {
    await pool.end();
  }
});

test("purging one expired demo workspace leaves another expired one untouched", { skip }, async () => {
  const pool = await openPool();
  try {
    const a = randomUUID(), b = randomUUID();
    await seed(pool, a, "now() - interval '1 day'");
    await seed(pool, b, "now() - interval '1 day'");
    await purge(pool, a);
    assert.deepEqual(await counts(pool, a), allZero);
    assert.deepEqual(await counts(pool, b), allOne);
    await purge(pool, b);
  } finally {
    await pool.end();
  }
});

test("ap_app cannot change demo_expires_at after insert, so it cannot make a real workspace purgeable", { skip }, async () => {
  const pool = await openPool();
  try {
    const ws = randomUUID();
    await seed(pool, ws, null);
    await assert.rejects(
      () => asApp(pool, ws, (q) => q("UPDATE workspaces SET demo_expires_at = now() - interval '1 second' WHERE id = $1::uuid", [ws])),
      /demo_expires_at cannot be changed/,
    );
    await assert.rejects(
      () => asApp(pool, ws, (q) => q("SELECT purge_demo_workspace($1::uuid)", [ws])),
      /not an expired demo copy/,
    );
  } finally {
    await pool.end();
  }
});

test("ap_app cannot delete from audit_log directly and the append-only trigger still rejects it", { skip }, async () => {
  const pool = await openPool();
  try {
    const ws = randomUUID();
    await seed(pool, ws, "now() - interval '1 day'");
    // ap_app has no DELETE grant on audit_log: permission denied.
    await assert.rejects(() => asApp(pool, ws, (q) => q("DELETE FROM audit_log WHERE workspace_id = $1::uuid", [ws])), /permission denied/);
    // ap_demo_purger may delete, but without the session flag the trigger still rejects the row.
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE ap_demo_purger");
      await assert.rejects(() => c.query("DELETE FROM audit_log WHERE workspace_id = $1::uuid", [ws]), /append-only/);
      await c.query("ROLLBACK");
    } finally {
      c.release();
    }
    assert.equal((await counts(pool, ws)).audit_log, 1);
    await purge(pool, ws);
  } finally {
    await pool.end();
  }
});

// Postgres tests for tasks 8.3 and 8.6 (and the claim_job part of 8.2):
//  - UPDATE, DELETE and TRUNCATE on consent_receipts and consent_events are rejected (the 0003 triggers and the grants);
//  - every table that carries workspace_id, and `workspaces`, has row level security enabled AND forced, with a policy;
//  - Property 1, tenant isolation (AC-P1): two workspaces seeded with random people, identities, facts, receipts and events,
//    random read queries as ap_app, including the public-token and job-claim paths, never cross the boundary.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0016 applied, a role that may SET ROLE ap_app and ap_migrator).
// Seeded PRNG: set FAST_CHECK_SEED to replay. UNVERIFIED: not yet seen passing against Postgres; the CI `postgres` job is its
// first run. DATA LEFT BEHIND: workspaces and ledger rows stay (append-only tables block deletes); use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { enqueue } from "../../src/platform/jobs/index.ts";
import { newToken } from "../../src/platform/security/tokens.ts";
import { asRole, claimMineEventually, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { PLATFORM_TABLES } from "../../scripts/check-migration-rls.ts";

const ITERATIONS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261211) >>> 0;
const digest = (): Buffer => Buffer.alloc(32, 7);

interface Seeded {
  ws: string;
  people: string[];
  identities: string[];
  facts: string[];
  receipts: string[];
  events: string[];
  receiptHash: Buffer;
  jobQueue: string;
}

async function seedWorkspace(client: TxClient, rnd: () => number, label: string): Promise<Seeded> {
  const ws = randomUUID();
  const out: Seeded = { ws, people: [], identities: [], facts: [], receipts: [], events: [], receiptHash: newToken().hash, jobQueue: `iso-${randomUUID()}` };
  const pick = (max: number) => 1 + Math.floor(rnd() * max);
  await withWorkspace(client, ws, async (tx) => {
    await tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, $2, 'k1')", [ws, label]);
    const nPeople = pick(4);
    let seq = 0;
    for (let p = 0; p < nPeople; p++) {
      const person = randomUUID();
      out.people.push(person);
      await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [person, ws, `${label}-p${p}`]);
      for (let i = 0, n = pick(2); i < n; i++) {
        const id = randomUUID();
        out.identities.push(id);
        await tx.query("INSERT INTO identities (id, workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3::uuid, 'email', $4)", [id, ws, person, `${randomUUID()}@example.test`]);
      }
      for (let i = 0, n = pick(3); i < n; i++) {
        const id = randomUUID();
        out.facts.push(id);
        await tx.query("INSERT INTO facts (id, workspace_id, person_id, kind, value) VALUES ($1::uuid, $2::uuid, $3::uuid, 'role', $4::jsonb)", [id, ws, person, JSON.stringify({ n: i })]);
      }
      if (rnd() < 0.7) {
        const receipt = randomUUID();
        out.receipts.push(receipt);
        await tx.query(
          "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
            "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'email', 'consent', 'self_qr', 'v1', now(), '{}'::jsonb, $4, 'k1', $4)",
          [receipt, ws, person, digest()],
        );
        const event = randomUUID();
        out.events.push(event);
        await tx.query(
          "INSERT INTO consent_events (id, workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 'given', now(), 'system', $5, $5)",
          [event, ws, receipt, ++seq, digest()],
        );
      }
    }
    await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'receipt', $3::uuid)", [ws, out.receiptHash, out.people[0]]);
    await enqueue(tx, { workspaceId: ws, queue: out.jobQueue, runAfter: new Date("2000-01-01T00:00:00Z") }, "iso");
  });
  return out;
}

// ---- 8.3: append-only on the consent tables ----

test("consent_receipts and consent_events reject UPDATE, DELETE and TRUNCATE", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { client } = createPgTx(pool as unknown as PgPool);
    const rnd = mulberry32(seed);
    const s = await seedWorkspace(client, rnd, "append-only");
    // Add one receipt and one event of known ids whatever the PRNG chose.
    const person = s.people[0];
    const receipt = randomUUID();
    await withWorkspace(client, s.ws, async (tx) => {
      await tx.query(
        "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'email', 'consent', 'self_qr', 'v1', now(), '{}'::jsonb, $4, 'k1', $4)",
        [receipt, s.ws, person, digest()],
      );
      await tx.query(
        "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, 100, 'given', now(), 'system', $3, $3)",
        [s.ws, receipt, digest()],
      );
    });

    const attempts: Array<[string, string, unknown[]]> = [
      ["UPDATE consent_receipts SET purpose = 'changed' WHERE id = $1::uuid", "consent_receipts", [receipt]],
      ["DELETE FROM consent_receipts WHERE id = $1::uuid", "consent_receipts", [receipt]],
      ["UPDATE consent_events SET actor = 'changed' WHERE receipt_id = $1::uuid", "consent_events", [receipt]],
      ["DELETE FROM consent_events WHERE receipt_id = $1::uuid", "consent_events", [receipt]],
    ];
    for (const [sql, table, params] of attempts) {
      // The app role has no UPDATE or DELETE grant: refused with insufficient_privilege (42501).
      await assert.rejects(() => asRole(pool, "ap_app", s.ws, (q) => q(sql, params)), hasCode("42501"), `ap_app: ${sql}`);
      // The owner holds every privilege, so only the trigger stops it: integrity_constraint_violation (23000).
      await assert.rejects(
        () => asRole(pool, "ap_migrator", s.ws, (q) => q(sql, params)),
        (e: unknown) => hasCode("23000")(e) && /append-only/.test((e as Error).message) && (e as Error).message.includes(table),
        `owner: ${sql}`,
      );
    }
    for (const table of ["consent_receipts", "consent_events"]) {
      // TRUNCATE ... CASCADE needs exclusive locks on both consent tables while other test files append to them. A short
      // lock_timeout makes it give up (55P03) before the deadlock detector (deadlock_timeout, 1 s) can pick a writer in another
      // file as the victim; it is then tried again. A lock wait says nothing about the trigger; only the trigger's rejection passes.
      const truncate = async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await asRole(pool, "ap_migrator", s.ws, async (q) => {
              await q("SET LOCAL lock_timeout = '200ms'");
              return q(`TRUNCATE ${table} CASCADE`);
            });
          } catch (e) {
            if ((hasCode("55P03")(e) || hasCode("40P01")(e)) && attempt < 50) {
              await new Promise((r) => setTimeout(r, 50 + attempt * 20));
              continue;
            }
            throw e;
          }
        }
      };
      await assert.rejects(
        truncate,
        (e: unknown) => hasCode("23000")(e) && /append-only/.test((e as Error).message),
        `owner: TRUNCATE ${table}`,
      );
    }
    // The rows are untouched.
    const rows = await asRole(pool, "ap_app", s.ws, async (q) => ({
      receipt: (await q("SELECT purpose FROM consent_receipts WHERE id = $1::uuid", [receipt])).rows,
      events: (await q("SELECT actor FROM consent_events WHERE receipt_id = $1::uuid", [receipt])).rows,
    }));
    assert.deepEqual(rows.receipt.map((r) => r.purpose), ["follow_up"]);
    assert.deepEqual(rows.events.map((r) => r.actor), ["system"]);
  } finally {
    await pool.end();
  }
});

// ---- 8.3: forced RLS on every tenant table ----

test("every table with a workspace_id column, and workspaces, has row level security enabled and forced, with a policy", { skip }, async () => {
  const pool = await openPool();
  try {
    const rows = (
      await pool.query(
        "SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced, " +
          "EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped) AS tenant, " +
          "(SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies " +
          "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname",
      )
    ).rows;
    const byName = new Map(rows.map((r) => [String(r.name), r]));
    const tenant = rows.filter((r) => r.tenant === true || r.name === "workspaces");
    for (const must of ["workspaces", "members", "jobs", "public_tokens", "people", "identities", "facts", "consent_receipts", "consent_events", "audit_log", "ledger_checkpoints", "ai_usage", "review_items"]) {
      assert.ok(byName.has(must), `table ${must} exists`);
      assert.ok(tenant.some((r) => r.name === must), `table ${must} is a tenant table`);
    }
    assert.ok(tenant.length >= 20, `found ${tenant.length} tenant tables`);
    for (const t of tenant) {
      assert.equal(t.enabled, true, `${t.name}: row level security enabled`);
      assert.equal(t.forced, true, `${t.name}: row level security forced`);
      assert.ok(Number(t.policies) >= 1, `${t.name}: has a policy`);
    }
    // Anything that is not a tenant table must be a known exception, so a new table cannot skip RLS unnoticed. The platform
    // tables (plans and prices, 0029) are the documented list in scripts/check-migration-rls.ts.
    const exceptions = new Set(["users", "sessions", "schema_migrations", ...PLATFORM_TABLES]);
    const others = rows.filter((r) => !tenant.includes(r)).map((r) => String(r.name));
    assert.deepEqual(others.filter((n) => !exceptions.has(n)), [], "tables without workspace_id that are not a known exception");
  } finally {
    await pool.end();
  }
});

// ---- 8.6: Property 1, tenant isolation ----

test(`Property 1: tenant isolation holds for random reads, the public-token path and the job-claim path (${ITERATIONS} iterations, seed ${seed})`, { skip }, async () => {
  const pool: Pool = await openPool("ap_app", 8);
  try {
    const client = (() => {
      const tx = createPgTx(pool as unknown as PgPool);
      return { query: (sql: string, params?: unknown[]) => pool.query(sql, params), scoped: tx.client.scoped } as TxClient;
    })();
    const rnd = mulberry32(seed);
    const shuffle = <T>(xs: T[]): T[] => xs.map((x) => [rnd(), x] as const).sort((a, b) => a[0] - b[0]).map((p) => p[1]);

    type Table = { name: string; col: string; ids: (s: Seeded) => string[] };
    const tables: Table[] = [
      { name: "people", col: "workspace_id", ids: (s) => s.people },
      { name: "identities", col: "workspace_id", ids: (s) => s.identities },
      { name: "facts", col: "workspace_id", ids: (s) => s.facts },
      { name: "consent_receipts", col: "workspace_id", ids: (s) => s.receipts },
      { name: "consent_events", col: "workspace_id", ids: (s) => s.events },
      { name: "workspaces", col: "id", ids: (s) => [s.ws] },
    ];

    for (let i = 0; i < ITERATIONS; i++) {
      const a = await seedWorkspace(client, rnd, `iso-a-${i}`);
      const b = await seedWorkspace(client, rnd, `iso-b-${i}`);
      const [mine, theirs] = rnd() < 0.5 ? [a, b] : [b, a];

      // Random read queries, in random order, as the app role scoped to `mine`.
      for (const t of shuffle(tables)) {
        const sql = rnd() < 0.5 ? `SELECT ${t.col === "id" ? "id" : "workspace_id"} AS ws, id FROM ${t.name}` : `SELECT ${t.col === "id" ? "id" : "workspace_id"} AS ws, id FROM ${t.name} WHERE ${t.col} IN ($1::uuid, $2::uuid)`;
        const params = sql.includes("$1") ? [mine.ws, theirs.ws] : [];
        const got = await asRole(pool, "ap_app", mine.ws, async (q) => (await q(sql, params)).rows);
        assert.ok(got.every((r) => r.ws === mine.ws), `iteration ${i}: ${t.name} returned a row from another workspace`);
        const ids = got.map((r) => String(r.id));
        for (const id of t.ids(mine)) assert.ok(ids.includes(id), `iteration ${i}: ${t.name} lost its own row ${id}`);
        for (const id of t.ids(theirs)) assert.ok(!ids.includes(id), `iteration ${i}: ${t.name} leaked ${id}`);
        // Asking for the other workspace's rows by id or by workspace returns nothing.
        const direct = await asRole(pool, "ap_app", mine.ws, async (q) => (await q(`SELECT id FROM ${t.name} WHERE ${t.col} = $1::uuid OR id = ANY($2::uuid[])`, [theirs.ws, t.ids(theirs)])).rows);
        assert.equal(direct.length, 0, `iteration ${i}: ${t.name} direct read of the other workspace`);
      }

      // No workspace context sees nothing; a write into the other workspace is refused by the policy (42501).
      const nothing = await asRole(pool, "ap_app", null, async (q) => (await q("SELECT id FROM people WHERE id = ANY($1::uuid[])", [[...a.people, ...b.people]])).rows);
      assert.equal(nothing.length, 0, `iteration ${i}: no context`);
      await assert.rejects(
        () => asRole(pool, "ap_app", mine.ws, (q) => q("INSERT INTO people (workspace_id, display_name) VALUES ($1::uuid, 'intruder')", [theirs.ws])),
        hasCode("42501"),
        `iteration ${i}: cross-workspace insert`,
      );
      await asRole(pool, "ap_app", mine.ws, async (q) => {
        const moved = await q("UPDATE people SET display_name = 'x' WHERE id = ANY($1::uuid[]) RETURNING id", [theirs.people]);
        assert.equal(moved.rows.length, 0, `iteration ${i}: cross-workspace update touched rows`);
      });

      // Public-token path: the hash resolves to its own workspace and target only, whichever workspace is in context.
      for (const [s, other] of [[mine, theirs], [theirs, mine]] as const) {
        const ctx = rnd() < 0.5 ? mine.ws : null;
        const res = await asRole(pool, "ap_app", ctx, async (q) => (await q("SELECT * FROM resolve_public_token($1, 'receipt')", [s.receiptHash])).rows);
        assert.equal(res.length, 1, `iteration ${i}: token resolves once`);
        assert.deepEqual(Object.keys(res[0]).sort(), ["target_id", "workspace_id"]);
        assert.equal(res[0].workspace_id, s.ws);
        assert.equal(res[0].target_id, s.people[0]);
        assert.notEqual(res[0].workspace_id, other.ws);
        const wrongKind = await asRole(pool, "ap_app", ctx, async (q) => (await q("SELECT * FROM resolve_public_token($1, 'visitor_form')", [s.receiptHash])).rows);
        assert.equal(wrongKind.length, 0);
      }

      // Job-claim path: claim_job names the job's own workspace and exposes no other columns; the claimed row is invisible from
      // the other workspace. Settle the job afterwards so the next iteration's claim finds its own job first.
      const target = rnd() < 0.5 ? a : b;
      // claim_job is global, so jobs seeded by pg-jobs-sessions may come back first; claimMineEventually puts them back.
      const claimed = await claimMineEventually(client, (j) => j.queue === target.jobQueue);
      assert.equal(claimed.workspaceId, target.ws);
      const hidden = await asRole(pool, "ap_app", (target === a ? b : a).ws, async (q) => (await q("SELECT id FROM jobs WHERE id = $1::uuid", [claimed.id])).rows);
      assert.equal(hidden.length, 0, `iteration ${i}: the claimed job is invisible to the other workspace`);
      await asRole(pool, "ap_app", a.ws, (q) => q("UPDATE jobs SET status = 'done' WHERE workspace_id = $1::uuid", [a.ws]));
      await asRole(pool, "ap_app", b.ws, (q) => q("UPDATE jobs SET status = 'done' WHERE workspace_id = $1::uuid", [b.ws]));
    }
  } finally {
    await pool.end();
  }
});

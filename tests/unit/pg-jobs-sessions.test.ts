// Postgres tests for tasks 8.2, 8.5 and 11.1: claim_job, lease renewal, the idempotency key, backoff, the Scheduler tick,
// sign-up creating a workspace and an owner member, the keep-newest-10 session cap and purge_expired_sessions.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0016 applied, a role that may SET ROLE ap_app and ap_web_login).
// UNVERIFIED: not yet seen passing against Postgres; the CI `postgres` job is its first run. Ticks in tasks.md wait for that run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { backoffMs, enqueue, renewLease, runJob, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import { tick } from "../../src/scheduler.ts";
import { asRole, claimMine, claimMineEventually, hasCode, newWorkspace, openPool, skip, type Conn, type Pool, type Row } from "./pg-helpers.ts";

const LONG_AGO = new Date("2000-01-01T00:00:00Z");

/** The worker's client shape: claim() on the autocommitting pool, scoped work in one transaction per workspace. */
function workerClient(pool: Pool): TxClient {
  const tx = createPgTx(pool as unknown as PgPool);
  return { query: (sql, params) => pool.query(sql, params), scoped: tx.client.scoped };
}

const jobRow = (pool: Pool, ws: string, id: string): Promise<Row> =>
  asRole(pool, "ap_app", ws, async (q) => (await q("SELECT status, attempts, run_after, last_error, locked_until FROM jobs WHERE id = $1::uuid", [id])).rows[0]);

/** Enqueues one job that sorts before every other due job, then claims until that job comes back. */
async function enqueueAndClaim(pool: Pool, client: TxClient, ws: string, queue: string, key: string, opts?: { leaseSeconds?: number }): Promise<{ id: string; job: ClaimedJob }> {
  const id = await withWorkspace(client, ws, async (tx) => {
    await enqueue(tx, { workspaceId: ws, queue, runAfter: LONG_AGO }, key);
    return String(((await tx.query("SELECT id FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 AND idempotency_key = $3", [ws, queue, key])) as { rows: Row[] }).rows[0].id);
  });
  return { id, job: await claimMineEventually(client, (j) => j.id === id, opts) };
}

test("enqueue with a repeated idempotency key inserts once per workspace and queue", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const other = await newWorkspace(pool);
    const count = (w: string) =>
      asRole(pool, "ap_app", w, async (q) => Number((await q("SELECT count(*) AS n FROM jobs WHERE workspace_id = $1::uuid AND idempotency_key = 'same-key'", [w])).rows[0].n));
    const put = (w: string, queue: string) => withWorkspace(client, w, (tx) => enqueue(tx, { workspaceId: w, queue, runAfter: LONG_AGO }, "same-key"));

    assert.equal(await put(ws, "idem-a"), true);
    assert.equal(await put(ws, "idem-a"), false, "the same key on the same queue is refused");
    assert.equal(await put(ws, "idem-b"), true, "another queue may reuse the key");
    assert.equal(await put(other, "idem-a"), true, "another workspace may reuse the key");
    assert.equal(await count(ws), 2);
    assert.equal(await count(other), 1);
    // Settle the leftovers so later tests in this file never claim them.
    for (const w of [ws, other]) await asRole(pool, "ap_app", w, (q) => q("UPDATE jobs SET status = 'done' WHERE workspace_id = $1::uuid", [w]));
  } finally {
    await pool.end();
  }
});

test("claim_job returns only the job columns and its workspace, and the app role cannot read the job without that workspace", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const { id, job } = await enqueueAndClaim(pool, client, ws, "claim-shape", "k1");
    assert.equal(job.workspaceId, ws);
    assert.equal(job.attempts, 1);
    assert.match(job.leaseToken, /^[0-9a-f-]{36}$/);

    // The function's output columns are exactly these: no last_error, locked_until or status.
    const described = await asRole(pool, "ap_app", null, async (q) =>
      (await q("SELECT proargnames::text[] AS names, proargmodes::text[] AS modes FROM pg_proc WHERE proname = 'claim_job'")).rows[0],
    );
    const outputs = (described.names as string[]).filter((_, i) => (described.modes as string[])[i] === "t");
    assert.deepEqual(outputs, ["id", "workspace_id", "queue", "payload", "idempotency_key", "attempts", "lease_token"]);

    // RLS: no workspace context, or another workspace's context, sees no row from the jobs table.
    const noContext = await asRole(pool, "ap_app", null, async (q) => (await q("SELECT id FROM jobs WHERE id = $1::uuid", [id])).rows);
    assert.equal(noContext.length, 0);
    const otherContext = await asRole(pool, "ap_app", randomUUID(), async (q) => (await q("SELECT id FROM jobs WHERE id = $1::uuid", [id])).rows);
    assert.equal(otherContext.length, 0);
    assert.equal((await jobRow(pool, ws, id)).status, "running");
  } finally {
    await pool.end();
  }
});

test("a failing job retries with backoff, then fails at the attempt ceiling, and a succeeding handler marks it done", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const errors: unknown[] = [];
    // The job's clock runs a minute ahead of the database, so run_after (now plus a 1 second backoff) is still in the future
    // when claim_job looks, however slow the runner is.
    const now = new Date(new Date().getTime() + 60_000);
    const deps = { handlers: { "retry-q": async () => { throw new Error("boom"); } }, maxAttempts: 2, now: () => now, onError: (_j: ClaimedJob, e: unknown) => void errors.push(e) };

    const first = await enqueueAndClaim(pool, client, ws, "retry-q", "k1");
    assert.equal(first.job.attempts, 1);
    assert.equal(await runJob(client, first.job, deps), "retry");
    const afterFirst = await jobRow(pool, ws, first.id);
    assert.equal(afterFirst.status, "queued");
    assert.equal(afterFirst.attempts, 1);
    assert.equal(afterFirst.last_error, "boom");
    const delay = (afterFirst.run_after as Date).getTime() - now.getTime();
    assert.ok(Math.abs(delay - backoffMs(1)) < 5, `run_after is now plus the backoff for attempt 1 (got ${delay} ms)`);

    // Not due yet: claim_job must not hand it out. Then make it due and run the second, final attempt.
    assert.equal(await claimMine(client, (j) => j.id === first.id), null, "a job that is not due is not handed out");
    await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET run_after = $2::timestamptz WHERE id = $1::uuid", [first.id, LONG_AGO.toISOString()]));
    const second = await claimMineEventually(client, (j) => j.id === first.id);
    assert.equal(second.attempts, 2);
    assert.equal(await runJob(client, second, deps), "failed");
    const failed = await jobRow(pool, ws, first.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.last_error, "boom");
    assert.equal(errors.length, 2);

    // A handler that works finishes the job.
    const ok = await enqueueAndClaim(pool, client, ws, "ok-q", "k1");
    let ran = 0;
    assert.equal(await runJob(client, ok.job, { handlers: { "ok-q": async () => { ran++; } }, now: () => now }), "done");
    assert.equal(ran, 1);
    assert.equal((await jobRow(pool, ws, ok.id)).status, "done");
  } finally {
    await pool.end();
  }
});

test("lease renewal extends the lease for the owner only, and an expired lease is re-claimed with a new token", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const { id, job } = await enqueueAndClaim(pool, client, ws, "lease-q", "k1", { leaseSeconds: 30 });

    assert.equal(await renewLease(pool, { ...job, leaseToken: randomUUID() }, 600), false, "a wrong token renews nothing");
    assert.equal(await renewLease(pool, job, 600), true);
    const renewed = await jobRow(pool, ws, id);
    const secondsLeft = ((renewed.locked_until as Date).getTime() - Date.now()) / 1000;
    assert.ok(secondsLeft > 500 && secondsLeft <= 601, `lease runs about 600 s from now (got ${secondsLeft})`);

    // Expire the lease and claim again: the same job comes back with attempts 2 and a new token; the old token is dead.
    await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET locked_until = now() - interval '1 second' WHERE id = $1::uuid", [id]));
    const again = await claimMineEventually(client, (j) => j.id === id);
    assert.equal(again.attempts, 2);
    assert.notEqual(again.leaseToken, job.leaseToken);
    assert.equal(await renewLease(pool, job, 600), false, "the old owner lost the lease");
    assert.equal(await renewLease(pool, again, 600), true);

    // The old owner cannot settle the job either: its token no longer matches.
    const stale = await runJob(client, job, { handlers: { "lease-q": async () => undefined }, now: () => new Date() });
    assert.equal(stale, "unsettled");
    assert.equal((await jobRow(pool, ws, id)).status, "running");
  } finally {
    await pool.end();
  }
});

test("a running job that used its attempts and lost its lease is failed by claim_job", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const { id } = await enqueueAndClaim(pool, client, ws, "ceiling-q", "k1");
    await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET locked_until = now() - interval '1 second', attempts = 5 WHERE id = $1::uuid", [id]));
    assert.equal(await claimMine(client, (j) => j.id === id), null, "the exhausted job is failed, not handed out");
    const row = await jobRow(pool, ws, id);
    assert.equal(row.status, "failed");
    assert.match(String(row.last_error), /lease expired after 5 attempts/);
  } finally {
    await pool.end();
  }
});

test("the Scheduler tick enqueues each schedule once per key on Postgres and a repeat enqueues nothing", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool);
    const schedules = [
      { queue: "sched-daily", keyFor: (at: Date) => `daily:${at.toISOString().slice(0, 10)}` },
      { queue: "sched-hourly", keyFor: (at: Date) => `hourly:${at.toISOString().slice(0, 13)}` },
    ];
    const at = new Date("2030-05-06T07:08:09Z");
    assert.equal(await tick(client, ws, schedules, at), 2);
    assert.equal(await tick(client, ws, schedules, at), 0, "the same tick enqueues nothing new");
    assert.equal(await tick(client, ws, schedules, new Date("2030-05-06T08:00:00Z")), 1, "a new hour adds only the hourly job");
    const keys = await asRole(pool, "ap_app", ws, async (q) =>
      (await q("SELECT queue, idempotency_key FROM jobs WHERE workspace_id = $1::uuid ORDER BY queue, idempotency_key", [ws])).rows.map((r) => `${r.queue}/${r.idempotency_key}`),
    );
    assert.deepEqual(keys, ["sched-daily/daily:2030-05-06", "sched-hourly/hourly:2030-05-06T07", "sched-hourly/hourly:2030-05-06T08"]);
  } finally {
    await pool.end();
  }
});

// ---- sign-up and sessions (task 11.1; migrations 0011, 0012) ----

const web = <T>(pool: Pool, fn: (q: Conn["query"]) => Promise<T>) => asRole(pool, "ap_web_login", null, fn);
const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();

test("sign-up creates the workspace and an owner member for the new user, and a duplicate email creates nothing", { skip }, async () => {
  const pool = await openPool();
  try {
    const email = `${randomUUID()}@example.test`;
    const created = (await web(pool, async (q) => (await q("SELECT user_id, workspace_id, member_id FROM auth_create_account($1, 'hash', 'Signup test', 'k1')", [email])).rows[0]));
    const member = await asRole(pool, "ap_app", String(created.workspace_id), async (q) => ({
      workspace: (await q("SELECT id, name FROM workspaces WHERE id = $1::uuid", [created.workspace_id])).rows,
      members: (await q("SELECT id, user_id, role FROM members WHERE workspace_id = $1::uuid", [created.workspace_id])).rows,
    }));
    assert.equal(member.workspace.length, 1);
    assert.equal(member.workspace[0].name, "Signup test");
    assert.equal(member.members.length, 1);
    assert.equal(member.members[0].id, created.member_id);
    assert.equal(member.members[0].user_id, created.user_id);
    assert.equal(member.members[0].role, "owner");

    const before = await asRole(pool, "ap_app", String(created.workspace_id), async (q) => Number((await q("SELECT count(*) AS n FROM members WHERE workspace_id = $1::uuid", [created.workspace_id])).rows[0].n));
    await assert.rejects(() => web(pool, (q) => q("SELECT * FROM auth_create_account($1, 'hash', 'Second', 'k1')", [email])), hasCode("23505"));
    assert.equal(before, 1);
    const creds = (await web(pool, (q) => q("SELECT workspace_id FROM auth_find_credentials($1)", [email]))).rows;
    assert.equal(creds.length, 1);
    assert.equal(creds[0].workspace_id, created.workspace_id, "the failed second sign-up left the first account alone");
  } finally {
    await pool.end();
  }
});

test("auth_create_session keeps only the newest 10 sessions per user", { skip }, async () => {
  const pool = await openPool();
  try {
    const email = `${randomUUID()}@example.test`;
    const user = String((await web(pool, async (q) => (await q("SELECT user_id FROM auth_create_account($1, 'hash', 'Sessions', 'k1')", [email])).rows[0])).user_id);
    const tokens = Array.from({ length: 12 }, () => `sess-${randomUUID()}`);
    // One call per transaction, so created_at differs and "newest" is well defined.
    for (const t of tokens) await web(pool, (q) => q("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [user, t, inOneHour()]));

    const live = async (t: string) => (await web(pool, (q) => q("SELECT user_id FROM auth_resolve_session($1, now())", [t]))).rows.length === 1;
    const states = await Promise.all(tokens.map(live));
    assert.deepEqual(states, [false, false, true, true, true, true, true, true, true, true, true, true], "the two oldest were dropped, the newest 10 remain");
  } finally {
    await pool.end();
  }
});

test("purge_expired_sessions removes expired sessions and keeps live ones", { skip }, async () => {
  const pool = await openPool();
  try {
    const email = `${randomUUID()}@example.test`;
    const user = String((await web(pool, async (q) => (await q("SELECT user_id FROM auth_create_account($1, 'hash', 'Purge', 'k1')", [email])).rows[0])).user_id);
    const liveToken = `live-${randomUUID()}`;
    const expiredToken = `old-${randomUUID()}`;
    // The live session goes in first: auth_create_session sweeps expired rows before it inserts, so the expired one goes in last.
    await web(pool, (q) => q("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [user, liveToken, inOneHour()]));
    await web(pool, (q) => q("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [user, expiredToken, new Date(Date.now() - 3_600_000).toISOString()]));

    // Looked up with a clock from the year 2000, the expired row still counts as unexpired, so only deletion can hide it.
    const seen = async (t: string) => (await web(pool, (q) => q("SELECT user_id FROM auth_resolve_session($1, '2000-01-01T00:00:00Z'::timestamptz)", [t]))).rows.length;
    assert.equal(await seen(expiredToken), 1, "the expired row exists before the purge");
    const purged = await web(pool, async (q) => (await q("SELECT purge_expired_sessions() AS n")).rows[0].n);
    assert.ok(Number(purged) >= 1);
    assert.equal(await seen(expiredToken), 0, "the expired row is gone");
    assert.equal(await seen(liveToken), 1, "the live row stays");

    // The Worker role may run it too.
    const asApp = await asRole(pool, "ap_app", null, async (q) => (await q("SELECT purge_expired_sessions() AS n")).rows[0].n);
    assert.ok(Number(asApp) >= 0);
  } finally {
    await pool.end();
  }
});
